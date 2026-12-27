import { describe, expect, it } from "vitest";
import { createCustomer, createProduct, deactivateProduct, reactivateProduct } from "../catalog";
import { createOrganizationWithAdmin } from "../organizations";
import { saveOrder } from "../orders";
import { ForbiddenError, ValidationError } from "../errors";
import type { RequestContext } from "../request-context";
import { createShift, deactivateShift, getProductionPlan, saveProductStages, setProductionSettings } from ".";

// Every date here is in 2026 in Australia/Sydney, on daylight time (UTC+11) until 5 April:
// Wed 18 Feb, Wed 25 Feb, Sun 1 Mar, Mon 2, Tue 3, Wed 4, Thu 5, Fri 6.
// The Order Cutoff is the default: 1 day before the Delivery Date, at 14:00.

/** An instant on the bakery's wall clock in Sydney: at("2026-03-02", "09:00"). */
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

/** Day and Night Shifts, a Croissant shaped 1 day before on Night and baked 0 days before on Night, and a Cafe ordering it. */
async function croissantBakery(slug = "bakery-a") {
  const admin = await bakery(slug);
  const day = await createShift(admin, { name: "Day", startTime: "06:00", endTime: "14:00" });
  const night = await createShift(admin, { name: "Night", startTime: "22:00", endTime: "06:00" });
  const croissant = await createProduct(admin, { name: "Croissant" });
  await saveProductStages(admin, croissant.id, {
    stages: [
      { type: "shape", daysBefore: 1, shiftId: night.id, note: "retard in the walk-in" },
      { type: "bake", daysBefore: 0, shiftId: night.id, note: "" },
    ],
  });
  const cafe = await createCustomer(admin, { name: "Cafe" });
  const order = (deliveryDate: string, lines: { productId: string; quantity: number }[]) =>
    saveOrder(admin, { customerId: cafe.id, deliveryDate, source: "phone", lines });
  return { admin, day, night, croissant, cafe, order };
}

describe("production: the Production Plan", () => {
  it("a croissant shaped 1 day before on Night and baked 0 days before on Night lands on the right work dates and Shifts", async () => {
    const { admin, day, night, croissant, order } = await croissantBakery();
    await order("2026-03-04", [{ productId: croissant.id, quantity: 30 }]);
    await order("2026-03-05", [{ productId: croissant.id, quantity: 20 }]);
    const now = at("2026-03-02", "09:00"); // before any cutoff; no history, so the Forecast is 0 and Demand is the Orders

    // Wednesday: Night bakes Wednesday's 30 and shapes Thursday's 20.
    const line = { kind: "product", productId: croissant.id, name: "Croissant", trays: null, final: false };
    expect(await getProductionPlan(admin, "2026-03-04", now)).toEqual({
      workDate: "2026-03-04",
      shifts: [
        { shiftId: day.id, name: "Day", startTime: "06:00", endTime: "14:00", mix: [], shape: [], bake: [] },
        {
          shiftId: night.id,
          name: "Night",
          startTime: "22:00",
          endTime: "06:00",
          mix: [],
          shape: [{ ...line, stageType: "shape", note: "retard in the walk-in", quantity: 20, deliveryDates: ["2026-03-05"] }],
          bake: [{ ...line, stageType: "bake", note: null, quantity: 30, deliveryDates: ["2026-03-04"] }],
        },
      ],
      warnings: [],
    });

    // Tuesday: Night shapes Wednesday's 30; nothing is baked for Tuesday.
    const tuesday = await getProductionPlan(admin, "2026-03-03", now);
    expect(tuesday.shifts[1]).toMatchObject({
      name: "Night",
      shape: [{ stageType: "shape", quantity: 30, deliveryDates: ["2026-03-04"] }],
      bake: [],
    });
    // Thursday: Night bakes Thursday's 20; nothing for Friday is shaped.
    const thursday = await getProductionPlan(admin, "2026-03-05", now);
    expect(thursday.shifts[1]).toMatchObject({ shape: [], bake: [{ quantity: 20, deliveryDates: ["2026-03-05"] }] });
  });

  it("the Production Buffer is added to Demand and rounded up to whole pieces", async () => {
    const { admin, croissant, order } = await croissantBakery();
    const now = at("2026-03-02", "09:00");
    await order("2026-03-04", [{ productId: croissant.id, quantity: 30 }]);
    await order("2026-03-05", [{ productId: croissant.id, quantity: 47 }]);

    // 30 × 1.1 = 33 exactly, not 34; 47 × 1.1 = 51.7 → 52.
    await setProductionSettings(admin, croissant.id, { productionBufferPercent: "10", piecesPerTray: null });
    let wednesday = (await getProductionPlan(admin, "2026-03-04", now)).shifts[1];
    expect(wednesday.bake.map((l) => l.quantity)).toEqual([33]);
    expect(wednesday.shape.map((l) => l.quantity)).toEqual([52]);

    // 30 × 1.075 = 32.25 → 33; 47 × 1.075 = 50.525 → 51.
    await setProductionSettings(admin, croissant.id, { productionBufferPercent: "7.5", piecesPerTray: null });
    wednesday = (await getProductionPlan(admin, "2026-03-04", now)).shifts[1];
    expect(wednesday.bake.map((l) => l.quantity)).toEqual([33]);
    expect(wednesday.shape.map((l) => l.quantity)).toEqual([51]);
  });

  it("with pieces per tray, a line shows trays, the last one partial when the pieces don't divide evenly", async () => {
    const { admin, croissant, order } = await croissantBakery();
    const now = at("2026-03-02", "09:00");
    await order("2026-03-04", [{ productId: croissant.id, quantity: 48 }]);
    await order("2026-03-05", [{ productId: croissant.id, quantity: 47 }]);
    await setProductionSettings(admin, croissant.id, { productionBufferPercent: "0", piecesPerTray: 12 });

    // 48 = 4 full trays of 12; 47 = 4 trays, the last with 11.
    const wednesday = (await getProductionPlan(admin, "2026-03-04", now)).shifts[1];
    expect(wednesday.bake).toMatchObject([{ quantity: 48, trays: { count: 4, perTray: 12, lastTray: 12 } }]);
    expect(wednesday.shape).toMatchObject([{ quantity: 47, trays: { count: 4, perTray: 12, lastTray: 11 } }]);
  });

  it("a line includes Forecast until the Order Cutoff for its Delivery Date has passed, and is final from that moment", async () => {
    const { admin, croissant, order } = await croissantBakery();
    await order("2026-02-18", [{ productId: croissant.id, quantity: 40 }]);
    await order("2026-02-25", [{ productId: croissant.id, quantity: 40 }]);
    await order("2026-03-04", [{ productId: croissant.id, quantity: 30 }]);

    // Wednesday's cutoff is Tuesday 14:00. Before it, the Forecast is the median of the Wednesdays
    // 25 Feb and 18 Feb (the first Order), 40, which beats the 30 ordered: Demand 40.
    const before = (await getProductionPlan(admin, "2026-03-04", at("2026-03-03", "13:59"))).shifts[1];
    expect(before.bake).toMatchObject([{ quantity: 40, deliveryDates: ["2026-03-04"], final: false }]);

    // From 14:00 the Orders are final: Demand 30.
    const after = (await getProductionPlan(admin, "2026-03-04", at("2026-03-03", "14:00"))).shifts[1];
    expect(after.bake).toMatchObject([{ quantity: 30, deliveryDates: ["2026-03-04"], final: true }]);
  });

  it("warns about active Products with Demand but no stages, which are planned nowhere", async () => {
    const { admin, croissant, order } = await croissantBakery();
    const loaf = await createProduct(admin, { name: "Loaf" });
    await createProduct(admin, { name: "Scone" }); // no stages, but no Demand either
    const danish = await createProduct(admin, { name: "Danish" }); // no stages, Demand, but inactive
    await order("2026-03-06", [
      { productId: loaf.id, quantity: 10 },
      { productId: danish.id, quantity: 5 },
      { productId: croissant.id, quantity: 12 },
    ]);
    await deactivateProduct(admin, danish.id);

    // Friday's Demand is within the plan's two weeks ahead of Wednesday.
    const plan = await getProductionPlan(admin, "2026-03-04", at("2026-03-02", "09:00"));
    expect(plan.warnings).toEqual([{ kind: "product_without_stages", productId: loaf.id, name: "Loaf" }]);
    expect(plan.shifts.flatMap((s) => [...s.mix, ...s.shape, ...s.bake])).toEqual([]);
  });

  it("leaves out inactive Products and Shifts; with no active Shift there are no sheets", async () => {
    const { admin, day, night, croissant, order } = await croissantBakery();
    const brioche = await createProduct(admin, { name: "Brioche" });
    await saveProductStages(admin, brioche.id, { stages: [{ type: "bake", daysBefore: 0, shiftId: day.id, note: "" }] });
    await order("2026-03-04", [
      { productId: croissant.id, quantity: 30 },
      { productId: brioche.id, quantity: 8 },
    ]);
    const now = at("2026-03-02", "09:00");
    expect((await getProductionPlan(admin, "2026-03-04", now)).shifts.map((s) => [s.name, s.bake.map((l) => l.name)])).toEqual([
      ["Day", ["Brioche"]],
      ["Night", ["Croissant"]],
    ]);

    // Brioche's Day Shift is deactivated while Brioche is inactive; Brioche comes back, Day doesn't.
    await deactivateProduct(admin, brioche.id);
    await deactivateShift(admin, day.id);
    await reactivateProduct(admin, brioche.id);
    await deactivateProduct(admin, croissant.id);
    expect(await getProductionPlan(admin, "2026-03-04", now)).toMatchObject({
      shifts: [{ name: "Night", mix: [], shape: [], bake: [] }],
      warnings: [],
    });

    await deactivateShift(admin, night.id);
    expect((await getProductionPlan(admin, "2026-03-04", now)).shifts).toEqual([]);
  });
});

describe("production: bench sheets", () => {
  it("Mix and Laminate go on the mix sheet, Shape and Proof on the shape sheet, Bake, Finish and Other on the bake sheet", async () => {
    const { admin, day, order } = await croissantBakery();
    const muffin = await createProduct(admin, { name: "Muffin" });
    const types = ["mix", "laminate", "shape", "proof", "bake", "finish", "other"] as const;
    await saveProductStages(admin, muffin.id, { stages: types.map((type) => ({ type, daysBefore: 0, shiftId: day.id, note: "" })) });
    await order("2026-03-04", [{ productId: muffin.id, quantity: 6 }]);

    const [daySheets] = (await getProductionPlan(admin, "2026-03-04", at("2026-03-02", "09:00"))).shifts;
    expect({
      mix: daySheets.mix.map((l) => l.stageType),
      shape: daySheets.shape.map((l) => l.stageType),
      bake: daySheets.bake.map((l) => l.stageType),
    }).toEqual({ mix: ["mix", "laminate"], shape: ["shape", "proof"], bake: ["bake", "finish", "other"] });
  });
});

describe("production: the Production Plan's access and tenancy", () => {
  for (const role of ["baker", "production"] as const) {
    it(`${role} reads the same plan as org_admin`, async () => {
      const { admin, croissant, order } = await croissantBakery();
      await order("2026-03-04", [{ productId: croissant.id, quantity: 30 }]);
      const now = at("2026-03-02", "09:00");
      const ctx: RequestContext = { ...admin, role };
      expect(await getProductionPlan(ctx, "2026-03-04", now)).toEqual(await getProductionPlan(admin, "2026-03-04", now));
      await expect(setProductionSettings(ctx, croissant.id, { productionBufferPercent: "5", piecesPerTray: null })).rejects.toThrow(
        ForbiddenError,
      );
    });
  }

  it("another Organization's Shifts, stages and Demand never appear", async () => {
    const a = await croissantBakery("bakery-a");
    await a.order("2026-03-04", [{ productId: a.croissant.id, quantity: 30 }]);
    const b = await bakery("bakery-b");
    const now = at("2026-03-02", "09:00");

    expect(await getProductionPlan(b, "2026-03-04", now)).toEqual({ workDate: "2026-03-04", shifts: [], warnings: [] });
    const bNight = await createShift(b, { name: "Night", startTime: "22:00", endTime: "06:00" });
    expect((await getProductionPlan(b, "2026-03-04", now)).shifts).toEqual([
      { shiftId: bNight.id, name: "Night", startTime: "22:00", endTime: "06:00", mix: [], shape: [], bake: [] },
    ]);
  });

  it("refuses a work date that isn't a real date", async () => {
    const admin = await bakery();
    await expect(getProductionPlan(admin, "2026-02-30")).rejects.toThrow(
      new ValidationError("The work date must be a real date, yyyy-mm-dd."),
    );
  });
});
