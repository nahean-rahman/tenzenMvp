import { describe, expect, it } from "vitest";
import { isMaskedValue, jsonDiff, jsonPathLabel, jsonValueText } from "./json-diff";

describe("jsonDiff (AUD-02 before / after)", () => {
  it("flattens nested objects and classifies each field", () => {
    const rows = jsonDiff(
      { status: "scheduled", address: { city: "Dhaka", zip: "1215" }, tags: ["a"], note: "x" },
      { status: "processing", address: { city: "Dhaka" }, tags: ["a"], reference: "BEFTN-1" },
    );
    expect(rows).toEqual([
      { path: "status", kind: "changed", before: "scheduled", after: "processing" },
      { path: "address.city", kind: "unchanged", before: "Dhaka", after: "Dhaka" },
      { path: "address.zip", kind: "removed", before: "1215", after: undefined },
      { path: "tags", kind: "unchanged", before: ["a"], after: ["a"] },
      { path: "note", kind: "removed", before: "x", after: undefined },
      { path: "reference", kind: "added", before: undefined, after: "BEFTN-1" },
    ]);
  });
  it("create / delete: null side means every field is added or removed", () => {
    expect(jsonDiff(null, { a: 1 })).toEqual([
      { path: "a", kind: "added", before: undefined, after: 1 },
    ]);
    expect(jsonDiff({ a: 1 }, undefined)).toEqual([
      { path: "a", kind: "removed", before: 1, after: undefined },
    ]);
    expect(jsonDiff(null, null)).toEqual([]);
  });
  it("masked amounts are one leaf and compare by value, not key order", () => {
    const masked = { masked: true, currency: "USD" };
    expect(isMaskedValue(masked)).toBe(true);
    const rows = jsonDiff({ amount: masked }, { amount: { currency: "USD", masked: true } });
    expect(rows).toEqual([{ path: "amount", kind: "unchanged", before: masked, after: masked }]);
  });
  it("arrays of objects get indexed paths", () => {
    const rows = jsonDiff({ lines: [{ q: 1 }] }, { lines: [{ q: 2 }] });
    expect(rows).toEqual([{ path: "lines[0].q", kind: "changed", before: 1, after: 2 }]);
  });
  it("value text and path labels", () => {
    expect(jsonValueText(null)).toBe("Empty");
    expect(jsonValueText("")).toBe("Empty");
    expect(jsonValueText(undefined)).toBe("Not present");
    expect(jsonValueText(false)).toBe("false");
    expect(jsonValueText(["a", 1])).toBe('["a",1]');
    expect(jsonPathLabel("shippingAddress.city")).toBe("Shipping address › City");
    expect(jsonPathLabel("first_approved_at")).toBe("First approved at");
  });
});
