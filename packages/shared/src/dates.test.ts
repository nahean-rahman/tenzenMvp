import { describe, expect, it } from "vitest";
import { formatDate } from "./dates";

describe("formatDate", () => {
  it("formats as 24 Nov 2026", () => {
    expect(formatDate(new Date("2026-11-24T10:00:00Z"))).toBe("24 Nov 2026");
  });
  it("is UTC-safe at day boundaries", () => {
    expect(formatDate("2026-01-01T00:00:00Z")).toBe("1 Jan 2026");
    expect(formatDate("2026-12-31T23:59:59Z")).toBe("31 Dec 2026");
  });
  it("throws on invalid input", () => {
    expect(() => formatDate("nope")).toThrow(RangeError);
  });
});
