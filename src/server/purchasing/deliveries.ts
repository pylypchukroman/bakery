import { addDays, hasPassed, isoWeekday, nowIn } from "../dates";
import { getOrganization } from "../organizations";
import { requireRole, type RequestContext } from "../request-context";
import { getSupplier, orderDeadline, type SupplierSchedule } from "./suppliers";
import { PURCHASING_ROLES } from "./values";

// The next delivery you can still order for (D1 in the Purchase List): a Supplier's earliest
// delivery weekday whose Order Deadline — that day minus the deadline days, at the deadline time,
// in the Organization's timezone — is still ahead. At the deadline itself it has passed.

/** D1 for one of the Organization's Suppliers at `now`, as yyyy-mm-dd; null if it has no delivery days. */
export async function nextDeliveryToOrderFor(
  ctx: RequestContext,
  supplierId: string,
  now: Date = new Date(),
): Promise<string | null> {
  requireRole(ctx, ...PURCHASING_ROLES);
  const supplier = await getSupplier(ctx, supplierId);
  const { timezone } = await getOrganization(ctx);
  return firstOrderableDelivery(supplier, timezone, now);
}

/** D1 for a schedule at `now` in `timezone`, as yyyy-mm-dd; null without delivery days. */
export function firstOrderableDelivery(schedule: SupplierSchedule, timezone: string, now: Date): string | null {
  if (schedule.deliveryWeekdays.length === 0) return null;
  const local = nowIn(timezone, now);
  const deadline = orderDeadline(schedule);
  // Within deadline days + a week, every delivery weekday comes round once with its deadline ahead.
  for (let ahead = 0; ahead <= deadline.daysBefore + 7; ahead++) {
    const date = addDays(local.date, ahead);
    if (isDeliveryDay(schedule, date) && !hasPassed(date, deadline, local)) return date;
  }
  return null;
}

/** The Supplier's first delivery weekday after `date`; the schedule must have delivery days. */
export function nextDeliveryAfter(schedule: SupplierSchedule, date: string): string {
  for (let ahead = 1; ; ahead++) {
    const next = addDays(date, ahead);
    if (isDeliveryDay(schedule, next)) return next;
  }
}

function isDeliveryDay(schedule: SupplierSchedule, date: string): boolean {
  return (schedule.deliveryWeekdays as number[]).includes(isoWeekday(date));
}
