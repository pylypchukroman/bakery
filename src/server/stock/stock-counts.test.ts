import { describe, expect, it } from "vitest";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { createOrganizationWithAdmin } from "../organizations";
import type { RequestContext } from "../request-context";
import { createStockItem, deactivateStockItem, deleteStockCount, getStockCount, listLatestStockCounts, listStockCounts, saveStockCount } from ".";

async function bakery(slug = "bakery-a"): Promise<RequestContext> {
  const org = await createOrganizationWithAdmin({
    name: `Bakery ${slug}`,
    slug,
    timezone: "Australia/Sydney",
    admin: { name: "Admin", email: `admin@${slug}.test`, password: "password-123-abc" },
  });
  return { ...org, role: "org_admin" };
}

/** Butter (kg), milk (l) and bread bags (each). */
async function items(admin: RequestContext) {
  const butter = await createStockItem(admin, { name: "Butter", kind: "ingredient", unit: "kg" });
  const milk = await createStockItem(admin, { name: "Milk", kind: "ingredient", unit: "l" });
  const bags = await createStockItem(admin, { name: "Bread bags", kind: "packaging", unit: "each" });
  return { butter, milk, bags };
}

/** Each Stock Item's latest count as [name, quantity, date], by name. */
async function latest(ctx: RequestContext) {
  return (await listLatestStockCounts(ctx)).map((c) => [c.name, c.quantity, c.date]);
}

describe("stock: Stock Counts", () => {
  it("production records a partial count; only the counted Stock Items get a latest count", async () => {
    const admin = await bakery();
    const { butter, milk } = await items(admin);
    const production: RequestContext = { ...admin, role: "production" };

    await saveStockCount(production, {
      date: "2026-12-20",
      lines: [
        { stockItemId: butter.id, quantity: "12.5" },
        { stockItemId: milk.id, quantity: "0" },
      ],
    });

    expect(await latest(admin)).toEqual([
      ["Butter", "12.5", "2026-12-20"],
      ["Milk", "0", "2026-12-20"],
    ]);
  });

  it("a later partial count changes only the Stock Items it includes; deleting it brings the earlier count back", async () => {
    const admin = await bakery();
    const { butter, milk } = await items(admin);
    await saveStockCount(admin, {
      date: "2026-12-18",
      lines: [
        { stockItemId: butter.id, quantity: "20" },
        { stockItemId: milk.id, quantity: "6" },
      ],
    });
    const later = await saveStockCount(admin, { date: "2026-12-21", lines: [{ stockItemId: butter.id, quantity: "4.25" }] });

    expect(await latest(admin)).toEqual([
      ["Butter", "4.25", "2026-12-21"],
      ["Milk", "6", "2026-12-18"],
    ]);

    await deleteStockCount(admin, later.id);
    expect(await latest(admin)).toEqual([
      ["Butter", "20", "2026-12-18"],
      ["Milk", "6", "2026-12-18"],
    ]);
  });

  it("lists Stock Counts newest first, reads one back with its lines, and edits it: quantities, lines and date", async () => {
    const admin = await bakery();
    const { butter, milk, bags } = await items(admin);
    await saveStockCount(admin, { date: "2026-12-18", lines: [{ stockItemId: bags.id, quantity: "300" }] });
    const count = await saveStockCount(admin, {
      date: "2026-12-20",
      lines: [
        { stockItemId: butter.id, quantity: "12.5" },
        { stockItemId: milk.id, quantity: "3" },
      ],
    });

    expect((await listStockCounts(admin)).map((c) => [c.date, c.itemCount])).toEqual([
      ["2026-12-20", 2],
      ["2026-12-18", 1],
    ]);
    expect(await getStockCount(admin, count.id)).toEqual({
      id: count.id,
      date: "2026-12-20",
      lines: [
        { stockItemId: butter.id, name: "Butter", unit: "kg", quantity: "12.5" },
        { stockItemId: milk.id, name: "Milk", unit: "l", quantity: "3" },
      ],
    });

    await saveStockCount(admin, { id: count.id, date: "2026-12-19", lines: [{ stockItemId: butter.id, quantity: "11" }] });

    expect(await getStockCount(admin, count.id)).toMatchObject({
      date: "2026-12-19",
      lines: [{ name: "Butter", quantity: "11" }],
    });
    expect(await latest(admin)).toEqual([
      ["Bread bags", "300", "2026-12-18"],
      ["Butter", "11", "2026-12-19"],
    ]);
  });

  it("refuses negative, non-numeric and over-precise quantities with a clear message, and saves nothing", async () => {
    const admin = await bakery();
    const { butter, bags } = await items(admin);
    const refused = (stockItemId: string, quantity: string) =>
      saveStockCount(admin, { date: "2026-12-20", lines: [{ stockItemId, quantity }] });

    for (const bad of ["-1", "abc", "", "1,5", ".5", "1e3", "2.0005"]) {
      await expect(refused(butter.id, bad)).rejects.toThrow(
        new ValidationError("Butter: enter 0 or more kg, written like 12.5 or 0.5, with at most 3 decimals."),
      );
    }
    for (const bad of ["1.5", "1.005", "-1"]) {
      await expect(refused(bags.id, bad)).rejects.toThrow(new ValidationError("Bread bags: enter 0 or more each, as a whole number."));
    }
    expect(await listStockCounts(admin)).toEqual([]);
    expect(await latest(admin)).toEqual([]);
  });

  it("refuses a count with no lines, the same Stock Item twice, or a new count of an inactive Stock Item", async () => {
    const admin = await bakery();
    const { butter, milk } = await items(admin);
    await deactivateStockItem(admin, milk.id);

    await expect(saveStockCount(admin, { date: "2026-12-20", lines: [] })).rejects.toThrow(
      new ValidationError("Enter a quantity for at least one Stock Item."),
    );
    await expect(
      saveStockCount(admin, {
        date: "2026-12-20",
        lines: [
          { stockItemId: butter.id, quantity: "1" },
          { stockItemId: butter.id, quantity: "2" },
        ],
      }),
    ).rejects.toThrow(new ValidationError("Butter is on the count twice."));
    await expect(
      saveStockCount(admin, { date: "2026-12-20", lines: [{ stockItemId: milk.id, quantity: "1" }] }),
    ).rejects.toThrow(new ValidationError("Milk is inactive and can't be counted."));
    expect(await listStockCounts(admin)).toEqual([]);
  });

  it("keeps an inactive Stock Item that is already on a count when that count is edited", async () => {
    const admin = await bakery();
    const { butter, milk } = await items(admin);
    const count = await saveStockCount(admin, {
      date: "2026-12-20",
      lines: [
        { stockItemId: butter.id, quantity: "1" },
        { stockItemId: milk.id, quantity: "2" },
      ],
    });
    await deactivateStockItem(admin, milk.id);

    await saveStockCount(admin, {
      id: count.id,
      date: "2026-12-20",
      lines: [
        { stockItemId: butter.id, quantity: "1.5" },
        { stockItemId: milk.id, quantity: "2" },
      ],
    });
    expect((await getStockCount(admin, count.id)).lines.map((l) => [l.name, l.quantity])).toEqual([
      ["Butter", "1.5"],
      ["Milk", "2"],
    ]);
  });

  it("allows one Stock Count per date, refuses dates that aren't real or are after today in the bakery's timezone", async () => {
    const admin = await bakery();
    const { butter } = await items(admin);
    const line = [{ stockItemId: butter.id, quantity: "1" }];
    const first = await saveStockCount(admin, { date: "2026-12-20", lines: line });
    const other = await saveStockCount(admin, { date: "2026-12-21", lines: line });

    await expect(saveStockCount(admin, { date: "2026-12-20", lines: line })).rejects.toThrow(
      new ValidationError("There is already a Stock Count for 2026-12-20. Edit that one instead."),
    );
    await expect(saveStockCount(admin, { id: other.id, date: "2026-12-20", lines: line })).rejects.toThrow(
      new ValidationError("There is already a Stock Count for 2026-12-20. Edit that one instead."),
    );
    await saveStockCount(admin, { id: first.id, date: "2026-12-20", lines: line });
    await expect(saveStockCount(admin, { date: "2026-02-30", lines: line })).rejects.toThrow(
      new ValidationError("The count date must be a real date (yyyy-mm-dd)."),
    );
    await expect(saveStockCount(admin, { date: "2999-01-01", lines: line })).rejects.toThrow(
      new ValidationError("The count date can't be after today."),
    );
    expect((await listStockCounts(admin)).map((c) => c.date)).toEqual(["2026-12-21", "2026-12-20"]);
  });

  it("an id that doesn't exist reads as not found", async () => {
    const admin = await bakery();
    await expect(getStockCount(admin, "no-such-id")).rejects.toThrow(NotFoundError);
    await expect(deleteStockCount(admin, "no-such-id")).rejects.toThrow(NotFoundError);
  });
});

describe("stock: Stock Count access by role", () => {
  it("production can record, edit, delete and read Stock Counts", async () => {
    const admin = await bakery();
    const { butter } = await items(admin);
    const production: RequestContext = { ...admin, role: "production" };

    const count = await saveStockCount(production, { date: "2026-12-20", lines: [{ stockItemId: butter.id, quantity: "1" }] });
    await saveStockCount(production, { id: count.id, date: "2026-12-20", lines: [{ stockItemId: butter.id, quantity: "2" }] });
    expect((await getStockCount(production, count.id)).lines[0].quantity).toBe("2");
    expect((await listStockCounts(production)).length).toBe(1);
    await deleteStockCount(production, count.id);
    expect(await listStockCounts(admin)).toEqual([]);
  });

  it("baker sees each Stock Item's latest count but is refused on reading, recording, editing and deleting Stock Counts", async () => {
    const admin = await bakery();
    const { butter } = await items(admin);
    const count = await saveStockCount(admin, { date: "2026-12-20", lines: [{ stockItemId: butter.id, quantity: "1" }] });
    const baker: RequestContext = { ...admin, role: "baker" };
    const line = [{ stockItemId: butter.id, quantity: "5" }];

    expect(await latest(baker)).toEqual([["Butter", "1", "2026-12-20"]]);
    await expect(listStockCounts(baker)).rejects.toThrow(ForbiddenError);
    await expect(getStockCount(baker, count.id)).rejects.toThrow(ForbiddenError);
    await expect(saveStockCount(baker, { date: "2026-12-21", lines: line })).rejects.toThrow(ForbiddenError);
    await expect(saveStockCount(baker, { id: count.id, date: "2026-12-20", lines: line })).rejects.toThrow(ForbiddenError);
    await expect(deleteStockCount(baker, count.id)).rejects.toThrow(ForbiddenError);
    expect(await latest(admin)).toEqual([["Butter", "1", "2026-12-20"]]);
  });
});

describe("stock: Stock Count tenant isolation", () => {
  it("Organization B can't read, edit or delete A's Stock Counts, or count A's Stock Items; A's ids read as not found", async () => {
    const a = await bakery("bakery-a");
    const b = await bakery("bakery-b");
    const { butter } = await items(a);
    const count = await saveStockCount(a, { date: "2026-12-20", lines: [{ stockItemId: butter.id, quantity: "7" }] });
    const line = [{ stockItemId: butter.id, quantity: "0" }];

    expect(await listStockCounts(b)).toEqual([]);
    expect(await listLatestStockCounts(b)).toEqual([]);
    await expect(getStockCount(b, count.id)).rejects.toThrow(NotFoundError);
    await expect(saveStockCount(b, { id: count.id, date: "2026-12-20", lines: line })).rejects.toThrow(NotFoundError);
    await expect(deleteStockCount(b, count.id)).rejects.toThrow(NotFoundError);
    await expect(saveStockCount(b, { date: "2026-12-20", lines: line })).rejects.toThrow(NotFoundError);

    expect(await listStockCounts(b)).toEqual([]);
    expect(await latest(a)).toEqual([["Butter", "7", "2026-12-20"]]);
  });

  it("two Organizations can each have a Stock Count on the same date", async () => {
    const a = await bakery("bakery-a");
    const b = await bakery("bakery-b");
    const butterA = (await items(a)).butter;
    const butterB = (await items(b)).butter;

    await saveStockCount(a, { date: "2026-12-20", lines: [{ stockItemId: butterA.id, quantity: "1" }] });
    await saveStockCount(b, { date: "2026-12-20", lines: [{ stockItemId: butterB.id, quantity: "2" }] });
    expect(await latest(a)).toEqual([["Butter", "1", "2026-12-20"]]);
    expect(await latest(b)).toEqual([["Butter", "2", "2026-12-20"]]);
  });
});
