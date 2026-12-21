import { describe, expect, it } from "vitest";
import { exampleBakery as bakery } from "../../../tests/support/example-sheets";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { RequestContext } from "../request-context";
import {
  confirmNewCustomer,
  createCustomer,
  createProduct,
  listCustomerAliases,
  listCustomers,
  listProductAliases,
  listProducts,
  matchCustomerName,
  matchProductName,
  removeCustomerAlias,
  removeProductAlias,
  renameCustomer,
  renameProduct,
} from ".";

const productId = async (ctx: RequestContext, name: string) =>
  (await listProducts(ctx)).find((p) => p.name === name)!.id;
const customerId = async (ctx: RequestContext, name: string) =>
  (await listCustomers(ctx)).find((c) => c.name === name)!.id;

describe("catalog: aliases", () => {
  it("an alias is unique per Organization ignoring case and surrounding spaces; matching it to the same Product again changes nothing", async () => {
    const { production } = await bakery();
    const loaf = await productId(production, "Sourdough Loaf");

    const first = await matchProductName(production, { name: " Sourdough ", productId: loaf });
    const again = await matchProductName(production, { name: "SOURDOUGH", productId: loaf });

    expect(first).toEqual({ id: expect.any(String), name: "Sourdough", productId: loaf });
    expect(again).toEqual(first);
    await expect(
      matchProductName(production, { name: "sourdough", productId: await productId(production, "Seeded Rye") }),
    ).rejects.toThrow('"sourdough" is already matched to Product Sourdough Loaf.');
    expect(await listProductAliases(production)).toEqual([first]);
  });

  it("an alias can't equal a record's name, and a record can't be created or renamed onto another record's alias", async () => {
    const { admin } = await bakery();
    const loaf = await productId(admin, "Sourdough Loaf");
    const fernwood = await customerId(admin, "Fernwood Café");

    await expect(matchProductName(admin, { name: "croissant ", productId: loaf })).rejects.toThrow(
      '"croissant" is already the name of Product Croissant.',
    );
    await expect(matchCustomerName(admin, { name: "Saltbush deli", customerId: fernwood })).rejects.toThrow(
      ValidationError,
    );

    await matchProductName(admin, { name: "Sourdough", productId: loaf });
    await matchCustomerName(admin, { name: "Fernwood Cafe", customerId: fernwood });
    await expect(createProduct(admin, { name: "sourdough" })).rejects.toThrow(
      '"sourdough" is already matched to Product Sourdough Loaf.',
    );
    await expect(renameProduct(admin, await productId(admin, "Seeded Rye"), "Sourdough")).rejects.toThrow(
      ValidationError,
    );
    await expect(createCustomer(admin, { name: "FERNWOOD CAFE" })).rejects.toThrow(ValidationError);
    await expect(renameCustomer(admin, await customerId(admin, "Saltbush Deli"), "Fernwood Cafe")).rejects.toThrow(
      ValidationError,
    );
    expect((await listProducts(admin)).map((p) => p.name)).not.toContain("sourdough");
  });

  it("renaming a record to one of its own aliases is allowed and drops that alias", async () => {
    const { admin } = await bakery();
    const loaf = await productId(admin, "Sourdough Loaf");
    const fernwood = await customerId(admin, "Fernwood Café");
    await matchProductName(admin, { name: "Sourdough", productId: loaf });
    await matchCustomerName(admin, { name: "Fernwood Cafe", customerId: fernwood });

    await renameProduct(admin, loaf, "sourdough");
    await renameCustomer(admin, fernwood, "Fernwood Cafe");

    expect(await listProductAliases(admin)).toEqual([]);
    expect(await listCustomerAliases(admin)).toEqual([]);
  });

  it("production can match names and confirm new Customers; removing an alias needs org_admin; baker can do none of it", async () => {
    const b = await bakery();
    const loaf = await productId(b.admin, "Sourdough Loaf");
    const fernwood = await customerId(b.admin, "Fernwood Café");
    const productAlias = await matchProductName(b.production, { name: "Sourdough", productId: loaf });
    const customerAlias = await matchCustomerName(b.production, { name: "Fernwood Cafe", customerId: fernwood });
    expect(await confirmNewCustomer(b.production, { name: " Wattle Corner Store " })).toMatchObject({
      name: "Wattle Corner Store",
      active: true,
    });

    await expect(removeProductAlias(b.production, productAlias.id)).rejects.toThrow(ForbiddenError);
    await expect(removeCustomerAlias(b.production, customerAlias.id)).rejects.toThrow(ForbiddenError);
    await expect(matchProductName(b.baker, { name: "Rye", productId: loaf })).rejects.toThrow(ForbiddenError);
    await expect(matchCustomerName(b.baker, { name: "Fernwood", customerId: fernwood })).rejects.toThrow(ForbiddenError);
    await expect(confirmNewCustomer(b.baker, { name: "Someone" })).rejects.toThrow(ForbiddenError);
    await expect(listProductAliases(b.baker)).rejects.toThrow(ForbiddenError);
    await expect(confirmNewCustomer(b.production, { name: "fernwood cafe" })).rejects.toThrow(ValidationError);
    await expect(confirmNewCustomer(b.production, { name: "Saltbush Deli" })).rejects.toThrow(ValidationError);

    await removeProductAlias(b.admin, productAlias.id);
    await removeCustomerAlias(b.admin, customerAlias.id);
    expect(await listProductAliases(b.production)).toEqual([]);
    expect(await listCustomerAliases(b.production)).toEqual([]);
  });

  it("aliases never leak across Organizations", async () => {
    const a = await bakery("bakery-a");
    const b = await bakery("bakery-b");
    const aLoaf = await productId(a.admin, "Sourdough Loaf");
    const aFernwood = await customerId(a.admin, "Fernwood Café");
    const aProductAlias = await matchProductName(a.production, { name: "Sourdough", productId: aLoaf });
    const aCustomerAlias = await matchCustomerName(a.production, { name: "Fernwood Cafe", customerId: aFernwood });

    expect(await listProductAliases(b.admin)).toEqual([]);
    expect(await listCustomerAliases(b.admin)).toEqual([]);
    await expect(matchProductName(b.production, { name: "Rye", productId: aLoaf })).rejects.toThrow(NotFoundError);
    await expect(matchCustomerName(b.production, { name: "Fern", customerId: aFernwood })).rejects.toThrow(NotFoundError);
    await expect(removeProductAlias(b.admin, aProductAlias.id)).rejects.toThrow(NotFoundError);
    await expect(removeCustomerAlias(b.admin, aCustomerAlias.id)).rejects.toThrow(NotFoundError);
    // The same names are free in B, and B's matches don't touch A's.
    const bLoaf = await productId(b.admin, "Sourdough Loaf");
    await matchProductName(b.production, { name: "Sourdough", productId: bLoaf });
    await createCustomer(b.admin, { name: "Fernwood Cafe" });
    expect(await listProductAliases(a.admin)).toEqual([aProductAlias]);
    expect(await listCustomerAliases(a.admin)).toEqual([aCustomerAlias]);
  });
});
