import { sql } from "drizzle-orm";
import { addDays } from "../dates";
import { getDb } from "../db/client";
import { listDemand, type DemandEntry } from "../demand";
import { prep, order, orderLine, recipeLine, stockCount, stockCountLine, stockItem } from "../db/schema";
import { ROLES } from "../organizations/roles";
import { requireRole, type RequestContext } from "../request-context";
import { onOrderBetween, receivedSinceCount } from "./arrivals";
import { UNIT_DECIMALS, type StockItemKind, type StockUnit } from "./values";

// The stock arithmetic shared by Stock on Hand, its projection and the Purchase List, so the pages
// can't disagree (ADR-0004, ADR-0005). For each Stock Item, at `today`:
// - held: its latest Stock Count dated up to today, plus the Purchase Orders received after that
//   count's date and up to today (arrivals.ts);
// - used today: the Orders delivered after that count's date and up to today, through Recipes;
// - up to the item's own last day ("until"): used today plus the Demand × Recipe of each Delivery
//   Date from tomorrow to until, and held plus the open Purchase Orders expected from today to until.
//
// Recipes: a Product Recipe is per unit; a Prep Recipe is a batch, so each of its lines counts
// line ÷ yield per kg, l or piece of Prep used (lines are stored in the Prep's yield unit). The sums
// run in Postgres numeric. Dividing by a yield can give a repeating decimal, which Postgres carries
// to at least 16 significant digits; usage is given both exactly and rounded once to the unit's
// display decimals. Whether the Stock Item is short is decided before rounding.

/** One Stock Item's stock figures; numbers are Postgres numeric text, and mean nothing when `count` is null. */
export type StockLevel = {
  stockItemId: string;
  name: string;
  kind: StockItemKind;
  unit: StockUnit;
  active: boolean;
  supplierId: string | null;
  packSize: string | null;
  safetyStock: string;
  /** The latest Stock Count dated up to today, or null if it has never been counted. */
  count: { quantity: string; date: string } | null;
  /** Received after the count's date and up to today. */
  received: string;
  /** Count + received. */
  held: string;
  /** Used after the count's date and up to today, rounded to the unit's decimals. */
  usedToday: string;
  shortToday: boolean;
  /** The last day (yyyy-mm-dd) the figures below run to. */
  until: string;
  /** Ordered on open Purchase Orders expected from today to until. */
  onOrder: string;
  /** Held + on order. */
  heldAtUntil: string;
  /** Used today + Demand × Recipe from tomorrow to until, rounded to the unit's decimals… */
  usedToUntil: string;
  /** …and exactly. */
  usedToUntilExact: string;
  shortAtUntil: boolean;
};

/**
 * Deepest Prep nesting followed. Saving a Recipe refuses cycles, so real Recipes never get near
 * this; it only stops a runaway query on corrupted data, where deeper lines would go uncharged.
 */
const MAX_PREP_DEPTH = 32;

/** Most days asked of Demand in one call (its own limit is larger). */
const DEMAND_CHUNK_DAYS = 60;

/**
 * Every Stock Item of the Organization, by name, with its stock figures at `today` (the
 * Organization's date at `now`, which also decides each day's Order Cutoff). Figures run to
 * `untilByStockItem[id]`, or to `until` for items not listed. Every role may read it.
 */
export async function listStockLevels(
  ctx: RequestContext,
  input: { today: string; now: Date; until: string; untilByStockItem?: Map<string, string> },
): Promise<StockLevel[]> {
  requireRole(ctx, ...ROLES);
  const org = ctx.organizationId;
  const { today, now, until } = input;
  const windows = [...(input.untilByStockItem ?? new Map<string, string>())].map(([id, last]) => ({ stock_item_id: id, until: last }));
  const lastDay = [until, ...windows.map((w) => w.until)].reduce((a, b) => (a > b ? a : b));
  // Future days charge Demand (Orders, or the Forecast while it is larger before the cutoff); today
  // and earlier charge the Orders delivered. Every Demand date is after today, so after any count.
  const upcoming = (await demandBetween(ctx, addDays(today, 1), lastDay, now)).map((d) => ({
    product_id: d.productId,
    delivery_date: d.deliveryDate,
    quantity: d.quantity,
  }));
  const decimals = sql`case ${stockItem.unit} ${sql.join(
    Object.entries(UNIT_DECIMALS).map(([unit, places]) => sql`when ${unit}::stock_unit then ${places}::int`),
    sql` `,
  )} end`;

  const rows = await getDb().execute<Row>(sql`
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
    windows as (
      select ${stockItem.id} as stock_item_id, coalesce(w.until, ${until}::date) as until
      from ${stockItem}
      left join jsonb_to_recordset(${JSON.stringify(windows)}::jsonb) as w(stock_item_id text, until date)
             on w.stock_item_id = ${stockItem.id}
      where ${stockItem.organizationId} = ${org}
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
    on_order as (${onOrderBetween(org, today, sql`windows`)}),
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
      select d.product_id, d.delivery_date, d.quantity
      from jsonb_to_recordset(${JSON.stringify(upcoming)}::jsonb) as d(product_id text, delivery_date date, quantity numeric)
    ),
    upcoming as (
      select pu.stock_item_id, sum(d.quantity * pu.per_unit) as used
      from per_unit pu
      join windows w on w.stock_item_id = pu.stock_item_id
      join demand d on d.product_id = pu.product_id and d.delivery_date <= w.until
      group by pu.stock_item_id
    ),
    used as (
      select ${stockItem.id} as stock_item_id,
             coalesce(dl.used, 0) as used_today,
             coalesce(dl.used, 0) + coalesce(up.used, 0) as used_to_until
      from ${stockItem}
      left join delivered dl on dl.stock_item_id = ${stockItem.id}
      left join upcoming up on up.stock_item_id = ${stockItem.id}
      where ${stockItem.organizationId} = ${org}
    )
    select ${stockItem.id} as id, ${stockItem.name} as name, ${stockItem.kind} as kind,
           ${stockItem.unit} as unit, ${stockItem.active} as active,
           ${stockItem.preferredSupplierId} as supplier_id,
           ${stockItem.packSize}::text as pack_size,
           ${stockItem.safetyStock}::text as safety_stock,
           la.quantity::text as count_quantity,
           la.date::text as count_date,
           coalesce(rc.quantity, 0)::text as received,
           (la.quantity + coalesce(rc.quantity, 0))::text as held,
           round(coalesce(u.used_today, 0), ${decimals})::text as used_today,
           coalesce(u.used_today, 0) > la.quantity + coalesce(rc.quantity, 0) as short_today,
           w.until::text as until,
           coalesce(oo.quantity, 0)::text as on_order,
           (la.quantity + coalesce(rc.quantity, 0) + coalesce(oo.quantity, 0))::text as held_at_until,
           round(coalesce(u.used_to_until, 0), ${decimals})::text as used_to_until,
           coalesce(u.used_to_until, 0)::text as used_to_until_exact,
           coalesce(u.used_to_until, 0) > la.quantity + coalesce(rc.quantity, 0) + coalesce(oo.quantity, 0) as short_at_until
    from ${stockItem}
    join windows w on w.stock_item_id = ${stockItem.id}
    left join latest la on la.stock_item_id = ${stockItem.id}
    left join received rc on rc.stock_item_id = ${stockItem.id}
    left join on_order oo on oo.stock_item_id = ${stockItem.id}
    left join used u on u.stock_item_id = ${stockItem.id}
    where ${stockItem.organizationId} = ${org}
    order by ${stockItem.nameKey}
  `);
  return rows.map(toLevel);
}

/** Demand from `from` to `to` at `now`, asked in chunks; nothing when the range is empty. */
async function demandBetween(ctx: RequestContext, from: string, to: string, now: Date): Promise<DemandEntry[]> {
  const entries: DemandEntry[] = [];
  for (let start = from; start <= to; start = addDays(start, DEMAND_CHUNK_DAYS)) {
    const end = addDays(start, DEMAND_CHUNK_DAYS - 1);
    entries.push(...(await listDemand(ctx, { from: start, to: end < to ? end : to }, now)));
  }
  return entries;
}

type Row = {
  id: string;
  name: string;
  kind: StockItemKind;
  unit: StockUnit;
  active: boolean;
  supplier_id: string | null;
  pack_size: string | null;
  safety_stock: string;
  count_quantity: string | null;
  count_date: string | null;
  received: string;
  held: string | null;
  used_today: string;
  short_today: boolean | null;
  until: string;
  on_order: string;
  held_at_until: string | null;
  used_to_until: string;
  used_to_until_exact: string;
  short_at_until: boolean | null;
};

function toLevel(row: Row): StockLevel {
  return {
    stockItemId: row.id,
    name: row.name,
    kind: row.kind,
    unit: row.unit,
    active: row.active,
    supplierId: row.supplier_id,
    packSize: row.pack_size,
    safetyStock: row.safety_stock,
    count: row.count_quantity === null || row.count_date === null ? null : { quantity: row.count_quantity, date: row.count_date },
    received: row.received,
    held: row.held ?? "0",
    usedToday: row.used_today,
    shortToday: row.short_today === true,
    until: row.until,
    onOrder: row.on_order,
    heldAtUntil: row.held_at_until ?? "0",
    usedToUntil: row.used_to_until,
    usedToUntilExact: row.used_to_until_exact,
    shortAtUntil: row.short_at_until === true,
  };
}
