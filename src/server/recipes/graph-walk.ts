import { sql, type SQL } from "drizzle-orm";
import { prep, recipeLine } from "../db/schema";

/**
 * Deepest Prep nesting followed. Saving a Recipe refuses cycles, so real Recipes never get near
 * this; it only stops a runaway query on corrupted data, where deeper lines would go unwalked.
 */
const MAX_PREP_DEPTH = 32;

/**
 * The Recipe graph walked from every Product of the Organization, as a recursive CTE named
 * `walk` to put after `with recursive`. Stock on Hand charges usage through it and the Production
 * Plan sizes Preps through it, so the two can't walk it differently.
 *
 * One row per Recipe line reached from a Product, by every path: `product_id`, the line's
 * component (`prep_id` or `stock_item_id`), and how much of it one piece of the Product needs,
 * in the component's base unit. A Product Recipe is per piece; a Prep's lines are a batch, so
 * each counts line ÷ yield per unit of the Prep used. That amount is given as `factor`, divided
 * step by step in Postgres numeric, and exactly as `amount` ÷ `per`: the product of the path's
 * line quantities over the product of its Preps' yields. `via` lists the Preps passed through
 * to reach the line, outermost first (empty for the Product's own lines).
 */
export function recipeGraphWalk(organizationId: string): SQL {
  return sql`walk(product_id, prep_id, stock_item_id, factor, amount, per, via, depth) as (
      select ${recipeLine.productId}, ${recipeLine.componentPrepId}, ${recipeLine.componentStockItemId},
             ${recipeLine.quantity}::numeric, ${recipeLine.quantity}::numeric, 1::numeric, array[]::text[], 0
      from ${recipeLine}
      where ${recipeLine.organizationId} = ${organizationId} and ${recipeLine.productId} is not null
      union all
      select w.product_id, ${recipeLine.componentPrepId}, ${recipeLine.componentStockItemId},
             w.factor * ${recipeLine.quantity} / ${prep.yieldQuantity}, w.amount * ${recipeLine.quantity},
             w.per * ${prep.yieldQuantity}, w.via || w.prep_id, w.depth + 1
      from walk w
      join ${prep} on ${prep.id} = w.prep_id and ${prep.organizationId} = ${organizationId}
      join ${recipeLine} on ${recipeLine.prepId} = w.prep_id and ${recipeLine.organizationId} = ${organizationId}
      where w.depth < ${MAX_PREP_DEPTH}
    )`;
}
