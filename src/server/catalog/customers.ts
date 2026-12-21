import { and, asc, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { getDb } from "../db/client";
import { customer } from "../db/schema";
import { NotFoundError, ValidationError } from "../errors";
import { requireRole, type RequestContext } from "../request-context";
import { claimNameFromAliases, type Queryable } from "./aliases";
import { cleanName, isUniqueViolation, nameKey } from "./names";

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
  return insertCustomer(ctx, validName(input.name), validWeekdays(input.deliveryWeekdays ?? []));
}

/**
 * Confirms a name from an Order Sheet as a new Customer, named as in the sheet.
 * Part of matching names during an import, so production may do it too.
 */
export async function confirmNewCustomer(ctx: RequestContext, input: { name: string }): Promise<Customer> {
  requireRole(ctx, "org_admin", "production");
  return insertCustomer(ctx, validName(input.name), []);
}

async function insertCustomer(ctx: RequestContext, name: string, deliveryWeekdays: Weekday[]): Promise<Customer> {
  const [row] = await refuseNameClash(name, () =>
    getDb().transaction(async (tx) => {
      await claimNameFromAliases(tx, ctx, "Customer", name);
      return tx
        .insert(customer)
        .values({ id: randomUUID(), organizationId: ctx.organizationId, name, nameKey: nameKey(name), deliveryWeekdays })
        .returning(columns);
    }),
  );
  return toCustomer(row);
}

export async function renameCustomer(ctx: RequestContext, customerId: string, newName: string): Promise<Customer> {
  requireRole(ctx, "org_admin");
  const name = validName(newName);
  return refuseNameClash(name, () =>
    getDb().transaction(async (tx) => {
      await claimNameFromAliases(tx, ctx, "Customer", name, customerId);
      return update(ctx, customerId, { name, nameKey: nameKey(name) }, tx);
    }),
  );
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
  db: Queryable = getDb(),
): Promise<Customer> {
  const [row] = await db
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
