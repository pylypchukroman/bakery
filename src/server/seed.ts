import { eq } from "drizzle-orm";
import { getDb } from "./db/client";
import { organization } from "./db/schema";
import { createOrganizationWithAdmin, type NewOrganization } from "./organizations";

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
  await ensureOrganization({
    name: "Wattle Street Bakery",
    slug: "wattle-street",
    timezone: "Australia/Sydney",
    admin: { name: "Bakery Admin", email: SEED_USERS.bakeryAdmin, password },
  });
  await ensureOrganization({
    name: "Second Test Bakery",
    slug: "second-bakery",
    timezone: "Australia/Melbourne",
    admin: { name: "Second Admin", email: SEED_USERS.secondAdmin, password },
  });
}

async function ensureOrganization(input: NewOrganization) {
  const [existing] = await getDb()
    .select({ id: organization.id })
    .from(organization)
    .where(eq(organization.slug, input.slug));
  if (!existing) await createOrganizationWithAdmin(input);
}
