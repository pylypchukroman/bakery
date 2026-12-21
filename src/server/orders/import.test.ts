import { describe, expect, it } from "vitest";
import { exampleBakery as bakery, exampleSheet as workbook, newBakery } from "../../../tests/support/example-sheets";
import { ForbiddenError } from "../errors";
import { getOrder, importOrderSheet, listImports, listOrders, orderedTotals, previewOrderSheet, saveOrder } from ".";

const ALL = { from: "2026-01-01", to: "2027-12-31" };

describe("Order Sheet import", () => {
  it("importing the example creates 358 Orders and 1,331 lines for 8 Customers and 10 Products, 2026-09-28 to 2026-12-24", async () => {
    const b = await bakery();

    const result = await importOrderSheet(b.production, workbook("orders-example.xlsx"));

    expect(result).toMatchObject({
      created: 358,
      replaced: 0,
      unchanged: 0,
      dateRange: { from: "2026-09-28", to: "2026-12-24" },
    });
    const orders = await listOrders(b.production, ALL);
    expect(orders).toHaveLength(358);
    expect(orders.reduce((n, o) => n + o.lineCount, 0)).toBe(1331);
    expect(new Set(orders.map((o) => o.customer.name)).size).toBe(8);
    const totals = await orderedTotals(b.production, ALL);
    expect(new Set(totals.map((t) => t.productName)).size).toBe(10);
    expect(orders[0].deliveryDate).toBe("2026-09-28");
    expect(orders.at(-1)!.deliveryDate).toBe("2026-12-24");
  });

  it("after the import, ordered totals for the holiday Tuesday 2026-11-03 sum to 66 and Juniper & Oak Café has no Orders after 2026-11-21", async () => {
    const b = await bakery();
    await importOrderSheet(b.production, workbook("orders-example.xlsx"));

    const holiday = await orderedTotals(b.production, { from: "2026-11-03", to: "2026-11-03" });
    expect(holiday.reduce((n, t) => n + t.quantity, 0)).toBe(66);
    const juniper = (await listOrders(b.production, ALL)).filter((o) => o.customer.name === "Juniper & Oak Café");
    expect(juniper.length).toBeGreaterThan(0);
    expect(juniper.every((o) => o.deliveryDate <= "2026-11-21")).toBe(true);
    expect(juniper.at(-1)!.deliveryDate).toBe("2026-11-21");
  });

  it("importing the same file again reports 358 unchanged, and lists and totals stay the same", async () => {
    const b = await bakery();
    await importOrderSheet(b.production, workbook("orders-example.xlsx"));
    const ordersBefore = await listOrders(b.production, ALL);
    const totalsBefore = await orderedTotals(b.production, ALL);

    expect(await previewOrderSheet(b.production, workbook("orders-example.xlsx"))).toMatchObject({
      created: 0,
      replaced: 0,
      unchanged: 358,
      canImport: true,
    });
    const again = await importOrderSheet(b.production, workbook("orders-example.xlsx"));

    expect(again).toMatchObject({ created: 0, replaced: 0, unchanged: 358 });
    expect(await listOrders(b.production, ALL)).toEqual(ordersBefore);
    expect(await orderedTotals(b.production, ALL)).toEqual(totalsBefore);
  });

  it("a modified copy (one quantity changed, one line removed) replaces exactly that Order and leaves the rest unchanged", async () => {
    const b = await bakery();
    await importOrderSheet(b.production, workbook("orders-example.xlsx"));
    const before = await listOrders(b.production, ALL);

    const result = await importOrderSheet(b.production, workbook("orders-example-modified.xlsx"));

    expect(result).toMatchObject({ created: 0, replaced: 1, unchanged: 357 });
    const after = await listOrders(b.production, ALL);
    const changed = after.filter((o) => JSON.stringify(o) !== JSON.stringify(before.find((p) => p.id === o.id)));
    expect(changed.map((o) => [o.customer.name, o.deliveryDate])).toEqual([["Fernwood Café", "2026-12-01"]]);
    const fernwood = await getOrder(b.production, changed[0].id);
    expect(fernwood.lines.map((l) => [l.productName, l.quantity])).toEqual([
      ["Croissant", 27],
      ["Pain au Chocolat", 11],
      ["Sourdough Loaf", 12],
    ]);
    expect(fernwood.history.map((h) => [h.action, h.via])).toEqual([
      ["created", "import"],
      ["replaced", "import"],
    ]);
  });

  it("previewing a sheet that contains an Order edited by hand flags it as a hand-edited Order that will be replaced", async () => {
    const b = await bakery();
    await importOrderSheet(b.production, workbook("orders-example.xlsx"));
    const [order] = await listOrders(b.production, { from: "2026-12-01", to: "2026-12-01" });
    const edited = await getOrder(b.production, order.id);
    await saveOrder(b.admin, {
      customerId: edited.customer.id,
      deliveryDate: edited.deliveryDate,
      source: "phone",
      lines: edited.lines.map((l) => ({ productId: l.productId, quantity: l.quantity + 1 })),
    });

    const preview = await previewOrderSheet(b.production, workbook("orders-example.xlsx"));

    expect(preview).toMatchObject({ created: 0, replaced: 1, unchanged: 357, canImport: true });
    expect(preview.handEditedReplaced).toEqual([
      { orderId: order.id, customer: edited.customer, deliveryDate: "2026-12-01" },
    ]);
    // The preview wrote nothing: the hand edit is still there.
    expect((await getOrder(b.production, order.id)).source).toBe("phone");
  });

  it("the preview writes nothing", async () => {
    const b = await bakery();

    const preview = await previewOrderSheet(b.production, workbook("orders-example.xlsx"));

    expect(preview).toMatchObject({
      fileName: "orders-example.xlsx",
      fileErrors: [],
      rowErrors: [],
      orderErrors: [],
      unknownCustomers: [],
      unknownProducts: [],
      created: 358,
      replaced: 0,
      unchanged: 0,
      handEditedReplaced: [],
      dateRange: { from: "2026-09-28", to: "2026-12-24" },
      lineCount: 1331,
      canImport: true,
    });
    expect(await listOrders(b.production, ALL)).toEqual([]);
    expect(await listImports(b.production)).toEqual([]);
  });

  it("the import history lists who imported which file, when, and with what counts, newest first", async () => {
    const b = await bakery();
    const start = new Date();
    await importOrderSheet(b.production, workbook("orders-example.xlsx"));
    await importOrderSheet(b.admin, workbook("orders-example-modified.xlsx"));

    const history = await listImports(b.admin);

    expect(history).toMatchObject([
      {
        fileName: "orders-example-modified.xlsx",
        uploadedBy: { id: b.admin.userId, name: "Admin bakery-a" },
        created: 0,
        replaced: 1,
        unchanged: 357,
        dateRange: { from: "2026-09-28", to: "2026-12-24" },
      },
      {
        fileName: "orders-example.xlsx",
        uploadedBy: { id: b.production.userId },
        created: 358,
        replaced: 0,
        unchanged: 0,
        lineCount: 1331,
        dateRange: { from: "2026-09-28", to: "2026-12-24" },
      },
    ]);
    expect(history[1].importedAt.getTime()).toBeGreaterThanOrEqual(start.getTime() - 1000);
  });
});

describe("Order Sheet import: reading the sheet", () => {
  it("uses the Orders sheet, matches headers ignoring case, spaces and order, ignores extra columns and blank rows, and reads date cells and yyyy-mm-dd text", async () => {
    const b = await bakery();

    const preview = await previewOrderSheet(b.production, workbook("orders-example-layout.xlsx"));
    expect(preview).toMatchObject({
      fileErrors: [],
      rowErrors: [],
      created: 2,
      lineCount: 3,
      dateRange: { from: "2026-12-22", to: "2026-12-23" },
      canImport: true,
    });
    await importOrderSheet(b.production, workbook("orders-example-layout.xlsx"));

    const orders = await listOrders(b.production, ALL);
    expect(orders.map((o) => [o.customer.name, o.deliveryDate, o.source, o.orderRef, o.totalQuantity])).toEqual([
      ["Fernwood Café", "2026-12-22", "ordermentum", null, 24],
      ["Fernwood Café", "2026-12-23", "ordermentum", null, 28],
    ]);
  });

  it("keeps each Order's Order Ref and each line's Notes", async () => {
    const b = await bakery();
    await importOrderSheet(b.production, workbook("orders-example.xlsx"));

    const [holidayHotel] = await listOrders(b.production, { from: "2026-11-03", to: "2026-11-03" });
    const order = await getOrder(b.production, holidayHotel.id);

    expect(order.customer.name).toBe("Copperleaf Hotel");
    expect(order.orderRef).toMatch(/^OM-\d+$/);
    expect(order.lines.map((l) => l.notes).filter(Boolean)).toEqual(["Public holiday: reduced order"]);
  });
});

describe("Order Sheet import: files that can't be imported", () => {
  it.each([
    ["a file that isn't .xlsx", { bytes: Buffer.from("Delivery Date,Customer\n"), fileName: "orders.csv" }, /only \.xlsx/i],
    ["an unreadable file", { bytes: Buffer.from("not really a workbook"), fileName: "orders.xlsx" }, /couldn't be read/i],
    ["a file over 5 MB", { bytes: Buffer.alloc(5 * 1024 * 1024 + 1), fileName: "orders.xlsx" }, /larger than 5 MB/i],
  ])("rejects %s with a clear message and writes nothing", async (_, file, message) => {
    const b = await bakery();

    const preview = await previewOrderSheet(b.production, file);

    expect(preview.fileErrors).toEqual([expect.stringMatching(message)]);
    expect(preview.canImport).toBe(false);
    await expect(importOrderSheet(b.production, file)).rejects.toThrow(message);
    expect(await listImports(b.production)).toEqual([]);
  });

  it("blocks the import with a plain error while names are unknown, and writes nothing", async () => {
    const { production } = await newBakery("empty");

    const preview = await previewOrderSheet(production, workbook("orders-example.xlsx"));

    expect(preview.canImport).toBe(false);
    expect(preview.unknownCustomers.map((n) => n.name)).toHaveLength(8);
    expect(preview.unknownProducts.map((n) => n.name)).toHaveLength(10);
    await expect(importOrderSheet(production, workbook("orders-example.xlsx"))).rejects.toThrow(
      /unknown Customer names: .*Fernwood Café/,
    );
    expect(await listOrders(production, ALL)).toEqual([]);
  });
});

describe("Order Sheet import: roles and Organizations", () => {
  it("baker is refused on every import operation", async () => {
    const b = await bakery();

    await expect(previewOrderSheet(b.baker, workbook("orders-example.xlsx"))).rejects.toThrow(ForbiddenError);
    await expect(importOrderSheet(b.baker, workbook("orders-example.xlsx"))).rejects.toThrow(ForbiddenError);
    await expect(listImports(b.baker)).rejects.toThrow(ForbiddenError);
    expect(await listOrders(b.production, ALL)).toEqual([]);
  });

  it("one Organization's import is invisible to another, and never matches its names or replaces its Orders", async () => {
    const a = await bakery("bakery-a");
    const b = await bakery("bakery-b");
    await importOrderSheet(a.production, workbook("orders-example.xlsx"));

    expect(await listOrders(b.production, ALL)).toEqual([]);
    expect(await orderedTotals(b.production, ALL)).toEqual([]);
    expect(await listImports(b.production)).toEqual([]);
    // B's own import creates B's Orders from B's catalog; A's stay as they were.
    const aOrders = await listOrders(a.production, ALL);
    expect(await importOrderSheet(b.production, workbook("orders-example.xlsx"))).toMatchObject({ created: 358 });
    expect(await listOrders(a.production, ALL)).toEqual(aOrders);
    expect(await listImports(a.production)).toHaveLength(1);
    // A catalog with none of the sheet's names knows none of them, even if another Organization does.
    const empty = await previewOrderSheet((await newBakery("empty")).production, workbook("orders-example.xlsx"));
    expect(empty).toMatchObject({ created: 0, unchanged: 0, canImport: false });
    expect(empty.unknownCustomers).toHaveLength(8);
  });
});

