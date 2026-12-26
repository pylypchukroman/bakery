import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNull, type SQL } from "drizzle-orm";
import { getDb, type Queryable } from "../db/client";
import { purchaseOrder, purchaseOrderLine, stockItem, supplier } from "../db/schema";
import { isRealDate } from "../dates";
import { NotFoundError, ValidationError } from "../errors";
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

/** Who records and sees Purchase Orders. Bakers see none of purchasing. */
const PURCHASE_ROLES = ["org_admin", "production"] as const;

/** Records a new open Purchase Order for one Supplier. */
export async function createPurchaseOrder(
  ctx: RequestContext,
  input: { supplierId: string } & PurchaseOrderLinesInput,
): Promise<{ id: string }> {
  requireRole(ctx, ...PURCHASE_ROLES);
  assertDate(input.expectedDeliveryDate);
  const orderedFrom = await getSupplier(ctx, input.supplierId);
  if (!orderedFrom.active) throw new ValidationError(`${orderedFrom.name} is inactive and can't be ordered from.`);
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

/** Replaces the expected date and lines of an open Purchase Order. */
export async function updatePurchaseOrder(ctx: RequestContext, id: string, input: PurchaseOrderLinesInput): Promise<void> {
  requireRole(ctx, ...PURCHASE_ROLES);
  assertDate(input.expectedDeliveryDate);
  await getDb().transaction(async (tx) => {
    const updated = await tx
      .update(purchaseOrder)
      .set({ expectedDeliveryDate: input.expectedDeliveryDate, updatedAt: new Date() })
      .where(ownOpen(ctx, id))
      .returning({ id: purchaseOrder.id });
    if (updated.length === 0) throw new NotFoundError("Purchase Order");
    await tx.delete(purchaseOrderLine).where(eq(purchaseOrderLine.purchaseOrderId, id));
    await insertLines(ctx, tx, id, input.lines);
  });
}

/** Deletes an open Purchase Order and its lines: it no longer counts as on its way. */
export async function deletePurchaseOrder(ctx: RequestContext, id: string): Promise<void> {
  requireRole(ctx, ...PURCHASE_ROLES);
  const deleted = await getDb().delete(purchaseOrder).where(ownOpen(ctx, id)).returning({ id: purchaseOrder.id });
  if (deleted.length === 0) throw new NotFoundError("Purchase Order");
}

/** The open Purchase Order with this id in the caller's Organization; another Organization's id matches nothing. */
function ownOpen(ctx: RequestContext, id: string) {
  return and(
    eq(purchaseOrder.id, id),
    eq(purchaseOrder.organizationId, ctx.organizationId),
    isNull(purchaseOrder.receivedDate),
  );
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
  const lines = await db
    .select({
      purchaseOrderId: purchaseOrderLine.purchaseOrderId,
      stockItemId: purchaseOrderLine.stockItemId,
      name: stockItem.name,
      unit: stockItem.unit,
      quantity: purchaseOrderLine.orderedQuantity,
    })
    .from(purchaseOrderLine)
    .innerJoin(stockItem, eq(stockItem.id, purchaseOrderLine.stockItemId))
    .where(inArray(purchaseOrderLine.purchaseOrderId, orders.map((o) => o.id)))
    .orderBy(asc(stockItem.nameKey));
  return orders.map((order) => ({
    ...order,
    lines: lines
      .filter((line) => line.purchaseOrderId === order.id)
      .map((line) => ({
        stockItemId: line.stockItemId,
        name: line.name,
        unit: line.unit,
        quantity: plainDecimal(line.quantity),
      })),
  }));
}

function assertDate(date: string) {
  if (!isRealDate(date)) throw new ValidationError("The expected delivery date must be a real date (yyyy-mm-dd).");
}

/**
 * Inserts the lines once checked: Stock Items the Organization's own, active, and each once;
 * quantities more than 0 in the Stock Item's unit, at Stock Count precision.
 */
async function insertLines(ctx: RequestContext, tx: Queryable, purchaseOrderId: string, lines: PurchaseOrderLinesInput["lines"]) {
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
    const quantity = positiveQuantity(line.quantity, places);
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
    })),
  );
}

/** A quantity more than 0 written as plain digits with at most `places` decimals, else null. */
function positiveQuantity(raw: string, places: number): string | null {
  const text = raw.trim();
  const pattern = new RegExp(`^\\d{1,9}(\\.\\d{1,${places}})?$`);
  return pattern.test(text) && Number(text) > 0 ? text : null;
}
