import { describe, expect, it } from "vitest";
import { createProduct } from "../catalog";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { createOrganizationWithAdmin } from "../organizations";
import type { RequestContext } from "../request-context";
import {
  createDough,
  deactivateDough,
  getDough,
  listDoughs,
  reactivateDough,
  renameDough,
  setDoughYield,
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

describe("recipes: Doughs", () => {
  it("an org_admin can create a Dough with its batch yield and read it back", async () => {
    const admin = await bakery();
    const dough = await createDough(admin, { name: " Croissant dough ", yieldKg: "2.4" });

    expect(dough).toMatchObject({ name: "Croissant dough", yieldKg: "2.4", active: true });
    expect(await getDough(admin, dough.id)).toEqual(dough);
  });

  it("an org_admin can rename a Dough, change its yield, deactivate and reactivate it", async () => {
    const admin = await bakery();
    const dough = await createDough(admin, { name: "Levain", yieldKg: "1" });

    await renameDough(admin, dough.id, "Rye levain");
    expect(await setDoughYield(admin, dough.id, "1.25")).toMatchObject({ yieldKg: "1.25" });
    expect(await deactivateDough(admin, dough.id)).toMatchObject({ active: false });
    expect(await reactivateDough(admin, dough.id)).toEqual({
      id: dough.id,
      name: "Rye levain",
      yieldKg: "1.25",
      active: true,
    });
  });

  it("lists active and inactive Doughs by name", async () => {
    const admin = await bakery();
    await createDough(admin, { name: "levain", yieldKg: "1" });
    const cream = await createDough(admin, { name: "Almond cream", yieldKg: "0.85" });
    await createDough(admin, { name: "Croissant dough", yieldKg: "2.4" });
    await deactivateDough(admin, cream.id);

    expect((await listDoughs(admin)).map((d) => [d.name, d.active])).toEqual([
      ["Almond cream", false],
      ["Croissant dough", true],
      ["levain", true],
    ]);
  });
});

describe("recipes: Dough yields", () => {
  it("keeps a yield exactly as entered, up to 3 decimals", async () => {
    const admin = await bakery();
    const dough = await createDough(admin, { name: "Brioche dough", yieldKg: "2.405" });

    expect((await getDough(admin, dough.id)).yieldKg).toBe("2.405");
    expect((await setDoughYield(admin, dough.id, "3.000")).yieldKg).toBe("3");
    expect((await setDoughYield(admin, dough.id, "0.001")).yieldKg).toBe("0.001");
  });

  it.each(["0", "0.000", "-1", "abc", "", "1.2345", "1,5", "1e3"])(
    "refuses the yield %j and saves nothing",
    async (yieldKg) => {
      const admin = await bakery();
      const message = "A Dough's yield is a weight in kg greater than 0, with at most 3 decimals.";
      await expect(createDough(admin, { name: "Levain", yieldKg })).rejects.toThrow(new ValidationError(message));
      expect(await listDoughs(admin)).toEqual([]);

      const dough = await createDough(admin, { name: "Levain", yieldKg: "1" });
      await expect(setDoughYield(admin, dough.id, yieldKg)).rejects.toThrow(new ValidationError(message));
      expect((await getDough(admin, dough.id)).yieldKg).toBe("1");
    },
  );
});

describe("recipes: Dough names", () => {
  it("refuses a second Dough whose name matches ignoring case and surrounding spaces, active or not", async () => {
    const admin = await bakery();
    const levain = await createDough(admin, { name: "Levain", yieldKg: "1" });

    await expect(createDough(admin, { name: " levain ", yieldKg: "2" })).rejects.toThrow(
      new ValidationError('A Dough named "Levain" already exists.'),
    );
    await deactivateDough(admin, levain.id);
    await expect(createDough(admin, { name: "LEVAIN", yieldKg: "2" })).rejects.toThrow(ValidationError);
    expect((await listDoughs(admin)).map((d) => d.name)).toEqual(["Levain"]);
  });

  it("refuses renaming to another Dough's name, but allows changing only the case of its own", async () => {
    const admin = await bakery();
    await createDough(admin, { name: "Levain", yieldKg: "1" });
    const brioche = await createDough(admin, { name: "brioche dough", yieldKg: "2" });

    await expect(renameDough(admin, brioche.id, "LEVAIN ")).rejects.toThrow(
      new ValidationError('A Dough named "Levain" already exists.'),
    );
    expect(await renameDough(admin, brioche.id, "Brioche dough")).toMatchObject({ name: "Brioche dough" });
  });

  it("refuses an empty name", async () => {
    const admin = await bakery();
    await expect(createDough(admin, { name: "  ", yieldKg: "1" })).rejects.toThrow(
      new ValidationError("Dough name can't be empty."),
    );
  });

  it("a Dough may share its name with a Product", async () => {
    const admin = await bakery();
    await createProduct(admin, { name: "Brioche" });

    expect(await createDough(admin, { name: "Brioche", yieldKg: "2" })).toMatchObject({ name: "Brioche" });
  });
});

describe("recipes: Dough access by role", () => {
  it("production can list and read Doughs but is refused on every change", async () => {
    const admin = await bakery();
    const levain = await createDough(admin, { name: "Levain", yieldKg: "1" });
    const production: RequestContext = { ...admin, role: "production" };

    expect((await listDoughs(production)).map((d) => d.name)).toEqual(["Levain"]);
    expect(await getDough(production, levain.id)).toMatchObject({ name: "Levain", yieldKg: "1" });
    await expect(createDough(production, { name: "Brioche dough", yieldKg: "2" })).rejects.toThrow(ForbiddenError);
    await expect(renameDough(production, levain.id, "Rye levain")).rejects.toThrow(ForbiddenError);
    await expect(setDoughYield(production, levain.id, "2")).rejects.toThrow(ForbiddenError);
    await expect(deactivateDough(production, levain.id)).rejects.toThrow(ForbiddenError);
    await expect(reactivateDough(production, levain.id)).rejects.toThrow(ForbiddenError);
    expect(await getDough(admin, levain.id)).toMatchObject({ name: "Levain", yieldKg: "1", active: true });
  });

  it("baker is refused on everything", async () => {
    const admin = await bakery();
    const levain = await createDough(admin, { name: "Levain", yieldKg: "1" });
    const baker: RequestContext = { ...admin, role: "baker" };

    await expect(listDoughs(baker)).rejects.toThrow(ForbiddenError);
    await expect(getDough(baker, levain.id)).rejects.toThrow(ForbiddenError);
    await expect(createDough(baker, { name: "Brioche dough", yieldKg: "2" })).rejects.toThrow(ForbiddenError);
    await expect(renameDough(baker, levain.id, "Rye levain")).rejects.toThrow(ForbiddenError);
    await expect(setDoughYield(baker, levain.id, "2")).rejects.toThrow(ForbiddenError);
    await expect(deactivateDough(baker, levain.id)).rejects.toThrow(ForbiddenError);
    await expect(reactivateDough(baker, levain.id)).rejects.toThrow(ForbiddenError);
  });
});

describe("recipes: Dough tenant isolation", () => {
  it("Organization B can't list, read or change Organization A's Doughs; A's ids read as not found", async () => {
    const { ctxA, ctxB } = await twoBakeries();
    const levain = await createDough(ctxA, { name: "Levain", yieldKg: "1" });

    expect(await listDoughs(ctxB)).toEqual([]);
    await expect(getDough(ctxB, levain.id)).rejects.toThrow(NotFoundError);
    await expect(renameDough(ctxB, levain.id, "Stolen")).rejects.toThrow(NotFoundError);
    await expect(setDoughYield(ctxB, levain.id, "9")).rejects.toThrow(NotFoundError);
    await expect(deactivateDough(ctxB, levain.id)).rejects.toThrow(NotFoundError);
    await expect(reactivateDough(ctxB, levain.id)).rejects.toThrow(NotFoundError);

    expect(await getDough(ctxA, levain.id)).toEqual(levain);
  });

  it("the same name can be used by two Organizations", async () => {
    const { ctxA, ctxB } = await twoBakeries();
    await createDough(ctxA, { name: "Levain", yieldKg: "1" });
    await createDough(ctxB, { name: "levain", yieldKg: "1" });

    expect((await listDoughs(ctxA)).map((d) => d.name)).toEqual(["Levain"]);
    expect((await listDoughs(ctxB)).map((d) => d.name)).toEqual(["levain"]);
  });
});
