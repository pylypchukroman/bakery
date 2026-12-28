import { beforeEach, describe, expect, it, vi } from "vitest";
import { createCustomer, createProduct, listCustomers, listProducts } from "@/server/catalog";
import { listInvitations } from "@/server/organizations";
import { listOrders } from "@/server/orders";
import { createShift, getProductionSettings, getProductStages } from "@/server/production";
import { createSupplier, listOpenPurchaseOrders, listSuppliers } from "@/server/purchasing";
import { createStockItem } from "@/server/stock";
import { exampleBakery, exampleSheet, newBakery } from "../../../tests/support/example-sheets";
import { signIn } from "../../../tests/support/sign-in";

// Pages and server actions of every signed-in route group, called as Next.js
// would. The request is the only stand-in: `headers()` returns whatever this
// test puts in `request`.
let request = new Headers();
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => request }));
vi.mock("next/cache", () => ({ refresh: () => {}, revalidatePath: () => {} }));

const customers = await import("./customers/actions");
const products = await import("./products/actions");
const orders = await import("./orders/actions");
const importing = await import("./orders/import/actions");
const settings = await import("./settings/actions");
const suppliers = await import("./suppliers/actions");
const purchasing = await import("./purchasing/actions");
const pages = {
  customers: (await import("./customers/page")).default,
  products: (await import("./products/page")).default,
  orders: (await import("./orders/page")).default,
  newOrder: (await import("./orders/new/page")).default,
  order: (await import("./orders/[id]/page")).default,
  editOrder: (await import("./orders/[id]/edit/page")).default,
  importing: (await import("./orders/import/page")).default,
  settings: (await import("./settings/page")).default,
  suppliers: (await import("./suppliers/page")).default,
  purchasing: (await import("./purchasing/page")).default,
  newPurchaseOrder: (await import("./purchasing/new/page")).default,
  editPurchaseOrder: (await import("./purchasing/[id]/edit/page")).default,
  production: (await import("./production/page")).default,
  product: (await import("./products/[id]/page")).default,
};

const ALL = { from: "2026-01-01", to: "2027-12-31" };

/** A form with these fields, plus an organization id that must never be read. */
function form(fields: Record<string, string | string[] | File>, organizationId = "org-from-request") {
  const data = new FormData();
  data.set("organizationId", organizationId);
  for (const [key, value] of Object.entries(fields)) {
    for (const v of Array.isArray(value) ? value : [value]) data.append(key, v);
  }
  return data;
}

/** Runs a page or action without a session: it must redirect to /sign-in before doing anything. */
async function expectSignIn(call: () => Promise<unknown>) {
  await expect(call()).rejects.toMatchObject({ digest: expect.stringMatching(/^NEXT_REDIRECT;[a-z]+;\/sign-in;/) });
}

const params = <T>(value: T) => Promise.resolve(value);
const pageProps = { params: params({ id: "any" }), searchParams: params({}) } as never;

/** Bakery A, where the caller is signed in as org_admin, and Bakery B, whose id the request names. */
async function twoBakeries() {
  const a = await exampleBakery("bakery-a");
  const b = await newBakery("bakery-b");
  request = await signIn("admin@bakery-a.test", "password-123-abc");
  return { a, b };
}

beforeEach(() => {
  request = new Headers();
});

describe("products", () => {
  it("refuses every page and action without a session", async () => {
    await expectSignIn(() => pages.products());
    await expectSignIn(() => products.createProductWithRecipeAction(form({ name: "Rye", component: ["stock_item:x"], quantity: ["1"] })));
    await expectSignIn(() => products.renameProductAction(null, form({ id: "x", name: "Rye" })));
    await expectSignIn(() => products.setProductActiveAction(null, form({ id: "x", active: "false" })));
    await expectSignIn(() => products.removeProductAliasAction(null, form({ aliasId: "x" })));
  });

  it("creates in the session's Organization, whatever the request names", async () => {
    const { a, b } = await twoBakeries();

    const bag = await createStockItem(a.admin, { name: "Bag", kind: "packaging", unit: "each" });

    expect(
      await products.createProductWithRecipeAction(
        form({ name: "Rye Sourdough", component: [`stock_item:${bag.id}`], quantity: ["1"] }, b.admin.organizationId),
      ),
    ).toEqual({ created: "Rye Sourdough" });

    expect((await listProducts(a.admin)).map((p) => p.name)).toContain("Rye Sourdough");
    expect(await listProducts(b.admin)).toEqual([]);
  });
});

describe("production", () => {
  it("refuses every page and action without a session", async () => {
    await expectSignIn(() => pages.production(pageProps));
    await expectSignIn(() => pages.product(pageProps));
    await expectSignIn(() => products.saveProductStagesAction(null, form({ id: "x", type: ["bake"], daysBefore: ["0"], shiftId: ["x"], note: [""] })));
    await expectSignIn(() => products.setProductionSettingsAction(null, form({ id: "x", productionBufferPercent: "5", piecesPerTray: "" })));
  });

  it("saves stages and settings in the session's Organization; refusals come back as problems; the plan page renders", async () => {
    const { a, b } = await twoBakeries();
    const night = await createShift(a.admin, { name: "Night", startTime: "22:00", endTime: "06:00" });
    const [croissant] = (await listProducts(a.admin)).filter((p) => p.name === "Croissant");
    const stages = { id: croissant.id, type: ["shape", "bake"], daysBefore: ["1", ""], shiftId: [night.id, night.id], note: ["", ""] };

    expect(await products.saveProductStagesAction(null, form(stages, b.admin.organizationId))).toEqual([
      "Stage 2: days before is a whole number from 0 to 14.",
    ]);
    expect(await products.saveProductStagesAction(null, form({ ...stages, daysBefore: ["1", "0"] }, b.admin.organizationId))).toBeNull();
    expect((await getProductStages(a.admin, croissant.id)).map((s) => [s.type, s.daysBefore, s.shiftName])).toEqual([
      ["shape", 1, "Night"],
      ["bake", 0, "Night"],
    ]);

    expect(
      await products.setProductionSettingsAction(null, form({ id: croissant.id, productionBufferPercent: "5", piecesPerTray: "" })),
    ).toBeNull();
    expect(
      await products.setProductionSettingsAction(null, form({ id: croissant.id, productionBufferPercent: "5", piecesPerTray: "0" })),
    ).toBe("Pieces per tray is a whole number from 1 to 999, or blank.");
    expect(await getProductionSettings(a.admin, croissant.id)).toEqual({ productionBufferPercent: "5", piecesPerTray: null });

    await expect(
      pages.production({ params: params({}), searchParams: params({ date: "2027-01-05" }) } as never),
    ).resolves.toBeTruthy();
    await expect(pages.product({ params: params({ id: croissant.id }), searchParams: params({}) } as never)).resolves.toBeTruthy();
  });
});

describe("suppliers", () => {
  it("refuses every page and action without a session", async () => {
    await expectSignIn(() => pages.suppliers());
    await expectSignIn(() => suppliers.createSupplierAction(null, form({ name: "Dairy Co" })));
    await expectSignIn(() => suppliers.renameSupplierAction(null, form({ id: "x", name: "Dairy" })));
    await expectSignIn(() =>
      suppliers.setSupplierScheduleAction(null, form({ id: "x", deliveryWeekdays: ["1"], deadlineDaysBefore: "1", deadlineTime: "14:00" })),
    );
    await expectSignIn(() => suppliers.setSupplierActiveAction(null, form({ id: "x", active: "false" })));
  });

  it("creates and schedules in the session's Organization, whatever the request names; a blank deadline is refused", async () => {
    const { a, b } = await twoBakeries();

    expect(await suppliers.createSupplierAction(null, form({ name: "Dairy Co" }, b.admin.organizationId))).toBeNull();
    const [dairy] = await listSuppliers(a.admin);
    expect(
      await suppliers.setSupplierScheduleAction(
        null,
        form({ id: dairy.id, deliveryWeekdays: ["5", "2"], deadlineDaysBefore: "2", deadlineTime: "14:00" }),
      ),
    ).toBeNull();
    expect(
      await suppliers.setSupplierScheduleAction(null, form({ id: dairy.id, deadlineDaysBefore: "", deadlineTime: "14:00" })),
    ).toBe("The order deadline is a whole number of days before delivery, 0 or more.");

    expect(await listSuppliers(a.admin)).toMatchObject([
      { name: "Dairy Co", deliveryWeekdays: [2, 5], deadlineDaysBefore: 2, deadlineTime: "14:00" },
    ]);
    expect(await listSuppliers(b.admin)).toEqual([]);
  });
});

describe("purchasing", () => {
  it("refuses every page and action without a session", async () => {
    await expectSignIn(() => pages.purchasing());
    await expectSignIn(() => pages.newPurchaseOrder(pageProps));
    await expectSignIn(() => pages.editPurchaseOrder(pageProps));
    await expectSignIn(() =>
      purchasing.savePurchaseOrderAction(null, form({ id: "", supplierId: "x", expectedDeliveryDate: "2027-01-05", row: ["0"] })),
    );
    await expectSignIn(() => purchasing.deletePurchaseOrderAction(null, form({ id: "x" })));
  });

  it("creates in the session's Organization, whatever the request names; a refusal comes back as a message", async () => {
    const { a, b } = await twoBakeries();
    const mills = await createSupplier(a.admin, { name: "Allied Mills" });
    const flour = await createStockItem(a.admin, { name: "Flour", kind: "ingredient", unit: "kg" });
    const fields = { id: "", supplierId: mills.id, expectedDeliveryDate: "2027-01-05", row: ["0", "1"], "stockItemId.0": flour.id };

    expect(await purchasing.savePurchaseOrderAction(null, form({ ...fields, "quantity.0": "0" }))).toEqual({
      error: "Flour: enter more than 0 kg, written like 12.5 or 0.5, with at most 3 decimals.",
    });
    await expect(
      purchasing.savePurchaseOrderAction(null, form({ ...fields, "quantity.0": "25" }, b.admin.organizationId)),
    ).rejects.toMatchObject({ digest: expect.stringMatching(/;\/purchasing;/) });

    expect(await listOpenPurchaseOrders(a.admin)).toMatchObject([
      { supplierName: "Allied Mills", expectedDeliveryDate: "2027-01-05", lines: [{ name: "Flour", quantity: "25" }] },
    ]);
    expect(await listOpenPurchaseOrders(b.admin)).toEqual([]);
  });
});

describe("customers", () => {
  it("refuses every page and action without a session", async () => {
    await expectSignIn(() => pages.customers(pageProps));
    await expectSignIn(() => customers.createCustomerAction(form({ name: "Deli" })));
    await expectSignIn(() => customers.updateCustomerAction(form({ id: "x", name: "Deli" })));
    await expectSignIn(() => customers.setCustomerActiveAction(form({ id: "x", active: "false" })));
    await expectSignIn(() => customers.removeCustomerAliasAction(form({ aliasId: "x" })));
  });

  it("creates in the session's Organization, whatever the request names", async () => {
    const { a, b } = await twoBakeries();

    await expect(customers.createCustomerAction(form({ name: "Harbour Deli" }, b.admin.organizationId))).rejects.toMatchObject({
      digest: expect.stringMatching(/;\/customers;/),
    });

    expect((await listCustomers(a.admin)).map((c) => c.name)).toContain("Harbour Deli");
    expect(await listCustomers(b.admin)).toEqual([]);
  });
});

describe("orders", () => {
  it("refuses every page and action without a session", async () => {
    await expectSignIn(() => pages.orders(pageProps));
    await expectSignIn(() => pages.newOrder(pageProps));
    await expectSignIn(() => pages.order(pageProps));
    await expectSignIn(() => pages.editOrder(pageProps));
    await expectSignIn(() => orders.saveOrderAction(null, form({ customerId: "x", deliveryDate: "2026-12-22", source: "phone" })));
    await expectSignIn(() => orders.deleteOrderAction(null, form({ id: "x" })));
  });

  it("saves in the session's Organization, whatever the request names", async () => {
    const { a, b } = await twoBakeries();
    const customer = await createCustomer(a.admin, { name: "Harbour Deli" });
    const product = await createProduct(a.admin, { name: "Rye Sourdough" });

    await expect(
      orders.saveOrderAction(
        null,
        form(
          { customerId: customer.id, deliveryDate: "2026-12-22", source: "phone", row: "0", "productId.0": product.id, "quantity.0": "4" },
          b.admin.organizationId,
        ),
      ),
    ).rejects.toMatchObject({ digest: expect.stringMatching(/;\/orders\/[^;]+;/) });

    expect(await listOrders(a.admin, ALL)).toHaveLength(1);
    expect(await listOrders(b.admin, ALL)).toEqual([]);
  });
});

describe("orders/import", () => {
  const sheet = () => {
    const { bytes, fileName } = exampleSheet("orders-example.xlsx");
    return new File([new Uint8Array(bytes)], fileName);
  };

  it("refuses every page and action without a session", async () => {
    await expectSignIn(() => pages.importing());
    await expectSignIn(() => importing.previewSheetAction(form({ file: sheet() })));
    await expectSignIn(() => importing.importSheetAction(form({ file: sheet() })));
    await expectSignIn(() => importing.matchNameAction({ kind: "newCustomer", name: "Harbour Deli" }));
  });

  it("previews against the session's Organization, whatever the request names", async () => {
    const { b } = await twoBakeries();

    const result = await importing.previewSheetAction(form({ file: sheet() }, b.admin.organizationId));

    expect(result).toMatchObject({ preview: { unknownCustomers: [], unknownProducts: [], canImport: true } });
  });
});

describe("settings", () => {
  it("refuses every page and action without a session", async () => {
    await expectSignIn(() => pages.settings());
    await expectSignIn(() => settings.updateTimezoneAction(null, form({ timezone: "UTC" })));
    await expectSignIn(() => settings.inviteMemberAction(null, form({ email: "pat@x.test", role: "baker" })));
    await expectSignIn(() => settings.cancelInvitationAction(null, form({ invitationId: "x" })));
    await expectSignIn(() => settings.changeMemberRoleAction(null, form({ memberId: "x", role: "baker" })));
    await expectSignIn(() => settings.removeMemberAction(null, form({ memberId: "x" })));
  });

  it("invites into the session's Organization, whatever the request names", async () => {
    const { a, b } = await twoBakeries();
    request.set("host", "localhost:3000");

    const result = await settings.inviteMemberAction(null, form({ email: "pat@x.test", role: "baker" }, b.admin.organizationId));

    expect(result).toMatchObject({ notice: expect.stringMatching(/pat@x.test/) });
    expect((await listInvitations(a.admin)).map((i) => i.email)).toEqual(["pat@x.test"]);
    expect(await listInvitations(b.admin)).toEqual([]);
  });
});
