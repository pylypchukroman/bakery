import { describe, expect, it } from "vitest";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { RequestContext } from "../request-context";
import { createOrganizationWithAdmin, getMember, getOrderCutoff, getOrganization, listMembers, updateOrderCutoff, updateTimezone } from ".";

async function twoOrganizations() {
  const a = await createOrganizationWithAdmin({
    name: "Bakery A",
    slug: "bakery-a",
    timezone: "Australia/Sydney",
    admin: { name: "Alice", email: "alice@a.test", password: "password-a-123" },
  });
  const b = await createOrganizationWithAdmin({
    name: "Bakery B",
    slug: "bakery-b",
    timezone: "Australia/Perth",
    admin: { name: "Bob", email: "bob@b.test", password: "password-b-123" },
  });
  const ctxA: RequestContext = { ...a, role: "org_admin" };
  const ctxB: RequestContext = { ...b, role: "org_admin" };
  return { ctxA, ctxB };
}

describe("organizations: tenant isolation", () => {
  it("a Membership in Organization A reads as not found for Organization B", async () => {
    const { ctxA, ctxB } = await twoOrganizations();
    const [aliceMembership] = await listMembers(ctxA);

    expect((await getMember(ctxA, aliceMembership.id)).email).toBe("alice@a.test");
    await expect(getMember(ctxB, aliceMembership.id)).rejects.toThrow(NotFoundError);
    expect((await listMembers(ctxB)).map((m) => m.email)).toEqual(["bob@b.test"]);
  });
});

describe("organizations: settings", () => {
  it("an org_admin changes the timezone of their own Organization only", async () => {
    const { ctxA, ctxB } = await twoOrganizations();

    await updateTimezone(ctxA, "Pacific/Auckland");

    expect((await getOrganization(ctxA)).timezone).toBe("Pacific/Auckland");
    expect((await getOrganization(ctxB)).timezone).toBe("Australia/Perth");
  });

  it("rejects a timezone that isn't a real IANA zone", async () => {
    const { ctxA } = await twoOrganizations();
    await expect(updateTimezone(ctxA, "Mars/Olympus")).rejects.toThrow(/timezone/i);
    expect((await getOrganization(ctxA)).timezone).toBe("Australia/Sydney");
  });

  it("production and baker roles can't change settings or see staff", async () => {
    const { ctxA } = await twoOrganizations();
    for (const role of ["production", "baker"] as const) {
      const ctx: RequestContext = { ...ctxA, role };
      await expect(updateTimezone(ctx, "Pacific/Auckland")).rejects.toThrow(ForbiddenError);
      await expect(listMembers(ctx)).rejects.toThrow(ForbiddenError);
    }
    expect((await getOrganization({ ...ctxA, role: "baker" })).name).toBe("Bakery A");
  });
});

describe("organizations: Order Cutoff", () => {
  it("defaults to 1 day before the Delivery Date at 14:00, readable by every role", async () => {
    const { ctxA } = await twoOrganizations();
    for (const role of ["org_admin", "production", "baker"] as const) {
      expect(await getOrderCutoff({ ...ctxA, role })).toEqual({ daysBefore: 1, time: "14:00" });
    }
  });

  it("an org_admin saves their own Organization's cutoff and reads it back; another Organization's stays as it was", async () => {
    const { ctxA, ctxB } = await twoOrganizations();

    await updateOrderCutoff(ctxA, { daysBefore: 2, time: "09:30" });

    expect(await getOrderCutoff({ ...ctxA, role: "baker" })).toEqual({ daysBefore: 2, time: "09:30" });
    expect(await getOrderCutoff(ctxB)).toEqual({ daysBefore: 1, time: "14:00" });
  });

  it("refuses a cutoff that isn't 0–30 whole days or isn't a time of day, and keeps the old one", async () => {
    const { ctxA } = await twoOrganizations();
    const bad = [
      { daysBefore: -1, time: "14:00" },
      { daysBefore: 31, time: "14:00" },
      { daysBefore: 1.5, time: "14:00" },
      { daysBefore: 1, time: "24:00" },
      { daysBefore: 1, time: "9:60" },
      { daysBefore: 1, time: "2pm" },
    ];
    for (const cutoff of bad) {
      await expect(updateOrderCutoff(ctxA, cutoff)).rejects.toThrow(ValidationError);
    }
    expect(await getOrderCutoff(ctxA)).toEqual({ daysBefore: 1, time: "14:00" });
  });

  it("production and baker can't change the cutoff", async () => {
    const { ctxA } = await twoOrganizations();
    for (const role of ["production", "baker"] as const) {
      await expect(updateOrderCutoff({ ...ctxA, role }, { daysBefore: 3, time: "08:00" })).rejects.toThrow(ForbiddenError);
    }
    expect(await getOrderCutoff(ctxA)).toEqual({ daysBefore: 1, time: "14:00" });
  });
});
