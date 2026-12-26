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
