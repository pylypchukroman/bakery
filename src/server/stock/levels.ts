import { sql } from "drizzle-orm";
import { addDays } from "../dates";
import { getDb } from "../db/client";
import { listDemand, type DemandEntry } from "../demand";
import { stockCount, stockCountLine, stockItem } from "../db/schema";
import { deliveredQuantities } from "../orders";
import { getRecipeUsage, type ProductQuantity, type RecipeUsage, type StockItemQuantities } from "../recipes";
import { ROLES } from "../organizations/roles";
import { Ratio } from "../ratio";
import { requireRole, type RequestContext } from "../request-context";
import { onOrderBetween, receivedSinceCount } from "./arrivals";
import { COUNTED_DECIMALS, usedUp, type StockItemKind, type StockUnit } from "./values";

// The stock arithmetic shared by Stock on Hand, its projection and the Purchase List, so the pages
// can't disagree (ADR-0004, ADR-0005). For each Stock Item, at `today`:
// - held: its latest Stock Count dated up to today, plus the Purchase Orders received after that
//   count's date and up to today (arrivals.ts);
// - used today: the Orders delivered after that count's date and up to today, × Recipe usage;
// - up to the item's own last day ("until"): used today plus the Demand × Recipe usage of each
//   Delivery Date from tomorrow to until, and held plus the open Purchase Orders expected from today
//   to until.
//
// Every figure is non-negative, as Ratio requires: counts and receipts are checked >= 0 in the
// schema (so held is too); Recipe quantities, yields and Order quantities > 0; listDemand returns
// only entries above 0. So used is never negative either, and Ratio.fromNumber throws on a negative
// quantity rather than charge it.
//
// Counts, receipts and Purchase Orders are summed in Postgres. Usage is worked out here, exactly:
// the delivered quantities (orders module) and Demand times each Product's exact Stock Item
// quantity per unit (the recipes module's Recipe usage). An "each" Stock Item is used up in whole
// pieces: each usage total is rounded up to a whole number first (0.72 eggs is 1 egg), which never
// shows more on hand than the exact usage allows. Then the figure is rounded once to the unit's
// display decimals (COUNTED_DECIMALS); whether the Stock Item is short is decided before that.

/** Decimals the "exact" usage is given to; a figure that doesn't end within them is rounded up. */
const EXACT_PLACES = 20;

/** One Stock Item's stock figures; numbers are decimal text, and mean nothing when `count` is null. */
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
  /** Used after the count's date and up to today, rounded to the unit's decimals ("each" rounded up to whole pieces). */
  usedToday: string;
  shortToday: boolean;
  /** The last day (yyyy-mm-dd) the figures below run to. */
  until: string;
  /** Ordered on open Purchase Orders expected from today to until. */
  onOrder: string;
  /** Held + on order. */
  heldAtUntil: string;
  /** Used today + Demand × Recipe from tomorrow to until, rounded to the unit's decimals ("each" up to whole pieces)… */
  usedToUntil: string;
  /** …and exactly (rounded up at the 20th decimal when it doesn't end before; "each" in whole pieces). */
  usedToUntilExact: string;
  shortAtUntil: boolean;
};

/** Most days asked of Demand in one call (its own limit is larger). */
const DEMAND_CHUNK_DAYS = 60;

/**
 * Every Stock Item of the Organization, by name, with its stock figures at `today` (the
 * Organization's date at `now`, which also decides each day's Order Cutoff). Figures run to
 * `untilByStockItem[id]`, or to `until` for items not listed. Pass `usage` when the caller has
 * already read Recipe usage, so it is read once. Every role may read it.
 */
export async function listStockLevels(
  ctx: RequestContext,
  input: { today: string; now: Date; until: string; untilByStockItem?: Map<string, string>; usage?: RecipeUsage },
): Promise<StockLevel[]> {
  requireRole(ctx, ...ROLES);
  const org = ctx.organizationId;
  const { today, now, until } = input;
  const windows = [...(input.untilByStockItem ?? new Map<string, string>())].map(([id, last]) => ({ stock_item_id: id, until: last }));
  const lastDay = [until, ...windows.map((w) => w.until)].reduce((a, b) => (a > b ? a : b));
  // Future days charge Demand (Orders, or the Forecast while it is larger before the cutoff); today
  // and earlier charge the Orders delivered. Every Demand date is after today, so after any count.
  const upcoming = await demandBetween(ctx, addDays(today, 1), lastDay, now);
  const rows = await getDb().execute<Row>(sql`
    with windows as (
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
    on_order as (${onOrderBetween(org, today, sql`windows`)})
    select ${stockItem.id} as id, ${stockItem.name} as name, ${stockItem.kind} as kind,
           ${stockItem.unit} as unit, ${stockItem.active} as active,
           ${stockItem.preferredSupplierId} as supplier_id,
           ${stockItem.packSize}::text as pack_size,
           ${stockItem.safetyStock}::text as safety_stock,
           la.quantity::text as count_quantity,
           la.date::text as count_date,
           coalesce(rc.quantity, 0)::text as received,
           (la.quantity + coalesce(rc.quantity, 0))::text as held,
           w.until::text as until,
           coalesce(oo.quantity, 0)::text as on_order,
           (la.quantity + coalesce(rc.quantity, 0) + coalesce(oo.quantity, 0))::text as held_at_until
    from ${stockItem}
    join windows w on w.stock_item_id = ${stockItem.id}
    left join latest la on la.stock_item_id = ${stockItem.id}
    left join received rc on rc.stock_item_id = ${stockItem.id}
    left join on_order oo on oo.stock_item_id = ${stockItem.id}
    where ${stockItem.organizationId} = ${org}
    order by ${stockItem.nameKey}
  `);

  // Delivered Orders are read from the day after the earliest latest count that is before today.
  const countDates = rows.flatMap((r) => (r.count_date !== null && r.count_date < today ? [r.count_date] : []));
  const firstDelivered = countDates.length === 0 ? null : addDays(countDates.reduce((a, b) => (a < b ? a : b)), 1);
  const [usage, delivered] = await Promise.all([
    input.usage ?? getRecipeUsage(ctx),
    firstDelivered === null ? [] : deliveredQuantities(ctx, { from: firstDelivered, to: today }),
  ]);
  // Delivered quantities and Demand entries share the { productId, deliveryDate, quantity } shape,
  // so Recipe usage reads both as they come. Each distinct window is asked once.
  const usedBetween = (entries: Dated[]) => {
    const asked = new Map<string, StockItemQuantities>();
    return (after: string, upTo: string): StockItemQuantities => {
      const key = `${after}|${upTo}`;
      let used = asked.get(key);
      if (!used) {
        used = usage.stockItemsUsed(entries.filter((e) => e.deliveryDate > after && e.deliveryDate <= upTo));
        asked.set(key, used);
      }
      return used;
    };
  };
  const deliveredBetween = usedBetween(delivered);
  const upcomingBetween = usedBetween(upcoming);

  return rows.map((row) => {
    const exactToday = row.count_date === null ? Ratio.zero : (deliveredBetween(row.count_date, today).get(row.id) ?? Ratio.zero);
    const exactToUntil = exactToday.plus(upcomingBetween(today, row.until).get(row.id) ?? Ratio.zero);
    // "each" is used up in whole pieces: each total rounded up, never below the exact usage.
    const usedToday = usedUp(exactToday, row.unit);
    const usedToUntil = usedUp(exactToUntil, row.unit);
    const places = COUNTED_DECIMALS[row.unit];
    return toLevel(row, {
      usedToday: usedToday.format(places, { fixed: true }),
      shortToday: row.held !== null && usedToday.isGreaterThan(Ratio.parse(row.held)),
      usedToUntil: usedToUntil.format(places, { fixed: true }),
      usedToUntilExact: usedToUntil.formatUp(EXACT_PLACES),
      shortAtUntil: row.held_at_until !== null && usedToUntil.isGreaterThan(Ratio.parse(row.held_at_until)),
    });
  });
}

/** A quantity of a Product on a Delivery Date: a delivered quantity or a Demand entry. */
type Dated = ProductQuantity & { deliveryDate: string };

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
  until: string;
  on_order: string;
  held_at_until: string | null;
};

type Usage = Pick<StockLevel, "usedToday" | "shortToday" | "usedToUntil" | "usedToUntilExact" | "shortAtUntil">;

function toLevel(row: Row, usage: Usage): StockLevel {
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
    usedToday: usage.usedToday,
    shortToday: usage.shortToday,
    until: row.until,
    onOrder: row.on_order,
    heldAtUntil: row.held_at_until ?? "0",
    usedToUntil: usage.usedToUntil,
    usedToUntilExact: usage.usedToUntilExact,
    shortAtUntil: usage.shortAtUntil,
  };
}
