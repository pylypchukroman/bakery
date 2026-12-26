import { describe, expect, it } from "vitest";
import { createProduct } from "../catalog";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { createOrganizationWithAdmin } from "../organizations";
import type { RequestContext } from "../request-context";
import {
  createPrep,
  deactivatePrep,
  editPrep,
  getPrep,
  listPreps,
  reactivatePrep,
  setPrepYield,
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

describe("recipes: Preps", () => {
  it("an org_admin can create a Prep with its batch yield and read it back", async () => {
    const admin = await bakery();
    const prep = await createPrep(admin, { name: " Croissant dough ", type: "dough", yieldQuantity: "2.4", yieldUnit: "kg" });

    expect(prep).toMatchObject({ name: "Croissant dough", yieldQuantity: "2.4", active: true });
    expect(await getPrep(admin, prep.id)).toEqual(prep);
  });

  it("an org_admin can rename a Prep, change its yield, deactivate and reactivate it", async () => {
    const admin = await bakery();
    const prep = await createPrep(admin, { name: "Levain", type: "dough", yieldQuantity: "1", yieldUnit: "kg" });

    await editPrep(admin, prep.id, { name: "Rye levain", type: "dough" });
    expect(await setPrepYield(admin, prep.id, "1.25")).toMatchObject({ yieldQuantity: "1.25" });
    expect(await deactivatePrep(admin, prep.id)).toMatchObject({ active: false });
    expect(await reactivatePrep(admin, prep.id)).toEqual({
      id: prep.id,
      name: "Rye levain",
      type: "dough",
      yieldQuantity: "1.25",
      yieldUnit: "kg",
      active: true,
    });
  });

  it("lists active and inactive Preps by name", async () => {
    const admin = await bakery();
    await createPrep(admin, { name: "levain", type: "dough", yieldQuantity: "1", yieldUnit: "kg" });
    const cream = await createPrep(admin, { name: "Almond cream", type: "dough", yieldQuantity: "0.85", yieldUnit: "kg" });
    await createPrep(admin, { name: "Croissant dough", type: "dough", yieldQuantity: "2.4", yieldUnit: "kg" });
    await deactivatePrep(admin, cream.id);

    expect((await listPreps(admin)).map((d) => [d.name, d.active])).toEqual([
      ["Almond cream", false],
      ["Croissant dough", true],
      ["levain", true],
    ]);
  });
});

describe("recipes: Prep types", () => {
  it("an org_admin can create a Prep of each type", async () => {
    const admin = await bakery();
    const types = ["dough", "pastry", "cream", "sauce", "filling", "glaze", "other"];
    for (const type of types) {
      const prep = await createPrep(admin, { name: `A ${type}`, type, yieldQuantity: "1", yieldUnit: "kg" });
      expect(await getPrep(admin, prep.id)).toMatchObject({ name: `A ${type}`, type });
    }
  });

  it("an org_admin can change a Prep's type, keeping everything else", async () => {
    const admin = await bakery();
    const caramel = await createPrep(admin, { name: "Caramel", type: "filling", yieldQuantity: "3", yieldUnit: "kg" });

    expect(await editPrep(admin, caramel.id, { name: "Caramel", type: "sauce" })).toEqual({ ...caramel, type: "sauce" });
    expect(await getPrep(admin, caramel.id)).toEqual({ ...caramel, type: "sauce" });
  });

  it("refuses an unknown type on create and on change, naming the types to choose from", async () => {
    const admin = await bakery();
    const caramel = await createPrep(admin, { name: "Caramel", type: "sauce", yieldQuantity: "3", yieldUnit: "kg" });
    const message = '"Bread" isn\'t a Prep type. Choose Dough, Pastry, Cream, Sauce, Filling, Glaze or Other.';

    await expect(createPrep(admin, { name: "Baguette", type: "Bread", yieldQuantity: "1", yieldUnit: "kg" })).rejects.toThrow(
      new ValidationError(message),
    );
    await expect(editPrep(admin, caramel.id, { name: "Caramel", type: "Bread" })).rejects.toThrow(new ValidationError(message));
    expect((await listPreps(admin)).map((p) => [p.name, p.type])).toEqual([["Caramel", "sauce"]]);
  });

  it("a Prep edit refused for its name leaves the type unchanged, and refused for its type leaves the name", async () => {
    const admin = await bakery();
    await createPrep(admin, { name: "Levain", type: "dough", yieldQuantity: "1", yieldUnit: "kg" });
    const caramel = await createPrep(admin, { name: "Caramel", type: "filling", yieldQuantity: "3", yieldUnit: "l" });

    await expect(editPrep(admin, caramel.id, { name: "levain", type: "sauce" })).rejects.toThrow(
      new ValidationError('A Prep named "Levain" already exists.'),
    );
    await expect(editPrep(admin, caramel.id, { name: " ", type: "sauce" })).rejects.toThrow(
      new ValidationError("Prep name can't be empty."),
    );
    await expect(editPrep(admin, caramel.id, { name: "Salted caramel", type: "Bread" })).rejects.toThrow(ValidationError);
    expect(await getPrep(admin, caramel.id)).toEqual(caramel);
  });

  it("lists only the Preps of one type when asked, active and inactive, by name", async () => {
    const admin = await bakery();
    await createPrep(admin, { name: "Levain", type: "dough", yieldQuantity: "1", yieldUnit: "kg" });
    const custard = await createPrep(admin, { name: "Custard", type: "cream", yieldQuantity: "2", yieldUnit: "l" });
    await createPrep(admin, { name: "Almond cream", type: "cream", yieldQuantity: "1", yieldUnit: "kg" });
    await deactivatePrep(admin, custard.id);

    expect((await listPreps(admin, { type: "cream" })).map((p) => [p.name, p.active])).toEqual([
      ["Almond cream", true],
      ["Custard", false],
    ]);
    expect(await listPreps(admin, { type: "glaze" })).toEqual([]);
    expect((await listPreps(admin, {})).map((p) => p.name)).toEqual(["Almond cream", "Custard", "Levain"]);
  });
});

describe("recipes: Prep yields", () => {
  it("keeps a yield exactly as entered, up to 3 decimals", async () => {
    const admin = await bakery();
    const prep = await createPrep(admin, { name: "Brioche dough", type: "dough", yieldQuantity: "2.405", yieldUnit: "kg" });

    expect((await getPrep(admin, prep.id)).yieldQuantity).toBe("2.405");
    expect((await setPrepYield(admin, prep.id, "3.000")).yieldQuantity).toBe("3");
    expect((await setPrepYield(admin, prep.id, "0.001")).yieldQuantity).toBe("0.001");
  });

  it.each(["0", "0.000", "-1", "abc", "", "1.2345", "1,5", "1e3"])(
    "refuses the yield %j and saves nothing",
    async (yieldQuantity) => {
      const admin = await bakery();
      const message = "A Prep's yield is a weight in kg greater than 0, with at most 3 decimals.";
      await expect(createPrep(admin, { name: "Levain", type: "dough", yieldQuantity, yieldUnit: "kg" })).rejects.toThrow(new ValidationError(message));
      expect(await listPreps(admin)).toEqual([]);

      const prep = await createPrep(admin, { name: "Levain", type: "dough", yieldQuantity: "1", yieldUnit: "kg" });
      await expect(setPrepYield(admin, prep.id, yieldQuantity)).rejects.toThrow(new ValidationError(message));
      expect((await getPrep(admin, prep.id)).yieldQuantity).toBe("1");
    },
  );
});

describe("recipes: Prep yield units", () => {
  it("creates Preps yielding kg, l and each, reading back each yield in its own unit", async () => {
    const admin = await bakery();
    const dough = await createPrep(admin, { name: "Croissant dough", type: "dough", yieldQuantity: "2.4", yieldUnit: "kg" });
    const sauce = await createPrep(admin, { name: "Caramel sauce", type: "dough", yieldQuantity: "3", yieldUnit: "l" });
    const shells = await createPrep(admin, { name: "Tart shells", type: "dough", yieldQuantity: "24", yieldUnit: "each" });

    expect(await getPrep(admin, dough.id)).toMatchObject({ yieldQuantity: "2.4", yieldUnit: "kg" });
    expect(await getPrep(admin, sauce.id)).toMatchObject({ yieldQuantity: "3", yieldUnit: "l" });
    expect(await getPrep(admin, shells.id)).toMatchObject({ yieldQuantity: "24", yieldUnit: "each" });
  });

  it("checks a yield against its own unit: 3 decimals for kg and l, 2 for each", async () => {
    const admin = await bakery();
    const sauce = await createPrep(admin, { name: "Caramel sauce", type: "dough", yieldQuantity: "2.125", yieldUnit: "l" });
    const shells = await createPrep(admin, { name: "Tart shells", type: "dough", yieldQuantity: "24.5", yieldUnit: "each" });
    const litres = "A Prep's yield is a volume in l greater than 0, with at most 3 decimals.";
    const pieces = "A Prep's yield is a number of pieces greater than 0, with at most 2 decimals.";

    expect(sauce.yieldQuantity).toBe("2.125");
    expect((await setPrepYield(admin, shells.id, "12.25")).yieldQuantity).toBe("12.25");
    await expect(setPrepYield(admin, sauce.id, "1.2345")).rejects.toThrow(new ValidationError(litres));
    await expect(setPrepYield(admin, shells.id, "0.125")).rejects.toThrow(new ValidationError(pieces));
    await expect(setPrepYield(admin, shells.id, "0")).rejects.toThrow(new ValidationError(pieces));
    await expect(createPrep(admin, { name: "Pastry cream", type: "dough", yieldQuantity: "1.255", yieldUnit: "each" })).rejects.toThrow(
      new ValidationError(pieces),
    );
    expect((await getPrep(admin, shells.id)).yieldQuantity).toBe("12.25");
    expect((await listPreps(admin)).map((p) => p.name)).toEqual(["Caramel sauce", "Tart shells"]);
  });

  it("keeps the yield unit when the yield quantity, name or status changes", async () => {
    const admin = await bakery();
    const sauce = await createPrep(admin, { name: "Caramel sauce", type: "dough", yieldQuantity: "3", yieldUnit: "l" });

    await setPrepYield(admin, sauce.id, "2.5");
    await editPrep(admin, sauce.id, { name: "Salted caramel sauce", type: "sauce" });
    await deactivatePrep(admin, sauce.id);

    expect(await reactivatePrep(admin, sauce.id)).toMatchObject({ yieldQuantity: "2.5", yieldUnit: "l" });
  });

  it("refuses a yield unit other than kg, l or each and saves nothing", async () => {
    const admin = await bakery();

    await expect(createPrep(admin, { name: "Caramel sauce", type: "dough", yieldQuantity: "3", yieldUnit: "ml" })).rejects.toThrow(
      new ValidationError("A Prep's batch yields kg, l or each."),
    );
    expect(await listPreps(admin)).toEqual([]);
  });
});

describe("recipes: Prep names", () => {
  it("refuses a second Prep whose name matches ignoring case and surrounding spaces, active or not", async () => {
    const admin = await bakery();
    const levain = await createPrep(admin, { name: "Levain", type: "dough", yieldQuantity: "1", yieldUnit: "kg" });

    await expect(createPrep(admin, { name: " levain ", type: "dough", yieldQuantity: "2", yieldUnit: "kg" })).rejects.toThrow(
      new ValidationError('A Prep named "Levain" already exists.'),
    );
    await deactivatePrep(admin, levain.id);
    await expect(createPrep(admin, { name: "LEVAIN", type: "dough", yieldQuantity: "2", yieldUnit: "kg" })).rejects.toThrow(ValidationError);
    expect((await listPreps(admin)).map((d) => d.name)).toEqual(["Levain"]);
  });

  it("refuses renaming to another Prep's name, but allows changing only the case of its own", async () => {
    const admin = await bakery();
    await createPrep(admin, { name: "Levain", type: "dough", yieldQuantity: "1", yieldUnit: "kg" });
    const brioche = await createPrep(admin, { name: "brioche dough", type: "dough", yieldQuantity: "2", yieldUnit: "kg" });

    await expect(editPrep(admin, brioche.id, { name: "LEVAIN ", type: "dough" })).rejects.toThrow(
      new ValidationError('A Prep named "Levain" already exists.'),
    );
    expect(await editPrep(admin, brioche.id, { name: "Brioche dough", type: "dough" })).toMatchObject({ name: "Brioche dough" });
  });

  it("refuses an empty name", async () => {
    const admin = await bakery();
    await expect(createPrep(admin, { name: "  ", type: "dough", yieldQuantity: "1", yieldUnit: "kg" })).rejects.toThrow(
      new ValidationError("Prep name can't be empty."),
    );
  });

  it("a Prep may share its name with a Product", async () => {
    const admin = await bakery();
    await createProduct(admin, { name: "Brioche" });

    expect(await createPrep(admin, { name: "Brioche", type: "dough", yieldQuantity: "2", yieldUnit: "kg" })).toMatchObject({ name: "Brioche" });
  });
});

describe("recipes: Prep access by role", () => {
  it("production can list and read Preps but is refused on every change", async () => {
    const admin = await bakery();
    const levain = await createPrep(admin, { name: "Levain", type: "dough", yieldQuantity: "1", yieldUnit: "kg" });
    const production: RequestContext = { ...admin, role: "production" };

    expect((await listPreps(production)).map((d) => d.name)).toEqual(["Levain"]);
    expect(await getPrep(production, levain.id)).toMatchObject({ name: "Levain", yieldQuantity: "1" });
    await expect(createPrep(production, { name: "Brioche dough", type: "dough", yieldQuantity: "2", yieldUnit: "kg" })).rejects.toThrow(ForbiddenError);
    await expect(editPrep(production, levain.id, { name: "Rye levain", type: "dough" })).rejects.toThrow(ForbiddenError);
    await expect(setPrepYield(production, levain.id, "2")).rejects.toThrow(ForbiddenError);
    await expect(deactivatePrep(production, levain.id)).rejects.toThrow(ForbiddenError);
    await expect(reactivatePrep(production, levain.id)).rejects.toThrow(ForbiddenError);
    expect(await getPrep(admin, levain.id)).toMatchObject({ name: "Levain", type: "dough", yieldQuantity: "1", active: true });
  });

  it("baker is refused on everything", async () => {
    const admin = await bakery();
    const levain = await createPrep(admin, { name: "Levain", type: "dough", yieldQuantity: "1", yieldUnit: "kg" });
    const baker: RequestContext = { ...admin, role: "baker" };

    await expect(listPreps(baker)).rejects.toThrow(ForbiddenError);
    await expect(getPrep(baker, levain.id)).rejects.toThrow(ForbiddenError);
    await expect(createPrep(baker, { name: "Brioche dough", type: "dough", yieldQuantity: "2", yieldUnit: "kg" })).rejects.toThrow(ForbiddenError);
    await expect(editPrep(baker, levain.id, { name: "Rye levain", type: "dough" })).rejects.toThrow(ForbiddenError);
    await expect(setPrepYield(baker, levain.id, "2")).rejects.toThrow(ForbiddenError);
    await expect(deactivatePrep(baker, levain.id)).rejects.toThrow(ForbiddenError);
    await expect(reactivatePrep(baker, levain.id)).rejects.toThrow(ForbiddenError);
  });
});

describe("recipes: Prep tenant isolation", () => {
  it("Organization B can't list, read or change Organization A's Preps; A's ids read as not found", async () => {
    const { ctxA, ctxB } = await twoBakeries();
    const levain = await createPrep(ctxA, { name: "Levain", type: "dough", yieldQuantity: "1", yieldUnit: "kg" });

    expect(await listPreps(ctxB)).toEqual([]);
    await expect(getPrep(ctxB, levain.id)).rejects.toThrow(NotFoundError);
    await expect(editPrep(ctxB, levain.id, { name: "Stolen", type: "dough" })).rejects.toThrow(NotFoundError);
    await expect(setPrepYield(ctxB, levain.id, "9")).rejects.toThrow(NotFoundError);
    await expect(deactivatePrep(ctxB, levain.id)).rejects.toThrow(NotFoundError);
    await expect(reactivatePrep(ctxB, levain.id)).rejects.toThrow(NotFoundError);

    expect(await getPrep(ctxA, levain.id)).toEqual(levain);
  });

  it("the same name can be used by two Organizations", async () => {
    const { ctxA, ctxB } = await twoBakeries();
    await createPrep(ctxA, { name: "Levain", type: "dough", yieldQuantity: "1", yieldUnit: "kg" });
    await createPrep(ctxB, { name: "levain", type: "dough", yieldQuantity: "1", yieldUnit: "kg" });

    expect((await listPreps(ctxA)).map((d) => d.name)).toEqual(["Levain"]);
    expect((await listPreps(ctxB)).map((d) => d.name)).toEqual(["levain"]);
  });
});
