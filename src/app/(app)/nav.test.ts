import { describe, expect, it } from "vitest";
import { isActive, navItemsFor } from "./nav";

describe("header navigation", () => {
  it("shows each role its pages; every role sees Production and Stock; Preps, Purchasing and Suppliers are office-only", () => {
    const labels = (role: Parameters<typeof navItemsFor>[0]) => navItemsFor(role).map((i) => i.label);
    expect(labels("org_admin")).toEqual(["Home", "Production", "Products", "Customers", "Orders", "Preps", "Stock", "Purchasing", "Suppliers", "Settings"]);
    expect(labels("production")).toEqual(["Home", "Production", "Products", "Customers", "Orders", "Preps", "Stock", "Purchasing", "Suppliers"]);
    expect(labels("baker")).toEqual(["Home", "Production", "Stock"]);
  });

  it("highlights Home only on the home page", () => {
    expect(isActive("/", "/")).toBe(true);
    expect(isActive("/orders", "/")).toBe(false);
  });

  it("highlights a section on its pages and sub-pages", () => {
    expect(isActive("/orders", "/orders")).toBe(true);
    expect(isActive("/orders/import", "/orders")).toBe(true);
    expect(isActive("/orders/abc/edit", "/orders")).toBe(true);
    expect(isActive("/ordersheet", "/orders")).toBe(false);
    expect(isActive("/products", "/orders")).toBe(false);
  });
});
