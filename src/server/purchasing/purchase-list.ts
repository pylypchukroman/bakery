import { addDays, momentBefore, todayIn } from "../dates";
import { getOrganization } from "../organizations";
import { requireRole, type RequestContext } from "../request-context";
import {
  Dec,
  HORIZON_DAYS,
  listStockItems,
  listStockLevels,
  plainDecimal,
  COUNTED_DECIMALS,
  type StockLevel,
  type StockUnit,
} from "../stock";
import { firstOrderableDelivery, nextDeliveryAfter } from "./deliveries";
import { overduePurchaseOrders, type OverduePurchaseOrder } from "./purchase-orders";
import { listSuppliers, orderDeadline, type Supplier } from "./suppliers";
import { PURCHASING_ROLES } from "./values";

// The Purchase List: what to order from each Supplier now, and by when.
//
// For a Supplier, D1 is the next delivery you can still order for (deliveries.ts) and D2 the
// delivery weekday after it. What you order now has to last until D2's delivery arrives, so a
// Stock Item's expected stock on the morning of D2 is the shared stock arithmetic (stock/levels.ts)
// run to the day before D2: Stock on Hand today − Demand × Recipe from tomorrow to the day before
// D2 + open Purchase Orders expected from today to the day before D2 (an overdue one adds nothing).
// The order is Safety Stock − that, when positive, rounded up to whole packs; with no pack size,
// rounded up to the unit's decimals (whole pieces for "each"). Usage is taken exactly, before any
// rounding, except that an "each" Stock Item is used up in whole pieces (levels.ts), so a shortage
// smaller than the display still orders the smallest quantity shown.
//
// Stock Items with no preferred Supplier, or whose Supplier has no delivery days or is inactive
// (it can't be ordered from), go in the "No Supplier" group with their shortfall at the end of the
// 7-day horizon, the same day Projected Stock on Hand runs to. Stock Items never counted are
// listed as needing a count, never given a made-up quantity. Inactive Stock Items are left out.
//
// An open Purchase Order whose expected date has passed counts for nothing (ADR-0005), but a line
// whose Stock Item is on one names it, so the bakery receives or deletes it rather than ordering twice.

/** One Stock Item to order: the quantity in its unit, and in packs when it has a pack size. */
export type PurchaseListLine = {
  stockItemId: string;
  name: string;
  unit: StockUnit;
  /** In the Stock Item's unit: whole packs when it has a pack size. */
  quantity: string;
  /** Number of packs, or null without a pack size. */
  packs: number | null;
  packSize: string | null;
  /**
   * The Stock Item's lines on overdue open Purchase Orders (expected before today, not received), by
   * expected date; left out when there are none. They count for nothing above, so the bakery should
   * receive or delete them.
   */
  overdue?: OverduePurchaseOrder[];
};

/** What to order from one Supplier for D1, to last until D2. */
export type PurchaseListGroup = {
  supplierId: string;
  supplierName: string;
  /** yyyy-mm-dd: the next delivery that can still be ordered for. */
  d1: string;
  /** yyyy-mm-dd: the delivery after D1. */
  d2: string;
  /** D1's Order Deadline, on the Organization's wall clock. */
  orderBy: { date: string; time: string };
  /** By Stock Item name; never empty. */
  lines: PurchaseListLine[];
};

export type PurchaseList = {
  /** yyyy-mm-dd, in the Organization's timezone. */
  today: string;
  /** Suppliers with something to order, by name. */
  suppliers: PurchaseListGroup[];
  /** Stock Items with no orderable Supplier, short of Safety Stock at the horizon end. */
  noSupplier: { horizonEnd: string; lines: PurchaseListLine[] };
  /** Active Stock Items with no Stock Count yet, by name. */
  needsCount: { stockItemId: string; name: string }[];
};

/** The Purchase List at `now`. For production and org_admin; bakers see none of purchasing. */
export async function getPurchaseList(ctx: RequestContext, now: Date): Promise<PurchaseList> {
  requireRole(ctx, ...PURCHASING_ROLES);
  const { timezone } = await getOrganization(ctx);
  const today = todayIn(timezone, now);
  const horizonEnd = addDays(today, HORIZON_DAYS);

  const deliveries = new Map<string, { supplier: Supplier; d1: string; d2: string }>();
  for (const supplier of await listSuppliers(ctx)) {
    if (!supplier.active) continue;
    const d1 = firstOrderableDelivery(supplier, timezone, now);
    if (d1 === null) continue;
    deliveries.set(supplier.id, { supplier, d1, d2: nextDeliveryAfter(supplier, d1) });
  }

  // Each Supplier's Stock Items run to the day before its D2; the others to the horizon end.
  const untilByStockItem = new Map<string, string>();
  for (const item of await listStockItems(ctx)) {
    const delivery = item.supplierId === null ? undefined : deliveries.get(item.supplierId);
    if (delivery) untilByStockItem.set(item.id, addDays(delivery.d2, -1));
  }
  const levels = (await listStockLevels(ctx, { today, now, until: horizonEnd, untilByStockItem })).filter((l) => l.active);
  const overdue = await overduePurchaseOrders(ctx, today);
  const toLine = (level: StockLevel) => orderFor(level).map((line) => withOverdue(line, overdue.get(level.stockItemId)));

  const suppliers: PurchaseListGroup[] = [];
  for (const { supplier, d1, d2 } of deliveries.values()) {
    const lines = levels.filter((l) => l.supplierId === supplier.id).flatMap(toLine);
    if (lines.length === 0) continue;
    suppliers.push({
      supplierId: supplier.id,
      supplierName: supplier.name,
      d1,
      d2,
      orderBy: momentBefore(d1, orderDeadline(supplier)),
      lines,
    });
  }

  return {
    today,
    suppliers,
    noSupplier: {
      horizonEnd,
      lines: levels.filter((l) => l.supplierId === null || !deliveries.has(l.supplierId)).flatMap(toLine),
    },
    needsCount: levels.filter((l) => l.count === null).map((l) => ({ stockItemId: l.stockItemId, name: l.name })),
  };
}

/** A line with the Stock Item's overdue Purchase Orders, when it has any. */
function withOverdue(line: PurchaseListLine, overdue: OverduePurchaseOrder[] | undefined): PurchaseListLine {
  return overdue ? { ...line, overdue } : line;
}

/** The order for one counted Stock Item, as a one-line list; empty when it has enough or was never counted. */
function orderFor(level: StockLevel): PurchaseListLine[] {
  if (level.count === null) return [];
  // Safety Stock − (held + on order − usage), exactly.
  const shortfall = Dec.parse(level.safetyStock).minus(Dec.parse(level.heldAtUntil)).plus(Dec.parse(level.usedToUntilExact));
  if (shortfall.units <= BigInt(0)) return [];
  const base = { stockItemId: level.stockItemId, name: level.name, unit: level.unit, packSize: level.packSize && plainDecimal(level.packSize) };
  if (level.packSize === null) return [{ ...base, quantity: shortfall.ceilTo(COUNTED_DECIMALS[level.unit]).toString(), packs: null }];
  const pack = Dec.parse(level.packSize);
  const packs = shortfall.ceilDiv(pack);
  return [{ ...base, quantity: pack.times(packs).toString(), packs: Number(packs) }];
}
