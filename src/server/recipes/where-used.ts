import { and, asc, eq } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb, type Queryable, type Tx } from "../db/client";
import { dough, product, recipeLine } from "../db/schema";
import { ValidationError } from "../errors";
import { requireRole, type RequestContext } from "../request-context";
import { lockRecipeGraph } from "./graph-lock";
import type { ComponentKind } from "./values";

type Named = { id: string; name: string };

/** The Doughs and Products whose Recipes use a component, each by name. */
export type RecipeUsers = { doughs: Named[]; products: Named[] };

type ComponentRef = { componentKind: ComponentKind; componentId: string };

/** Where a Stock Item or Dough is used. */
export async function whereUsed(ctx: RequestContext, component: ComponentRef): Promise<RecipeUsers> {
  requireRole(ctx, "org_admin", "production");
  return usersOf(getDb(), ctx, component);
}

/**
 * The deactivation guard: takes the Recipe-graph lock, then refuses while any Recipe
 * uses the component, naming the Doughs and Products that do. Call it in the same
 * transaction as the deactivation, so no Recipe save can add the component in between.
 */
export async function assertNotInRecipes(tx: Tx, ctx: RequestContext, component: ComponentRef & { name: string }) {
  await lockRecipeGraph(tx, ctx);
  const users = await usersOf(tx, ctx, component);
  if (users.doughs.length + users.products.length > 0) {
    throw new ValidationError(
      `${component.name} is used in the Recipes of ${namesOfUsers(users)}. Remove it from them before deactivating it.`,
    );
  }
}

async function usersOf(db: Queryable, ctx: RequestContext, component: ComponentRef): Promise<RecipeUsers> {
  const uses = and(
    eq(recipeLine.organizationId, ctx.organizationId),
    component.componentKind === "stock_item"
      ? eq(recipeLine.componentStockItemId, component.componentId)
      : eq(recipeLine.componentDoughId, component.componentId),
  );
  const owner = alias(dough, "owner");
  const [doughs, products] = await Promise.all([
    db
      .select({ id: owner.id, name: owner.name })
      .from(recipeLine)
      .innerJoin(owner, eq(owner.id, recipeLine.doughId))
      .where(uses)
      .orderBy(asc(owner.nameKey)),
    db
      .select({ id: product.id, name: product.name })
      .from(recipeLine)
      .innerJoin(product, eq(product.id, recipeLine.productId))
      .where(uses)
      .orderBy(asc(product.nameKey)),
  ]);
  return { doughs, products };
}

/** "A", "A and B", "A, B and C": the users' names, Doughs first, for a refusal message. */
export function namesOfUsers(users: RecipeUsers): string {
  const names = [...users.doughs, ...users.products].map((u) => u.name);
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}
