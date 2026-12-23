/** Stock Item kinds and units: no database code, so pages and client forms can import them too. */
export const STOCK_ITEM_KINDS = ["ingredient", "packaging"] as const;
export type StockItemKind = (typeof STOCK_ITEM_KINDS)[number];

/** The base unit every quantity of a Stock Item is kept in. Fixed once the Stock Item exists. */
export const STOCK_UNITS = ["kg", "l", "each"] as const;
export type StockUnit = (typeof STOCK_UNITS)[number];

export const STOCK_ITEM_KIND_LABELS: Record<StockItemKind, string> = {
  ingredient: "Ingredient",
  packaging: "Packaging",
};

export function isStockItemKind(value: unknown): value is StockItemKind {
  return typeof value === "string" && (STOCK_ITEM_KINDS as readonly string[]).includes(value);
}

export function isStockUnit(value: unknown): value is StockUnit {
  return typeof value === "string" && (STOCK_UNITS as readonly string[]).includes(value);
}
