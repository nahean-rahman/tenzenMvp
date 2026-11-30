import { describe, expect, it } from "vitest";
import { safeNext } from "@/lib/safe-next";
import {
  RESUME_MARKER_TTL_MS,
  encodeResume,
  markResumeIntent,
  parseResume,
  resumeNext,
  signInForResume,
  takeResumeIntent,
  withoutResume,
} from "./resume";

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

describe("one-time resume marker for writes (security review M2 L-5)", () => {
  const memory = () => {
    const m = new Map<string, string>();
    return {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
      size: () => m.size,
    };
  };

  it("a crafted link without this tab's marker does not run the save", () => {
    expect(takeResumeIntent("save.PRD-5201", memory())).toBe(false);
    expect(takeResumeIntent("save.PRD-5201", null)).toBe(false);
  });

  it("the marker set when the sign-in prompt was built is taken exactly once", () => {
    const s = memory();
    markResumeIntent("save.PRD-5201", s, 1_000);
    expect(takeResumeIntent("save.PRD-5201", s, 2_000)).toBe(true);
    expect(takeResumeIntent("save.PRD-5201", s, 2_000)).toBe(false);
    expect(s.size()).toBe(0);
  });

  it("a marker for another action, a stale marker or a garbled one does not count (and is cleared)", () => {
    const s = memory();
    markResumeIntent("save.PRD-5201", s, 0);
    expect(takeResumeIntent("save.PRD-9999", s, 1)).toBe(false);
    expect(s.size()).toBe(0);
    markResumeIntent("save.PRD-5201", s, 0);
    expect(takeResumeIntent("save.PRD-5201", s, RESUME_MARKER_TTL_MS + 1)).toBe(false);
    s.setItem("tenzen.resume-marker", "{not json");
    expect(takeResumeIntent("save.PRD-5201", s, 1)).toBe(false);
    markResumeIntent("save.PRD-5201", s, 10);
    expect(takeResumeIntent("save.PRD-5201", s, 5)).toBe(false); // clock went backwards
  });

  it("a throwing storage never breaks the page", () => {
    const broken = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
      removeItem: () => undefined,
    };
    expect(() => markResumeIntent("save.PRD-5201", broken)).not.toThrow();
    expect(takeResumeIntent("save.PRD-5201", broken)).toBe(false);
  });
});
