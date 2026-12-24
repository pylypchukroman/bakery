import { sql } from "drizzle-orm";
import { addDays, todayIn } from "../dates";
import { getDb } from "../db/client";
import { dough, order, orderLine, product, recipeLine, stockCount, stockCountLine, stockItem } from "../db/schema";
import { getOrganization } from "../organizations";
import { ROLES } from "../organizations/roles";
import { requireRole, type RequestContext } from "../request-context";
import { plainDecimal } from "./decimals";
import { UNIT_DECIMALS, type StockItemKind, type StockUnit } from "./values";

// Stock on Hand today, calculated on every read and never stored (ADR-0004): a Stock Item's
// latest Stock Count (dated up to today) minus its usage since. Until the Production Plan exists,
// usage is the Orders delivered after that count's date and up to today, multiplied through
// Recipes: a Product Recipe is per unit; a Dough Recipe is a batch, so each of its lines counts
// line ÷ yield per kg of Dough used.
//
// The sums run in Postgres numeric. Dividing by a yield can give a repeating decimal, which
// Postgres carries to at least 16 significant digits; "used since" is then rounded once to the
// unit's display decimals and "on hand" is the count minus that rounded figure, so the three
// numbers on screen always add up. Whether the Stock Item is short is decided before rounding.
//
// Projected Stock on Hand is the same calculation run to the end of the horizon (today + 7 days)
// with the Orders already entered: "will we run out of butter this week?"

export type StockOnHandRow = {
  stockItemId: string;
  name: string;
  kind: StockItemKind;
  unit: StockUnit;
  active: boolean;
  /** The latest Stock Count of this item, or null if it has never been counted. */
  lastCount: { quantity: string; date: string } | null;
  /** Usage charged since the latest count, rounded to the unit's decimals; null when never counted. */
  usedSince: string | null;
  /** Latest count − used since; "-0" for a shortage too small to show; null when never counted. */
  onHand: string | null;
  /** True when usage is more than the latest count, however little. */
  negative: boolean;
  /** Latest count − usage up to the horizon end; "-0" for a tiny shortage; null when never counted. */
  projected: string | null;
  /** True when usage up to the horizon end is more than the latest count. */
  projectedNegative: boolean;
};

export type StockOnHand = {
  items: StockOnHandRow[];
  /** The last day the projection charges Orders for (yyyy-mm-dd): today + the horizon. */
  horizonEnd: string;
  /** Active Products with no Recipe lines: their Orders use up no stock. */
  productsWithoutRecipe: number;
  /** Active Doughs with no Recipe lines, by name: Products using them charge nothing for them. */
  doughsWithoutLines: string[];
};

/**
 * Deepest Dough nesting followed. Saving a Recipe refuses cycles, so real Recipes never get near
 * this; it only stops a runaway query on corrupted data, where deeper lines would go uncharged.
 */
const MAX_DOUGH_DEPTH = 32;

/** Days ahead the projection looks. A setting can come later. */
const HORIZON_DAYS = 7;

/** Every Stock Item of the Organization, by name, with today's Stock on Hand. Every role may see it. */
export async function listStockOnHand(ctx: RequestContext): Promise<StockOnHand> {
  requireRole(ctx, ...ROLES);
  const org = ctx.organizationId;
  const today = todayIn((await getOrganization(ctx)).timezone);
  const horizonEnd = addDays(today, HORIZON_DAYS);
  const db = getDb();
  const decimals = sql`case ${stockItem.unit} ${sql.join(
    Object.entries(UNIT_DECIMALS).map(([unit, places]) => sql`when ${unit}::stock_unit then ${places}::int`),
    sql` `,
  )} end`;

  const rows = await db.execute<{
    id: string;
    name: string;
    kind: StockItemKind;
    unit: StockUnit;
    active: boolean;
    count_quantity: string | null;
    count_date: string | null;
    used: string | null;
    short: boolean | null;
    used_to_horizon: string | null;
    short_at_horizon: boolean | null;
  }>(sql`
    with recursive expand(product_id, dough_id, stock_item_id, factor, depth) as (
      select ${recipeLine.productId}, ${recipeLine.componentDoughId}, ${recipeLine.componentStockItemId},
             ${recipeLine.quantity}::numeric, 0
      from ${recipeLine}
      where ${recipeLine.organizationId} = ${org} and ${recipeLine.productId} is not null
      union all
      select e.product_id, ${recipeLine.componentDoughId}, ${recipeLine.componentStockItemId},
             e.factor * ${recipeLine.quantity} / ${dough.yieldKg}, e.depth + 1
      from expand e
      join ${dough} on ${dough.id} = e.dough_id and ${dough.organizationId} = ${org}
      join ${recipeLine} on ${recipeLine.doughId} = e.dough_id and ${recipeLine.organizationId} = ${org}
      where e.depth < ${MAX_DOUGH_DEPTH}
    ),
    per_unit as (
      select product_id, stock_item_id, sum(factor) as per_unit
      from expand where stock_item_id is not null
      group by product_id, stock_item_id
    ),
    latest as (
      select distinct on (${stockCountLine.stockItemId})
             ${stockCountLine.stockItemId} as stock_item_id, ${stockCountLine.quantity} as quantity, ${stockCount.date} as date
      from ${stockCountLine}
      join ${stockCount} on ${stockCount.id} = ${stockCountLine.stockCountId} and ${stockCount.organizationId} = ${org}
      where ${stockCountLine.organizationId} = ${org} and ${stockCount.date} <= ${today}
      order by ${stockCountLine.stockItemId}, ${stockCount.date} desc
    ),
    used as (
      select pu.stock_item_id,
             sum(${orderLine.quantity} * pu.per_unit) filter (where ${order.deliveryDate} <= ${today}) as used,
             sum(${orderLine.quantity} * pu.per_unit) as used_to_horizon
      from latest la
      join per_unit pu on pu.stock_item_id = la.stock_item_id
      join ${orderLine} on ${orderLine.productId} = pu.product_id and ${orderLine.organizationId} = ${org}
      join ${order} on ${order.id} = ${orderLine.orderId} and ${order.organizationId} = ${org}
      where ${order.deliveryDate} > la.date and ${order.deliveryDate} <= ${horizonEnd}
      group by pu.stock_item_id
    )
    select ${stockItem.id} as id, ${stockItem.name} as name, ${stockItem.kind} as kind,
           ${stockItem.unit} as unit, ${stockItem.active} as active,
           la.quantity::text as count_quantity,
           la.date::text as count_date,
           case when la.stock_item_id is null then null
                else round(coalesce(u.used, 0), ${decimals})::text end as used,
           case when la.stock_item_id is null then null
                else coalesce(u.used, 0) > la.quantity end as short,
           case when la.stock_item_id is null then null
                else round(coalesce(u.used_to_horizon, 0), ${decimals})::text end as used_to_horizon,
           case when la.stock_item_id is null then null
                else coalesce(u.used_to_horizon, 0) > la.quantity end as short_at_horizon
    from ${stockItem}
    left join latest la on la.stock_item_id = ${stockItem.id}
    left join used u on u.stock_item_id = ${stockItem.id}
    where ${stockItem.organizationId} = ${org}
    order by ${stockItem.nameKey}
  `);

  const [missing] = await db.execute<{ products: number; doughs: string[] | null }>(sql`
    select
      (select count(*)::int from ${product}
        where ${product.organizationId} = ${org} and ${product.active}
          and not exists (select 1 from ${recipeLine}
                          where ${recipeLine.productId} = ${product.id} and ${recipeLine.organizationId} = ${org})) as products,
      (select array_agg(${dough.name} order by ${dough.nameKey}) from ${dough}
        where ${dough.organizationId} = ${org} and ${dough.active}
          and not exists (select 1 from ${recipeLine}
                          where ${recipeLine.doughId} = ${dough.id} and ${recipeLine.organizationId} = ${org})) as doughs
  `);

  return {
    items: rows.map((row) => toRow(row)),
    horizonEnd,
    productsWithoutRecipe: missing?.products ?? 0,
    doughsWithoutLines: missing?.doughs ?? [],
  };
}

function toRow(row: {
  id: string;
  name: string;
  kind: StockItemKind;
  unit: StockUnit;
  active: boolean;
  count_quantity: string | null;
  count_date: string | null;
  used: string | null;
  short: boolean | null;
  used_to_horizon: string | null;
  short_at_horizon: boolean | null;
}): StockOnHandRow {
  const base = { stockItemId: row.id, name: row.name, kind: row.kind, unit: row.unit, active: row.active };
  if (row.count_quantity === null || row.count_date === null || row.used === null || row.used_to_horizon === null) {
    return {
      ...base,
      lastCount: null,
      usedSince: null,
      onHand: null,
      negative: false,
      projected: null,
      projectedNegative: false,
    };
  }
  const negative = row.short === true;
  const projectedNegative = row.short_at_horizon === true;
  return {
    ...base,
    lastCount: { quantity: plainDecimal(row.count_quantity), date: row.count_date },
    usedSince: plainDecimal(row.used),
    onHand: remaining(row.count_quantity, row.used, negative),
    negative,
    projected: remaining(row.count_quantity, row.used_to_horizon, projectedNegative),
    projectedNegative,
  };
}

/** Count − rounded usage, without trailing zeros; "-0" when short by less than the display shows. */
function remaining(count: string, used: string, short: boolean): string {
  const left = plainDecimal(subtract(count, used));
  return short && left === "0" ? "-0" : left;
}

/** a − b for decimal text, exactly: scaled to whole numbers with BigInt. */
function subtract(a: string, b: string): string {
  const places = Math.max(fractionDigits(a), fractionDigits(b));
  const scaled = (value: string) => BigInt(value.replace(".", "") + "0".repeat(places - fractionDigits(value)));
  const difference = scaled(a) - scaled(b);
  const sign = difference < BigInt(0) ? "-" : "";
  const digits = (difference < BigInt(0) ? -difference : difference).toString().padStart(places + 1, "0");
  return places === 0 ? sign + digits : `${sign}${digits.slice(0, -places)}.${digits.slice(-places)}`;
}

function fractionDigits(value: string): number {
  const point = value.indexOf(".");
  return point === -1 ? 0 : value.length - point - 1;
}
