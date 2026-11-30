import { describe, expect, it } from "vitest";
import { safeNext } from "@/lib/safe-next";
import { encodeResume, parseResume, resumeNext, signInForResume, withoutResume } from "./resume";

describe("BR-AUTH-16 resume parameter", () => {
  it("round-trips inquiry, quote and save actions", () => {
    const cases = [
      { action: "inquiry", supplierId: "SUP-1001", productId: "PRD-5201", quote: false },
      { action: "inquiry", supplierId: "SUP-1001", productId: null, quote: false },
      { action: "inquiry", supplierId: "SUP-1001", productId: "PRD-5201", quote: true },
      { action: "save", itemId: "PRD-5201" },
    ] as const;
    for (const c of cases) expect(parseResume(encodeResume(c))).toEqual(c);
    expect(encodeResume(cases[0])).toBe("inquiry.SUP-1001.PRD-5201");
  });
  it("ignores malformed or foreign values", () => {
    for (const bad of [
      null,
      "",
      "inquiry",
      "inquiry.PRD-5201",
      "inquiry.SUP-1001.SUP-1002",
      "inquiry.SUP-1001.PRD-5201.x",
      "save.ORD-1",
      "delete.SUP-1001",
      `inquiry.SUP-${"9".repeat(80)}`,
    ]) {
      expect(parseResume(bad)).toBeNull();
    }
  });
  it("builds a same-origin next that safeNext accepts and drops an older resume", () => {
    const next = resumeNext("/p/jute-bag-PRD-5201", "?currency=BDT&resume=save.PRD-1", {
      action: "inquiry",
      supplierId: "SUP-1001",
      productId: "PRD-5201",
      quote: false,
    });
    expect(next).toBe("/p/jute-bag-PRD-5201?currency=BDT&resume=inquiry.SUP-1001.PRD-5201");
    expect(safeNext(next)).toBe(next);
    const href = signInForResume("/p/jute-bag-PRD-5201", "", {
      action: "save",
      itemId: "PRD-5201",
    });
    expect(href).toBe(
      `/auth/sign-in?next=${encodeURIComponent("/p/jute-bag-PRD-5201?resume=save.PRD-5201")}`,
    );
  });
  it("strips resume and keeps the rest", () => {
    expect(withoutResume("/p/x-PRD-1", "?resume=save.PRD-1&currency=BDT", "#reviews")).toBe(
      "/p/x-PRD-1?currency=BDT#reviews",
    );
    expect(withoutResume("/p/x-PRD-1", "?resume=save.PRD-1")).toBe("/p/x-PRD-1");
  });
});
