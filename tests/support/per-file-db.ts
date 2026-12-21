import { sql } from "drizzle-orm";
import { afterAll, beforeEach, inject } from "vitest";
import { adminSql, databaseUrl, randomId, throwawayName } from "./test-db";

// Runs before each test file is imported: clone the migrated template into a
// database of this file's own, and point the app at it.
const name = throwawayName(inject("runId"), `f${randomId()}`);
const admin = adminSql();
await admin.unsafe(`create database "${name}" template "${inject("templateDatabase")}"`);
process.env.DATABASE_URL = databaseUrl(name);
process.env.BETTER_AUTH_SECRET ??= "test-secret-test-secret-test-secret-0123";
process.env.BETTER_AUTH_URL ??= "http://localhost:3000";

const { getDb, closeDb } = await import("../../src/server/db/client");

// Each test starts from empty tables.
beforeEach(async () => {
  await getDb().execute(sql`
    do $$ declare tables text;
    begin
      select string_agg(format('%I', tablename), ', ') into tables
      from pg_tables where schemaname = 'public';
      if tables is not null then execute 'truncate ' || tables || ' cascade'; end if;
    end $$`);
});

afterAll(async () => {
  await closeDb();
  await admin.unsafe(`drop database if exists "${name}" with (force)`);
  await admin.end();
});
