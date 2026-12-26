import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { getDb } from "../db/client";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { createOrganizationWithAdmin } from "../organizations";
import type { RequestContext } from "../request-context";
import { createStockItem, deactivateStockItem } from "../stock";
import { createDough, deactivateDough, getDough, getDoughRecipe, listRecipeComponents, saveDoughRecipe, whereUsed } from ".";
import { lockRecipeGraph } from "./graph-lock";
import { replaceLines } from "./recipe-lines";

async function bakery(): Promise<RequestContext> {
  const a = await createOrganizationWithAdmin({
    name: "Bakery A",
    slug: "bakery-a",
    timezone: "Australia/Sydney",
    admin: { name: "Alice", email: "alice@a.test", password: "password-a-123" },
  });
  return { ...a, role: "org_admin" };
}

/** Flour and butter in kg, milk in l, eggs each, and a Croissant dough with no Recipe yet. */
async function croissantKitchen() {
  const admin = await bakery();
  const flour = await createStockItem(admin, { name: "Flour", kind: "ingredient", unit: "kg" });
  const butter = await createStockItem(admin, { name: "Butter", kind: "ingredient", unit: "kg" });
  const milk = await createStockItem(admin, { name: "Milk", kind: "ingredient", unit: "l" });
  const eggs = await createStockItem(admin, { name: "Eggs", kind: "ingredient", unit: "each" });
  const dough = await createDough(admin, { name: "Croissant dough", yieldKg: "2" });
  return { admin, flour, butter, milk, eggs, dough };
}

/** The problems a refused save listed, or a failure if it wasn't refused with a ValidationError. */
async function problemsOf(save: Promise<unknown>): Promise<string[]> {
  const error = await save.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ValidationError);
  return (error as ValidationError).problems;
}

const stock = (id: string, quantity: string) => ({ componentKind: "stock_item" as const, componentId: id, quantity });

describe("recipes: Dough Recipes", () => {
  it("saves a batch in g, ml and each with its yield, and reads it back exactly as entered", async () => {
    const { admin, flour, butter, milk, eggs, dough } = await croissantKitchen();

    await saveDoughRecipe(admin, dough.id, {
      yieldKg: "2.4",
      lines: [stock(flour.id, "1000"), stock(butter.id, "600"), stock(milk.id, "500"), stock(eggs.id, "4")],
    });

    expect(await getDoughRecipe(admin, dough.id)).toEqual({
      yieldKg: "2.4",
      lines: [
        { componentKind: "stock_item", componentId: flour.id, name: "Flour", entryUnit: "g", quantity: "1000" },
        { componentKind: "stock_item", componentId: butter.id, name: "Butter", entryUnit: "g", quantity: "600" },
        { componentKind: "stock_item", componentId: milk.id, name: "Milk", entryUnit: "ml", quantity: "500" },
        { componentKind: "stock_item", componentId: eggs.id, name: "Eggs", entryUnit: "each", quantity: "4" },
      ],
    });
  });

  it("keeps small quantities exact: 2.5 g, 0.1 g, 12.5 ml and half an egg read back as typed", async () => {
    const { admin, flour, milk, eggs, dough } = await croissantKitchen();

    const saved = await saveDoughRecipe(admin, dough.id, {
      yieldKg: "0.05",
      lines: [stock(flour.id, "2.5"), stock(milk.id, "12.5"), stock(eggs.id, "0.5")],
    });
    expect(saved.lines.map((l) => `${l.quantity} ${l.entryUnit}`)).toEqual(["2.5 g", "12.5 ml", "0.5 each"]);

    await saveDoughRecipe(admin, dough.id, { yieldKg: "0.05", lines: [stock(flour.id, "0.1"), stock(eggs.id, "2.25")] });
    expect((await getDoughRecipe(admin, dough.id)).lines.map((l) => `${l.quantity} ${l.entryUnit}`)).toEqual([
      "0.1 g",
      "2.25 each",
    ]);
  });

  it("refuses over-precise, zero, negative and non-numeric quantities, a bad yield and duplicates, listing every problem and saving nothing", async () => {
    const { admin, flour, butter, milk, eggs, dough } = await croissantKitchen();
    const before = await saveDoughRecipe(admin, dough.id, { yieldKg: "2.4", lines: [stock(flour.id, "1000")] });

    const problems = await problemsOf(
      saveDoughRecipe(admin, dough.id, {
        yieldKg: "0",
        lines: [
          stock(flour.id, "2.55"),
          stock(butter.id, "0"),
          stock(milk.id, "-5"),
          stock(eggs.id, "1.255"),
          stock(flour.id, "100"),
        ],
      }),
    );
    expect(problems).toEqual([
      "A Dough's yield is a weight in kg greater than 0, with at most 3 decimals.",
      "Flour: the quantity is a number of g greater than 0, with at most 1 decimal.",
      "Butter: the quantity is a number of g greater than 0, with at most 1 decimal.",
      "Milk: the quantity is a number of ml greater than 0, with at most 1 decimal.",
      "Eggs: the quantity is a number greater than 0, with at most 2 decimals.",
      "Flour appears more than once; give it one line.",
    ]);
    expect(await getDoughRecipe(admin, dough.id)).toEqual(before);
  });

  it.each(["abc", "", " ", "1,5", "1e3", "0.00"])("refuses the quantity %j", async (quantity) => {
    const { admin, flour, dough } = await croissantKitchen();

    expect(await problemsOf(saveDoughRecipe(admin, dough.id, { yieldKg: "2", lines: [stock(flour.id, quantity)] }))).toEqual([
      "Flour: the quantity is a number of g greater than 0, with at most 1 decimal.",
    ]);
    expect((await getDoughRecipe(admin, dough.id)).lines).toEqual([]);
  });

  it("refuses an inactive Stock Item and saves nothing", async () => {
    const { admin, flour, butter, dough } = await croissantKitchen();
    await deactivateStockItem(admin, butter.id);

    expect(
      await problemsOf(
        saveDoughRecipe(admin, dough.id, { yieldKg: "2", lines: [stock(flour.id, "1000"), stock(butter.id, "600")] }),
      ),
    ).toEqual(["Butter is inactive and can't be added to a Recipe."]);
    expect((await getDoughRecipe(admin, dough.id)).lines).toEqual([]);
  });

  it("a new Dough has no Recipe yet, and a saved Recipe can be cleared, keeping the yield", async () => {
    const { admin, flour, eggs, dough } = await croissantKitchen();
    expect(await getDoughRecipe(admin, dough.id)).toEqual({ yieldKg: "2", lines: [] });

    await saveDoughRecipe(admin, dough.id, { yieldKg: "2.4", lines: [stock(flour.id, "1000"), stock(eggs.id, "4")] });
    expect(await saveDoughRecipe(admin, dough.id, { yieldKg: "2.4", lines: [] })).toEqual({ yieldKg: "2.4", lines: [] });
    expect(await getDoughRecipe(admin, dough.id)).toEqual({ yieldKg: "2.4", lines: [] });
  });
});

describe("recipes: components for a Recipe", () => {
  it("offers the active Stock Items by name, each with its entry unit", async () => {
    const { admin, flour, butter, milk, eggs, dough } = await croissantKitchen();
    await deactivateStockItem(admin, butter.id);

    expect(await listRecipeComponents(admin, { forDoughId: dough.id })).toEqual([
      { componentKind: "stock_item", componentId: eggs.id, name: "Eggs", entryUnit: "each" },
      { componentKind: "stock_item", componentId: flour.id, name: "Flour", entryUnit: "g" },
      { componentKind: "stock_item", componentId: milk.id, name: "Milk", entryUnit: "ml" },
    ]);
  });
});

describe("recipes: Dough Recipe access by role", () => {
  it("production can read a Dough Recipe but not save one", async () => {
    const { admin, flour, dough } = await croissantKitchen();
    const saved = await saveDoughRecipe(admin, dough.id, { yieldKg: "2.4", lines: [stock(flour.id, "1000")] });
    const production: RequestContext = { ...admin, role: "production" };

    expect(await getDoughRecipe(production, dough.id)).toEqual(saved);
    await expect(saveDoughRecipe(production, dough.id, { yieldKg: "2.4", lines: [] })).rejects.toThrow(ForbiddenError);
    expect(await getDoughRecipe(admin, dough.id)).toEqual(saved);
  });

  it("baker is refused on reading and saving", async () => {
    const { admin, flour, dough } = await croissantKitchen();
    const baker: RequestContext = { ...admin, role: "baker" };

    await expect(getDoughRecipe(baker, dough.id)).rejects.toThrow(ForbiddenError);
    await expect(saveDoughRecipe(baker, dough.id, { yieldKg: "2", lines: [stock(flour.id, "1")] })).rejects.toThrow(
      ForbiddenError,
    );
    await expect(listRecipeComponents(baker)).rejects.toThrow(ForbiddenError);
    await expect(whereUsed(baker, { componentKind: "stock_item", componentId: flour.id })).rejects.toThrow(ForbiddenError);
    expect((await getDoughRecipe(admin, dough.id)).lines).toEqual([]);
  });
});

describe("recipes: Dough Recipe tenant isolation", () => {
  it("Organization B can't read or save A's Recipes, or use A's Stock Items in its own", async () => {
    const { admin: ctxA, flour, dough } = await croissantKitchen();
    const saved = await saveDoughRecipe(ctxA, dough.id, { yieldKg: "2.4", lines: [stock(flour.id, "1000")] });
    const b = await createOrganizationWithAdmin({
      name: "Bakery B",
      slug: "bakery-b",
      timezone: "Australia/Perth",
      admin: { name: "Bob", email: "bob@b.test", password: "password-b-123" },
    });
    const ctxB: RequestContext = { ...b, role: "org_admin" };
    const levain = await createDough(ctxB, { name: "Levain", yieldKg: "1" });

    await expect(getDoughRecipe(ctxB, dough.id)).rejects.toThrow(NotFoundError);
    await expect(saveDoughRecipe(ctxB, dough.id, { yieldKg: "9", lines: [] })).rejects.toThrow(NotFoundError);
    await expect(saveDoughRecipe(ctxB, levain.id, { yieldKg: "1", lines: [stock(flour.id, "500")] })).rejects.toThrow(
      NotFoundError,
    );
    expect(await whereUsed(ctxB, { componentKind: "stock_item", componentId: flour.id })).toEqual({
      doughs: [],
      products: [],
    });

    expect(await getDoughRecipe(ctxA, dough.id)).toEqual(saved);
    expect((await getDoughRecipe(ctxB, levain.id)).lines).toEqual([]);
  });
});

const doughLine = (id: string, quantity: string) => ({ componentKind: "dough" as const, componentId: id, quantity });

/** Flour, and three Doughs with no Recipes: Levain, Sourdough and Starter. */
async function sourdoughKitchen() {
  const admin = await bakery();
  const flour = await createStockItem(admin, { name: "Flour", kind: "ingredient", unit: "kg" });
  const levain = await createDough(admin, { name: "Levain", yieldKg: "1" });
  const sourdough = await createDough(admin, { name: "Sourdough", yieldKg: "2" });
  const starter = await createDough(admin, { name: "Starter", yieldKg: "0.5" });
  return { admin, flour, levain, sourdough, starter };
}

describe("recipes: nested Doughs", () => {
  it("saves a Dough line in g next to Stock Item lines and reads it back exactly as entered", async () => {
    const { admin, flour, levain, sourdough } = await sourdoughKitchen();

    await saveDoughRecipe(admin, sourdough.id, {
      yieldKg: "1.8",
      lines: [stock(flour.id, "1000"), doughLine(levain.id, "300")],
    });
    await saveDoughRecipe(admin, levain.id, { yieldKg: "1", lines: [stock(flour.id, "500")] });

    expect(await getDoughRecipe(admin, sourdough.id)).toEqual({
      yieldKg: "1.8",
      lines: [
        { componentKind: "stock_item", componentId: flour.id, name: "Flour", entryUnit: "g", quantity: "1000" },
        { componentKind: "dough", componentId: levain.id, name: "Levain", entryUnit: "g", quantity: "300" },
      ],
    });

    await saveDoughRecipe(admin, sourdough.id, { yieldKg: "1.8", lines: [doughLine(levain.id, "2.5")] });
    expect((await getDoughRecipe(admin, sourdough.id)).lines.map((l) => `${l.name} ${l.quantity} ${l.entryUnit}`)).toEqual([
      "Levain 2.5 g",
    ]);
  });

  it("refuses a Dough in its own Recipe and keeps the Recipe it had", async () => {
    const { admin, flour, levain } = await sourdoughKitchen();
    const before = await saveDoughRecipe(admin, levain.id, { yieldKg: "1", lines: [stock(flour.id, "500")] });

    expect(
      await problemsOf(
        saveDoughRecipe(admin, levain.id, { yieldKg: "1.2", lines: [stock(flour.id, "600"), doughLine(levain.id, "100")] }),
      ),
    ).toEqual(["Levain can't contain itself: Levain → Levain."]);
    expect(await getDoughRecipe(admin, levain.id)).toEqual(before);
  });

  it("refuses levain → sourdough → levain and keeps the Recipe it had", async () => {
    const { admin, flour, levain, sourdough } = await sourdoughKitchen();
    await saveDoughRecipe(admin, sourdough.id, { yieldKg: "2", lines: [doughLine(levain.id, "300")] });
    const before = await saveDoughRecipe(admin, levain.id, { yieldKg: "1", lines: [stock(flour.id, "500")] });

    expect(
      await problemsOf(
        saveDoughRecipe(admin, levain.id, { yieldKg: "1", lines: [stock(flour.id, "500"), doughLine(sourdough.id, "50")] }),
      ),
    ).toEqual(["Levain can't contain itself: Levain → Sourdough → Levain."]);
    expect(await getDoughRecipe(admin, levain.id)).toEqual(before);
  });

  it("refuses starter → levain → sourdough → starter and keeps the Recipe it had", async () => {
    const { admin, flour, levain, sourdough, starter } = await sourdoughKitchen();
    await saveDoughRecipe(admin, levain.id, { yieldKg: "1", lines: [doughLine(starter.id, "100")] });
    await saveDoughRecipe(admin, sourdough.id, { yieldKg: "2", lines: [doughLine(levain.id, "300")] });
    const before = await saveDoughRecipe(admin, starter.id, { yieldKg: "0.5", lines: [stock(flour.id, "250")] });

    expect(
      await problemsOf(saveDoughRecipe(admin, starter.id, { yieldKg: "0.5", lines: [doughLine(sourdough.id, "10")] })),
    ).toEqual(["Starter can't contain itself: Starter → Sourdough → Levain → Starter."]);
    expect(await getDoughRecipe(admin, starter.id)).toEqual(before);
  });

  it("allows the same Dough reached by two paths, which is not a cycle", async () => {
    const { admin, flour, levain, sourdough, starter } = await sourdoughKitchen();
    await saveDoughRecipe(admin, starter.id, { yieldKg: "0.5", lines: [stock(flour.id, "250")] });
    await saveDoughRecipe(admin, levain.id, { yieldKg: "1", lines: [doughLine(starter.id, "100")] });

    const saved = await saveDoughRecipe(admin, sourdough.id, {
      yieldKg: "2",
      lines: [doughLine(levain.id, "300"), doughLine(starter.id, "20")],
    });
    expect(saved.lines.map((l) => l.name)).toEqual(["Levain", "Starter"]);
  });

  it("refuses an inactive Dough and saves nothing", async () => {
    const { admin, flour, levain, sourdough } = await sourdoughKitchen();
    await deactivateDough(admin, levain.id);

    expect(
      await problemsOf(
        saveDoughRecipe(admin, sourdough.id, { yieldKg: "2", lines: [stock(flour.id, "1000"), doughLine(levain.id, "300")] }),
      ),
    ).toEqual(["Levain is inactive and can't be added to a Recipe."]);
    expect((await getDoughRecipe(admin, sourdough.id)).lines).toEqual([]);
  });

  it("refuses to deactivate a Dough used in Dough Recipes, naming them, and allows it once the lines are removed", async () => {
    const { admin, flour, levain, sourdough, starter } = await sourdoughKitchen();
    await saveDoughRecipe(admin, sourdough.id, { yieldKg: "2", lines: [doughLine(levain.id, "300")] });
    await saveDoughRecipe(admin, starter.id, { yieldKg: "0.5", lines: [stock(flour.id, "100"), doughLine(levain.id, "50")] });

    await expect(deactivateDough(admin, levain.id)).rejects.toThrow(
      new ValidationError("Levain is used in the Recipes of Sourdough and Starter. Remove it from them before deactivating it."),
    );
    expect(await getDough(admin, levain.id)).toMatchObject({ active: true });

    await saveDoughRecipe(admin, sourdough.id, { yieldKg: "2", lines: [stock(flour.id, "1000")] });
    await saveDoughRecipe(admin, starter.id, { yieldKg: "0.5", lines: [stock(flour.id, "100")] });
    expect(await deactivateDough(admin, levain.id)).toMatchObject({ active: false });
  });

  it("Organization B can't use A's Doughs in its own Recipes, and A's Recipes are untouched", async () => {
    const { admin: ctxA, levain, sourdough } = await sourdoughKitchen();
    const savedA = await saveDoughRecipe(ctxA, sourdough.id, { yieldKg: "2", lines: [doughLine(levain.id, "300")] });
    const b = await createOrganizationWithAdmin({
      name: "Bakery B",
      slug: "bakery-b",
      timezone: "Australia/Perth",
      admin: { name: "Bob", email: "bob@b.test", password: "password-b-123" },
    });
    const ctxB: RequestContext = { ...b, role: "org_admin" };
    const rye = await createDough(ctxB, { name: "Rye", yieldKg: "1" });

    await expect(saveDoughRecipe(ctxB, rye.id, { yieldKg: "1", lines: [doughLine(levain.id, "300")] })).rejects.toThrow(
      NotFoundError,
    );
    await expect(saveDoughRecipe(ctxA, sourdough.id, { yieldKg: "2", lines: [doughLine(rye.id, "300")] })).rejects.toThrow(
      NotFoundError,
    );
    expect((await listRecipeComponents(ctxB)).map((c) => c.name)).toEqual(["Rye"]);
    expect(await whereUsed(ctxB, { componentKind: "dough", componentId: levain.id })).toEqual({ doughs: [], products: [] });

    expect((await getDoughRecipe(ctxB, rye.id)).lines).toEqual([]);
    expect(await getDoughRecipe(ctxA, sourdough.id)).toEqual(savedA);
  });

  it("offers active Stock Items and active Doughs by name, leaving out the Dough being edited", async () => {
    const { admin, flour, levain, sourdough, starter } = await sourdoughKitchen();
    await deactivateDough(admin, starter.id);

    expect(await listRecipeComponents(admin, { forDoughId: sourdough.id })).toEqual([
      { componentKind: "stock_item", componentId: flour.id, name: "Flour", entryUnit: "g" },
      { componentKind: "dough", componentId: levain.id, name: "Levain", entryUnit: "g" },
    ]);
    expect((await listRecipeComponents(admin)).map((c) => c.name)).toEqual(["Flour", "Levain", "Sourdough"]);
  });

  it("lists a loop together with the other problems in the same save", async () => {
    const { admin, levain, sourdough } = await sourdoughKitchen();
    await saveDoughRecipe(admin, sourdough.id, { yieldKg: "2", lines: [doughLine(levain.id, "300")] });

    expect(
      await problemsOf(saveDoughRecipe(admin, levain.id, { yieldKg: "-1", lines: [doughLine(sourdough.id, "0.05")] })),
    ).toEqual([
      "A Dough's yield is a weight in kg greater than 0, with at most 3 decimals.",
      "Sourdough: the quantity is a number of g greater than 0, with at most 1 decimal.",
      "Levain can't contain itself: Levain → Sourdough → Levain.",
    ]);
  });
});

describe("recipes: a deactivation racing a Recipe save", () => {
  it("waits for a save in progress and then refuses, naming the Recipe that now uses the Stock Item", async () => {
    const { admin, flour, dough } = await croissantKitchen();
    let commit!: () => void;
    const committed = new Promise<void>((resolve) => (commit = resolve));
    let locked!: () => void;
    const saving = new Promise<void>((resolve) => (locked = resolve));

    // A save that has passed its checks under the lock but not yet committed.
    const save = getDb().transaction(async (tx) => {
      await lockRecipeGraph(tx, admin);
      await replaceLines(tx, admin, { doughId: dough.id }, [
        { componentKind: "stock_item", componentId: flour.id, quantity: "1" },
      ]);
      locked();
      await committed;
    });
    await saving;

    const deactivation = deactivateStockItem(admin, flour.id).then(
      () => null,
      (e: unknown) => e,
    );
    await untilSomeoneWaitsForTheLock();
    commit();
    await save;

    expect(await deactivation).toEqual(
      new ValidationError("Flour is used in the Recipes of Croissant dough. Remove it from them before deactivating it."),
    );
  });
});

/** Resolves once another connection to this database is blocked on an advisory lock. */
async function untilSomeoneWaitsForTheLock() {
  for (;;) {
    const rows = await getDb().execute(
      sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and wait_event = 'advisory'`,
    );
    if (rows.length > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
