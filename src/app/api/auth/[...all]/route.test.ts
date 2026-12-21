import { describe, expect, it } from "vitest";
import { createOrganizationWithAdmin, inviteMember, acceptInvitation, listMembers } from "@/server/organizations";
import { signIn } from "../../../../../tests/support/sign-in";
import { GET, POST } from "./route";

const ORIGIN = "http://localhost:3000";
const alice = { name: "Alice", email: "alice@a.test", password: "password-a-123" };

function post(path: string, body: unknown, headers = new Headers()) {
  headers.set("content-type", "application/json");
  headers.set("origin", ORIGIN);
  return POST(new Request(`${ORIGIN}/api/auth${path}`, { method: "POST", headers, body: JSON.stringify(body) }));
}

/** Alice is org_admin of Bakery A, which also has a baker, Bea. */
async function bakery() {
  const a = await createOrganizationWithAdmin({ name: "Bakery A", slug: "a", timezone: "UTC", admin: alice });
  const ctx = { ...a, role: "org_admin" as const };
  const invite = await inviteMember(ctx, { email: "bea@a.test", role: "baker" });
  await acceptInvitation(invite.token, { name: "Bea", password: "password-b-123" });
  const bea = (await listMembers(ctx)).find((m) => m.email === "bea@a.test")!;
  return { ...a, ctx, bea };
}

describe("/api/auth", () => {
  it("signs in, answers the session and signs out", async () => {
    await bakery();

    const signedIn = await post("/sign-in/email", { email: alice.email, password: alice.password });
    expect(signedIn.status).toBe(200);
    const cookie = signedIn.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");

    const session = await GET(new Request(`${ORIGIN}/api/auth/get-session`, { headers: { cookie } }));
    expect(session.status).toBe(200);
    expect(await session.json()).toMatchObject({ user: { email: alice.email } });

    expect((await post("/sign-out", {}, new Headers({ cookie }))).status).toBe(200);
  });

  it("lets a member make one of their own Organizations active", async () => {
    const a = await bakery();
    const headers = await signIn(alice.email, alice.password);

    expect((await post("/organization/set-active", { organizationId: a.organizationId }, headers)).status).toBe(200);
  });

  it("refuses Better Auth's member and invitation endpoints, even to an org_admin", async () => {
    const a = await bakery();
    const headers = () => signIn(alice.email, alice.password);

    const attempts = [
      post("/organization/update-member-role", { memberId: a.bea.id, role: "org_admin" }, await headers()),
      post("/organization/remove-member", { memberIdOrEmail: a.bea.id }, await headers()),
      post("/organization/invite-member", { email: "eve@a.test", role: "org_admin" }, await headers()),
      post("/organization/leave", { organizationId: a.organizationId }, await headers()),
      post("/organization/delete", { organizationId: a.organizationId }, await headers()),
      post("/organization//update-member-role/", { memberId: a.bea.id, role: "org_admin" }, await headers()),
      post("/Organization/Update-Member-Role", { memberId: a.bea.id, role: "org_admin" }, await headers()),
    ];
    for (const res of await Promise.all(attempts)) expect(res.status).toBe(404);
    const listed = await GET(new Request(`${ORIGIN}/api/auth/organization/list-members`, { headers: await headers() }));
    expect(listed.status).toBe(404);

    expect((await listMembers(a.ctx)).map((m) => [m.email, m.role])).toEqual([
      [alice.email, "org_admin"],
      ["bea@a.test", "baker"],
    ]);
  });
});
