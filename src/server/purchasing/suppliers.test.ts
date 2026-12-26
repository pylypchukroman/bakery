import { describe, expect, it } from "vitest";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { createOrganizationWithAdmin } from "../organizations";
import type { RequestContext } from "../request-context";
import {
  createSupplier,
  deactivateSupplier,
  getSupplier,
  listSuppliers,
  reactivateSupplier,
  renameSupplier,
  setSupplierSchedule,
} from ".";

async function bakery(): Promise<RequestContext> {
  const a = await createOrganizationWithAdmin({
    name: "Bakery A",
    slug: "bakery-a",
    timezone: "Australia/Sydney",
    admin: { name: "Alice", email: "alice@a.test", password: "password-a-123" },
  });
  return { ...a, role: "org_admin" };
}

async function twoBakeries() {
  const ctxA = await bakery();
  const b = await createOrganizationWithAdmin({
    name: "Bakery B",
    slug: "bakery-b",
    timezone: "Australia/Perth",
    admin: { name: "Bob", email: "bob@b.test", password: "password-b-123" },
  });
  const ctxB: RequestContext = { ...b, role: "org_admin" };
  return { ctxA, ctxB };
}

describe("purchasing: Suppliers", () => {
  it("a Supplier is created and read back with its delivery days and order deadline", async () => {
    const admin = await bakery();
    const created = await createSupplier(admin, {
      name: "  Allied Mills ",
      deliveryWeekdays: [5, 2, 2],
      deadlineDaysBefore: 2,
      deadlineTime: "14:00",
    });

    expect(created).toMatchObject({ name: "Allied Mills", active: true });
    expect(await getSupplier(admin, created.id)).toEqual({
      id: created.id,
      name: "Allied Mills",
      active: true,
      deliveryWeekdays: [2, 5],
      deadlineDaysBefore: 2,
      deadlineTime: "14:00",
    });
  });
});

describe("purchasing: Supplier names", () => {
  it("refuses a second Supplier whose name matches ignoring case and surrounding spaces, active or not", async () => {
    const admin = await bakery();
    const mills = await createSupplier(admin, { name: "Allied Mills" });

    await expect(createSupplier(admin, { name: " allied mills " })).rejects.toThrow(
      new ValidationError('A Supplier named "Allied Mills" already exists.'),
    );
    await deactivateSupplier(admin, mills.id);
    await expect(createSupplier(admin, { name: "ALLIED MILLS" })).rejects.toThrow(ValidationError);
    expect((await listSuppliers(admin)).map((s) => s.name)).toEqual(["Allied Mills"]);
  });

  it("refuses renaming to another Supplier's name, but allows changing only the case of its own", async () => {
    const admin = await bakery();
    await createSupplier(admin, { name: "Dairy Co" });
    const mills = await createSupplier(admin, { name: "allied mills" });

    await expect(renameSupplier(admin, mills.id, "DAIRY CO ")).rejects.toThrow(
      new ValidationError('A Supplier named "Dairy Co" already exists.'),
    );
    expect(await renameSupplier(admin, mills.id, "Allied Mills")).toMatchObject({ name: "Allied Mills" });
    expect((await listSuppliers(admin)).map((s) => s.name)).toEqual(["Allied Mills", "Dairy Co"]);
  });

  it("refuses an empty name", async () => {
    const admin = await bakery();
    await expect(createSupplier(admin, { name: "   " })).rejects.toThrow(
      new ValidationError("Supplier name can't be empty."),
    );
  });
});

describe("purchasing: Supplier schedule", () => {
  it("delivery days and order deadline can be changed; the name and status stay", async () => {
    const admin = await bakery();
    const dairy = await createSupplier(admin, { name: "Dairy Co" });
    expect(dairy).toMatchObject({ deliveryWeekdays: [], deadlineDaysBefore: 1, deadlineTime: "14:00" });

    await setSupplierSchedule(admin, dairy.id, { deliveryWeekdays: [1, 3, 5], deadlineDaysBefore: 2, deadlineTime: "09:30" });
    expect(await setSupplierSchedule(admin, dairy.id, { deliveryWeekdays: [7, 6], deadlineDaysBefore: 0, deadlineTime: "06:05" })).toEqual({
      id: dairy.id,
      name: "Dairy Co",
      active: true,
      deliveryWeekdays: [6, 7],
      deadlineDaysBefore: 0,
      deadlineTime: "06:05",
    });
    expect(await getSupplier(admin, dairy.id)).toMatchObject({ deliveryWeekdays: [6, 7], deadlineTime: "06:05" });
  });

  it("refuses a negative or fractional number of days, a bad time of day and a day that isn't a weekday", async () => {
    const admin = await bakery();
    const dairy = await createSupplier(admin, { name: "Dairy Co" });
    const ok = { deliveryWeekdays: [2], deadlineDaysBefore: 1, deadlineTime: "14:00" };

    await expect(setSupplierSchedule(admin, dairy.id, { ...ok, deadlineDaysBefore: -1 })).rejects.toThrow(
      new ValidationError("The order deadline is a whole number of days before delivery, 0 or more."),
    );
    await expect(setSupplierSchedule(admin, dairy.id, { ...ok, deadlineDaysBefore: 1.5 })).rejects.toThrow(ValidationError);
    for (const time of ["24:00", "14:60", "2pm", "", "9:00"]) {
      await expect(setSupplierSchedule(admin, dairy.id, { ...ok, deadlineTime: time })).rejects.toThrow(
        new ValidationError("The order deadline time is a time of day, HH:MM."),
      );
    }
    await expect(setSupplierSchedule(admin, dairy.id, { ...ok, deliveryWeekdays: [0] })).rejects.toThrow(
      new ValidationError("Delivery days are weekdays, Monday to Sunday."),
    );
    await expect(createSupplier(admin, { name: "Mills", ...ok, deadlineDaysBefore: -2 })).rejects.toThrow(ValidationError);
    expect(await getSupplier(admin, dairy.id)).toMatchObject({ deliveryWeekdays: [], deadlineDaysBefore: 1, deadlineTime: "14:00" });
  });
});

describe("purchasing: Supplier status", () => {
  it("a Supplier can be deactivated and reactivated, keeping its name and schedule", async () => {
    const admin = await bakery();
    const dairy = await createSupplier(admin, { name: "Dairy Co", deliveryWeekdays: [3], deadlineDaysBefore: 1, deadlineTime: "12:00" });

    expect(await deactivateSupplier(admin, dairy.id)).toMatchObject({ active: false });
    expect(await listSuppliers(admin)).toMatchObject([{ name: "Dairy Co", active: false }]);
    expect(await reactivateSupplier(admin, dairy.id)).toEqual({ ...dairy, active: true });
  });
});

describe("purchasing: Supplier access by role", () => {
  const schedule = { deliveryWeekdays: [1], deadlineDaysBefore: 1, deadlineTime: "10:00" };

  it("production can list and read Suppliers but can't create, rename, reschedule, deactivate or reactivate them", async () => {
    const admin = await bakery();
    const dairy = await createSupplier(admin, { name: "Dairy Co" });
    const production: RequestContext = { ...admin, role: "production" };

    expect((await listSuppliers(production)).map((s) => s.name)).toEqual(["Dairy Co"]);
    expect(await getSupplier(production, dairy.id)).toMatchObject({ name: "Dairy Co" });
    await expect(createSupplier(production, { name: "Mills" })).rejects.toThrow(ForbiddenError);
    await expect(renameSupplier(production, dairy.id, "Dairy")).rejects.toThrow(ForbiddenError);
    await expect(setSupplierSchedule(production, dairy.id, schedule)).rejects.toThrow(ForbiddenError);
    await expect(deactivateSupplier(production, dairy.id)).rejects.toThrow(ForbiddenError);
    await expect(reactivateSupplier(production, dairy.id)).rejects.toThrow(ForbiddenError);
    expect(await getSupplier(admin, dairy.id)).toEqual(dairy);
  });

  it("baker is refused on every Supplier function, reads included", async () => {
    const admin = await bakery();
    const dairy = await createSupplier(admin, { name: "Dairy Co" });
    const baker: RequestContext = { ...admin, role: "baker" };

    await expect(listSuppliers(baker)).rejects.toThrow(ForbiddenError);
    await expect(getSupplier(baker, dairy.id)).rejects.toThrow(ForbiddenError);
    await expect(createSupplier(baker, { name: "Mills" })).rejects.toThrow(ForbiddenError);
    await expect(renameSupplier(baker, dairy.id, "Dairy")).rejects.toThrow(ForbiddenError);
    await expect(setSupplierSchedule(baker, dairy.id, schedule)).rejects.toThrow(ForbiddenError);
    await expect(deactivateSupplier(baker, dairy.id)).rejects.toThrow(ForbiddenError);
    await expect(reactivateSupplier(baker, dairy.id)).rejects.toThrow(ForbiddenError);
  });
});

describe("purchasing: Supplier tenant isolation", () => {
  it("Organization B can't list, read or change Organization A's Suppliers; A's ids read as not found", async () => {
    const { ctxA, ctxB } = await twoBakeries();
    const dairy = await createSupplier(ctxA, { name: "Dairy Co", deliveryWeekdays: [2], deadlineDaysBefore: 1, deadlineTime: "14:00" });

    expect(await listSuppliers(ctxB)).toEqual([]);
    await expect(getSupplier(ctxB, dairy.id)).rejects.toThrow(NotFoundError);
    await expect(renameSupplier(ctxB, dairy.id, "Stolen")).rejects.toThrow(NotFoundError);
    await expect(
      setSupplierSchedule(ctxB, dairy.id, { deliveryWeekdays: [], deadlineDaysBefore: 0, deadlineTime: "00:00" }),
    ).rejects.toThrow(NotFoundError);
    await expect(deactivateSupplier(ctxB, dairy.id)).rejects.toThrow(NotFoundError);
    await expect(reactivateSupplier(ctxB, dairy.id)).rejects.toThrow(NotFoundError);
    expect(await getSupplier(ctxA, dairy.id)).toEqual(dairy);
  });

  it("each Organization may have a Supplier of the same name", async () => {
    const { ctxA, ctxB } = await twoBakeries();
    await createSupplier(ctxA, { name: "Dairy Co" });
    expect(await createSupplier(ctxB, { name: "dairy co" })).toMatchObject({ name: "dairy co" });
  });
});
