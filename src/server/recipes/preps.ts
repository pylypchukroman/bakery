import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { cleanName, isUniqueViolation, nameKey } from "../catalog/names";
import { getDb, type Queryable } from "../db/client";
import { prep } from "../db/schema";
import { NotFoundError, ValidationError } from "../errors";
import { requireRole, type RequestContext } from "../request-context";
import { parsePositiveDecimal, trimDecimal } from "./decimals";
import { READ_ROLES } from "./access";
import type { StockUnit } from "../stock/values";
import type { PrepType } from "./values";
import { assertNotInRecipes } from "./where-used";

/**
 * A Prep: anything the bakery makes and then uses in other Recipes. `yieldQuantity` is
 * what one batch yields, in `yieldUnit`, as exact decimal text ("2.4").
 */
export type Prep = {
  id: string;
  name: string;
  type: PrepType;
  yieldQuantity: string;
  yieldUnit: StockUnit;
  active: boolean;
};

const columns = {
  id: prep.id,
  name: prep.name,
  type: prep.type,
  yieldQuantity: prep.yieldQuantity,
  yieldUnit: prep.yieldUnit,
  active: prep.active,
};

/** The Organization's Preps, active and inactive, by name. */
export async function listPreps(ctx: RequestContext): Promise<Prep[]> {
  requireRole(ctx, ...READ_ROLES);
  const rows = await getDb()
    .select(columns)
    .from(prep)
    .where(eq(prep.organizationId, ctx.organizationId))
    .orderBy(asc(prep.nameKey));
  return rows.map(shown);
}

export async function getPrep(ctx: RequestContext, id: string): Promise<Prep> {
  requireRole(ctx, ...READ_ROLES);
  const [row] = await getDb().select(columns).from(prep).where(ownPrep(ctx, id));
  if (!row) throw new NotFoundError("Prep");
  return shown(row);
}

export async function createPrep(ctx: RequestContext, input: { name: string; yieldQuantity: string }): Promise<Prep> {
  requireRole(ctx, "org_admin");
  const name = validName(input.name);
  const yieldQuantity = validYield(input.yieldQuantity);
  await assertNameFree(ctx, name);
  try {
    const [row] = await getDb()
      .insert(prep)
      .values({ id: randomUUID(), organizationId: ctx.organizationId, name, nameKey: nameKey(name), yieldQuantity })
      .returning(columns);
    return shown(row);
  } catch (error) {
    if (isUniqueViolation(error)) throw nameTaken(name);
    throw error;
  }
}

export async function renamePrep(ctx: RequestContext, id: string, newName: string): Promise<Prep> {
  requireRole(ctx, "org_admin");
  const name = validName(newName);
  await assertNameFree(ctx, name, id);
  try {
    return await update(ctx, id, { name, nameKey: nameKey(name) });
  } catch (error) {
    if (isUniqueViolation(error)) throw nameTaken(name);
    throw error;
  }
}

/** Changes the weight one batch yields, in kg. */
export async function setPrepYield(ctx: RequestContext, id: string, yieldQuantity: string): Promise<Prep> {
  requireRole(ctx, "org_admin");
  return update(ctx, id, { yieldQuantity: validYield(yieldQuantity) });
}

/** Refused while any Recipe uses the Prep; the message names the Preps and Products that do. */
export async function deactivatePrep(ctx: RequestContext, id: string): Promise<Prep> {
  requireRole(ctx, "org_admin");
  return getDb().transaction(async (tx) => {
    const [current] = await tx.select({ name: prep.name }).from(prep).where(ownPrep(ctx, id));
    if (!current) throw new NotFoundError("Prep");
    await assertNotInRecipes(tx, ctx, { componentKind: "prep", componentId: id, name: current.name });
    return update(ctx, id, { active: false }, tx);
  });
}

export async function reactivatePrep(ctx: RequestContext, id: string): Promise<Prep> {
  requireRole(ctx, "org_admin");
  return update(ctx, id, { active: true });
}

/** The Prep with this id in the caller's Organization; another Organization's id matches nothing. */
export function ownPrep(ctx: RequestContext, id: string) {
  return and(eq(prep.id, id), eq(prep.organizationId, ctx.organizationId));
}

async function update(ctx: RequestContext, id: string, values: Partial<typeof prep.$inferInsert>, db: Queryable = getDb()) {
  const [row] = await db
    .update(prep)
    .set({ ...values, updatedAt: new Date() })
    .where(ownPrep(ctx, id))
    .returning(columns);
  if (!row) throw new NotFoundError("Prep");
  return shown(row);
}

function shown(row: Prep): Prep {
  return { ...row, yieldQuantity: trimDecimal(row.yieldQuantity) };
}

/** Throws if another Prep in the Organization already has this name (ignoring case and spaces). */
async function assertNameFree(ctx: RequestContext, name: string, exceptId?: string) {
  const [clash] = await getDb()
    .select(columns)
    .from(prep)
    .where(and(eq(prep.organizationId, ctx.organizationId), eq(prep.nameKey, nameKey(name))));
  if (clash && clash.id !== exceptId) throw nameTaken(clash.name);
}

function validName(raw: string): string {
  const name = cleanName(raw);
  if (!name) throw new ValidationError("Prep name can't be empty.");
  return name;
}

export const YIELD_PROBLEM = "A Prep's yield is a weight in kg greater than 0, with at most 3 decimals.";

/** A yield as canonical kg text, or null: up to 3 decimals (grams) and 9 digits before the point, as the column holds. */
export function parseYield(raw: string): string | null {
  return parsePositiveDecimal(raw, 3, 9);
}

function validYield(raw: string): string {
  const yieldQuantity = parseYield(raw);
  if (!yieldQuantity) throw new ValidationError(YIELD_PROBLEM);
  return yieldQuantity;
}

function nameTaken(existingName: string): ValidationError {
  return new ValidationError(`A Prep named "${existingName}" already exists.`);
}
