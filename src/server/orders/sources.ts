/** How an Order arrived (Order Source). Stored lower-case. */
export const ORDER_SOURCES = ["ordermentum", "phone", "whatsapp", "email", "other"] as const;
export type OrderSource = (typeof ORDER_SOURCES)[number];

export function isOrderSource(value: unknown): value is OrderSource {
  return typeof value === "string" && (ORDER_SOURCES as readonly string[]).includes(value);
}

/** How each Order Source is written in an Order Sheet and shown to people. */
export const ORDER_SOURCE_LABELS: Record<OrderSource, string> = {
  ordermentum: "Ordermentum",
  phone: "Phone",
  whatsapp: "WhatsApp",
  email: "Email",
  other: "Other",
};
