import { describe, expect, it } from "vitest";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { createOrganizationWithAdmin } from "../organizations";
import type { RequestContext } from "../request-context";
import { createStockItem } from "../stock";
import { createPrepWithRecipe, getPrep, getPrepRecipe, listPreps } from ".";

async function bakery(): Promise<RequestContext> {
  const a = await createOrganizationWithAdmin({
    name: "Bakery A",
    slug: "bakery-a",
    timezone: "Australia/Sydney",
    admin: { name: "Alice", email: "alice@a.test", password: "password-a-123" },
  });
  return { ...a, role: "org_admin" };
}

/** Flour and butter in kg, water in l, eggs each; no Preps yet. */
async function pantry() {
  const admin = await bakery();
  const flour = await createStockItem(admin, { name: "Flour", kind: "ingredient", unit: "kg" });
  const butter = await createStockItem(admin, { name: "Butter", kind: "ingredient", unit: "kg" });
  const water = await createStockItem(admin, { name: "Water", kind: "ingredient", unit: "l" });
  const eggs = await createStockItem(admin, { name: "Eggs", kind: "ingredient", unit: "each" });
  return { admin, flour, butter, water, eggs };
}

const stock = (id: string, quantity: string) => ({ componentKind: "stock_item" as const, componentId: id, quantity });
/** The problems a refused create listed, or a failure if it wasn't refused with a ValidationError. */
async function problemsOf(create: Promise<unknown>): Promise<string[]> {
  const error = await create.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ValidationError);
  return (error as ValidationError).problems;
}

const prepLine = (id: string, quantity: string) => ({ componentKind: "prep" as const, componentId: id, quantity });

describe("recipes: creating a Prep with its Recipe", () => {
  it("creates the Prep with its type, yield, unit and lines, read back through the Prep and Prep Recipe functions", async () => {
    const { admin, flour, butter, water } = await pantry();

    const created = await createPrepWithRecipe(admin, {
      name: "  Croissant dough ",
      type: "dough",
      yieldQuantity: "1.95",
      yieldUnit: "kg",
      lines: [stock(flour.id, "1000"), stock(butter.id, "600"), stock(water.id, "400")],
    });

    expect(created).toEqual({
      id: expect.any(String),
      name: "Croissant dough",
      type: "dough",
      yieldQuantity: "1.95",
      yieldUnit: "kg",
      active: true,
    });
    expect(await getPrep(admin, created.id)).toEqual(created);
    expect(await getPrepRecipe(admin, created.id)).toEqual({
      yieldQuantity: "1.95",
      lines: [
        { componentKind: "stock_item", componentId: flour.id, name: "Flour", entryUnit: "g", quantity: "1000" },
        { componentKind: "stock_item", componentId: butter.id, name: "Butter", entryUnit: "g", quantity: "600" },
        { componentKind: "stock_item", componentId: water.id, name: "Water", entryUnit: "ml", quantity: "400" },
      ],
    });
    expect((await listPreps(admin)).map((p) => p.name)).toEqual(["Croissant dough"]);
  });

  it("takes another Prep as a line, in g for a kg Prep and each for a piece Prep", async () => {
    const { admin, flour, water } = await pantry();
    const levain = await createPrepWithRecipe(admin, {
      name: "Levain",
      type: "dough",
      yieldQuantity: "0.4",
      yieldUnit: "kg",
      lines: [stock(flour.id, "200"), stock(water.id, "200")],
    });
    const rolls = await createPrepWithRecipe(admin, {
      name: "Shaped rolls",
      type: "other",
      yieldQuantity: "12",
      yieldUnit: "each",
      lines: [stock(flour.id, "500")],
    });

    const sourdough = await createPrepWithRecipe(admin, {
      name: "Sourdough",
      type: "dough",
      yieldQuantity: "2",
      yieldUnit: "kg",
      lines: [prepLine(levain.id, "300"), prepLine(rolls.id, "2.5"), stock(flour.id, "1000")],
    });

    expect((await getPrepRecipe(admin, sourdough.id)).lines).toEqual([
      { componentKind: "prep", componentId: levain.id, name: "Levain", entryUnit: "g", quantity: "300" },
      { componentKind: "prep", componentId: rolls.id, name: "Shaped rolls", entryUnit: "each", quantity: "2.5" },
      { componentKind: "stock_item", componentId: flour.id, name: "Flour", entryUnit: "g", quantity: "1000" },
    ]);
  });
});

describe("recipes: a refused create makes nothing", () => {
  it("one bad line creates nothing, and the same Prep is created once the line is fixed", async () => {
    const { admin, flour, water } = await pantry();
    const brioche = { name: "Brioche", type: "dough", yieldQuantity: "2", yieldUnit: "kg" };

    expect(await problemsOf(createPrepWithRecipe(admin, { ...brioche, lines: [stock(flour.id, "1000"), stock(water.id, "-5")] }))).toEqual([
      "Water: the quantity is a number of ml greater than 0, with at most 1 decimal.",
    ]);
    expect(await listPreps(admin)).toEqual([]);

    const created = await createPrepWithRecipe(admin, { ...brioche, lines: [stock(flour.id, "1000"), stock(water.id, "5")] });
    expect((await listPreps(admin)).map((p) => p.id)).toEqual([created.id]);
  });

  it("a taken name, a bad yield, a bad quantity and a doubled line are all listed together, and nothing is created", async () => {
    const { admin, flour, butter, eggs } = await pantry();
    const levain = await createPrepWithRecipe(admin, {
      name: "Levain",
      type: "dough",
      yieldQuantity: "0.4",
      yieldUnit: "kg",
      lines: [stock(flour.id, "200")],
    });

    expect(
      await problemsOf(
        createPrepWithRecipe(admin, {
          name: " levain",
          type: "dough",
          yieldQuantity: "1.2345",
          yieldUnit: "kg",
          lines: [stock(flour.id, "0.05"), stock(butter.id, "100"), stock(eggs.id, "2"), stock(butter.id, "50")],
        }),
      ),
    ).toEqual([
      'A Prep named "Levain" already exists.',
      "A Prep's yield is a weight in kg greater than 0, with at most 3 decimals.",
      "Flour: the quantity is a number of g greater than 0, with at most 1 decimal.",
      "Butter appears more than once; give it one line.",
    ]);
    expect(await listPreps(admin)).toEqual([levain]);
  });

  it("no lines is refused, listed with an empty name, an unknown type and an unknown yield unit", async () => {
    const { admin } = await pantry();

    expect(
      await problemsOf(createPrepWithRecipe(admin, { name: "  ", type: "bun", yieldQuantity: "2", yieldUnit: "dozen", lines: [] })),
    ).toEqual([
      "Prep name can't be empty.",
      '"bun" isn\'t a Prep type. Choose Dough, Pastry, Cream, Sauce, Filling, Glaze or Other.',
      "A Prep's batch yields kg, l or each.",
      "A new Prep needs at least one Recipe line.",
    ]);
    expect(await problemsOf(createPrepWithRecipe(admin, { name: "Brioche", type: "dough", yieldQuantity: "2", yieldUnit: "kg", lines: [] }))).toEqual([
      "A new Prep needs at least one Recipe line.",
    ]);
    expect(await listPreps(admin)).toEqual([]);
  });
});

describe("recipes: who can create a Prep with its Recipe", () => {
  it("production and baker are refused, and nothing is created", async () => {
    const { admin, flour } = await pantry();
    const input = { name: "Brioche", type: "dough", yieldQuantity: "2", yieldUnit: "kg", lines: [stock(flour.id, "1000")] };

    await expect(createPrepWithRecipe({ ...admin, role: "production" }, input)).rejects.toThrow(ForbiddenError);
    await expect(createPrepWithRecipe({ ...admin, role: "baker" }, input)).rejects.toThrow(ForbiddenError);
    expect(await listPreps(admin)).toEqual([]);
  });
});

describe("recipes: creating a Prep with its Recipe across Organizations", () => {
  it("another Organization's Stock Item or Prep reads as not found, and nothing is created in either", async () => {
    const { admin: ctxA, flour } = await pantry();
    const levain = await createPrepWithRecipe(ctxA, {
      name: "Levain",
      type: "dough",
      yieldQuantity: "0.4",
      yieldUnit: "kg",
      lines: [stock(flour.id, "200")],
    });
    const b = await createOrganizationWithAdmin({
      name: "Bakery B",
      slug: "bakery-b",
      timezone: "Australia/Perth",
      admin: { name: "Bob", email: "bob@b.test", password: "password-b-123" },
    });
    const ctxB: RequestContext = { ...b, role: "org_admin" };
    const rye = await createStockItem(ctxB, { name: "Rye", kind: "ingredient", unit: "kg" });
    const sourdough = { name: "Sourdough", type: "dough", yieldQuantity: "2", yieldUnit: "kg" };

    await expect(
      createPrepWithRecipe(ctxB, { ...sourdough, lines: [stock(rye.id, "500"), stock(flour.id, "500")] }),
    ).rejects.toThrow(new NotFoundError("Stock Item"));
    await expect(
      createPrepWithRecipe(ctxB, { ...sourdough, lines: [stock(rye.id, "500"), prepLine(levain.id, "300")] }),
    ).rejects.toThrow(new NotFoundError("Prep"));
    expect(await listPreps(ctxB)).toEqual([]);
    expect(await listPreps(ctxA)).toEqual([levain]);
  });
});
