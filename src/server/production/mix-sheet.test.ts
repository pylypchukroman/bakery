import { describe, expect, it } from "vitest";
import { createCustomer, createProduct, deactivateProduct, reactivateProduct } from "../catalog";
import { createOrganizationWithAdmin } from "../organizations";
import { saveOrder } from "../orders";
import { createPrepWithRecipe, deactivatePrep, reactivatePrep, saveProductRecipe } from "../recipes";
import type { RequestContext } from "../request-context";
import { createStockItem } from "../stock";
import { createShift, deactivateShift, getProductionPlan, savePrepStages, saveProductStages, setProductionSettings } from ".";

// Every date here is in 2026 in Australia/Sydney, on daylight time (UTC+11) until 5 April:
// Sun 1 Mar, Mon 2, Tue 3, Wed 4, Thu 5, Fri 6. The Order Cutoff is the default: 1 day before
// the Delivery Date, at 14:00. With no Order history the Forecast is 0, so Demand is the Orders.

/** An instant on the bakery's wall clock in Sydney: at("2026-03-02", "09:00"). */
function at(date: string, time: string): Date {
  return new Date(`${date}T${time}:00+11:00`);
}

const MONDAY_9AM = at("2026-03-02", "09:00");

async function bakery(slug = "bakery-a"): Promise<RequestContext> {
  const org = await createOrganizationWithAdmin({
    name: `Bakery ${slug}`,
    slug,
    timezone: "Australia/Sydney",
    admin: { name: "Admin", email: `admin@${slug}.test`, password: "password-123-abc" },
  });
  return { ...org, role: "org_admin" };
}

const stock = (id: string, grams: string) => ({ componentKind: "stock_item", componentId: id, quantity: grams });
const prepLine = (id: string, grams: string) => ({ componentKind: "prep", componentId: id, quantity: grams });

/**
 * Day (06–14) and Night (22–06) Shifts.
 * Levain: a 0.5 kg batch of flour 250 g and water 250 g; Mix 1 day before what uses it, on Night.
 * Croissant dough: a 2.4 kg batch of flour 1200 g, butter 600 g, levain 300 g and water 300 g;
 * Laminate 1 day before what uses it, on Day.
 * Croissant (80 g of dough) and Pain au Chocolat (60 g of dough): Shape 1 day before on Night, Bake 0 days on Night.
 */
async function laminationBakery(slug = "bakery-a") {
  const admin = await bakery(slug);
  const day = await createShift(admin, { name: "Day", startTime: "06:00", endTime: "14:00" });
  const night = await createShift(admin, { name: "Night", startTime: "22:00", endTime: "06:00" });
  const flour = await createStockItem(admin, { name: "Flour", kind: "ingredient", unit: "kg" });
  const butter = await createStockItem(admin, { name: "Butter", kind: "ingredient", unit: "kg" });
  const water = await createStockItem(admin, { name: "Water", kind: "ingredient", unit: "l" });
  const levain = await createPrepWithRecipe(admin, {
    name: "Levain",
    type: "dough",
    yieldQuantity: "0.5",
    yieldUnit: "kg",
    lines: [stock(flour.id, "250"), stock(water.id, "250")],
  });
  await savePrepStages(admin, levain.id, { stages: [{ type: "mix", daysBefore: 1, shiftId: night.id, note: "" }] });
  const dough = await createPrepWithRecipe(admin, {
    name: "Croissant dough",
    type: "dough",
    yieldQuantity: "2.4",
    yieldUnit: "kg",
    lines: [stock(flour.id, "1200"), stock(butter.id, "600"), prepLine(levain.id, "300"), stock(water.id, "300")],
  });
  await savePrepStages(admin, dough.id, {
    stages: [{ type: "laminate", daysBefore: 1, shiftId: day.id, note: "three single folds" }],
  });
  const viennoiserie = [
    { type: "shape", daysBefore: 1, shiftId: night.id, note: "" },
    { type: "bake", daysBefore: 0, shiftId: night.id, note: "" },
  ];
  const croissant = await createProduct(admin, { name: "Croissant" });
  await saveProductRecipe(admin, croissant.id, { lines: [prepLine(dough.id, "80")] });
  await saveProductStages(admin, croissant.id, { stages: viennoiserie });
  const pain = await createProduct(admin, { name: "Pain au Chocolat" });
  await saveProductRecipe(admin, pain.id, { lines: [prepLine(dough.id, "60")] });
  await saveProductStages(admin, pain.id, { stages: viennoiserie });
  const cafe = await createCustomer(admin, { name: "Cafe" });
  const order = (deliveryDate: string, lines: { productId: string; quantity: number }[]) =>
    saveOrder(admin, { customerId: cafe.id, deliveryDate, source: "phone", lines });
  return { admin, day, night, flour, butter, water, levain, dough, croissant, pain, cafe, order };
}

/** Each Shift's mix sheet as [Shift name, its lines]. */
async function mixSheets(ctx: RequestContext, workDate: string, now = MONDAY_9AM) {
  return (await getProductionPlan(ctx, workDate, now)).shifts.map((s) => [s.name, s.mix]);
}

describe("production: the mix sheet's Prep lines", () => {
  it("croissant and pain au chocolat sharing croissant dough give one added-up line, 1 day before shaping, on Day", async () => {
    const { admin, flour, butter, water, levain, dough, croissant, pain, order } = await laminationBakery();
    await order("2026-03-05", [
      { productId: croissant.id, quantity: 30 },
      { productId: pain.id, quantity: 20 },
    ]);

    // Thursday's pastries are shaped Wednesday Night, so the dough is laminated Tuesday on Day:
    // 30 × 80 g + 20 × 60 g = 3.6 kg, 3.6 ÷ 2.4 = 1.5 batches, each Recipe line × 1.5.
    expect(await mixSheets(admin, "2026-03-03")).toEqual([
      [
        "Day",
        [
          {
            kind: "prep",
            prepId: dough.id,
            name: "Croissant dough",
            stageType: "laminate",
            note: "three single folds",
            quantity: "3.6",
            unit: "kg",
            batches: "1.5",
            recipe: [
              { componentKind: "stock_item", componentId: flour.id, name: "Flour", quantity: "1.8", unit: "kg" },
              { componentKind: "stock_item", componentId: butter.id, name: "Butter", quantity: "0.9", unit: "kg" },
              { componentKind: "prep", componentId: levain.id, name: "Levain", quantity: "0.45", unit: "kg" },
              { componentKind: "stock_item", componentId: water.id, name: "Water", quantity: "0.45", unit: "l" },
            ],
            deliveryDates: ["2026-03-05"],
            final: false,
          },
        ],
      ],
      ["Night", []],
    ]);
    // Nothing is laminated on Wednesday.
    expect(await mixSheets(admin, "2026-03-04")).toEqual([
      ["Day", []],
      ["Night", []],
    ]);
  });

  it("a levain inside the dough lands one step further back: 1 day before the dough's lamination, on Night", async () => {
    const { admin, flour, water, levain, croissant, pain, order } = await laminationBakery();
    await order("2026-03-05", [
      { productId: croissant.id, quantity: 30 },
      { productId: pain.id, quantity: 20 },
    ]);

    // The dough is laminated Tuesday, so its levain is mixed Monday Night: 3.6 kg of dough holds
    // 3.6 × 300 g ÷ 2.4 kg = 0.45 kg of levain, 0.45 ÷ 0.5 = 0.9 batches of flour 250 g and water 250 g.
    expect(await mixSheets(admin, "2026-03-02")).toEqual([
      ["Day", []],
      [
        "Night",
        [
          {
            kind: "prep",
            prepId: levain.id,
            name: "Levain",
            stageType: "mix",
            note: null,
            quantity: "0.45",
            unit: "kg",
            batches: "0.9",
            recipe: [
              { componentKind: "stock_item", componentId: flour.id, name: "Flour", quantity: "0.225", unit: "kg" },
              { componentKind: "stock_item", componentId: water.id, name: "Water", quantity: "0.225", unit: "l" },
            ],
            deliveryDates: ["2026-03-05"],
            final: false,
          },
        ],
      ],
    ]);
    // On Tuesday only the dough is on the mix sheet.
    expect((await mixSheets(admin, "2026-03-03")).map(([shift, lines]) => [shift, (lines as { name: string }[]).map((l) => l.name)])).toEqual([
      ["Day", ["Croissant dough"]],
      ["Night", []],
    ]);
  });

  it("a Prep whose users' first stages fall on different dates gives a separate line on each date", async () => {
    const { admin, night, croissant, pain, order } = await laminationBakery();
    await saveProductStages(admin, pain.id, {
      stages: [
        { type: "shape", daysBefore: 2, shiftId: night.id, note: "" },
        { type: "bake", daysBefore: 0, shiftId: night.id, note: "" },
      ],
    });
    await order("2026-03-05", [
      { productId: croissant.id, quantity: 30 },
      { productId: pain.id, quantity: 20 },
    ]);

    // Thursday's croissants are shaped Wednesday, so their dough is laminated Tuesday: 30 × 80 g = 2.4 kg, 1 batch.
    // Thursday's pain au chocolat is shaped Tuesday, so its dough is laminated Monday: 20 × 60 g = 1.2 kg, half a batch.
    const dough = async (workDate: string) =>
      (await getProductionPlan(admin, workDate, MONDAY_9AM)).shifts[0].mix.map((l) =>
        l.kind === "prep" ? [l.name, l.quantity, l.batches, l.deliveryDates] : [],
      );
    expect(await dough("2026-03-03")).toEqual([["Croissant dough", "2.4", "1.0", ["2026-03-05"]]]);
    expect(await dough("2026-03-02")).toEqual([["Croissant dough", "1.2", "0.5", ["2026-03-05"]]]);
  });

  it("adds up Delivery Dates landing on the same work date and Shift, Production Buffer included, final only once every cutoff has passed", async () => {
    const { admin, night, croissant, pain, order } = await laminationBakery();
    await saveProductStages(admin, pain.id, {
      stages: [
        { type: "shape", daysBefore: 2, shiftId: night.id, note: "" },
        { type: "bake", daysBefore: 0, shiftId: night.id, note: "" },
      ],
    });
    await setProductionSettings(admin, croissant.id, { productionBufferPercent: "10", piecesPerTray: null });
    await order("2026-03-05", [{ productId: croissant.id, quantity: 30 }]);
    await order("2026-03-06", [{ productId: pain.id, quantity: 20 }]);

    // Thursday's croissants (shaped Wednesday) and Friday's pain au chocolat (shaped Wednesday) both
    // need dough laminated Tuesday: 30 × 1.1 = 33 croissants × 80 g = 2.64 kg, plus 20 × 60 g = 1.2 kg,
    // is 3.84 kg, 3.84 ÷ 2.4 = 1.6 batches: flour 1.2 × 1.6 = 1.92 kg, butter 0.96, levain 0.48, water 0.48.
    const tuesday = async (now: Date) => (await getProductionPlan(admin, "2026-03-03", now)).shifts[0].mix;
    expect(await tuesday(MONDAY_9AM)).toMatchObject([
      {
        name: "Croissant dough",
        quantity: "3.84",
        batches: "1.6",
        recipe: [{ quantity: "1.92" }, { quantity: "0.96" }, { quantity: "0.48" }, { quantity: "0.48" }],
        deliveryDates: ["2026-03-05", "2026-03-06"],
        final: false,
      },
    ]);
    // Thursday's cutoff (Wednesday 14:00) has passed but not Friday's (Thursday 14:00): it still includes Forecast.
    expect(await tuesday(at("2026-03-04", "14:00"))).toMatchObject([{ quantity: "3.84", final: false }]);
    expect(await tuesday(at("2026-03-05", "14:00"))).toMatchObject([{ quantity: "3.84", final: true }]);
  });
});

describe("production: Prep timing at the edges", () => {
  it("looks far enough ahead for the longest chain: a Prep 14 days before a dough 1 day before shaping", async () => {
    const { admin, day, flour, dough, croissant, order } = await laminationBakery();
    const starter = await createPrepWithRecipe(admin, {
      name: "Old starter",
      type: "dough",
      yieldQuantity: "1",
      yieldUnit: "kg",
      lines: [stock(flour.id, "1000")],
    });
    await savePrepStages(admin, starter.id, { stages: [{ type: "mix", daysBefore: 14, shiftId: day.id, note: "" }] });
    const starterDough = await createPrepWithRecipe(admin, {
      name: "Starter dough",
      type: "dough",
      yieldQuantity: "1",
      yieldUnit: "kg",
      lines: [prepLine(starter.id, "500"), stock(flour.id, "500")],
    });
    await savePrepStages(admin, starterDough.id, { stages: [{ type: "mix", daysBefore: 1, shiftId: day.id, note: "" }] });
    await saveProductRecipe(admin, croissant.id, { lines: [prepLine(dough.id, "80"), prepLine(starterDough.id, "100")] });
    await order("2026-03-19", [{ productId: croissant.id, quantity: 10 }]);

    // Thursday 19 March: shaped Wednesday 18th, the starter dough mixed Tuesday 17th, its starter 14
    // days earlier, Tuesday 3 March: 10 × 100 g × 500 g ÷ 1 kg = 0.5 kg. That's 16 days ahead of the work date.
    const tuesday = await getProductionPlan(admin, "2026-03-03", MONDAY_9AM);
    expect(tuesday.shifts[0].mix).toMatchObject([
      { name: "Old starter", quantity: "0.5", batches: "0.5", deliveryDates: ["2026-03-19"] },
    ]);
  });

  it("stages on an inactive Shift don't count when timing Preps: the dough counts back from the earliest stage on the plan", async () => {
    const { admin, night, dough, croissant, order } = await laminationBakery();
    const early = await createShift(admin, { name: "Early", startTime: "03:00", endTime: "09:00" });
    await saveProductStages(admin, croissant.id, {
      stages: [
        { type: "proof", daysBefore: 3, shiftId: early.id, note: "" },
        { type: "shape", daysBefore: 1, shiftId: night.id, note: "" },
        { type: "bake", daysBefore: 0, shiftId: night.id, note: "" },
      ],
    });
    // Early is deactivated while Croissant is inactive; Croissant comes back, Early doesn't.
    await deactivateProduct(admin, croissant.id);
    await deactivateShift(admin, early.id);
    await reactivateProduct(admin, croissant.id);
    await order("2026-03-05", [{ productId: croissant.id, quantity: 30 }]);

    // The proof on Early is off the plan, so Thursday's croissants start with shaping Wednesday
    // Night, and their dough is laminated Tuesday on Day, not counted back from Monday's proof.
    const doughDates = [];
    for (const workDate of ["2026-03-01", "2026-03-02", "2026-03-03"]) {
      const plan = await getProductionPlan(admin, workDate, MONDAY_9AM);
      if (plan.shifts.some((s) => s.mix.some((l) => l.kind === "prep" && l.prepId === dough.id))) doughDates.push(workDate);
    }
    expect(doughDates).toEqual(["2026-03-03"]);
  });

  it("a Prep stage on an inactive Shift doesn't count when timing the Preps inside it", async () => {
    const { admin, day, levain, dough, croissant, pain, order } = await laminationBakery();
    const early = await createShift(admin, { name: "Early", startTime: "03:00", endTime: "09:00" });
    await savePrepStages(admin, dough.id, {
      stages: [
        { type: "mix", daysBefore: 3, shiftId: early.id, note: "" },
        { type: "laminate", daysBefore: 1, shiftId: day.id, note: "" },
      ],
    });
    // Early is deactivated while the dough is out of every Recipe and inactive; the dough comes back, Early doesn't.
    await saveProductRecipe(admin, croissant.id, { lines: [] });
    await saveProductRecipe(admin, pain.id, { lines: [] });
    await deactivatePrep(admin, dough.id);
    await deactivateShift(admin, early.id);
    await reactivatePrep(admin, dough.id);
    await saveProductRecipe(admin, croissant.id, { lines: [prepLine(dough.id, "80")] });
    await order("2026-03-05", [{ productId: croissant.id, quantity: 30 }]);

    // Shaped Wednesday, laminated Tuesday on Day; the mix on Early is off the plan, so the levain
    // is mixed 1 day before the lamination, Monday Night, not counted back from the Early mix.
    const levainDates = [];
    for (const workDate of ["2026-02-27", "2026-02-28", "2026-03-01", "2026-03-02"]) {
      const plan = await getProductionPlan(admin, workDate, MONDAY_9AM);
      if (plan.shifts.some((s) => s.mix.some((l) => l.kind === "prep" && l.prepId === levain.id))) levainDates.push(workDate);
    }
    expect(levainDates).toEqual(["2026-03-02"]);
  });

  it("a Prep's Mix, Laminate and Other stages go on the mix sheet, Shape and Proof on the shape sheet, Bake and Finish on the bake sheet", async () => {
    const { admin, day, dough, croissant, order } = await laminationBakery();
    const types = ["mix", "laminate", "shape", "proof", "bake", "finish", "other"] as const;
    await savePrepStages(admin, dough.id, { stages: types.map((type) => ({ type, daysBefore: 0, shiftId: day.id, note: "" })) });
    await order("2026-03-05", [{ productId: croissant.id, quantity: 30 }]);

    // Shaped Wednesday, so every dough stage (0 days before) lands Wednesday on Day.
    const [daySheets] = (await getProductionPlan(admin, "2026-03-04", MONDAY_9AM)).shifts;
    expect({
      mix: daySheets.mix.map((l) => l.stageType),
      shape: daySheets.shape.map((l) => l.stageType),
      bake: daySheets.bake.map((l) => l.stageType),
    }).toEqual({ mix: ["mix", "laminate", "other"], shape: ["shape", "proof"], bake: ["bake", "finish"] });
  });
});

describe("production: Prep warnings", () => {
  it("lists active Preps a demanded Product needs that have no stages; they're planned nowhere, the rest still is", async () => {
    const { admin, night, butter, dough, croissant, order } = await laminationBakery();
    const cream = await createPrepWithRecipe(admin, {
      name: "Almond cream",
      type: "cream",
      yieldQuantity: "1",
      yieldUnit: "kg",
      lines: [stock(butter.id, "1000")],
    });
    const custard = await createPrepWithRecipe(admin, {
      name: "Custard",
      type: "cream",
      yieldQuantity: "1",
      yieldUnit: "kg",
      lines: [stock(butter.id, "1000")],
    });
    const almond = await createProduct(admin, { name: "Almond Croissant" });
    await saveProductRecipe(admin, almond.id, { lines: [prepLine(dough.id, "80"), prepLine(cream.id, "30")] });
    await saveProductStages(admin, almond.id, { stages: [{ type: "bake", daysBefore: 0, shiftId: night.id, note: "" }] });
    const tart = await createProduct(admin, { name: "Custard Tart" }); // no Demand, so Custard isn't needed
    await saveProductRecipe(admin, tart.id, { lines: [prepLine(custard.id, "50")] });
    await order("2026-03-05", [
      { productId: croissant.id, quantity: 30 },
      { productId: almond.id, quantity: 10 },
    ]);

    // Almond croissants are baked Thursday, so their dough is laminated Wednesday: 10 × 80 g = 0.8 kg.
    const wednesday = await getProductionPlan(admin, "2026-03-04", MONDAY_9AM);
    expect(wednesday.warnings).toEqual([{ kind: "prep_without_stages", prepId: cream.id, name: "Almond cream" }]);
    expect(wednesday.shifts[0].mix).toMatchObject([{ name: "Croissant dough", quantity: "0.8", deliveryDates: ["2026-03-05"] }]);
    expect(wednesday.shifts.flatMap((s) => s.mix.map((l) => l.name))).toEqual(["Croissant dough"]);
  });

  it("a Prep with stages inside a Prep without stages isn't planned, and the warning names the Prep in the way", async () => {
    const { admin, levain, dough, croissant, order } = await laminationBakery();
    await savePrepStages(admin, dough.id, { stages: [] });
    await order("2026-03-05", [{ productId: croissant.id, quantity: 30 }]);

    // The dough can't be timed, so neither can the levain inside it, though the levain has stages.
    const monday = await getProductionPlan(admin, "2026-03-02", MONDAY_9AM);
    expect(monday.warnings).toEqual([
      { kind: "prep_without_stages", prepId: dough.id, name: "Croissant dough" },
      {
        kind: "prep_inside_prep_without_stages",
        prepId: levain.id,
        name: "Levain",
        withoutStages: { prepId: dough.id, name: "Croissant dough" },
      },
    ]);
    expect(monday.shifts.flatMap((s) => s.mix)).toEqual([]);
  });
});

/**
 * Day (06–14) and Night (22–06) Shifts. Brioche dough: a 2.4 kg batch of flour 1200 g and 12 eggs;
 * Mix 1 day before what uses it, on Day. Brioche (80 g of dough): Shape 1 day before on Night, Bake 0 days on Night.
 */
async function briocheBakery() {
  const admin = await bakery();
  const day = await createShift(admin, { name: "Day", startTime: "06:00", endTime: "14:00" });
  const night = await createShift(admin, { name: "Night", startTime: "22:00", endTime: "06:00" });
  const flour = await createStockItem(admin, { name: "Flour", kind: "ingredient", unit: "kg" });
  const eggs = await createStockItem(admin, { name: "Eggs", kind: "ingredient", unit: "each" });
  const dough = await createPrepWithRecipe(admin, {
    name: "Brioche dough",
    type: "dough",
    yieldQuantity: "2.4",
    yieldUnit: "kg",
    lines: [stock(flour.id, "1200"), stock(eggs.id, "12")],
  });
  await savePrepStages(admin, dough.id, { stages: [{ type: "mix", daysBefore: 1, shiftId: day.id, note: "" }] });
  const brioche = await createProduct(admin, { name: "Brioche" });
  await saveProductRecipe(admin, brioche.id, { lines: [prepLine(dough.id, "80")] });
  await saveProductStages(admin, brioche.id, {
    stages: [
      { type: "shape", daysBefore: 1, shiftId: night.id, note: "" },
      { type: "bake", daysBefore: 0, shiftId: night.id, note: "" },
    ],
  });
  const cafe = await createCustomer(admin, { name: "Cafe" });
  const order = (quantity: number) =>
    saveOrder(admin, { customerId: cafe.id, deliveryDate: "2026-03-05", source: "phone", lines: [{ productId: brioche.id, quantity }] });
  return { admin, flour, eggs, order };
}

/** Tuesday's Day mix sheet line for the brioche dough: its quantity, batches and scaled Recipe. */
async function tuesdayDough(ctx: RequestContext) {
  const [line] = (await getProductionPlan(ctx, "2026-03-03", MONDAY_9AM)).shifts.flatMap((s) => s.mix);
  return line.kind === "prep" ? { quantity: line.quantity, batches: line.batches, recipe: line.recipe.map((r) => [r.name, r.quantity, r.unit]) } : null;
}

describe("production: the mix sheet's rounding", () => {
  it("a scaled Recipe's each lines are rounded up to whole pieces; kg lines keep 3 decimals", async () => {
    const { admin, order } = await briocheBakery();
    await order(26);

    // 26 × 80 g = 2.08 kg of dough, 2.08 ÷ 2.4 = 0.8666… batches ≈ 0.9: flour 1.2 kg × 0.8666… = 1.04 kg,
    // eggs 12 × 0.8666… = 10.4, rounded up to 11.
    expect(await tuesdayDough(admin)).toEqual({
      quantity: "2.08",
      batches: "0.9",
      recipe: [
        ["Flour", "1.04", "kg"],
        ["Eggs", "11", "each"],
      ],
    });
  });

  it("below a tenth of a batch shows < 0.1 batches, and still at least one whole egg", async () => {
    const { admin, order } = await briocheBakery();
    await order(2);

    // 2 × 80 g = 0.16 kg, 0.16 ÷ 2.4 = 0.0666… batches, which would show as 0.1 (or 0.0 below 0.05):
    // flour 1.2 kg × 0.0666… = 0.08 kg, eggs 12 × 0.0666… = 0.8, rounded up to 1.
    expect(await tuesdayDough(admin)).toEqual({
      quantity: "0.16",
      batches: "< 0.1",
      recipe: [
        ["Flour", "0.08", "kg"],
        ["Eggs", "1", "each"],
      ],
    });
  });
});

describe("production: the mix sheet's access and tenancy", () => {
  it("another Organization's Preps, stages, Recipes and Demand never appear; baker reads the same mix sheet", async () => {
    const a = await laminationBakery("bakery-a");
    const b = await laminationBakery("bakery-b");
    await a.order("2026-03-05", [
      { productId: a.croissant.id, quantity: 30 },
      { productId: a.pain.id, quantity: 20 },
    ]);
    await b.order("2026-03-05", [{ productId: b.croissant.id, quantity: 10 }]);
    const c = await bakery("bakery-c");
    await createShift(c, { name: "Day", startTime: "06:00", endTime: "14:00" });

    const quantities = async (ctx: RequestContext) =>
      (await getProductionPlan(ctx, "2026-03-03", MONDAY_9AM)).shifts.flatMap((s) =>
        s.mix.map((l) => (l.kind === "prep" ? [s.name, l.prepId, l.quantity] : [])),
      );
    expect(await quantities(a.admin)).toEqual([["Day", a.dough.id, "3.6"]]);
    expect(await quantities(b.admin)).toEqual([["Day", b.dough.id, "0.8"]]);
    expect(await getProductionPlan(c, "2026-03-03", MONDAY_9AM)).toMatchObject({ shifts: [{ name: "Day", mix: [] }], warnings: [] });

    const baker: RequestContext = { ...a.admin, role: "baker" };
    expect(await getProductionPlan(baker, "2026-03-03", MONDAY_9AM)).toEqual(await getProductionPlan(a.admin, "2026-03-03", MONDAY_9AM));
  });
});

