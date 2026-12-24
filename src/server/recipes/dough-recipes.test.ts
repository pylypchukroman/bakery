import { describe, expect, it } from "vitest";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { createOrganizationWithAdmin } from "../organizations";
import type { RequestContext } from "../request-context";
import { createStockItem, deactivateStockItem } from "../stock";
import { createDough, getDoughRecipe, listRecipeComponents, saveDoughRecipe, whereUsed } from ".";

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
    const { admin, flour, butter, milk, eggs } = await croissantKitchen();
    await deactivateStockItem(admin, butter.id);

    expect(await listRecipeComponents(admin)).toEqual([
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
