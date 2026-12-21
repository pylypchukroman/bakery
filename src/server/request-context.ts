import { asc, desc, eq } from "drizzle-orm";
import { getAuth } from "./auth";
import { getDb } from "./db/client";
import { member } from "./db/schema";
import { ForbiddenError } from "./errors";
import { isRole, type Role } from "./organizations/roles";

/**
 * Who is calling, and in which Organization. Built on the server from the
 * session cookie and the user's Membership, never from request input. Every
 * domain-module function takes one.
 */
export type RequestContext = {
  readonly organizationId: string;
  readonly userId: string;
  readonly role: Role;
};

/** Returns null when there is no valid session or the user has no Membership. */
export async function resolveRequestContext(headers: Headers): Promise<RequestContext | null> {
  const session = await getAuth().api.getSession({ headers });
  if (!session) return null;

  const userId = session.user.id;
  const memberships = await membershipsNewestFirst(userId);

  // The session's active Organization if the user still belongs to it,
  // otherwise their newest Membership (as at sign-in).
  const active = session.session.activeOrganizationId;
  const found = memberships.find((m) => m.organizationId === active) ?? memberships[0];

  if (!found || !isRole(found.role)) return null;
  return { organizationId: found.organizationId, userId, role: found.role };
}

/**
 * The Organization a user works in when nothing else says which: the one they
 * joined most recently, so someone who just accepted an invitation lands in the
 * Organization that invited them. Null without any Membership.
 */
export async function defaultOrganizationId(userId: string): Promise<string | null> {
  const [newest] = await membershipsNewestFirst(userId);
  return newest?.organizationId ?? null;
}

function membershipsNewestFirst(userId: string) {
  return getDb()
    .select({ organizationId: member.organizationId, role: member.role })
    .from(member)
    .where(eq(member.userId, userId))
    .orderBy(desc(member.createdAt), asc(member.organizationId));
}

/** Throws ForbiddenError unless the caller has one of the roles. Call at the top of every domain operation that needs a role. */
export function requireRole(ctx: RequestContext, ...allowed: Role[]): void {
  if (!allowed.includes(ctx.role)) throw new ForbiddenError();
}
