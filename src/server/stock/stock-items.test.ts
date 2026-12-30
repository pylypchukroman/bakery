import { describe, expect, it } from "vitest";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { createOrganizationWithAdmin } from "../organizations";
import { createPurchaseOrder, createSupplier, deactivateSupplier } from "../purchasing";
import { createPrep, savePrepRecipe } from "../recipes";
import type { RequestContext } from "../request-context";
import {
  createStockItem,
  deactivateStockItem,
  deleteStockItem,
  getStockItem,
  listStockItems,
  reactivateStockItem,
  renameStockItem,
  saveStockCount,
  setStockItemKind,
  setStockItemPurchasing,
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

describe("stock: Stock Item purchasing settings", () => {
  it("a new Stock Item has no Supplier, no pack size and a Safety Stock of 0; the settings are saved and read back", async () => {
    const admin = await bakery();
    const flour = await createStockItem(admin, { name: "Flour", kind: "ingredient", unit: "kg" });
    const mill = await createSupplier(admin, { name: "Mill Co" });
    expect(flour).toMatchObject({ supplierId: null, supplierName: null, packSize: null, safetyStock: "0" });

    await setStockItemPurchasing(admin, flour.id, { supplierId: mill.id, packSize: "25", safetyStock: "12.5" });

    const expected = { supplierId: mill.id, supplierName: "Mill Co", packSize: "25", safetyStock: "12.5" };
    expect(await getStockItem(admin, flour.id)).toMatchObject(expected);
    expect(await listStockItems(admin)).toEqual([expect.objectContaining({ name: "Flour", ...expected })]);
  });

  it("refuses a negative or zero pack size, a negative Safety Stock, and more decimals than the unit allows; nothing changes", async () => {
    const admin = await bakery();
    const butter = await createStockItem(admin, { name: "Butter", kind: "ingredient", unit: "kg" });
    const boxes = await createStockItem(admin, { name: "Boxes", kind: "packaging", unit: "each" });
    await setStockItemPurchasing(admin, butter.id, { supplierId: null, packSize: "10", safetyStock: "5" });

    for (const input of [
      { packSize: "-10", safetyStock: "5" },
      { packSize: "0", safetyStock: "5" },
      { packSize: "0.000", safetyStock: "5" },
      { packSize: "10", safetyStock: "-1" },
      { packSize: "10.0001", safetyStock: "5" },
      { packSize: "10", safetyStock: "5.0001" },
      { packSize: "ten", safetyStock: "5" },
      { packSize: "10", safetyStock: "" },
    ]) {
      await expect(setStockItemPurchasing(admin, butter.id, { supplierId: null, ...input })).rejects.toThrow(
        ValidationError,
      );
    }
    await expect(
      setStockItemPurchasing(admin, boxes.id, { supplierId: null, packSize: "500.001", safetyStock: "0" }),
    ).rejects.toThrow(ValidationError);
    expect(await getStockItem(admin, butter.id)).toMatchObject({ packSize: "10", safetyStock: "5" });

    expect(
      await setStockItemPurchasing(admin, butter.id, { supplierId: null, packSize: "0.125", safetyStock: "0" }),
    ).toMatchObject({ packSize: "0.125", safetyStock: "0" });
    expect(
      await setStockItemPurchasing(admin, boxes.id, { supplierId: null, packSize: "500", safetyStock: "12" }),
    ).toMatchObject({ packSize: "500", safetyStock: "12" });
    expect(
      await setStockItemPurchasing(admin, butter.id, { supplierId: null, packSize: null, safetyStock: "0" }),
    ).toMatchObject({ packSize: null });
  });

  it("an each Stock Item's pack size and Safety Stock are whole pieces: 2.5 each is refused", async () => {
    const admin = await bakery();
    const boxes = await createStockItem(admin, { name: "Boxes", kind: "packaging", unit: "each" });
    await setStockItemPurchasing(admin, boxes.id, { supplierId: null, packSize: "50", safetyStock: "100" });

    await expect(setStockItemPurchasing(admin, boxes.id, { supplierId: null, packSize: "2.5", safetyStock: "100" })).rejects.toThrow(
      new ValidationError("The pack size: enter more than 0 each, as a whole number."),
    );
    await expect(setStockItemPurchasing(admin, boxes.id, { supplierId: null, packSize: "50", safetyStock: "0.5" })).rejects.toThrow(
      new ValidationError("The Safety Stock: enter 0 or more each, as a whole number."),
    );
    expect(await getStockItem(admin, boxes.id)).toMatchObject({ packSize: "50", safetyStock: "100" });
  });

  it("refuses an inactive Supplier; a Supplier that went inactive after being chosen stays while other settings change", async () => {
    const admin = await bakery();
    const flour = await createStockItem(admin, { name: "Flour", kind: "ingredient", unit: "kg" });
    const old = await createSupplier(admin, { name: "Old Mill" });
    const mill = await createSupplier(admin, { name: "Mill Co" });
    await deactivateSupplier(admin, old.id);

    await expect(
      setStockItemPurchasing(admin, flour.id, { supplierId: old.id, packSize: null, safetyStock: "0" }),
    ).rejects.toThrow(ValidationError);
    expect(await getStockItem(admin, flour.id)).toMatchObject({ supplierId: null });

    await setStockItemPurchasing(admin, flour.id, { supplierId: mill.id, packSize: "25", safetyStock: "0" });
    await deactivateSupplier(admin, mill.id);
    expect(
      await setStockItemPurchasing(admin, flour.id, { supplierId: mill.id, packSize: "20", safetyStock: "0" }),
    ).toMatchObject({ supplierId: mill.id, supplierName: "Mill Co", packSize: "20" });
    expect(
      await setStockItemPurchasing(admin, flour.id, { supplierId: null, packSize: "20", safetyStock: "0" }),
    ).toMatchObject({ supplierId: null, supplierName: null });
  });

  it("another Organization's Supplier or Stock Item reads as not found", async () => {
    const { ctxA, ctxB } = await twoBakeries();
    const flourA = await createStockItem(ctxA, { name: "Flour", kind: "ingredient", unit: "kg" });
    const millB = await createSupplier(ctxB, { name: "Mill Co" });
    const flourB = await createStockItem(ctxB, { name: "Flour", kind: "ingredient", unit: "kg" });

    await expect(
      setStockItemPurchasing(ctxA, flourA.id, { supplierId: millB.id, packSize: null, safetyStock: "0" }),
    ).rejects.toThrow(NotFoundError);
    await expect(
      setStockItemPurchasing(ctxB, flourA.id, { supplierId: millB.id, packSize: null, safetyStock: "0" }),
    ).rejects.toThrow(NotFoundError);
    expect(await getStockItem(ctxA, flourA.id)).toMatchObject({ supplierId: null, packSize: null, safetyStock: "0" });
    expect(await getStockItem(ctxB, flourB.id)).toMatchObject({ supplierId: null });
  });

  it("a baker reads a Stock Item without its purchasing settings", async () => {
    const admin = await bakery();
    const flour = await createStockItem(admin, { name: "Flour", kind: "ingredient", unit: "kg" });
    const mill = await createSupplier(admin, { name: "Mill Co" });
    await setStockItemPurchasing(admin, flour.id, { supplierId: mill.id, packSize: "25", safetyStock: "10" });
    const baker: RequestContext = { ...admin, role: "baker" };
    const hidden = { supplierId: null, supplierName: null, packSize: null, safetyStock: null };

    expect(await getStockItem(baker, flour.id)).toMatchObject({ name: "Flour", unit: "kg", ...hidden });
    expect(await listStockItems(baker)).toEqual([expect.objectContaining({ name: "Flour", ...hidden })]);
  });

  it("production and baker can't change the settings", async () => {
    const admin = await bakery();
    const flour = await createStockItem(admin, { name: "Flour", kind: "ingredient", unit: "kg" });
    const mill = await createSupplier(admin, { name: "Mill Co" });
    await setStockItemPurchasing(admin, flour.id, { supplierId: mill.id, packSize: "25", safetyStock: "10" });

    for (const role of ["production", "baker"] as const) {
      await expect(
        setStockItemPurchasing({ ...admin, role }, flour.id, { supplierId: null, packSize: null, safetyStock: "0" }),
      ).rejects.toThrow(ForbiddenError);
    }
    expect(await getStockItem({ ...admin, role: "production" }, flour.id)).toMatchObject({
      supplierName: "Mill Co",
      packSize: "25",
      safetyStock: "10",
    });
  });
});

describe("stock: deleting a Stock Item", () => {
  it("removes an unused Stock Item and frees its name", async () => {
    const admin = await bakery();
    const typo = await createStockItem(admin, { name: "Buter", kind: "ingredient", unit: "kg" });
    await createStockItem(admin, { name: "Flour", kind: "ingredient", unit: "kg" });

    await deleteStockItem(admin, typo.id);

    expect((await listStockItems(admin)).map((s) => s.name)).toEqual(["Flour"]);
    await expect(createStockItem(admin, { name: "Buter", kind: "ingredient", unit: "l" })).resolves.toMatchObject({ unit: "l" });
  });

  it("refuses one a Recipe uses, naming the Recipe's owner", async () => {
    const admin = await bakery();
    const flour = await createStockItem(admin, { name: "Flour", kind: "ingredient", unit: "kg" });
    const levain = await createPrep(admin, { name: "Levain", type: "dough", yieldQuantity: "1", yieldUnit: "kg" });
    await savePrepRecipe(admin, levain.id, {
      yieldQuantity: "1",
      lines: [{ componentKind: "stock_item", componentId: flour.id, quantity: "500" }],
    });

    await expect(deleteStockItem(admin, flour.id)).rejects.toThrow(
      new ValidationError("Flour is used in the Recipes of Levain. Remove it from them before deleting it."),
    );
    expect(await getStockItem(admin, flour.id)).toMatchObject({ name: "Flour" });
  });

  it("refuses one in a Stock Count", async () => {
    const admin = await bakery();
    const salt = await createStockItem(admin, { name: "Salt", kind: "ingredient", unit: "kg" });
    await saveStockCount(admin, { date: "2026-02-28", lines: [{ stockItemId: salt.id, quantity: "1" }] });

    await expect(deleteStockItem(admin, salt.id)).rejects.toThrow(
      new ValidationError("Salt is in a Stock Count, so it can't be deleted."),
    );
    expect(await getStockItem(admin, salt.id)).toMatchObject({ name: "Salt" });
  });

  it("refuses one on a Purchase Order", async () => {
    const admin = await bakery();
    const flour = await createStockItem(admin, { name: "Flour", kind: "ingredient", unit: "kg" });
    const mill = await createSupplier(admin, { name: "Mill Co" });
    await createPurchaseOrder(admin, {
      supplierId: mill.id,
      expectedDeliveryDate: "2026-03-02",
      lines: [{ stockItemId: flour.id, quantity: "25" }],
    });

    await expect(deleteStockItem(admin, flour.id)).rejects.toThrow(
      new ValidationError("Flour is on a Purchase Order, so it can't be deleted."),
    );
    expect(await getStockItem(admin, flour.id)).toMatchObject({ name: "Flour" });
  });

  it("production and baker can't delete, and another Organization's Stock Item reads as not found", async () => {
    const { ctxA, ctxB } = await twoBakeries();
    const butter = await createStockItem(ctxA, { name: "Butter", kind: "ingredient", unit: "kg" });

    for (const role of ["production", "baker"] as const) {
      await expect(deleteStockItem({ ...ctxA, role }, butter.id)).rejects.toThrow(ForbiddenError);
    }
    await expect(deleteStockItem(ctxB, butter.id)).rejects.toThrow(NotFoundError);
    expect(await getStockItem(ctxA, butter.id)).toMatchObject({ name: "Butter" });
  });
});
