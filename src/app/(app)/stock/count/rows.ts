import type { StockCountLine, StockItem } from "@/server/stock";

/**
 * The count form's rows: every active Stock Item, plus inactive ones this count already holds,
 * each with its counted quantity ("" when not counted).
 */
export function countFormRows(items: StockItem[], lines: StockCountLine[] = []): StockCountLine[] {
  const counted = new Map(lines.map((line) => [line.stockItemId, line.quantity]));
  return items
    .filter((item) => item.active || counted.has(item.id))
    .map((item) => ({ stockItemId: item.id, name: item.name, unit: item.unit, quantity: counted.get(item.id) ?? "" }));
}
