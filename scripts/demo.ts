import { closeDb } from "../src/server/db/client";
import { demo, formatDemoSummary } from "../src/server/demo";
import { BAKERY_SLUG, findOrganization, seed, SEED_USERS } from "../src/server/seed";

// Fills the seeded bakery with demo data (see src/server/demo.ts). Seeds first if the bakery is missing.
if (!(await findOrganization(BAKERY_SLUG))) {
  const password = process.env.SEED_PASSWORD;
  if (!password) throw new Error("The bakery isn't seeded and SEED_PASSWORD is not set: run `npm run db:seed` first.");
  console.log("The bakery isn't seeded yet: seeding first.");
  await seed({ password });
}
const summary = await demo();
await closeDb();
console.log(formatDemoSummary(summary));
console.log(`\nDemo data ready. Sign in as ${SEED_USERS.bakeryAdmin}.`);
