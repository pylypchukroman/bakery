import { and, asc, eq } from "drizzle-orm";
import { getAuth } from "../auth";
import { isTimeOfDay, type DaysBeforeAt } from "../dates";
import { getDb } from "../db/client";
import { member, organization, organizationSettings, user } from "../db/schema";
import { NotFoundError, ValidationError } from "../errors";
import { requireRole, type RequestContext } from "../request-context";
import { ROLES } from "./roles";
import { createUserWithPassword } from "./users";

export { ROLES, type Role } from "./roles";
export { createUserWithPassword, signInMember, signInToOrganization } from "./users";
export * from "./staff";

export type Organization = { id: string; name: string; timezone: string };

/** The caller's own Organization. */
export async function getOrganization(ctx: RequestContext): Promise<Organization> {
  const [row] = await getDb()
    .select({ id: organization.id, name: organization.name, timezone: organizationSettings.timezone })
    .from(organization)
    .innerJoin(organizationSettings, eq(organizationSettings.organizationId, organization.id))
    .where(eq(organization.id, ctx.organizationId));
  if (!row) throw new NotFoundError("Organization");
  return row;
}

/** Sets the timezone in which the Organization's Delivery Dates and "today" are read. */
export async function updateTimezone(ctx: RequestContext, timezone: string): Promise<void> {
  requireRole(ctx, "org_admin");
  if (!Intl.supportedValuesOf("timeZone").includes(timezone)) {
    throw new ValidationError(`Unknown timezone: ${timezone}`);
  }
  await getDb()
    .update(organizationSettings)
    .set({ timezone, updatedAt: new Date() })
    .where(eq(organizationSettings.organizationId, ctx.organizationId));
}

/** When the Orders for a Delivery Date become final: `daysBefore` it at `time` (HH:MM), in the Organization's timezone. */
export type OrderCutoff = DaysBeforeAt;

/** The Organization's Order Cutoff. Every role may read it. */
export async function getOrderCutoff(ctx: RequestContext): Promise<OrderCutoff> {
  requireRole(ctx, ...ROLES);
  const [row] = await getDb()
    .select({ daysBefore: organizationSettings.orderCutoffDaysBefore, time: organizationSettings.orderCutoffTime })
    .from(organizationSettings)
    .where(eq(organizationSettings.organizationId, ctx.organizationId));
  if (!row) throw new NotFoundError("Organization");
  return { daysBefore: row.daysBefore, time: row.time.slice(0, 5) };
}

/** Most days before a Delivery Date an Order Cutoff may be (the database checks it too). */
export const MAX_CUTOFF_DAYS = 30;

/** Sets the Organization's Order Cutoff. */
export async function updateOrderCutoff(ctx: RequestContext, cutoff: OrderCutoff): Promise<void> {
  requireRole(ctx, "org_admin");
  if (!Number.isInteger(cutoff.daysBefore) || cutoff.daysBefore < 0 || cutoff.daysBefore > MAX_CUTOFF_DAYS) {
    throw new ValidationError(`Order Cutoff days before must be a whole number from 0 to ${MAX_CUTOFF_DAYS}.`);
  }
  if (!isTimeOfDay(cutoff.time)) {
    throw new ValidationError("Order Cutoff time must be a time of day, HH:MM.");
  }
  await getDb()
    .update(organizationSettings)
    .set({ orderCutoffDaysBefore: cutoff.daysBefore, orderCutoffTime: cutoff.time, updatedAt: new Date() })
    .where(eq(organizationSettings.organizationId, ctx.organizationId));
}

export type Member = { id: string; userId: string; name: string; email: string; role: string };

const memberColumns = {
  id: member.id,
  userId: member.userId,
  name: user.name,
  email: user.email,
  role: member.role,
};

/** Staff of the caller's Organization, oldest first. */
export async function listMembers(ctx: RequestContext): Promise<Member[]> {
  requireRole(ctx, "org_admin");
  return getDb()
    .select(memberColumns)
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(eq(member.organizationId, ctx.organizationId))
    .orderBy(asc(member.createdAt));
}

export async function getMember(ctx: RequestContext, memberId: string): Promise<Member> {
  requireRole(ctx, "org_admin");
  const [row] = await getDb()
    .select(memberColumns)
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(and(eq(member.id, memberId), eq(member.organizationId, ctx.organizationId)));
  if (!row) throw new NotFoundError("Member");
  return row;
}

export type NewOrganization = {
  name: string;
  slug: string;
  timezone: string;
  admin: { name: string; email: string; password: string };
};

/**
 * Creates an Organization, its settings and its first org_admin user.
 * For the seed and operator scripts only: there is no public sign-up.
 */
export async function createOrganizationWithAdmin(input: NewOrganization) {
  const auth = getAuth();
  const user = await createUserWithPassword(input.admin);
  const org = await auth.api.createOrganization({
    body: { name: input.name, slug: input.slug, userId: user.id },
  });
  if (!org) throw new Error(`Could not create Organization ${input.name}`);
  await getDb().insert(organizationSettings).values({ organizationId: org.id, timezone: input.timezone });
  return { organizationId: org.id, userId: user.id };
}
