import { describe, expect, it } from "vitest";
import { seed, SEED_USERS } from "./seed";
import { signIn } from "../../tests/support/sign-in";
import { resolveRequestContext } from "./request-context";
import { getOrganization, listMembers } from "./organizations";
import { listCustomers, listProducts } from "./catalog";
import { listImports, listOrders } from "./orders";

describe("seed", () => {
  it("creates the bakery and an empty second Organization, each with one org_admin who can sign in", async () => {
    await seed({ password: "seed-password-123" });

    const bakery = await resolveRequestContext(await signIn(SEED_USERS.bakeryAdmin, "seed-password-123"));
    const second = await resolveRequestContext(await signIn(SEED_USERS.secondAdmin, "seed-password-123"));

    expect(bakery?.role).toBe("org_admin");
    expect(second?.role).toBe("org_admin");
    expect(bakery!.organizationId).not.toBe(second!.organizationId);
    expect((await getOrganization(bakery!)).name).toBe("Wattle Street Bakery");
    expect((await getOrganization(second!)).name).toBe("Second Test Bakery");
  });

  it("can run again on a seeded database without creating anything twice", async () => {
    await seed({ password: "seed-password-123" });
    await seed({ password: "seed-password-123" });

    const bakery = await resolveRequestContext(await signIn(SEED_USERS.bakeryAdmin, "seed-password-123"));
    expect(await listMembers(bakery!)).toHaveLength(1);
  });

  it("gives the bakery the example workbook's 10 Products, once, and the second Organization none", async () => {
    await seed({ password: "seed-password-123" });
    await seed({ password: "seed-password-123" });

    const bakery = await resolveRequestContext(await signIn(SEED_USERS.bakeryAdmin, "seed-password-123"));
    const second = await resolveRequestContext(await signIn(SEED_USERS.secondAdmin, "seed-password-123"));

    expect((await listProducts(bakery!)).map((p) => p.name)).toEqual([
      "Almond Croissant",
      "Baguette",
      "Brioche Bun",
      "Ciabatta",
      "Cinnamon Scroll",
      "Croissant",
      "Focaccia",
      "Pain au Chocolat",
      "Seeded Rye",
      "Sourdough Loaf",
    ]);
    expect(await listProducts(second!)).toEqual([]);
  });

  it("gives the bakery the example's 8 Customers and imports orders-example.xlsx through the import operation, once", async () => {
    await seed({ password: "seed-password-123" });
    await seed({ password: "seed-password-123" });

    const bakery = await resolveRequestContext(await signIn(SEED_USERS.bakeryAdmin, "seed-password-123"));
    const second = await resolveRequestContext(await signIn(SEED_USERS.secondAdmin, "seed-password-123"));

    expect((await listCustomers(bakery!)).map((c) => c.name)).toEqual([
      "Bluegum Kitchen",
      "Copperleaf Hotel",
      "Fernwood Café",
      "Juniper & Oak Café",
      "Little Lantern Espresso",
      "Northgate Grocer",
      "Pebble Point Kiosk",
      "Saltbush Deli",
    ]);
    expect(await listImports(bakery!)).toMatchObject([
      { fileName: "orders-example.xlsx", uploadedBy: { id: bakery!.userId }, created: 358 },
    ]);
    expect(await listOrders(bakery!, { from: "2026-09-28", to: "2026-12-24" })).toHaveLength(358);
    expect(await listCustomers(second!)).toEqual([]);
    expect(await listImports(second!)).toEqual([]);
  });
});

