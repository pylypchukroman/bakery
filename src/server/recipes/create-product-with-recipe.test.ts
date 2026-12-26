import { describe, expect, it } from "vitest";
import { getProduct, listProductAliases, listProducts, matchProductName } from "../catalog";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { createOrganizationWithAdmin } from "../organizations";
import type { RequestContext } from "../request-context";
import { createStockItem } from "../stock";
import { createPrepWithRecipe, createProductWithRecipe, getProductRecipe } from ".";

async function bakery(): Promise<RequestContext> {
  const a = await createOrganizationWithAdmin({
    name: "Bakery A",
    slug: "bakery-a",
    timezone: "Australia/Sydney",
    admin: { name: "Alice", email: "alice@a.test", password: "password-a-123" },
  });
  return { ...a, role: "org_admin" };
}

const stock = (id: string, quantity: string) => ({ componentKind: "stock_item" as const, componentId: id, quantity });
const prepLine = (id: string, quantity: string) => ({ componentKind: "prep" as const, componentId: id, quantity });

/** Croissant dough (2.4 kg from flour 1000 g, butter 600 g); syrup in l; bags each. */
async function counter() {
  const admin = await bakery();
  const flour = await createStockItem(admin, { name: "Flour", kind: "ingredient", unit: "kg" });
  const butter = await createStockItem(admin, { name: "Butter", kind: "ingredient", unit: "kg" });
  const syrup = await createStockItem(admin, { name: "Syrup", kind: "ingredient", unit: "l" });
  const bag = await createStockItem(admin, { name: "Bag", kind: "packaging", unit: "each" });
  const dough = await createPrepWithRecipe(admin, {
    name: "Croissant dough",
    type: "dough",
    yieldQuantity: "2.4",
    yieldUnit: "kg",
    lines: [stock(flour.id, "1000"), stock(butter.id, "600")],
  });
  return { admin, flour, butter, syrup, bag, dough };
}

/** The problems a refused create listed, or a failure if it wasn't refused with a ValidationError. */
async function problemsOf(create: Promise<unknown>): Promise<string[]> {
  const error = await create.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ValidationError);
  return (error as ValidationError).problems;
}

describe("recipes: creating a Product with its Recipe", () => {
  it("creates the Product with its per-unit lines, read back through the Product and Product Recipe functions", async () => {
    const { admin, dough, syrup, bag } = await counter();

    const created = await createProductWithRecipe(admin, {
      name: "  Croissant ",
      lines: [prepLine(dough.id, "80"), stock(syrup.id, "12.5"), stock(bag.id, "1")],
    });

    expect(created).toEqual({ id: expect.any(String), name: "Croissant", active: true });
    expect(await getProduct(admin, created.id)).toEqual(created);
    expect(await getProductRecipe(admin, created.id)).toEqual({
      lines: [
        { componentKind: "prep", componentId: dough.id, name: "Croissant dough", entryUnit: "g", quantity: "80" },
        { componentKind: "stock_item", componentId: syrup.id, name: "Syrup", entryUnit: "ml", quantity: "12.5" },
        { componentKind: "stock_item", componentId: bag.id, name: "Bag", entryUnit: "each", quantity: "1" },
      ],
    });
    expect((await listProducts(admin)).map((p) => p.name)).toEqual(["Croissant"]);
  });
});

describe("recipes: a refused Product create makes nothing", () => {
  it("one bad line creates nothing, and the same Product is created once the line is fixed", async () => {
    const { admin, dough, bag } = await counter();

    expect(await problemsOf(createProductWithRecipe(admin, { name: "Croissant", lines: [prepLine(dough.id, "80"), stock(bag.id, "0")] }))).toEqual([
      "Bag: the quantity is a number greater than 0, with at most 2 decimals.",
    ]);
    expect(await listProducts(admin)).toEqual([]);

    const created = await createProductWithRecipe(admin, { name: "Croissant", lines: [prepLine(dough.id, "80"), stock(bag.id, "1")] });
    expect((await listProducts(admin)).map((p) => p.id)).toEqual([created.id]);
  });

  it("a taken name, a bad quantity and a doubled line are all listed together, and nothing is created", async () => {
    const { admin, dough, butter, bag } = await counter();
    const croissant = await createProductWithRecipe(admin, { name: "Croissant", lines: [prepLine(dough.id, "80")] });

    expect(
      await problemsOf(
        createProductWithRecipe(admin, {
          name: " croissant",
          lines: [prepLine(dough.id, "80.25"), stock(bag.id, "1"), stock(butter.id, "5"), stock(bag.id, "2")],
        }),
      ),
    ).toEqual([
      'A Product named "Croissant" already exists.',
      "Croissant dough: the quantity is a number of g greater than 0, with at most 1 decimal.",
      "Bag appears more than once; give it one line.",
    ]);
    expect(await listProducts(admin)).toEqual([croissant]);
  });

  it("no lines is refused, listed with an empty name", async () => {
    const { admin } = await counter();

    expect(await problemsOf(createProductWithRecipe(admin, { name: "   ", lines: [] }))).toEqual([
      "Product name can't be empty.",
      "A new Product needs at least one Recipe line.",
    ]);
    expect(await problemsOf(createProductWithRecipe(admin, { name: "Croissant", lines: [] }))).toEqual([
      "A new Product needs at least one Recipe line.",
    ]);
    expect(await listProducts(admin)).toEqual([]);
  });

  it("a name an Order Sheet already matched to another Product is refused, and nothing is created", async () => {
    const { admin, dough, bag } = await counter();
    const loaf = await createProductWithRecipe(admin, { name: "Sourdough Loaf", lines: [stock(bag.id, "1")] });
    await matchProductName(admin, { name: "sourdough", productId: loaf.id });

    expect(await problemsOf(createProductWithRecipe(admin, { name: "Sourdough", lines: [prepLine(dough.id, "500")] }))).toEqual([
      '"Sourdough" is already matched to Product Sourdough Loaf.',
    ]);
    expect(await listProducts(admin)).toEqual([loaf]);
  });

  it("a name matched to another Product is listed with a bad quantity and a doubled line, and the match is kept", async () => {
    const { admin, dough, bag } = await counter();
    const loaf = await createProductWithRecipe(admin, { name: "Sourdough Loaf", lines: [stock(bag.id, "1")] });
    const match = await matchProductName(admin, { name: "sourdough", productId: loaf.id });

    expect(
      await problemsOf(
        createProductWithRecipe(admin, { name: "Sourdough", lines: [prepLine(dough.id, "0"), stock(bag.id, "1"), stock(bag.id, "1")] }),
      ),
    ).toEqual([
      '"Sourdough" is already matched to Product Sourdough Loaf.',
      "Croissant dough: the quantity is a number of g greater than 0, with at most 1 decimal.",
      "Bag appears more than once; give it one line.",
    ]);
    expect(await listProducts(admin)).toEqual([loaf]);
    expect(await listProductAliases(admin)).toEqual([match]);
  });
});

describe("recipes: who can create a Product with its Recipe", () => {
  it("production and baker are refused, and nothing is created", async () => {
    const { admin, bag } = await counter();
    const input = { name: "Croissant", lines: [stock(bag.id, "1")] };

    await expect(createProductWithRecipe({ ...admin, role: "production" }, input)).rejects.toThrow(ForbiddenError);
    await expect(createProductWithRecipe({ ...admin, role: "baker" }, input)).rejects.toThrow(ForbiddenError);
    expect(await listProducts(admin)).toEqual([]);
  });
});

describe("recipes: creating a Product with its Recipe across Organizations", () => {
  it("another Organization's Stock Item or Prep reads as not found, and nothing is created in either", async () => {
    const { admin: ctxA, dough, bag } = await counter();
    const b = await createOrganizationWithAdmin({
      name: "Bakery B",
      slug: "bakery-b",
      timezone: "Australia/Perth",
      admin: { name: "Bob", email: "bob@b.test", password: "password-b-123" },
    });
    const ctxB: RequestContext = { ...b, role: "org_admin" };
    const box = await createStockItem(ctxB, { name: "Box", kind: "packaging", unit: "each" });

    await expect(createProductWithRecipe(ctxB, { name: "Croissant", lines: [stock(box.id, "1"), stock(bag.id, "1")] })).rejects.toThrow(
      new NotFoundError("Stock Item"),
    );
    await expect(createProductWithRecipe(ctxB, { name: "Croissant", lines: [stock(box.id, "1"), prepLine(dough.id, "80")] })).rejects.toThrow(
      new NotFoundError("Prep"),
    );
    expect(await listProducts(ctxB)).toEqual([]);
    expect(await listProducts(ctxA)).toEqual([]);
  });
});
