import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { getDb, type Queryable } from "../db/client";
import { NotFoundError, ValidationError } from "../errors";
import { orderLine, product } from "../db/schema";
import { requireRole, type RequestContext } from "../request-context";
import { aliasClash, claimNameFromAliases } from "./aliases";
import { cleanName, isForeignKeyViolation, isUniqueViolation, nameKey } from "./names";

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
  return getDb().transaction((tx) => insertProduct(tx, ctx, { id: randomUUID(), name }));
}

/**
 * Checks a new Product's name: not empty, not another Product's name, and not a name
 * already matched to another Product. Lists every problem; `name` is null when there's any.
 */
export async function checkNewProduct(
  db: Queryable,
  ctx: RequestContext,
  input: { name: string },
): Promise<{ name: string | null; problems: string[] }> {
  const problems: string[] = [];
  const name = cleanName(input.name);
  if (!name) problems.push(EMPTY_NAME);
  else {
    const clash = await nameHolder(db, ctx, name);
    if (clash) problems.push(nameTaken(clash.name).message);
    const aliasProblem = await aliasClash(db, ctx, "Product", name);
    if (aliasProblem) problems.push(aliasProblem);
  }
  return { name: problems.length > 0 ? null : name, problems };
}

/**
 * Inserts a Product with a checked name, inside the caller's transaction, taking the name
 * over from the Order Sheet aliases. Two creates racing for one name: the loser is refused
 * as a taken name.
 */
export async function insertProduct(db: Queryable, ctx: RequestContext, values: { id: string; name: string }): Promise<Product> {
  try {
    await claimNameFromAliases(db, ctx, "Product", values.name);
    const [row] = await db
      .insert(product)
      .values({ organizationId: ctx.organizationId, nameKey: nameKey(values.name), ...values })
      .returning(columns);
    return row;
  } catch (error) {
    if (isUniqueViolation(error)) throw nameTaken(values.name);
    throw error;
  }
}

/** The Product in the Organization that already has this name (ignoring case and spaces), if any. */
async function nameHolder(db: Queryable, ctx: RequestContext, name: string) {
  const [clash] = await db
    .select({ id: product.id, name: product.name })
    .from(product)
    .where(and(eq(product.organizationId, ctx.organizationId), eq(product.nameKey, nameKey(name))));
  return clash;
}

/** Throws if another Product in the Organization already has this name (ignoring case and spaces). */
async function assertNameFree(ctx: RequestContext, name: string, exceptId?: string) {
  const clash = await nameHolder(getDb(), ctx, name);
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

/**
 * Deletes the Product, its Recipe and its aliases for good. Refused while any Order has it:
 * past Orders and the stock they used stay as they were. Deactivate it instead.
 */
export async function deleteProduct(ctx: RequestContext, id: string): Promise<void> {
  requireRole(ctx, "org_admin");
  const { name } = await getProduct(ctx, id);
  const onOrders = new ValidationError(`${name} is on Orders, so it can't be deleted. Deactivate it instead.`);
  const [used] = await getDb()
    .select({ id: orderLine.id })
    .from(orderLine)
    .where(and(eq(orderLine.organizationId, ctx.organizationId), eq(orderLine.productId, id)))
    .limit(1);
  if (used) throw onOrders;
  try {
    await getDb().delete(product).where(ownProduct(ctx, id));
  } catch (error) {
    // An Order saved between the check and the delete: the database keeps the Product.
    if (isForeignKeyViolation(error)) throw onOrders;
    throw error;
  }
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

const EMPTY_NAME = "Product name can't be empty.";

function validName(raw: string): string {
  const name = cleanName(raw);
  if (!name) throw new ValidationError(EMPTY_NAME);
  return name;
}

/** The message shown when a name is already used in the Organization. */
function nameTaken(existingName: string): ValidationError {
  return new ValidationError(`A Product named "${existingName}" already exists.`);
}
