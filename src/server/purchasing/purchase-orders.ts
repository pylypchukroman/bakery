import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNotNull, isNull, type SQL } from "drizzle-orm";
import { getDb, type Queryable } from "../db/client";
import { purchaseOrder, purchaseOrderLine, stockItem, supplier } from "../db/schema";
import { isRealDate, todayIn } from "../dates";
import { NotFoundError, ValidationError } from "../errors";
import { getOrganization } from "../organizations";
import { requireRole, type RequestContext } from "../request-context";
import { plainDecimal } from "../stock/decimals";
import { UNIT_DECIMALS, type StockUnit } from "../stock/values";
import { getSupplier } from "./suppliers";

export type PurchaseOrderLine = { stockItemId: string; name: string; unit: StockUnit; quantity: string };

/** An open Purchase Order: what was ordered from a Supplier, and the delivery date expected. */
export type PurchaseOrder = {
  id: string;
  supplierId: string;
  supplierName: string;
  /** yyyy-mm-dd */
  expectedDeliveryDate: string;
  /** By Stock Item name; quantities in each Stock Item's unit. */
  lines: PurchaseOrderLine[];
};

export type PurchaseOrderLinesInput = {
  /** yyyy-mm-dd */
  expectedDeliveryDate: string;
  /** Quantities as typed, in each Stock Item's unit. */
  lines: { stockItemId: string; quantity: string }[];
};

/** One line of a received Purchase Order: what was ordered and what actually came. */
export type ReceivedPurchaseOrderLine = {
  stockItemId: string;
  name: string;
  unit: StockUnit;
  orderedQuantity: string;
  receivedQuantity: string;
};

/** A received Purchase Order: fixed for good, its received quantities part of Stock on Hand. */
export type ReceivedPurchaseOrder = {
  id: string;
  supplierId: string;
  supplierName: string;
  /** yyyy-mm-dd */
  expectedDeliveryDate: string;
  /** yyyy-mm-dd */
  receivedDate: string;
  /** By Stock Item name. */
  lines: ReceivedPurchaseOrderLine[];
};

export type ReceiptInput = {
  /** yyyy-mm-dd; today in the Organization's timezone when left out. Never in the future. */
  receivedDate?: string;
  /** The quantity that actually came for every line of the Purchase Order, 0 for a line that didn't. */
  lines: { stockItemId: string; quantity: string }[];
};

/** How many received Purchase Orders the received list shows, latest first. */
const RECENTLY_RECEIVED = 20;

/** Who records and sees Purchase Orders. Bakers see none of purchasing. */
const PURCHASE_ROLES = ["org_admin", "production"] as const;

/** Records a new open Purchase Order for one Supplier. */
export async function createPurchaseOrder(
  ctx: RequestContext,
  input: { supplierId: string } & PurchaseOrderLinesInput,
): Promise<{ id: string }> {
  requireRole(ctx, ...PURCHASE_ROLES);
  assertDate(input.expectedDeliveryDate);
  await assertOrderable(ctx, input.supplierId);
  const id = randomUUID();
  await getDb().transaction(async (tx) => {
    await tx.insert(purchaseOrder).values({
      id,
      organizationId: ctx.organizationId,
      supplierId: input.supplierId,
      expectedDeliveryDate: input.expectedDeliveryDate,
    });
    await insertLines(ctx, tx, id, input.lines);
  });
  return { id };
}

/**
 * Received now: records an unplanned delivery as a Purchase Order already received, in one step.
 * Its quantities are both ordered and received; it was expected on the date it came.
 */
export async function createReceivedPurchaseOrder(
  ctx: RequestContext,
  input: { supplierId: string } & ReceiptInput,
  now: Date = new Date(),
): Promise<{ id: string }> {
  requireRole(ctx, ...PURCHASE_ROLES);
  const receivedDate = await checkedReceivedDate(ctx, input.receivedDate, now);
  await assertOrderable(ctx, input.supplierId);
  const id = randomUUID();
  await getDb().transaction(async (tx) => {
    await tx.insert(purchaseOrder).values({
      id,
      organizationId: ctx.organizationId,
      supplierId: input.supplierId,
      expectedDeliveryDate: receivedDate,
      receivedDate,
    });
    await insertLines(ctx, tx, id, input.lines, { received: true });
  });
  return { id };
}

/** An open Purchase Order of the caller's Organization. */
export async function getPurchaseOrder(ctx: RequestContext, id: string): Promise<PurchaseOrder> {
  requireRole(ctx, ...PURCHASE_ROLES);
  const [order] = await openOrders(ctx, getDb(), eq(purchaseOrder.id, id));
  if (!order) throw new NotFoundError("Purchase Order");
  return order;
}

/** The Organization's open Purchase Orders, by expected delivery date, then Supplier. */
export async function listOpenPurchaseOrders(ctx: RequestContext): Promise<PurchaseOrder[]> {
  requireRole(ctx, ...PURCHASE_ROLES);
  return openOrders(ctx, getDb());
}

/** Replaces the expected date and lines of an open Purchase Order; a received one is refused. */
export async function updatePurchaseOrder(ctx: RequestContext, id: string, input: PurchaseOrderLinesInput): Promise<void> {
  requireRole(ctx, ...PURCHASE_ROLES);
  assertDate(input.expectedDeliveryDate);
  await getDb().transaction(async (tx) => {
    await lockOpen(ctx, tx, id);
    await tx
      .update(purchaseOrder)
      .set({ expectedDeliveryDate: input.expectedDeliveryDate, updatedAt: new Date() })
      .where(eq(purchaseOrder.id, id));
    await tx.delete(purchaseOrderLine).where(eq(purchaseOrderLine.purchaseOrderId, id));
    await insertLines(ctx, tx, id, input.lines);
  });
}

/** Deletes an open Purchase Order and its lines: it no longer counts as on its way. A received one is refused. */
export async function deletePurchaseOrder(ctx: RequestContext, id: string): Promise<void> {
  requireRole(ctx, ...PURCHASE_ROLES);
  await getDb().transaction(async (tx) => {
    await lockOpen(ctx, tx, id);
    await tx.delete(purchaseOrder).where(eq(purchaseOrder.id, id));
  });
}

/**
 * Receives an open Purchase Order: the quantity delivered on each line and the date it came.
 * A Purchase Order is received once; after that it can't be edited, deleted or received again.
 */
export async function receivePurchaseOrder(
  ctx: RequestContext,
  id: string,
  input: ReceiptInput,
  now: Date = new Date(),
): Promise<void> {
  requireRole(ctx, ...PURCHASE_ROLES);
  const receivedDate = await checkedReceivedDate(ctx, input.receivedDate, now);
  await getDb().transaction(async (tx) => {
    await lockOpen(ctx, tx, id);
    const ordered = await tx
      .select({ lineId: purchaseOrderLine.id, stockItemId: purchaseOrderLine.stockItemId, name: stockItem.name, unit: stockItem.unit })
      .from(purchaseOrderLine)
      .innerJoin(stockItem, eq(stockItem.id, purchaseOrderLine.stockItemId))
      .where(eq(purchaseOrderLine.purchaseOrderId, id));
    const given = new Map<string, string>();
    for (const line of input.lines) {
      const onOrder = ordered.find((o) => o.stockItemId === line.stockItemId);
      if (!onOrder) throw new ValidationError("Only the Stock Items on the Purchase Order can be received.");
      if (given.has(line.stockItemId)) throw new ValidationError(`${onOrder.name} is received twice.`);
      given.set(line.stockItemId, line.quantity);
    }
    for (const line of ordered) {
      const places = UNIT_DECIMALS[line.unit];
      const quantity = parseQuantity(given.get(line.stockItemId) ?? "", places, { zero: true });
      if (quantity === null) {
        throw new ValidationError(
          `${line.name}: enter the quantity received in ${line.unit}, 0 or more, written like 12.5 or 0.5, with at most ${places} decimals.`,
        );
      }
      await tx.update(purchaseOrderLine).set({ receivedQuantity: quantity }).where(eq(purchaseOrderLine.id, line.lineId));
    }
    await tx.update(purchaseOrder).set({ receivedDate, updatedAt: new Date() }).where(eq(purchaseOrder.id, id));
  });
}

/** The Organization's most recently received Purchase Orders, latest received first. */
export async function listReceivedPurchaseOrders(ctx: RequestContext): Promise<ReceivedPurchaseOrder[]> {
  requireRole(ctx, ...PURCHASE_ROLES);
  const db = getDb();
  const orders = await db
    .select({
      id: purchaseOrder.id,
      supplierId: purchaseOrder.supplierId,
      supplierName: supplier.name,
      expectedDeliveryDate: purchaseOrder.expectedDeliveryDate,
      receivedDate: purchaseOrder.receivedDate,
    })
    .from(purchaseOrder)
    .innerJoin(supplier, eq(supplier.id, purchaseOrder.supplierId))
    .where(and(eq(purchaseOrder.organizationId, ctx.organizationId), isNotNull(purchaseOrder.receivedDate)))
    .orderBy(desc(purchaseOrder.receivedDate), desc(purchaseOrder.updatedAt))
    .limit(RECENTLY_RECEIVED);
  const lines = await linesOf(db, orders.map((o) => o.id));
  return orders.map((order) => ({
    ...order,
    receivedDate: order.receivedDate ?? "",
    lines: lines
      .filter((line) => line.purchaseOrderId === order.id)
      .map((line) => ({
        stockItemId: line.stockItemId,
        name: line.name,
        unit: line.unit,
        orderedQuantity: plainDecimal(line.orderedQuantity),
        receivedQuantity: plainDecimal(line.receivedQuantity ?? "0"),
      })),
  }));
}

/** The received date given, or today in the Organization's timezone; refused when not a real date or in the future. */
async function checkedReceivedDate(ctx: RequestContext, given: string | undefined, now: Date): Promise<string> {
  const today = todayIn((await getOrganization(ctx)).timezone, now);
  const date = given?.trim() || today;
  if (!isRealDate(date)) throw new ValidationError("The received date must be a real date (yyyy-mm-dd).");
  if (date > today) throw new ValidationError("The received date can't be in the future.");
  return date;
}

/**
 * Locks the caller's Purchase Order for the rest of the transaction, so a receive and an edit
 * can't both pass. Another Organization's id reads as not found; a received one is refused.
 */
async function lockOpen(ctx: RequestContext, tx: Queryable, id: string): Promise<void> {
  const [found] = await tx
    .select({ receivedDate: purchaseOrder.receivedDate })
    .from(purchaseOrder)
    .where(and(eq(purchaseOrder.id, id), eq(purchaseOrder.organizationId, ctx.organizationId)))
    .for("update");
  if (!found) throw new NotFoundError("Purchase Order");
  if (found.receivedDate !== null) {
    throw new ValidationError("This Purchase Order has been received; it can't be changed, deleted or received again.");
  }
}

/** The lines of these Purchase Orders, by Stock Item name. */
async function linesOf(db: Queryable, purchaseOrderIds: string[]) {
  if (purchaseOrderIds.length === 0) return [];
  return db
    .select({
      purchaseOrderId: purchaseOrderLine.purchaseOrderId,
      stockItemId: purchaseOrderLine.stockItemId,
      name: stockItem.name,
      unit: stockItem.unit,
      orderedQuantity: purchaseOrderLine.orderedQuantity,
      receivedQuantity: purchaseOrderLine.receivedQuantity,
    })
    .from(purchaseOrderLine)
    .innerJoin(stockItem, eq(stockItem.id, purchaseOrderLine.stockItemId))
    .where(inArray(purchaseOrderLine.purchaseOrderId, purchaseOrderIds))
    .orderBy(asc(stockItem.nameKey));
}

/** Open Purchase Orders matching `where`, with their Supplier's name and their lines. */
async function openOrders(ctx: RequestContext, db: Queryable, where?: SQL): Promise<PurchaseOrder[]> {
  const orders = await db
    .select({
      id: purchaseOrder.id,
      supplierId: purchaseOrder.supplierId,
      supplierName: supplier.name,
      expectedDeliveryDate: purchaseOrder.expectedDeliveryDate,
    })
    .from(purchaseOrder)
    .innerJoin(supplier, eq(supplier.id, purchaseOrder.supplierId))
    .where(and(where, eq(purchaseOrder.organizationId, ctx.organizationId), isNull(purchaseOrder.receivedDate)))
    .orderBy(asc(purchaseOrder.expectedDeliveryDate), asc(supplier.nameKey), asc(purchaseOrder.createdAt));
  if (orders.length === 0) return [];
  const lines = await linesOf(db, orders.map((o) => o.id));
  return orders.map((order) => ({
    ...order,
    lines: lines
      .filter((line) => line.purchaseOrderId === order.id)
      .map((line) => ({
        stockItemId: line.stockItemId,
        name: line.name,
        unit: line.unit,
        quantity: plainDecimal(line.orderedQuantity),
      })),
  }));
}

/** The caller's Supplier, refused when inactive. */
async function assertOrderable(ctx: RequestContext, supplierId: string) {
  const orderedFrom = await getSupplier(ctx, supplierId);
  if (!orderedFrom.active) throw new ValidationError(`${orderedFrom.name} is inactive and can't be ordered from.`);
}

function assertDate(date: string) {
  if (!isRealDate(date)) throw new ValidationError("The expected delivery date must be a real date (yyyy-mm-dd).");
}

/**
 * Inserts the lines once checked: Stock Items the Organization's own, active, and each once;
 * quantities more than 0 in the Stock Item's unit, at Stock Count precision. With `received`, each
 * line is also received in full.
 */
async function insertLines(
  ctx: RequestContext,
  tx: Queryable,
  purchaseOrderId: string,
  lines: PurchaseOrderLinesInput["lines"],
  { received = false } = {},
) {
  if (lines.length === 0) throw new ValidationError("Enter a quantity for at least one Stock Item.");
  const found = await tx
    .select({ id: stockItem.id, name: stockItem.name, unit: stockItem.unit, active: stockItem.active })
    .from(stockItem)
    .where(
      and(
        eq(stockItem.organizationId, ctx.organizationId),
        inArray(stockItem.id, [...new Set(lines.map((l) => l.stockItemId))]),
      ),
    );
  const items = new Map(found.map((item) => [item.id, item]));
  const seen = new Set<string>();
  const checked = lines.map((line) => {
    const item = items.get(line.stockItemId);
    if (!item) throw new NotFoundError("Stock Item");
    if (seen.has(item.id)) throw new ValidationError(`${item.name} is on the Purchase Order twice.`);
    seen.add(item.id);
    if (!item.active) throw new ValidationError(`${item.name} is inactive and can't be ordered.`);
    const places = UNIT_DECIMALS[item.unit];
    const quantity = parseQuantity(line.quantity, places, { zero: false });
    if (quantity === null) {
      throw new ValidationError(
        `${item.name}: enter more than 0 ${item.unit}, written like 12.5 or 0.5, with at most ${places} decimals.`,
      );
    }
    return { stockItemId: item.id, quantity };
  });
  await tx.insert(purchaseOrderLine).values(
    checked.map((line) => ({
      id: randomUUID(),
      organizationId: ctx.organizationId,
      purchaseOrderId,
      stockItemId: line.stockItemId,
      orderedQuantity: line.quantity,
      receivedQuantity: received ? line.quantity : null,
    })),
  );
}

/** A quantity written as plain digits with at most `places` decimals, more than 0 unless `zero` allows it; else null. */
function parseQuantity(raw: string, places: number, allow: { zero: boolean }): string | null {
  const text = raw.trim();
  const pattern = new RegExp(`^\\d{1,9}(\\.\\d{1,${places}})?$`);
  return pattern.test(text) && (allow.zero || Number(text) > 0) ? text : null;
}
