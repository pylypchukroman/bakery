/** Purchasing values: no database code, so pages and client forms can import them too. */

import type { Role } from "../organizations/roles";

/** Who may see Suppliers and Stock Items' purchasing settings. Bakers see none of purchasing. */
export const PURCHASING_READ_ROLES = ["org_admin", "production"] as const satisfies Role[];

export function canSeePurchasing(role: Role): boolean {
  return (PURCHASING_READ_ROLES as readonly Role[]).includes(role);
}

/** ISO weekdays: 1 = Monday … 7 = Sunday. */
export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export const WEEKDAY_LABELS: Record<Weekday, string> = {
  1: "Mon",
  2: "Tue",
  3: "Wed",
  4: "Thu",
  5: "Fri",
  6: "Sat",
  7: "Sun",
};

export function isWeekday(value: unknown): value is Weekday {
  return typeof value === "number" && (WEEKDAYS as readonly number[]).includes(value);
}

/** A 24-hour time of day written HH:MM, such as 14:00. */
export function isTimeOfDay(value: unknown): value is string {
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}
