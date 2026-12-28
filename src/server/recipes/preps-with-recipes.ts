import { and, asc, eq, isNotNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb } from "../db/client";
import { prep, recipeLine, stockItem } from "../db/schema";
import { ROLES } from "../organizations/roles";
import { requireRole, type RequestContext } from "../request-context";
import type { StockUnit } from "../stock/values";
import { trimDecimal } from "./decimals";
import type { ComponentKind } from "./values";

/** A Prep, what one batch yields, and that batch's Recipe lines in entry order. Quantities are plain decimal text. */
export type PrepWithRecipe = {
  prepId: string;
  name: string;
  nameKey: string;
  active: boolean;
  yieldQuantity: string;
  yieldUnit: StockUnit;
  /** Each in the component's base unit (kg, l or each): a Stock Item's unit, or a Prep's yield unit. */
  lines: BatchLine[];
};

export type BatchLine = { componentKind: ComponentKind; componentId: string; name: string; unit: StockUnit; quantity: string };

/**
 * Every Prep of the Organization, active or not, by name, with its batch Recipe in base units: what
 * the Production Plan scales on the mix sheet. Every role may read it, as every role sees the plan.
 */
export async function listPrepsWithRecipes(ctx: RequestContext): Promise<PrepWithRecipe[]> {
  requireRole(ctx, ...ROLES);
  const db = getDb();
  const org = ctx.organizationId;
  const componentPrep = alias(prep, "component_prep");
  const [prepRows, lineRows] = await Promise.all([
    db
      .select({
        prepId: prep.id,
        name: prep.name,
        nameKey: prep.nameKey,
        active: prep.active,
        yieldQuantity: prep.yieldQuantity,
        yieldUnit: prep.yieldUnit,
      })
      .from(prep)
      .where(eq(prep.organizationId, org))
      .orderBy(asc(prep.nameKey)),
    db
      .select({
        prepId: recipeLine.prepId,
        stockItemId: stockItem.id,
        stockItemName: stockItem.name,
        stockItemUnit: stockItem.unit,
        componentPrepId: componentPrep.id,
        componentPrepName: componentPrep.name,
        componentPrepUnit: componentPrep.yieldUnit,
        quantity: recipeLine.quantity,
      })
      .from(recipeLine)
      .leftJoin(stockItem, eq(stockItem.id, recipeLine.componentStockItemId))
      .leftJoin(componentPrep, eq(componentPrep.id, recipeLine.componentPrepId))
      .where(and(eq(recipeLine.organizationId, org), isNotNull(recipeLine.prepId)))
      .orderBy(asc(recipeLine.position)),
  ]);

  const preps = new Map<string, PrepWithRecipe>(
    prepRows.map((p) => [p.prepId, { ...p, yieldQuantity: trimDecimal(p.yieldQuantity), lines: [] }]),
  );
  for (const row of lineRows) {
    if (row.prepId !== null) preps.get(row.prepId)?.lines.push(toLine(row));
  }
  return [...preps.values()];
}

type LineRow = {
  stockItemId: string | null;
  stockItemName: string | null;
  stockItemUnit: StockUnit | null;
  componentPrepId: string | null;
  componentPrepName: string | null;
  componentPrepUnit: StockUnit | null;
  quantity: string;
};

/** A Recipe line has exactly one component (the recipe_line_one_component check), so a row with neither is corrupt data. */
function toLine(row: LineRow): BatchLine {
  const quantity = trimDecimal(row.quantity);
  if (row.stockItemId !== null && row.stockItemName !== null && row.stockItemUnit !== null) {
    return { componentKind: "stock_item", componentId: row.stockItemId, name: row.stockItemName, unit: row.stockItemUnit, quantity };
  }
  if (row.componentPrepId !== null && row.componentPrepName !== null && row.componentPrepUnit !== null) {
    return { componentKind: "prep", componentId: row.componentPrepId, name: row.componentPrepName, unit: row.componentPrepUnit, quantity };
  }
  throw new Error("A Recipe line has neither a Stock Item nor a Prep.");
}
