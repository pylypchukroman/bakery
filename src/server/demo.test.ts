import { describe, expect, it } from "vitest";
import { listProducts } from "./catalog";
import { addDays, todayIn } from "./dates";
import { demo } from "./demo";
import { listOrders } from "./orders";
import { getProductStages, listShifts } from "./production";
import { getPurchaseList, listOpenPurchaseOrders, listReceivedPurchaseOrders, listSuppliers } from "./purchasing";
import { getProductRecipe, getRecipeUsage, listPreps } from "./recipes";
import type { RequestContext } from "./request-context";
import { BAKERY_SLUG, findOrganization, seed } from "./seed";
import { listStockCounts, listStockItems, listStockOnHand } from "./stock";

async function snapshot(ctx: RequestContext, today: string) {
  const products = await listProducts(ctx);
  return {
    suppliers: await listSuppliers(ctx),
    stockItems: await listStockItems(ctx),
    preps: await listPreps(ctx),
    shifts: await listShifts(ctx),
    recipes: await Promise.all(products.map((x) => getProductRecipe(ctx, x.id))),
    stages: await Promise.all(products.map((x) => getProductStages(ctx, x.id))),
    counts: await listStockCounts(ctx),
    open: await listOpenPurchaseOrders(ctx),
    received: await listReceivedPurchaseOrders(ctx),
    orders: await listOrders(ctx, { from: "2026-01-01", to: addDays(today, 30) }),
  };
}

describe("demo", () => {
  it("fills the seeded bakery with a consistent example, and a second run changes nothing", { timeout: 120_000 }, async () => {
    await seed({ password: "seed-password-123" });
    const bakery = (await findOrganization(BAKERY_SLUG))!;
    const second = (await findOrganization("second-bakery"))!;
    const now = new Date();
    const today = todayIn("Australia/Sydney", now);

    await demo(now);

    expect(await listSuppliers(bakery)).toHaveLength(5);
    expect(await listShifts(bakery)).toMatchObject([{ name: "Day" }, { name: "Afternoon" }, { name: "Night" }]);
    expect(await listPreps(bakery)).toHaveLength(10);
    for (const product of await listProducts(bakery)) {
      expect((await getProductRecipe(bakery, product.id)).lines.length).toBeGreaterThan(0);
    }

    // Nested Preps: the Almond Croissant reaches Almond cream through Croissant filling.
    const usage = await getRecipeUsage(bakery);
    const almond = (await listProducts(bakery)).find((x) => x.name === "Almond Croissant")!;
    const preps = new Map((await listPreps(bakery)).map((x) => [x.id, x.name]));
    expect(usage.prepPaths.get(almond.id)!.map((path) => [preps.get(path.prepId), path.via.map((id) => preps.get(id))])).toContainEqual([
      "Almond cream",
      ["Croissant filling"],
    ]);

    // Stock: one Stock Item short, two never counted, and a Purchase List with something to order.
    const onHand = await listStockOnHand(bakery, now);
    const byName = new Map(onHand.items.map((x) => [x.name, x]));
    expect(byName.get("Chocolate batons")!.onHand!.short).toBe(true);
    expect(byName.get("Ground cinnamon")!.lastCount).toBeNull();
    expect(byName.get("Labels")!.lastCount).toBeNull();
    const list = await getPurchaseList(bakery, now);
    expect(list.needsCount.map((x) => x.name)).toEqual(["Ground cinnamon", "Labels"]);
    expect(list.suppliers.length).toBeGreaterThan(0);

    // Purchase Orders: one open and due, one open and overdue, two received.
    const open = await listOpenPurchaseOrders(bakery);
    expect(open.filter((x) => x.expectedDeliveryDate < today)).toHaveLength(1);
    expect(open.filter((x) => x.expectedDeliveryDate > today)).toHaveLength(1);
    expect(await listReceivedPurchaseOrders(bakery)).toHaveLength(2);

    // Orders run on to today + 3, and two Products have no stages so the plan warns.
    expect((await listOrders(bakery, { from: addDays(today, 3), to: addDays(today, 3) })).length).toBeGreaterThan(0);
    const withoutStages = [];
    for (const product of await listProducts(bakery)) {
      if ((await getProductStages(bakery, product.id)).length === 0) withoutStages.push(product.name);
    }
    expect(withoutStages).toEqual(["Ciabatta", "Focaccia"]);

    expect(await listStockItems(second)).toEqual([]);

    const before = await snapshot(bakery, today);
    const again = await demo(now);
    expect(again.sections.flatMap((x) => x.created)).toEqual([]);
    expect(await snapshot(bakery, today)).toEqual(before);
  });
});
