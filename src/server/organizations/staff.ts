import { randomBytes } from "node:crypto";
import { and, asc, eq, gt } from "drizzle-orm";
import { getAuth } from "../auth";
import { getDb } from "../db/client";
import { invitation, member, organization, user } from "../db/schema";
import { NotFoundError, ValidationError } from "../errors";
import { requireRole, type RequestContext } from "../request-context";
import { createUserWithPassword } from "./users";
import { isRole, type Role } from "./roles";

const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type Invitation = { id: string; token: string; email: string; role: Role; expiresAt: Date };

function normaliseEmail(email: string): string {
  const trimmed = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) throw new ValidationError(`Not an email address: ${email}`);
  return trimmed;
}

function checkRole(role: string): Role {
  if (!isRole(role)) throw new ValidationError(`Unknown role: ${role}`);
  return role;
}

/**
 * Invites someone by email with a role. There is no email service: the returned
 * token is shown to the admin, who passes on the link `/invite/<token>`.
 * The token is the invitation id in Better Auth's invitation table.
 */
export async function inviteMember(ctx: RequestContext, input: { email: string; role: string }): Promise<Invitation> {
  requireRole(ctx, "org_admin");
  const email = normaliseEmail(input.email);
  const role = checkRole(input.role);
  const db = getDb();

  const [existing] = await db
    .select({ id: member.id })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(and(eq(member.organizationId, ctx.organizationId), eq(user.email, email)));
  if (existing) throw new ValidationError(`${email} is already a member`);

  const token = randomBytes(24).toString("base64url");
  const expiresAt = new Date(Date.now() + INVITATION_TTL_MS);
  await db.transaction(async (tx) => {
    // A new invitation replaces any pending one for the same email.
    await tx
      .update(invitation)
      .set({ status: "canceled" })
      .where(
        and(
          eq(invitation.organizationId, ctx.organizationId),
          eq(invitation.email, email),
          eq(invitation.status, "pending"),
        ),
      );
    await tx.insert(invitation).values({
      id: token,
      organizationId: ctx.organizationId,
      email,
      role,
      status: "pending",
      expiresAt,
      inviterId: ctx.userId,
    });
  });
  return { id: token, token, email, role, expiresAt };
}

/** Pending, unexpired invitations of the caller's Organization, oldest first. Tokens are included so the admin can copy a link again. */
export async function listInvitations(ctx: RequestContext): Promise<Invitation[]> {
  requireRole(ctx, "org_admin");
  const rows = await getDb()
    .select({ id: invitation.id, email: invitation.email, role: invitation.role, expiresAt: invitation.expiresAt })
    .from(invitation)
    .where(
      and(
        eq(invitation.organizationId, ctx.organizationId),
        eq(invitation.status, "pending"),
        gt(invitation.expiresAt, new Date()),
      ),
    )
    .orderBy(asc(invitation.createdAt));
  return rows.map((r) => ({ ...r, token: r.id, role: checkRole(r.role ?? "") }));
}

export async function cancelInvitation(ctx: RequestContext, invitationId: string): Promise<void> {
  requireRole(ctx, "org_admin");
  const canceled = await getDb()
    .update(invitation)
    .set({ status: "canceled" })
    .where(
      and(
        eq(invitation.id, invitationId),
        eq(invitation.organizationId, ctx.organizationId),
        eq(invitation.status, "pending"),
      ),
    )
    .returning({ id: invitation.id });
  if (canceled.length === 0) throw new NotFoundError("Invitation");
}

export type InvitationDetails = { email: string; role: Role; organizationName: string; userExists: boolean };

async function findPendingInvitation(token: string) {
  const [row] = await getDb()
    .select({
      organizationId: invitation.organizationId,
      organizationName: organization.name,
      email: invitation.email,
      role: invitation.role,
    })
    .from(invitation)
    .innerJoin(organization, eq(organization.id, invitation.organizationId))
    .where(and(eq(invitation.id, token), eq(invitation.status, "pending"), gt(invitation.expiresAt, new Date())));
  if (!row || !row.role || !isRole(row.role)) throw new NotFoundError("Invitation");
  return { ...row, role: row.role };
}

/**
 * What an invitation link offers, for the public accept page. Unknown, used,
 * canceled and expired tokens are all "not found".
 */
export async function getInvitation(token: string): Promise<InvitationDetails> {
  const found = await findPendingInvitation(token);
  const [existing] = await getDb().select({ id: user.id }).from(user).where(eq(user.email, found.email));
  return { email: found.email, role: found.role, organizationName: found.organizationName, userExists: !!existing };
}

/**
 * Accepts an invitation. Called without a request context: the token is the
 * credential. A new user chooses a name and password; an existing user (a
 * member of another Organization) confirms with their password.
 * Afterwards the user signs in with the invitation's email and that password.
 */
export async function acceptInvitation(
  token: string,
  credentials: { name?: string; password: string },
): Promise<{ organizationId: string; userId: string; email: string }> {
  const found = await findPendingInvitation(token);
  const authCtx = await getAuth().$context;
  const db = getDb();

  let userId: string;
  const [existing] = await db.select({ id: user.id }).from(user).where(eq(user.email, found.email));
  if (existing) {
    const account = (await authCtx.internalAdapter.findAccounts(existing.id)).find((a) => a.providerId === "credential");
    const ok = !!account?.password && (await authCtx.password.verify({ hash: account.password, password: credentials.password }));
    if (!ok) throw new ValidationError("Wrong password");
    userId = existing.id;
  } else {
    const name = credentials.name?.trim();
    if (!name) throw new ValidationError("Name is required");
    if (credentials.password.length < authCtx.password.config.minPasswordLength) {
      throw new ValidationError(`Password must be at least ${authCtx.password.config.minPasswordLength} characters`);
    }
    userId = (await createUserWithPassword({ name, email: found.email, password: credentials.password })).id;
  }

  await db.transaction(async (tx) => {
    // Claim the invitation first, so two concurrent accepts can't both succeed.
    const claimed = await tx
      .update(invitation)
      .set({ status: "accepted" })
      .where(and(eq(invitation.id, token), eq(invitation.status, "pending")))
      .returning({ id: invitation.id });
    if (claimed.length === 0) throw new NotFoundError("Invitation");
    await tx
      .insert(member)
      .values({ id: randomBytes(16).toString("hex"), organizationId: found.organizationId, userId, role: found.role })
      .onConflictDoNothing();
  });
  return { organizationId: found.organizationId, userId, email: found.email };
}

type Tx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

/**
 * Locks the Organization's Memberships for the rest of the transaction and
 * returns the target, so concurrent changes can't remove every org_admin.
 */
async function lockMembers(tx: Tx, ctx: RequestContext, memberId: string) {
  const rows = await tx
    .select({ id: member.id, role: member.role })
    .from(member)
    .where(eq(member.organizationId, ctx.organizationId))
    .for("update");
  const target = rows.find((r) => r.id === memberId);
  if (!target) throw new NotFoundError("Member");
  const admins = rows.filter((r) => r.role === "org_admin").length;
  return { target, isLastAdmin: target.role === "org_admin" && admins <= 1 };
}

/** Changes a member's role. The Organization's last org_admin can't be demoted. */
export async function changeMemberRole(ctx: RequestContext, memberId: string, role: string): Promise<void> {
  requireRole(ctx, "org_admin");
  const newRole = checkRole(role);
  await getDb().transaction(async (tx) => {
    const { isLastAdmin } = await lockMembers(tx, ctx, memberId);
    if (isLastAdmin && newRole !== "org_admin") throw new ValidationError("The last org_admin can't be demoted");
    await tx
      .update(member)
      .set({ role: newRole })
      .where(and(eq(member.id, memberId), eq(member.organizationId, ctx.organizationId)));
  });
}

/**
 * Removes a member from the Organization. Their access ends on their next
 * request, because the request context is resolved from the Membership each time.
 * The Organization's last org_admin can't be removed.
 */
export async function removeMember(ctx: RequestContext, memberId: string): Promise<void> {
  requireRole(ctx, "org_admin");
  await getDb().transaction(async (tx) => {
    const { isLastAdmin } = await lockMembers(tx, ctx, memberId);
    if (isLastAdmin) throw new ValidationError("The last org_admin can't be removed");
    await tx.delete(member).where(and(eq(member.id, memberId), eq(member.organizationId, ctx.organizationId)));
  });
}
