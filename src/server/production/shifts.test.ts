import { describe, expect, it } from "vitest";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { createOrganizationWithAdmin } from "../organizations";
import type { RequestContext } from "../request-context";
import {
  createShift,
  deactivateShift,
  getShift,
  listShifts,
  reactivateShift,
  renameShift,
  reorderShifts,
  setShiftTimes,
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

describe("production: Shifts", () => {
  it("a Shift is created and read back with its start and end time", async () => {
    const admin = await bakery();
    const created = await createShift(admin, { name: "  Day ", startTime: "06:00", endTime: "14:30" });

    expect(created).toMatchObject({ name: "Day", active: true });
    expect(await getShift(admin, created.id)).toEqual({
      id: created.id,
      name: "Day",
      active: true,
      startTime: "06:00",
      endTime: "14:30",
    });
  });

  it("a Shift may cross midnight, ending earlier in the day than it starts", async () => {
    const admin = await bakery();
    const night = await createShift(admin, { name: "Night", startTime: "22:00", endTime: "06:00" });
    expect(await getShift(admin, night.id)).toMatchObject({ name: "Night", startTime: "22:00", endTime: "06:00" });
  });
});

describe("production: Shift times", () => {
  it("refuses a time that isn't HH:MM and a Shift that starts when it ends", async () => {
    const admin = await bakery();
    for (const time of ["24:00", "14:60", "2pm", "", "6:00"]) {
      await expect(createShift(admin, { name: "Day", startTime: time, endTime: "14:00" })).rejects.toThrow(
        new ValidationError("A Shift's start and end are times of day, HH:MM."),
      );
      await expect(createShift(admin, { name: "Day", startTime: "06:00", endTime: time })).rejects.toThrow(ValidationError);
    }
    await expect(createShift(admin, { name: "Day", startTime: "06:00", endTime: "06:00" })).rejects.toThrow(
      new ValidationError("A Shift can't start and end at the same time."),
    );
  });
});

describe("production: Shift names", () => {
  it("refuses a second Shift whose name matches ignoring case and surrounding spaces, active or not", async () => {
    const admin = await bakery();
    const night = await createShift(admin, { name: "Night", startTime: "22:00", endTime: "06:00" });

    await expect(createShift(admin, { name: " NIGHT ", startTime: "20:00", endTime: "04:00" })).rejects.toThrow(
      new ValidationError('A Shift named "Night" already exists.'),
    );
    await deactivateShift(admin, night.id);
    await expect(createShift(admin, { name: "night", startTime: "20:00", endTime: "04:00" })).rejects.toThrow(ValidationError);
    expect((await listShifts(admin)).map((s) => s.name)).toEqual(["Night"]);
  });

  it("refuses renaming to another Shift's name, but allows changing only the case of its own", async () => {
    const admin = await bakery();
    await createShift(admin, { name: "Night", startTime: "22:00", endTime: "06:00" });
    const day = await createShift(admin, { name: "day", startTime: "06:00", endTime: "14:00" });

    await expect(renameShift(admin, day.id, " night")).rejects.toThrow(new ValidationError('A Shift named "Night" already exists.'));
    expect(await renameShift(admin, day.id, "Day")).toMatchObject({ name: "Day", startTime: "06:00" });
  });

  it("refuses an empty name", async () => {
    const admin = await bakery();
    await expect(createShift(admin, { name: "  ", startTime: "06:00", endTime: "14:00" })).rejects.toThrow(
      new ValidationError("Shift name can't be empty."),
    );
  });
});

describe("production: Shift times and order", () => {
  it("a Shift's times can be changed; its name and status stay", async () => {
    const admin = await bakery();
    const night = await createShift(admin, { name: "Night", startTime: "22:00", endTime: "06:00" });

    expect(await setShiftTimes(admin, night.id, { startTime: "21:30", endTime: "05:15" })).toEqual({
      id: night.id,
      name: "Night",
      active: true,
      startTime: "21:30",
      endTime: "05:15",
    });
    await expect(setShiftTimes(admin, night.id, { startTime: "05:00", endTime: "05:00" })).rejects.toThrow(
      new ValidationError("A Shift can't start and end at the same time."),
    );
    await expect(setShiftTimes(admin, night.id, { startTime: "5am", endTime: "13:00" })).rejects.toThrow(ValidationError);
    expect(await getShift(admin, night.id)).toMatchObject({ startTime: "21:30", endTime: "05:15" });
  });

  it("Shifts list in the order they were created until reordered, then in the new order", async () => {
    const admin = await bakery();
    const day = await createShift(admin, { name: "Day", startTime: "06:00", endTime: "14:00" });
    const night = await createShift(admin, { name: "Night", startTime: "22:00", endTime: "06:00" });
    const arvo = await createShift(admin, { name: "Afternoon", startTime: "14:00", endTime: "22:00" });
    expect((await listShifts(admin)).map((s) => s.name)).toEqual(["Day", "Night", "Afternoon"]);

    await reorderShifts(admin, [day.id, arvo.id, night.id]);
    expect((await listShifts(admin)).map((s) => s.name)).toEqual(["Day", "Afternoon", "Night"]);

    const early = await createShift(admin, { name: "Early", startTime: "03:00", endTime: "09:00" });
    await reorderShifts(admin, [early.id, day.id, arvo.id, night.id]);
    expect((await listShifts(admin)).map((s) => s.name)).toEqual(["Early", "Day", "Afternoon", "Night"]);
  });

  it("refuses an order that leaves out or repeats a Shift, and reads an unknown id as not found, keeping the old order", async () => {
    const admin = await bakery();
    const day = await createShift(admin, { name: "Day", startTime: "06:00", endTime: "14:00" });
    const night = await createShift(admin, { name: "Night", startTime: "22:00", endTime: "06:00" });
    const message = new ValidationError("The new order must list each of the Organization's Shifts once.");

    await expect(reorderShifts(admin, [night.id])).rejects.toThrow(message);
    await expect(reorderShifts(admin, [night.id, night.id])).rejects.toThrow(message);
    await expect(reorderShifts(admin, [night.id, day.id, "no-such-shift"])).rejects.toThrow(NotFoundError);
    expect((await listShifts(admin)).map((s) => s.name)).toEqual(["Day", "Night"]);
  });
});

describe("production: Shift status", () => {
  it("a Shift can be deactivated and reactivated, keeping its name, times and place in Shift order", async () => {
    const admin = await bakery();
    const day = await createShift(admin, { name: "Day", startTime: "06:00", endTime: "14:00" });
    await createShift(admin, { name: "Night", startTime: "22:00", endTime: "06:00" });

    expect(await deactivateShift(admin, day.id)).toMatchObject({ active: false });
    expect(await listShifts(admin)).toMatchObject([
      { name: "Day", active: false },
      { name: "Night", active: true },
    ]);
    expect(await reactivateShift(admin, day.id)).toEqual(day);
  });
});

describe("production: Shift access by role", () => {
  for (const role of ["baker", "production"] as const) {
    it(`${role} can list and read Shifts but can't create, rename, retime, reorder, deactivate or reactivate them`, async () => {
      const admin = await bakery();
      const day = await createShift(admin, { name: "Day", startTime: "06:00", endTime: "14:00" });
      const ctx: RequestContext = { ...admin, role };

      expect(await listShifts(ctx)).toEqual([day]);
      expect(await getShift(ctx, day.id)).toEqual(day);
      await expect(createShift(ctx, { name: "Night", startTime: "22:00", endTime: "06:00" })).rejects.toThrow(ForbiddenError);
      await expect(renameShift(ctx, day.id, "Morning")).rejects.toThrow(ForbiddenError);
      await expect(setShiftTimes(ctx, day.id, { startTime: "05:00", endTime: "13:00" })).rejects.toThrow(ForbiddenError);
      await expect(reorderShifts(ctx, [day.id])).rejects.toThrow(ForbiddenError);
      await expect(deactivateShift(ctx, day.id)).rejects.toThrow(ForbiddenError);
      await expect(reactivateShift(ctx, day.id)).rejects.toThrow(ForbiddenError);
      expect(await getShift(admin, day.id)).toEqual(day);
    });
  }
});

describe("production: Shift tenant isolation", () => {
  it("Organization B can't list, read, change or reorder Organization A's Shifts; A's ids read as not found", async () => {
    const ctxA = await bakery();
    const b = await createOrganizationWithAdmin({
      name: "Bakery B",
      slug: "bakery-b",
      timezone: "Australia/Perth",
      admin: { name: "Bob", email: "bob@b.test", password: "password-b-123" },
    });
    const ctxB: RequestContext = { ...b, role: "org_admin" };
    const day = await createShift(ctxA, { name: "Day", startTime: "06:00", endTime: "14:00" });

    expect(await listShifts(ctxB)).toEqual([]);
    await expect(getShift(ctxB, day.id)).rejects.toThrow(NotFoundError);
    await expect(renameShift(ctxB, day.id, "Stolen")).rejects.toThrow(NotFoundError);
    await expect(setShiftTimes(ctxB, day.id, { startTime: "01:00", endTime: "02:00" })).rejects.toThrow(NotFoundError);
    await expect(deactivateShift(ctxB, day.id)).rejects.toThrow(NotFoundError);
    await expect(reactivateShift(ctxB, day.id)).rejects.toThrow(NotFoundError);
    await expect(reorderShifts(ctxB, [day.id])).rejects.toThrow(NotFoundError);
    expect(await getShift(ctxA, day.id)).toEqual(day);

    expect(await createShift(ctxB, { name: "day", startTime: "07:00", endTime: "15:00" })).toMatchObject({ name: "day" });
  });
});
