import { describe, expect, it } from "vitest";
import { exampleBakery as bakery, exampleSheet as workbook } from "../../../tests/support/example-sheets";
import { importOrderSheet, listImports, listOrders, previewOrderSheet } from ".";

const ALL = { from: "2026-01-01", to: "2027-12-31" };

describe("Order Sheet import checks: orders-example-errors.xlsx", () => {
  it("reports every row error at once, with Excel row numbers", async () => {
    const b = await bakery();

    const preview = await previewOrderSheet(b.production, workbook("orders-example-errors.xlsx"));

    expect(preview.fileErrors).toEqual([]);
    expect(preview.rowErrors.map((e) => [e.row, e.column])).toEqual([
      [5, "Quantity"], // "six"
      [6, "Quantity"], // -4
      [8, "Customer"], // missing
      [9, "Delivery Date"], // "next Tuesday"
      [10, "Quantity"], // 12.5
      [11, "Source"], // "Fax"
    ]);
    expect(preview.rowErrors.map((e) => e.message)).toEqual([
      expect.stringMatching(/must be a number/),
      expect.stringMatching(/greater than zero/),
      expect.stringMatching(/Customer is missing/),
      expect.stringMatching(/must be a date/),
      expect.stringMatching(/whole number/),
      expect.stringMatching(/Source must be one of Ordermentum, Phone, WhatsApp, Email, Other/),
    ]);
    expect(preview.canImport).toBe(false);
  });

  it("reports the duplicate Croissant and the mixed Sources as Order errors, including rows that have row errors", async () => {
    const b = await bakery();

    const preview = await previewOrderSheet(b.production, workbook("orders-example-errors.xlsx"));

    expect(preview.orderErrors).toEqual([
      { customer: "Fernwood Café", deliveryDate: "2026-12-22", rows: [2, 4], message: expect.stringMatching(/Croissant appears 2 times/) },
      { customer: "Saltbush Deli", deliveryDate: "2026-12-22", rows: [5, 6, 7], message: expect.stringMatching(/different Sources \(WhatsApp, Phone\)/) },
    ]);
  });

  it('matches "Northgate Grocer " (trailing space) to the existing Customer without an error, and lists "Sourdough" as unknown', async () => {
    const b = await bakery();

    const preview = await previewOrderSheet(b.production, workbook("orders-example-errors.xlsx"));

    expect(preview.unknownCustomers).toEqual([]);
    expect(preview.unknownProducts).toEqual([{ name: "Sourdough", rowCount: 1 }]);
    expect(preview.rowErrors.filter((e) => e.row === 12)).toEqual([]);
    expect(preview.orderErrors.filter((e) => e.rows.includes(12))).toEqual([]);
  });

  it("importing it writes nothing, not even its valid Orders", async () => {
    const b = await bakery();

    await expect(importOrderSheet(b.production, workbook("orders-example-errors.xlsx"))).rejects.toThrow(
      /Nothing was imported.*6 row errors; 2 Order errors; unknown Product names: Sourdough/,
    );

    expect(await listOrders(b.production, ALL)).toEqual([]);
    expect(await listImports(b.production)).toEqual([]);
  });
});

describe("Order Sheet import checks: file errors", () => {
  it("a sheet without a Quantity column gives one file-level error and no row errors, and imports nothing", async () => {
    const b = await bakery();

    const preview = await previewOrderSheet(b.production, workbook("orders-example-no-quantity.xlsx"));

    expect(preview.fileErrors).toEqual(["The sheet is missing the required column Quantity."]);
    expect(preview).toMatchObject({ rowErrors: [], orderErrors: [], created: 0, canImport: false });
    await expect(importOrderSheet(b.production, workbook("orders-example-no-quantity.xlsx"))).rejects.toThrow(
      /missing the required column Quantity/,
    );
    expect(await listImports(b.production)).toEqual([]);
  });
});
