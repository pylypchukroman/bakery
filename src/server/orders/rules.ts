import { and, eq, inArray } from "drizzle-orm";
import { customer, product } from "../db/schema";
import { ValidationError } from "../errors";
import type { RequestContext } from "../request-context";
import { isOrderSource, ORDER_SOURCES, type OrderSource } from "./sources";
import type { Tx } from "../db/client";
import type { ValidOrder } from "./write";

// The rules every Order obeys, whether typed in by hand or imported from an
// Order Sheet. The import reports them per row; a manual save throws.

/** Quantities are whole numbers above zero. */
export function isValidQuantity(quantity: unknown): quantity is number {
  return typeof quantity === "number" && Number.isInteger(quantity) && quantity > 0;
}

/** A real calendar date written yyyy-mm-dd. */
export function isDeliveryDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** An Order Source from text in any case ("WhatsApp", "phone"), or null if it isn't one of the five. */
export function parseOrderSource(text: string): OrderSource | null {
  const value = text.trim().toLowerCase();
  return isOrderSource(value) ? value : null;
}

/** Trimmed text, or null when blank. Order Refs and line notes are stored this way. */
export function optionalText(value: string | null | undefined): string | null {
  const text = value?.trim() ?? "";
  return text === "" ? null : text;
}

/** A range of Delivery Dates, both ends included. */
export type DateRange = { from: string; to: string };

export function validateDateRange(range: DateRange): DateRange {
  if (!isDeliveryDate(range.from) || !isDeliveryDate(range.to)) {
    throw new ValidationError("Dates must be real dates (yyyy-mm-dd).");
  }
  if (range.from > range.to) throw new ValidationError("The start date must not be after the end date.");
  return range;
}

export type UnvalidatedOrder = {
  customerId: string;
  deliveryDate: string;
  source: string;
  orderRef?: string | null;
  lines: { productId: string; quantity: number; notes?: string | null }[];
};

/**
 * Checks an Order against the rules and the caller's catalog: known, active
 * Customer and Products (another Organization's count as unknown), whole
 * quantities above zero, no Product twice. Throws one ValidationError listing
 * every problem.
 */
export async function validateOrder(tx: Tx, ctx: RequestContext, input: UnvalidatedOrder): Promise<ValidOrder> {
  const problems: string[] = [];

  if (!isDeliveryDate(input.deliveryDate)) problems.push("Delivery Date must be a real date (yyyy-mm-dd).");
  if (!isOrderSource(input.source)) problems.push(`Order Source must be one of ${ORDER_SOURCES.join(", ")}.`);

  const [customerRecord] = await tx
    .select({ name: customer.name, active: customer.active })
    .from(customer)
    .where(and(eq(customer.id, input.customerId), eq(customer.organizationId, ctx.organizationId)));
  if (!customerRecord) problems.push("Customer not found.");
  else if (!customerRecord.active) problems.push(`${customerRecord.name} is inactive and can't be put on an Order.`);

  if (input.lines.length === 0) problems.push("An Order needs at least one Product.");
  const productIds = [...new Set(input.lines.map((l) => l.productId))];
  const products = productIds.length
    ? await tx
        .select({ id: product.id, name: product.name, active: product.active })
        .from(product)
        .where(and(inArray(product.id, productIds), eq(product.organizationId, ctx.organizationId)))
    : [];
  const byId = new Map(products.map((p) => [p.id, p]));

  const seen = new Set<string>();
  for (const line of input.lines) {
    const found = byId.get(line.productId);
    const label = found?.name ?? "A Product";
    if (!found) problems.push("Product not found.");
    else if (!found.active) problems.push(`${found.name} is inactive and can't be put on an Order.`);
    if (seen.has(line.productId)) problems.push(`${label} appears more than once; give it one line.`);
    seen.add(line.productId);
    if (!isValidQuantity(line.quantity)) problems.push(`${label}: quantity must be a whole number above zero.`);
  }

  if (problems.length) throw new ValidationError([...new Set(problems)].join(" "));
  return {
    customerId: input.customerId,
    deliveryDate: input.deliveryDate,
    source: input.source as OrderSource,
    orderRef: optionalText(input.orderRef),
    lines: input.lines.map((l) => ({ productId: l.productId, quantity: l.quantity, notes: optionalText(l.notes) })),
  };
}
