import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { getDb } from "../db/client";
import { NotFoundError, ValidationError } from "../errors";
import { product } from "../db/schema";
import { requireRole, type RequestContext } from "../request-context";
import { claimNameFromAliases, type Queryable } from "./aliases";
import { cleanName, isUniqueViolation, nameKey } from "./names";

export type Product = { id: string; name: string; active: boolean };

/** Roles that may see the catalog. Changing it is org_admin only. */
const READ_ROLES = ["org_admin", "production"] as const;

const columns = { id: product.id, name: product.name, active: product.active };

/** The Organization's Products, active and inactive, by name. */
export async function listProducts(ctx: RequestContext): Promise<Product[]> {
  requireRole(ctx, ...READ_ROLES);
  return getDb()
    .select(columns)
    .from(product)
    .where(eq(product.organizationId, ctx.organizationId))
    .orderBy(asc(product.nameKey));
}

export async function getProduct(ctx: RequestContext, id: string): Promise<Product> {
  requireRole(ctx, ...READ_ROLES);
  const [row] = await getDb().select(columns).from(product).where(ownProduct(ctx, id));
  if (!row) throw new NotFoundError("Product");
  return row;
}

export async function createProduct(ctx: RequestContext, input: { name: string }): Promise<Product> {
  requireRole(ctx, "org_admin");
  const name = validName(input.name);
  await assertNameFree(ctx, name);
  try {
    return await getDb().transaction(async (tx) => {
      await claimNameFromAliases(tx, ctx, "Product", name);
      const [row] = await tx
        .insert(product)
        .values({ id: randomUUID(), organizationId: ctx.organizationId, name, nameKey: nameKey(name) })
        .returning(columns);
      return row;
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw nameTaken(name);
    throw error;
  }
}

/** Throws if another Product in the Organization already has this name (ignoring case and spaces). */
async function assertNameFree(ctx: RequestContext, name: string, exceptId?: string) {
  const [clash] = await getDb()
    .select(columns)
    .from(product)
    .where(and(eq(product.organizationId, ctx.organizationId), eq(product.nameKey, nameKey(name))));
  if (clash && clash.id !== exceptId) throw nameTaken(clash.name);
}

export async function renameProduct(ctx: RequestContext, id: string, newName: string): Promise<Product> {
  requireRole(ctx, "org_admin");
  const name = validName(newName);
  await assertNameFree(ctx, name, id);
  try {
    return await getDb().transaction(async (tx) => {
      await claimNameFromAliases(tx, ctx, "Product", name, id);
      return update(ctx, id, { name, nameKey: nameKey(name) }, tx);
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw nameTaken(name);
    throw error;
  }
}

/** An inactive Product stays on past Orders but can't be put on new ones. */
export async function deactivateProduct(ctx: RequestContext, id: string): Promise<Product> {
  requireRole(ctx, "org_admin");
  return update(ctx, id, { active: false });
}

export async function reactivateProduct(ctx: RequestContext, id: string): Promise<Product> {
  requireRole(ctx, "org_admin");
  return update(ctx, id, { active: true });
}

/** The Product with this id in the caller's Organization; another Organization's id matches nothing. */
function ownProduct(ctx: RequestContext, id: string) {
  return and(eq(product.id, id), eq(product.organizationId, ctx.organizationId));
}

async function update(ctx: RequestContext, id: string, values: Partial<typeof product.$inferInsert>, db: Queryable = getDb()) {
  const [row] = await db
    .update(product)
    .set({ ...values, updatedAt: new Date() })
    .where(ownProduct(ctx, id))
    .returning(columns);
  if (!row) throw new NotFoundError("Product");
  return row;
}

function validName(raw: string): string {
  const name = cleanName(raw);
  if (!name) throw new ValidationError("Product name can't be empty.");
  return name;
}

/** The message shown when a name is already used in the Organization. */
function nameTaken(existingName: string): ValidationError {
  return new ValidationError(`A Product named "${existingName}" already exists.`);
}
