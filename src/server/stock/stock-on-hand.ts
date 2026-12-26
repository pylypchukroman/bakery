import { sql } from "drizzle-orm";
import { addDays, todayIn } from "../dates";
import { getDb } from "../db/client";
import { listDemand } from "../demand";
import { prep, order, orderLine, product, recipeLine, stockCount, stockCountLine, stockItem } from "../db/schema";
import { getOrganization } from "../organizations";
import { ROLES } from "../organizations/roles";
import { requireRole, type RequestContext } from "../request-context";
import { onOrderBetween, receivedSinceCount } from "./arrivals";
import { plainDecimal } from "./decimals";
import { UNIT_DECIMALS, type StockItemKind, type StockUnit } from "./values";

// Stock on Hand today, calculated on every read and never stored (ADR-0004, ADR-0005): a Stock Item's
// latest Stock Count (dated up to today) minus its usage since, plus the Purchase Orders received
// after that count's date and up to today (see arrivals.ts). Until the Production Plan exists,
// usage is the Orders delivered after that count's date and up to today, multiplied through
// Recipes: a Product Recipe is per unit; a Prep Recipe is a batch, so each of its lines counts
// line ÷ yield per kg, l or piece of Prep used (lines are stored in the Prep's yield unit).
//
// The sums run in Postgres numeric. Dividing by a yield can give a repeating decimal, which
// Postgres carries to at least 16 significant digits; "used since" is then rounded once to the
// unit's display decimals and "on hand" is the count plus received minus that rounded figure, so
// the numbers on screen always add up (received quantities are already at the unit's decimals). Whether the Stock Item is short is decided before rounding.
//
// Projected Stock on Hand runs on to the end of the horizon (today + 7 days), charging each day
// after today its Demand × Recipe (ADR-0005): Orders once the Order Cutoff has passed, the larger
// of Orders and Forecast before it, so days whose Orders aren't in yet still use flour and butter.
// It adds the open Purchase Orders expected from today to the horizon end; one whose expected date
// has passed never arrived and adds nothing until it is received. "Will we run out of butter this week?"

/** A quantity left, and whether the Stock Item is short there; "-0" when short by less than the display shows. */
export type Remaining = { value: string; short: boolean };

/** One Stock Item's last count, usage since, Stock on Hand today and Projected Stock on Hand. */
export type StockItemOnHand = {
  stockItemId: string;
  name: string;
  kind: StockItemKind;
  unit: StockUnit;
  active: boolean;
  /** The latest Stock Count of this item, or null if it has never been counted. */
  lastCount: { quantity: string; date: string } | null;
  /** Usage charged since the latest count, rounded to the unit's decimals; null when never counted. */
  usedSince: string | null;
  /** Received on Purchase Orders dated after the latest count and up to today; null when never counted. */
  receivedSince: string | null;
  /** Latest count − used since + received since; null when never counted. */
  onHand: Remaining | null;
  /** Ordered on open Purchase Orders expected from today to the horizon end; null when never counted. */
  onOrder: string | null;
  /** Latest count + received since + on order − usage up to the horizon end; null when never counted. */
  projected: Remaining | null;
};

export type StockOnHand = {
  items: StockItemOnHand[];
  /** The last day the projection charges Demand for (yyyy-mm-dd): today + the horizon. */
  horizonEnd: string;
  /** Active Products with no Recipe lines: their Orders and Demand use up no stock. */
  productsWithoutRecipe: number;
  /** Active Preps with no Recipe lines, by name: Products using them charge nothing for them. */
  prepsWithoutLines: string[];
};

/**
 * Deepest Prep nesting followed. Saving a Recipe refuses cycles, so real Recipes never get near
 * this; it only stops a runaway query on corrupted data, where deeper lines would go uncharged.
 */
const MAX_PREP_DEPTH = 32;

/** Days ahead the projection looks. A setting can come later. */
const HORIZON_DAYS = 7;

/** Every Stock Item of the Organization, by name, with Stock on Hand today and projected to the horizon end. Every role may see it. */
export async function listStockOnHand(ctx: RequestContext): Promise<StockOnHand> {
  requireRole(ctx, ...ROLES);
  const org = ctx.organizationId;
  const today = todayIn((await getOrganization(ctx)).timezone);
  const horizonEnd = addDays(today, HORIZON_DAYS);
  // Future days charge Demand (Orders, or the Forecast while it is larger before the cutoff); today
  // and earlier charge the Orders delivered. Every Demand date is after today, so after any count.
  const upcoming = (await listDemand(ctx, { from: addDays(today, 1), to: horizonEnd })).map((d) => ({
    product_id: d.productId,
    quantity: d.quantity,
  }));
  const db = getDb();
  const decimals = sql`case ${stockItem.unit} ${sql.join(
    Object.entries(UNIT_DECIMALS).map(([unit, places]) => sql`when ${unit}::stock_unit then ${places}::int`),
    sql` `,
  )} end`;

  const rows = await db.execute<StockItemRow>(sql`
    with recursive expand(product_id, prep_id, stock_item_id, factor, depth) as (
      select ${recipeLine.productId}, ${recipeLine.componentPrepId}, ${recipeLine.componentStockItemId},
             ${recipeLine.quantity}::numeric, 0
      from ${recipeLine}
      where ${recipeLine.organizationId} = ${org} and ${recipeLine.productId} is not null
      union all
      select e.product_id, ${recipeLine.componentPrepId}, ${recipeLine.componentStockItemId},
             e.factor * ${recipeLine.quantity} / ${prep.yieldQuantity}, e.depth + 1
      from expand e
      join ${prep} on ${prep.id} = e.prep_id and ${prep.organizationId} = ${org}
      join ${recipeLine} on ${recipeLine.prepId} = e.prep_id and ${recipeLine.organizationId} = ${org}
      where e.depth < ${MAX_PREP_DEPTH}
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
    received as (${receivedSinceCount(org, sql`latest`, today)}),
    on_order as (${onOrderBetween(org, today, horizonEnd)}),
    delivered as (
      select pu.stock_item_id, sum(${orderLine.quantity} * pu.per_unit) as used
      from latest la
      join per_unit pu on pu.stock_item_id = la.stock_item_id
      join ${orderLine} on ${orderLine.productId} = pu.product_id and ${orderLine.organizationId} = ${org}
      join ${order} on ${order.id} = ${orderLine.orderId} and ${order.organizationId} = ${org}
      where ${order.deliveryDate} > la.date and ${order.deliveryDate} <= ${today}
      group by pu.stock_item_id
    ),
    demand as (
      select d.product_id, sum(d.quantity) as quantity
      from jsonb_to_recordset(${JSON.stringify(upcoming)}::jsonb) as d(product_id text, quantity numeric)
      group by d.product_id
    ),
    upcoming as (
      select pu.stock_item_id, sum(d.quantity * pu.per_unit) as used
      from per_unit pu
      join demand d on d.product_id = pu.product_id
      group by pu.stock_item_id
    ),
    used as (
      select ${stockItem.id} as stock_item_id,
             coalesce(dl.used, 0) as used_today,
             coalesce(dl.used, 0) + coalesce(up.used, 0) as used_to_horizon
      from ${stockItem}
      left join delivered dl on dl.stock_item_id = ${stockItem.id}
      left join upcoming up on up.stock_item_id = ${stockItem.id}
      where ${stockItem.organizationId} = ${org}
    )
    select ${stockItem.id} as id, ${stockItem.name} as name, ${stockItem.kind} as kind,
           ${stockItem.unit} as unit, ${stockItem.active} as active,
           la.quantity::text as count_quantity,
           la.date::text as count_date,
           coalesce(rc.quantity, 0)::text as received,
           (la.quantity + coalesce(rc.quantity, 0))::text as held,
           round(coalesce(u.used_today, 0), ${decimals})::text as used_today,
           coalesce(u.used_today, 0) > la.quantity + coalesce(rc.quantity, 0) as short_today,
           coalesce(oo.quantity, 0)::text as on_order,
           (la.quantity + coalesce(rc.quantity, 0) + coalesce(oo.quantity, 0))::text as held_at_horizon,
           round(coalesce(u.used_to_horizon, 0), ${decimals})::text as used_to_horizon,
           coalesce(u.used_to_horizon, 0) > la.quantity + coalesce(rc.quantity, 0) + coalesce(oo.quantity, 0) as short_at_horizon
    from ${stockItem}
    left join latest la on la.stock_item_id = ${stockItem.id}
    left join received rc on rc.stock_item_id = ${stockItem.id}
    left join on_order oo on oo.stock_item_id = ${stockItem.id}
    left join used u on u.stock_item_id = ${stockItem.id}
    where ${stockItem.organizationId} = ${org}
    order by ${stockItem.nameKey}
  `);

  const [missing] = await db.execute<{ products: number; preps: string[] | null }>(sql`
    select
      (select count(*)::int from ${product}
        where ${product.organizationId} = ${org} and ${product.active}
          and not exists (select 1 from ${recipeLine}
                          where ${recipeLine.productId} = ${product.id} and ${recipeLine.organizationId} = ${org})) as products,
      (select array_agg(${prep.name} order by ${prep.nameKey}) from ${prep}
        where ${prep.organizationId} = ${org} and ${prep.active}
          and not exists (select 1 from ${recipeLine}
                          where ${recipeLine.prepId} = ${prep.id} and ${recipeLine.organizationId} = ${org})) as preps
  `);

  return {
    items: rows.map((row) => toRow(row)),
    horizonEnd,
    productsWithoutRecipe: missing?.products ?? 0,
    prepsWithoutLines: missing?.preps ?? [],
  };
}

/** A row of the Stock on Hand query; the count and usage columns mean nothing when count_quantity is null. */
type StockItemRow = {
  id: string;
  name: string;
  kind: StockItemKind;
  unit: StockUnit;
  active: boolean;
  count_quantity: string | null;
  count_date: string | null;
  received: string;
  /** Latest count + received since. */
  held: string;
  used_today: string;
  short_today: boolean | null;
  on_order: string;
  /** Held + on order. */
  held_at_horizon: string;
  used_to_horizon: string;
  short_at_horizon: boolean | null;
};

function toRow(row: StockItemRow): StockItemOnHand {
  const base = { stockItemId: row.id, name: row.name, kind: row.kind, unit: row.unit, active: row.active };
  if (row.count_quantity === null || row.count_date === null) {
    return { ...base, lastCount: null, usedSince: null, receivedSince: null, onOrder: null, onHand: null, projected: null };
  }
  return {
    ...base,
    lastCount: { quantity: plainDecimal(row.count_quantity), date: row.count_date },
    usedSince: plainDecimal(row.used_today),
    receivedSince: plainDecimal(row.received),
    onOrder: plainDecimal(row.on_order),
    onHand: remaining(row.held, row.used_today, row.short_today === true),
    projected: remaining(row.held_at_horizon, row.used_to_horizon, row.short_at_horizon === true),
  };
}

/** Held − rounded usage, without trailing zeros; "-0" when short by less than the display shows. */
function remaining(held: string, used: string, short: boolean): Remaining {
  const left = plainDecimal(subtract(held, used));
  return { value: short && left === "0" ? "-0" : left, short };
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
