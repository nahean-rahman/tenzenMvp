// T4-16 / T4-17 pure rules: BR-ORD-37 catalog unit price (proposed default, B-93) and the ORD-12 zip writer.
import { crc32 } from "node:zlib";
import { describe, expect, it } from "vitest";
import { catalogUnitPrice } from "./buyer-orders";
import { buildZip, zipChunks } from "./order-documents";

const tiers = [
  { minQty: 100, unitPrice: { amountMinor: 400, currency: "USD" } },
  { minQty: 50, unitPrice: { amountMinor: 500, currency: "USD" } },
  { minQty: 1000, unitPrice: { amountMinor: 300, currency: "USD" } },
];

describe("BR-ORD-37 catalogUnitPrice", () => {
  it("tiered: the highest minQty ≤ quantity; below the first tier, the first tier (tiers in any stored order)", () => {
    const p = { currency: "USD", priceType: "tiered", priceMinMinor: null, priceTiers: tiers };
    expect(catalogUnitPrice(p, 10)).toEqual({ minor: 500n, currency: "USD" });
    expect(catalogUnitPrice(p, 50)).toEqual({ minor: 500n, currency: "USD" });
    expect(catalogUnitPrice(p, 999)).toEqual({ minor: 400n, currency: "USD" });
    expect(catalogUnitPrice(p, 1000)).toEqual({ minor: 300n, currency: "USD" });
  });
  it("fixed as is, range at its lower bound, no price → null; empty tiers → null", () => {
    expect(catalogUnitPrice({ currency: "BDT", priceType: "fixed", priceMinMinor: 1200n, priceTiers: null }, 5)).toEqual({ minor: 1200n, currency: "BDT" });
    expect(catalogUnitPrice({ currency: "USD", priceType: "range", priceMinMinor: 250n, priceTiers: null }, 5)).toEqual({ minor: 250n, currency: "USD" });
    expect(catalogUnitPrice({ currency: "USD", priceType: "range", priceMinMinor: null, priceTiers: null }, 5)).toBeNull();
    expect(catalogUnitPrice({ currency: "USD", priceType: "tiered", priceMinMinor: null, priceTiers: [] }, 5)).toBeNull();
  });
});

describe("ORD-12 zip writer (stored entries, streamed; security M4 M-1)", () => {
  it("writes a readable archive: names, sizes, CRCs and stored contents in the central directory", async () => {
    const at = new Date("2026-12-02T10:20:30Z");
    const zip = await buildZip([
      { name: "pi-1-proforma.pdf", data: new TextEncoder().encode("first"), at },
      { name: "bl-1-bill of lading.pdf", data: new TextEncoder().encode("second file"), at },
    ]);
    const eocd = zip.length - 22;
    expect(zip.readUInt32LE(eocd)).toBe(0x06054b50);
    expect(zip.readUInt16LE(eocd + 10)).toBe(2);
    let p = zip.readUInt32LE(eocd + 16);
    const names: string[] = [];
    const bodies: string[] = [];
    for (let i = 0; i < 2; i++) {
      expect(zip.readUInt16LE(p + 10)).toBe(0); // stored
      const csize = zip.readUInt32LE(p + 20);
      expect(zip.readUInt32LE(p + 24)).toBe(csize);
      const nameLen = zip.readUInt16LE(p + 28);
      const local = zip.readUInt32LE(p + 42);
      names.push(zip.subarray(p + 46, p + 46 + nameLen).toString());
      const start = local + 30 + zip.readUInt16LE(local + 26);
      const body = zip.subarray(start, start + csize);
      expect(zip.readUInt32LE(p + 16)).toBe(crc32(body) >>> 0);
      bodies.push(body.toString());
      p += 46 + nameLen;
    }
    expect(names).toEqual(["pi-1-proforma.pdf", "bl-1-bill of lading.pdf"]);
    expect(bodies).toEqual(["first", "second file"]);
  });

  it("streams: pulls one entry at a time, only as the consumer reads", async () => {
    const pulled: number[] = [];
    async function* entries() {
      for (let i = 0; i < 3; i++) {
        pulled.push(i);
        yield { name: `f-${i}.pdf`, data: new Uint8Array([i]), at: new Date("2026-12-02T00:00:00Z") };
      }
    }
    const it = zipChunks(entries());
    await it.next(); // first header
    expect(pulled).toEqual([0]);
    const rest: Buffer[] = [];
    for await (const c of it) rest.push(c);
    expect(pulled).toEqual([0, 1, 2]);
  });
});
