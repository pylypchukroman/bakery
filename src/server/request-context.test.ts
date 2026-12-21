import { describe, expect, it } from "vitest";
import { getAuth } from "./auth";
import {
  acceptInvitation,
  createOrganizationWithAdmin,
  createUserWithPassword,
  inviteMember,
  signInMember,
  signInToOrganization,
} from "./organizations";
import { resolveRequestContext } from "./request-context";
import { signIn } from "../../tests/support/sign-in";

const admin = { name: "Alice", email: "alice@a.test", password: "password-a-123" };

describe("resolveRequestContext", () => {
  it("builds organization, user and role from the session", async () => {
    const created = await createOrganizationWithAdmin({ name: "Bakery A", slug: "a", timezone: "UTC", admin });

    const ctx = await resolveRequestContext(await signIn(admin.email, admin.password));

    expect(ctx).toEqual({ organizationId: created.organizationId, userId: created.userId, role: "org_admin" });
  });

  it("returns null without a session cookie, or with a forged one", async () => {
    expect(await resolveRequestContext(new Headers())).toBeNull();
    expect(
      await resolveRequestContext(new Headers({ cookie: "better-auth.session_token=forged.value" })),
    ).toBeNull();
  });

  it("returns null after sign-out", async () => {
    await createOrganizationWithAdmin({ name: "Bakery A", slug: "a", timezone: "UTC", admin });
    const headers = await signIn(admin.email, admin.password);

    await getAuth().api.signOut({ headers });

    expect(await resolveRequestContext(headers)).toBeNull();
  });

  it("rejects a wrong password", async () => {
    await createOrganizationWithAdmin({ name: "Bakery A", slug: "a", timezone: "UTC", admin });
    await expect(signIn(admin.email, "wrong-password")).rejects.toThrow(/sign-in failed/);
  });

  it("returns null for a signed-in user with no Membership", async () => {
    await createUserWithPassword({ name: "Nomad", email: "nomad@x.test", password: "password-n-123" });

    expect(await resolveRequestContext(await signIn("nomad@x.test", "password-n-123"))).toBeNull();
  });

  describe("a user in two Organizations", () => {
    /** Alice is org_admin of Bakery A, then accepts Bakery B's invitation as production. */
    async function twoBakeries() {
      const a = await createOrganizationWithAdmin({ name: "Bakery A", slug: "a", timezone: "UTC", admin });
      const b = await createOrganizationWithAdmin({
        name: "Bakery B",
        slug: "b",
        timezone: "UTC",
        admin: { name: "Bob", email: "bob@b.test", password: "password-b-123" },
      });
      const invite = await inviteMember({ ...b, role: "org_admin" }, { email: admin.email, role: "production" });
      await acceptInvitation(invite.token, { password: admin.password });
      return { a, b };
    }

    it("works in the inviting Organization right after accepting", async () => {
      const { b } = await twoBakeries();

      const headers = await signInToOrganization(admin.email, admin.password, b.organizationId);

      expect(await resolveRequestContext(headers)).toMatchObject({ organizationId: b.organizationId, role: "production" });
    });

    it("signing in makes the newest Membership's Organization active, and it stays so for the session", async () => {
      const { a, b } = await twoBakeries();

      const headers = await signInMember(admin.email, admin.password);
      expect(await resolveRequestContext(headers)).toMatchObject({ organizationId: b.organizationId, role: "production" });

      // Joining another Organization later doesn't move a running session.
      const c = await createOrganizationWithAdmin({
        name: "Bakery C",
        slug: "c",
        timezone: "UTC",
        admin: { name: "Cy", email: "cy@c.test", password: "password-c-123" },
      });
      const invite = await inviteMember({ ...c, role: "org_admin" }, { email: admin.email, role: "baker" });
      await acceptInvitation(invite.token, { password: admin.password });
      expect(await resolveRequestContext(headers)).toMatchObject({ organizationId: b.organizationId });

      const other = await signInToOrganization(admin.email, admin.password, a.organizationId);
      expect(await resolveRequestContext(other)).toMatchObject({ organizationId: a.organizationId, role: "org_admin" });
    });

    it("a session without an active Organization uses the newest Membership", async () => {
      const { b } = await twoBakeries();

      const headers = await signIn(admin.email, admin.password);

      expect(await resolveRequestContext(headers)).toMatchObject({ organizationId: b.organizationId, role: "production" });
    });
  });
});
