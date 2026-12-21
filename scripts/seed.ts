import { closeDb } from "../src/server/db/client";
import { seed, SEED_USERS } from "../src/server/seed";

const password = process.env.SEED_PASSWORD;
if (!password) throw new Error("SEED_PASSWORD is not set (see .env.example)");
await seed({ password });
await closeDb();
console.log(`Seeded. Sign in as ${SEED_USERS.bakeryAdmin} or ${SEED_USERS.secondAdmin} with SEED_PASSWORD.`);
