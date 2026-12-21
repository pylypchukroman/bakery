import { describe, expect, it, vi } from "vitest";
import { exampleBakery, exampleSheet } from "../../../tests/support/example-sheets";
import { importOrderSheet, listImports, listOrders } from ".";

// The one test that needs a fault: the database fails while the import is
// part-way through writing Orders. Simulated by failing the 200th Order write.
const fault = vi.hoisted(() => ({ failAt: Infinity, writes: 0 }));
vi.mock("./write", async (actual) => {
  const real = await actual<typeof import("./write")>();
  return {
    ...real,
    writeOrder: async (...args: Parameters<typeof real.writeOrder>) => {
      if (++fault.writes === fault.failAt) throw new Error("connection lost");
      return real.writeOrder(...args);
    },
  };
});

describe("Order Sheet import: failure part-way", () => {
  it("leaves the database unchanged", async () => {
    const b = await exampleBakery();
    const sheet = exampleSheet("orders-example.xlsx");
    fault.writes = 0;
    fault.failAt = 200;

    await expect(importOrderSheet(b.production, sheet)).rejects.toThrow("connection lost");

    expect(fault.writes).toBe(200);
    expect(await listOrders(b.production, { from: "2026-01-01", to: "2027-12-31" })).toEqual([]);
    expect(await listImports(b.production)).toEqual([]);
    fault.failAt = Infinity;
    expect(await importOrderSheet(b.production, sheet)).toMatchObject({ created: 358 });
  });
});
