import type { OrderedTotal } from "@/server/orders";
import { addDays } from "@/server/dates";

/**
 * The rules behind the Orders inbox (/orders): which Order is selected, how
 * the list is grouped by Delivery Date, how the date range moves and what the
 * totals panels show. Plain functions over what the orders module returns.
 */

/**
 * The Order to show in the detail panel: the requested one if it is listed,
 * else the first listed Order, else none. An id outside the range, the
 * Customer filter or the Organization is simply not listed, so it falls back.
 */
export function selectedOrderId(listed: readonly { id: string }[], requested: string | undefined): string | null {
  return listed.find((o) => o.id === requested)?.id ?? listed[0]?.id ?? null;
}

/** Orders under their Delivery Date, in the order listed; days without Orders are left out. */
export function groupByDeliveryDate<T extends { deliveryDate: string }>(
  listed: readonly T[],
): { deliveryDate: string; orders: T[] }[] {
  const groups = new Map<string, T[]>();
  for (const o of listed) {
    const group = groups.get(o.deliveryDate);
    if (group) group.push(o);
    else groups.set(o.deliveryDate, [o]);
  }
  return [...groups].map(([deliveryDate, orders]) => ({ deliveryDate, orders }));
}

export type DateRange = { from: string; to: string };

/** Whole days from `from` to `to`, both included. */
function lengthInDays({ from, to }: DateRange): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

/** The range moved back (-1) or forward (1) by its own length. */
export function shiftRange(range: DateRange, direction: -1 | 1): DateRange {
  const days = lengthInDays(range) * direction;
  return { from: addDays(range.from, days), to: addDays(range.to, days) };
}

/**
 * Everything due on one Delivery Date, from `orderedTotals`: the total pieces
 * and each Product's quantity, largest first (ties keep the Product order).
 */
export function daySummary(totals: readonly OrderedTotal[], deliveryDate: string) {
  const products = totals
    .filter((t) => t.deliveryDate === deliveryDate)
    .map(({ productId, productName, quantity }) => ({ productId, productName, quantity }))
    .sort((a, b) => b.quantity - a.quantity);
  return { pieces: products.reduce((n, p) => n + p.quantity, 0), products };
}

/**
 * The range's ordered totals as a grid: one row per Product (by name), one
 * column per Delivery Date that has Orders (in date order), null where a
 * Product isn't ordered that day, and the total pieces per day.
 */
export function rangeTotals(totals: readonly OrderedTotal[]) {
  const dates = [...new Set(totals.map((t) => t.deliveryDate))].sort();
  const names = new Map(totals.map((t) => [t.productId, t.productName]));
  const quantity = new Map(totals.map((t) => [`${t.deliveryDate}|${t.productId}`, t.quantity]));
  const products = [...names]
    .sort((a, b) => a[1].localeCompare(b[1]))
    .map(([productId, productName]) => ({
      productId,
      productName,
      quantities: dates.map((d) => quantity.get(`${d}|${productId}`) ?? null),
    }));
  const dayTotals = dates.map((d) => totals.reduce((n, t) => (t.deliveryDate === d ? n + t.quantity : n), 0));
  return { dates, products, dayTotals };
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function parts(date: string) {
  const d = new Date(`${date}T00:00:00Z`);
  return { weekday: WEEKDAYS[d.getUTCDay()], day: d.getUTCDate(), month: MONTHS[d.getUTCMonth()], year: d.getUTCFullYear() };
}

/** A yyyy-mm-dd date as a day heading: "Mon, 14 Dec". */
export function dayLabel(date: string): string {
  const { weekday, day, month } = parts(date);
  return `${weekday.slice(0, 3)}, ${day} ${month.slice(0, 3)}`;
}

/** A yyyy-mm-dd date written out: "Monday 14 December 2026". */
export function fullDate(date: string): string {
  const { weekday, day, month, year } = parts(date);
  return `${weekday} ${day} ${month} ${year}`;
}

/** What the Orders page shows; it all lives in the URL so a view survives a reload and can be shared. */
export type OrdersView = DateRange & { customerId?: string; order?: string; totals?: boolean };

/** A link to /orders with the view changed; unset values are left out of the URL. */
export function ordersHref(view: OrdersView, changes: Partial<OrdersView>): string {
  const { from, to, customerId, totals, order } = { ...view, ...changes };
  const params = new URLSearchParams({ from, to });
  if (customerId) params.set("customerId", customerId);
  if (totals) params.set("totals", "1");
  if (order) params.set("order", order);
  return `/orders?${params}`;
}
