import { describe, expect, it } from "vitest";
import { cn } from "./utils";

describe("cn", () => {
  it("keeps a text colour next to the density type sizes", () => {
    expect(cn("text-primary-foreground text-control")).toBe("text-primary-foreground text-control");
    expect(cn("text-foreground text-quantity")).toBe("text-foreground text-quantity");
  });

  it("lets a later type size override an earlier one", () => {
    expect(cn("text-control", "text-sm")).toBe("text-sm");
  });
});
