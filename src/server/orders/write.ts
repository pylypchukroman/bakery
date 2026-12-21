import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { order, orderAudit, orderLine } from "../db/schema";
import type { RequestContext } from "../request-context";
import type { OrderSource } from "./sources";

/** A transaction or the database: anything Orders can be written through. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** An Order already validated against the Organization's catalog. */
export type ValidOrder = {
  customerId: string;
  deliveryDate: string;
  source: OrderSource;
  orderRef: string | null;
  lines: { productId: string; quantity: number; notes: string | null }[];
};

/**
 * Writes one Order inside the caller's transaction: creates it, or replaces the
 * Source, Order Ref and lines of the Order for that Customer and Delivery Date.
 * Records the change in the Order's history. Shared by manual saves and Order
 * Sheet imports (`via`); the caller validates first (see rules.ts).
 */
export async function writeOrder(
  tx: Tx,
  ctx: RequestContext,
  input: ValidOrder,
  via: "manual" | "import",
): Promise<{ id: string; created: boolean }> {
  const [row] = await tx
    .insert(order)
    .values({
      id: randomUUID(),
      organizationId: ctx.organizationId,
      customerId: input.customerId,
      deliveryDate: input.deliveryDate,
      source: input.source,
      orderRef: input.orderRef,
      lastChangedVia: via,
      lastChangedByUserId: ctx.userId,
    })
    .onConflictDoUpdate({
      target: [order.organizationId, order.customerId, order.deliveryDate],
      set: {
        source: input.source,
        orderRef: input.orderRef,
        lastChangedVia: via,
        lastChangedByUserId: ctx.userId,
        updatedAt: new Date(),
      },
    })
    .returning({ id: order.id, created: sql<boolean>`(xmax = 0)` });

  await tx
    .delete(orderLine)
    .where(and(eq(orderLine.orderId, row.id), eq(orderLine.organizationId, ctx.organizationId)));
  await tx.insert(orderLine).values(
    input.lines.map((line) => ({
      id: randomUUID(),
      organizationId: ctx.organizationId,
      orderId: row.id,
      productId: line.productId,
      quantity: line.quantity,
      notes: line.notes,
    })),
  );
  await recordChange(tx, ctx, row.id, row.created ? "created" : "replaced", via, input);
  return row;
}

/** Deletes an Order of the caller's Organization and records it, with what it held. False if there was no such Order. */
export async function removeOrder(tx: Tx, ctx: RequestContext, id: string, via: "manual" | "import"): Promise<boolean> {
  const lines = await tx
    .select({ productId: orderLine.productId, quantity: orderLine.quantity, notes: orderLine.notes })
    .from(orderLine)
    .where(and(eq(orderLine.orderId, id), eq(orderLine.organizationId, ctx.organizationId)));
  const [gone] = await tx
    .delete(order)
    .where(and(eq(order.id, id), eq(order.organizationId, ctx.organizationId)))
    .returning({
      customerId: order.customerId,
      deliveryDate: order.deliveryDate,
      source: order.source,
      orderRef: order.orderRef,
    });
  if (!gone) return false;
  await recordChange(tx, ctx, id, "deleted", via, { ...gone, lines });
  return true;
}

async function recordChange(
  tx: Tx,
  ctx: RequestContext,
  orderId: string,
  action: "created" | "replaced" | "deleted",
  via: "manual" | "import",
  snapshot: ValidOrder,
) {
  await tx.insert(orderAudit).values({
    id: randomUUID(),
    organizationId: ctx.organizationId,
    orderId,
    action,
    via,
    userId: ctx.userId,
    snapshot,
  });
}
