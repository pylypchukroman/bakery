import { and, eq, gte, lte, min } from "drizzle-orm";
import { addDays, isRealDate, nowIn } from "../dates";
import { getDb } from "../db/client";
import { order, orderLine, product } from "../db/schema";
import { ValidationError } from "../errors";
import { getOrderCutoff, getOrganization, type OrderCutoff } from "../organizations";
import { ROLES } from "../organizations/roles";
import { requireRole, type RequestContext } from "../request-context";

// Demand: the quantity of each Product the bakery plans to deliver on a Delivery Date (ADR-0002).
// Once the Order Cutoff for a date has passed its Orders are final and Demand is the Orders alone;
// before it, Demand is the larger of the Orders and the Forecast, so early Orders never lower the
// estimate and big early Orders are never cut.
//
// The Forecast of a Product on a date is the sum over Customers of the median of that Customer's
// quantity on the same weekday over the last 6 weeks. A week without an Order counts as 0; weeks
// before the Organization's first Order, or not yet delivered, are left out rather than counted
// as 0, so a new bakery's Forecast isn't dragged to zero. An even number of weeks takes the mean
// of the middle two, so a Forecast can be a half. Only active Products are forecast. Exceptional
// Days and Forecast Overrides come with the full Forecast phase.

/** Weeks of history the Forecast median looks back over. */
const FORECAST_WEEKS = 6;

/** Most days one call may ask Demand for. */
const MAX_RANGE_DAYS = 62;

/** Delivery Dates from `from` to `to`, inclusive (yyyy-mm-dd). */
export type DemandRange = { from: string; to: string };

/** Demand for one Product on one Delivery Date. */
export type DemandEntry = {
  productId: string;
  deliveryDate: string;
  /** The quantity on the Orders entered for that date. */
  orders: number;
  /** The Forecast, or null once the Order Cutoff has passed (or the Product is inactive). */
  forecast: number | null;
  /** What the bakery plans to deliver: Orders after the cutoff, the larger of Orders and Forecast before it. */
  quantity: number;
};

/**
 * Demand per Product per Delivery Date over the range, by date, as it stands at `now`; a Product
 * and date with no Demand is left out. Every role may read it.
 */
export async function listDemand(ctx: RequestContext, range: DemandRange, at: Date = new Date()): Promise<DemandEntry[]> {
  requireRole(ctx, ...ROLES);
  const dates = datesIn(range);
  const org = ctx.organizationId;
  const [{ timezone }, cutoff] = await Promise.all([getOrganization(ctx), getOrderCutoff(ctx)]);
  const now = nowIn(timezone, at);
  const db = getDb();

  const historyFrom = addDays(range.from, -7 * FORECAST_WEEKS);
  const [lines, [first], active] = await Promise.all([
    db
      .select({ customerId: order.customerId, productId: orderLine.productId, date: order.deliveryDate, quantity: orderLine.quantity })
      .from(orderLine)
      .innerJoin(order, and(eq(order.id, orderLine.orderId), eq(order.organizationId, org)))
      .where(and(eq(orderLine.organizationId, org), gte(order.deliveryDate, historyFrom), lte(order.deliveryDate, range.to))),
    db.select({ date: min(order.deliveryDate) }).from(order).where(eq(order.organizationId, org)),
    db.select({ id: product.id }).from(product).where(and(eq(product.organizationId, org), eq(product.active, true))),
  ]);
  const firstOrderDate = first?.date ?? null;

  const ordered = new Map<string, number>(); // `${productId}|${date}` → quantity, over all Customers
  const byCustomer = new Map<string, number>(); // `${productId}|${customerId}|${date}` → quantity
  const customersOf = new Map<string, Set<string>>(); // productId → Customers who ever ordered it in the window
  for (const line of lines) {
    const key = `${line.productId}|${line.date}`;
    ordered.set(key, (ordered.get(key) ?? 0) + line.quantity);
    byCustomer.set(`${line.productId}|${line.customerId}|${line.date}`, line.quantity);
    customersOf.set(line.productId, (customersOf.get(line.productId) ?? new Set()).add(line.customerId));
  }

  const result: DemandEntry[] = [];
  for (const date of dates) {
    const final = isFinal(date, cutoff, now);
    const weeks = final ? [] : historyWeeks(date, now.date, firstOrderDate);
    const productIds = new Set([...active.map((p) => p.id), ...[...ordered.keys()].filter((k) => k.endsWith(`|${date}`)).map((k) => k.split("|")[0])]);
    for (const productId of [...productIds].sort()) {
      const orders = ordered.get(`${productId}|${date}`) ?? 0;
      const forecastable = !final && active.some((p) => p.id === productId);
      const forecast = forecastable
        ? sum([...(customersOf.get(productId) ?? [])].map((c) => median(weeks.map((w) => byCustomer.get(`${productId}|${c}|${w}`) ?? 0))))
        : null;
      const quantity = forecast === null ? orders : Math.max(orders, forecast);
      if (quantity > 0) result.push({ productId, deliveryDate: date, orders, forecast, quantity });
    }
  }
  return result;
}

/** Every date in the range, checked. */
function datesIn({ from, to }: DemandRange): string[] {
  if (!isRealDate(from) || !isRealDate(to)) throw new ValidationError("Demand dates must be real dates, yyyy-mm-dd.");
  if (from > to) throw new ValidationError("Demand range must not end before it starts.");
  const dates: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    if (dates.length === MAX_RANGE_DAYS) throw new ValidationError(`Demand covers at most ${MAX_RANGE_DAYS} days at a time.`);
    dates.push(d);
  }
  return dates;
}

/** Whether the Order Cutoff for a Delivery Date has passed: its Orders are final. */
function isFinal(date: string, cutoff: OrderCutoff, now: { date: string; time: string }): boolean {
  return `${addDays(date, -cutoff.daysBefore)} ${cutoff.time}` <= `${now.date} ${now.time}`;
}

/** The same weekday in each of the last 6 weeks before `date`, leaving out weeks not yet delivered or before the first Order. */
function historyWeeks(date: string, today: string, firstOrderDate: string | null): string[] {
  if (firstOrderDate === null) return [];
  const weeks: string[] = [];
  for (let k = 1; k <= FORECAST_WEEKS; k++) {
    const week = addDays(date, -7 * k);
    if (week <= today && week >= firstOrderDate) weeks.push(week);
  }
  return weeks;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function sum(values: number[]): number {
  return values.reduce((total, v) => total + v, 0);
}
