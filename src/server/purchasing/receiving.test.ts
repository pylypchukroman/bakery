import { describe, expect, it } from "vitest";
import { createOrganizationWithAdmin } from "../organizations";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { RequestContext } from "../request-context";
import { createStockItem } from "../stock";
import {
  createPurchaseOrder,
  createReceivedPurchaseOrder,
  createSupplier,
  deletePurchaseOrder,
  getPurchaseOrder,
  listOpenPurchaseOrders,
  listReceivedPurchaseOrders,
  receivePurchaseOrder,
  updatePurchaseOrder,
} from ".";

async function bakery(slug = "bakery-a", timezone = "Australia/Sydney"): Promise<RequestContext> {
  const org = await createOrganizationWithAdmin({
    name: `Bakery ${slug}`,
    slug,
    timezone,
    admin: { name: "Admin", email: `admin@${slug}.test`, password: "password-123-abc" },
  });
  return { ...org, role: "org_admin" };
}

/** Allied Mills, with flour (kg) and bags (each), and an open Purchase Order of 50 kg flour and 500 bags for 2026-12-29. */
async function openFlourOrder(admin: RequestContext) {
  const mills = await createSupplier(admin, { name: "Allied Mills", deliveryWeekdays: [2, 5] });
  const flour = await createStockItem(admin, { name: "Flour", kind: "ingredient", unit: "kg" });
  const bags = await createStockItem(admin, { name: "Bags", kind: "packaging", unit: "each" });
  const { id } = await createPurchaseOrder(admin, {
    supplierId: mills.id,
    expectedDeliveryDate: "2026-12-29",
    lines: [
      { stockItemId: flour.id, quantity: "50" },
      { stockItemId: bags.id, quantity: "500" },
    ],
  });
  return { mills, flour, bags, id };
}

// Sunday 2026-12-27 at 11:00 in Sydney (UTC+11).
const SUNDAY_MORNING = new Date("2026-12-27T00:00:00Z");

describe("purchasing: receiving Purchase Orders", () => {
  it("receives the quantities actually delivered on the date given; it leaves the open list for the received list", async () => {
    const admin = await bakery();
    const { mills, flour, bags, id } = await openFlourOrder(admin);

    await receivePurchaseOrder(
      admin,
      id,
      {
        receivedDate: "2026-12-26",
        lines: [
          { stockItemId: flour.id, quantity: "37.5" },
          { stockItemId: bags.id, quantity: "0" },
        ],
      },
      SUNDAY_MORNING,
    );

    expect(await listOpenPurchaseOrders(admin)).toEqual([]);
    expect(await listReceivedPurchaseOrders(admin)).toEqual([
      {
        id,
        supplierId: mills.id,
        supplierName: "Allied Mills",
        expectedDeliveryDate: "2026-12-29",
        receivedDate: "2026-12-26",
        lines: [
          { stockItemId: bags.id, name: "Bags", unit: "each", orderedQuantity: "500", receivedQuantity: "0" },
          { stockItemId: flour.id, name: "Flour", unit: "kg", orderedQuantity: "50", receivedQuantity: "37.5" },
        ],
      },
    ]);
  });

  it("is received today in the Organization's timezone by default, and a future date is refused", async () => {
    // 2026-12-27 13:30 UTC is Monday 28 at 00:30 in Sydney (UTC+11), still Sunday 27 at 21:30 in Perth (UTC+8).
    const justAfterSydneyMidnight = new Date("2026-12-27T13:30:00Z");
    const sydney = await bakery("bakery-a", "Australia/Sydney");
    const perth = await bakery("bakery-b", "Australia/Perth");
    const inSydney = await openFlourOrder(sydney);
    const inPerth = await openFlourOrder(perth);
    const everything = (o: { flour: { id: string }; bags: { id: string } }) => [
      { stockItemId: o.flour.id, quantity: "50" },
      { stockItemId: o.bags.id, quantity: "500" },
    ];

    await expect(
      receivePurchaseOrder(perth, inPerth.id, { receivedDate: "2026-12-28", lines: everything(inPerth) }, justAfterSydneyMidnight),
    ).rejects.toThrow(new ValidationError("The received date can't be in the future."));
    await expect(
      receivePurchaseOrder(sydney, inSydney.id, { receivedDate: "2026-12-29", lines: everything(inSydney) }, justAfterSydneyMidnight),
    ).rejects.toThrow(new ValidationError("The received date can't be in the future."));
    await expect(
      receivePurchaseOrder(sydney, inSydney.id, { receivedDate: "2026-02-30", lines: everything(inSydney) }, justAfterSydneyMidnight),
    ).rejects.toThrow(new ValidationError("The received date must be a real date (yyyy-mm-dd)."));
    expect(await listReceivedPurchaseOrders(sydney)).toEqual([]);

    await receivePurchaseOrder(sydney, inSydney.id, { lines: everything(inSydney) }, justAfterSydneyMidnight);
    await receivePurchaseOrder(perth, inPerth.id, { receivedDate: "", lines: everything(inPerth) }, justAfterSydneyMidnight);

    expect((await listReceivedPurchaseOrders(sydney)).map((o) => o.receivedDate)).toEqual(["2026-12-28"]);
    expect((await listReceivedPurchaseOrders(perth)).map((o) => o.receivedDate)).toEqual(["2026-12-27"]);
  });

  it("a received Purchase Order is fixed: a second receive, an edit or a delete is refused and changes nothing", async () => {
    const admin = await bakery();
    const { flour, bags, id } = await openFlourOrder(admin);
    const lines = [
      { stockItemId: flour.id, quantity: "50" },
      { stockItemId: bags.id, quantity: "480" },
    ];
    await receivePurchaseOrder(admin, id, { receivedDate: "2026-12-26", lines }, SUNDAY_MORNING);
    const fixed = new ValidationError("This Purchase Order has been received; it can't be changed, deleted or received again.");

    await expect(
      receivePurchaseOrder(admin, id, { receivedDate: "2026-12-27", lines: [{ stockItemId: flour.id, quantity: "1" }, { stockItemId: bags.id, quantity: "1" }] }, SUNDAY_MORNING),
    ).rejects.toThrow(fixed);
    await expect(
      updatePurchaseOrder(admin, id, { expectedDeliveryDate: "2027-01-01", lines: [{ stockItemId: flour.id, quantity: "5" }] }),
    ).rejects.toThrow(fixed);
    await expect(deletePurchaseOrder(admin, id)).rejects.toThrow(fixed);
    await expect(getPurchaseOrder(admin, id)).rejects.toThrow(NotFoundError);

    expect(await listReceivedPurchaseOrders(admin)).toMatchObject([
      {
        id,
        expectedDeliveryDate: "2026-12-29",
        receivedDate: "2026-12-26",
        lines: [
          { name: "Bags", orderedQuantity: "500", receivedQuantity: "480" },
          { name: "Flour", orderedQuantity: "50", receivedQuantity: "50" },
        ],
      },
    ]);
  });

  it("received now: an unplanned delivery is recorded as a Purchase Order already received, in one step", async () => {
    const admin = await bakery();
    const market = await createSupplier(admin, { name: "Market" });
    const butter = await createStockItem(admin, { name: "Butter", kind: "ingredient", unit: "kg" });
    const eggs = await createStockItem(admin, { name: "Eggs", kind: "ingredient", unit: "each" });

    const { id } = await createReceivedPurchaseOrder(
      admin,
      {
        supplierId: market.id,
        lines: [
          { stockItemId: butter.id, quantity: "12.5" },
          { stockItemId: eggs.id, quantity: "180" },
        ],
      },
      SUNDAY_MORNING,
    );
    await expect(
      createReceivedPurchaseOrder(admin, { supplierId: market.id, receivedDate: "2026-12-28", lines: [{ stockItemId: eggs.id, quantity: "30" }] }, SUNDAY_MORNING),
    ).rejects.toThrow(new ValidationError("The received date can't be in the future."));
    await expect(
      createReceivedPurchaseOrder(admin, { supplierId: market.id, lines: [{ stockItemId: eggs.id, quantity: "0" }] }, SUNDAY_MORNING),
    ).rejects.toThrow(new ValidationError("Eggs: enter more than 0 each, as a whole number."));

    expect(await listOpenPurchaseOrders(admin)).toEqual([]);
    expect(await listReceivedPurchaseOrders(admin)).toEqual([
      {
        id,
        supplierId: market.id,
        supplierName: "Market",
        expectedDeliveryDate: "2026-12-27",
        receivedDate: "2026-12-27",
        lines: [
          { stockItemId: butter.id, name: "Butter", unit: "kg", orderedQuantity: "12.5", receivedQuantity: "12.5" },
          { stockItemId: eggs.id, name: "Eggs", unit: "each", orderedQuantity: "180", receivedQuantity: "180" },
        ],
      },
    ]);
  });
});

describe("purchasing: receiving refusals, access and tenancy", () => {
  it("refuses a receipt missing a line, with a negative or badly written quantity, or a Stock Item not on the Purchase Order", async () => {
    const admin = await bakery();
    const { flour, bags, id } = await openFlourOrder(admin);
    const yeast = await createStockItem(admin, { name: "Yeast", kind: "ingredient", unit: "kg" });
    const flourMessage = "Flour: enter the quantity received in kg, 0 or more, written like 12.5 or 0.5, with at most 3 decimals.";

    const refusals: [{ stockItemId: string; quantity: string }[], string][] = [
      [[{ stockItemId: bags.id, quantity: "500" }], flourMessage],
      [[{ stockItemId: flour.id, quantity: "-1" }, { stockItemId: bags.id, quantity: "500" }], flourMessage],
      [[{ stockItemId: flour.id, quantity: "1.0005" }, { stockItemId: bags.id, quantity: "500" }], flourMessage],
      [
        [{ stockItemId: flour.id, quantity: "50" }, { stockItemId: bags.id, quantity: "499.5" }],
        "Bags: enter the quantity received in each, 0 or more, as a whole number.",
      ],
      [
        [{ stockItemId: flour.id, quantity: "50" }, { stockItemId: bags.id, quantity: "500" }, { stockItemId: yeast.id, quantity: "1" }],
        "Only the Stock Items on the Purchase Order can be received.",
      ],
    ];
    for (const [lines, message] of refusals) {
      await expect(receivePurchaseOrder(admin, id, { lines }, SUNDAY_MORNING), message).rejects.toThrow(new ValidationError(message));
    }

    expect(await listReceivedPurchaseOrders(admin)).toEqual([]);
    expect((await listOpenPurchaseOrders(admin)).map((o) => o.id)).toEqual([id]);
  });

  it("production receives like org_admin; a baker is refused receiving, received now and the received list", async () => {
    const admin = await bakery();
    const { mills, flour, bags, id } = await openFlourOrder(admin);
    const production: RequestContext = { ...admin, role: "production" };
    const baker: RequestContext = { ...admin, role: "baker" };
    const lines = [
      { stockItemId: flour.id, quantity: "50" },
      { stockItemId: bags.id, quantity: "500" },
    ];

    await expect(receivePurchaseOrder(baker, id, { lines }, SUNDAY_MORNING)).rejects.toThrow(ForbiddenError);
    await expect(createReceivedPurchaseOrder(baker, { supplierId: mills.id, lines }, SUNDAY_MORNING)).rejects.toThrow(ForbiddenError);
    await expect(listReceivedPurchaseOrders(baker)).rejects.toThrow(ForbiddenError);

    await receivePurchaseOrder(production, id, { lines }, SUNDAY_MORNING);
    await createReceivedPurchaseOrder(production, { supplierId: mills.id, lines }, SUNDAY_MORNING);
    expect((await listReceivedPurchaseOrders(production)).map((o) => o.receivedDate)).toEqual(["2026-12-27", "2026-12-27"]);
  });

  it("another Organization's Purchase Order reads as not found to receive, and its received list stays its own", async () => {
    const adminA = await bakery("bakery-a");
    const adminB = await bakery("bakery-b");
    const a = await openFlourOrder(adminA);
    const b = await openFlourOrder(adminB);
    const lines = [
      { stockItemId: a.flour.id, quantity: "50" },
      { stockItemId: a.bags.id, quantity: "500" },
    ];

    await expect(receivePurchaseOrder(adminB, a.id, { lines }, SUNDAY_MORNING)).rejects.toThrow(new NotFoundError("Purchase Order"));
    await expect(
      createReceivedPurchaseOrder(adminB, { supplierId: a.mills.id, lines: [{ stockItemId: b.flour.id, quantity: "1" }] }, SUNDAY_MORNING),
    ).rejects.toThrow(new NotFoundError("Supplier"));
    await expect(
      createReceivedPurchaseOrder(adminB, { supplierId: b.mills.id, lines: [{ stockItemId: a.flour.id, quantity: "1" }] }, SUNDAY_MORNING),
    ).rejects.toThrow(new NotFoundError("Stock Item"));
    await receivePurchaseOrder(adminA, a.id, { lines }, SUNDAY_MORNING);

    expect(await listReceivedPurchaseOrders(adminB)).toEqual([]);
    expect((await listReceivedPurchaseOrders(adminA)).map((o) => o.id)).toEqual([a.id]);
  });
});
