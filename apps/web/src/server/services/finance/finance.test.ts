// T5-09 unit tests for the pure finance helpers: USD conversion at an order's stored rate (PAY-09), the export date
// range rule (STL-10 / SFIN-05: inclusive UTC days, at most 366), and the XLSX writer (STL-10 `format=xlsx`).
import { crc32, inflateRawSync } from "node:zlib";
import { Prisma } from "@tenzen/db";
import { describe, expect, it } from "vitest";
import { type ApiError } from "../../http/errors";
import { toUsdMinor } from "./payments";
import { xlsx, xlsxChunks } from "./reports";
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

/**
 * Reads a zip through its central directory (T6-22: the XLSX is now streamed with data descriptors, so the local
 * headers carry no sizes; reading them as before would see empty entries). Checks CRC-32 and size of every entry.
 */
function unzip(buf: Buffer): Map<string, string> {
  const out = new Map<string, string>();
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let p = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < buf.readUInt16LE(eocd + 10); i++) {
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + csize);
    const data = method === 0 ? raw : inflateRawSync(raw);
    expect([data.length, crc32(data) >>> 0]).toEqual([size, crc]);
    out.set(name, data.toString("utf8"));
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

  it("streams (T6-22): the same sheet whatever the batching; every entry deflated with a data descriptor", async () => {
    const rows = [["h1", "h2"], ...Array.from({ length: 7 }, (_, i) => [`r${i}`, `v<${i}>`])];
    const collect = async (batches: string[][][]) => {
      const parts: Buffer[] = [];
      for await (const c of xlsxChunks(batches, "clearances")) parts.push(c);
      return Buffer.concat(parts);
    };
    const whole = await collect([rows]);
    const paged = await collect([rows.slice(0, 1), [], rows.slice(1, 3), rows.slice(3)]);
    const sheet = unzip(whole).get("xl/worksheets/sheet1.xml")!;
    expect(unzip(paged).get("xl/worksheets/sheet1.xml")).toBe(sheet);
    expect(sheet).toBe(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>` +
        rows
          .map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => `<c r="${"AB"[ci]}${ri + 1}" t="inlineStr"><is><t xml:space="preserve">${v.replace("<", "&lt;").replace(">", "&gt;")}</t></is></c>`).join("")}</row>`)
          .join("") +
        `</sheetData></worksheet>`,
    );
    // Local headers: bit 3 (data descriptor) + bit 11 (UTF-8), deflate, CRC and sizes zero (they follow the data).
    expect(whole.readUInt16LE(6)).toBe(0x0808);
    expect(whole.readUInt16LE(8)).toBe(8);
    expect([whole.readUInt32LE(14), whole.readUInt32LE(18), whole.readUInt32LE(22)]).toEqual([0, 0, 0]);
  });
});
