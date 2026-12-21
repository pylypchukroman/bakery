import { describe, expect, it } from "vitest";
import { createOrganizationWithAdmin } from "@/server/organizations";
import { signIn } from "../../../../tests/support/sign-in";
import { GET } from "./route";

describe("GET /api/organization", () => {
  it("rejects an unauthenticated request with 401", async () => {
    const res = await GET(new Request("http://localhost/api/organization"));
    expect(res.status).toBe(401);
  });

  it("answers with the session's Organization, ignoring any organization id in the request", async () => {
    await createOrganizationWithAdmin({
      name: "Bakery A",
      slug: "a",
      timezone: "UTC",
      admin: { name: "Alice", email: "alice@a.test", password: "password-a-123" },
    });
    const b = await createOrganizationWithAdmin({
      name: "Bakery B",
      slug: "b",
      timezone: "UTC",
      admin: { name: "Bob", email: "bob@b.test", password: "password-b-123" },
    });
    const headers = await signIn("alice@a.test", "password-a-123");
    headers.set("x-organization-id", b.organizationId);

    const res = await GET(
      new Request(`http://localhost/api/organization?organizationId=${b.organizationId}`, { headers }),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ name: "Bakery A", role: "org_admin" });
  });
});
