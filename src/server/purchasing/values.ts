/** Purchasing values: no database code, so pages and client forms can import them too. */

import type { Role } from "../organizations/roles";

/** Who may see Suppliers, Stock Items' purchasing settings, Purchase Orders and the Purchase List. Bakers see none of purchasing. */
export const PURCHASING_ROLES = ["org_admin", "production"] as const satisfies Role[];

export function canSeePurchasing(role: Role): boolean {
  return (PURCHASING_ROLES as readonly Role[]).includes(role);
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
