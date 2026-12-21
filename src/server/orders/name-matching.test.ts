import { describe, expect, it } from "vitest";
import {
  EXAMPLE_PRODUCTS,
  exampleBakery as bakery,
  exampleSheet as workbook,
  newBakery,
} from "../../../tests/support/example-sheets";
import {
  confirmNewCustomer,
  createProduct,
  listCustomers,
  listProducts,
  matchCustomerName,
  matchProductName,
  removeProductAlias,
} from "../catalog";
import type { RequestContext } from "../request-context";
import { getOrder, importOrderSheet, listOrders, previewOrderSheet } from ".";

const ALL = { from: "2026-01-01", to: "2027-12-31" };

async function productId(ctx: RequestContext, name: string) {
  return (await listProducts(ctx)).find((p) => p.name === name)!.id;
}

async function customerId(ctx: RequestContext, name: string) {
  return (await listCustomers(ctx)).find((c) => c.name === name)!.id;
}

describe("Order Sheet import: matching unknown names", () => {
  it('lists "Sourdough" as an unknown Product name; once matched to Sourdough Loaf it no longer appears', async () => {
    const b = await bakery();
    const before = await previewOrderSheet(b.production, workbook("orders-example-errors.xlsx"));
    expect(before.unknownProducts).toEqual([{ name: "Sourdough", rowCount: 1 }]);

    await matchProductName(b.production, { name: "Sourdough", productId: await productId(b.production, "Sourdough Loaf") });

    const after = await previewOrderSheet(b.production, workbook("orders-example-errors.xlsx"));
    expect(after.unknownProducts).toEqual([]);
  });

  it("after matching a Product and a Customer name, the import stores the lines against the matched records, whatever the case and spacing", async () => {
    const b = await bakery();
    const before = await previewOrderSheet(b.production, workbook("orders-example-names.xlsx"));
    expect(before).toMatchObject({
      unknownCustomers: [{ name: "Fernwood Cafe", rowCount: 2 }],
      unknownProducts: [{ name: "Sourdough", rowCount: 2 }],
      canImport: false,
    });

    await matchProductName(b.production, { name: "Sourdough", productId: await productId(b.production, "Sourdough Loaf") });
    await matchCustomerName(b.production, { name: "Fernwood Cafe", customerId: await customerId(b.production, "Fernwood Café") });

    expect(await previewOrderSheet(b.production, workbook("orders-example-names.xlsx"))).toMatchObject({
      unknownCustomers: [],
      unknownProducts: [],
      created: 2,
      canImport: true,
    });
    await importOrderSheet(b.production, workbook("orders-example-names.xlsx"));
    const orders = await listOrders(b.production, ALL);
    const lines = await Promise.all(
      orders.map(async (o) => [o.customer.name, (await getOrder(b.production, o.id)).lines.map((l) => [l.productName, l.quantity])]),
    );
    expect(lines).toEqual([
      ["Fernwood Café", [["Croissant", 24], ["Sourdough Loaf", 8]]],
      ["Bluegum Kitchen", [["Brioche Bun", 30], ["Sourdough Loaf", 6]]],
    ]);
  });

  it("with an empty Customer list, the preview lists all 8 Customer names; once confirmed as new Customers, production can import", async () => {
    const b = await newBakery("no-customers");
    for (const name of EXAMPLE_PRODUCTS) await createProduct(b.admin, { name });
    const before = await previewOrderSheet(b.production, workbook("orders-example.xlsx"));
    expect(before.unknownProducts).toEqual([]);
    expect(before.unknownCustomers.map((n) => n.name)).toEqual([
      "Bluegum Kitchen",
      "Copperleaf Hotel",
      "Fernwood Café",
      "Juniper & Oak Café",
      "Little Lantern Espresso",
      "Northgate Grocer",
      "Pebble Point Kiosk",
      "Saltbush Deli",
    ]);

    for (const { name } of before.unknownCustomers) await confirmNewCustomer(b.production, { name });

    expect((await listCustomers(b.production)).map((c) => [c.name, c.active, c.deliveryWeekdays])).toContainEqual([
      "Fernwood Café",
      true,
      [],
    ]);
    expect(await importOrderSheet(b.production, workbook("orders-example.xlsx"))).toMatchObject({ created: 358 });
  });

  it("a match applies only to its own Organization, and removing it makes the name unknown again", async () => {
    const a = await bakery("bakery-a");
    const b = await bakery("bakery-b");
    const alias = await matchProductName(a.production, {
      name: "Sourdough",
      productId: await productId(a.production, "Sourdough Loaf"),
    });

    expect((await previewOrderSheet(b.production, workbook("orders-example-errors.xlsx"))).unknownProducts).toEqual([
      { name: "Sourdough", rowCount: 1 },
    ]);

    await removeProductAlias(a.admin, alias.id);
    expect((await previewOrderSheet(a.production, workbook("orders-example-errors.xlsx"))).unknownProducts).toEqual([
      { name: "Sourdough", rowCount: 1 },
    ]);
  });
});
