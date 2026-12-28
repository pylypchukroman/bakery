import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, type SQL } from "drizzle-orm";
import { getDb, type Queryable } from "../db/client";
import { purchaseOrder, purchaseOrderLine, stockItem, supplier } from "../db/schema";
import { isRealDate, todayIn } from "../dates";
import { NotFoundError, ValidationError } from "../errors";
import { getOrganization } from "../organizations";
import { requireRole, type RequestContext } from "../request-context";
import { COUNTED_DECIMALS, parseQuantity, plainDecimal, quantityWriting, type StockUnit } from "../stock";
import { getActiveSupplier } from "./suppliers";
import { PURCHASING_ROLES } from "./values";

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

/** Records a new open Purchase Order for one Supplier. */
export async function createPurchaseOrder(
  ctx: RequestContext,
  input: { supplierId: string } & PurchaseOrderLinesInput,
): Promise<{ id: string }> {
  requireRole(ctx, ...PURCHASING_ROLES);
  assertDate(input.expectedDeliveryDate);
  await getActiveSupplier(ctx, input.supplierId, "ordered from");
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
  requireRole(ctx, ...PURCHASING_ROLES);
  const receivedDate = await checkedReceivedDate(ctx, input.receivedDate, now);
  await getActiveSupplier(ctx, input.supplierId, "ordered from");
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
  requireRole(ctx, ...PURCHASING_ROLES);
  const [order] = await openOrders(ctx, getDb(), eq(purchaseOrder.id, id));
  if (!order) throw new NotFoundError("Purchase Order");
  return order;
}

/** The Organization's open Purchase Orders, by expected delivery date, then Supplier. */
export async function listOpenPurchaseOrders(ctx: RequestContext): Promise<PurchaseOrder[]> {
  requireRole(ctx, ...PURCHASING_ROLES);
  return openOrders(ctx, getDb());
}

/** A Stock Item's line on an overdue Purchase Order: open, its expected date before today. */
export type OverduePurchaseOrder = {
  purchaseOrderId: string;
  supplierName: string;
  /** yyyy-mm-dd, before today. */
  expectedDeliveryDate: string;
  /** Ordered, in the Stock Item's unit. */
  quantity: string;
};

/**
 * Per Stock Item, its lines on open Purchase Orders expected before `today`, by expected date then
 * Supplier. They never arrived, so they add nothing to the stock figures (ADR-0005); this is only
 * so the Purchase List can say they are there. Callers check the role.
 */
export async function overduePurchaseOrders(ctx: RequestContext, today: string): Promise<Map<string, OverduePurchaseOrder[]>> {
  const byStockItem = new Map<string, OverduePurchaseOrder[]>();
  for (const order of await openOrders(ctx, getDb(), lt(purchaseOrder.expectedDeliveryDate, today))) {
    for (const line of order.lines) {
      const overdue = byStockItem.get(line.stockItemId) ?? [];
      overdue.push({
        purchaseOrderId: order.id,
        supplierName: order.supplierName,
        expectedDeliveryDate: order.expectedDeliveryDate,
        quantity: line.quantity,
      });
      byStockItem.set(line.stockItemId, overdue);
    }
  }
  return byStockItem;
}

/** Replaces the expected date and lines of an open Purchase Order; a received one is refused. */
export async function updatePurchaseOrder(ctx: RequestContext, id: string, input: PurchaseOrderLinesInput): Promise<void> {
  requireRole(ctx, ...PURCHASING_ROLES);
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
  requireRole(ctx, ...PURCHASING_ROLES);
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
  requireRole(ctx, ...PURCHASING_ROLES);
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
      const places = COUNTED_DECIMALS[line.unit];
      const quantity = parseQuantity(given.get(line.stockItemId) ?? "", places, { zero: true });
      if (quantity === null) {
        throw new ValidationError(`${line.name}: enter the quantity received in ${line.unit}, 0 or more, ${quantityWriting(places)}.`);
      }
      await tx.update(purchaseOrderLine).set({ receivedQuantity: quantity }).where(eq(purchaseOrderLine.id, line.lineId));
    }
    await tx.update(purchaseOrder).set({ receivedDate, updatedAt: new Date() }).where(eq(purchaseOrder.id, id));
  });
}

/** The Organization's most recently received Purchase Orders, latest received first. */
export async function listReceivedPurchaseOrders(ctx: RequestContext): Promise<ReceivedPurchaseOrder[]> {
  requireRole(ctx, ...PURCHASING_ROLES);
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
  const withLines = await attachLines(db, orders, (line) => ({
    stockItemId: line.stockItemId,
    name: line.name,
    unit: line.unit,
    orderedQuantity: plainDecimal(line.orderedQuantity),
    receivedQuantity: plainDecimal(line.receivedQuantity ?? "0"),
  }));
  return withLines.map((order) => ({ ...order, receivedDate: order.receivedDate ?? "" }));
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

type StoredLine = Awaited<ReturnType<typeof linesOf>>[number];

/** Each Purchase Order with its lines, by Stock Item name, each line shaped by `toLine`. */
async function attachLines<O extends { id: string }, L>(
  db: Queryable,
  orders: O[],
  toLine: (line: StoredLine) => L,
): Promise<(O & { lines: L[] })[]> {
  const lines = await linesOf(db, orders.map((o) => o.id));
  return orders.map((order) => ({
    ...order,
    lines: lines.filter((line) => line.purchaseOrderId === order.id).map(toLine),
  }));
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
  return attachLines(db, orders, (line) => ({
    stockItemId: line.stockItemId,
    name: line.name,
    unit: line.unit,
    quantity: plainDecimal(line.orderedQuantity),
  }));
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
    const places = COUNTED_DECIMALS[item.unit];
    const quantity = parseQuantity(line.quantity, places, { zero: false });
    if (quantity === null) throw new ValidationError(`${item.name}: enter more than 0 ${item.unit}, ${quantityWriting(places)}.`);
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

