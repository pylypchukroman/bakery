import { describe, expect, it } from "vitest";
import { createCustomer, createProduct } from "../catalog";
import { createOrganizationWithAdmin, updateOrderCutoff } from "../organizations";
import { saveOrder } from "../orders";
import { createPrepWithRecipe, createProductWithRecipe, saveProductRecipe } from "../recipes";
import type { RequestContext } from "../request-context";
import { createStockItem, deactivateStockItem, saveStockCount, setStockItemPurchasing } from "../stock";
import { ForbiddenError } from "../errors";
import { createPurchaseOrder, createReceivedPurchaseOrder, createSupplier, deactivateSupplier, getPurchaseList } from ".";

// Every date here is in March 2026 in Australia/Sydney, which is on daylight time (UTC+11):
// Sat 28 Feb, Sun 1 Mar, Mon 2, Tue 3, Wed 4, Thu 5, Fri 6, Sat 7, Sun 8, Mon 9, Tue 10.

/** An instant on the bakery's wall clock in Sydney, March 2026: at("2026-03-01", "09:00"). */
function at(date: string, time: string): Date {
  return new Date(`${date}T${time}:00+11:00`);
}

async function bakery(slug = "bakery-a"): Promise<RequestContext> {
  const org = await createOrganizationWithAdmin({
    name: `Bakery ${slug}`,
    slug,
    timezone: "Australia/Sydney",
    admin: { name: "Admin", email: `admin@${slug}.test`, password: "password-123-abc" },
  });
  return { ...org, role: "org_admin" };
}

/**
 * Allied Mills delivers on Tuesday and Friday; order 2 days before, by 14:00. Flour (kg) comes from
 * them in 25 kg bags. A loaf uses 500 g of flour. Flour was counted at 40 kg on Saturday 28 Feb.
 */
async function loaves(admin: RequestContext, purchasing: { packSize: string | null; safetyStock: string }) {
  const mills = await createSupplier(admin, { name: "Allied Mills", deliveryWeekdays: [2, 5], deadlineDaysBefore: 2, deadlineTime: "14:00" });
  const flour = await createStockItem(admin, { name: "Flour", kind: "ingredient", unit: "kg" });
  await setStockItemPurchasing(admin, flour.id, { supplierId: mills.id, ...purchasing });
  const loaf = await createProduct(admin, { name: "Loaf" });
  await saveProductRecipe(admin, loaf.id, { lines: [{ componentKind: "stock_item", componentId: flour.id, quantity: "500" }] });
  const cafe = await createCustomer(admin, { name: "Cafe" });
  await saveStockCount(admin, { date: "2026-02-28", lines: [{ stockItemId: flour.id, quantity: "40" }] });
  const order = (deliveryDate: string, quantity: number) =>
    saveOrder(admin, { customerId: cafe.id, deliveryDate, source: "phone", lines: [{ productId: loaf.id, quantity }] });
  return { mills, flour, loaf, cafe, order };
}

describe("purchasing: the Purchase List", () => {
  it("before Tuesday's deadline, D1 is Tuesday and D2 Friday; usage to Thursday is ordered in whole packs above Safety Stock", async () => {
    const admin = await bakery();
    const { mills, flour, order } = await loaves(admin, { packSize: "25", safetyStock: "10" });
    await order("2026-03-01", 20); // today: 10 kg, already in Stock on Hand today
    await order("2026-03-02", 30); // 15 kg
    await order("2026-03-05", 40); // 20 kg
    await order("2026-03-06", 100); // D2: arrives with the next delivery, not counted

    // Sunday 09:00: Tuesday's deadline is Sunday 14:00, still ahead. D1 Tue 3, D2 Fri 6.
    // On hand today 40 − 10 = 30; usage Mon 2 – Thu 5 = 15 + 20 = 35; expected on Friday morning −5.
    // Safety Stock 10 − (−5) = 15 kg short → 1 bag of 25 kg.
    expect(await getPurchaseList(admin, at("2026-03-01", "09:00"))).toMatchObject({
      suppliers: [
        {
          supplierId: mills.id,
          supplierName: "Allied Mills",
          d1: "2026-03-03",
          d2: "2026-03-06",
          orderBy: { date: "2026-03-01", time: "14:00" },
          lines: [{ stockItemId: flour.id, name: "Flour", unit: "kg", quantity: "25", packs: 1 }],
        },
      ],
    });
  });

  it("after Tuesday's deadline, D1 is Friday and D2 next Tuesday; usage runs to Monday and the order is by Wednesday 14:00", async () => {
    const admin = await bakery();
    const { mills, flour, order } = await loaves(admin, { packSize: "25", safetyStock: "10" });
    await order("2026-03-01", 20); // today: 10 kg
    await order("2026-03-02", 30); // 15 kg
    await order("2026-03-05", 40); // 20 kg
    await order("2026-03-06", 100); // 50 kg, now before D2
    await order("2026-03-10", 100); // D2: not counted

    // Sunday 15:00: Tuesday's deadline (Sunday 14:00) has passed; Friday's is Wednesday 14:00. D1 Fri 6, D2 Tue 10.
    // On hand today 30; usage Mon 2 – Mon 9 = 15 + 20 + 50 = 85; expected on Tuesday morning −55.
    // Safety Stock 10 − (−55) = 65 kg short → 3 bags (75 kg).
    expect(await getPurchaseList(admin, at("2026-03-01", "15:00"))).toMatchObject({
      today: "2026-03-01",
      suppliers: [
        {
          supplierId: mills.id,
          d1: "2026-03-06",
          d2: "2026-03-10",
          orderBy: { date: "2026-03-04", time: "14:00" },
          lines: [{ stockItemId: flour.id, quantity: "75", packs: 3, packSize: "25" }],
        },
      ],
    });
  });

  it("with no pack size, the shortfall is ordered as it is, rounded up to the unit's decimals", async () => {
    const admin = await bakery();
    const mills = await createSupplier(admin, { name: "Allied Mills", deliveryWeekdays: [2, 5], deadlineDaysBefore: 2, deadlineTime: "14:00" });
    const salt = await createStockItem(admin, { name: "Salt", kind: "ingredient", unit: "kg" });
    await setStockItemPurchasing(admin, salt.id, { supplierId: mills.id, packSize: null, safetyStock: "0" });
    // Dough makes 3 kg from 100 g of salt; a roll uses 1000 g of dough, so 0.1/3 kg of salt.
    const dough = await createPrepWithRecipe(admin, {
      name: "Dough",
      type: "dough",
      yieldQuantity: "3",
      yieldUnit: "kg",
      lines: [{ componentKind: "stock_item", componentId: salt.id, quantity: "100" }],
    });
    const roll = await createProductWithRecipe(admin, { name: "Roll", lines: [{ componentKind: "prep", componentId: dough.id, quantity: "1000" }] });
    const cafe = await createCustomer(admin, { name: "Cafe" });
    await saveStockCount(admin, { date: "2026-02-28", lines: [{ stockItemId: salt.id, quantity: "1" }] });
    await saveOrder(admin, { customerId: cafe.id, deliveryDate: "2026-03-02", source: "phone", lines: [{ productId: roll.id, quantity: 40 }] });

    // D1 Tue 3, D2 Fri 6. Usage Mon 2 = 40 × 0.1/3 = 1.3333… kg; expected 1 − 1.3333… = −0.3333…;
    // short of Safety Stock 0 by 0.3333… kg → 0.334 kg.
    const list = await getPurchaseList(admin, at("2026-03-01", "09:00"));
    expect(list.suppliers.map((s) => s.lines)).toEqual([
      [{ stockItemId: salt.id, name: "Salt", unit: "kg", quantity: "0.334", packs: null, packSize: null }],
    ]);
  });

  it("an each Stock Item with no pack size is ordered in whole pieces: its usage is rounded up to whole pieces", async () => {
    const admin = await bakery();
    const farm = await createSupplier(admin, { name: "Old Farm", deliveryWeekdays: [2, 5], deadlineDaysBefore: 2, deadlineTime: "14:00" });
    const eggs = await createStockItem(admin, { name: "Eggs", kind: "ingredient", unit: "each" });
    await setStockItemPurchasing(admin, eggs.id, { supplierId: farm.id, packSize: null, safetyStock: "0" });
    // Brioche dough makes 2.4 kg from 12 eggs; a brioche uses 80 g of it, so 0.4 of an egg.
    const dough = await createPrepWithRecipe(admin, {
      name: "Brioche dough",
      type: "dough",
      yieldQuantity: "2.4",
      yieldUnit: "kg",
      lines: [{ componentKind: "stock_item", componentId: eggs.id, quantity: "12" }],
    });
    const brioche = await createProductWithRecipe(admin, { name: "Brioche", lines: [{ componentKind: "prep", componentId: dough.id, quantity: "80" }] });
    const cafe = await createCustomer(admin, { name: "Cafe" });
    await saveStockCount(admin, { date: "2026-02-28", lines: [{ stockItemId: eggs.id, quantity: "10" }] });
    await saveOrder(admin, { customerId: cafe.id, deliveryDate: "2026-03-02", source: "phone", lines: [{ productId: brioche.id, quantity: 26 }] });

    // D1 Tue 3, D2 Fri 6. Usage Mon 2 = 26 × 0.4 = 10.4 eggs, used as 11; expected 10 − 11 = −1;
    // short of Safety Stock 0 by 1 egg (not 0.4 of one).
    const list = await getPurchaseList(admin, at("2026-03-01", "09:00"));
    expect(list.suppliers.map((s) => s.lines)).toEqual([
      [{ stockItemId: eggs.id, name: "Eggs", unit: "each", quantity: "1", packs: null, packSize: null }],
    ]);
  });

  it("a Stock Item with enough is left off, and so is its Supplier; Safety Stock raises the need until it orders", async () => {
    const admin = await bakery();
    const { mills, flour, order } = await loaves(admin, { packSize: "25", safetyStock: "0" });
    await order("2026-03-01", 20); // today: 10 kg
    await order("2026-03-02", 30); // 15 kg
    const sunday = at("2026-03-01", "09:00");

    // D1 Tue 3, D2 Fri 6. On hand today 30; usage Mon 2 – Thu 5 = 15; expected on Friday morning 15.
    expect((await getPurchaseList(admin, sunday)).suppliers).toEqual([]);

    // Safety Stock 15: 15 − 15 = 0, still nothing. Safety Stock 20: 5 kg short → 1 bag.
    await setStockItemPurchasing(admin, flour.id, { supplierId: mills.id, packSize: "25", safetyStock: "15" });
    expect((await getPurchaseList(admin, sunday)).suppliers).toEqual([]);
    await setStockItemPurchasing(admin, flour.id, { supplierId: mills.id, packSize: "25", safetyStock: "20" });
    expect((await getPurchaseList(admin, sunday)).suppliers.map((s) => s.lines)).toEqual([
      [{ stockItemId: flour.id, name: "Flour", unit: "kg", quantity: "25", packs: 1, packSize: "25" }],
    ]);
  });

  it("an open Purchase Order expected by the day before D2 lowers the order; one due on D2 or overdue counts for nothing", async () => {
    const admin = await bakery();
    const { mills, flour, order } = await loaves(admin, { packSize: "5", safetyStock: "10" });
    await order("2026-03-01", 20); // today: 10 kg
    await order("2026-03-02", 30); // 15 kg
    await order("2026-03-05", 40); // 20 kg
    const sunday = at("2026-03-01", "09:00");
    const quantities = async () => (await getPurchaseList(admin, sunday)).suppliers.flatMap((s) => s.lines.map((l) => [l.quantity, l.packs]));

    // D1 Tue 3, D2 Fri 6. Expected on Friday morning 30 − 35 = −5; Safety Stock 10 → 15 kg short, 3 packs of 5 kg.
    expect(await quantities()).toEqual([["15", 3]]);

    const onOrder = (expectedDeliveryDate: string, quantity: string) =>
      createPurchaseOrder(admin, { supplierId: mills.id, expectedDeliveryDate, lines: [{ stockItemId: flour.id, quantity }] });
    await onOrder("2026-02-28", "100"); // overdue: it never arrived
    await onOrder("2026-03-06", "100"); // D2 itself: arrives with the delivery being planned for
    expect(await quantities()).toEqual([["15", 3]]);

    // Expected Thursday: −5 + 10 = 5 on Friday morning → 5 kg short, 1 pack.
    await onOrder("2026-03-05", "10");
    expect(await quantities()).toEqual([["5", 1]]);
  });

  it("a line whose Stock Item has overdue open Purchase Orders names them, though they still count for nothing", async () => {
    const admin = await bakery();
    const { mills, flour, order } = await loaves(admin, { packSize: "5", safetyStock: "10" });
    const shop = await createSupplier(admin, { name: "Corner Shop" });
    await order("2026-03-01", 20); // today: 10 kg
    await order("2026-03-02", 30); // 15 kg
    await order("2026-03-05", 40); // 20 kg
    const onOrder = (supplierId: string, expectedDeliveryDate: string, quantity: string) =>
      createPurchaseOrder(admin, { supplierId, expectedDeliveryDate, lines: [{ stockItemId: flour.id, quantity }] });
    const late = await onOrder(mills.id, "2026-02-28", "100");
    const later = await onOrder(shop.id, "2026-02-27", "20");
    await onOrder(mills.id, "2026-03-01", "5"); // expected today: not overdue, it can still come

    // D1 Tue 3, D2 Fri 6. Expected on Friday morning 30 − 35 + 5 (today's) = 0; the overdue 100 kg and
    // 20 kg add nothing. Safety Stock 10 → 10 kg short, 2 packs of 5 kg.
    const list = await getPurchaseList(admin, at("2026-03-01", "09:00"));
    expect(list.suppliers.map((s) => s.lines)).toEqual([
      [
        {
          stockItemId: flour.id,
          name: "Flour",
          unit: "kg",
          quantity: "10",
          packs: 2,
          packSize: "5",
          overdue: [
            { purchaseOrderId: later.id, supplierName: "Corner Shop", expectedDeliveryDate: "2026-02-27", quantity: "20" },
            { purchaseOrderId: late.id, supplierName: "Allied Mills", expectedDeliveryDate: "2026-02-28", quantity: "100" },
          ],
        },
      ],
    ]);
  });

  it("Stock Items with no Supplier, or whose Supplier has no delivery days or is inactive, show their shortfall at the end of the 7-day horizon", async () => {
    const admin = await bakery();
    const shop = await createSupplier(admin, { name: "Corner Shop" }); // no delivery days
    const farm = await createSupplier(admin, { name: "Old Farm", deliveryWeekdays: [1, 2, 3, 4, 5, 6, 7] });
    const butter = await createStockItem(admin, { name: "Butter", kind: "ingredient", unit: "kg" });
    const sugar = await createStockItem(admin, { name: "Sugar", kind: "ingredient", unit: "kg" });
    const eggs = await createStockItem(admin, { name: "Eggs", kind: "ingredient", unit: "each" });
    await setStockItemPurchasing(admin, butter.id, { supplierId: null, packSize: null, safetyStock: "5" });
    await setStockItemPurchasing(admin, sugar.id, { supplierId: shop.id, packSize: "10", safetyStock: "0" });
    await setStockItemPurchasing(admin, eggs.id, { supplierId: farm.id, packSize: null, safetyStock: "12" });
    await deactivateSupplier(admin, farm.id);
    // A tart uses 1000 g of butter and 500 g of sugar.
    const tart = await createProduct(admin, { name: "Tart" });
    await saveProductRecipe(admin, tart.id, {
      lines: [
        { componentKind: "stock_item", componentId: butter.id, quantity: "1000" },
        { componentKind: "stock_item", componentId: sugar.id, quantity: "500" },
      ],
    });
    const cafe = await createCustomer(admin, { name: "Cafe" });
    await saveStockCount(admin, {
      date: "2026-02-28",
      lines: [
        { stockItemId: butter.id, quantity: "10" },
        { stockItemId: sugar.id, quantity: "1" },
        { stockItemId: eggs.id, quantity: "0" },
      ],
    });
    const order = (deliveryDate: string, quantity: number) =>
      saveOrder(admin, { customerId: cafe.id, deliveryDate, source: "phone", lines: [{ productId: tart.id, quantity }] });
    await order("2026-03-02", 3);
    await order("2026-03-08", 4); // the horizon end, today + 7
    await order("2026-03-09", 100); // after the horizon

    // 7 tarts to the horizon end: butter 10 − 7 = 3, Safety Stock 5 → 2 kg short.
    // Sugar 1 − 3.5 = −2.5 → 2.5 kg short → 1 pack of 10 kg. Eggs 0, Safety Stock 12 → 12 short.
    expect(await getPurchaseList(admin, at("2026-03-01", "09:00"))).toMatchObject({
      suppliers: [],
      noSupplier: {
        horizonEnd: "2026-03-08",
        lines: [
          { stockItemId: butter.id, name: "Butter", unit: "kg", quantity: "2", packs: null, packSize: null },
          { stockItemId: eggs.id, name: "Eggs", unit: "each", quantity: "12", packs: null, packSize: null },
          { stockItemId: sugar.id, name: "Sugar", unit: "kg", quantity: "10", packs: 1, packSize: "10" },
        ],
      },
    });
  });

  it("a Stock Item never counted needs a count and gets no quantity; inactive Stock Items are left out", async () => {
    const admin = await bakery();
    const { mills, flour, order } = await loaves(admin, { packSize: "25", safetyStock: "10" });
    await order("2026-03-02", 100); // 50 kg: Flour is 20 kg short of Safety Stock → 1 bag
    const yeast = await createStockItem(admin, { name: "Yeast", kind: "ingredient", unit: "kg" });
    await setStockItemPurchasing(admin, yeast.id, { supplierId: mills.id, packSize: null, safetyStock: "1" });
    const rye = await createStockItem(admin, { name: "Rye", kind: "ingredient", unit: "kg" });
    await setStockItemPurchasing(admin, rye.id, { supplierId: mills.id, packSize: null, safetyStock: "5" });
    await saveStockCount(admin, { date: "2026-02-27", lines: [{ stockItemId: rye.id, quantity: "0" }] });
    await deactivateStockItem(admin, rye.id);
    const spelt = await createStockItem(admin, { name: "Spelt", kind: "ingredient", unit: "kg" });
    await deactivateStockItem(admin, spelt.id);

    const list = await getPurchaseList(admin, at("2026-03-01", "09:00"));
    expect(list.needsCount).toEqual([{ stockItemId: yeast.id, name: "Yeast" }]);
    expect(list.suppliers.flatMap((s) => s.lines.map((l) => [l.stockItemId, l.quantity]))).toEqual([[flour.id, "25"]]);
    expect(list.noSupplier.lines).toEqual([]);
  });

  it("usage is Demand at the given moment: before a day's Order Cutoff its Forecast counts, after it only its Orders", async () => {
    const admin = await bakery();
    const { order } = await loaves(admin, { packSize: "25", safetyStock: "30" });
    await updateOrderCutoff(admin, { daysBefore: 1, time: "10:00" });
    await order("2026-02-16", 60); // history: two Mondays of 60, both before the count
    await order("2026-02-23", 60);
    await order("2026-03-02", 20);
    const lines = async (now: Date) => (await getPurchaseList(admin, now)).suppliers.flatMap((s) => s.lines.map((l) => [l.quantity, l.packs]));

    // Monday's cutoff is Sunday 10:00. At 09:00 its Demand is the larger of Orders 20 and Forecast
    // median(60, 60) = 60 → 30 kg; Friday morning 40 − 30 = 10; Safety Stock 30 → 20 kg short → 1 bag.
    expect(await lines(at("2026-03-01", "09:00"))).toEqual([["25", 1]]);
    // At 10:00 Monday's Orders are final: 20 → 10 kg; Friday morning 30, nothing short. D1 is still Tuesday.
    expect(await lines(at("2026-03-01", "10:00"))).toEqual([]);
  });
});


describe("purchasing: Purchase List access and tenancy", () => {
  it("production reads the Purchase List like org_admin; a baker is refused", async () => {
    const admin = await bakery();
    const { order } = await loaves(admin, { packSize: "25", safetyStock: "10" });
    await order("2026-03-02", 100);
    const sunday = at("2026-03-01", "09:00");

    await expect(getPurchaseList({ ...admin, role: "baker" }, sunday)).rejects.toThrow(ForbiddenError);
    expect(await getPurchaseList({ ...admin, role: "production" }, sunday)).toEqual(await getPurchaseList(admin, sunday));
  });

  it("another Organization's Suppliers, Stock Items, counts, Orders and Purchase Orders never reach the list", async () => {
    const adminA = await bakery("bakery-a");
    const adminB = await bakery("bakery-b");
    const a = await loaves(adminA, { packSize: "25", safetyStock: "10" });
    const b = await loaves(adminB, { packSize: "25", safetyStock: "10" });
    await a.order("2026-03-02", 100); // 50 kg
    await b.order("2026-03-02", 1000);
    await createPurchaseOrder(adminB, { supplierId: b.mills.id, expectedDeliveryDate: "2026-03-02", lines: [{ stockItemId: b.flour.id, quantity: "100" }] });
    await createReceivedPurchaseOrder(
      adminB,
      { supplierId: b.mills.id, receivedDate: "2026-03-01", lines: [{ stockItemId: b.flour.id, quantity: "100" }] },
      at("2026-03-01", "08:00"),
    );
    await createStockItem(adminB, { name: "Yeast", kind: "ingredient", unit: "kg" }); // never counted

    // Bakery A alone: 40 − 50 = −10 on Friday morning; Safety Stock 10 → 20 kg short → 1 bag.
    const list = await getPurchaseList(adminA, at("2026-03-01", "09:00"));
    expect(list.suppliers.map((s) => [s.supplierId, s.lines.map((l) => [l.stockItemId, l.quantity])])).toEqual([
      [a.mills.id, [[a.flour.id, "25"]]],
    ]);
    expect(list.needsCount).toEqual([]);
    expect(list.noSupplier.lines).toEqual([]);
  });
});

