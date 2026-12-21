import { and, asc, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { getDb } from "../db/client";
import { customer } from "../db/schema";
import { NotFoundError, ValidationError } from "../errors";
import { requireRole, type RequestContext } from "../request-context";
import { cleanName, nameKey } from "./names";

export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export type Customer = {
  id: string;
  name: string;
  /** Usual delivery weekdays, in week order (Monday first). */
  deliveryWeekdays: Weekday[];
  active: boolean;
};

const columns = {
  id: customer.id,
  name: customer.name,
  deliveryWeekdays: customer.deliveryWeekdays,
  active: customer.active,
};

type Row = { id: string; name: string; deliveryWeekdays: string[]; active: boolean };
const toCustomer = (row: Row): Customer => ({ ...row, deliveryWeekdays: row.deliveryWeekdays as Weekday[] });

/** All Customers of the caller's Organization, active and inactive, by name. */
export async function listCustomers(ctx: RequestContext): Promise<Customer[]> {
  requireRole(ctx, "org_admin", "production");
  const rows = await getDb()
    .select(columns)
    .from(customer)
    .where(eq(customer.organizationId, ctx.organizationId))
    .orderBy(asc(customer.nameKey));
  return rows.map(toCustomer);
}

/** One Customer of the caller's Organization; another Organization's Customer is not found. */
export async function getCustomer(ctx: RequestContext, customerId: string): Promise<Customer> {
  requireRole(ctx, "org_admin", "production");
  const [row] = await getDb()
    .select(columns)
    .from(customer)
    .where(and(eq(customer.id, customerId), eq(customer.organizationId, ctx.organizationId)));
  if (!row) throw new NotFoundError("Customer");
  return toCustomer(row);
}

export async function createCustomer(
  ctx: RequestContext,
  input: { name: string; deliveryWeekdays?: readonly string[] },
): Promise<Customer> {
  requireRole(ctx, "org_admin");
  const name = validName(input.name);
  const deliveryWeekdays = validWeekdays(input.deliveryWeekdays ?? []);
  const [row] = await refuseNameClash(name, () =>
    getDb()
      .insert(customer)
      .values({ id: randomUUID(), organizationId: ctx.organizationId, name, nameKey: nameKey(name), deliveryWeekdays })
      .returning(columns),
  );
  return toCustomer(row);
}

export async function renameCustomer(ctx: RequestContext, customerId: string, newName: string): Promise<Customer> {
  requireRole(ctx, "org_admin");
  const name = validName(newName);
  return refuseNameClash(name, () => update(ctx, customerId, { name, nameKey: nameKey(name) }));
}

/** Records the weekdays a Customer usually takes deliveries on. Order and repeats don't matter. */
export async function setCustomerDeliveryWeekdays(
  ctx: RequestContext,
  customerId: string,
  deliveryWeekdays: readonly string[],
): Promise<Customer> {
  requireRole(ctx, "org_admin");
  return update(ctx, customerId, { deliveryWeekdays: validWeekdays(deliveryWeekdays) });
}

/** An inactive Customer stays listed and keeps its past Orders. */
export async function deactivateCustomer(ctx: RequestContext, customerId: string): Promise<Customer> {
  requireRole(ctx, "org_admin");
  return update(ctx, customerId, { active: false });
}

export async function reactivateCustomer(ctx: RequestContext, customerId: string): Promise<Customer> {
  requireRole(ctx, "org_admin");
  return update(ctx, customerId, { active: true });
}

async function update(
  ctx: RequestContext,
  customerId: string,
  changes: Partial<Pick<typeof customer.$inferInsert, "name" | "nameKey" | "deliveryWeekdays" | "active">>,
): Promise<Customer> {
  const [row] = await getDb()
    .update(customer)
    .set({ ...changes, updatedAt: new Date() })
    .where(and(eq(customer.id, customerId), eq(customer.organizationId, ctx.organizationId)))
    .returning(columns);
  if (!row) throw new NotFoundError("Customer");
  return toCustomer(row);
}

function validName(raw: string): string {
  const name = cleanName(raw);
  if (!name) throw new ValidationError("A Customer needs a name.");
  return name;
}

function validWeekdays(days: readonly string[]): Weekday[] {
  for (const day of days) {
    if (!(WEEKDAYS as readonly string[]).includes(day)) throw new ValidationError(`Not a weekday: ${day}`);
  }
  return WEEKDAYS.filter((d) => days.includes(d));
}

/** Turns the database's unique-name violation into a message the admin can act on. */
async function refuseNameClash<T>(name: string, write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (isUniqueViolation(error)) throw new ValidationError(`There is already a Customer called "${name}".`);
    throw error;
  }
}

function isUniqueViolation(error: unknown): boolean {
  for (let e: unknown = error; e instanceof Error; e = e.cause) {
    if ((e as { code?: unknown }).code === "23505") return true;
  }
  return false;
}
