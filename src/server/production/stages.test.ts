import { describe, expect, it } from "vitest";
import { createProduct, deactivateProduct } from "../catalog";
import { createOrganizationWithAdmin } from "../organizations";
import type { RequestContext } from "../request-context";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { createPrep, deactivatePrep } from "../recipes";
import { createShift, deactivateShift, getPrepStages, getProductStages, savePrepStages, saveProductStages } from ".";

async function bakery(slug = "bakery-a"): Promise<RequestContext> {
  const org = await createOrganizationWithAdmin({
    name: `Bakery ${slug}`,
    slug,
    timezone: "Australia/Sydney",
    admin: { name: "Admin", email: `admin@${slug}.test`, password: "password-123-abc" },
  });
  return { ...org, role: "org_admin" };
}

/** A bakery with a Day and a Night Shift and a Croissant. */
async function croissantBakery(slug = "bakery-a") {
  const admin = await bakery(slug);
  const day = await createShift(admin, { name: "Day", startTime: "06:00", endTime: "14:00" });
  const night = await createShift(admin, { name: "Night", startTime: "22:00", endTime: "06:00" });
  const croissant = await createProduct(admin, { name: "Croissant" });
  return { admin, day, night, croissant };
}

describe("production: a Product's stages", () => {
  it("the whole ordered stage list is saved in one write and read back in that order", async () => {
    const { admin, day, night, croissant } = await croissantBakery();
    expect(await getProductStages(admin, croissant.id)).toEqual([]);

    const saved = await saveProductStages(admin, croissant.id, {
      stages: [
        { type: "shape", daysBefore: 1, shiftId: night.id, note: "  retard overnight in the walk-in " },
        { type: "proof", daysBefore: 0, shiftId: night.id, note: "" },
        { type: "bake", daysBefore: 0, shiftId: night.id, note: "" },
      ],
    });

    const expected = [
      { type: "shape", daysBefore: 1, shiftId: night.id, shiftName: "Night", note: "retard overnight in the walk-in" },
      { type: "proof", daysBefore: 0, shiftId: night.id, shiftName: "Night", note: null },
      { type: "bake", daysBefore: 0, shiftId: night.id, shiftName: "Night", note: null },
    ];
    expect(saved).toEqual(expected);
    expect(await getProductStages(admin, croissant.id)).toEqual(expected);

    // Saving again replaces the whole list: reordered, edited, one removed.
    await saveProductStages(admin, croissant.id, {
      stages: [
        { type: "bake", daysBefore: 0, shiftId: day.id, note: "" },
        { type: "shape", daysBefore: 2, shiftId: night.id, note: "" },
      ],
    });
    expect(await getProductStages(admin, croissant.id)).toEqual([
      { type: "bake", daysBefore: 0, shiftId: day.id, shiftName: "Day", note: null },
      { type: "shape", daysBefore: 2, shiftId: night.id, shiftName: "Night", note: null },
    ]);

    await saveProductStages(admin, croissant.id, { stages: [] });
    expect(await getProductStages(admin, croissant.id)).toEqual([]);
  });
});

describe("production: a Prep's stages", () => {
  it("the whole ordered stage list is saved in one write and read back in that order", async () => {
    const { admin, day, night } = await croissantBakery();
    const dough = await createPrep(admin, { name: "Croissant dough", type: "dough", yieldQuantity: "2.4", yieldUnit: "kg" });
    expect(await getPrepStages(admin, dough.id)).toEqual([]);

    const saved = await savePrepStages(admin, dough.id, {
      stages: [
        { type: "mix", daysBefore: 2, shiftId: night.id, note: "" },
        { type: "laminate", daysBefore: 1, shiftId: day.id, note: " three single folds " },
      ],
    });
    const expected = [
      { type: "mix", daysBefore: 2, shiftId: night.id, shiftName: "Night", note: null },
      { type: "laminate", daysBefore: 1, shiftId: day.id, shiftName: "Day", note: "three single folds" },
    ];
    expect(saved).toEqual(expected);
    expect(await getPrepStages(admin, dough.id)).toEqual(expected);

    await savePrepStages(admin, dough.id, { stages: [] });
    expect(await getPrepStages(admin, dough.id)).toEqual([]);
  });
});

describe("production: stage refusals", () => {
  it("refuses a bad type, days before out of range, an inactive Shift or no Shift, listing each, and saves nothing", async () => {
    const { admin, day, night, croissant } = await croissantBakery();
    await saveProductStages(admin, croissant.id, { stages: [{ type: "bake", daysBefore: 0, shiftId: night.id, note: "" }] });
    await deactivateShift(admin, day.id);

    const attempt = saveProductStages(admin, croissant.id, {
      stages: [
        { type: "shape", daysBefore: 1, shiftId: night.id, note: "" },
        { type: "fry", daysBefore: 0, shiftId: night.id, note: "" },
        { type: "proof", daysBefore: 15, shiftId: night.id, note: "" },
        { type: "proof", daysBefore: -1, shiftId: night.id, note: "" },
        { type: "proof", daysBefore: 0.5, shiftId: night.id, note: "" },
        { type: "bake", daysBefore: 0, shiftId: day.id, note: "" },
        { type: "finish", daysBefore: 0, shiftId: "", note: "x".repeat(201) },
      ],
    });
    await expect(attempt).rejects.toThrow(ValidationError);
    await expect(attempt).rejects.toMatchObject({
      problems: [
        "Stage 2: choose a stage type.",
        "Stage 3: days before is a whole number from 0 to 14.",
        "Stage 4: days before is a whole number from 0 to 14.",
        "Stage 5: days before is a whole number from 0 to 14.",
        "Stage 6: Day is inactive; choose an active Shift.",
        "Stage 7: choose a Shift.",
        "Stage 7: the note is at most 200 characters.",
      ],
    });
    expect(await getProductStages(admin, croissant.id)).toEqual([
      { type: "bake", daysBefore: 0, shiftId: night.id, shiftName: "Night", note: null },
    ]);
  });

  it("with no active Shift, no stage can be saved", async () => {
    const admin = await bakery();
    const day = await createShift(admin, { name: "Day", startTime: "06:00", endTime: "14:00" });
    await deactivateShift(admin, day.id);
    const loaf = await createProduct(admin, { name: "Loaf" });

    await expect(
      saveProductStages(admin, loaf.id, { stages: [{ type: "bake", daysBefore: 0, shiftId: day.id, note: "" }] }),
    ).rejects.toThrow(new ValidationError("Stage 1: Day is inactive; choose an active Shift."));
    expect(await getProductStages(admin, loaf.id)).toEqual([]);
  });
});

describe("production: Prep stage refusals and access", () => {
  it("refuses a Prep's bad stages, listing each, and saves nothing", async () => {
    const { admin, day, night } = await croissantBakery();
    const dough = await createPrep(admin, { name: "Croissant dough", type: "dough", yieldQuantity: "2.4", yieldUnit: "kg" });
    await savePrepStages(admin, dough.id, { stages: [{ type: "laminate", daysBefore: 1, shiftId: day.id, note: "" }] });
    await deactivateShift(admin, night.id);

    const attempt = savePrepStages(admin, dough.id, {
      stages: [
        { type: "knead", daysBefore: 1, shiftId: day.id, note: "" },
        { type: "mix", daysBefore: 15, shiftId: night.id, note: "" },
      ],
    });
    await expect(attempt).rejects.toMatchObject({
      problems: [
        "Stage 1: choose a stage type.",
        "Stage 2: days before is a whole number from 0 to 14.",
        "Stage 2: Night is inactive; choose an active Shift.",
      ],
    });
    expect(await getPrepStages(admin, dough.id)).toEqual([
      { type: "laminate", daysBefore: 1, shiftId: day.id, shiftName: "Day", note: null },
    ]);
  });

  it("baker reads a Prep's stages but can't save them; another Organization's Preps and Shifts read as not found", async () => {
    const a = await croissantBakery("bakery-a");
    const b = await croissantBakery("bakery-b");
    const aDough = await createPrep(a.admin, { name: "Dough", type: "dough", yieldQuantity: "1", yieldUnit: "kg" });
    const bDough = await createPrep(b.admin, { name: "Dough", type: "dough", yieldQuantity: "1", yieldUnit: "kg" });
    await savePrepStages(a.admin, aDough.id, { stages: [{ type: "mix", daysBefore: 0, shiftId: a.day.id, note: "" }] });

    const baker: RequestContext = { ...a.admin, role: "baker" };
    expect(await getPrepStages(baker, aDough.id)).toHaveLength(1);
    await expect(savePrepStages(baker, aDough.id, { stages: [] })).rejects.toThrow(ForbiddenError);

    await expect(getPrepStages(b.admin, aDough.id)).rejects.toThrow(new NotFoundError("Prep"));
    await expect(savePrepStages(b.admin, aDough.id, { stages: [] })).rejects.toThrow(new NotFoundError("Prep"));
    await expect(
      savePrepStages(b.admin, bDough.id, { stages: [{ type: "mix", daysBefore: 0, shiftId: a.day.id, note: "" }] }),
    ).rejects.toThrow(new NotFoundError("Shift"));
    expect(await getPrepStages(a.admin, aDough.id)).toHaveLength(1);
    expect(await getPrepStages(b.admin, bDough.id)).toEqual([]);
  });
});

describe("production: stage access", () => {
  for (const role of ["baker", "production"] as const) {
    it(`${role} can read a Product's stages but not save them`, async () => {
      const { admin, night, croissant } = await croissantBakery();
      await saveProductStages(admin, croissant.id, { stages: [{ type: "bake", daysBefore: 0, shiftId: night.id, note: "" }] });
      const ctx: RequestContext = { ...admin, role };

      expect(await getProductStages(ctx, croissant.id)).toHaveLength(1);
      await expect(saveProductStages(ctx, croissant.id, { stages: [] })).rejects.toThrow(ForbiddenError);
      expect(await getProductStages(admin, croissant.id)).toHaveLength(1);
    });
  }

  it("another Organization's Products and Shifts read as not found", async () => {
    const a = await croissantBakery("bakery-a");
    const b = await croissantBakery("bakery-b");
    await saveProductStages(a.admin, a.croissant.id, { stages: [{ type: "bake", daysBefore: 0, shiftId: a.night.id, note: "" }] });

    await expect(getProductStages(b.admin, a.croissant.id)).rejects.toThrow(NotFoundError);
    await expect(saveProductStages(b.admin, a.croissant.id, { stages: [] })).rejects.toThrow(NotFoundError);
    await expect(
      saveProductStages(b.admin, b.croissant.id, { stages: [{ type: "bake", daysBefore: 0, shiftId: a.night.id, note: "" }] }),
    ).rejects.toThrow(new NotFoundError("Shift"));
    expect(await getProductStages(a.admin, a.croissant.id)).toHaveLength(1);
    expect(await getProductStages(b.admin, b.croissant.id)).toEqual([]);
  });
});

describe("production: the Shift guard", () => {
  it("refuses deactivating a Shift that active Products' stages use, naming them; inactive Products don't hold it", async () => {
    const { admin, day, night, croissant } = await croissantBakery();
    const pain = await createProduct(admin, { name: "Pain au Chocolat" });
    const old = await createProduct(admin, { name: "Old Danish" });
    for (const p of [pain, croissant, old]) {
      await saveProductStages(admin, p.id, { stages: [{ type: "bake", daysBefore: 0, shiftId: night.id, note: "" }] });
    }
    await deactivateProduct(admin, old.id);

    await expect(deactivateShift(admin, night.id)).rejects.toThrow(
      new ValidationError("Night is used by the stages of Croissant and Pain au Chocolat. Move those stages to another Shift first."),
    );
    expect(await getProductStages(admin, croissant.id)).toMatchObject([{ shiftName: "Night" }]);

    await saveProductStages(admin, croissant.id, { stages: [{ type: "bake", daysBefore: 0, shiftId: day.id, note: "" }] });
    await saveProductStages(admin, pain.id, { stages: [] });
    expect(await deactivateShift(admin, night.id)).toMatchObject({ name: "Night", active: false });
  });

  it("names the active Preps whose stages use the Shift too, with the Products, by name; inactive Preps don't hold it", async () => {
    const { admin, day, night, croissant } = await croissantBakery();
    await saveProductStages(admin, croissant.id, { stages: [{ type: "bake", daysBefore: 0, shiftId: night.id, note: "" }] });
    const levain = await createPrep(admin, { name: "Levain", type: "dough", yieldQuantity: "1", yieldUnit: "kg" });
    const brioche = await createPrep(admin, { name: "Brioche dough", type: "dough", yieldQuantity: "1", yieldUnit: "kg" });
    const old = await createPrep(admin, { name: "Old dough", type: "dough", yieldQuantity: "1", yieldUnit: "kg" });
    for (const p of [levain, brioche, old]) {
      await savePrepStages(admin, p.id, { stages: [{ type: "mix", daysBefore: 0, shiftId: night.id, note: "" }] });
    }
    await deactivatePrep(admin, old.id);

    await expect(deactivateShift(admin, night.id)).rejects.toThrow(
      new ValidationError(
        "Night is used by the stages of Brioche dough, Croissant and Levain. Move those stages to another Shift first.",
      ),
    );

    await saveProductStages(admin, croissant.id, { stages: [] });
    await savePrepStages(admin, brioche.id, { stages: [{ type: "mix", daysBefore: 0, shiftId: day.id, note: "" }] });
    await expect(deactivateShift(admin, night.id)).rejects.toThrow(
      new ValidationError("Night is used by the stages of Levain. Move those stages to another Shift first."),
    );
    await savePrepStages(admin, levain.id, { stages: [] });
    expect(await deactivateShift(admin, night.id)).toMatchObject({ name: "Night", active: false });
  });
});
