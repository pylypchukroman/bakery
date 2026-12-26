import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { getDb } from "../db/client";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { createOrganizationWithAdmin } from "../organizations";
import type { RequestContext } from "../request-context";
import { createStockItem, deactivateStockItem } from "../stock";
import { createProduct } from "../catalog";
import { getProductRecipe, listPreps, saveProductRecipe } from ".";
import { createPrep, deactivatePrep, deletePrep, getPrep, getPrepRecipe, listRecipeComponents, savePrepRecipe, whereUsed } from ".";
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
  const prep = await createPrep(admin, { name: "Croissant dough", type: "dough", yieldQuantity: "2", yieldUnit: "kg" });
  return { admin, flour, butter, milk, eggs, prep };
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

describe("recipes: Prep Recipes", () => {
  it("saves a batch in g, ml and each with its yield, and reads it back exactly as entered", async () => {
    const { admin, flour, butter, milk, eggs, prep } = await croissantKitchen();

    await savePrepRecipe(admin, prep.id, {
      yieldQuantity: "2.4",
      lines: [stock(flour.id, "1000"), stock(butter.id, "600"), stock(milk.id, "500"), stock(eggs.id, "4")],
    });

    expect(await getPrepRecipe(admin, prep.id)).toEqual({
      yieldQuantity: "2.4",
      lines: [
        { componentKind: "stock_item", componentId: flour.id, name: "Flour", entryUnit: "g", quantity: "1000" },
        { componentKind: "stock_item", componentId: butter.id, name: "Butter", entryUnit: "g", quantity: "600" },
        { componentKind: "stock_item", componentId: milk.id, name: "Milk", entryUnit: "ml", quantity: "500" },
        { componentKind: "stock_item", componentId: eggs.id, name: "Eggs", entryUnit: "each", quantity: "4" },
      ],
    });
  });

  it("keeps small quantities exact: 2.5 g, 0.1 g, 12.5 ml and half an egg read back as typed", async () => {
    const { admin, flour, milk, eggs, prep } = await croissantKitchen();

    const saved = await savePrepRecipe(admin, prep.id, {
      yieldQuantity: "0.05",
      lines: [stock(flour.id, "2.5"), stock(milk.id, "12.5"), stock(eggs.id, "0.5")],
    });
    expect(saved.lines.map((l) => `${l.quantity} ${l.entryUnit}`)).toEqual(["2.5 g", "12.5 ml", "0.5 each"]);

    await savePrepRecipe(admin, prep.id, { yieldQuantity: "0.05", lines: [stock(flour.id, "0.1"), stock(eggs.id, "2.25")] });
    expect((await getPrepRecipe(admin, prep.id)).lines.map((l) => `${l.quantity} ${l.entryUnit}`)).toEqual([
      "0.1 g",
      "2.25 each",
    ]);
  });

  it("refuses over-precise, zero, negative and non-numeric quantities, a bad yield and duplicates, listing every problem and saving nothing", async () => {
    const { admin, flour, butter, milk, eggs, prep } = await croissantKitchen();
    const before = await savePrepRecipe(admin, prep.id, { yieldQuantity: "2.4", lines: [stock(flour.id, "1000")] });

    const problems = await problemsOf(
      savePrepRecipe(admin, prep.id, {
        yieldQuantity: "0",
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
      "A Prep's yield is a weight in kg greater than 0, with at most 3 decimals.",
      "Flour: the quantity is a number of g greater than 0, with at most 1 decimal.",
      "Butter: the quantity is a number of g greater than 0, with at most 1 decimal.",
      "Milk: the quantity is a number of ml greater than 0, with at most 1 decimal.",
      "Eggs: the quantity is a number greater than 0, with at most 2 decimals.",
      "Flour appears more than once; give it one line.",
    ]);
    expect(await getPrepRecipe(admin, prep.id)).toEqual(before);
  });

  it.each(["abc", "", " ", "1,5", "1e3", "0.00"])("refuses the quantity %j", async (quantity) => {
    const { admin, flour, prep } = await croissantKitchen();

    expect(await problemsOf(savePrepRecipe(admin, prep.id, { yieldQuantity: "2", lines: [stock(flour.id, quantity)] }))).toEqual([
      "Flour: the quantity is a number of g greater than 0, with at most 1 decimal.",
    ]);
    expect((await getPrepRecipe(admin, prep.id)).lines).toEqual([]);
  });

  it("refuses an inactive Stock Item and saves nothing", async () => {
    const { admin, flour, butter, prep } = await croissantKitchen();
    await deactivateStockItem(admin, butter.id);

    expect(
      await problemsOf(
        savePrepRecipe(admin, prep.id, { yieldQuantity: "2", lines: [stock(flour.id, "1000"), stock(butter.id, "600")] }),
      ),
    ).toEqual(["Butter is inactive and can't be added to a Recipe."]);
    expect((await getPrepRecipe(admin, prep.id)).lines).toEqual([]);
  });

  it("a new Prep has no Recipe yet, and a saved Recipe can be cleared, keeping the yield", async () => {
    const { admin, flour, eggs, prep } = await croissantKitchen();
    expect(await getPrepRecipe(admin, prep.id)).toEqual({ yieldQuantity: "2", lines: [] });

    await savePrepRecipe(admin, prep.id, { yieldQuantity: "2.4", lines: [stock(flour.id, "1000"), stock(eggs.id, "4")] });
    expect(await savePrepRecipe(admin, prep.id, { yieldQuantity: "2.4", lines: [] })).toEqual({ yieldQuantity: "2.4", lines: [] });
    expect(await getPrepRecipe(admin, prep.id)).toEqual({ yieldQuantity: "2.4", lines: [] });
  });
});

describe("recipes: components for a Recipe", () => {
  it("offers the active Stock Items by name, each with its entry unit", async () => {
    const { admin, flour, butter, milk, eggs, prep } = await croissantKitchen();
    await deactivateStockItem(admin, butter.id);

    expect(await listRecipeComponents(admin, { forPrepId: prep.id })).toEqual([
      { componentKind: "stock_item", componentId: eggs.id, name: "Eggs", entryUnit: "each" },
      { componentKind: "stock_item", componentId: flour.id, name: "Flour", entryUnit: "g" },
      { componentKind: "stock_item", componentId: milk.id, name: "Milk", entryUnit: "ml" },
    ]);
  });
});

describe("recipes: Prep Recipe access by role", () => {
  it("production can read a Prep Recipe but not save one", async () => {
    const { admin, flour, prep } = await croissantKitchen();
    const saved = await savePrepRecipe(admin, prep.id, { yieldQuantity: "2.4", lines: [stock(flour.id, "1000")] });
    const production: RequestContext = { ...admin, role: "production" };

    expect(await getPrepRecipe(production, prep.id)).toEqual(saved);
    await expect(savePrepRecipe(production, prep.id, { yieldQuantity: "2.4", lines: [] })).rejects.toThrow(ForbiddenError);
    expect(await getPrepRecipe(admin, prep.id)).toEqual(saved);
  });

  it("baker is refused on reading and saving", async () => {
    const { admin, flour, prep } = await croissantKitchen();
    const baker: RequestContext = { ...admin, role: "baker" };

    await expect(getPrepRecipe(baker, prep.id)).rejects.toThrow(ForbiddenError);
    await expect(savePrepRecipe(baker, prep.id, { yieldQuantity: "2", lines: [stock(flour.id, "1")] })).rejects.toThrow(
      ForbiddenError,
    );
    await expect(listRecipeComponents(baker)).rejects.toThrow(ForbiddenError);
    await expect(whereUsed(baker, { componentKind: "stock_item", componentId: flour.id })).rejects.toThrow(ForbiddenError);
    expect((await getPrepRecipe(admin, prep.id)).lines).toEqual([]);
  });
});

describe("recipes: Prep Recipe tenant isolation", () => {
  it("Organization B can't read or save A's Recipes, or use A's Stock Items in its own", async () => {
    const { admin: ctxA, flour, prep } = await croissantKitchen();
    const saved = await savePrepRecipe(ctxA, prep.id, { yieldQuantity: "2.4", lines: [stock(flour.id, "1000")] });
    const b = await createOrganizationWithAdmin({
      name: "Bakery B",
      slug: "bakery-b",
      timezone: "Australia/Perth",
      admin: { name: "Bob", email: "bob@b.test", password: "password-b-123" },
    });
    const ctxB: RequestContext = { ...b, role: "org_admin" };
    const levain = await createPrep(ctxB, { name: "Levain", type: "dough", yieldQuantity: "1", yieldUnit: "kg" });

    await expect(getPrepRecipe(ctxB, prep.id)).rejects.toThrow(NotFoundError);
    await expect(savePrepRecipe(ctxB, prep.id, { yieldQuantity: "9", lines: [] })).rejects.toThrow(NotFoundError);
    await expect(savePrepRecipe(ctxB, levain.id, { yieldQuantity: "1", lines: [stock(flour.id, "500")] })).rejects.toThrow(
      NotFoundError,
    );
    expect(await whereUsed(ctxB, { componentKind: "stock_item", componentId: flour.id })).toEqual({
      preps: [],
      products: [],
    });

    expect(await getPrepRecipe(ctxA, prep.id)).toEqual(saved);
    expect((await getPrepRecipe(ctxB, levain.id)).lines).toEqual([]);
  });
});

const prepLine = (id: string, quantity: string) => ({ componentKind: "prep" as const, componentId: id, quantity });

/** Flour, and three Preps with no Recipes: Levain, Sourdough and Starter. */
async function sourdoughKitchen() {
  const admin = await bakery();
  const flour = await createStockItem(admin, { name: "Flour", kind: "ingredient", unit: "kg" });
  const levain = await createPrep(admin, { name: "Levain", type: "dough", yieldQuantity: "1", yieldUnit: "kg" });
  const sourdough = await createPrep(admin, { name: "Sourdough", type: "dough", yieldQuantity: "2", yieldUnit: "kg" });
  const starter = await createPrep(admin, { name: "Starter", type: "dough", yieldQuantity: "0.5", yieldUnit: "kg" });
  return { admin, flour, levain, sourdough, starter };
}

describe("recipes: nested Preps", () => {
  it("saves a Prep line in g next to Stock Item lines and reads it back exactly as entered", async () => {
    const { admin, flour, levain, sourdough } = await sourdoughKitchen();

    await savePrepRecipe(admin, sourdough.id, {
      yieldQuantity: "1.8",
      lines: [stock(flour.id, "1000"), prepLine(levain.id, "300")],
    });
    await savePrepRecipe(admin, levain.id, { yieldQuantity: "1", lines: [stock(flour.id, "500")] });

    expect(await getPrepRecipe(admin, sourdough.id)).toEqual({
      yieldQuantity: "1.8",
      lines: [
        { componentKind: "stock_item", componentId: flour.id, name: "Flour", entryUnit: "g", quantity: "1000" },
        { componentKind: "prep", componentId: levain.id, name: "Levain", entryUnit: "g", quantity: "300" },
      ],
    });

    await savePrepRecipe(admin, sourdough.id, { yieldQuantity: "1.8", lines: [prepLine(levain.id, "2.5")] });
    expect((await getPrepRecipe(admin, sourdough.id)).lines.map((l) => `${l.name} ${l.quantity} ${l.entryUnit}`)).toEqual([
      "Levain 2.5 g",
    ]);
  });

  it("refuses a Prep in its own Recipe and keeps the Recipe it had", async () => {
    const { admin, flour, levain } = await sourdoughKitchen();
    const before = await savePrepRecipe(admin, levain.id, { yieldQuantity: "1", lines: [stock(flour.id, "500")] });

    expect(
      await problemsOf(
        savePrepRecipe(admin, levain.id, { yieldQuantity: "1.2", lines: [stock(flour.id, "600"), prepLine(levain.id, "100")] }),
      ),
    ).toEqual(["Levain can't contain itself: Levain → Levain."]);
    expect(await getPrepRecipe(admin, levain.id)).toEqual(before);
  });

  it("refuses levain → sourdough → levain and keeps the Recipe it had", async () => {
    const { admin, flour, levain, sourdough } = await sourdoughKitchen();
    await savePrepRecipe(admin, sourdough.id, { yieldQuantity: "2", lines: [prepLine(levain.id, "300")] });
    const before = await savePrepRecipe(admin, levain.id, { yieldQuantity: "1", lines: [stock(flour.id, "500")] });

    expect(
      await problemsOf(
        savePrepRecipe(admin, levain.id, { yieldQuantity: "1", lines: [stock(flour.id, "500"), prepLine(sourdough.id, "50")] }),
      ),
    ).toEqual(["Levain can't contain itself: Levain → Sourdough → Levain."]);
    expect(await getPrepRecipe(admin, levain.id)).toEqual(before);
  });

  it("refuses starter → levain → sourdough → starter and keeps the Recipe it had", async () => {
    const { admin, flour, levain, sourdough, starter } = await sourdoughKitchen();
    await savePrepRecipe(admin, levain.id, { yieldQuantity: "1", lines: [prepLine(starter.id, "100")] });
    await savePrepRecipe(admin, sourdough.id, { yieldQuantity: "2", lines: [prepLine(levain.id, "300")] });
    const before = await savePrepRecipe(admin, starter.id, { yieldQuantity: "0.5", lines: [stock(flour.id, "250")] });

    expect(
      await problemsOf(savePrepRecipe(admin, starter.id, { yieldQuantity: "0.5", lines: [prepLine(sourdough.id, "10")] })),
    ).toEqual(["Starter can't contain itself: Starter → Sourdough → Levain → Starter."]);
    expect(await getPrepRecipe(admin, starter.id)).toEqual(before);
  });

  it("allows the same Prep reached by two paths, which is not a cycle", async () => {
    const { admin, flour, levain, sourdough, starter } = await sourdoughKitchen();
    await savePrepRecipe(admin, starter.id, { yieldQuantity: "0.5", lines: [stock(flour.id, "250")] });
    await savePrepRecipe(admin, levain.id, { yieldQuantity: "1", lines: [prepLine(starter.id, "100")] });

    const saved = await savePrepRecipe(admin, sourdough.id, {
      yieldQuantity: "2",
      lines: [prepLine(levain.id, "300"), prepLine(starter.id, "20")],
    });
    expect(saved.lines.map((l) => l.name)).toEqual(["Levain", "Starter"]);
  });

  it("any type of Prep may contain any other: a Filling holds a Cream and a Glaze, and a loop is still refused", async () => {
    const admin = await bakery();
    const cream = await createPrep(admin, { name: "Pastry cream", type: "cream", yieldQuantity: "1", yieldUnit: "kg" });
    const glaze = await createPrep(admin, { name: "Apricot glaze", type: "glaze", yieldQuantity: "0.5", yieldUnit: "kg" });
    const filling = await createPrep(admin, { name: "Fruit filling", type: "filling", yieldQuantity: "2", yieldUnit: "kg" });

    const saved = await savePrepRecipe(admin, filling.id, {
      yieldQuantity: "2",
      lines: [prepLine(cream.id, "800"), prepLine(glaze.id, "200")],
    });
    expect(saved.lines.map((l) => `${l.name} ${l.quantity} ${l.entryUnit}`)).toEqual(["Pastry cream 800 g", "Apricot glaze 200 g"]);

    expect(
      await problemsOf(savePrepRecipe(admin, glaze.id, { yieldQuantity: "0.5", lines: [prepLine(filling.id, "10")] })),
    ).toEqual(["Apricot glaze can't contain itself: Apricot glaze → Fruit filling → Apricot glaze."]);
    expect((await getPrepRecipe(admin, glaze.id)).lines).toEqual([]);
  });

  it("refuses an inactive Prep and saves nothing", async () => {
    const { admin, flour, levain, sourdough } = await sourdoughKitchen();
    await deactivatePrep(admin, levain.id);

    expect(
      await problemsOf(
        savePrepRecipe(admin, sourdough.id, { yieldQuantity: "2", lines: [stock(flour.id, "1000"), prepLine(levain.id, "300")] }),
      ),
    ).toEqual(["Levain is inactive and can't be added to a Recipe."]);
    expect((await getPrepRecipe(admin, sourdough.id)).lines).toEqual([]);
  });

  it("refuses to deactivate a Prep used in Prep Recipes, naming them, and allows it once the lines are removed", async () => {
    const { admin, flour, levain, sourdough, starter } = await sourdoughKitchen();
    await savePrepRecipe(admin, sourdough.id, { yieldQuantity: "2", lines: [prepLine(levain.id, "300")] });
    await savePrepRecipe(admin, starter.id, { yieldQuantity: "0.5", lines: [stock(flour.id, "100"), prepLine(levain.id, "50")] });

    await expect(deactivatePrep(admin, levain.id)).rejects.toThrow(
      new ValidationError("Levain is used in the Recipes of Sourdough and Starter. Remove it from them before deactivating it."),
    );
    expect(await getPrep(admin, levain.id)).toMatchObject({ active: true });

    await savePrepRecipe(admin, sourdough.id, { yieldQuantity: "2", lines: [stock(flour.id, "1000")] });
    await savePrepRecipe(admin, starter.id, { yieldQuantity: "0.5", lines: [stock(flour.id, "100")] });
    expect(await deactivatePrep(admin, levain.id)).toMatchObject({ active: false });
  });

  it("Organization B can't use A's Preps in its own Recipes, and A's Recipes are untouched", async () => {
    const { admin: ctxA, levain, sourdough } = await sourdoughKitchen();
    const savedA = await savePrepRecipe(ctxA, sourdough.id, { yieldQuantity: "2", lines: [prepLine(levain.id, "300")] });
    const b = await createOrganizationWithAdmin({
      name: "Bakery B",
      slug: "bakery-b",
      timezone: "Australia/Perth",
      admin: { name: "Bob", email: "bob@b.test", password: "password-b-123" },
    });
    const ctxB: RequestContext = { ...b, role: "org_admin" };
    const rye = await createPrep(ctxB, { name: "Rye", type: "dough", yieldQuantity: "1", yieldUnit: "kg" });

    await expect(savePrepRecipe(ctxB, rye.id, { yieldQuantity: "1", lines: [prepLine(levain.id, "300")] })).rejects.toThrow(
      NotFoundError,
    );
    await expect(savePrepRecipe(ctxA, sourdough.id, { yieldQuantity: "2", lines: [prepLine(rye.id, "300")] })).rejects.toThrow(
      NotFoundError,
    );
    expect((await listRecipeComponents(ctxB)).map((c) => c.name)).toEqual(["Rye"]);
    expect(await whereUsed(ctxB, { componentKind: "prep", componentId: levain.id })).toEqual({ preps: [], products: [] });

    expect((await getPrepRecipe(ctxB, rye.id)).lines).toEqual([]);
    expect(await getPrepRecipe(ctxA, sourdough.id)).toEqual(savedA);
  });

  it("offers active Stock Items and active Preps by name, leaving out the Prep being edited", async () => {
    const { admin, flour, levain, sourdough, starter } = await sourdoughKitchen();
    await deactivatePrep(admin, starter.id);

    expect(await listRecipeComponents(admin, { forPrepId: sourdough.id })).toEqual([
      { componentKind: "stock_item", componentId: flour.id, name: "Flour", entryUnit: "g" },
      { componentKind: "prep", componentId: levain.id, name: "Levain", entryUnit: "g" },
    ]);
    expect((await listRecipeComponents(admin)).map((c) => c.name)).toEqual(["Flour", "Levain", "Sourdough"]);
  });

  it("lists a loop together with the other problems in the same save", async () => {
    const { admin, levain, sourdough } = await sourdoughKitchen();
    await savePrepRecipe(admin, sourdough.id, { yieldQuantity: "2", lines: [prepLine(levain.id, "300")] });

    expect(
      await problemsOf(savePrepRecipe(admin, levain.id, { yieldQuantity: "-1", lines: [prepLine(sourdough.id, "0.05")] })),
    ).toEqual([
      "A Prep's yield is a weight in kg greater than 0, with at most 3 decimals.",
      "Sourdough: the quantity is a number of g greater than 0, with at most 1 decimal.",
      "Levain can't contain itself: Levain → Sourdough → Levain.",
    ]);
  });
});

describe("recipes: a deactivation racing a Recipe save", () => {
  it("waits for a save in progress and then refuses, naming the Recipe that now uses the Stock Item", async () => {
    const { admin, flour, prep } = await croissantKitchen();
    let commit!: () => void;
    const committed = new Promise<void>((resolve) => (commit = resolve));
    let locked!: () => void;
    const saving = new Promise<void>((resolve) => (locked = resolve));

    // A save that has passed its checks under the lock but not yet committed.
    const save = getDb().transaction(async (tx) => {
      await lockRecipeGraph(tx, admin);
      await replaceLines(tx, admin, { prepId: prep.id }, [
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

describe("recipes: deleting a Prep", () => {
  it("deletes an unused Prep and its own Recipe lines for good", async () => {
    const { admin, flour, levain, sourdough } = await sourdoughKitchen();
    await savePrepRecipe(admin, levain.id, { yieldQuantity: "1", lines: [stock(flour.id, "500")] });
    await savePrepRecipe(admin, sourdough.id, { yieldQuantity: "2", lines: [prepLine(levain.id, "300")] });
    await savePrepRecipe(admin, sourdough.id, { yieldQuantity: "2", lines: [stock(flour.id, "1000")] });

    await deletePrep(admin, levain.id);

    expect((await listPreps(admin)).map((p) => p.name)).not.toContain("Levain");
    await expect(getPrep(admin, levain.id)).rejects.toThrow(NotFoundError);
    await expect(getPrepRecipe(admin, levain.id)).rejects.toThrow(NotFoundError);
    expect((await getPrepRecipe(admin, sourdough.id)).lines).toHaveLength(1);
  });

  it("refuses while a Prep or Product Recipe uses it, naming them, and deletes nothing", async () => {
    const { admin, levain, sourdough } = await sourdoughKitchen();
    const toast = await createProduct(admin, { name: "Levain toast" });
    await savePrepRecipe(admin, sourdough.id, { yieldQuantity: "2", lines: [prepLine(levain.id, "300")] });
    await saveProductRecipe(admin, toast.id, { lines: [prepLine(levain.id, "20")] });

    await expect(deletePrep(admin, levain.id)).rejects.toThrow(
      new ValidationError("Levain is used in the Recipes of Sourdough and Levain toast. Remove it from them before deleting it."),
    );
    expect(await getPrep(admin, levain.id)).toMatchObject({ name: "Levain" });
    expect((await getProductRecipe(admin, toast.id)).lines).toHaveLength(1);
  });

  it("only an org_admin can delete, and another Organization's Prep reads as not found", async () => {
    const { admin, levain } = await sourdoughKitchen();
    const production: RequestContext = { ...admin, role: "production" };
    await expect(deletePrep(production, levain.id)).rejects.toThrow(ForbiddenError);

    const other = await createOrganizationWithAdmin({
      name: "Bakery B",
      slug: "bakery-b",
      timezone: "Australia/Perth",
      admin: { name: "Bob", email: "bob@b.test", password: "password-b-123" },
    });
    await expect(deletePrep({ ...other, role: "org_admin" }, levain.id)).rejects.toThrow(NotFoundError);
    expect(await getPrep(admin, levain.id)).toMatchObject({ name: "Levain" });
  });
});
