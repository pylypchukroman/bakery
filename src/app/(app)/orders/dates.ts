/** Today's date (yyyy-mm-dd) in the Organization's timezone. */
export function todayIn(timezone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date());
}

/** A yyyy-mm-dd date moved by whole days. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export const SOURCE_LABELS = {
  ordermentum: "Ordermentum",
  phone: "Phone",
  whatsapp: "WhatsApp",
  email: "Email",
  other: "Other",
} as const;

/** A single query-string value, or undefined. */
export function param(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}
