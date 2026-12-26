import { addDays } from "../dates";
import { getOrganization } from "../organizations";
import { requireRole, type RequestContext } from "../request-context";
import { getSupplier, type SupplierSchedule } from "./suppliers";

// The next delivery you can still order for (D1 in the Purchase List): a Supplier's earliest
// delivery weekday whose order deadline — that day minus the deadline days, at the deadline time,
// in the Organization's timezone — is still ahead. At the deadline itself it has passed.

/** D1 for one of the Organization's Suppliers at `now`, as yyyy-mm-dd; null if it has no delivery days. */
export async function nextDeliveryToOrderFor(
  ctx: RequestContext,
  supplierId: string,
  now: Date = new Date(),
): Promise<string | null> {
  requireRole(ctx, "org_admin", "production");
  const supplier = await getSupplier(ctx, supplierId);
  const { timezone } = await getOrganization(ctx);
  return firstOrderableDelivery(supplier, timezone, now);
}

/** D1 for a schedule at `now` in `timezone`, as yyyy-mm-dd; null without delivery days. */
export function firstOrderableDelivery(schedule: SupplierSchedule, timezone: string, now: Date): string | null {
  if (schedule.deliveryWeekdays.length === 0) return null;
  const local = wallClock(now, timezone);
  // Deadlines are wall-clock times in the same timezone, so they compare as text.
  const nowText = `${local.date} ${local.time}`;
  // Within deadline days + a week, every delivery weekday comes round once with its deadline ahead.
  for (let ahead = 0; ahead <= schedule.deadlineDaysBefore + 7; ahead++) {
    const date = addDays(local.date, ahead);
    if (!(schedule.deliveryWeekdays as number[]).includes(isoWeekday(date))) continue;
    const deadline = `${addDays(date, -schedule.deadlineDaysBefore)} ${schedule.deadlineTime}:00`;
    if (deadline > nowText) return date;
  }
  return null;
}

/** 1 = Monday … 7 = Sunday, for a yyyy-mm-dd date. */
function isoWeekday(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
}

/** The date (yyyy-mm-dd) and time (HH:MM:SS) on a wall clock in `timezone` at `instant`. */
function wallClock(instant: Date, timezone: string): { date: string; time: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(instant)
      .map((part) => [part.type, part.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}:${parts.second}` };
}
