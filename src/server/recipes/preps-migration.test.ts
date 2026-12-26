import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { afterAll, describe, expect, it } from "vitest";
import { getDb } from "../db/client";
import { createOrganizationWithAdmin } from "../organizations";
import type { RequestContext } from "../request-context";
import { getPrep, getPrepRecipe, listPreps } from ".";

// The Doughs → Preps migration, checked from the outside: Doughs saved under the old
// schema (the only setup that has to write SQL, since no public function writes it any
// more) read back through the Recipes module once every migration has run. The Stock Item
// is written as SQL too: createStockItem writes columns added by later migrations.

const RENAME_MIGRATION = "0010_preps";

/** The migrations folder as it was before the rename: its journal stops just short of it. */
function migrationsBeforeRename(): string {
  const folder = mkdtempSync(join(tmpdir(), "bakery-migrations-"));
  cpSync("drizzle", folder, { recursive: true });
  const journalPath = join(folder, "meta", "_journal.json");
  const journal = JSON.parse(readFileSync(journalPath, "utf8")) as { entries: { tag: string }[] };
  const at = journal.entries.findIndex((entry) => entry.tag === RENAME_MIGRATION);
  if (at < 0) throw new Error(`Migration ${RENAME_MIGRATION} is not in the journal.`);
  journal.entries = journal.entries.slice(0, at);
  writeFileSync(journalPath, JSON.stringify(journal));
  return folder;
}

const oldFolder = migrationsBeforeRename();
afterAll(() => rmSync(oldFolder, { recursive: true, force: true }));

describe("recipes: Doughs saved before the rename to Preps", () => {
  it("read back as Preps of type dough yielding in kg, with their Recipes intact", async () => {
    const db = getDb();
    // This file's database starts fully migrated; rebuild it as it was before the rename.
    await db.execute(sql`drop schema public cascade; drop schema if exists drizzle cascade; create schema public`);
    await migrate(db, { migrationsFolder: oldFolder });

    const a = await createOrganizationWithAdmin({
      name: "Bakery A",
      slug: "bakery-a",
      timezone: "Australia/Sydney",
      admin: { name: "Alice", email: "alice@a.test", password: "password-a-123" },
    });
    const admin: RequestContext = { ...a, role: "org_admin" };
    const org = admin.organizationId;
    const butter = { id: "butter" };
    await db.execute(sql`
      insert into stock_item (id, organization_id, name, name_key, kind, unit) values
        ('butter', ${org}, 'Butter', 'butter', 'ingredient', 'kg')`);
    await db.execute(sql`
      insert into dough (id, organization_id, name, name_key, yield_kg) values
        ('levain', ${org}, 'Levain', 'levain', 1.25),
        ('croissant', ${org}, 'Croissant dough', 'croissant dough', 2.4)`);
    await db.execute(sql`
      insert into recipe_line (id, organization_id, dough_id, component_stock_item_id, component_dough_id, quantity, position) values
        ('l1', ${org}, 'croissant', ${butter.id}, null, 0.6, 0),
        ('l2', ${org}, 'croissant', null, 'levain', 0.25, 1)`);

    await migrate(db, { migrationsFolder: "drizzle" });

    expect(await listPreps(admin)).toEqual([
      { id: "croissant", name: "Croissant dough", type: "dough", yieldQuantity: "2.4", yieldUnit: "kg", active: true },
      { id: "levain", name: "Levain", type: "dough", yieldQuantity: "1.25", yieldUnit: "kg", active: true },
    ]);
    expect(await getPrep(admin, "levain")).toMatchObject({ type: "dough", yieldUnit: "kg" });
    expect(await getPrepRecipe(admin, "croissant")).toEqual({
      yieldQuantity: "2.4",
      lines: [
        { componentKind: "stock_item", componentId: butter.id, name: "Butter", entryUnit: "g", quantity: "600" },
        { componentKind: "prep", componentId: "levain", name: "Levain", entryUnit: "g", quantity: "250" },
      ],
    });
  });
});
