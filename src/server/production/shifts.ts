import { randomUUID } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import { cleanName, isUniqueViolation, listNames, nameKey, nameOrder } from "../catalog/names";
import { getDb, type Queryable, type Tx } from "../db/client";
import { prep, product, shift, stage } from "../db/schema";
import { isTimeOfDay } from "../dates";
import { NotFoundError, ValidationError } from "../errors";
import { requireRole, type RequestContext } from "../request-context";
import { lockProductionSetup } from "./setup-lock";
import { PRODUCTION_READ_ROLES } from "./values";

export type Shift = {
  id: string;
  name: string;
  active: boolean;
  /** When the Shift starts (HH:MM), in the Organization's timezone, on the date it belongs to. */
  startTime: string;
  /** When it ends (HH:MM); earlier than the start when it crosses midnight. */
  endTime: string;
};

const columns = {
  id: shift.id,
  name: shift.name,
  active: shift.active,
  startTime: shift.startTime,
  endTime: shift.endTime,
};

type Row = { [K in keyof typeof columns]: (typeof columns)[K]["_"]["data"] };

/** The Organization's Shifts, active and inactive, in Shift order. */
export async function listShifts(ctx: RequestContext): Promise<Shift[]> {
  requireRole(ctx, ...PRODUCTION_READ_ROLES);
  const rows = await getDb()
    .select(columns)
    .from(shift)
    .where(eq(shift.organizationId, ctx.organizationId))
    .orderBy(asc(shift.sortOrder), asc(shift.nameKey));
  return rows.map(toShift);
}

export async function getShift(ctx: RequestContext, id: string): Promise<Shift> {
  requireRole(ctx, ...PRODUCTION_READ_ROLES);
  const [row] = await getDb().select(columns).from(shift).where(own(ctx, id));
  if (!row) throw new NotFoundError("Shift");
  return toShift(row);
}

/** A new active Shift, last in Shift order. */
export async function createShift(
  ctx: RequestContext,
  input: { name: string; startTime: string; endTime: string },
): Promise<Shift> {
  requireRole(ctx, "org_admin");
  const name = validName(input.name);
  const times = validTimes(input);
  await assertNameFree(ctx, name);
  try {
    const [row] = await getDb()
      .insert(shift)
      .values({
        id: randomUUID(),
        organizationId: ctx.organizationId,
        name,
        nameKey: nameKey(name),
        ...times,
        sortOrder: sql`(select coalesce(max(${shift.sortOrder}), 0) + 1 from ${shift} where ${shift.organizationId} = ${ctx.organizationId})`,
      })
      .returning(columns);
    return toShift(row);
  } catch (error) {
    if (isUniqueViolation(error)) throw nameTaken(name);
    throw error;
  }
}

export async function renameShift(ctx: RequestContext, id: string, newName: string): Promise<Shift> {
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

/** Replaces the Shift's start and end time. */
export async function setShiftTimes(
  ctx: RequestContext,
  id: string,
  times: { startTime: string; endTime: string },
): Promise<Shift> {
  requireRole(ctx, "org_admin");
  return update(ctx, id, validTimes(times));
}

/**
 * Puts the Organization's Shifts in this order, the Shift order the plan and the sheets follow.
 * `ids` lists every one of its Shifts, active and inactive, exactly once; an id that isn't one of
 * them reads as not found.
 */
export async function reorderShifts(ctx: RequestContext, ids: string[]): Promise<Shift[]> {
  requireRole(ctx, "org_admin");
  await getDb().transaction(async (tx) => {
    const existing = await tx
      .select({ id: shift.id })
      .from(shift)
      .where(eq(shift.organizationId, ctx.organizationId))
      .for("update");
    const known = new Set(existing.map((s) => s.id));
    // Another Organization's id, like an id that matches nothing, reads as not found.
    if (!ids.every((id) => known.has(id))) throw new NotFoundError("Shift");
    if (ids.length !== known.size || new Set(ids).size !== ids.length) {
      throw new ValidationError("The new order must list each of the Organization's Shifts once.");
    }
    for (const [index, id] of ids.entries()) {
      await tx.update(shift).set({ sortOrder: index + 1, updatedAt: new Date() }).where(own(ctx, id));
    }
  });
  return listShifts(ctx);
}

/**
 * An inactive Shift keeps its name, times and place in Shift order. Refused while the stages of
 * active Products or Preps use it, naming them.
 */
export async function deactivateShift(ctx: RequestContext, id: string): Promise<Shift> {
  requireRole(ctx, "org_admin");
  return getDb().transaction(async (tx) => {
    const [target] = await tx.select({ id: shift.id, name: shift.name }).from(shift).where(own(ctx, id));
    if (!target) throw new NotFoundError("Shift");
    await assertShiftUnused(tx, ctx, target);
    return update(ctx, id, { active: false }, tx);
  });
}

export async function reactivateShift(ctx: RequestContext, id: string): Promise<Shift> {
  requireRole(ctx, "org_admin");
  return update(ctx, id, { active: true });
}

/**
 * The Shift deactivation guard: takes the production-setup lock, then refuses while any active
 * Product's or Prep's stages use the Shift, naming them by name. Call it in the same transaction
 * as the change, so no stage save can put a stage on the Shift in between.
 */
async function assertShiftUnused(tx: Tx, ctx: RequestContext, target: { id: string; name: string }) {
  await lockProductionSetup(tx, ctx);
  const onShift = and(eq(stage.organizationId, ctx.organizationId), eq(stage.shiftId, target.id));
  const [products, preps] = await Promise.all([
    tx
      .selectDistinct({ name: product.name, nameKey: product.nameKey })
      .from(stage)
      .innerJoin(product, eq(product.id, stage.productId))
      .where(and(onShift, eq(product.active, true))),
    tx
      .selectDistinct({ name: prep.name, nameKey: prep.nameKey })
      .from(stage)
      .innerJoin(prep, eq(prep.id, stage.prepId))
      .where(and(onShift, eq(prep.active, true))),
  ]);
  const users = [...products, ...preps].sort(nameOrder);
  if (users.length > 0) {
    throw new ValidationError(
      `${target.name} is used by the stages of ${listNames(users.map((u) => u.name))}. Move those stages to another Shift first.`,
    );
  }
}

/** The Shift with this id in the caller's Organization; another Organization's id matches nothing. */
function own(ctx: RequestContext, id: string) {
  return and(eq(shift.id, id), eq(shift.organizationId, ctx.organizationId));
}

async function update(ctx: RequestContext, id: string, values: Partial<typeof shift.$inferInsert>, db: Queryable = getDb()) {
  const [row] = await db
    .update(shift)
    .set({ ...values, updatedAt: new Date() })
    .where(own(ctx, id))
    .returning(columns);
  if (!row) throw new NotFoundError("Shift");
  return toShift(row);
}

/** Throws if another Shift in the Organization already has this name (ignoring case and spaces). */
async function assertNameFree(ctx: RequestContext, name: string, exceptId?: string) {
  const [clash] = await getDb()
    .select({ id: shift.id, name: shift.name })
    .from(shift)
    .where(and(eq(shift.organizationId, ctx.organizationId), eq(shift.nameKey, nameKey(name))));
  if (clash && clash.id !== exceptId) throw nameTaken(clash.name);
}

function nameTaken(existingName: string): ValidationError {
  return new ValidationError(`A Shift named "${existingName}" already exists.`);
}

function validName(raw: string): string {
  const name = cleanName(raw);
  if (!name) throw new ValidationError("Shift name can't be empty.");
  return name;
}

/** A Shift as read: Postgres gives its times as HH:MM:SS, shown as HH:MM. */
function toShift(row: Row): Shift {
  return { ...row, startTime: row.startTime.slice(0, 5), endTime: row.endTime.slice(0, 5) };
}

function validTimes(input: { startTime: string; endTime: string }): { startTime: string; endTime: string } {
  if (!isTimeOfDay(input.startTime) || !isTimeOfDay(input.endTime)) {
    throw new ValidationError("A Shift's start and end are times of day, HH:MM.");
  }
  if (input.startTime === input.endTime) throw new ValidationError("A Shift can't start and end at the same time.");
  return { startTime: input.startTime, endTime: input.endTime };
}
