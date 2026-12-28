import { describe, expect, it } from "vitest";
import { createCustomer, createProduct, deactivateCustomer, deactivateProduct } from "../catalog";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { createOrganizationWithAdmin } from "../organizations";
import type { RequestContext } from "../request-context";
import { deleteOrder, deliveredQuantities, findOrder, getOrder, listOrders, orderedTotals, orderHistory, saveOrder, type OrderInput } from ".";

/** An Organization with two Customers and three Products; contexts for each role. */
async function bakery(slug = "bakery-a") {
  const ids = await createOrganizationWithAdmin({
    name: `Bakery ${slug}`,
    slug,
    timezone: "Australia/Sydney",
    admin: { name: "Admin", email: `admin@${slug}.test`, password: "password-123-abc" },
  });
  const admin: RequestContext = { ...ids, role: "org_admin" };
  const production: RequestContext = { ...ids, role: "production" };
  const baker: RequestContext = { ...ids, role: "baker" };
  const fernwood = await createCustomer(admin, { name: "Fernwood Café", deliveryWeekdays: [] });
  const saltbush = await createCustomer(admin, { name: "Saltbush Deli", deliveryWeekdays: [] });
  const croissant = await createProduct(admin, { name: "Croissant" });
  const sourdough = await createProduct(admin, { name: "Sourdough Loaf" });
  const baguette = await createProduct(admin, { name: "Baguette" });
  return { admin, production, baker, fernwood, saltbush, croissant, sourdough, baguette };
}

describe("orders: manual Orders", () => {
  it("production enters a phone Order and it appears in that day's ordered totals", async () => {
    const b = await bakery();

    const order = await saveOrder(b.production, {
      customerId: b.fernwood.id,
      deliveryDate: "2026-12-22",
      source: "phone",
      lines: [
        { productId: b.croissant.id, quantity: 12, notes: "extra flaky" },
        { productId: b.sourdough.id, quantity: 4 },
      ],
    });

    expect(await getOrder(b.production, order.id)).toMatchObject({
      customer: { id: b.fernwood.id, name: "Fernwood Café" },
      deliveryDate: "2026-12-22",
      source: "phone",
      orderRef: null,
      lines: [
        { productId: b.croissant.id, productName: "Croissant", quantity: 12, notes: "extra flaky" },
        { productId: b.sourdough.id, productName: "Sourdough Loaf", quantity: 4, notes: null },
      ],
    });
    expect(await orderedTotals(b.production, { from: "2026-12-22", to: "2026-12-22" })).toEqual([
      { deliveryDate: "2026-12-22", productId: b.croissant.id, productName: "Croissant", quantity: 12 },
      { deliveryDate: "2026-12-22", productId: b.sourdough.id, productName: "Sourdough Loaf", quantity: 4 },
    ]);
  });

  it("saving again for the same Customer and Delivery Date replaces that Order's lines instead of adding a second Order", async () => {
    const b = await bakery();
    const first = await saveOrder(b.production, {
      customerId: b.fernwood.id,
      deliveryDate: "2026-12-22",
      source: "phone",
      lines: [
        { productId: b.croissant.id, quantity: 12 },
        { productId: b.sourdough.id, quantity: 4 },
      ],
    });

    const second = await saveOrder(b.admin, {
      customerId: b.fernwood.id,
      deliveryDate: "2026-12-22",
      source: "whatsapp",
      orderRef: "WA-17",
      lines: [{ productId: b.baguette.id, quantity: 6 }],
    });

    expect(second.id).toBe(first.id);
    expect(second).toMatchObject({
      source: "whatsapp",
      orderRef: "WA-17",
      lines: [{ productName: "Baguette", quantity: 6 }],
    });
    const listed = await listOrders(b.production, { from: "2026-12-01", to: "2026-12-31" });
    expect(listed.map((o) => [o.id, o.customer.name, o.deliveryDate])).toEqual([
      [first.id, "Fernwood Café", "2026-12-22"],
    ]);
    expect(await orderedTotals(b.production, { from: "2026-12-22", to: "2026-12-22" })).toEqual([
      { deliveryDate: "2026-12-22", productId: b.baguette.id, productName: "Baguette", quantity: 6 },
    ]);
  });
});

describe("orders: finding the Order for a Customer and Delivery Date", () => {
  it("finds the existing Order, or nothing, and never another Organization's", async () => {
    const a = await bakery("bakery-a");
    const b = await bakery("bakery-b");
    const order = await saveOrder(a.production, {
      customerId: a.fernwood.id,
      deliveryDate: "2026-12-22",
      source: "phone",
      lines: [{ productId: a.croissant.id, quantity: 7 }],
    });

    expect(await findOrder(a.production, { customerId: a.fernwood.id, deliveryDate: "2026-12-22" })).toMatchObject({
      id: order.id,
    });
    expect(await findOrder(a.production, { customerId: a.fernwood.id, deliveryDate: "2026-12-23" })).toBeNull();
    expect(await findOrder(b.production, { customerId: a.fernwood.id, deliveryDate: "2026-12-22" })).toBeNull();
    await expect(findOrder(a.baker, { customerId: a.fernwood.id, deliveryDate: "2026-12-22" })).rejects.toThrow(
      ForbiddenError,
    );
  });
});

describe("orders: deleting and history", () => {
  it("every save and delete appears in the Order's history with the user and time", async () => {
    const b = await bakery();
    const before = new Date();
    const order = await saveOrder(b.production, {
      customerId: b.fernwood.id,
      deliveryDate: "2026-12-22",
      source: "phone",
      lines: [{ productId: b.croissant.id, quantity: 12 }],
    });
    await saveOrder(b.admin, {
      customerId: b.fernwood.id,
      deliveryDate: "2026-12-22",
      source: "phone",
      lines: [{ productId: b.croissant.id, quantity: 10 }],
    });

    expect((await getOrder(b.production, order.id)).history).toMatchObject([
      { action: "created", via: "manual", user: { id: b.production.userId, name: "Admin" } },
      { action: "replaced", via: "manual", user: { id: b.admin.userId } },
    ]);

    await deleteOrder(b.production, order.id);

    const history = await orderHistory(b.production, order.id);
    expect(history.map((h) => [h.action, h.via, h.user?.id])).toEqual([
      ["created", "manual", b.production.userId],
      ["replaced", "manual", b.admin.userId],
      ["deleted", "manual", b.production.userId],
    ]);
    for (const entry of history) {
      expect(entry.at.getTime()).toBeGreaterThanOrEqual(before.getTime() - 1000);
      expect(entry.at.getTime()).toBeLessThanOrEqual(Date.now() + 1000);
    }
  });

  it("a deleted Order is gone from get, lists and totals, and the Customer can be given a new Order that day", async () => {
    const b = await bakery();
    const input: OrderInput = {
      customerId: b.fernwood.id,
      deliveryDate: "2026-12-22",
      source: "phone",
      lines: [{ productId: b.croissant.id, quantity: 12 }],
    };
    const order = await saveOrder(b.production, input);
    const other = await saveOrder(b.production, { ...input, customerId: b.saltbush.id });

    await deleteOrder(b.production, order.id);

    await expect(getOrder(b.production, order.id)).rejects.toThrow(NotFoundError);
    await expect(deleteOrder(b.production, order.id)).rejects.toThrow(NotFoundError);
    const range = { from: "2026-12-22", to: "2026-12-22" };
    expect((await listOrders(b.production, range)).map((o) => o.id)).toEqual([other.id]);
    expect(await orderedTotals(b.production, range)).toMatchObject([{ productName: "Croissant", quantity: 12 }]);

    const again = await saveOrder(b.production, input);
    expect(again.id).not.toBe(order.id);
  });
});

describe("orders: saving validates the Order", () => {
  type Bakery = Awaited<ReturnType<typeof bakery>>;
  const phoneOrder = (b: Bakery, change: Partial<OrderInput> = {}): OrderInput => ({
    customerId: b.fernwood.id,
    deliveryDate: "2026-12-22",
    source: "phone",
    lines: [{ productId: b.croissant.id, quantity: 12 }],
    ...change,
  });

  async function expectRefused(b: Bakery, input: OrderInput, message: RegExp) {
    await expect(saveOrder(b.production, input)).rejects.toThrow(ValidationError);
    await expect(saveOrder(b.production, input)).rejects.toThrow(message);
    expect(await listOrders(b.production, { from: "2000-01-01", to: "2100-01-01" })).toEqual([]);
  }

  it.each([0, -3, 1.5, Number.NaN])("refuses quantity %s: quantities are whole numbers above zero", async (quantity) => {
    const b = await bakery();
    await expectRefused(b, phoneOrder(b, { lines: [{ productId: b.croissant.id, quantity }] }), /whole number above zero/);
  });

  it("refuses the same Product twice", async () => {
    const b = await bakery();
    const lines = [
      { productId: b.croissant.id, quantity: 12 },
      { productId: b.croissant.id, quantity: 2 },
    ];
    await expectRefused(b, phoneOrder(b, { lines }), /Croissant appears more than once/);
  });

  it("refuses an Order with no lines", async () => {
    const b = await bakery();
    await expectRefused(b, phoneOrder(b, { lines: [] }), /at least one Product/);
  });

  it("refuses an unknown Product", async () => {
    const b = await bakery();
    await expectRefused(b, phoneOrder(b, { lines: [{ productId: "nope", quantity: 1 }] }), /Product not found/);
  });

  it("refuses an inactive Product", async () => {
    const b = await bakery();
    await deactivateProduct(b.admin, b.croissant.id);
    await expectRefused(b, phoneOrder(b), /Croissant is inactive/);
  });

  it("refuses an unknown Customer", async () => {
    const b = await bakery();
    await expectRefused(b, phoneOrder(b, { customerId: "nope" }), /Customer not found/);
  });

  it("refuses an inactive Customer", async () => {
    const b = await bakery();
    await deactivateCustomer(b.admin, b.fernwood.id);
    await expectRefused(b, phoneOrder(b), /Fernwood Café is inactive/);
  });

  it.each(["2026-02-30", "22/12/2026", ""])("refuses Delivery Date %j", async (deliveryDate) => {
    const b = await bakery();
    await expectRefused(b, phoneOrder(b, { deliveryDate }), /Delivery Date/);
  });

  it("refuses an Order Source that isn't one of the five", async () => {
    const b = await bakery();
    await expectRefused(b, phoneOrder(b, { source: "fax" as OrderInput["source"] }), /Order Source/);
  });

  it("refuses changing an existing Order to use a Product that has since been deactivated", async () => {
    const b = await bakery();
    const order = await saveOrder(b.production, phoneOrder(b));
    await deactivateProduct(b.admin, b.croissant.id);

    await expect(saveOrder(b.production, phoneOrder(b))).rejects.toThrow(/Croissant is inactive/);
    expect((await getOrder(b.production, order.id)).lines).toMatchObject([{ productName: "Croissant", quantity: 12 }]);
  });

  it("trims the Order Ref and notes, storing blanks as empty", async () => {
    const b = await bakery();
    const order = await saveOrder(
      b.production,
      phoneOrder(b, { orderRef: "  ", lines: [{ productId: b.croissant.id, quantity: 2, notes: " cut " }] }),
    );
    expect(order).toMatchObject({ orderRef: null, lines: [{ notes: "cut" }] });
  });
});

describe("orders: listing and ordered totals", () => {
  it("lists Orders in a date range by date then Customer, optionally for one Customer", async () => {
    const b = await bakery();
    const line = [{ productId: b.croissant.id, quantity: 3 }];
    const save = (customerId: string, deliveryDate: string) =>
      saveOrder(b.production, { customerId, deliveryDate, source: "email", lines: line });
    await save(b.saltbush.id, "2026-12-21");
    await save(b.saltbush.id, "2026-12-22");
    await save(b.fernwood.id, "2026-12-22");
    await save(b.fernwood.id, "2026-12-24");

    const range = { from: "2026-12-21", to: "2026-12-22" };
    expect((await listOrders(b.production, range)).map((o) => [o.deliveryDate, o.customer.name])).toEqual([
      ["2026-12-21", "Saltbush Deli"],
      ["2026-12-22", "Fernwood Café"],
      ["2026-12-22", "Saltbush Deli"],
    ]);
    expect(
      (await listOrders(b.production, { ...range, customerId: b.saltbush.id })).map((o) => o.deliveryDate),
    ).toEqual(["2026-12-21", "2026-12-22"]);
    expect((await listOrders(b.production, range))[0]).toMatchObject({
      source: "email",
      lastChangedVia: "manual",
      lineCount: 1,
      totalQuantity: 3,
    });
  });

  it("ordered totals sum every Order regardless of Source, per Product per Delivery Date", async () => {
    const b = await bakery();
    await saveOrder(b.production, {
      customerId: b.fernwood.id,
      deliveryDate: "2026-12-22",
      source: "ordermentum",
      lines: [
        { productId: b.croissant.id, quantity: 12 },
        { productId: b.baguette.id, quantity: 5 },
      ],
    });
    await saveOrder(b.production, {
      customerId: b.saltbush.id,
      deliveryDate: "2026-12-22",
      source: "whatsapp",
      lines: [{ productId: b.croissant.id, quantity: 8 }],
    });
    await saveOrder(b.production, {
      customerId: b.saltbush.id,
      deliveryDate: "2026-12-23",
      source: "other",
      lines: [{ productId: b.croissant.id, quantity: 1 }],
    });

    expect(
      (await orderedTotals(b.production, { from: "2026-12-22", to: "2026-12-23" })).map((t) => [
        t.deliveryDate,
        t.productName,
        t.quantity,
      ]),
    ).toEqual([
      ["2026-12-22", "Baguette", 5],
      ["2026-12-22", "Croissant", 20],
      ["2026-12-23", "Croissant", 1],
    ]);
  });

  it("refuses a date range that isn't two real dates in order", async () => {
    const b = await bakery();
    await expect(listOrders(b.production, { from: "2026-12-23", to: "2026-12-22" })).rejects.toThrow(ValidationError);
    await expect(orderedTotals(b.production, { from: "soon", to: "2026-12-22" })).rejects.toThrow(ValidationError);
  });

  it("two saves for the same Customer and Delivery Date at the same moment still make one Order", async () => {
    const b = await bakery();
    const input = (quantity: number): OrderInput => ({
      customerId: b.fernwood.id,
      deliveryDate: "2026-12-22",
      source: "phone",
      lines: [{ productId: b.croissant.id, quantity }],
    });

    const [x, y] = await Promise.all([saveOrder(b.production, input(1)), saveOrder(b.production, input(2))]);

    expect(x.id).toBe(y.id);
    expect(await listOrders(b.production, { from: "2026-12-22", to: "2026-12-22" })).toHaveLength(1);
  });
});

describe("orders: roles", () => {
  it("a baker is refused every Orders operation", async () => {
    const b = await bakery();
    const order = await saveOrder(b.production, {
      customerId: b.fernwood.id,
      deliveryDate: "2026-12-22",
      source: "phone",
      lines: [{ productId: b.croissant.id, quantity: 1 }],
    });
    const range = { from: "2026-12-22", to: "2026-12-22" };

    await expect(
      saveOrder(b.baker, {
        customerId: b.fernwood.id,
        deliveryDate: "2026-12-23",
        source: "phone",
        lines: [{ productId: b.croissant.id, quantity: 1 }],
      }),
    ).rejects.toThrow(ForbiddenError);
    await expect(getOrder(b.baker, order.id)).rejects.toThrow(ForbiddenError);
    await expect(orderHistory(b.baker, order.id)).rejects.toThrow(ForbiddenError);
    await expect(listOrders(b.baker, range)).rejects.toThrow(ForbiddenError);
    await expect(orderedTotals(b.baker, range)).rejects.toThrow(ForbiddenError);
    await expect(deleteOrder(b.baker, order.id)).rejects.toThrow(ForbiddenError);
    expect(await listOrders(b.production, { from: "2026-12-01", to: "2026-12-31" })).toHaveLength(1);
  });
});

describe("orders: Organization isolation", () => {
  it("another Organization's Orders, Customers and Products behave as if they didn't exist", async () => {
    const a = await bakery("bakery-a");
    const b = await bakery("bakery-b");
    const order = await saveOrder(a.production, {
      customerId: a.fernwood.id,
      deliveryDate: "2026-12-22",
      source: "phone",
      lines: [{ productId: a.croissant.id, quantity: 7 }],
    });
    const range = { from: "2026-12-01", to: "2026-12-31" };

    expect(await listOrders(b.production, range)).toEqual([]);
    expect(await listOrders(b.production, { ...range, customerId: a.fernwood.id })).toEqual([]);
    expect(await orderedTotals(b.production, range)).toEqual([]);
    await expect(getOrder(b.production, order.id)).rejects.toThrow(NotFoundError);
    await expect(orderHistory(b.production, order.id)).rejects.toThrow(NotFoundError);
    await expect(deleteOrder(b.production, order.id)).rejects.toThrow(NotFoundError);

    // B can't save onto A's Customer or Products.
    await expect(
      saveOrder(b.production, {
        customerId: a.fernwood.id,
        deliveryDate: "2026-12-22",
        source: "phone",
        lines: [{ productId: b.croissant.id, quantity: 1 }],
      }),
    ).rejects.toThrow(/Customer not found/);
    await expect(
      saveOrder(b.production, {
        customerId: b.fernwood.id,
        deliveryDate: "2026-12-22",
        source: "phone",
        lines: [{ productId: a.croissant.id, quantity: 1 }],
      }),
    ).rejects.toThrow(/Product not found/);

    // A's Order is untouched.
    expect(await getOrder(a.production, order.id)).toMatchObject({ lines: [{ quantity: 7 }] });
    expect(await orderHistory(a.production, order.id)).toHaveLength(1);
    expect(await listOrders(b.production, range)).toEqual([]);
  });
});

describe("orders: delivered quantities", () => {
  it("sums each Product's Order Lines per Delivery Date in the range, inactive Products included, for every role", async () => {
    const b = await bakery();
    const other = await bakery("bakery-b");
    const order = (customerId: string, deliveryDate: string, lines: { productId: string; quantity: number }[]) =>
      saveOrder(b.production, { customerId, deliveryDate, source: "phone", lines });
    await order(b.fernwood.id, "2026-12-21", [{ productId: b.croissant.id, quantity: 99 }]); // before the range
    await order(b.fernwood.id, "2026-12-22", [
      { productId: b.croissant.id, quantity: 12 },
      { productId: b.baguette.id, quantity: 5 },
    ]);
    await order(b.saltbush.id, "2026-12-22", [{ productId: b.croissant.id, quantity: 8 }]);
    await order(b.saltbush.id, "2026-12-23", [{ productId: b.baguette.id, quantity: 3 }]);
    await order(b.saltbush.id, "2026-12-24", [{ productId: b.croissant.id, quantity: 50 }]); // after the range
    await deactivateProduct(b.admin, b.baguette.id);
    await saveOrder(other.production, {
      customerId: other.fernwood.id,
      deliveryDate: "2026-12-22",
      source: "phone",
      lines: [{ productId: other.croissant.id, quantity: 40 }],
    });

    const delivered = await deliveredQuantities(b.baker, { from: "2026-12-22", to: "2026-12-23" });

    // Croissant 12 + 8 = 20 on the 22nd; the baguette's 5 and 3 still count after it is deactivated.
    expect(delivered).toHaveLength(3);
    expect(delivered).toEqual(
      expect.arrayContaining([
        { deliveryDate: "2026-12-22", productId: b.croissant.id, quantity: 20 },
        { deliveryDate: "2026-12-22", productId: b.baguette.id, quantity: 5 },
        { deliveryDate: "2026-12-23", productId: b.baguette.id, quantity: 3 },
      ]),
    );
  });
});
