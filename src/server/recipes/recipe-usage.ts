import { and, asc, eq, isNotNull, notExists } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb } from "../db/client";
import { prep, product, recipeLine, stockItem } from "../db/schema";
import { ROLES } from "../organizations/roles";
import { Ratio } from "../ratio";
import { requireRole, type RequestContext } from "../request-context";
import type { StockUnit } from "../stock/values";
import { trimDecimal } from "./decimals";
import { recipeGraphWalk, type WalkRow } from "./graph-walk";
import type { ComponentKind } from "./values";

// Recipe usage: how much of each Stock Item and Prep one unit of a Product uses, through its Recipe
// and the Recipes of its Preps. Stock charges it against delivered Orders and Demand; the Production
// Plan sizes and times Preps from its paths. Both read it here, so they can't walk the Recipe graph
// differently.
//
// - Every Recipe line is followed, with no inactive-Prep filter: an inactive Prep can't be in a
//   Recipe (deactivation is refused while it's used, and inactive components can't be added).
// - A Product Recipe is per piece; a Prep's lines are a batch, so each counts line ÷ yield per unit
//   of the Prep used. All of it is exact (Ratio), with no rounding.
// - The graph walk (graph-walk.ts) is private to this module and keeps its depth guard.

/** The Organization's Recipe usage. */
export type RecipeUsage = {
  /** Product id → Stock Item id → the exact quantity one piece uses, in the Stock Item's unit, summed over every path. */
  stockItemsPerPiece: Map<string, Map<string, Ratio>>;
  /** Product id → every path from it to a Prep, one per route through the Recipes. */
  prepPaths: Map<string, PrepPath[]>;
  /** Every Prep of the Organization, active or not, with its batch Recipe. */
  preps: Map<string, UsagePrep>;
  /** Active Products with no Recipe lines, by name: they use nothing. */
  productsWithoutRecipe: { productId: string; name: string }[];
  /** Active Preps with no Recipe lines, by name: what uses them uses nothing through them. */
  prepsWithoutLines: { prepId: string; name: string }[];
};

/** One route from a Product to a Prep it uses. */
export type PrepPath = {
  prepId: string;
  /** The exact quantity of the Prep one piece of the Product uses along this path, in the Prep's yield unit. */
  perPiece: Ratio;
  /** The Preps passed through to reach it, outermost first; empty when it is in the Product's own Recipe. */
  via: string[];
};

/** A Prep, what one batch yields, and that batch's Recipe lines in entry order. Quantities are plain decimal text. */
export type UsagePrep = {
  prepId: string;
  name: string;
  nameKey: string;
  yieldQuantity: string;
  yieldUnit: StockUnit;
  active: boolean;
  /** Each in the component's base unit (kg, l or each): a Stock Item's unit, or a Prep's yield unit. */
  lines: UsageLine[];
};

export type UsageLine = { componentKind: ComponentKind; componentId: string; name: string; unit: StockUnit; quantity: string };

/**
 * The Organization's Recipe usage, loaded at once; read it once per request. Every role may read it:
 * Stock on Hand and the Production Plan, which every role sees, are made from it.
 */
export async function getRecipeUsage(ctx: RequestContext): Promise<RecipeUsage> {
  requireRole(ctx, ...ROLES);
  const db = getDb();
  const org = ctx.organizationId;
  const componentPrep = alias(prep, "component_prep");
  const [walk, prepRows, lineRows, productsWithoutRecipe] = await Promise.all([
    db.execute<WalkRow>(recipeGraphWalk(org)),
    db
      .select({
        prepId: prep.id,
        name: prep.name,
        nameKey: prep.nameKey,
        yieldQuantity: prep.yieldQuantity,
        yieldUnit: prep.yieldUnit,
        active: prep.active,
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
    db
      .select({ productId: product.id, name: product.name })
      .from(product)
      .where(
        and(
          eq(product.organizationId, org),
          eq(product.active, true),
          notExists(db.select().from(recipeLine).where(and(eq(recipeLine.productId, product.id), eq(recipeLine.organizationId, org)))),
        ),
      )
      .orderBy(asc(product.nameKey)),
  ]);

  const preps = new Map<string, UsagePrep>(
    prepRows.map((p) => [p.prepId, { ...p, yieldQuantity: trimDecimal(p.yieldQuantity), lines: [] }]),
  );
  for (const row of lineRows) {
    const line = toLine(row);
    if (line && row.prepId !== null) preps.get(row.prepId)?.lines.push(line);
  }

  const stockItemsPerPiece = new Map<string, Map<string, Ratio>>();
  const prepPaths = new Map<string, PrepPath[]>();
  for (const row of walk) {
    const perPiece = Ratio.parse(row.amount).dividedBy(Ratio.parse(row.per));
    if (row.stock_item_id !== null) {
      const items = stockItemsPerPiece.get(row.product_id) ?? new Map<string, Ratio>();
      items.set(row.stock_item_id, (items.get(row.stock_item_id) ?? Ratio.zero).plus(perPiece));
      stockItemsPerPiece.set(row.product_id, items);
    } else if (row.prep_id !== null) {
      prepPaths.set(row.product_id, [...(prepPaths.get(row.product_id) ?? []), { prepId: row.prep_id, perPiece, via: row.via }]);
    }
  }

  return {
    stockItemsPerPiece,
    prepPaths,
    preps,
    productsWithoutRecipe,
    prepsWithoutLines: [...preps.values()].filter((p) => p.active && p.lines.length === 0).map((p) => ({ prepId: p.prepId, name: p.name })),
  };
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

function toLine(row: LineRow): UsageLine | null {
  const quantity = trimDecimal(row.quantity);
  if (row.stockItemId !== null && row.stockItemName !== null && row.stockItemUnit !== null) {
    return { componentKind: "stock_item", componentId: row.stockItemId, name: row.stockItemName, unit: row.stockItemUnit, quantity };
  }
  if (row.componentPrepId !== null && row.componentPrepName !== null && row.componentPrepUnit !== null) {
    return { componentKind: "prep", componentId: row.componentPrepId, name: row.componentPrepName, unit: row.componentPrepUnit, quantity };
  }
  return null;
}
