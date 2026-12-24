import { and, asc, eq } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb } from "../db/client";
import { dough, product, recipeLine } from "../db/schema";
import { requireRole, type RequestContext } from "../request-context";
import type { ComponentKind } from "./values";

type Named = { id: string; name: string };

/** The Doughs and Products whose Recipes use a component, each by name. */
export type RecipeUsers = { doughs: Named[]; products: Named[] };

/** Where a Stock Item or Dough is used: the deactivation guards ask this before deactivating. */
export async function whereUsed(
  ctx: RequestContext,
  component: { componentKind: ComponentKind; componentId: string },
): Promise<RecipeUsers> {
  requireRole(ctx, "org_admin", "production");
  const db = getDb();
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
