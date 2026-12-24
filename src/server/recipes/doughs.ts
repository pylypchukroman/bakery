import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { cleanName, isUniqueViolation, nameKey } from "../catalog/names";
import { getDb, type Queryable } from "../db/client";
import { dough } from "../db/schema";
import { NotFoundError, ValidationError } from "../errors";
import { requireRole, type RequestContext } from "../request-context";
import { parsePositiveDecimal, trimDecimal } from "./decimals";
import { assertNotInRecipes } from "./where-used";

/** A Dough: `yieldKg` is what one batch weighs, in kg, as exact decimal text ("2.4"). */
export type Dough = { id: string; name: string; yieldKg: string; active: boolean };

/** Roles that may see Doughs and Recipes. Changing them is org_admin only; bakers see none, as with Products. */
const READ_ROLES = ["org_admin", "production"] as const;

const columns = { id: dough.id, name: dough.name, yieldKg: dough.yieldKg, active: dough.active };

/** The Organization's Doughs, active and inactive, by name. */
export async function listDoughs(ctx: RequestContext): Promise<Dough[]> {
  requireRole(ctx, ...READ_ROLES);
  const rows = await getDb()
    .select(columns)
    .from(dough)
    .where(eq(dough.organizationId, ctx.organizationId))
    .orderBy(asc(dough.nameKey));
  return rows.map(shown);
}

export async function getDough(ctx: RequestContext, id: string): Promise<Dough> {
  requireRole(ctx, ...READ_ROLES);
  const [row] = await getDb().select(columns).from(dough).where(ownDough(ctx, id));
  if (!row) throw new NotFoundError("Dough");
  return shown(row);
}

export async function createDough(ctx: RequestContext, input: { name: string; yieldKg: string }): Promise<Dough> {
  requireRole(ctx, "org_admin");
  const name = validName(input.name);
  const yieldKg = validYield(input.yieldKg);
  await assertNameFree(ctx, name);
  try {
    const [row] = await getDb()
      .insert(dough)
      .values({ id: randomUUID(), organizationId: ctx.organizationId, name, nameKey: nameKey(name), yieldKg })
      .returning(columns);
    return shown(row);
  } catch (error) {
    if (isUniqueViolation(error)) throw nameTaken(name);
    throw error;
  }
}

export async function renameDough(ctx: RequestContext, id: string, newName: string): Promise<Dough> {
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
export async function setDoughYield(ctx: RequestContext, id: string, yieldKg: string): Promise<Dough> {
  requireRole(ctx, "org_admin");
  return update(ctx, id, { yieldKg: validYield(yieldKg) });
}

/** Refused while any Recipe uses the Dough; the message names the Doughs and Products that do. */
export async function deactivateDough(ctx: RequestContext, id: string): Promise<Dough> {
  requireRole(ctx, "org_admin");
  return getDb().transaction(async (tx) => {
    const [current] = await tx.select({ name: dough.name }).from(dough).where(ownDough(ctx, id));
    if (!current) throw new NotFoundError("Dough");
    await assertNotInRecipes(tx, ctx, { componentKind: "dough", componentId: id, name: current.name });
    return update(ctx, id, { active: false }, tx);
  });
}

export async function reactivateDough(ctx: RequestContext, id: string): Promise<Dough> {
  requireRole(ctx, "org_admin");
  return update(ctx, id, { active: true });
}

/** The Dough with this id in the caller's Organization; another Organization's id matches nothing. */
export function ownDough(ctx: RequestContext, id: string) {
  return and(eq(dough.id, id), eq(dough.organizationId, ctx.organizationId));
}

async function update(ctx: RequestContext, id: string, values: Partial<typeof dough.$inferInsert>, db: Queryable = getDb()) {
  const [row] = await db
    .update(dough)
    .set({ ...values, updatedAt: new Date() })
    .where(ownDough(ctx, id))
    .returning(columns);
  if (!row) throw new NotFoundError("Dough");
  return shown(row);
}

function shown(row: Dough): Dough {
  return { ...row, yieldKg: trimDecimal(row.yieldKg) };
}

/** Throws if another Dough in the Organization already has this name (ignoring case and spaces). */
async function assertNameFree(ctx: RequestContext, name: string, exceptId?: string) {
  const [clash] = await getDb()
    .select(columns)
    .from(dough)
    .where(and(eq(dough.organizationId, ctx.organizationId), eq(dough.nameKey, nameKey(name))));
  if (clash && clash.id !== exceptId) throw nameTaken(clash.name);
}

function validName(raw: string): string {
  const name = cleanName(raw);
  if (!name) throw new ValidationError("Dough name can't be empty.");
  return name;
}

export const YIELD_PROBLEM = "A Dough's yield is a weight in kg greater than 0, with at most 3 decimals.";

/** A yield as canonical kg text, or null: up to 3 decimals (grams) and 9 digits before the point, as the column holds. */
export function parseYield(raw: string): string | null {
  return parsePositiveDecimal(raw, 3, 9);
}

function validYield(raw: string): string {
  const yieldKg = parseYield(raw);
  if (!yieldKg) throw new ValidationError(YIELD_PROBLEM);
  return yieldKg;
}

function nameTaken(existingName: string): ValidationError {
  return new ValidationError(`A Dough named "${existingName}" already exists.`);
}
