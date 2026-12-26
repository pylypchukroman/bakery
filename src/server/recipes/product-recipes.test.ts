import { describe, expect, it } from "vitest";
import { createProduct } from "../catalog";
import { createOrganizationWithAdmin } from "../organizations";
import type { RequestContext } from "../request-context";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { createStockItem, deactivateStockItem, getStockItem } from "../stock";
import {
  createPrep,
  deactivatePrep,
  getPrep,
  getProductRecipe,
  listRecipeComponents,
  savePrepRecipe,
  saveProductRecipe,
  whereUsed,
} from ".";

async function bakery(): Promise<RequestContext> {
  const a = await createOrganizationWithAdmin({
    name: "Bakery A",
    slug: "bakery-a",
    timezone: "Australia/Sydney",
    admin: { name: "Alice", email: "alice@a.test", password: "password-a-123" },
  });
  return { ...a, role: "org_admin" };
}

/** A Croissant with no Recipe yet; Croissant dough; butter in kg, glaze syrup in l, bags and eggs each. */
async function croissantCounter() {
  const admin = await bakery();
  const croissant = await createProduct(admin, { name: "Croissant" });
  const prep = await createPrep(admin, { name: "Croissant dough", type: "dough", yieldQuantity: "2.4", yieldUnit: "kg" });
  const butter = await createStockItem(admin, { name: "Butter", kind: "ingredient", unit: "kg" });
  const syrup = await createStockItem(admin, { name: "Syrup", kind: "ingredient", unit: "l" });
  const bag = await createStockItem(admin, { name: "Bag", kind: "packaging", unit: "each" });
  const eggs = await createStockItem(admin, { name: "Eggs", kind: "ingredient", unit: "each" });
  return { admin, croissant, prep, butter, syrup, bag, eggs };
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
const prepLine = (id: string, quantity: string) => ({ componentKind: "prep" as const, componentId: id, quantity });

describe("recipes: Product Recipes", () => {
  it("saves one unit's Recipe with a Prep in g and Stock Items in g, ml and each, and reads it back as entered", async () => {
    const { admin, croissant, prep, butter, syrup, bag } = await croissantCounter();

    const saved = await saveProductRecipe(admin, croissant.id, {
      lines: [prepLine(prep.id, "80"), stock(butter.id, "2.5"), stock(syrup.id, "12.5"), stock(bag.id, "1")],
    });

    const expected = {
      lines: [
        { componentKind: "prep", componentId: prep.id, name: "Croissant dough", entryUnit: "g", quantity: "80" },
        { componentKind: "stock_item", componentId: butter.id, name: "Butter", entryUnit: "g", quantity: "2.5" },
        { componentKind: "stock_item", componentId: syrup.id, name: "Syrup", entryUnit: "ml", quantity: "12.5" },
        { componentKind: "stock_item", componentId: bag.id, name: "Bag", entryUnit: "each", quantity: "1" },
      ],
    };
    expect(saved).toEqual(expected);
    expect(await getProductRecipe(admin, croissant.id)).toEqual(expected);
  });

  it("refuses over-precise, zero, negative and non-numeric quantities and duplicates, listing every problem and saving nothing", async () => {
    const { admin, croissant, prep, butter, syrup, bag, eggs } = await croissantCounter();
    const before = await saveProductRecipe(admin, croissant.id, { lines: [prepLine(prep.id, "80"), stock(bag.id, "1")] });

    const problems = await problemsOf(
      saveProductRecipe(admin, croissant.id, {
        lines: [
          prepLine(prep.id, "80.25"),
          stock(butter.id, "0"),
          stock(syrup.id, "-5"),
          stock(eggs.id, "abc"),
          stock(bag.id, "1.005"),
          prepLine(prep.id, "90"),
        ],
      }),
    );
    expect(problems).toEqual([
      "Croissant dough: the quantity is a number of g greater than 0, with at most 1 decimal.",
      "Butter: the quantity is a number of g greater than 0, with at most 1 decimal.",
      "Syrup: the quantity is a number of ml greater than 0, with at most 1 decimal.",
      "Eggs: the quantity is a number greater than 0, with at most 2 decimals.",
      "Bag: the quantity is a number greater than 0, with at most 2 decimals.",
      "Croissant dough appears more than once; give it one line.",
    ]);
    expect(await getProductRecipe(admin, croissant.id)).toEqual(before);
  });

  it("refuses an inactive Stock Item or Prep and saves nothing", async () => {
    const { admin, croissant, prep, butter, bag } = await croissantCounter();
    await deactivateStockItem(admin, bag.id);
    await deactivatePrep(admin, prep.id);

    expect(
      await problemsOf(
        saveProductRecipe(admin, croissant.id, {
          lines: [prepLine(prep.id, "80"), stock(butter.id, "5"), stock(bag.id, "1")],
        }),
      ),
    ).toEqual([
      "Croissant dough is inactive and can't be added to a Recipe.",
      "Bag is inactive and can't be added to a Recipe.",
    ]);
    expect((await getProductRecipe(admin, croissant.id)).lines).toEqual([]);
  });

  it("a new Product has no Recipe yet, and a saved Recipe can be changed and cleared", async () => {
    const { admin, croissant, prep, butter, bag } = await croissantCounter();
    expect(await getProductRecipe(admin, croissant.id)).toEqual({ lines: [] });

    await saveProductRecipe(admin, croissant.id, { lines: [prepLine(prep.id, "80"), stock(bag.id, "1")] });
    expect(
      (await saveProductRecipe(admin, croissant.id, { lines: [stock(butter.id, "10"), prepLine(prep.id, "85.5")] })).lines.map(
        (l) => `${l.name} ${l.quantity} ${l.entryUnit}`,
      ),
    ).toEqual(["Butter 10 g", "Croissant dough 85.5 g"]);
    expect(await saveProductRecipe(admin, croissant.id, { lines: [] })).toEqual({ lines: [] });
    expect(await getProductRecipe(admin, croissant.id)).toEqual({ lines: [] });
  });
});

describe("recipes: deactivating a component used in a Product Recipe", () => {
  it("refuses to deactivate a Stock Item, naming the Preps and then the Products that use it, and allows it once removed", async () => {
    const { admin, croissant, prep, butter, bag } = await croissantCounter();
    const painAuChocolat = await createProduct(admin, { name: "Pain au chocolat" });
    await savePrepRecipe(admin, prep.id, { yieldQuantity: "2.4", lines: [stock(butter.id, "600")] });
    await saveProductRecipe(admin, painAuChocolat.id, { lines: [stock(butter.id, "5"), stock(bag.id, "1")] });
    await saveProductRecipe(admin, croissant.id, { lines: [prepLine(prep.id, "80"), stock(butter.id, "2.5")] });

    await expect(deactivateStockItem(admin, butter.id)).rejects.toThrow(
      new ValidationError(
        "Butter is used in the Recipes of Croissant dough, Croissant and Pain au chocolat. Remove it from them before deactivating it.",
      ),
    );
    await expect(deactivateStockItem(admin, bag.id)).rejects.toThrow(
      new ValidationError("Bag is used in the Recipes of Pain au chocolat. Remove it from them before deactivating it."),
    );

    await savePrepRecipe(admin, prep.id, { yieldQuantity: "2.4", lines: [] });
    await saveProductRecipe(admin, croissant.id, { lines: [prepLine(prep.id, "80")] });
    await saveProductRecipe(admin, painAuChocolat.id, { lines: [] });
    expect((await deactivateStockItem(admin, butter.id)).active).toBe(false);
    expect((await getStockItem(admin, bag.id)).active).toBe(true);
  });

  it("refuses to deactivate a Prep used in Product Recipes, naming the Products, and allows it once removed", async () => {
    const { admin, croissant, prep, bag } = await croissantCounter();
    const twiceBaked = await createProduct(admin, { name: "Almond croissant" });
    await saveProductRecipe(admin, croissant.id, { lines: [prepLine(prep.id, "80"), stock(bag.id, "1")] });
    await saveProductRecipe(admin, twiceBaked.id, { lines: [prepLine(prep.id, "80")] });

    await expect(deactivatePrep(admin, prep.id)).rejects.toThrow(
      new ValidationError(
        "Croissant dough is used in the Recipes of Almond croissant and Croissant. Remove it from them before deactivating it.",
      ),
    );
    expect((await getPrep(admin, prep.id)).active).toBe(true);

    await saveProductRecipe(admin, croissant.id, { lines: [stock(bag.id, "1")] });
    await saveProductRecipe(admin, twiceBaked.id, { lines: [] });
    expect((await deactivatePrep(admin, prep.id)).active).toBe(false);
  });
});

describe("recipes: Preps yielding litres and pieces", () => {
  /** Caramel sauce yields 3 l; tart shells come 24 to a batch. */
  async function tartCounter() {
    const { admin, croissant, prep } = await croissantCounter();
    const sauce = await createPrep(admin, { name: "Caramel sauce", type: "dough", yieldQuantity: "3", yieldUnit: "l" });
    const shells = await createPrep(admin, { name: "Tart shells", type: "dough", yieldQuantity: "24", yieldUnit: "each" });
    const tart = await createProduct(admin, { name: "Caramel tart" });
    return { admin, croissant, prep, sauce, shells, tart };
  }

  it("uses an l Prep in ml and an each Prep in each, reading the lines back as entered", async () => {
    const { admin, prep, sauce, shells, tart } = await tartCounter();

    await saveProductRecipe(admin, tart.id, {
      lines: [prepLine(sauce.id, "50"), prepLine(shells.id, "0.5"), prepLine(prep.id, "12.5")],
    });

    expect(await getProductRecipe(admin, tart.id)).toEqual({
      lines: [
        { componentKind: "prep", componentId: sauce.id, name: "Caramel sauce", entryUnit: "ml", quantity: "50" },
        { componentKind: "prep", componentId: shells.id, name: "Tart shells", entryUnit: "each", quantity: "0.5" },
        { componentKind: "prep", componentId: prep.id, name: "Croissant dough", entryUnit: "g", quantity: "12.5" },
      ],
    });
  });

  it("refuses an each Prep line with 3 decimals and an ml line with 2, saying how to fix them, and saves nothing", async () => {
    const { admin, sauce, shells, tart } = await tartCounter();

    expect(
      await problemsOf(
        saveProductRecipe(admin, tart.id, { lines: [prepLine(shells.id, "0.333"), prepLine(sauce.id, "50.25")] }),
      ),
    ).toEqual([
      "Tart shells: the quantity is a number greater than 0, with at most 2 decimals.",
      "Caramel sauce: the quantity is a number of ml greater than 0, with at most 1 decimal.",
    ]);
    expect((await getProductRecipe(admin, tart.id)).lines).toEqual([]);
  });

  it("offers each Prep in the unit it's used in: g for kg, ml for l, each for each", async () => {
    const { admin, prep, sauce, shells } = await tartCounter();

    expect((await listRecipeComponents(admin)).filter((c) => c.componentKind === "prep")).toEqual([
      { componentKind: "prep", componentId: sauce.id, name: "Caramel sauce", entryUnit: "ml" },
      { componentKind: "prep", componentId: prep.id, name: "Croissant dough", entryUnit: "g" },
      { componentKind: "prep", componentId: shells.id, name: "Tart shells", entryUnit: "each" },
    ]);
  });

  it("a Prep's own Recipe can use a litre Prep in ml and keeps a piece yield to 2 decimals", async () => {
    const { admin, sauce, shells } = await tartCounter();

    const saved = await savePrepRecipe(admin, shells.id, { yieldQuantity: "24", lines: [prepLine(sauce.id, "120")] });
    expect(saved).toEqual({
      yieldQuantity: "24",
      lines: [{ componentKind: "prep", componentId: sauce.id, name: "Caramel sauce", entryUnit: "ml", quantity: "120" }],
    });
    expect(await problemsOf(savePrepRecipe(admin, shells.id, { yieldQuantity: "23.125", lines: [] }))).toEqual([
      "A Prep's yield is a number of pieces greater than 0, with at most 2 decimals.",
    ]);
    expect(await getPrep(admin, shells.id)).toMatchObject({ yieldQuantity: "24", yieldUnit: "each" });
  });
});

describe("recipes: components for a Product Recipe", () => {
  it("offers active Stock Items, Packaging included, then active Preps, each with its entry unit", async () => {
    const { admin, prep, butter, syrup, bag, eggs } = await croissantCounter();
    await deactivateStockItem(admin, eggs.id);
    const oldPrep = await createPrep(admin, { name: "Old dough", type: "dough", yieldQuantity: "1", yieldUnit: "kg" });
    await deactivatePrep(admin, oldPrep.id);

    expect(await listRecipeComponents(admin)).toEqual([
      { componentKind: "stock_item", componentId: bag.id, name: "Bag", entryUnit: "each" },
      { componentKind: "stock_item", componentId: butter.id, name: "Butter", entryUnit: "g" },
      { componentKind: "stock_item", componentId: syrup.id, name: "Syrup", entryUnit: "ml" },
      { componentKind: "prep", componentId: prep.id, name: "Croissant dough", entryUnit: "g" },
    ]);
  });
});

describe("recipes: Product Recipe access by role", () => {
  it("production can read a Product Recipe but not save one", async () => {
    const { admin, croissant, prep } = await croissantCounter();
    const saved = await saveProductRecipe(admin, croissant.id, { lines: [prepLine(prep.id, "80")] });
    const production: RequestContext = { ...admin, role: "production" };

    expect(await getProductRecipe(production, croissant.id)).toEqual(saved);
    await expect(saveProductRecipe(production, croissant.id, { lines: [] })).rejects.toThrow(ForbiddenError);
    expect(await getProductRecipe(admin, croissant.id)).toEqual(saved);
  });

  it("baker is refused on reading and saving", async () => {
    const { admin, croissant, prep } = await croissantCounter();
    const baker: RequestContext = { ...admin, role: "baker" };

    await expect(getProductRecipe(baker, croissant.id)).rejects.toThrow(ForbiddenError);
    await expect(saveProductRecipe(baker, croissant.id, { lines: [prepLine(prep.id, "80")] })).rejects.toThrow(
      ForbiddenError,
    );
    expect((await getProductRecipe(admin, croissant.id)).lines).toEqual([]);
  });
});

describe("recipes: Product Recipe tenant isolation", () => {
  it("Organization B can't read or save A's Product Recipes, or use A's Preps or Stock Items in its own", async () => {
    const { admin: ctxA, croissant, prep, butter } = await croissantCounter();
    const saved = await saveProductRecipe(ctxA, croissant.id, { lines: [prepLine(prep.id, "80"), stock(butter.id, "5")] });
    const b = await createOrganizationWithAdmin({
      name: "Bakery B",
      slug: "bakery-b",
      timezone: "Australia/Perth",
      admin: { name: "Bob", email: "bob@b.test", password: "password-b-123" },
    });
    const ctxB: RequestContext = { ...b, role: "org_admin" };
    const roll = await createProduct(ctxB, { name: "Roll" });

    await expect(getProductRecipe(ctxB, croissant.id)).rejects.toThrow(NotFoundError);
    await expect(saveProductRecipe(ctxB, croissant.id, { lines: [] })).rejects.toThrow(NotFoundError);
    await expect(saveProductRecipe(ctxB, roll.id, { lines: [prepLine(prep.id, "80")] })).rejects.toThrow(NotFoundError);
    await expect(saveProductRecipe(ctxB, roll.id, { lines: [stock(butter.id, "5")] })).rejects.toThrow(NotFoundError);
    expect(await whereUsed(ctxB, { componentKind: "prep", componentId: prep.id })).toEqual({ preps: [], products: [] });

    expect(await getProductRecipe(ctxA, croissant.id)).toEqual(saved);
    expect((await getProductRecipe(ctxB, roll.id)).lines).toEqual([]);
  });
});
