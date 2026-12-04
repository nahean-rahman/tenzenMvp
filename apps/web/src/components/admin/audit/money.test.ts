import { describe, expect, it } from "vitest";
import { auditMoneyText } from "./money";

describe("WF-074 audit money fields", () => {
  it("formats a minor-unit field with the entry currency", () => {
    expect(auditMoneyText({ grossMinor: 1050000, currency: "USD" }, "grossMinor", 1050000)).toBe("$10,500.00");
  });
  it("uses the currency of the nested object first", () => {
    const blob = { currency: "USD", lines: [{ amountMinor: 12345, currency: "BDT" }] };
    expect(auditMoneyText(blob, "lines[0].amountMinor", 12345)).toBe("BDT 123.45");
  });
  it("uses the currency a field names over the row currency", () => {
    expect(auditMoneyText({ currency: "BDT", netUsdMinor: 9000 }, "netUsdMinor", 9000)).toBe("$90.00");
  });
  it("leaves fields without a currency or that are not amounts raw", () => {
    expect(auditMoneyText({ grossMinor: 100 }, "grossMinor", 100)).toBeNull();
    expect(auditMoneyText({ quantity: 5, currency: "USD" }, "quantity", 5)).toBeNull();
    expect(auditMoneyText({ grossMinor: { masked: true }, currency: "USD" }, "grossMinor", { masked: true })).toBeNull();
    expect(auditMoneyText({ grossMinor: 1, currency: "EUR" }, "grossMinor", 1)).toBeNull();
  });
});
