import { describe, expect, it } from "vitest";
import { createProduct } from "../catalog";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { createOrganizationWithAdmin } from "../organizations";
import type { RequestContext } from "../request-context";
import { getProductionSettings, setProductionSettings } from ".";

async function bakery(slug = "bakery-a"): Promise<RequestContext> {
  const org = await createOrganizationWithAdmin({
    name: `Bakery ${slug}`,
    slug,
    timezone: "Australia/Sydney",
    admin: { name: "Admin", email: `admin@${slug}.test`, password: "password-123-abc" },
  });
  return { ...org, role: "org_admin" };
}

describe("production: a Product's production settings", () => {
  it("a new Product has no Production Buffer and no pieces per tray; both can be set and cleared", async () => {
    const admin = await bakery();
    const croissant = await createProduct(admin, { name: "Croissant" });
    expect(await getProductionSettings(admin, croissant.id)).toEqual({ productionBufferPercent: "0", piecesPerTray: null });

    expect(await setProductionSettings(admin, croissant.id, { productionBufferPercent: " 7.50 ", piecesPerTray: 12 })).toEqual({
      productionBufferPercent: "7.5",
      piecesPerTray: 12,
    });
    expect(await getProductionSettings(admin, croissant.id)).toEqual({ productionBufferPercent: "7.5", piecesPerTray: 12 });

    await setProductionSettings(admin, croissant.id, { productionBufferPercent: "100", piecesPerTray: null });
    expect(await getProductionSettings(admin, croissant.id)).toEqual({ productionBufferPercent: "100", piecesPerTray: null });
    await setProductionSettings(admin, croissant.id, { productionBufferPercent: "0", piecesPerTray: 1 });
    expect(await getProductionSettings(admin, croissant.id)).toEqual({ productionBufferPercent: "0", piecesPerTray: 1 });
  });

  it("refuses a buffer outside 0–100 or with more than one decimal, and pieces per tray that isn't a whole number from 1 to 999", async () => {
    const admin = await bakery();
    const croissant = await createProduct(admin, { name: "Croissant" });
    await setProductionSettings(admin, croissant.id, { productionBufferPercent: "5", piecesPerTray: 12 });

    for (const bad of ["100.1", "-1", "2.55", "", "five", "1e2"]) {
      await expect(setProductionSettings(admin, croissant.id, { productionBufferPercent: bad, piecesPerTray: 12 })).rejects.toThrow(
        new ValidationError("Production Buffer is a percentage from 0 to 100, with at most 1 decimal."),
      );
    }
    for (const bad of [0, -3, 1000, 2.5, Number.NaN]) {
      await expect(setProductionSettings(admin, croissant.id, { productionBufferPercent: "5", piecesPerTray: bad })).rejects.toThrow(
        new ValidationError("Pieces per tray is a whole number from 1 to 999, or blank."),
      );
    }
    await expect(setProductionSettings(admin, croissant.id, { productionBufferPercent: "x", piecesPerTray: 0 })).rejects.toMatchObject({
      problems: [
        "Production Buffer is a percentage from 0 to 100, with at most 1 decimal.",
        "Pieces per tray is a whole number from 1 to 999, or blank.",
      ],
    });
    expect(await getProductionSettings(admin, croissant.id)).toEqual({ productionBufferPercent: "5", piecesPerTray: 12 });
  });

  for (const role of ["baker", "production"] as const) {
    it(`${role} can read them but not change them`, async () => {
      const admin = await bakery();
      const croissant = await createProduct(admin, { name: "Croissant" });
      const ctx: RequestContext = { ...admin, role };
      expect(await getProductionSettings(ctx, croissant.id)).toEqual({ productionBufferPercent: "0", piecesPerTray: null });
      await expect(setProductionSettings(ctx, croissant.id, { productionBufferPercent: "5", piecesPerTray: 12 })).rejects.toThrow(
        ForbiddenError,
      );
    });
  }

  it("another Organization's Product reads as not found", async () => {
    const a = await bakery("bakery-a");
    const b = await bakery("bakery-b");
    const croissant = await createProduct(a, { name: "Croissant" });
    await expect(getProductionSettings(b, croissant.id)).rejects.toThrow(NotFoundError);
    await expect(setProductionSettings(b, croissant.id, { productionBufferPercent: "5", piecesPerTray: 12 })).rejects.toThrow(NotFoundError);
    expect(await getProductionSettings(a, croissant.id)).toEqual({ productionBufferPercent: "0", piecesPerTray: null });
  });
});
