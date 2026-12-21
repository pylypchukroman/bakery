import { describe, expect, it } from "vitest";
import { signIn } from "../../../tests/support/sign-in";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { resolveRequestContext, type RequestContext } from "../request-context";
import {
  acceptInvitation,
  cancelInvitation,
  createOrganizationWithAdmin,
  getInvitation,
  inviteMember,
  listInvitations,
  listMembers,
  removeMember,
  changeMemberRole,
  signInToOrganization,
} from ".";

async function bakery(slug = "bakery-a", email = "alice@a.test") {
  const created = await createOrganizationWithAdmin({
    name: `Bakery ${slug}`,
    slug,
    timezone: "Australia/Sydney",
    admin: { name: "Admin", email, password: "password-admin-1" },
  });
  const ctx: RequestContext = { ...created, role: "org_admin" };
  return ctx;
}

describe("staff: invitations", () => {
  it("an invited new user sets a password, signs in and lands in the Organization with the invited role", async () => {
    const admin = await bakery();

    const invite = await inviteMember(admin, { email: "Pat@Example.test", role: "production" });
    await acceptInvitation(invite.token, { name: "Pat", password: "password-pat-1" });

    const ctx = await resolveRequestContext(await signIn("pat@example.test", "password-pat-1"));
    expect(ctx).toMatchObject({ organizationId: admin.organizationId, role: "production" });
    expect((await listMembers(admin)).map((m) => [m.email, m.role])).toContainEqual([
      "pat@example.test",
      "production",
    ]);
  });

  it("an invitation can be used only once", async () => {
    const admin = await bakery();
    const invite = await inviteMember(admin, { email: "pat@example.test", role: "baker" });
    await acceptInvitation(invite.token, { name: "Pat", password: "password-pat-1" });

    await expect(acceptInvitation(invite.token, { name: "Pat", password: "password-pat-1" })).rejects.toThrow(
      NotFoundError,
    );
  });

  it("a user who already belongs to another Organization accepts with their own password", async () => {
    const a = await bakery("bakery-a", "alice@a.test");
    const b = await bakery("bakery-b", "bob@b.test");
    const invite = await inviteMember(a, { email: "bob@b.test", role: "baker" });

    await expect(acceptInvitation(invite.token, { password: "not-bobs-password" })).rejects.toThrow(/password/i);
    await acceptInvitation(invite.token, { password: "password-admin-1" });

    expect((await listMembers(a)).map((m) => [m.email, m.role])).toContainEqual(["bob@b.test", "baker"]);
    expect((await listMembers(b)).map((m) => m.email)).toEqual(["bob@b.test"]);
  });

  it("after accepting, a user who belongs to two Organizations signs in to the one that invited them", async () => {
    const b = await bakery("bakery-b", "bob@b.test");
    const a = await bakery("bakery-a", "alice@a.test");
    const invite = await inviteMember(a, { email: "bob@b.test", role: "production" });
    const accepted = await acceptInvitation(invite.token, { password: "password-admin-1" });

    const headers = await signInToOrganization(accepted.email, "password-admin-1", accepted.organizationId);

    expect(await resolveRequestContext(headers)).toMatchObject({ organizationId: a.organizationId, role: "production" });
    // A later session with no active Organization also lands in the newest Membership's.
    expect(await resolveRequestContext(await signIn("bob@b.test", "password-admin-1"))).toMatchObject({
      organizationId: a.organizationId,
    });
    expect(b.organizationId).not.toBe(a.organizationId);
  });

  it("describes a pending invitation for the accept page, and hides canceled ones", async () => {
    const admin = await bakery();
    const first = await inviteMember(admin, { email: "pat@example.test", role: "baker" });
    const second = await inviteMember(admin, { email: "pat@example.test", role: "production" });

    expect(await getInvitation(second.token)).toEqual({
      email: "pat@example.test",
      role: "production",
      organizationName: "Bakery bakery-a",
      userExists: false,
    });
    await expect(getInvitation(first.token)).rejects.toThrow(NotFoundError);
    expect((await listInvitations(admin)).map((i) => [i.email, i.role])).toEqual([["pat@example.test", "production"]]);

    await cancelInvitation(admin, second.id);
    await expect(getInvitation(second.token)).rejects.toThrow(NotFoundError);
    expect(await listInvitations(admin)).toEqual([]);
  });

  it("refuses to invite someone who is already a member, or with an unknown role", async () => {
    const admin = await bakery();
    await expect(inviteMember(admin, { email: "alice@a.test", role: "baker" })).rejects.toThrow(ValidationError);
    await expect(inviteMember(admin, { email: "pat@example.test", role: "owner" })).rejects.toThrow(ValidationError);
  });
});

async function bakeryWithPat(role: "production" | "baker" | "org_admin" = "production") {
  const admin = await bakery();
  const invite = await inviteMember(admin, { email: "pat@example.test", role });
  await acceptInvitation(invite.token, { name: "Pat", password: "password-pat-1" });
  const pat = (await listMembers(admin)).find((m) => m.email === "pat@example.test")!;
  return { admin, pat };
}

describe("staff: roles and removal", () => {
  it("an org_admin changes a member's role, which applies on their next request", async () => {
    const { admin, pat } = await bakeryWithPat("production");
    const patHeaders = await signIn("pat@example.test", "password-pat-1");

    await changeMemberRole(admin, pat.id, "baker");

    expect((await resolveRequestContext(patHeaders))?.role).toBe("baker");
  });

  it("a removed member loses access immediately", async () => {
    const { admin, pat } = await bakeryWithPat("production");
    const patHeaders = await signIn("pat@example.test", "password-pat-1");
    expect(await resolveRequestContext(patHeaders)).not.toBeNull();

    await removeMember(admin, pat.id);

    expect(await resolveRequestContext(patHeaders)).toBeNull();
    expect((await listMembers(admin)).map((m) => m.email)).toEqual(["alice@a.test"]);
  });

  it("the last org_admin can't be demoted or removed", async () => {
    const admin = await bakery();
    const [alice] = await listMembers(admin);

    await expect(changeMemberRole(admin, alice.id, "production")).rejects.toThrow(/last org_admin/i);
    await expect(removeMember(admin, alice.id)).rejects.toThrow(/last org_admin/i);
    expect((await listMembers(admin)).map((m) => [m.email, m.role])).toEqual([["alice@a.test", "org_admin"]]);
  });

  it("with a second org_admin, an admin can step down", async () => {
    const { admin, pat } = await bakeryWithPat("org_admin");
    const [alice] = await listMembers(admin);

    await changeMemberRole(admin, alice.id, "production");

    await expect(removeMember(admin, pat.id)).rejects.toThrow(/last org_admin/i);
    expect((await listMembers(admin)).map((m) => [m.email, m.role])).toEqual([
      ["alice@a.test", "production"],
      ["pat@example.test", "org_admin"],
    ]);
  });

  it("rejects an unknown role", async () => {
    const { admin, pat } = await bakeryWithPat();
    await expect(changeMemberRole(admin, pat.id, "owner")).rejects.toThrow(ValidationError);
  });
});

describe("staff: access", () => {
  it("production and baker users are refused on every staff operation", async () => {
    const { admin, pat } = await bakeryWithPat("production");
    const invite = await inviteMember(admin, { email: "sam@example.test", role: "baker" });

    for (const role of ["production", "baker"] as const) {
      const ctx: RequestContext = { ...admin, role };
      await expect(inviteMember(ctx, { email: "x@example.test", role: "baker" })).rejects.toThrow(ForbiddenError);
      await expect(listInvitations(ctx)).rejects.toThrow(ForbiddenError);
      await expect(cancelInvitation(ctx, invite.id)).rejects.toThrow(ForbiddenError);
      await expect(changeMemberRole(ctx, pat.id, "org_admin")).rejects.toThrow(ForbiddenError);
      await expect(removeMember(ctx, pat.id)).rejects.toThrow(ForbiddenError);
    }
    expect((await listMembers(admin)).map((m) => [m.email, m.role])).toContainEqual(["pat@example.test", "production"]);
    expect(await listInvitations(admin)).toHaveLength(1);
  });

  it("another Organization's members and invitations behave as not found", async () => {
    const { admin: a, pat } = await bakeryWithPat("production");
    const [alice] = await listMembers(a);
    const invite = await inviteMember(a, { email: "sam@example.test", role: "baker" });
    const b = await bakery("bakery-b", "bob@b.test");

    await expect(changeMemberRole(b, pat.id, "baker")).rejects.toThrow(NotFoundError);
    await expect(removeMember(b, pat.id)).rejects.toThrow(NotFoundError);
    await expect(removeMember(b, alice.id)).rejects.toThrow(NotFoundError);
    await expect(cancelInvitation(b, invite.id)).rejects.toThrow(NotFoundError);
    expect(await listInvitations(b)).toEqual([]);

    expect((await listMembers(a)).map((m) => [m.email, m.role])).toEqual([
      ["alice@a.test", "org_admin"],
      ["pat@example.test", "production"],
    ]);
    expect(await listInvitations(a)).toHaveLength(1);
  });

  it("an admin of another Organization can invite a member of this one without touching it", async () => {
    const { admin: a } = await bakeryWithPat("production");
    const b = await bakery("bakery-b", "bob@b.test");

    await inviteMember(b, { email: "pat@example.test", role: "org_admin" });

    expect((await listMembers(a)).map((m) => [m.email, m.role])).toContainEqual(["pat@example.test", "production"]);
  });
});
