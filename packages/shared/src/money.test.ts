import { describe, expect, it } from "vitest";
import { formatMoney, moneySchema, toMinor } from "./money";

describe("money", () => {
  it("defaults to USD", () => {
    expect(formatMoney({ amountMinor: 123450 })).toBe("$1,234.50");
  });
  it("formats BDT and negatives and zero", () => {
    expect(formatMoney({ amountMinor: 5, currency: "BDT" })).toBe("BDT 0.05");
    expect(formatMoney({ amountMinor: -100000, currency: "USD" })).toBe("-$1,000.00");
    expect(formatMoney({ amountMinor: 0n })).toBe("$0.00");
  });
  it("converts major to minor without float drift", () => {
    expect(toMinor("12.34")).toBe(1234n);
    expect(toMinor(0.1 + 0.2)).toBe(30n);
    expect(toMinor("5")).toBe(500n);
    expect(toMinor("-1.5")).toBe(-150n);
    expect(() => toMinor("abc")).toThrow(RangeError);
  });
  it("schema defaults currency and rejects unsupported", () => {
    expect(moneySchema.parse({ amountMinor: 100 })).toEqual({ amountMinor: 100n, currency: "USD" });
    expect(moneySchema.safeParse({ amountMinor: 1, currency: "EUR" }).success).toBe(false);
    expect(moneySchema.safeParse({ amountMinor: 1.5 }).success).toBe(false);
  });
});
