import { describe, expect, it } from "vitest";
import { ForbiddenError } from "../errors";
import { createOrganizationWithAdmin } from "../organizations";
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
