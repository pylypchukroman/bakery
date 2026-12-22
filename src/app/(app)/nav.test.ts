import { describe, expect, it } from "vitest";
import { isActive, navItemsFor } from "./nav";

describe("header navigation", () => {
  it("shows each role the same pages as before", () => {
    const labels = (role: Parameters<typeof navItemsFor>[0]) => navItemsFor(role).map((i) => i.label);
    expect(labels("org_admin")).toEqual(["Home", "Products", "Customers", "Orders", "Settings"]);
    expect(labels("production")).toEqual(["Home", "Products", "Customers", "Orders"]);
    expect(labels("baker")).toEqual(["Home"]);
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
