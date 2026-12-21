import { migrate } from "drizzle-orm/postgres-js/migrator";
import { createDb } from "../src/server/db/client";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set (see .env.example)");
const { db, close } = createDb(url);
await migrate(db, { migrationsFolder: "drizzle" });
await close();
console.log("Migrations applied.");
