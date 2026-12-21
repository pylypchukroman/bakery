import { describe, expect, it } from "vitest";
import { createOrganizationWithAdmin } from "../organizations";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { RequestContext } from "../request-context";
import {
  createCustomer,
  deactivateCustomer,
  getCustomer,
  listCustomers,
  reactivateCustomer,
  renameCustomer,
  setCustomerDeliveryWeekdays,
} from "./customers";

async function bakery(slug = "bakery-a"): Promise<RequestContext> {
  const org = await createOrganizationWithAdmin({
    name: `Bakery ${slug}`,
    slug,
    timezone: "Australia/Sydney",
    admin: { name: "Admin", email: `admin@${slug}.test`, password: "password-123-abc" },
  });
  return { ...org, role: "org_admin" };
}

describe("customers: keeping the list", () => {
  it("an org_admin creates a Customer with usual delivery weekdays", async () => {
    const admin = await bakery();

    const created = await createCustomer(admin, { name: "  Fernwood Café ", deliveryWeekdays: ["fri", "mon", "wed"] });

    expect(created).toMatchObject({ name: "Fernwood Café", deliveryWeekdays: ["mon", "wed", "fri"], active: true });
    expect(await listCustomers(admin)).toEqual([created]);
  });

  it("refuses a name that clashes with another Customer ignoring case and surrounding spaces", async () => {
    const admin = await bakery();
    await createCustomer(admin, { name: "Northgate Grocer" });

    await expect(createCustomer(admin, { name: " northgate GROCER  " })).rejects.toThrow(ValidationError);
    expect((await listCustomers(admin)).map((c) => c.name)).toEqual(["Northgate Grocer"]);
  });

  it("an org_admin renames a Customer, including a change of case only, but not onto another Customer's name", async () => {
    const admin = await bakery();
    const fernwood = await createCustomer(admin, { name: "Fernwood Cafe" });
    await createCustomer(admin, { name: "Saltbush Deli" });

    await renameCustomer(admin, fernwood.id, "fernwood café");
    await renameCustomer(admin, fernwood.id, "Fernwood Café");
    await expect(renameCustomer(admin, fernwood.id, "SALTBUSH DELI ")).rejects.toThrow(ValidationError);

    expect(await getCustomer(admin, fernwood.id)).toMatchObject({ name: "Fernwood Café" });
  });

  it("an org_admin deactivates and reactivates a Customer, who stays listed meanwhile", async () => {
    const admin = await bakery();
    const deli = await createCustomer(admin, { name: "Saltbush Deli" });

    await deactivateCustomer(admin, deli.id);
    expect(await listCustomers(admin)).toEqual([{ ...deli, active: false }]);

    await reactivateCustomer(admin, deli.id);
    expect(await getCustomer(admin, deli.id)).toEqual(deli);
  });

  it("an org_admin changes a Customer's usual delivery weekdays", async () => {
    const admin = await bakery();
    const grocer = await createCustomer(admin, { name: "Northgate Grocer", deliveryWeekdays: ["mon"] });

    await setCustomerDeliveryWeekdays(admin, grocer.id, ["sat", "tue", "tue"]);
    expect((await getCustomer(admin, grocer.id)).deliveryWeekdays).toEqual(["tue", "sat"]);

    await expect(setCustomerDeliveryWeekdays(admin, grocer.id, ["monday"])).rejects.toThrow(ValidationError);
    await setCustomerDeliveryWeekdays(admin, grocer.id, []);
    expect((await getCustomer(admin, grocer.id)).deliveryWeekdays).toEqual([]);
  });
});

/** Every change operation, applied to one Customer. */
function changes(customerId: string) {
  return {
    create: (ctx: RequestContext) => createCustomer(ctx, { name: "Juniper & Oak Café" }),
    rename: (ctx: RequestContext) => renameCustomer(ctx, customerId, "Renamed"),
    setWeekdays: (ctx: RequestContext) => setCustomerDeliveryWeekdays(ctx, customerId, ["sun"]),
    deactivate: (ctx: RequestContext) => deactivateCustomer(ctx, customerId),
    reactivate: (ctx: RequestContext) => reactivateCustomer(ctx, customerId),
  };
}

describe("customers: roles", () => {
  it("production can list and view Customers but is refused every change", async () => {
    const admin = await bakery();
    const deli = await createCustomer(admin, { name: "Saltbush Deli", deliveryWeekdays: ["tue"] });
    const production: RequestContext = { ...admin, role: "production" };

    expect(await listCustomers(production)).toEqual([deli]);
    expect(await getCustomer(production, deli.id)).toEqual(deli);
    for (const [name, change] of Object.entries(changes(deli.id))) {
      await expect(change(production), name).rejects.toThrow(ForbiddenError);
    }
    expect(await listCustomers(admin)).toEqual([deli]);
  });

  it("baker is refused every Customer operation, including viewing", async () => {
    const admin = await bakery();
    const deli = await createCustomer(admin, { name: "Saltbush Deli" });
    const baker: RequestContext = { ...admin, role: "baker" };

    await expect(listCustomers(baker)).rejects.toThrow(ForbiddenError);
    await expect(getCustomer(baker, deli.id)).rejects.toThrow(ForbiddenError);
    for (const [name, change] of Object.entries(changes(deli.id))) {
      await expect(change(baker), name).rejects.toThrow(ForbiddenError);
    }
    expect(await listCustomers(admin)).toEqual([deli]);
  });
});

describe("customers: tenant isolation", () => {
  it("Organization B can't see or change Organization A's Customers, which read as not found", async () => {
    const adminA = await bakery("bakery-a");
    const adminB = await bakery("bakery-b");
    const deli = await createCustomer(adminA, { name: "Saltbush Deli", deliveryWeekdays: ["tue"] });

    expect(await listCustomers(adminB)).toEqual([]);
    await expect(getCustomer(adminB, deli.id)).rejects.toThrow(NotFoundError);
    const updates = Object.entries(changes(deli.id)).filter(([name]) => name !== "create");
    for (const [name, change] of updates) {
      await expect(change(adminB), name).rejects.toThrow(NotFoundError);
    }
    expect(await listCustomers(adminA)).toEqual([deli]);
  });

  it("names are unique per Organization: B may use a name A already has", async () => {
    const adminA = await bakery("bakery-a");
    const adminB = await bakery("bakery-b");
    await createCustomer(adminA, { name: "Saltbush Deli" });

    const theirs = await createCustomer(adminB, { name: "saltbush deli" });

    expect(await listCustomers(adminB)).toEqual([theirs]);
    expect((await listCustomers(adminA)).map((c) => c.name)).toEqual(["Saltbush Deli"]);
  });
});
