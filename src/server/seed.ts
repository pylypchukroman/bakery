import { and, asc, eq } from "drizzle-orm";
import { createProduct, listProducts } from "./catalog";
import { nameKey } from "./catalog/names";
import { getDb } from "./db/client";
import { member, organization } from "./db/schema";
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
    slug: "wattle-street",
    timezone: "Australia/Sydney",
    admin: { name: "Bakery Admin", email: SEED_USERS.bakeryAdmin, password },
  });
  await ensureProducts(bakery, EXAMPLE_PRODUCTS);
  await ensureOrganization({
    name: "Second Test Bakery",
    slug: "second-bakery",
    timezone: "Australia/Melbourne",
    admin: { name: "Second Admin", email: SEED_USERS.secondAdmin, password },
  });
}

/** Creates the Organization unless it exists; returns an org_admin context for it. */
async function ensureOrganization(input: NewOrganization): Promise<RequestContext> {
  const [existing] = await getDb()
    .select({ organizationId: member.organizationId, userId: member.userId })
    .from(organization)
    .innerJoin(member, and(eq(member.organizationId, organization.id), eq(member.role, "org_admin")))
    .where(eq(organization.slug, input.slug))
    .orderBy(asc(member.createdAt))
    .limit(1);
  const ids = existing ?? (await createOrganizationWithAdmin(input));
  return { ...ids, role: "org_admin" };
}

async function ensureProducts(ctx: RequestContext, names: readonly string[]) {
  const existing = new Set((await listProducts(ctx)).map((p) => nameKey(p.name)));
  for (const name of names) {
    if (!existing.has(nameKey(name))) await createProduct(ctx, { name });
  }
}
