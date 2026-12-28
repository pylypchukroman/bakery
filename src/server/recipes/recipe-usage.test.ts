import { describe, expect, it } from "vitest";
import { createProduct, deactivateProduct } from "../catalog";
import { createOrganizationWithAdmin } from "../organizations";
import { Ratio } from "../ratio";
import type { RequestContext } from "../request-context";
import { createStockItem } from "../stock";
import { createPrep, deactivatePrep, getRecipeUsage, listPrepsWithRecipes, savePrepRecipe, saveProductRecipe } from ".";

async function bakery(slug = "bakery-a"): Promise<RequestContext> {
  const org = await createOrganizationWithAdmin({
    name: `Bakery ${slug}`,
    slug,
    timezone: "Australia/Sydney",
    admin: { name: "Admin", email: `admin@${slug}.test`, password: "password-123-abc" },
  });
  return { ...org, role: "org_admin" };
}

const stock = (id: string, quantity: string) => ({ componentKind: "stock_item" as const, componentId: id, quantity });
const prepLine = (id: string, quantity: string) => ({ componentKind: "prep" as const, componentId: id, quantity });

/** An exact fraction, num/den. */
const r = (num: number, den = 1) => new Ratio(BigInt(num), BigInt(den));

/**
 * Almond croissants: 80 g Croissant dough and 30 g Almond cream each.
 * Croissant dough makes 2.4 kg from 1200 g flour and 600 g Butter block.
 * Butter block makes 1.2 kg from 1000 g butter and 200 g flour.
 * Almond cream makes 1.5 kg from 300 g butter and 600 g almond meal.
 */
async function almondCroissants(admin: RequestContext) {
  const butter = await createStockItem(admin, { name: "Butter", kind: "ingredient", unit: "kg" });
  const flour = await createStockItem(admin, { name: "Flour", kind: "ingredient", unit: "kg" });
  const almonds = await createStockItem(admin, { name: "Almond meal", kind: "ingredient", unit: "kg" });
  const block = await createPrep(admin, { name: "Butter block", type: "other", yieldQuantity: "1.2", yieldUnit: "kg" });
  await savePrepRecipe(admin, block.id, { yieldQuantity: "1.2", lines: [stock(butter.id, "1000"), stock(flour.id, "200")] });
  const dough = await createPrep(admin, { name: "Croissant dough", type: "dough", yieldQuantity: "2.4", yieldUnit: "kg" });
  await savePrepRecipe(admin, dough.id, { yieldQuantity: "2.4", lines: [stock(flour.id, "1200"), prepLine(block.id, "600")] });
  const cream = await createPrep(admin, { name: "Almond cream", type: "cream", yieldQuantity: "1.5", yieldUnit: "kg" });
  await savePrepRecipe(admin, cream.id, { yieldQuantity: "1.5", lines: [stock(butter.id, "300"), stock(almonds.id, "600")] });
  const croissant = await createProduct(admin, { name: "Almond croissant" });
  await saveProductRecipe(admin, croissant.id, { lines: [prepLine(dough.id, "80"), prepLine(cream.id, "30")] });
  return { butter, flour, almonds, block, dough, cream, croissant };
}

describe("recipes: Recipe usage", () => {
  it("80 g of a 2.4 kg croissant dough batch holding 1 kg butter uses 1/30 kg butter per croissant", async () => {
    const admin = await bakery();
    const butter = await createStockItem(admin, { name: "Butter", kind: "ingredient", unit: "kg" });
    const bags = await createStockItem(admin, { name: "Bags", kind: "packaging", unit: "each" });
    const dough = await createPrep(admin, { name: "Croissant dough", type: "dough", yieldQuantity: "2.4", yieldUnit: "kg" });
    await savePrepRecipe(admin, dough.id, { yieldQuantity: "2.4", lines: [stock(butter.id, "1000")] });
    const croissant = await createProduct(admin, { name: "Croissant" });
    await saveProductRecipe(admin, croissant.id, { lines: [prepLine(dough.id, "80"), stock(bags.id, "1")] });

    const usage = await getRecipeUsage(admin);

    // 0.08 kg dough × 1 kg butter / 2.4 kg batch = 0.08 / 2.4 = 1/30 kg; 1 bag.
    expect(usage.stockItemsPerUnit.get(croissant.id)).toEqual(
      new Map([
        [butter.id, r(1, 30)],
        [bags.id, r(1)],
      ]),
    );
  });

  it("follows nested Preps, multiplying each line by its batch fraction at every level", async () => {
    const admin = await bakery();
    const { almonds, flour, croissant } = await almondCroissants(admin);

    const perUnit = (await getRecipeUsage(admin)).stockItemsPerUnit.get(croissant.id);

    // Almond meal: 0.03 kg cream × 0.6/1.5 = 0.012 = 3/250 kg.
    expect(perUnit?.get(almonds.id)).toEqual(r(3, 250));
    // Flour: in the dough 0.08 × 1.2/2.4 = 1/25, and in the block inside it
    // 0.08 × 0.6/2.4 × 0.2/1.2 = 1/300; together 12/300 + 1/300 = 13/300 kg.
    expect(perUnit?.get(flour.id)).toEqual(r(13, 300));
  });

  it("sums two paths to the same Stock Item", async () => {
    const admin = await bakery();
    const { butter, croissant } = await almondCroissants(admin);

    const perUnit = (await getRecipeUsage(admin)).stockItemsPerUnit.get(croissant.id);

    // Through dough and block: 0.08 × 0.6/2.4 × 1/1.2 = 1/60; through the cream: 0.03 × 0.3/1.5 = 3/500.
    // 25/1500 + 9/1500 = 34/1500 = 17/750 kg.
    expect(perUnit?.get(butter.id)).toEqual(r(17, 750));
  });

  it("gives the exact quantity of each Stock Item that quantities of Products use, summed over Products", async () => {
    const admin = await bakery();
    const { butter, flour, almonds, croissant } = await almondCroissants(admin);
    const loaf = await createProduct(admin, { name: "Loaf" });
    await saveProductRecipe(admin, loaf.id, { lines: [stock(flour.id, "500")] });
    const muffin = await createProduct(admin, { name: "Muffin" });

    const used = (await getRecipeUsage(admin)).stockItemsUsed([
      { productId: croissant.id, quantity: 30 },
      { productId: loaf.id, quantity: 4.5 },
      { productId: croissant.id, quantity: 15 },
      { productId: muffin.id, quantity: 12 },
    ]);

    // 45 croissants and 4.5 loaves (a Forecast median may be a half); the muffin has no Recipe.
    // Butter: 45 × 17/750 = 51/50 kg. Almond meal: 45 × 3/250 = 27/50 kg.
    // Flour: 45 × 13/300 = 39/20, plus 4.5 × 0.5 = 9/4; together 84/20 = 21/5 kg.
    expect(used).toEqual(
      new Map([
        [butter.id, r(51, 50)],
        [flour.id, r(21, 5)],
        [almonds.id, r(27, 50)],
      ]),
    );
  });

  it("uses nothing for no quantities", async () => {
    const admin = await bakery();
    await almondCroissants(admin);

    expect((await getRecipeUsage(admin)).stockItemsUsed([])).toEqual(new Map());
  });

  it("lists every path to a Prep with its exact quantity per unit and the Preps passed through, outermost first", async () => {
    const admin = await bakery();
    const { block, dough, cream, croissant } = await almondCroissants(admin);

    const paths = (await getRecipeUsage(admin)).prepPaths.get(croissant.id);

    // Dough 80 g; cream 30 g; the block inside the dough 0.08 × 0.6/2.4 = 0.02 kg.
    expect(paths).toHaveLength(3);
    expect(paths).toEqual(
      expect.arrayContaining([
        { prepId: dough.id, perUnit: r(2, 25), via: [] },
        { prepId: cream.id, perUnit: r(3, 100), via: [] },
        { prepId: block.id, perUnit: r(1, 50), via: [dough.id] },
      ]),
    );
  });

  it("names the active Products with no Recipe lines and the active Preps with no lines, by name", async () => {
    const admin = await bakery();
    const { croissant } = await almondCroissants(admin);
    const muffin = await createProduct(admin, { name: "Muffin" });
    await createProduct(admin, { name: "Anzac biscuit" }).then((p) => deactivateProduct(admin, p.id));
    const levain = await createPrep(admin, { name: "Levain", type: "dough", yieldQuantity: "1", yieldUnit: "kg" });
    const caramel = await createPrep(admin, { name: "Caramel", type: "sauce", yieldQuantity: "1", yieldUnit: "l" });
    await createPrep(admin, { name: "Old glaze", type: "glaze", yieldQuantity: "1", yieldUnit: "l" }).then((p) => deactivatePrep(admin, p.id));

    const usage = await getRecipeUsage(admin);

    expect(usage.productsWithoutRecipe).toEqual([{ productId: muffin.id, name: "Muffin" }]);
    expect(usage.prepsWithoutLines).toEqual([
      { prepId: caramel.id, name: "Caramel" },
      { prepId: levain.id, name: "Levain" },
    ]);
    expect(usage.stockItemsPerUnit.has(croissant.id)).toBe(true);
  });

  it("never shows another Organization's Recipes, Products or Preps", async () => {
    const a = await bakery("bakery-a");
    const b = await bakery("bakery-b");
    await almondCroissants(a);
    await createProduct(a, { name: "Muffin" });
    await createPrep(a, { name: "Levain", type: "dough", yieldQuantity: "1", yieldUnit: "kg" });
    const flour = await createStockItem(b, { name: "Flour", kind: "ingredient", unit: "kg" });
    const loaf = await createProduct(b, { name: "Loaf" });
    await saveProductRecipe(b, loaf.id, { lines: [stock(flour.id, "500")] });

    const usage = await getRecipeUsage({ ...b, role: "baker" });

    expect(usage.stockItemsPerUnit).toEqual(new Map([[loaf.id, new Map([[flour.id, r(1, 2)]])]]));
    expect(usage.prepPaths).toEqual(new Map());
    expect(usage.productsWithoutRecipe).toEqual([]);
    expect(usage.prepsWithoutLines).toEqual([]);
  });
});

describe("recipes: Preps with their Recipes", () => {
  it("lists every Prep, active or not, by name, with its yield and its batch Recipe in base units, in entry order", async () => {
    const admin = await bakery();
    const { butter, flour, almonds, block, dough, cream } = await almondCroissants(admin);
    const levain = await createPrep(admin, { name: "Levain", type: "dough", yieldQuantity: "1", yieldUnit: "kg" });
    await deactivatePrep(admin, levain.id);

    const preps = await listPrepsWithRecipes({ ...admin, role: "baker" });

    expect(preps).toEqual([
      {
        prepId: cream.id,
        name: "Almond cream",
        nameKey: "almond cream",
        active: true,
        yieldQuantity: "1.5",
        yieldUnit: "kg",
        lines: [
          { componentKind: "stock_item", componentId: butter.id, name: "Butter", unit: "kg", quantity: "0.3" },
          { componentKind: "stock_item", componentId: almonds.id, name: "Almond meal", unit: "kg", quantity: "0.6" },
        ],
      },
      {
        prepId: block.id,
        name: "Butter block",
        nameKey: "butter block",
        active: true,
        yieldQuantity: "1.2",
        yieldUnit: "kg",
        lines: [
          { componentKind: "stock_item", componentId: butter.id, name: "Butter", unit: "kg", quantity: "1" },
          { componentKind: "stock_item", componentId: flour.id, name: "Flour", unit: "kg", quantity: "0.2" },
        ],
      },
      {
        prepId: dough.id,
        name: "Croissant dough",
        nameKey: "croissant dough",
        active: true,
        yieldQuantity: "2.4",
        yieldUnit: "kg",
        lines: [
          { componentKind: "stock_item", componentId: flour.id, name: "Flour", unit: "kg", quantity: "1.2" },
          { componentKind: "prep", componentId: block.id, name: "Butter block", unit: "kg", quantity: "0.6" },
        ],
      },
      { prepId: levain.id, name: "Levain", nameKey: "levain", active: false, yieldQuantity: "1", yieldUnit: "kg", lines: [] },
    ]);
  });

  it("never shows another Organization's Preps", async () => {
    const a = await bakery("bakery-a");
    const b = await bakery("bakery-b");
    await almondCroissants(a);
    const flour = await createStockItem(b, { name: "Flour", kind: "ingredient", unit: "kg" });
    const levain = await createPrep(b, { name: "Levain", type: "dough", yieldQuantity: "2", yieldUnit: "kg" });
    await savePrepRecipe(b, levain.id, { yieldQuantity: "2", lines: [stock(flour.id, "1000")] });

    expect(await listPrepsWithRecipes(b)).toEqual([
      {
        prepId: levain.id,
        name: "Levain",
        nameKey: "levain",
        active: true,
        yieldQuantity: "2",
        yieldUnit: "kg",
        lines: [{ componentKind: "stock_item", componentId: flour.id, name: "Flour", unit: "kg", quantity: "1" }],
      },
    ]);
  });
});
