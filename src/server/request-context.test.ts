import { describe, expect, it } from "vitest";
import { getAuth } from "./auth";
import { createOrganizationWithAdmin, createUserWithPassword } from "./organizations";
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
});
