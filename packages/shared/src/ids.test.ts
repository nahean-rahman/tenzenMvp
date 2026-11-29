import { describe, expect, it } from "vitest";
import { ID_PREFIXES, formatPublicId, parsePublicId, publicIdSchema } from "./ids";

describe("public ids", () => {
  it("lists the twelve spec prefixes", () => {
    expect([...ID_PREFIXES]).toEqual([
      "ORD",
      "RFQ",
      "INQ",
      "QT",
      "SHP",
      "TKT",
      "DSP",
      "SUP",
      "BUY",
      "PRD",
      "INV",
      "STL",
    ]);
  });
  it("formats and parses", () => {
    expect(formatPublicId("ORD", 24018)).toBe("ORD-24018");
    expect(parsePublicId("QT-7")).toEqual({ prefix: "QT", value: 7n });
    expect(parsePublicId("XXX-1")).toBeNull();
    expect(parsePublicId("ORD-")).toBeNull();
  });
  it("validates with a prefix restriction", () => {
    expect(publicIdSchema("RFQ").safeParse("RFQ-100").success).toBe(true);
    expect(publicIdSchema("RFQ").safeParse("ORD-100").success).toBe(false);
    expect(publicIdSchema().safeParse("ORD-100").success).toBe(true);
  });
  it("rejects negative counters", () => {
    expect(() => formatPublicId("ORD", -1)).toThrow(RangeError);
  });
});
