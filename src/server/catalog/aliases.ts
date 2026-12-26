import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { getDb, type Queryable } from "../db/client";
import { customer, customerAlias, product, productAlias } from "../db/schema";
import { NotFoundError, ValidationError } from "../errors";
import { requireRole, type RequestContext } from "../request-context";
import { cleanName, isUniqueViolation, nameKey } from "./names";

/**
 * Aliases: other names for a Product or Customer, as written in Order Sheets.
 * A name is matched once and every later import of the Organization uses it.
 * Alias keys are unique per Organization and never equal another record's name key.
 */

export type ProductAlias = { id: string; name: string; productId: string };
export type CustomerAlias = { id: string; name: string; customerId: string };

/** Matching names is part of importing, so production may do it. Removing an alias is org_admin only. */
const MATCH_ROLES = ["org_admin", "production"] as const;

/** The two kinds of record that take aliases, described once so their rules can't drift apart. */
const KINDS = {
  Product: { record: product, alias: productAlias, owner: productAlias.productId, ownerColumn: (productId: string) => ({ productId }) },
  Customer: { record: customer, alias: customerAlias, owner: customerAlias.customerId, ownerColumn: (customerId: string) => ({ customerId }) },
} as const;
type Kind = keyof typeof KINDS;

/** Remembers that `name` in an Order Sheet means this Product. Matching the same name to it again changes nothing. */
export async function matchProductName(
  ctx: RequestContext,
  input: { name: string; productId: string },
): Promise<ProductAlias> {
  requireRole(ctx, ...MATCH_ROLES);
  const { id, name, ownerId } = await addAlias(ctx, "Product", input.name, input.productId);
  return { id, name, productId: ownerId };
}

/** Remembers that `name` in an Order Sheet means this Customer. Matching the same name to it again changes nothing. */
export async function matchCustomerName(
  ctx: RequestContext,
  input: { name: string; customerId: string },
): Promise<CustomerAlias> {
  requireRole(ctx, ...MATCH_ROLES);
  const { id, name, ownerId } = await addAlias(ctx, "Customer", input.name, input.customerId);
  return { id, name, customerId: ownerId };
}

/** Every Product alias of the caller's Organization, by name. */
export async function listProductAliases(ctx: RequestContext): Promise<ProductAlias[]> {
  requireRole(ctx, ...MATCH_ROLES);
  const rows = await listAliases(ctx, "Product");
  return rows.map(({ ownerId, ...r }) => ({ ...r, productId: ownerId }));
}

/** Every Customer alias of the caller's Organization, by name. */
export async function listCustomerAliases(ctx: RequestContext): Promise<CustomerAlias[]> {
  requireRole(ctx, ...MATCH_ROLES);
  const rows = await listAliases(ctx, "Customer");
  return rows.map(({ ownerId, ...r }) => ({ ...r, customerId: ownerId }));
}

/** Forgets a wrong match; the name is unknown again in later imports. */
export async function removeProductAlias(ctx: RequestContext, aliasId: string): Promise<void> {
  requireRole(ctx, "org_admin");
  await removeAlias(ctx, "Product", aliasId);
}

export async function removeCustomerAlias(ctx: RequestContext, aliasId: string): Promise<void> {
  requireRole(ctx, "org_admin");
  await removeAlias(ctx, "Customer", aliasId);
}

/**
 * For creating or renaming a record: refuses a name that is another record's
 * alias, and drops the record's own alias with that name (it would be redundant).
 */
export async function claimNameFromAliases(db: Queryable, ctx: RequestContext, kind: Kind, name: string, ownerId?: string) {
  const taken = await aliasNamed(db, ctx, kind, name);
  if (!taken) return;
  if (taken.ownerId !== ownerId) throw new ValidationError(await clashMessage(db, ctx, kind, name, taken.ownerId));
  const { alias } = KINDS[kind];
  await db.delete(alias).where(and(eq(alias.id, taken.id), eq(alias.organizationId, ctx.organizationId)));
}

/**
 * Read-only: the refusal claimNameFromAliases would give for this name (it is
 * another record's alias), or null. Changes nothing.
 */
export async function aliasClash(db: Queryable, ctx: RequestContext, kind: Kind, name: string, ownerId?: string): Promise<string | null> {
  const taken = await aliasNamed(db, ctx, kind, name);
  if (!taken || taken.ownerId === ownerId) return null;
  return clashMessage(db, ctx, kind, name, taken.ownerId);
}

async function aliasNamed(db: Queryable, ctx: RequestContext, kind: Kind, name: string) {
  const { alias, owner } = KINDS[kind];
  const [taken] = await db
    .select({ id: alias.id, ownerId: owner })
    .from(alias)
    .where(and(eq(alias.organizationId, ctx.organizationId), eq(alias.nameKey, nameKey(name))));
  return taken;
}

async function clashMessage(db: Queryable, ctx: RequestContext, kind: Kind, name: string, ownerId: string): Promise<string> {
  return `"${cleanName(name)}" is already matched to ${await recordLabel(db, ctx, kind, ownerId)}.`;
}

async function addAlias(ctx: RequestContext, kind: Kind, rawName: string, ownerId: string) {
  const name = cleanName(rawName);
  if (!name) throw new ValidationError("A name to match can't be empty.");
  const key = nameKey(name);
  const { record, alias, owner, ownerColumn } = KINDS[kind];
  try {
    return await getDb().transaction(async (tx) => {
      const [target] = await tx
        .select({ id: record.id })
        .from(record)
        .where(and(eq(record.id, ownerId), eq(record.organizationId, ctx.organizationId)));
      if (!target) throw new NotFoundError(kind);
      const [named] = await tx
        .select({ name: record.name })
        .from(record)
        .where(and(eq(record.organizationId, ctx.organizationId), eq(record.nameKey, key)));
      if (named) throw new ValidationError(`"${name}" is already the name of ${kind} ${named.name}.`);
      const [existing] = await tx
        .select({ id: alias.id, name: alias.name, ownerId: owner })
        .from(alias)
        .where(and(eq(alias.organizationId, ctx.organizationId), eq(alias.nameKey, key)));
      if (existing) {
        if (existing.ownerId === ownerId) return existing;
        throw new ValidationError(`"${name}" is already matched to ${await recordLabel(tx, ctx, kind, existing.ownerId)}.`);
      }
      const [row] = await tx
        .insert(alias)
        .values({ id: randomUUID(), organizationId: ctx.organizationId, name, nameKey: key, ...ownerColumn(ownerId) })
        .returning({ id: alias.id, name: alias.name, ownerId: owner });
      return row;
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new ValidationError(`"${name}" was just matched by someone else; preview again.`);
    throw error;
  }
}

async function listAliases(ctx: RequestContext, kind: Kind) {
  const { alias, owner } = KINDS[kind];
  return getDb()
    .select({ id: alias.id, name: alias.name, ownerId: owner })
    .from(alias)
    .where(eq(alias.organizationId, ctx.organizationId))
    .orderBy(asc(alias.nameKey));
}

async function removeAlias(ctx: RequestContext, kind: Kind, aliasId: string) {
  const { alias } = KINDS[kind];
  const removed = await getDb()
    .delete(alias)
    .where(and(eq(alias.id, aliasId), eq(alias.organizationId, ctx.organizationId)))
    .returning({ id: alias.id });
  if (!removed.length) throw new NotFoundError(`${kind} alias`);
}

/** "Product Sourdough Loaf": how a record of the caller's Organization is named in messages. */
async function recordLabel(db: Queryable, ctx: RequestContext, kind: Kind, id: string): Promise<string> {
  const { record } = KINDS[kind];
  const [row] = await db
    .select({ name: record.name })
    .from(record)
    .where(and(eq(record.id, id), eq(record.organizationId, ctx.organizationId)));
  return `${kind} ${row?.name ?? "(removed)"}`;
}
