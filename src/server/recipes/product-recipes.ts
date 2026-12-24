import { and, eq } from "drizzle-orm";
import { getDb } from "../db/client";
import { product } from "../db/schema";
import { NotFoundError, ValidationError } from "../errors";
import { requireRole, type RequestContext } from "../request-context";
import { lockRecipeGraph } from "./graph-lock";
import { checkLines, readLines, replaceLines } from "./recipe-lines";
import type { RecipeLine, RecipeLineInput } from "./values";

/** A Product's Recipe: what goes into one unit. No yield. No lines: "No Recipe yet". */
export type ProductRecipe = { lines: RecipeLine[] };

const READ_ROLES = ["org_admin", "production"] as const;

export async function getProductRecipe(ctx: RequestContext, productId: string): Promise<ProductRecipe> {
  requireRole(ctx, ...READ_ROLES);
  const db = getDb();
  const [owner] = await db.select({ id: product.id }).from(product).where(ownProduct(ctx, productId));
  if (!owner) throw new NotFoundError("Product");
  return { lines: await readLines(db, { productId }) };
}

/**
 * Replaces all of the Product's lines with these, in one transaction. Lines are typed
 * in their entry unit (g, ml or each). Any problem saves nothing, and the
 * ValidationError lists every problem found. A Product can't be a component, so
 * there's no cycle to check.
 */
export async function saveProductRecipe(
  ctx: RequestContext,
  productId: string,
  input: { lines: RecipeLineInput[] },
): Promise<ProductRecipe> {
  requireRole(ctx, "org_admin");
  const db = getDb();
  const [owner] = await db.select({ id: product.id }).from(product).where(ownProduct(ctx, productId));
  if (!owner) throw new NotFoundError("Product");

  await db.transaction(async (tx) => {
    // Checked under the lock, so a component can't be deactivated between the check and the save.
    await lockRecipeGraph(tx, ctx);
    const { lines, problems } = await checkLines(tx, ctx, { productId }, input.lines);
    if (problems.length > 0) throw new ValidationError(problems);
    await replaceLines(tx, ctx, { productId }, lines);
  });
  return getProductRecipe(ctx, productId);
}

function ownProduct(ctx: RequestContext, id: string) {
  return and(eq(product.id, id), eq(product.organizationId, ctx.organizationId));
}
