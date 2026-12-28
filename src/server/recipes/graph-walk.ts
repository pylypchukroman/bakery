import { sql, type SQL } from "drizzle-orm";
import { prep, recipeLine } from "../db/schema";

// Private to Recipe usage (recipe-usage.ts): nothing else walks the Recipe graph.

/**
 * Deepest Prep nesting followed. Saving a Recipe refuses cycles, so real Recipes never get near
 * this; it only stops a runaway query on corrupted data, where deeper lines would go unwalked.
 */
const MAX_PREP_DEPTH = 32;

/** One Recipe line reached from a Product; numbers are Postgres numeric text. */
export type WalkRow = {
  product_id: string;
  prep_id: string | null;
  stock_item_id: string | null;
  amount: string;
  per: string;
  via: string[];
};

/**
 * Every Recipe line reached from every Product of the Organization, by every path: the Product,
 * the line's component (`prep_id` or `stock_item_id`), and how much of it one piece of the Product
 * uses, in the component's base unit, as `amount` ÷ `per`. A Product Recipe is per piece; a Prep's
 * lines are a batch, so each counts line ÷ yield per unit of the Prep used: `amount` is the product
 * of the path's line quantities and `per` the product of its Preps' yields. `via` lists the Preps
 * passed through to reach the line, outermost first (empty for the Product's own lines).
 */
export function recipeGraphWalk(organizationId: string): SQL {
  return sql`
    with recursive walk(product_id, prep_id, stock_item_id, amount, per, via, depth) as (
      select ${recipeLine.productId}, ${recipeLine.componentPrepId}, ${recipeLine.componentStockItemId},
             ${recipeLine.quantity}::numeric, 1::numeric, array[]::text[], 0
      from ${recipeLine}
      where ${recipeLine.organizationId} = ${organizationId} and ${recipeLine.productId} is not null
      union all
      select w.product_id, ${recipeLine.componentPrepId}, ${recipeLine.componentStockItemId},
             w.amount * ${recipeLine.quantity}, w.per * ${prep.yieldQuantity}, w.via || w.prep_id, w.depth + 1
      from walk w
      join ${prep} on ${prep.id} = w.prep_id and ${prep.organizationId} = ${organizationId}
      join ${recipeLine} on ${recipeLine.prepId} = w.prep_id and ${recipeLine.organizationId} = ${organizationId}
      where w.depth < ${MAX_PREP_DEPTH}
    )
    select product_id, prep_id, stock_item_id, amount::text as amount, per::text as per, via
    from walk`;
}
