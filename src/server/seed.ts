import { readFile } from "node:fs/promises";
import { and, asc, eq } from "drizzle-orm";
import { createCustomer, createProduct, listCustomers, listProducts, type Weekday } from "./catalog";
import { nameKey } from "./catalog/names";
import { getDb } from "./db/client";
import { member, organization } from "./db/schema";
import { importOrderSheet, listImports } from "./orders";
import { createOrganizationWithAdmin, type NewOrganization } from "./organizations";
import type { RequestContext } from "./request-context";

/** The Products in data/examples/orders-example.xlsx. */
export const EXAMPLE_PRODUCTS = [
  "Sourdough Loaf",
  "Seeded Rye",
  "Baguette",
  "Ciabatta",
  "Focaccia",
  "Croissant",
  "Pain au Chocolat",
  "Almond Croissant",
  "Cinnamon Scroll",
  "Brioche Bun",
] as const;

/** The Customers in data/examples/orders-example.xlsx, with their usual delivery weekdays. */
export const EXAMPLE_CUSTOMERS: { name: string; deliveryWeekdays: Weekday[] }[] = [
  { name: "Fernwood Café", deliveryWeekdays: ["mon", "tue", "wed", "thu", "fri", "sat"] },
  { name: "Little Lantern Espresso", deliveryWeekdays: ["mon", "tue", "wed", "thu", "fri"] },
  { name: "Copperleaf Hotel", deliveryWeekdays: ["mon", "tue", "wed", "thu", "fri", "sat"] },
  { name: "Saltbush Deli", deliveryWeekdays: ["tue", "thu", "sat"] },
  { name: "Northgate Grocer", deliveryWeekdays: ["mon", "wed", "fri"] },
  { name: "Juniper & Oak Café", deliveryWeekdays: ["mon", "tue", "wed", "thu", "fri", "sat"] },
  { name: "Bluegum Kitchen", deliveryWeekdays: ["tue", "wed", "thu", "fri", "sat"] },
  { name: "Pebble Point Kiosk", deliveryWeekdays: ["sat"] },
];

const EXAMPLE_SHEET = new URL("../../data/examples/orders-example.xlsx", import.meta.url);

/** The bakery's Organization slug. */
export const BAKERY_SLUG = "wattle-street";

export const SEED_USERS = {
  bakeryAdmin: "admin@wattle-street.test",
  secondAdmin: "admin@second-bakery.test",
} as const;

/**
 * Organization 1 is the bakery; Organization 2 is empty and exists so tenant
 * isolation is always checked against real data. Safe to run again: an
 * Organization that already exists is left as it is.
 */
export async function seed({ password }: { password: string }) {
  const bakery = await ensureOrganization({
    name: "Wattle Street Bakery",
    slug: BAKERY_SLUG,
    timezone: "Australia/Sydney",
    admin: { name: "Bakery Admin", email: SEED_USERS.bakeryAdmin, password },
  });
  await ensureProducts(bakery, EXAMPLE_PRODUCTS);
  await ensureCustomers(bakery, EXAMPLE_CUSTOMERS);
  await ensureExampleOrders(bakery);
  await ensureOrganization({
    name: "Second Test Bakery",
    slug: "second-bakery",
    timezone: "Australia/Melbourne",
    admin: { name: "Second Admin", email: SEED_USERS.secondAdmin, password },
  });
}

/** Creates the Organization unless it exists; returns an org_admin context for it. */
async function ensureOrganization(input: NewOrganization): Promise<RequestContext> {
  return (await findOrganization(input.slug)) ?? { ...(await createOrganizationWithAdmin(input)), role: "org_admin" };
}

/** An org_admin context (its first org_admin) for the Organization with this slug, or null if there is none. */
export async function findOrganization(slug: string): Promise<RequestContext | null> {
  const [existing] = await getDb()
    .select({ organizationId: member.organizationId, userId: member.userId })
    .from(organization)
    .innerJoin(member, and(eq(member.organizationId, organization.id), eq(member.role, "org_admin")))
    .where(eq(organization.slug, slug))
    .orderBy(asc(member.createdAt))
    .limit(1);
  return existing ? { ...existing, role: "org_admin" } : null;
}

async function ensureProducts(ctx: RequestContext, names: readonly string[]) {
  const existing = new Set((await listProducts(ctx)).map((p) => nameKey(p.name)));
  for (const name of names) {
    if (!existing.has(nameKey(name))) await createProduct(ctx, { name });
  }
}

async function ensureCustomers(ctx: RequestContext, customers: typeof EXAMPLE_CUSTOMERS) {
  const existing = new Set((await listCustomers(ctx)).map((c) => nameKey(c.name)));
  for (const c of customers) {
    if (!existing.has(nameKey(c.name))) await createCustomer(ctx, c);
  }
}

/** Imports the example Order Sheet through the real import operation, unless the Organization has imported before. */
async function ensureExampleOrders(ctx: RequestContext) {
  if ((await listImports(ctx)).length) return;
  await importOrderSheet(ctx, { bytes: await readFile(EXAMPLE_SHEET), fileName: "orders-example.xlsx" });
}
