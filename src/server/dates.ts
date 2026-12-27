/** Calendar dates as yyyy-mm-dd text, shared by the domain modules and their pages. */

/** A real calendar date written yyyy-mm-dd. */
export function isRealDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** A yyyy-mm-dd date moved by whole days. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Today's date (yyyy-mm-dd) in the given timezone, such as the Organization's, at `now`. */
export function todayIn(timezone: string, now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(now);
}

/** The date (yyyy-mm-dd) and time of day (HH:MM, 24-hour) in the given timezone at `now`. */
export function nowIn(timezone: string, now: Date = new Date()): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return { date: `${part("year")}-${part("month")}-${part("day")}`, time: `${part("hour")}:${part("minute")}` };
}

/** 1 = Monday … 7 = Sunday, for a yyyy-mm-dd date. */
export function isoWeekday(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
}

/** A 24-hour time of day written HH:MM, such as 14:00. */
export function isTimeOfDay(value: unknown): value is string {
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/**
 * A moment set relative to a date: whole days before it, at a time of day (HH:MM) on a wall clock.
 * The Order Cutoff for a Delivery Date and a Supplier's Order Deadline for a delivery are both one.
 */
export type DaysBeforeAt = { daysBefore: number; time: string };

/** The moment `rule` gives for `date`, on the same wall clock. */
export function momentBefore(date: string, rule: DaysBeforeAt): { date: string; time: string } {
  return { date: addDays(date, -rule.daysBefore), time: rule.time };
}

/** Whether the moment `rule` gives for `date` has passed at `now` (a wall-clock reading from nowIn); at the moment itself it has. */
export function hasPassed(date: string, rule: DaysBeforeAt, now: { date: string; time: string }): boolean {
  const moment = momentBefore(date, rule);
  // Both are HH:MM on the same wall clock, so they compare as text.
  return `${moment.date} ${moment.time}` <= `${now.date} ${now.time}`;
}
