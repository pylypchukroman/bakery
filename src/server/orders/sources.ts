/** How an Order arrived (Order Source). Stored lower-case. */
export const ORDER_SOURCES = ["ordermentum", "phone", "whatsapp", "email", "other"] as const;
export type OrderSource = (typeof ORDER_SOURCES)[number];

export function isOrderSource(value: unknown): value is OrderSource {
  return typeof value === "string" && (ORDER_SOURCES as readonly string[]).includes(value);
}
