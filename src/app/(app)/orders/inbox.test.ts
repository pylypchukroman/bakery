import { describe, expect, it } from "vitest";
import {
  dayLabel,
  daySummary,
  fullDate,
  groupByDeliveryDate,
  ordersHref,
  rangeTotals,
  selectedOrderId,
  shiftRange,
} from "./inbox";

const listed = [
  { id: "a", deliveryDate: "2026-12-14" },
  { id: "b", deliveryDate: "2026-12-14" },
  { id: "c", deliveryDate: "2026-12-16" },
];

describe("selectedOrderId", () => {
  it("keeps the requested Order when it is in the list", () => {
    expect(selectedOrderId(listed, "c")).toBe("c");
  });

  it("falls back to the first listed Order when nothing is requested", () => {
    expect(selectedOrderId(listed, undefined)).toBe("a");
  });

  it("falls back to the first listed Order when the requested one is not listed (outside the range, the filter or the Organization)", () => {
    expect(selectedOrderId(listed, "someone-elses-order")).toBe("a");
  });

  it("selects nothing when no Orders are listed", () => {
    expect(selectedOrderId([], "a")).toBeNull();
  });
});

describe("groupByDeliveryDate", () => {
  it("puts Orders under their Delivery Date, keeping the list's order and leaving out days without Orders", () => {
    expect(groupByDeliveryDate(listed)).toEqual([
      { deliveryDate: "2026-12-14", orders: [listed[0], listed[1]] },
      { deliveryDate: "2026-12-16", orders: [listed[2]] },
    ]);
  });

  it("has no groups when no Orders are listed", () => {
    expect(groupByDeliveryDate([])).toEqual([]);
  });
});

describe("shiftRange", () => {
  it("moves a week back and forward by a week", () => {
    const week = { from: "2026-12-14", to: "2026-12-20" };
    expect(shiftRange(week, -1)).toEqual({ from: "2026-12-07", to: "2026-12-13" });
    expect(shiftRange(week, 1)).toEqual({ from: "2026-12-21", to: "2026-12-27" });
  });

  it("moves a single day by one day, across a month and year end", () => {
    expect(shiftRange({ from: "2026-12-31", to: "2026-12-31" }, 1)).toEqual({ from: "2027-01-01", to: "2027-01-01" });
  });

  it("moves an uneven range by its own length", () => {
    expect(shiftRange({ from: "2027-02-26", to: "2027-03-03" }, -1)).toEqual({ from: "2027-02-20", to: "2027-02-25" });
  });
});

const total = (deliveryDate: string, productId: string, productName: string, quantity: number) => ({
  deliveryDate,
  productId,
  productName,
  quantity,
});

describe("daySummary", () => {
  it("adds up the pieces and lists each Product's quantity, largest first, for that date only", () => {
    const totals = [
      total("2026-12-14", "p1", "Baguette", 12),
      total("2026-12-14", "p2", "Croissant", 40),
      total("2026-12-14", "p3", "Sourdough", 12),
      total("2026-12-15", "p2", "Croissant", 99),
    ];
    expect(daySummary(totals, "2026-12-14")).toEqual({
      pieces: 64,
      products: [
        { productId: "p2", productName: "Croissant", quantity: 40 },
        { productId: "p1", productName: "Baguette", quantity: 12 },
        { productId: "p3", productName: "Sourdough", quantity: 12 },
      ],
    });
  });

  it("is empty for a date without Orders", () => {
    expect(daySummary([], "2026-12-14")).toEqual({ pieces: 0, products: [] });
  });
});

describe("rangeTotals", () => {
  it("lays the totals out with one row per Product (by name) and one column per Delivery Date that has Orders", () => {
    const grid = rangeTotals([
      total("2026-12-14", "p2", "Croissant", 40),
      total("2026-12-14", "p1", "Baguette", 12),
      total("2026-12-16", "p2", "Croissant", 30),
    ]);
    expect(grid.dates).toEqual(["2026-12-14", "2026-12-16"]);
    expect(grid.products).toEqual([
      { productId: "p1", productName: "Baguette", quantities: [12, null] },
      { productId: "p2", productName: "Croissant", quantities: [40, 30] },
    ]);
    expect(grid.dayTotals).toEqual([52, 30]);
  });

  it("is empty when nothing is ordered", () => {
    expect(rangeTotals([])).toEqual({ dates: [], products: [], dayTotals: [] });
  });
});

describe("date labels", () => {
  it("writes a Delivery Date short for day headings", () => {
    expect(dayLabel("2026-12-14")).toBe("Mon, 14 Dec");
    expect(dayLabel("2027-01-03")).toBe("Sun, 3 Jan");
  });

  it("writes a Delivery Date in full for the detail panel", () => {
    expect(fullDate("2026-12-14")).toBe("Monday 14 December 2026");
  });
});

describe("ordersHref", () => {
  const view = { from: "2026-12-14", to: "2026-12-20", customerId: "cust-1", order: "a", totals: true };

  it("links to an Order keeping the range, the Customer filter and the totals panel", () => {
    expect(ordersHref(view, { order: "c" })).toBe(
      "/orders?from=2026-12-14&to=2026-12-20&customerId=cust-1&totals=1&order=c",
    );
  });

  it("moves the range keeping the Customer filter, and lets the first Order of the new range be selected", () => {
    expect(ordersHref(view, { ...shiftRange(view, 1), order: undefined })).toBe(
      "/orders?from=2026-12-21&to=2026-12-27&customerId=cust-1&totals=1",
    );
  });

  it("leaves out what isn't set", () => {
    expect(ordersHref({ from: "2026-12-14", to: "2026-12-20" }, { totals: false })).toBe(
      "/orders?from=2026-12-14&to=2026-12-20",
    );
  });
});
