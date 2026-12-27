import { describe, expect, it } from "vitest";
import { createCustomer, createProduct, deactivateProduct } from "../catalog";
import { addDays, todayIn } from "../dates";
import { createOrganizationWithAdmin, updateOrderCutoff } from "../organizations";
import { saveOrder } from "../orders";
import type { RequestContext } from "../request-context";
import { listDemand } from ".";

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

async function order(admin: RequestContext, customerId: string, deliveryDate: string, productId: string, quantity: number) {
  await saveOrder(admin, { customerId, deliveryDate, source: "phone", lines: [{ productId, quantity }] });
}

/**
 * One Customer's Orders of one Product on the same weekday as `date`, going back a week at a
 * time: weeks[0] is a week before `date`, weeks[5] six weeks before. null places no Order.
 */
async function weeksBefore(admin: RequestContext, customerId: string, productId: string, date: string, weeks: (number | null)[]) {
  for (const [i, quantity] of weeks.entries()) {
    if (quantity !== null) await order(admin, customerId, addDays(date, -7 * (i + 1)), productId, quantity);
  }
}

/** Demand on one date as [Product id, quantity]. */
async function demandOn(ctx: RequestContext, date: string) {
  return (await listDemand(ctx, { from: date, to: date })).map((d) => [d.productId, d.quantity]);
}

describe("demand: Forecast", () => {
  it("is the median of the last 6 same weekdays, a week without an Order counting as 0", async () => {
    const admin = await bakery();
    const croissant = await createProduct(admin, { name: "Croissant" });
    const cafe = await createCustomer(admin, { name: "Cafe" });
    await weeksBefore(admin, cafe.id, croissant.id, day(3), [10, null, 12, null, 8, 14]);
    await order(admin, cafe.id, day(-5), croissant.id, 100); // another weekday: not in this median

    // Weeks 10, 0, 12, 0, 8, 14 → sorted 0, 0, 8, 10, 12, 14 → median (8 + 10) / 2 = 9.
    expect(await demandOn(admin, day(3))).toEqual([[croissant.id, 9]]);
  });

  it("leaves out weeks before the Organization's first Order instead of counting them as 0", async () => {
    const admin = await bakery();
    const croissant = await createProduct(admin, { name: "Croissant" });
    const cafe = await createCustomer(admin, { name: "Cafe" });
    // The bakery's first Order is three weeks before day 3; there are no Orders before it.
    await weeksBefore(admin, cafe.id, croissant.id, day(3), [9, null, 6]);

    // Weeks 9, 0, 6 (three weeks of history) → sorted 0, 6, 9 → median 6.
    // Counting the three earlier weeks as 0 would give 0, 0, 0, 0, 6, 9 → median 0.
    expect(await demandOn(admin, day(3))).toEqual([[croissant.id, 6]]);
  });

  it("sums each Customer's own median, not the median of the daily totals", async () => {
    const admin = await bakery();
    const croissant = await createProduct(admin, { name: "Croissant" });
    const cafe = await createCustomer(admin, { name: "Cafe" });
    const hotel = await createCustomer(admin, { name: "Hotel" });
    await weeksBefore(admin, cafe.id, croissant.id, day(3), [10, 10, 10, 10, null, null]);
    await weeksBefore(admin, hotel.id, croissant.id, day(3), [null, null, 20, 20, 20, 20]);

    // Cafe 10, 10, 10, 10, 0, 0 → median 10. Hotel 0, 0, 20, 20, 20, 20 → median 20. Forecast 30.
    // (Weekly totals 10, 10, 30, 30, 20, 20 would give a median of 20.)
    expect(await demandOn(admin, day(3))).toEqual([[croissant.id, 30]]);
  });

  it("for a date more than a week ahead, still uses the 6 most recent same weekdays on or before today", async () => {
    const admin = await bakery();
    const croissant = await createProduct(admin, { name: "Croissant" });
    const cafe = await createCustomer(admin, { name: "Cafe" });
    // Day 10: a week before is day 3, not delivered yet. The 6 most recent same weekdays on or before
    // today are 2 to 7 weeks before day 10 (days -4, -11, -18, -25, -32, -39); the first Order is day -39.
    await weeksBefore(admin, cafe.id, croissant.id, day(10), [null, 12, null, null, 6, 8, 10]);

    // Weeks 12, 0, 0, 6, 8, 10 → sorted 0, 0, 6, 8, 10, 12 → median (6 + 8) / 2 = 7.
    // Only the 5 weeks within 6 weeks of day 10 would give 0, 0, 6, 8, 12 → 6.
    expect(await demandOn(admin, day(10))).toEqual([[croissant.id, 7]]);
  });

  it("doesn't forecast an inactive Product", async () => {
    const admin = await bakery();
    const croissant = await createProduct(admin, { name: "Croissant" });
    const baguette = await createProduct(admin, { name: "Baguette" });
    const cafe = await createCustomer(admin, { name: "Cafe" });
    const hotel = await createCustomer(admin, { name: "Hotel" });
    await weeksBefore(admin, cafe.id, croissant.id, day(3), [10, 10, 10, 10, 10, 10]);
    await weeksBefore(admin, hotel.id, baguette.id, day(3), [5, 5, 5, 5, 5, 5]);
    await deactivateProduct(admin, croissant.id);

    expect(await demandOn(admin, day(3))).toEqual([[baguette.id, 5]]);
  });
});

describe("demand: Orders and the Order Cutoff", () => {
  it("before the cutoff, Demand is the larger of Orders and Forecast, whichever it is", async () => {
    const admin = await bakery();
    const croissant = await createProduct(admin, { name: "Croissant" });
    const baguette = await createProduct(admin, { name: "Baguette" });
    const cafe = await createCustomer(admin, { name: "Cafe" });
    const hotel = await createCustomer(admin, { name: "Hotel" });
    await weeksBefore(admin, cafe.id, croissant.id, day(3), [10, 10, 10, 10, 10, 10]);
    await weeksBefore(admin, hotel.id, baguette.id, day(3), [10, 10, 10, 10, 10, 10]);
    // Default cutoff: 1 day before at 14:00, so day 3 is open until day 2, 14:00.
    await order(admin, cafe.id, day(3), croissant.id, 4); // early Orders below the Forecast
    await order(admin, hotel.id, day(3), baguette.id, 25); // a big early Order above it

    const demand = await listDemand(admin, { from: day(3), to: day(3) });
    expect(demand.map((d) => [d.productId, d.orders, d.forecast, d.quantity])).toEqual(
      [
        [croissant.id, 4, 10, 10],
        [baguette.id, 25, 10, 25],
      ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    );
  });

  it("after the cutoff, Demand is the Orders alone; the cutoff setting decides which dates are final", async () => {
    const admin = await bakery();
    const croissant = await createProduct(admin, { name: "Croissant" });
    const baguette = await createProduct(admin, { name: "Baguette" });
    const cafe = await createCustomer(admin, { name: "Cafe" });
    const hotel = await createCustomer(admin, { name: "Hotel" });
    await weeksBefore(admin, cafe.id, croissant.id, day(2), [10, 10, 10, 10, 10, 10]);
    await weeksBefore(admin, hotel.id, baguette.id, day(2), [8, 8, 8, 8, 8, 8]);
    await order(admin, cafe.id, day(2), croissant.id, 4);
    await order(admin, cafe.id, day(0), croissant.id, 3); // today: its cutoff (yesterday 14:00) has passed

    // Today is final whatever the Forecast: Orders only.
    expect(await demandOn(admin, day(0))).toEqual([[croissant.id, 3]]);

    // Day 2 is still open under the default cutoff (day 1, 14:00): Croissant max(4, 10), Baguette its Forecast.
    const open = Object.fromEntries(await demandOn(admin, day(2)));
    expect(open).toEqual({ [croissant.id]: 10, [baguette.id]: 8 });

    // A cutoff 3 days before puts day 2's cutoff at yesterday: Orders only, and Baguette has none.
    await updateOrderCutoff(admin, { daysBefore: 3, time: "14:00" });
    expect(await demandOn(admin, day(2))).toEqual([[croissant.id, 4]]);
  });

  it("another Organization's Orders never count, nor set its first-Order date", async () => {
    const a = await bakery("bakery-a");
    const b = await bakery("bakery-b");
    const croissantA = await createProduct(a, { name: "Croissant" });
    const cafeA = await createCustomer(a, { name: "Cafe" });
    const croissantB = await createProduct(b, { name: "Croissant" });
    const cafeB = await createCustomer(b, { name: "Cafe" });
    await weeksBefore(b, cafeB.id, croissantB.id, day(3), [50, 50, 50, 50, 50, 50]);
    await order(b, cafeB.id, day(3), croissantB.id, 70);
    // A's only history is the last two weeks; B's six weeks must not pull in A's empty earlier weeks.
    await weeksBefore(a, cafeA.id, croissantA.id, day(3), [6, 6]);

    // A: weeks 6, 6 → median 6. Six weeks would give 0, 0, 0, 0, 6, 6 → 0.
    expect(await demandOn({ ...a, role: "baker" }, day(3))).toEqual([[croissantA.id, 6]]);
    expect(await demandOn(b, day(3))).toEqual([[croissantB.id, 70]]);
  });
});
