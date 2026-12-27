import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { cleanName, isUniqueViolation, nameKey } from "../catalog/names";
import { getDb } from "../db/client";
import { supplier } from "../db/schema";
import { NotFoundError, ValidationError } from "../errors";
import { requireRole, type RequestContext } from "../request-context";
import { isTimeOfDay, type DaysBeforeAt } from "../dates";
import { isWeekday, PURCHASING_ROLES, type Weekday } from "./values";

export type Supplier = {
  id: string;
  name: string;
  active: boolean;
  /** ISO weekdays the Supplier delivers on, ascending. */
  deliveryWeekdays: Weekday[];
  /** The Order Deadline for a delivery: this many days before it… */
  deadlineDaysBefore: number;
  /** …at this time of day (HH:MM), in the Organization's timezone. */
  deadlineTime: string;
};

export type SupplierSchedule = Pick<Supplier, "deliveryWeekdays" | "deadlineDaysBefore" | "deadlineTime">;

/** A Supplier's Order Deadline as the rule it is: days before a delivery, at a time of day. */
export function orderDeadline(schedule: SupplierSchedule): DaysBeforeAt {
  return { daysBefore: schedule.deadlineDaysBefore, time: schedule.deadlineTime };
}

const columns = {
  id: supplier.id,
  name: supplier.name,
  active: supplier.active,
  deliveryWeekdays: supplier.deliveryWeekdays,
  deadlineDaysBefore: supplier.deadlineDaysBefore,
  deadlineTime: supplier.deadlineTime,
};

type Row = { [K in keyof typeof columns]: (typeof columns)[K]["_"]["data"] };

/** The Organization's Suppliers, active and inactive, by name. */
export async function listSuppliers(ctx: RequestContext): Promise<Supplier[]> {
  requireRole(ctx, ...PURCHASING_ROLES);
  const rows = await getDb()
    .select(columns)
    .from(supplier)
    .where(eq(supplier.organizationId, ctx.organizationId))
    .orderBy(asc(supplier.nameKey));
  return rows.map(toSupplier);
}

export async function getSupplier(ctx: RequestContext, id: string): Promise<Supplier> {
  requireRole(ctx, ...PURCHASING_ROLES);
  const [row] = await getDb().select(columns).from(supplier).where(own(ctx, id));
  if (!row) throw new NotFoundError("Supplier");
  return toSupplier(row);
}

/**
 * The caller's Supplier, refused when inactive: an inactive Supplier can't be ordered from or
 * newly chosen. `refused` ends the message, as in "Mill Co is inactive and can't be ordered from."
 */
export async function getActiveSupplier(ctx: RequestContext, id: string, refused: string): Promise<Supplier> {
  requireRole(ctx, ...PURCHASING_ROLES);
  const found = await getSupplier(ctx, id);
  if (!found.active) throw new ValidationError(`${found.name} is inactive and can't be ${refused}.`);
  return found;
}

/** A new active Supplier. With no schedule given it has no delivery days and a deadline of 1 day before, 14:00. */
export async function createSupplier(
  ctx: RequestContext,
  input: { name: string; deliveryWeekdays?: number[]; deadlineDaysBefore?: number; deadlineTime?: string },
): Promise<Supplier> {
  requireRole(ctx, "org_admin");
  const name = validName(input.name);
  const schedule = validSchedule({
    deliveryWeekdays: input.deliveryWeekdays ?? [],
    deadlineDaysBefore: input.deadlineDaysBefore ?? 1,
    deadlineTime: input.deadlineTime ?? "14:00",
  });
  await assertNameFree(ctx, name);
  try {
    const [row] = await getDb()
      .insert(supplier)
      .values({ id: randomUUID(), organizationId: ctx.organizationId, name, nameKey: nameKey(name), ...schedule })
      .returning(columns);
    return toSupplier(row);
  } catch (error) {
    if (isUniqueViolation(error)) throw nameTaken(name);
    throw error;
  }
}

export async function renameSupplier(ctx: RequestContext, id: string, newName: string): Promise<Supplier> {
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

/** Replaces the Supplier's delivery days and Order Deadline. */
export async function setSupplierSchedule(
  ctx: RequestContext,
  id: string,
  schedule: { deliveryWeekdays: number[]; deadlineDaysBefore: number; deadlineTime: string },
): Promise<Supplier> {
  requireRole(ctx, "org_admin");
  return update(ctx, id, validSchedule(schedule));
}

/** An inactive Supplier keeps its name and schedule, so old Purchase Orders keep their Supplier. */
export async function deactivateSupplier(ctx: RequestContext, id: string): Promise<Supplier> {
  requireRole(ctx, "org_admin");
  return update(ctx, id, { active: false });
}

export async function reactivateSupplier(ctx: RequestContext, id: string): Promise<Supplier> {
  requireRole(ctx, "org_admin");
  return update(ctx, id, { active: true });
}

/** The Supplier with this id in the caller's Organization; another Organization's id matches nothing. */
function own(ctx: RequestContext, id: string) {
  return and(eq(supplier.id, id), eq(supplier.organizationId, ctx.organizationId));
}

async function update(ctx: RequestContext, id: string, values: Partial<typeof supplier.$inferInsert>) {
  const [row] = await getDb()
    .update(supplier)
    .set({ ...values, updatedAt: new Date() })
    .where(own(ctx, id))
    .returning(columns);
  if (!row) throw new NotFoundError("Supplier");
  return toSupplier(row);
}

/** Throws if another Supplier in the Organization already has this name (ignoring case and spaces). */
async function assertNameFree(ctx: RequestContext, name: string, exceptId?: string) {
  const [clash] = await getDb()
    .select({ id: supplier.id, name: supplier.name })
    .from(supplier)
    .where(and(eq(supplier.organizationId, ctx.organizationId), eq(supplier.nameKey, nameKey(name))));
  if (clash && clash.id !== exceptId) throw nameTaken(clash.name);
}

function nameTaken(existingName: string): ValidationError {
  return new ValidationError(`A Supplier named "${existingName}" already exists.`);
}

function toSupplier(row: Row): Supplier {
  return {
    ...row,
    deliveryWeekdays: row.deliveryWeekdays as Weekday[],
    deadlineTime: row.deadlineTime.slice(0, 5),
  };
}

function validName(raw: string): string {
  const name = cleanName(raw);
  if (!name) throw new ValidationError("Supplier name can't be empty.");
  return name;
}

function validSchedule(input: { deliveryWeekdays: number[]; deadlineDaysBefore: number; deadlineTime: string }): SupplierSchedule {
  const days = input.deliveryWeekdays;
  if (!days.every(isWeekday)) throw new ValidationError("Delivery days are weekdays, Monday to Sunday.");
  if (!Number.isInteger(input.deadlineDaysBefore) || input.deadlineDaysBefore < 0) {
    throw new ValidationError("The order deadline is a whole number of days before delivery, 0 or more.");
  }
  if (!isTimeOfDay(input.deadlineTime)) throw new ValidationError("The order deadline time is a time of day, HH:MM.");
  return {
    deliveryWeekdays: [...new Set(days)].sort((a, b) => a - b),
    deadlineDaysBefore: input.deadlineDaysBefore,
    deadlineTime: input.deadlineTime,
  };
}
