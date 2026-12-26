import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { cleanName, isUniqueViolation, nameKey } from "../catalog/names";
import { getDb, type Queryable } from "../db/client";
import { prep } from "../db/schema";
import { NotFoundError, ValidationError } from "../errors";
import { requireRole, type RequestContext } from "../request-context";
import { parsePositiveDecimal, trimDecimal } from "./decimals";
import { READ_ROLES } from "./access";
import { isStockUnit, STOCK_UNITS, type StockUnit, UNIT_DECIMALS } from "../stock/values";
import { isPrepType, PREP_TYPE_NAMES, PREP_TYPES, type PrepType } from "./values";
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

/** The Organization's Preps, active and inactive, by name; given a type, only Preps of that type. */
export async function listPreps(ctx: RequestContext, filter: { type?: PrepType } = {}): Promise<Prep[]> {
  requireRole(ctx, ...READ_ROLES);
  const rows = await getDb()
    .select(columns)
    .from(prep)
    .where(and(eq(prep.organizationId, ctx.organizationId), filter.type && eq(prep.type, filter.type)))
    .orderBy(asc(prep.nameKey));
  return rows.map(shown);
}

export async function getPrep(ctx: RequestContext, id: string): Promise<Prep> {
  requireRole(ctx, ...READ_ROLES);
  const [row] = await getDb().select(columns).from(prep).where(ownPrep(ctx, id));
  if (!row) throw new NotFoundError("Prep");
  return shown(row);
}

/**
 * The yield unit is chosen here and never changes, like a Stock Item's unit: Recipe lines
 * using the Prep are stored in it.
 */
export async function createPrep(
  ctx: RequestContext,
  input: { name: string; type: string; yieldQuantity: string; yieldUnit: string },
): Promise<Prep> {
  requireRole(ctx, "org_admin");
  const db = getDb();
  const { prep: values, problems } = await checkNewPrep(db, ctx, input);
  if (!values) throw new ValidationError(problems);
  return insertPrep(db, ctx, { id: randomUUID(), ...values });
}

/** A new Prep's fields, checked and ready to insert. */
export type NewPrep = { name: string; type: PrepType; yieldQuantity: string; yieldUnit: StockUnit };

/**
 * Checks a new Prep's name, type, yield unit and yield together and lists every problem,
 * in that order. `prep` is null when there's any problem. A yield is only checked once
 * its unit is known.
 */
export async function checkNewPrep(
  db: Queryable,
  ctx: RequestContext,
  input: { name: string; type: string; yieldQuantity: string; yieldUnit: string },
): Promise<{ prep: NewPrep | null; problems: string[] }> {
  const problems: string[] = [];
  const name = cleanName(input.name);
  if (!name) problems.push(EMPTY_NAME);
  else {
    const clash = await nameHolder(db, ctx, name);
    if (clash) problems.push(nameTaken(clash.name).message);
  }
  const type = isPrepType(input.type) ? input.type : null;
  if (!type) problems.push(typeProblem(input.type));
  const yieldUnit = isStockUnit(input.yieldUnit) ? input.yieldUnit : null;
  if (!yieldUnit) problems.push(YIELD_UNIT_PROBLEM);
  const yieldQuantity = yieldUnit && parseYield(input.yieldQuantity, yieldUnit);
  if (yieldUnit && !yieldQuantity) problems.push(yieldProblem(yieldUnit));
  if (problems.length > 0 || !type || !yieldUnit || !yieldQuantity) return { prep: null, problems };
  return { prep: { name, type, yieldQuantity, yieldUnit }, problems };
}

/** Inserts a checked Prep. Two creates racing for one name: the loser is refused as a taken name. */
export async function insertPrep(db: Queryable, ctx: RequestContext, values: NewPrep & { id: string }): Promise<Prep> {
  try {
    const [row] = await db
      .insert(prep)
      .values({ organizationId: ctx.organizationId, nameKey: nameKey(values.name), ...values })
      .returning(columns);
    return shown(row);
  } catch (error) {
    if (isUniqueViolation(error)) throw nameTaken(values.name);
    throw error;
  }
}

/**
 * Saves a Prep's name and type together: both are checked before anything is written, so
 * a refused name never leaves a changed type behind. Recipes and stock usage don't change.
 */
export async function editPrep(ctx: RequestContext, id: string, input: { name: string; type: string }): Promise<Prep> {
  requireRole(ctx, "org_admin");
  const name = validName(input.name);
  const type = validType(input.type);
  await assertNameFree(ctx, name, id);
  try {
    return await update(ctx, id, { name, nameKey: nameKey(name), type });
  } catch (error) {
    if (isUniqueViolation(error)) throw nameTaken(name);
    throw error;
  }
}

/** Changes how much one batch yields, in the Prep's own yield unit, which stays as it is. */
export async function setPrepYield(ctx: RequestContext, id: string, yieldQuantity: string): Promise<Prep> {
  requireRole(ctx, "org_admin");
  const { yieldUnit } = await getPrep(ctx, id);
  return update(ctx, id, { yieldQuantity: validYield(yieldQuantity, yieldUnit) });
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

/**
 * Deletes the Prep and its own Recipe lines for good. Refused while any Recipe uses it, so
 * no Recipe or stock usage changes; an unused Prep is never charged.
 */
export async function deletePrep(ctx: RequestContext, id: string): Promise<void> {
  requireRole(ctx, "org_admin");
  await getDb().transaction(async (tx) => {
    const [current] = await tx.select({ name: prep.name }).from(prep).where(ownPrep(ctx, id));
    if (!current) throw new NotFoundError("Prep");
    await assertNotInRecipes(tx, ctx, { componentKind: "prep", componentId: id, name: current.name }, "deleting");
    await tx.delete(prep).where(ownPrep(ctx, id));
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
  const clash = await nameHolder(getDb(), ctx, name);
  if (clash && clash.id !== exceptId) throw nameTaken(clash.name);
}

/** The Prep in the Organization that already has this name (ignoring case and spaces), if any. */
async function nameHolder(db: Queryable, ctx: RequestContext, name: string) {
  const [clash] = await db
    .select({ id: prep.id, name: prep.name })
    .from(prep)
    .where(and(eq(prep.organizationId, ctx.organizationId), eq(prep.nameKey, nameKey(name))));
  return clash;
}

const EMPTY_NAME = "Prep name can't be empty.";

function validName(raw: string): string {
  const name = cleanName(raw);
  if (!name) throw new ValidationError(EMPTY_NAME);
  return name;
}

const YIELD_MEASURES: Record<StockUnit, string> = { kg: "a weight in kg", l: "a volume in l", each: "a number of pieces" };

/** Why a yield in `unit` was refused. */
export function yieldProblem(unit: StockUnit): string {
  const places = UNIT_DECIMALS[unit];
  return `A Prep's yield is ${YIELD_MEASURES[unit]} greater than 0, with at most ${places} decimals.`;
}

/**
 * A yield as canonical text in `unit`, or null: up to the unit's decimals, as a Stock Item
 * in that unit is counted, and 9 digits before the point, as the column holds.
 */
export function parseYield(raw: string, unit: StockUnit): string | null {
  return parsePositiveDecimal(raw, UNIT_DECIMALS[unit], 9);
}

function validYield(raw: string, unit: StockUnit): string {
  const yieldQuantity = parseYield(raw, unit);
  if (!yieldQuantity) throw new ValidationError(yieldProblem(unit));
  return yieldQuantity;
}

const YIELD_UNIT_PROBLEM = `A Prep's batch yields ${oneOf(STOCK_UNITS)}.`;

function validType(raw: string): PrepType {
  if (!isPrepType(raw)) throw new ValidationError(typeProblem(raw));
  return raw;
}

function typeProblem(raw: string): string {
  return `"${raw}" isn't a Prep type. Choose ${oneOf(PREP_TYPES.map((t) => PREP_TYPE_NAMES[t]))}.`;
}

/** "a, b or c" */
function oneOf(choices: readonly string[]): string {
  return `${choices.slice(0, -1).join(", ")} or ${choices.at(-1)}`;
}

function nameTaken(existingName: string): ValidationError {
  return new ValidationError(`A Prep named "${existingName}" already exists.`);
}
