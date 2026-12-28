import { and, asc, eq, notExists } from "drizzle-orm";
import { getDb } from "../db/client";
import { prep, product, recipeLine } from "../db/schema";
import { ROLES } from "../organizations/roles";
import { Ratio } from "../ratio";
import { requireRole, type RequestContext } from "../request-context";
import { recipeGraphWalk, type WalkRow } from "./graph-walk";

// Recipe usage: how much of each Stock Item and Prep one unit of a Product uses, through its Recipe
// and the Recipes of its Preps. Stock charges it against delivered Orders and Demand; the Production
// Plan sizes and times Preps from its paths. Both read it here, so they can't walk the Recipe graph
// differently.
//
// - Every Recipe line is followed, with no inactive-Prep filter: an inactive Prep can't be in a
//   Recipe (deactivation is refused while it's used, and inactive components can't be added).
// - A Product Recipe is per unit; a Prep's lines are a batch, so each counts line ÷ yield per unit
//   of the Prep used. All of it is exact (Ratio), with no rounding.
// - The graph walk (graph-walk.ts) is private to this module and keeps its depth guard.

/** Stock Item id → an exact quantity, in the Stock Item's unit. */
export type StockItemQuantities = Map<string, Ratio>;

/** Product id → the exact quantity of each Stock Item one unit uses, summed over every path. */
export type StockItemsPerUnit = Map<string, StockItemQuantities>;

/** Product id → every path from it to a Prep, one per route through the Recipes. */
export type PrepPaths = Map<string, PrepPath[]>;

/** A quantity of a Product: Orders delivered, or Demand (a whole number, or a half for a Forecast median). */
export type ProductQuantity = { productId: string; quantity: number };

/** The Organization's Recipe usage. */
export type RecipeUsage = {
  stockItemsPerUnit: StockItemsPerUnit;
  prepPaths: PrepPaths;
  /** Active Products with no Recipe lines, by name: they use nothing. */
  productsWithoutRecipe: { productId: string; name: string }[];
  /** Active Preps with no Recipe lines, by name: what uses them uses nothing through them. */
  prepsWithoutLines: { prepId: string; name: string }[];
  /** The exact quantity of each Stock Item these quantities of Products use, summed; Stock Items they don't use are left out. */
  stockItemsUsed(quantities: Iterable<ProductQuantity>): StockItemQuantities;
};

/** One route from a Product to a Prep it uses. */
export type PrepPath = {
  prepId: string;
  /** The exact quantity of the Prep one unit of the Product uses along this path, in the Prep's yield unit. */
  perUnit: Ratio;
  /** The Preps passed through to reach it, outermost first; empty when it is in the Product's own Recipe. */
  via: string[];
};

/**
 * The Organization's Recipe usage, loaded at once; read it once per request. Every role may read it:
 * Stock on Hand and the Production Plan, which every role sees, are made from it.
 */
export async function getRecipeUsage(ctx: RequestContext): Promise<RecipeUsage> {
  requireRole(ctx, ...ROLES);
  const db = getDb();
  const org = ctx.organizationId;
  const [walk, prepsWithoutLines, productsWithoutRecipe] = await Promise.all([
    db.execute<WalkRow>(recipeGraphWalk(org)),
    db
      .select({ prepId: prep.id, name: prep.name })
      .from(prep)
      .where(
        and(
          eq(prep.organizationId, org),
          eq(prep.active, true),
          notExists(db.select().from(recipeLine).where(and(eq(recipeLine.prepId, prep.id), eq(recipeLine.organizationId, org)))),
        ),
      )
      .orderBy(asc(prep.nameKey)),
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

  const stockItemsPerUnit: StockItemsPerUnit = new Map();
  const prepPaths: PrepPaths = new Map();
  for (const row of walk) {
    const perUnit = Ratio.parse(row.amount).dividedBy(Ratio.parse(row.per));
    if (row.stock_item_id !== null) {
      const items: StockItemQuantities = stockItemsPerUnit.get(row.product_id) ?? new Map();
      items.set(row.stock_item_id, (items.get(row.stock_item_id) ?? Ratio.zero).plus(perUnit));
      stockItemsPerUnit.set(row.product_id, items);
    } else if (row.prep_id !== null) {
      prepPaths.set(row.product_id, [...(prepPaths.get(row.product_id) ?? []), { prepId: row.prep_id, perUnit, via: row.via }]);
    }
  }

  return {
    stockItemsPerUnit,
    prepPaths,
    productsWithoutRecipe,
    prepsWithoutLines,
    stockItemsUsed: (quantities) => stockItemsUsed(stockItemsPerUnit, quantities),
  };
}

function stockItemsUsed(perUnit: StockItemsPerUnit, quantities: Iterable<ProductQuantity>): StockItemQuantities {
  const used: StockItemQuantities = new Map();
  for (const { productId, quantity } of quantities) {
    const items = perUnit.get(productId);
    if (!items) continue;
    const units = Ratio.fromNumber(quantity);
    for (const [stockItemId, each] of items) used.set(stockItemId, (used.get(stockItemId) ?? Ratio.zero).plus(each.times(units)));
  }
  return used;
}
