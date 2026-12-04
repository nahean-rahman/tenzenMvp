// T5-09 unit tests for the pure finance helpers: USD conversion at an order's stored rate (PAY-09), the export date
// range rule (STL-10 / SFIN-05: inclusive UTC days, at most 366), and the XLSX writer (STL-10 `format=xlsx`).
import { inflateRawSync } from "node:zlib";
import { Prisma } from "@tenzen/db";
import { describe, expect, it } from "vitest";
import { type ApiError } from "../../http/errors";
import { toUsdMinor } from "./payments";
import { xlsx } from "./reports";
import { exportRange } from "./supplier-finance";

describe("toUsdMinor (PAY-09 amountUsd at orders.fx_rate_to_usd)", () => {
  it("rounds half away from zero on exact decimals", () => {
    expect(toUsdMinor(12_250_000n, new Prisma.Decimal("0.00816327"))).toBe(100_000n);
    expect(toUsdMinor(1n, new Prisma.Decimal("0.5"))).toBe(1n); // 0.5 → 1
    expect(toUsdMinor(1n, new Prisma.Decimal("0.49999999"))).toBe(0n);
    expect(toUsdMinor(1_000n, new Prisma.Decimal("1"))).toBe(1_000n);
    expect(toUsdMinor(0n, new Prisma.Decimal("0.01"))).toBe(0n);
  });
});

describe("exportRange (366-day cap, inclusive UTC days)", () => {
  const fails = (from: string, to: string) => {
    try {
      exportRange(from, to);
    } catch (e) {
      return (e as ApiError).code;
    }
    return null;
  };
  it("accepts one day and exactly 366 days; refuses 367 days and a reversed range (422)", () => {
    expect(exportRange("2026-11-24", "2026-11-24")).toEqual({ gte: new Date("2026-11-24T00:00:00Z"), lt: new Date("2026-11-25T00:00:00Z") });
    expect(fails("2026-01-01", "2027-01-01")).toBeNull(); // 366 days inclusive
    expect(fails("2026-01-01", "2027-01-02")).toBe("VALIDATION_FAILED");
    expect(fails("2026-11-25", "2026-11-24")).toBe("VALIDATION_FAILED");
  });
});

/** Reads the STORED (or deflated) entries of a zip produced by buildZip. */
function unzip(buf: Buffer): Map<string, string> {
  const out = new Map<string, string>();
  let o = 0;
  while (buf.readUInt32LE(o) === 0x04034b50) {
    const method = buf.readUInt16LE(o + 8);
    const size = buf.readUInt32LE(o + 18);
    const nameLen = buf.readUInt16LE(o + 26);
    const extra = buf.readUInt16LE(o + 28);
    const name = buf.subarray(o + 30, o + 30 + nameLen).toString("utf8");
    const data = buf.subarray(o + 30 + nameLen + extra, o + 30 + nameLen + extra + size);
    out.set(name, (method === 0 ? data : inflateRawSync(data)).toString("utf8"));
    o += 30 + nameLen + extra + size;
  }
  return out;
}

describe("xlsx (STL-10 format=xlsx)", () => {
  it("writes a one-sheet workbook with inline strings, escaped XML and column letters past Z", async () => {
    const header = Array.from({ length: 28 }, (_, i) => `c${i}`);
    const buf = await xlsx([header, ["=SUM(A1)", "<b>&\"x\"", "ok"]], "settlements");
    expect(buf.subarray(0, 2).toString()).toBe("PK");
    const files = unzip(buf);
    expect([...files.keys()]).toEqual(["[Content_Types].xml", "_rels/.rels", "xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/worksheets/sheet1.xml"]);
    const sheet = files.get("xl/worksheets/sheet1.xml")!;
    expect(sheet).toContain('<c r="AB1" t="inlineStr">');
    expect(sheet).toContain("&lt;b&gt;&amp;&quot;x&quot;");
    expect(sheet).not.toContain("<f>"); // never a formula
    expect(files.get("xl/workbook.xml")).toContain('name="settlements"');
  });
});
