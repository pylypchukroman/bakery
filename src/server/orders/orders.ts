import { and, asc, between, eq, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { customer, order, orderAudit, orderLine, product, user } from "../db/schema";
import { NotFoundError } from "../errors";
import { ROLES } from "../organizations/roles";
import { requireRole, type RequestContext } from "../request-context";
import { ORDER_SOURCES, type OrderSource } from "./sources";
import { isDeliveryDate, validateDateRange, validateOrder, type DateRange } from "./rules";
import { removeOrder, writeOrder } from "./write";

export { ORDER_SOURCES, type OrderSource };

/** Roles that may see and change Orders. */
const ORDER_ROLES = ["org_admin", "production"] as const;

export type OrderInput = {
  customerId: string;
  /** yyyy-mm-dd */
  deliveryDate: string;
  source: OrderSource;
  orderRef?: string | null;
  lines: { productId: string; quantity: number; notes?: string | null }[];
};

export type OrderDetail = {
  id: string;
  customer: { id: string; name: string };
  deliveryDate: string;
  source: OrderSource;
  orderRef: string | null;
  /** Whether the last change was made by hand or by an Order Sheet import. */
  lastChangedVia: "manual" | "import";
  lines: { productId: string; productName: string; quantity: number; notes: string | null }[];
  history: OrderChange[];
};

/** One entry in an Order's change history. `user` is null if that user no longer exists. */
export type OrderChange = {
  action: "created" | "replaced" | "deleted";
  via: "manual" | "import";
  user: { id: string; name: string } | null;
  at: Date;
};

/** One Product's quantity on one Delivery Date, summed over its Orders. */
export type DeliveredQuantity = { deliveryDate: string; productId: string; quantity: number };

export type OrderedTotal = { deliveryDate: string; productId: string; productName: string; quantity: number };

/**
 * Creates the Order, or replaces the Source, Order Ref and lines of the Order
 * this Customer already has on this Delivery Date.
 */
export async function saveOrder(ctx: RequestContext, input: OrderInput): Promise<OrderDetail> {
  requireRole(ctx, ...ORDER_ROLES);
  const { id } = await getDb().transaction(async (tx) =>
    writeOrder(tx, ctx, await validateOrder(tx, ctx, input), "manual"),
  );
  return getOrder(ctx, id);
}

export type OrderSummary = {
  id: string;
  customer: { id: string; name: string };
  deliveryDate: string;
  source: OrderSource;
  orderRef: string | null;
  lastChangedVia: "manual" | "import";
  lineCount: number;
  totalQuantity: number;
};

/** Orders with a Delivery Date in the range (inclusive), optionally for one Customer; by date, then Customer. */
export async function listOrders(
  ctx: RequestContext,
  filter: DateRange & { customerId?: string },
): Promise<OrderSummary[]> {
  requireRole(ctx, ...ORDER_ROLES);
  validateDateRange(filter);
  const rows = await getDb()
    .select({
      id: order.id,
      customerId: customer.id,
      customerName: customer.name,
      deliveryDate: order.deliveryDate,
      source: order.source,
      orderRef: order.orderRef,
      lastChangedVia: order.lastChangedVia,
      lineCount: sql<number>`count(${orderLine.id})::int`,
      totalQuantity: sql<number>`coalesce(sum(${orderLine.quantity}), 0)::int`,
    })
    .from(order)
    .innerJoin(customer, eq(customer.id, order.customerId))
    .leftJoin(orderLine, eq(orderLine.orderId, order.id))
    .where(
      and(
        eq(order.organizationId, ctx.organizationId),
        between(order.deliveryDate, filter.from, filter.to),
        filter.customerId ? eq(order.customerId, filter.customerId) : undefined,
      ),
    )
    .groupBy(order.id, customer.id)
    .orderBy(asc(order.deliveryDate), asc(customer.nameKey));
  return rows.map(({ customerId, customerName, ...rest }) => ({
    ...rest,
    customer: { id: customerId, name: customerName },
  }));
}

export async function getOrder(ctx: RequestContext, id: string): Promise<OrderDetail> {
  requireRole(ctx, ...ORDER_ROLES);
  const db = getDb();
  const [row] = await db
    .select({
      id: order.id,
      customerId: customer.id,
      customerName: customer.name,
      deliveryDate: order.deliveryDate,
      source: order.source,
      orderRef: order.orderRef,
      lastChangedVia: order.lastChangedVia,
    })
    .from(order)
    .innerJoin(customer, eq(customer.id, order.customerId))
    .where(and(eq(order.id, id), eq(order.organizationId, ctx.organizationId)));
  if (!row) throw new NotFoundError("Order");
  const lines = await db
    .select({
      productId: orderLine.productId,
      productName: product.name,
      quantity: orderLine.quantity,
      notes: orderLine.notes,
    })
    .from(orderLine)
    .innerJoin(product, eq(product.id, orderLine.productId))
    .where(and(eq(orderLine.orderId, id), eq(orderLine.organizationId, ctx.organizationId)))
    .orderBy(asc(product.nameKey));
  const { customerId, customerName, ...rest } = row;
  const history = await readHistory(ctx, id);
  return { ...rest, customer: { id: customerId, name: customerName }, lines, history };
}

/** The Order this Customer has on this Delivery Date, or null. */
export async function findOrder(
  ctx: RequestContext,
  key: { customerId: string; deliveryDate: string },
): Promise<OrderDetail | null> {
  requireRole(ctx, ...ORDER_ROLES);
  if (!isDeliveryDate(key.deliveryDate)) return null;
  const [row] = await getDb()
    .select({ id: order.id })
    .from(order)
    .where(
      and(
        eq(order.organizationId, ctx.organizationId),
        eq(order.customerId, key.customerId),
        eq(order.deliveryDate, key.deliveryDate),
      ),
    );
  return row ? getOrder(ctx, row.id) : null;
}

/** Deletes the Order; it leaves lists and totals, and the delete is recorded in its history. */
export async function deleteOrder(ctx: RequestContext, id: string): Promise<void> {
  requireRole(ctx, ...ORDER_ROLES);
  const deleted = await getDb().transaction((tx) => removeOrder(tx, ctx, id, "manual"));
  if (!deleted) throw new NotFoundError("Order");
}

/** An Order's change history, oldest first. Still readable after the Order is deleted. */
export async function orderHistory(ctx: RequestContext, orderId: string): Promise<OrderChange[]> {
  requireRole(ctx, ...ORDER_ROLES);
  const history = await readHistory(ctx, orderId);
  if (history.length === 0) throw new NotFoundError("Order");
  return history;
}

async function readHistory(ctx: RequestContext, orderId: string): Promise<OrderChange[]> {
  const rows = await getDb()
    .select({
      action: orderAudit.action,
      via: orderAudit.via,
      userId: user.id,
      userName: user.name,
      at: orderAudit.at,
    })
    .from(orderAudit)
    .leftJoin(user, eq(user.id, orderAudit.userId))
    .where(and(eq(orderAudit.orderId, orderId), eq(orderAudit.organizationId, ctx.organizationId)))
    .orderBy(asc(orderAudit.at));
  return rows.map(({ userId, userName, ...rest }) => ({
    ...rest,
    user: userId && userName !== null ? { id: userId, name: userName } : null,
  }));
}

/** Quantity per Product per Delivery Date, summed over every Order in the range (inclusive). Not "Demand". */
export async function orderedTotals(
  ctx: RequestContext,
  range: DateRange,
): Promise<OrderedTotal[]> {
  requireRole(ctx, ...ORDER_ROLES);
  validateDateRange(range);
  return getDb()
    .select({
      deliveryDate: order.deliveryDate,
      productId: product.id,
      productName: product.name,
      quantity: sql<number>`sum(${orderLine.quantity})::int`,
    })
    .from(orderLine)
    .innerJoin(order, eq(order.id, orderLine.orderId))
    .innerJoin(product, eq(product.id, orderLine.productId))
    .where(and(eq(order.organizationId, ctx.organizationId), between(order.deliveryDate, range.from, range.to)))
    .groupBy(order.deliveryDate, product.id, product.name, product.nameKey)
    .orderBy(asc(order.deliveryDate), asc(product.nameKey));
}

/**
 * Quantity per Product per Delivery Date, summed over every Order in the range (inclusive), for
 * stock usage (ADR-0004): Orders for inactive Products count. Unordered. Every role may read it,
 * as every role sees Stock on Hand.
 */
export async function deliveredQuantities(ctx: RequestContext, range: DateRange): Promise<DeliveredQuantity[]> {
  requireRole(ctx, ...ROLES);
  validateDateRange(range);
  return getDb()
    .select({
      deliveryDate: order.deliveryDate,
      productId: orderLine.productId,
      quantity: sql<number>`sum(${orderLine.quantity})::int`,
    })
    .from(orderLine)
    .innerJoin(order, eq(order.id, orderLine.orderId))
    .where(
      and(
        eq(order.organizationId, ctx.organizationId),
        eq(orderLine.organizationId, ctx.organizationId),
        between(order.deliveryDate, range.from, range.to),
      ),
    )
    .groupBy(order.deliveryDate, orderLine.productId);
}
