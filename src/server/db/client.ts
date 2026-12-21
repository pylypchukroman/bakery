import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

export function createDb(url: string) {
  const sql = postgres(url, { max: 10, onnotice: () => {} });
  const db = drizzle(sql, { schema, casing: "snake_case" });
  return { db, close: () => sql.end({ timeout: 5 }) };
}

export type Db = ReturnType<typeof createDb>["db"];

/** An open transaction on the database. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** The database or a transaction on it: anything a query can run through. */
export type Queryable = Db | Tx;

let instance: ReturnType<typeof createDb> | undefined;

/** The app's database, from DATABASE_URL. Created on first use. */
export function getDb(): Db {
  if (!instance) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    instance = createDb(url);
  }
  return instance.db;
}

export async function closeDb() {
  await instance?.close();
  instance = undefined;
}
