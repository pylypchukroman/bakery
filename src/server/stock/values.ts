import { Ratio } from "../ratio";

/** Stock Item kinds and units: no database code, so pages and client forms can import them too. */
export const STOCK_ITEM_KINDS = ["ingredient", "packaging"] as const;
export type StockItemKind = (typeof STOCK_ITEM_KINDS)[number];

/** The base unit every quantity of a Stock Item is kept in. Fixed once the Stock Item exists. */
export const STOCK_UNITS = ["kg", "l", "each"] as const;
export type StockUnit = (typeof STOCK_UNITS)[number];

/** Decimals a Stock Item's quantities are counted and shown to, by unit. */
export const UNIT_DECIMALS: Record<StockUnit, number> = { kg: 3, l: 3, each: 2 };

/**
 * Decimals a Stock Item is counted, ordered and received in, and its usage, Stock on Hand and
 * Purchase List quantities are shown to: whole pieces for "each".
 */
export const COUNTED_DECIMALS: Record<StockUnit, number> = { kg: 3, l: 3, each: 0 };

/**
 * A quantity of a Stock Item as it is used up: "each" rounded up to whole pieces (0.72 eggs is 1
 * egg), kg and l exact. Never below the exact quantity, so a shortage is never hidden.
 */
export function usedUp(quantity: Ratio, unit: StockUnit): Ratio {
  return unit === "each" ? new Ratio(quantity.ceil()) : quantity;
}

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
