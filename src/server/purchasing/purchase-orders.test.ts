import { describe, expect, it } from "vitest";
import { createOrganizationWithAdmin } from "../organizations";
import type { RequestContext } from "../request-context";
import { createStockItem, deactivateStockItem } from "../stock";
import {
  createPurchaseOrder,
  createSupplier,
  deactivateSupplier,
  deletePurchaseOrder,
  getPurchaseOrder,
  listOpenPurchaseOrders,
  nextDeliveryToOrderFor,
  updatePurchaseOrder,
} from ".";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";

async function bakery(slug = "bakery-a", timezone = "Australia/Sydney"): Promise<RequestContext> {
  const org = await createOrganizationWithAdmin({
    name: `Bakery ${slug}`,
    slug,
    timezone,
    admin: { name: "Admin", email: `admin@${slug}.test`, password: "password-123-abc" },
  });
  return { ...org, role: "org_admin" };
}

/** Allied Mills delivers on Tuesday and Friday; order 2 days before, by 14:00. Flour in kg, bags each. */
async function millsAndStock(admin: RequestContext) {
  const mills = await createSupplier(admin, {
    name: "Allied Mills",
    deliveryWeekdays: [2, 5],
    deadlineDaysBefore: 2,
    deadlineTime: "14:00",
  });
  const flour = await createStockItem(admin, { name: "Flour", kind: "ingredient", unit: "kg" });
  const bags = await createStockItem(admin, { name: "Bags", kind: "packaging", unit: "each" });
  return { mills, flour, bags };
}

describe("purchasing: Purchase Orders", () => {
  it("a Purchase Order is created for a Supplier and read back with its expected date and lines, by Stock Item name", async () => {
    const admin = await bakery();
    const { mills, flour, bags } = await millsAndStock(admin);

    const { id } = await createPurchaseOrder(admin, {
      supplierId: mills.id,
      expectedDeliveryDate: "2027-01-05",
      lines: [
        { stockItemId: flour.id, quantity: " 50.5 " },
        { stockItemId: bags.id, quantity: "500" },
      ],
    });

    expect(await getPurchaseOrder(admin, id)).toEqual({
      id,
      supplierId: mills.id,
      supplierName: "Allied Mills",
      expectedDeliveryDate: "2027-01-05",
      lines: [
        { stockItemId: bags.id, name: "Bags", unit: "each", quantity: "500" },
        { stockItemId: flour.id, name: "Flour", unit: "kg", quantity: "50.5" },
      ],
    });
  });

  it("lists open Purchase Orders by expected date; an open one is edited and another deleted", async () => {
    const admin = await bakery();
    const { mills, flour, bags } = await millsAndStock(admin);
    const dairy = await createSupplier(admin, { name: "Dairy Co", deliveryWeekdays: [1] });
    const butter = await createStockItem(admin, { name: "Butter", kind: "ingredient", unit: "kg" });
    const flourOrder = await createPurchaseOrder(admin, {
      supplierId: mills.id,
      expectedDeliveryDate: "2027-01-08",
      lines: [{ stockItemId: flour.id, quantity: "25" }],
    });
    const butterOrder = await createPurchaseOrder(admin, {
      supplierId: dairy.id,
      expectedDeliveryDate: "2027-01-04",
      lines: [{ stockItemId: butter.id, quantity: "10" }],
    });

    expect((await listOpenPurchaseOrders(admin)).map((o) => [o.supplierName, o.expectedDeliveryDate])).toEqual([
      ["Dairy Co", "2027-01-04"],
      ["Allied Mills", "2027-01-08"],
    ]);

    await updatePurchaseOrder(admin, flourOrder.id, {
      expectedDeliveryDate: "2027-01-01",
      lines: [
        { stockItemId: bags.id, quantity: "1000" },
        { stockItemId: flour.id, quantity: "50.125" },
      ],
    });
    await deletePurchaseOrder(admin, butterOrder.id);

    expect(await listOpenPurchaseOrders(admin)).toEqual([
      {
        id: flourOrder.id,
        supplierId: mills.id,
        supplierName: "Allied Mills",
        expectedDeliveryDate: "2027-01-01",
        lines: [
          { stockItemId: bags.id, name: "Bags", unit: "each", quantity: "1000" },
          { stockItemId: flour.id, name: "Flour", unit: "kg", quantity: "50.125" },
        ],
      },
    ]);
    await expect(getPurchaseOrder(admin, butterOrder.id)).rejects.toThrow(NotFoundError);
    await expect(deletePurchaseOrder(admin, butterOrder.id)).rejects.toThrow(NotFoundError);
  });
});

describe("purchasing: Purchase Order refusals", () => {
  it("refuses bad lines on create and on edit, and saves nothing", async () => {
    const admin = await bakery();
    const { mills, flour, bags } = await millsAndStock(admin);
    const yeast = await createStockItem(admin, { name: "Yeast", kind: "ingredient", unit: "kg" });
    await deactivateStockItem(admin, yeast.id);
    const kept = { supplierId: mills.id, expectedDeliveryDate: "2027-01-05", lines: [{ stockItemId: flour.id, quantity: "25" }] };
    const { id } = await createPurchaseOrder(admin, kept);

    const refusals: [{ stockItemId: string; quantity: string }[], string][] = [
      [[], "Enter a quantity for at least one Stock Item."],
      [
        [
          { stockItemId: flour.id, quantity: "25" },
          { stockItemId: flour.id, quantity: "5" },
        ],
        "Flour is on the Purchase Order twice.",
      ],
      [[{ stockItemId: flour.id, quantity: "0" }], "Flour: enter more than 0 kg, written like 12.5 or 0.5, with at most 3 decimals."],
      [[{ stockItemId: flour.id, quantity: "-2" }], "Flour: enter more than 0 kg, written like 12.5 or 0.5, with at most 3 decimals."],
      [[{ stockItemId: flour.id, quantity: "" }], "Flour: enter more than 0 kg, written like 12.5 or 0.5, with at most 3 decimals."],
      [[{ stockItemId: flour.id, quantity: "1.0005" }], "Flour: enter more than 0 kg, written like 12.5 or 0.5, with at most 3 decimals."],
      [[{ stockItemId: bags.id, quantity: "1.005" }], "Bags: enter more than 0 each, written like 12.5 or 0.5, with at most 2 decimals."],
      [[{ stockItemId: yeast.id, quantity: "1" }], "Yeast is inactive and can't be ordered."],
    ];
    for (const [lines, message] of refusals) {
      await expect(createPurchaseOrder(admin, { ...kept, lines }), message).rejects.toThrow(new ValidationError(message));
      await expect(updatePurchaseOrder(admin, id, { expectedDeliveryDate: "2027-01-08", lines }), message).rejects.toThrow(
        new ValidationError(message),
      );
    }

    expect(await listOpenPurchaseOrders(admin)).toMatchObject([
      { id, expectedDeliveryDate: "2027-01-05", lines: [{ name: "Flour", quantity: "25" }] },
    ]);
  });

  it("refuses an inactive Supplier and an expected date that isn't a real date, and saves nothing", async () => {
    const admin = await bakery();
    const { mills, flour } = await millsAndStock(admin);
    const lines = [{ stockItemId: flour.id, quantity: "25" }];
    const { id } = await createPurchaseOrder(admin, { supplierId: mills.id, expectedDeliveryDate: "2027-01-05", lines });

    await expect(createPurchaseOrder(admin, { supplierId: mills.id, expectedDeliveryDate: "2027-02-30", lines })).rejects.toThrow(
      new ValidationError("The expected delivery date must be a real date (yyyy-mm-dd)."),
    );
    await expect(updatePurchaseOrder(admin, id, { expectedDeliveryDate: "", lines })).rejects.toThrow(
      new ValidationError("The expected delivery date must be a real date (yyyy-mm-dd)."),
    );
    await deactivateSupplier(admin, mills.id);
    await expect(createPurchaseOrder(admin, { supplierId: mills.id, expectedDeliveryDate: "2027-01-08", lines })).rejects.toThrow(
      new ValidationError("Allied Mills is inactive and can't be ordered from."),
    );

    expect((await listOpenPurchaseOrders(admin)).map((o) => [o.id, o.expectedDeliveryDate])).toEqual([[id, "2027-01-05"]]);
  });
});

describe("purchasing: the next delivery you can still order for", () => {
  // Sydney is on daylight time (UTC+11) in late December. Sunday 2026-12-27:
  // the Tuesday 2026-12-29 delivery's deadline is 2 days before, Sunday 27 at 14:00 (03:00 UTC);
  // the next delivery is Friday 2027-01-01, deadline Wednesday 30 at 14:00.
  it("is the earliest delivery day whose deadline is still ahead, in the Organization's timezone", async () => {
    const admin = await bakery();
    const { mills } = await millsAndStock(admin);

    expect(await nextDeliveryToOrderFor(admin, mills.id, new Date("2026-12-27T02:59:59Z"))).toBe("2026-12-29");
  });

  it("moves to the following delivery day once the deadline has passed, even while it is still before 14:00 in UTC", async () => {
    const admin = await bakery();
    const { mills } = await millsAndStock(admin);

    // 14:00 Sydney on Sunday, 03:00 UTC.
    expect(await nextDeliveryToOrderFor(admin, mills.id, new Date("2026-12-27T03:00:00Z"))).toBe("2027-01-01");
    // Wednesday 30, 13:59 Sydney: still in time for Friday.
    expect(await nextDeliveryToOrderFor(admin, mills.id, new Date("2026-12-30T02:59:00Z"))).toBe("2027-01-01");
    // Wednesday 30, 14:00 Sydney: next is Tuesday 2027-01-05 (deadline Sunday 3 at 14:00).
    expect(await nextDeliveryToOrderFor(admin, mills.id, new Date("2026-12-30T03:00:00Z"))).toBe("2027-01-05");
  });

  it("can be today's delivery with a same-day deadline, and is null for a Supplier with no delivery days", async () => {
    const admin = await bakery();
    const dairy = await createSupplier(admin, { name: "Dairy Co", deliveryWeekdays: [7], deadlineDaysBefore: 0, deadlineTime: "06:00" });
    const adHoc = await createSupplier(admin, { name: "Market" });

    // Sunday 27 at 05:30 Sydney (Saturday 18:30 UTC): today's 06:00 deadline is still ahead.
    expect(await nextDeliveryToOrderFor(admin, dairy.id, new Date("2026-12-26T18:30:00Z"))).toBe("2026-12-27");
    // Sunday 27 at 06:00 Sydney: next Sunday.
    expect(await nextDeliveryToOrderFor(admin, dairy.id, new Date("2026-12-26T19:00:00Z"))).toBe("2027-01-03");
    expect(await nextDeliveryToOrderFor(admin, adHoc.id, new Date("2026-12-26T19:00:00Z"))).toBeNull();
  });
});

describe("purchasing: Purchase Order access", () => {
  it("production records Purchase Orders like org_admin; a baker is refused every Purchase Order function", async () => {
    const admin = await bakery();
    const { mills, flour } = await millsAndStock(admin);
    const production: RequestContext = { ...admin, role: "production" };
    const baker: RequestContext = { ...admin, role: "baker" };
    const input = { supplierId: mills.id, expectedDeliveryDate: "2027-01-05", lines: [{ stockItemId: flour.id, quantity: "25" }] };

    const { id } = await createPurchaseOrder(production, input);
    await updatePurchaseOrder(production, id, { ...input, expectedDeliveryDate: "2027-01-08" });
    expect(await getPurchaseOrder(production, id)).toMatchObject({ expectedDeliveryDate: "2027-01-08" });
    expect(await nextDeliveryToOrderFor(production, mills.id, new Date("2026-12-27T02:59:59Z"))).toBe("2026-12-29");

    await expect(createPurchaseOrder(baker, input)).rejects.toThrow(ForbiddenError);
    await expect(listOpenPurchaseOrders(baker)).rejects.toThrow(ForbiddenError);
    await expect(getPurchaseOrder(baker, id)).rejects.toThrow(ForbiddenError);
    await expect(updatePurchaseOrder(baker, id, input)).rejects.toThrow(ForbiddenError);
    await expect(deletePurchaseOrder(baker, id)).rejects.toThrow(ForbiddenError);
    await expect(nextDeliveryToOrderFor(baker, mills.id)).rejects.toThrow(ForbiddenError);

    await deletePurchaseOrder(production, id);
    expect(await listOpenPurchaseOrders(admin)).toEqual([]);
  });

  it("another Organization's Supplier, Stock Item and Purchase Order ids read as not found", async () => {
    const adminA = await bakery("bakery-a");
    const adminB = await bakery("bakery-b", "Australia/Perth");
    const a = await millsAndStock(adminA);
    const b = await millsAndStock(adminB);
    const { id: orderA } = await createPurchaseOrder(adminA, {
      supplierId: a.mills.id,
      expectedDeliveryDate: "2027-01-05",
      lines: [{ stockItemId: a.flour.id, quantity: "25" }],
    });
    const lines = (stockItemId: string) => [{ stockItemId, quantity: "1" }];

    await expect(
      createPurchaseOrder(adminB, { supplierId: a.mills.id, expectedDeliveryDate: "2027-01-05", lines: lines(b.flour.id) }),
    ).rejects.toThrow(new NotFoundError("Supplier"));
    await expect(
      createPurchaseOrder(adminB, { supplierId: b.mills.id, expectedDeliveryDate: "2027-01-05", lines: lines(a.flour.id) }),
    ).rejects.toThrow(new NotFoundError("Stock Item"));
    await expect(nextDeliveryToOrderFor(adminB, a.mills.id)).rejects.toThrow(new NotFoundError("Supplier"));
    await expect(getPurchaseOrder(adminB, orderA)).rejects.toThrow(new NotFoundError("Purchase Order"));
    await expect(updatePurchaseOrder(adminB, orderA, { expectedDeliveryDate: "2027-01-08", lines: lines(b.flour.id) })).rejects.toThrow(
      new NotFoundError("Purchase Order"),
    );
    await expect(deletePurchaseOrder(adminB, orderA)).rejects.toThrow(new NotFoundError("Purchase Order"));
    // Bakery A can't put Bakery B's Stock Item on its own Purchase Order either.
    await expect(updatePurchaseOrder(adminA, orderA, { expectedDeliveryDate: "2027-01-08", lines: lines(b.flour.id) })).rejects.toThrow(
      new NotFoundError("Stock Item"),
    );

    expect(await listOpenPurchaseOrders(adminB)).toEqual([]);
    expect(await listOpenPurchaseOrders(adminA)).toMatchObject([
      { id: orderA, expectedDeliveryDate: "2027-01-05", lines: [{ stockItemId: a.flour.id, quantity: "25" }] },
    ]);
  });
});
