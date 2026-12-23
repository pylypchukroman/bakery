/** Values the Stock Item forms offer, kept in step with the stock_item_kind and stock_unit enums. */
import type { StockItemKind, StockUnit } from "@/server/stock";

export const STOCK_ITEM_KINDS = ["ingredient", "packaging"] as const satisfies readonly StockItemKind[];
export const STOCK_UNITS = ["kg", "l", "each"] as const satisfies readonly StockUnit[];
export const KIND_LABEL: Record<StockItemKind, string> = { ingredient: "Ingredient", packaging: "Packaging" };
