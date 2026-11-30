import { describe, expect, it } from "vitest";
import { decryptField, encryptField, last4Of } from "./bank-crypto";

describe("bank field encryption (D-25 J4)", () => {
  it("round-trips and never stores the plain text", () => {
    const enc = encryptField("1234567890123");
    expect(Buffer.from(enc).toString("utf8")).not.toContain("1234567890123");
    expect(decryptField(enc)).toBe("1234567890123");
  });

  it("uses a fresh IV per value and detects tampering", () => {
    const a = encryptField("same");
    const b = encryptField("same");
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(false);
    const t = Buffer.from(a);
    t[t.length - 1] = t[t.length - 1]! ^ 1;
    expect(() => decryptField(t)).toThrow();
  });

  it("keeps only the last four characters in clear", () => {
    expect(last4Of("0012-3456-7890")).toBe("7890");
    expect(last4Of("AB12")).toBe("AB12");
  });
});
