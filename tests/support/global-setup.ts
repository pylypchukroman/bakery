import { migrate } from "drizzle-orm/postgres-js/migrator";
import type { TestProject } from "vitest/node";
import { createDb } from "../../src/server/db/client";
import { adminSql, databaseUrl, randomId, throwawayName } from "./test-db";

const STALE_AFTER_SECONDS = 60 * 60;

declare module "vitest" {
  export interface ProvidedContext {
    templateDatabase: string;
    runId: string;
  }
}

/**
 * Once per `npm test` run: migrate a template database. Each test file then
 * clones it (see per-file-db.ts), so parallel runs from several worktrees never
 * share a database.
 */
export default async function setup(project: TestProject) {
  const admin = adminSql();
  try {
    await admin`select 1`;
  } catch (error) {
    await admin.end();
    throw new Error(
      "Cannot reach the test Postgres on port 54329. Start it with `npm run db:up`.",
      { cause: error },
    );
  }

  await dropStaleDatabases(admin);

  const runId = randomId();
  const template = throwawayName(runId, "tpl");
  await admin.unsafe(`create database "${template}"`);
  const { db, close } = createDb(databaseUrl(template));
  await migrate(db, { migrationsFolder: "drizzle" });
  await close();
  project.provide("templateDatabase", template);
  project.provide("runId", runId);

  // Test files drop their own databases; this also catches any left by a file
  // that failed before its afterAll ran.
  return async () => {
    await dropDatabases(admin, (name) => name.split("_")[3] === runId);
    await admin.end();
  };
}

async function dropStaleDatabases(admin: ReturnType<typeof adminSql>) {
  const cutoff = Math.floor(Date.now() / 1000) - STALE_AFTER_SECONDS;
  await dropDatabases(admin, (name) => Number(name.split("_")[2]) < cutoff);
}

async function dropDatabases(admin: ReturnType<typeof adminSql>, shouldDrop: (name: string) => boolean) {
  const rows = await admin<{ datname: string }[]>`
    select datname from pg_database where datname like 'bakery\_test\_%'`;
  for (const { datname } of rows) {
    if (shouldDrop(datname)) await admin.unsafe(`drop database if exists "${datname}" with (force)`);
  }
}
