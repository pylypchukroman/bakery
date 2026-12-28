import { describe, expect, it } from "vitest";
import { createCustomer, createProduct } from "../catalog";
import { addDays, todayIn } from "../dates";
import { createOrganizationWithAdmin } from "../organizations";
import { deleteOrder, saveOrder } from "../orders";
import { createPurchaseOrder, createReceivedPurchaseOrder, createSupplier, receivePurchaseOrder } from "../purchasing";
import { createPrep, createPrepWithRecipe, createProductWithRecipe, savePrepRecipe, saveProductRecipe } from "../recipes";
import type { RequestContext } from "../request-context";
import { createStockItem, listStockOnHand, saveStockCount } from ".";

const TIMEZONE = "Australia/Sydney";

/** The date `n` days from today in the bakery's timezone (negative for the past). */
function day(n: number): string {
  return addDays(todayIn(TIMEZONE), n);
}

async function bakery(slug = "bakery-a"): Promise<RequestContext> {
  const org = await createOrganizationWithAdmin({
    name: `Bakery ${slug}`,
    slug,
    timezone: TIMEZONE,
    admin: { name: "Admin", email: `admin@${slug}.test`, password: "password-123-abc" },
  });
  return { ...org, role: "org_admin" };
}

const stock = (id: string, quantity: string) => ({ componentKind: "stock_item", componentId: id, quantity });
const prepLine = (id: string, grams: string) => ({ componentKind: "prep", componentId: id, quantity: grams });

/**
 * Croissant dough makes 2.4 kg from flour 1000 g and butter 600 g.
 * One croissant uses 80 g of croissant dough and 1 bag.
 */
async function croissants(admin: RequestContext) {
  const flour = await createStockItem(admin, { name: "Flour", kind: "ingredient", unit: "kg" });
  const butter = await createStockItem(admin, { name: "Butter", kind: "ingredient", unit: "kg" });
  const bags = await createStockItem(admin, { name: "Bags", kind: "packaging", unit: "each" });
  const prep = await createPrep(admin, { name: "Croissant dough", type: "dough", yieldQuantity: "2.4", yieldUnit: "kg" });
  await savePrepRecipe(admin, prep.id, { yieldQuantity: "2.4", lines: [stock(flour.id, "1000"), stock(butter.id, "600")] });
  const croissant = await createProduct(admin, { name: "Croissant" });
  await saveProductRecipe(admin, croissant.id, { lines: [prepLine(prep.id, "80"), stock(bags.id, "1")] });
  const cafe = await createCustomer(admin, { name: "Cafe" });
  return { flour, butter, bags, prep, croissant, cafe };
}

async function order(admin: RequestContext, customerId: string, deliveryDate: string, productId: string, quantity: number) {
  return saveOrder(admin, { customerId, deliveryDate, source: "phone", lines: [{ productId, quantity }] });
}

/** Each Stock Item as [name, last counted quantity, used since, on hand today]. */
async function onHand(ctx: RequestContext) {
  return (await listStockOnHand(ctx)).items.map((i) => [i.name, i.lastCount?.quantity ?? null, i.usedSince, i.onHand?.value ?? null]);
}

describe("stock: Stock on Hand today", () => {
  it("charges Orders delivered after the count's date and up to today, through Product and Prep Recipes", async () => {
    const admin = await bakery();
    const { flour, butter, bags, croissant, cafe } = await croissants(admin);
    await saveStockCount(admin, {
      date: day(-2),
      lines: [
        { stockItemId: flour.id, quantity: "25" },
        { stockItemId: butter.id, quantity: "10" },
        { stockItemId: bags.id, quantity: "500" },
      ],
    });
    await order(admin, cafe.id, day(-2), croissant.id, 100); // on the count's date: already counted
    await order(admin, cafe.id, day(-1), croissant.id, 30);
    await order(admin, cafe.id, day(0), croissant.id, 60);
    await order(admin, cafe.id, day(1), croissant.id, 1000); // tomorrow: not used yet

    // 90 croissants → 7.2 kg of dough → flour 7.2 × 1000/2400 = 3 kg, butter 7.2 × 600/2400 = 1.8 kg.
    expect(await onHand(admin)).toEqual([
      ["Bags", "500", "90", "410"],
      ["Butter", "10", "1.8", "8.2"],
      ["Flour", "25", "3", "22"],
    ]);
  });

  it("charges a Product created with its Recipe in one go, through that Recipe", async () => {
    const admin = await bakery();
    const flour = await createStockItem(admin, { name: "Flour", kind: "ingredient", unit: "kg" });
    const bags = await createStockItem(admin, { name: "Bags", kind: "packaging", unit: "each" });
    // Baguette dough makes 1.6 kg from 1000 g flour. One baguette uses 400 g of dough and 1 bag.
    const dough = await createPrepWithRecipe(admin, {
      name: "Baguette dough",
      type: "dough",
      yieldQuantity: "1.6",
      yieldUnit: "kg",
      lines: [stock(flour.id, "1000")],
    });
    const baguette = await createProductWithRecipe(admin, { name: "Baguette", lines: [prepLine(dough.id, "400"), stock(bags.id, "1")] });
    const cafe = await createCustomer(admin, { name: "Cafe" });
    await saveStockCount(admin, {
      date: day(-1),
      lines: [
        { stockItemId: flour.id, quantity: "20" },
        { stockItemId: bags.id, quantity: "100" },
      ],
    });
    await order(admin, cafe.id, day(0), baguette.id, 40);

    // 40 baguettes → 16 kg of dough → flour 16 × 1000/1600 = 10 kg; 40 bags.
    expect(await onHand(admin)).toEqual([
      ["Bags", "100", "40", "60"],
      ["Flour", "20", "10", "10"],
    ]);
  });

  it("a never-counted Stock Item shows no numbers; a partial count only moves the items it includes", async () => {
    const admin = await bakery();
    const { flour, butter, croissant, cafe } = await croissants(admin);
    await saveStockCount(admin, { date: day(-5), lines: [{ stockItemId: flour.id, quantity: "30" }, { stockItemId: butter.id, quantity: "12" }] });
    await saveStockCount(admin, { date: day(-1), lines: [{ stockItemId: butter.id, quantity: "9" }] });
    await order(admin, cafe.id, day(-3), croissant.id, 30); // after flour's count, before butter's latest
    await order(admin, cafe.id, day(0), croissant.id, 60);

    // Flour: 90 croissants since day -5 → 3 kg. Butter: 60 since day -1 → 1.2 kg. Bags: never counted.
    expect(await onHand(admin)).toEqual([
      ["Bags", null, null, null],
      ["Butter", "9", "1.2", "7.8"],
      ["Flour", "30", "3", "27"],
    ]);
  });

  it("shows a negative Stock on Hand when usage is more than the last count", async () => {
    const admin = await bakery();
    const { butter, croissant, cafe } = await croissants(admin);
    await saveStockCount(admin, { date: day(-1), lines: [{ stockItemId: butter.id, quantity: "1" }] });
    await order(admin, cafe.id, day(0), croissant.id, 100); // 8 kg dough → 2 kg butter

    expect((await listStockOnHand(admin)).items.find((i) => i.name === "Butter")).toMatchObject({
      usedSince: "2",
      onHand: { value: "-1", short: true },
    });
  });

  it("never rounds a shortage up to zero: a shortage smaller than the display shows as -0 and is still negative", async () => {
    const admin = await bakery();
    const vanilla = await createStockItem(admin, { name: "Vanilla", kind: "ingredient", unit: "kg" });
    const custard = await createProduct(admin, { name: "Custard tart" });
    await saveProductRecipe(admin, custard.id, { lines: [stock(vanilla.id, "0.1")] }); // 0.0001 kg each
    const cafe = await createCustomer(admin, { name: "Cafe" });
    await saveStockCount(admin, { date: day(-1), lines: [{ stockItemId: vanilla.id, quantity: "0.001" }] });
    await order(admin, cafe.id, day(0), custard.id, 11); // 0.0011 kg used: 0.0001 kg short

    expect((await listStockOnHand(admin)).items[0]).toMatchObject({ usedSince: "0.001", onHand: { value: "-0", short: true } });
  });

  it("last count − used since always equals on hand as shown", async () => {
    const admin = await bakery();
    const vanilla = await createStockItem(admin, { name: "Vanilla", kind: "ingredient", unit: "kg" });
    const custard = await createProduct(admin, { name: "Custard tart" });
    await saveProductRecipe(admin, custard.id, { lines: [stock(vanilla.id, "0.5")] }); // 0.0005 kg each
    const cafe = await createCustomer(admin, { name: "Cafe" });
    await saveStockCount(admin, { date: day(-1), lines: [{ stockItemId: vanilla.id, quantity: "10" }] });
    await order(admin, cafe.id, day(0), custard.id, 1); // 0.0005 kg used

    expect((await listStockOnHand(admin)).items[0]).toMatchObject({ usedSince: "0.001", onHand: { value: "9.999", short: false } });
  });

  it("expands nested Preps, scaling each by its own yield", async () => {
    const admin = await bakery();
    const flour = await createStockItem(admin, { name: "Flour", kind: "ingredient", unit: "kg" });
    const salt = await createStockItem(admin, { name: "Salt", kind: "ingredient", unit: "kg" });
    // Levain makes 2 kg from 1000 g flour. Sourdough makes 10 kg from 2000 g levain, 6000 g flour, 200 g salt.
    const levain = await createPrep(admin, { name: "Levain", type: "dough", yieldQuantity: "2", yieldUnit: "kg" });
    await savePrepRecipe(admin, levain.id, { yieldQuantity: "2", lines: [stock(flour.id, "1000")] });
    const sourdough = await createPrep(admin, { name: "Sourdough", type: "dough", yieldQuantity: "10", yieldUnit: "kg" });
    await savePrepRecipe(admin, sourdough.id, {
      yieldQuantity: "10",
      lines: [prepLine(levain.id, "2000"), stock(flour.id, "6000"), stock(salt.id, "200")],
    });
    const loaf = await createProduct(admin, { name: "Sourdough loaf" });
    await saveProductRecipe(admin, loaf.id, { lines: [prepLine(sourdough.id, "1000")] });
    const cafe = await createCustomer(admin, { name: "Cafe" });
    await saveStockCount(admin, { date: day(-1), lines: [{ stockItemId: flour.id, quantity: "50" }, { stockItemId: salt.id, quantity: "5" }] });
    await order(admin, cafe.id, day(0), loaf.id, 10);

    // 10 kg sourdough → levain 2 kg (flour 1 kg) + flour 6 kg + salt 0.2 kg.
    expect(await onHand(admin)).toEqual([
      ["Flour", "50", "7", "43"],
      ["Salt", "5", "0.2", "4.8"],
    ]);
  });

  it("counts active Products without a Recipe and names active Preps without lines; their Orders use nothing", async () => {
    const admin = await bakery();
    const { butter, cafe } = await croissants(admin);
    const baguette = await createProduct(admin, { name: "Baguette" });
    await createProduct(admin, { name: "Brioche" });
    await createPrep(admin, { name: "Almond cream", type: "dough", yieldQuantity: "1", yieldUnit: "kg" });
    await saveStockCount(admin, { date: day(-1), lines: [{ stockItemId: butter.id, quantity: "10" }] });
    await order(admin, cafe.id, day(0), baguette.id, 50);

    const result = await listStockOnHand(admin);
    expect(result.productsWithoutRecipe).toBe(2);
    expect(result.prepsWithoutLines).toEqual(["Almond cream"]);
    expect(result.items.find((i) => i.name === "Butter")).toMatchObject({ usedSince: "0", onHand: { value: "10", short: false } });
  });

  it("a Product using a Prep with no lines still charges its other lines; that Prep is named", async () => {
    const admin = await bakery();
    const { butter, bags, cafe } = await croissants(admin);
    const cream = await createPrep(admin, { name: "Almond cream", type: "dough", yieldQuantity: "1", yieldUnit: "kg" });
    const tart = await createProduct(admin, { name: "Almond tart" });
    await saveProductRecipe(admin, tart.id, { lines: [prepLine(cream.id, "50"), stock(bags.id, "1")] });
    await saveStockCount(admin, { date: day(-1), lines: [{ stockItemId: butter.id, quantity: "10" }, { stockItemId: bags.id, quantity: "100" }] });
    await order(admin, cafe.id, day(0), tart.id, 20);

    const result = await listStockOnHand(admin);
    expect(result.items.map((i) => [i.name, i.usedSince, i.onHand?.value ?? null])).toEqual([
      ["Bags", "20", "80"],
      ["Butter", "0", "10"],
      ["Flour", null, null],
    ]);
    expect(result.prepsWithoutLines).toEqual(["Almond cream"]);
  });

  it("follows Order edits and deletes and Recipe changes on the next read; nothing is stored", async () => {
    const admin = await bakery();
    const { butter, bags, prep, croissant, cafe } = await croissants(admin);
    await saveStockCount(admin, { date: day(-1), lines: [{ stockItemId: butter.id, quantity: "10" }] });
    const placed = await order(admin, cafe.id, day(0), croissant.id, 100);
    const butterNow = async () => (await listStockOnHand(admin)).items.find((i) => i.name === "Butter")?.onHand?.value;

    expect(await butterNow()).toBe("8");
    await order(admin, cafe.id, day(0), croissant.id, 40); // same Customer and date: replaces the lines
    expect(await butterNow()).toBe("9.2");
    await saveProductRecipe(admin, croissant.id, { lines: [prepLine(prep.id, "120"), stock(bags.id, "1")] });
    expect(await butterNow()).toBe("8.8");
    await deleteOrder(admin, placed.id);
    expect(await butterNow()).toBe("10");
  });
});

describe("stock: Stock on Hand access and tenancy", () => {
  it("every role can read Stock on Hand", async () => {
    const admin = await bakery();
    await croissants(admin);
    for (const role of ["production", "baker"] as const) {
      expect((await listStockOnHand({ ...admin, role })).items.map((i) => i.name)).toEqual(["Bags", "Butter", "Flour"]);
    }
  });

  it("Organization B's Orders, Recipes and counts never affect A's Stock on Hand", async () => {
    const a = await bakery("bakery-a");
    const b = await bakery("bakery-b");
    const inA = await croissants(a);
    const inB = await croissants(b);
    await saveStockCount(a, { date: day(-1), lines: [{ stockItemId: inA.butter.id, quantity: "10" }] });
    await saveStockCount(b, { date: day(-1), lines: [{ stockItemId: inB.butter.id, quantity: "3" }] });
    await order(b, inB.cafe.id, day(0), inB.croissant.id, 100);

    expect((await listStockOnHand(a)).items.find((i) => i.name === "Butter")).toMatchObject({ usedSince: "0", onHand: { value: "10", short: false } });
    expect((await listStockOnHand(b)).items.find((i) => i.name === "Butter")).toMatchObject({ usedSince: "2", onHand: { value: "1", short: false } });
  });
});

describe("stock: Projected Stock on Hand", () => {
  it("projects to today + 7: an Order on the last day of the horizon is charged; the horizon end date is given", async () => {
    const admin = await bakery();
    const { butter, croissant, cafe } = await croissants(admin);
    await saveStockCount(admin, { date: day(-1), lines: [{ stockItemId: butter.id, quantity: "10" }] });
    await order(admin, cafe.id, day(0), croissant.id, 40); // today: 0.8 kg butter
    await order(admin, cafe.id, day(7), croissant.id, 300); // last day of the horizon: 6 kg

    const result = await listStockOnHand(admin);
    expect(result.horizonEnd).toBe(day(7));
    expect(result.items.find((i) => i.name === "Butter")).toMatchObject({
      onHand: { value: "9.2", short: false },
      projected: { value: "3.2", short: false },
    });
    expect(result.items.find((i) => i.name === "Flour")).toMatchObject({ onHand: null, projected: null });
  });

  it("doesn't charge an Order the day after the horizon", async () => {
    const admin = await bakery();
    const { butter, croissant, cafe } = await croissants(admin);
    await saveStockCount(admin, { date: day(-1), lines: [{ stockItemId: butter.id, quantity: "10" }] });
    await order(admin, cafe.id, day(8), croissant.id, 1000);

    expect((await listStockOnHand(admin)).items.find((i) => i.name === "Butter")).toMatchObject({
      projected: { value: "10", short: false },
    });
  });

  it("never rounds a projected shortage up to zero", async () => {
    const admin = await bakery();
    const vanilla = await createStockItem(admin, { name: "Vanilla", kind: "ingredient", unit: "kg" });
    const custard = await createProduct(admin, { name: "Custard tart" });
    await saveProductRecipe(admin, custard.id, { lines: [stock(vanilla.id, "0.1")] }); // 0.0001 kg each
    const cafe = await createCustomer(admin, { name: "Cafe" });
    await saveStockCount(admin, { date: day(-1), lines: [{ stockItemId: vanilla.id, quantity: "0.001" }] });
    await order(admin, cafe.id, day(2), custard.id, 11); // 0.0011 kg: 0.0001 kg short by day 2

    expect((await listStockOnHand(admin)).items[0]).toMatchObject({
      onHand: { value: "0.001", short: false },
      projected: { value: "-0", short: true },
    });
  });

  it("shows a projected shortage while today's Stock on Hand is still positive; a later count resets both", async () => {
    const admin = await bakery();
    const { butter, croissant, cafe } = await croissants(admin);
    await saveStockCount(admin, { date: day(-3), lines: [{ stockItemId: butter.id, quantity: "5" }] });
    await order(admin, cafe.id, day(-2), croissant.id, 50); // 1 kg
    await order(admin, cafe.id, day(5), croissant.id, 250); // 5 kg

    expect((await listStockOnHand(admin)).items.find((i) => i.name === "Butter")).toMatchObject({
      onHand: { value: "4", short: false },
      projected: { value: "-1", short: true },
    });

    await saveStockCount(admin, { date: day(0), lines: [{ stockItemId: butter.id, quantity: "8" }] });
    expect((await listStockOnHand(admin)).items.find((i) => i.name === "Butter")).toMatchObject({
      onHand: { value: "8", short: false },
      projected: { value: "3", short: false },
    });
  });

  it("Organization B's upcoming Orders never affect A's projection", async () => {
    const a = await bakery("bakery-a");
    const b = await bakery("bakery-b");
    const inA = await croissants(a);
    const inB = await croissants(b);
    await saveStockCount(a, { date: day(-1), lines: [{ stockItemId: inA.butter.id, quantity: "10" }] });
    await saveStockCount(b, { date: day(-1), lines: [{ stockItemId: inB.butter.id, quantity: "10" }] });
    await order(b, inB.cafe.id, day(4), inB.croissant.id, 200); // 4 kg in B

    expect((await listStockOnHand(a)).items.find((i) => i.name === "Butter")).toMatchObject({ projected: { value: "10", short: false } });
    expect((await listStockOnHand(b)).items.find((i) => i.name === "Butter")).toMatchObject({ projected: { value: "6", short: false } });
  });
});

describe("stock: Projected Stock on Hand from Demand", () => {
  it("charges Demand × Recipe on a future day with no Orders yet; today still charges delivered Orders only", async () => {
    const admin = await bakery();
    const { butter, croissant, cafe } = await croissants(admin);
    // The Cafe took 50 croissants on day 3's weekday in each of the last six weeks, all before the count.
    for (let week = 1; week <= 6; week++) await order(admin, cafe.id, day(3 - 7 * week), croissant.id, 50);
    await saveStockCount(admin, { date: day(-1), lines: [{ stockItemId: butter.id, quantity: "10" }] });
    await order(admin, cafe.id, day(0), croissant.id, 40); // today: 3.2 kg dough → 0.8 kg butter

    // Day 3 has no Orders; its Forecast is 50 croissants → 4 kg dough → butter 4 × 600/2400 = 1 kg.
    // No other day in the horizon has history. On hand 10 − 0.8 = 9.2; projected 9.2 − 1 = 8.2.
    expect((await listStockOnHand(admin)).items.find((i) => i.name === "Butter")).toMatchObject({
      usedSince: "0.8",
      onHand: { value: "9.2", short: false },
      projected: { value: "8.2", short: false },
    });
  });
});

describe("stock: Stock on Hand through litre and piece Preps", () => {
  it("charges Stock Items through 50 ml of a 3 l sauce and 1 of a 24-piece batch of tart shells, today and projected", async () => {
    const admin = await bakery();
    const flour = await createStockItem(admin, { name: "Flour", kind: "ingredient", unit: "kg" });
    const butter = await createStockItem(admin, { name: "Butter", kind: "ingredient", unit: "kg" });
    const cream = await createStockItem(admin, { name: "Cream", kind: "ingredient", unit: "l" });
    const sauce = await createPrep(admin, { name: "Caramel sauce", type: "dough", yieldQuantity: "3", yieldUnit: "l" });
    await savePrepRecipe(admin, sauce.id, { yieldQuantity: "3", lines: [stock(butter.id, "1500"), stock(cream.id, "1200")] });
    const shells = await createPrep(admin, { name: "Tart shells", type: "dough", yieldQuantity: "24", yieldUnit: "each" });
    await savePrepRecipe(admin, shells.id, { yieldQuantity: "24", lines: [stock(flour.id, "2400"), stock(butter.id, "1200")] });
    const tart = await createProduct(admin, { name: "Caramel tart" });
    await saveProductRecipe(admin, tart.id, { lines: [prepLine(sauce.id, "50"), prepLine(shells.id, "1")] });
    const cafe = await createCustomer(admin, { name: "Cafe" });
    await saveStockCount(admin, {
      date: day(-2),
      lines: [
        { stockItemId: flour.id, quantity: "10" },
        { stockItemId: butter.id, quantity: "5" },
        { stockItemId: cream.id, quantity: "2" },
      ],
    });
    await order(admin, cafe.id, day(-1), tart.id, 10);
    await order(admin, cafe.id, day(3), tart.id, 30);

    // One tart: sauce 0.05 l of 3 l → butter 1.5 × 0.05/3 = 0.025 kg, cream 1.2 × 0.05/3 = 0.02 l;
    // shell 1 of 24 → flour 2.4/24 = 0.1 kg, butter 1.2/24 = 0.05 kg. Butter per tart 0.075 kg.
    // 10 tarts by today. By the horizon: + 30 on day 3, + 10 on day 6, whose Forecast is day −1's
    // 10 (its only week of history) — 50 tarts.
    const items = (await listStockOnHand(admin)).items.map((i) => [i.name, i.usedSince, i.onHand?.value, i.projected?.value]);
    expect(items).toEqual([
      ["Butter", "0.75", "4.25", "1.25"],
      ["Cream", "0.2", "1.8", "1"],
      ["Flour", "1", "9", "5"],
    ]);
  });
});

describe("stock: Stock on Hand in whole pieces", () => {
  /** Brioche dough makes 2.4 kg from 12 eggs; one brioche uses 80 g of it, so 0.4 of an egg. */
  async function brioche(admin: RequestContext) {
    const eggs = await createStockItem(admin, { name: "Eggs", kind: "ingredient", unit: "each" });
    const dough = await createPrepWithRecipe(admin, {
      name: "Brioche dough",
      type: "dough",
      yieldQuantity: "2.4",
      yieldUnit: "kg",
      lines: [stock(eggs.id, "12")],
    });
    const product = await createProductWithRecipe(admin, { name: "Brioche", lines: [prepLine(dough.id, "80")] });
    const cafe = await createCustomer(admin, { name: "Cafe" });
    return { eggs, product, cafe };
  }

  it("rounds usage of an each Stock Item up to whole pieces: used since, on hand and projected", async () => {
    const admin = await bakery();
    const { eggs, product, cafe } = await brioche(admin);
    await saveStockCount(admin, { date: day(-1), lines: [{ stockItemId: eggs.id, quantity: "500" }] });
    await order(admin, cafe.id, day(0), product.id, 26);
    await order(admin, cafe.id, day(1), product.id, 4);

    // Today: 26 × 0.4 = 10.4 eggs, used as 11, so 500 − 11 = 489 on hand.
    // By the horizon: + 4 × 0.4 = 1.6 tomorrow, + 10.4 on day 7, whose Forecast is today's 26 (its
    // only week of history): 22.4 eggs, used as 23, so 500 − 23 = 477 projected.
    expect((await listStockOnHand(admin)).items).toMatchObject([
      { name: "Eggs", usedSince: "11", onHand: { value: "489", short: false }, projected: { value: "477", short: false } },
    ]);
  });

  it("on hand is the count minus the whole pieces used, short only below 0", async () => {
    const admin = await bakery();
    const { eggs, product, cafe } = await brioche(admin);
    await saveStockCount(admin, { date: day(-1), lines: [{ stockItemId: eggs.id, quantity: "10" }] });
    await order(admin, cafe.id, day(0), product.id, 24);

    // 24 × 0.4 = 9.6 eggs, used as 10: 10 − 10 = 0 left, not short.
    expect((await listStockOnHand(admin)).items[0]).toMatchObject({ usedSince: "10", onHand: { value: "0", short: false } });

    await order(admin, cafe.id, day(0), product.id, 26);
    // 26 × 0.4 = 10.4 eggs, used as 11: 10 − 11 = −1, short.
    expect((await listStockOnHand(admin)).items[0]).toMatchObject({ usedSince: "11", onHand: { value: "-1", short: true } });
  });
});

describe("stock: Stock on Hand with received Purchase Orders", () => {
  /** Receives `kg` of butter from the Dairy as an unplanned delivery dated `date`. */
  async function butterArrives(admin: RequestContext, butterId: string, date: string, kg: string) {
    const dairy = await createSupplier(admin, { name: `Dairy ${date} ${kg}` });
    await createReceivedPurchaseOrder(admin, { supplierId: dairy.id, receivedDate: date, lines: [{ stockItemId: butterId, quantity: kg }] });
  }

  it("a receipt after the count's date raises Stock on Hand today and projected", async () => {
    const admin = await bakery();
    const { butter, croissant, cafe } = await croissants(admin);
    await saveStockCount(admin, { date: day(-2), lines: [{ stockItemId: butter.id, quantity: "10" }] });
    await order(admin, cafe.id, day(-1), croissant.id, 50); // 4 kg dough → 1 kg butter
    await butterArrives(admin, butter.id, day(-1), "5");
    await butterArrives(admin, butter.id, day(0), "2.5");

    // 10 counted − 1 used + 5 + 2.5 received = 16.5. Day 6 shares day −1's weekday: its Forecast
    // is 50 croissants → 1 kg butter, so the projection is 15.5.
    expect((await listStockOnHand(admin)).items.find((i) => i.name === "Butter")).toMatchObject({
      usedSince: "1",
      receivedSince: "7.5",
      onHand: { value: "16.5", short: false },
      projected: { value: "15.5", short: false },
    });
  });

  it("a receipt on the count's own date doesn't raise Stock on Hand: the count, taken at the end of its date, already holds it", async () => {
    const admin = await bakery();
    const { butter } = await croissants(admin);
    await saveStockCount(admin, { date: day(-2), lines: [{ stockItemId: butter.id, quantity: "10" }] });
    await butterArrives(admin, butter.id, day(-2), "5");

    expect((await listStockOnHand(admin)).items.find((i) => i.name === "Butter")).toMatchObject({
      receivedSince: "0",
      onHand: { value: "10", short: false },
      projected: { value: "10", short: false },
    });
  });

  it("a receipt before the count's date doesn't raise Stock on Hand; a later count still counts later receipts", async () => {
    const admin = await bakery();
    const { butter } = await croissants(admin);
    await butterArrives(admin, butter.id, day(-4), "5");
    await saveStockCount(admin, { date: day(-3), lines: [{ stockItemId: butter.id, quantity: "10" }] });
    await butterArrives(admin, butter.id, day(-2), "4");

    // Only the 4 kg after day −3: 10 + 4 = 14.
    expect((await listStockOnHand(admin)).items.find((i) => i.name === "Butter")).toMatchObject({
      receivedSince: "4",
      onHand: { value: "14", short: false },
    });

    await saveStockCount(admin, { date: day(-1), lines: [{ stockItemId: butter.id, quantity: "13" }] });
    expect((await listStockOnHand(admin)).items.find((i) => i.name === "Butter")).toMatchObject({
      receivedSince: "0",
      onHand: { value: "13", short: false },
    });
  });
});

describe("stock: Projected Stock on Hand with open Purchase Orders", () => {
  it("an open Purchase Order raises only the projection, when its expected date is within the horizon; receiving moves it to today", async () => {
    const admin = await bakery();
    const { butter } = await croissants(admin);
    const dairy = await createSupplier(admin, { name: "Dairy" });
    await saveStockCount(admin, { date: day(-1), lines: [{ stockItemId: butter.id, quantity: "10" }] });
    const butterOn = async (date: string, kg: string) =>
      createPurchaseOrder(admin, { supplierId: dairy.id, expectedDeliveryDate: date, lines: [{ stockItemId: butter.id, quantity: kg }] });
    const coming = await butterOn(day(3), "6");
    await butterOn(day(0), "1.5"); // expected today, not yet arrived
    await butterOn(day(7), "2"); // the horizon's last day
    await butterOn(day(8), "20"); // after the horizon
    await butterOn(day(-1), "9"); // overdue: never arrived, adds nothing

    // On hand stays at the count, 10. Projected: 10 + 1.5 + 6 + 2 = 19.5.
    expect((await listStockOnHand(admin)).items.find((i) => i.name === "Butter")).toMatchObject({
      receivedSince: "0",
      onOrder: "9.5",
      onHand: { value: "10", short: false },
      projected: { value: "19.5", short: false },
    });

    // 5.5 kg of the 6 came today: on hand 15.5; projected 15.5 + 1.5 + 2 = 19.
    await receivePurchaseOrder(admin, coming.id, { lines: [{ stockItemId: butter.id, quantity: "5.5" }] });
    expect((await listStockOnHand(admin)).items.find((i) => i.name === "Butter")).toMatchObject({
      receivedSince: "5.5",
      onOrder: "3.5",
      onHand: { value: "15.5", short: false },
      projected: { value: "19", short: false },
    });
  });

  it("an open Purchase Order arriving before a projected shortage covers it", async () => {
    const admin = await bakery();
    const { butter, croissant, cafe } = await croissants(admin);
    const dairy = await createSupplier(admin, { name: "Dairy" });
    await saveStockCount(admin, { date: day(-1), lines: [{ stockItemId: butter.id, quantity: "3" }] });
    await order(admin, cafe.id, day(4), croissant.id, 250); // 20 kg dough → 5 kg butter
    await createPurchaseOrder(admin, { supplierId: dairy.id, expectedDeliveryDate: day(2), lines: [{ stockItemId: butter.id, quantity: "10" }] });

    // 3 + 10 − 5 = 8.
    expect((await listStockOnHand(admin)).items.find((i) => i.name === "Butter")).toMatchObject({
      onHand: { value: "3", short: false },
      projected: { value: "8", short: false },
    });
  });

  it("Organization B's received and open Purchase Orders never affect A's Stock on Hand", async () => {
    const a = await bakery("bakery-a");
    const b = await bakery("bakery-b");
    const inA = await croissants(a);
    const inB = await croissants(b);
    const dairyB = await createSupplier(b, { name: "Dairy" });
    await saveStockCount(a, { date: day(-1), lines: [{ stockItemId: inA.butter.id, quantity: "10" }] });
    await saveStockCount(b, { date: day(-1), lines: [{ stockItemId: inB.butter.id, quantity: "10" }] });
    await createReceivedPurchaseOrder(b, { supplierId: dairyB.id, lines: [{ stockItemId: inB.butter.id, quantity: "4" }] });
    await createPurchaseOrder(b, { supplierId: dairyB.id, expectedDeliveryDate: day(2), lines: [{ stockItemId: inB.butter.id, quantity: "3" }] });

    expect((await listStockOnHand(a)).items.find((i) => i.name === "Butter")).toMatchObject({
      receivedSince: "0",
      onOrder: "0",
      onHand: { value: "10", short: false },
      projected: { value: "10", short: false },
    });
    expect((await listStockOnHand(b)).items.find((i) => i.name === "Butter")).toMatchObject({
      receivedSince: "4",
      onOrder: "3",
      onHand: { value: "14", short: false },
      projected: { value: "17", short: false },
    });
  });
});
