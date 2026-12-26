import { describe, expect, it } from "vitest";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { createOrganizationWithAdmin } from "../organizations";
import type { RequestContext } from "../request-context";
import {
  createProduct,
  deactivateProduct,
  deleteProduct,
  getProduct,
  listProducts,
  reactivateProduct,
  renameProduct,
} from ".";
import { createCustomer } from ".";
import { deleteOrder, saveOrder } from "../orders";
import { createStockItem } from "../stock";
import { getProductRecipe, saveProductRecipe } from "../recipes";

async function twoOrganizations() {
  const a = await createOrganizationWithAdmin({
    name: "Bakery A",
    slug: "bakery-a",
    timezone: "Australia/Sydney",
    admin: { name: "Alice", email: "alice@a.test", password: "password-a-123" },
  });
  const b = await createOrganizationWithAdmin({
    name: "Bakery B",
    slug: "bakery-b",
    timezone: "Australia/Perth",
    admin: { name: "Bob", email: "bob@b.test", password: "password-b-123" },
  });
  const ctxA: RequestContext = { ...a, role: "org_admin" };
  const ctxB: RequestContext = { ...b, role: "org_admin" };
  return { ctxA, ctxB };
}

describe("catalog: Products", () => {
  it("an org_admin creates Products and lists them by name, with surrounding spaces trimmed", async () => {
    const { ctxA } = await twoOrganizations();

    const created = await createProduct(ctxA, { name: "  Sourdough Loaf " });
    await createProduct(ctxA, { name: "Croissant" });

    expect(created).toMatchObject({ name: "Sourdough Loaf", active: true });
    expect((await listProducts(ctxA)).map((p) => [p.name, p.active])).toEqual([
      ["Croissant", true],
      ["Sourdough Loaf", true],
    ]);
  });

  it("refuses a second Product whose name matches ignoring case and surrounding spaces", async () => {
    const { ctxA } = await twoOrganizations();
    await createProduct(ctxA, { name: "Croissant" });

    await expect(createProduct(ctxA, { name: "croissant " })).rejects.toThrow(
      new ValidationError('A Product named "Croissant" already exists.'),
    );
    expect((await listProducts(ctxA)).map((p) => p.name)).toEqual(["Croissant"]);
  });

  it("refuses an empty name", async () => {
    const { ctxA } = await twoOrganizations();
    await expect(createProduct(ctxA, { name: "   " })).rejects.toThrow(ValidationError);
  });

  it("an org_admin renames a Product, including changing only its case", async () => {
    const { ctxA } = await twoOrganizations();
    const product = await createProduct(ctxA, { name: "Sourdough loaf" });

    expect(await renameProduct(ctxA, product.id, "Sourdough Loaf ")).toMatchObject({ name: "Sourdough Loaf" });
    await renameProduct(ctxA, product.id, "Country Loaf");

    expect(await getProduct(ctxA, product.id)).toMatchObject({ name: "Country Loaf", active: true });
  });

  it("refuses renaming to another Product's name, ignoring case and surrounding spaces", async () => {
    const { ctxA } = await twoOrganizations();
    await createProduct(ctxA, { name: "Croissant" });
    const roll = await createProduct(ctxA, { name: "Brioche Roll" });

    await expect(renameProduct(ctxA, roll.id, " CROISSANT")).rejects.toThrow(
      new ValidationError('A Product named "Croissant" already exists.'),
    );
    expect((await getProduct(ctxA, roll.id)).name).toBe("Brioche Roll");
  });

  it("an org_admin deactivates and reactivates a Product; an inactive Product is still listed and still holds its name", async () => {
    const { ctxA } = await twoOrganizations();
    const croissant = await createProduct(ctxA, { name: "Croissant" });

    expect(await deactivateProduct(ctxA, croissant.id)).toMatchObject({ active: false });
    expect((await listProducts(ctxA)).map((p) => [p.name, p.active])).toEqual([["Croissant", false]]);
    await expect(createProduct(ctxA, { name: "croissant" })).rejects.toThrow(ValidationError);

    expect(await reactivateProduct(ctxA, croissant.id)).toMatchObject({ active: true });
    expect((await getProduct(ctxA, croissant.id)).active).toBe(true);
  });
});

describe("catalog: Product access by role", () => {
  it("production can list and read Products but can't create, rename, deactivate or reactivate them", async () => {
    const { ctxA } = await twoOrganizations();
    const croissant = await createProduct(ctxA, { name: "Croissant" });
    const production: RequestContext = { ...ctxA, role: "production" };

    expect((await listProducts(production)).map((p) => p.name)).toEqual(["Croissant"]);
    expect((await getProduct(production, croissant.id)).name).toBe("Croissant");
    await expect(createProduct(production, { name: "Baguette" })).rejects.toThrow(ForbiddenError);
    await expect(renameProduct(production, croissant.id, "Pain")).rejects.toThrow(ForbiddenError);
    await expect(deactivateProduct(production, croissant.id)).rejects.toThrow(ForbiddenError);
    await expect(reactivateProduct(production, croissant.id)).rejects.toThrow(ForbiddenError);
    expect(await getProduct(ctxA, croissant.id)).toMatchObject({ name: "Croissant", active: true });
  });

  it("baker is refused on every Product operation", async () => {
    const { ctxA } = await twoOrganizations();
    const croissant = await createProduct(ctxA, { name: "Croissant" });
    const baker: RequestContext = { ...ctxA, role: "baker" };

    await expect(listProducts(baker)).rejects.toThrow(ForbiddenError);
    await expect(getProduct(baker, croissant.id)).rejects.toThrow(ForbiddenError);
    await expect(createProduct(baker, { name: "Baguette" })).rejects.toThrow(ForbiddenError);
    await expect(renameProduct(baker, croissant.id, "Pain")).rejects.toThrow(ForbiddenError);
    await expect(deactivateProduct(baker, croissant.id)).rejects.toThrow(ForbiddenError);
    await expect(reactivateProduct(baker, croissant.id)).rejects.toThrow(ForbiddenError);
  });
});

describe("catalog: Product tenant isolation", () => {
  it("Organization B can't list, read or change Organization A's Products; A's ids read as not found", async () => {
    const { ctxA, ctxB } = await twoOrganizations();
    const croissant = await createProduct(ctxA, { name: "Croissant" });

    expect(await listProducts(ctxB)).toEqual([]);
    await expect(getProduct(ctxB, croissant.id)).rejects.toThrow(NotFoundError);
    await expect(renameProduct(ctxB, croissant.id, "Stolen")).rejects.toThrow(NotFoundError);
    await expect(deactivateProduct(ctxB, croissant.id)).rejects.toThrow(NotFoundError);
    await expect(reactivateProduct(ctxB, croissant.id)).rejects.toThrow(NotFoundError);

    expect(await getProduct(ctxA, croissant.id)).toMatchObject({ name: "Croissant", active: true });
  });

  it("the same name can be used by two Organizations, and B's names don't clash with A's", async () => {
    const { ctxA, ctxB } = await twoOrganizations();
    await createProduct(ctxA, { name: "Croissant" });
    const bCroissant = await createProduct(ctxB, { name: "croissant" });
    const bRoll = await createProduct(ctxB, { name: "Roll" });

    await renameProduct(ctxB, bRoll.id, "Brioche");
    expect((await listProducts(ctxB)).map((p) => p.name)).toEqual(["Brioche", "croissant"]);
    expect((await getProduct(ctxB, bCroissant.id)).name).toBe("croissant");
    expect((await listProducts(ctxA)).map((p) => p.name)).toEqual(["Croissant"]);
  });

  it("an id that doesn't exist reads as not found", async () => {
    const { ctxA } = await twoOrganizations();
    await expect(getProduct(ctxA, "no-such-id")).rejects.toThrow(NotFoundError);
    await expect(renameProduct(ctxA, "no-such-id", "X")).rejects.toThrow(NotFoundError);
  });
});

describe("catalog: deleting a Product", () => {
  it("deletes a Product no Order has, with its Recipe, for good", async () => {
    const { ctxA } = await twoOrganizations();
    const bags = await createStockItem(ctxA, { name: "Bags", kind: "packaging", unit: "each" });
    const scone = await createProduct(ctxA, { name: "Scone" });
    await createProduct(ctxA, { name: "Croissant" });
    await saveProductRecipe(ctxA, scone.id, { lines: [{ componentKind: "stock_item", componentId: bags.id, quantity: "1" }] });

    await deleteProduct(ctxA, scone.id);

    expect((await listProducts(ctxA)).map((p) => p.name)).toEqual(["Croissant"]);
    await expect(getProduct(ctxA, scone.id)).rejects.toThrow(NotFoundError);
    await expect(getProductRecipe(ctxA, scone.id)).rejects.toThrow(NotFoundError);
  });

  it("refuses while any Order has the Product, and allows it once no Order does", async () => {
    const { ctxA } = await twoOrganizations();
    const scone = await createProduct(ctxA, { name: "Scone" });
    const cafe = await createCustomer(ctxA, { name: "Cafe" });
    const order = await saveOrder(ctxA, { customerId: cafe.id, deliveryDate: "2026-12-20", source: "phone", lines: [{ productId: scone.id, quantity: 6 }] });

    await expect(deleteProduct(ctxA, scone.id)).rejects.toThrow(
      new ValidationError("Scone is on Orders, so it can't be deleted. Deactivate it instead."),
    );
    expect(await getProduct(ctxA, scone.id)).toMatchObject({ name: "Scone" });

    await deleteOrder(ctxA, order.id);
    await deleteProduct(ctxA, scone.id);
    await expect(getProduct(ctxA, scone.id)).rejects.toThrow(NotFoundError);
  });

  it("only an org_admin can delete, and another Organization's Product reads as not found", async () => {
    const { ctxA, ctxB } = await twoOrganizations();
    const scone = await createProduct(ctxA, { name: "Scone" });

    await expect(deleteProduct({ ...ctxA, role: "production" }, scone.id)).rejects.toThrow(ForbiddenError);
    await expect(deleteProduct(ctxB, scone.id)).rejects.toThrow(NotFoundError);
    expect(await getProduct(ctxA, scone.id)).toMatchObject({ name: "Scone" });
  });
});
