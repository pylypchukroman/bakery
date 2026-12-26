import { describe, expect, it } from "vitest";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { createOrganizationWithAdmin } from "../organizations";
import { createPrep, savePrepRecipe } from "../recipes";
import type { RequestContext } from "../request-context";
import {
  createStockItem,
  deactivateStockItem,
  getStockItem,
  listStockItems,
  reactivateStockItem,
  renameStockItem,
  setStockItemKind,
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

async function twoBakeries() {
  const ctxA = await bakery();
  const b = await createOrganizationWithAdmin({
    name: "Bakery B",
    slug: "bakery-b",
    timezone: "Australia/Perth",
    admin: { name: "Bob", email: "bob@b.test", password: "password-b-123" },
  });
  const ctxB: RequestContext = { ...b, role: "org_admin" };
  return { ctxA, ctxB };
}

describe("stock: Stock Item access by role", () => {
  it("production can list and read Stock Items but can't create, rename, change kind, deactivate or reactivate them", async () => {
    const admin = await bakery();
    const butter = await createStockItem(admin, { name: "Butter", kind: "ingredient", unit: "kg" });
    const production: RequestContext = { ...admin, role: "production" };

    expect((await listStockItems(production)).map((s) => s.name)).toEqual(["Butter"]);
    expect(await getStockItem(production, butter.id)).toMatchObject({ name: "Butter", kind: "ingredient", unit: "kg" });
    await expect(createStockItem(production, { name: "Flour", kind: "ingredient", unit: "kg" })).rejects.toThrow(
      ForbiddenError,
    );
    await expect(renameStockItem(production, butter.id, "Cultured Butter")).rejects.toThrow(ForbiddenError);
    await expect(setStockItemKind(production, butter.id, "packaging")).rejects.toThrow(ForbiddenError);
    await expect(deactivateStockItem(production, butter.id)).rejects.toThrow(ForbiddenError);
    await expect(reactivateStockItem(production, butter.id)).rejects.toThrow(ForbiddenError);
    expect(await getStockItem(admin, butter.id)).toMatchObject({ name: "Butter", kind: "ingredient", active: true });
  });

  it("baker can list and read Stock Items but is refused on every change", async () => {
    const admin = await bakery();
    const bags = await createStockItem(admin, { name: "Bread bags", kind: "packaging", unit: "each" });
    const baker: RequestContext = { ...admin, role: "baker" };

    expect((await listStockItems(baker)).map((s) => s.name)).toEqual(["Bread bags"]);
    expect(await getStockItem(baker, bags.id)).toMatchObject({ kind: "packaging", unit: "each" });
    await expect(createStockItem(baker, { name: "Boxes", kind: "packaging", unit: "each" })).rejects.toThrow(
      ForbiddenError,
    );
    await expect(renameStockItem(baker, bags.id, "Bags")).rejects.toThrow(ForbiddenError);
    await expect(setStockItemKind(baker, bags.id, "ingredient")).rejects.toThrow(ForbiddenError);
    await expect(deactivateStockItem(baker, bags.id)).rejects.toThrow(ForbiddenError);
    await expect(reactivateStockItem(baker, bags.id)).rejects.toThrow(ForbiddenError);
  });

  it("an org_admin can create, rename, change kind, deactivate and reactivate a Stock Item; its unit stays as created", async () => {
    const admin = await bakery();
    const item = await createStockItem(admin, { name: "Labels", kind: "ingredient", unit: "each" });

    await renameStockItem(admin, item.id, "Product labels");
    await setStockItemKind(admin, item.id, "packaging");
    expect(await deactivateStockItem(admin, item.id)).toMatchObject({ active: false });
    expect(await reactivateStockItem(admin, item.id)).toMatchObject({
      name: "Product labels",
      kind: "packaging",
      unit: "each",
      active: true,
    });
  });
});

describe("stock: Stock Item names", () => {
  it("refuses a second Stock Item whose name matches ignoring case and surrounding spaces, active or not", async () => {
    const admin = await bakery();
    const butter = await createStockItem(admin, { name: "Butter", kind: "ingredient", unit: "kg" });

    await expect(createStockItem(admin, { name: " butter ", kind: "ingredient", unit: "kg" })).rejects.toThrow(
      new ValidationError('A Stock Item named "Butter" already exists.'),
    );
    await deactivateStockItem(admin, butter.id);
    await expect(createStockItem(admin, { name: "BUTTER", kind: "ingredient", unit: "kg" })).rejects.toThrow(
      ValidationError,
    );
    expect((await listStockItems(admin)).map((s) => s.name)).toEqual(["Butter"]);
  });

  it("refuses renaming to another Stock Item's name, but allows changing only the case of its own", async () => {
    const admin = await bakery();
    await createStockItem(admin, { name: "Flour", kind: "ingredient", unit: "kg" });
    const butter = await createStockItem(admin, { name: "butter", kind: "ingredient", unit: "kg" });

    await expect(renameStockItem(admin, butter.id, "FLOUR ")).rejects.toThrow(
      new ValidationError('A Stock Item named "Flour" already exists.'),
    );
    expect(await renameStockItem(admin, butter.id, "Butter")).toMatchObject({ name: "Butter" });
  });
});

describe("stock: Stock Item tenant isolation", () => {
  it("Organization B can't list, read or change Organization A's Stock Items; A's ids read as not found", async () => {
    const { ctxA, ctxB } = await twoBakeries();
    const butter = await createStockItem(ctxA, { name: "Butter", kind: "ingredient", unit: "kg" });

    expect(await listStockItems(ctxB)).toEqual([]);
    await expect(getStockItem(ctxB, butter.id)).rejects.toThrow(NotFoundError);
    await expect(renameStockItem(ctxB, butter.id, "Stolen")).rejects.toThrow(NotFoundError);
    await expect(setStockItemKind(ctxB, butter.id, "packaging")).rejects.toThrow(NotFoundError);
    await expect(deactivateStockItem(ctxB, butter.id)).rejects.toThrow(NotFoundError);
    await expect(reactivateStockItem(ctxB, butter.id)).rejects.toThrow(NotFoundError);

    expect(await getStockItem(ctxA, butter.id)).toMatchObject({ name: "Butter", kind: "ingredient", active: true });
  });

  it("the same name can be used by two Organizations", async () => {
    const { ctxA, ctxB } = await twoBakeries();
    await createStockItem(ctxA, { name: "Butter", kind: "ingredient", unit: "kg" });
    await createStockItem(ctxB, { name: "butter", kind: "ingredient", unit: "kg" });

    expect((await listStockItems(ctxA)).map((s) => s.name)).toEqual(["Butter"]);
    expect((await listStockItems(ctxB)).map((s) => s.name)).toEqual(["butter"]);
  });
});

describe("stock: deactivating a Stock Item used in a Recipe", () => {
  it("is refused, naming the Preps whose Recipes use it, and works once it's removed from them", async () => {
    const admin = await bakery();
    const butter = await createStockItem(admin, { name: "Butter", kind: "ingredient", unit: "kg" });
    const flour = await createStockItem(admin, { name: "Flour", kind: "ingredient", unit: "kg" });
    const croissant = await createPrep(admin, { name: "Croissant dough", type: "dough", yieldQuantity: "2.4", yieldUnit: "kg" });
    const brioche = await createPrep(admin, { name: "Brioche dough", type: "dough", yieldQuantity: "2", yieldUnit: "kg" });
    const line = (id: string, quantity: string) => ({ componentKind: "stock_item", componentId: id, quantity });
    await savePrepRecipe(admin, croissant.id, { yieldQuantity: "2.4", lines: [line(flour.id, "1000"), line(butter.id, "600")] });
    await savePrepRecipe(admin, brioche.id, { yieldQuantity: "2", lines: [line(butter.id, "300")] });

    await expect(deactivateStockItem(admin, butter.id)).rejects.toThrow(
      new ValidationError(
        'Butter is used in the Recipes of Brioche dough and Croissant dough. Remove it from them before deactivating it.',
      ),
    );
    expect(await getStockItem(admin, butter.id)).toMatchObject({ active: true });

    await savePrepRecipe(admin, croissant.id, { yieldQuantity: "2.4", lines: [line(flour.id, "1000")] });
    await expect(deactivateStockItem(admin, butter.id)).rejects.toThrow(
      new ValidationError("Butter is used in the Recipes of Brioche dough. Remove it from them before deactivating it."),
    );
    await savePrepRecipe(admin, brioche.id, { yieldQuantity: "2", lines: [] });
    expect(await deactivateStockItem(admin, butter.id)).toMatchObject({ name: "Butter", active: false });
  });
});
