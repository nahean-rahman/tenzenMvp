// Security review M2 L-4: the data repair migration clears stored links that the http(s)-only urlSchema would refuse,
// and leaves valid links (and the rows' updated_at) alone. The migration already ran on this throwaway database; the
// test inserts bad rows afterwards and re-applies the same SQL file (every statement is idempotent).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { db } from "./_helpers";
import { category, product, supplier } from "./_catalog";
import { makeBuyerCompany } from "./_buyer";

afterAll(async () => db.$disconnect());

const SQL = readFileSync(
  resolve(import.meta.dirname, "../../packages/db/prisma/migrations/20261130130000_m2_url_scheme_repair/migration.sql"),
  "utf8",
);
const statements = SQL.replace(/--.*$/gm, "")
  .split(";")
  .map((s) => s.trim())
  .filter(Boolean);

describe("M2 L-4 URL scheme repair", () => {
  it("nulls non-http(s) websites and video URLs (live rows and open revision snapshots); keeps valid ones", async () => {
    const badSup = await supplier();
    const goodSup = await supplier();
    await db.supplierCompany.update({ where: { id: badSup.id }, data: { website: "ms-officecmd:open" } });
    await db.supplierCompany.update({ where: { id: goodSup.id }, data: { website: "https://good.example" } });
    const goodBefore = await db.supplierCompany.findUniqueOrThrow({ where: { id: goodSup.id }, select: { updatedAt: true } });
    const badBuyer = await makeBuyerCompany();
    await db.buyerCompany.update({ where: { id: badBuyer.id }, data: { website: "javascript:alert(1)" } });
    const longBuyer = await makeBuyerCompany();
    await db.buyerCompany.update({ where: { id: longBuyer.id }, data: { website: `https://x.example/${"a".repeat(2100)}` } });
    const cat = await category();
    const badProduct = await product(goodSup.id, cat.id);
    await db.product.update({ where: { id: badProduct.id }, data: { videoUrl: "data:text/html,<b>x</b>" } });
    const goodProduct = await product(goodSup.id, cat.id);
    await db.product.update({ where: { id: goodProduct.id }, data: { videoUrl: "https://video.example/v" } });
    const rev = await db.productRevision.create({
      data: {
        id: randomUUID(),
        productId: goodProduct.id,
        revisionNo: 1,
        status: "pending_review",
        snapshot: { name: "x", videoUrl: "file:///etc/passwd" },
      },
    });

    for (const s of statements) await db.$executeRawUnsafe(s);

    expect((await db.supplierCompany.findUniqueOrThrow({ where: { id: badSup.id } })).website).toBeNull();
    const good = await db.supplierCompany.findUniqueOrThrow({ where: { id: goodSup.id } });
    expect(good.website).toBe("https://good.example");
    expect(good.updatedAt).toEqual(goodBefore.updatedAt);
    expect((await db.buyerCompany.findUniqueOrThrow({ where: { id: badBuyer.id } })).website).toBeNull();
    expect((await db.buyerCompany.findUniqueOrThrow({ where: { id: longBuyer.id } })).website).toBeNull();
    expect((await db.product.findUniqueOrThrow({ where: { id: badProduct.id } })).videoUrl).toBeNull();
    expect((await db.product.findUniqueOrThrow({ where: { id: goodProduct.id } })).videoUrl).toBe("https://video.example/v");
    const snap = (await db.productRevision.findUniqueOrThrow({ where: { id: rev.id } })).snapshot as Record<string, unknown>;
    expect(snap).toEqual({ name: "x", videoUrl: null });
  });
});
