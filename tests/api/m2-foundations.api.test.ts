// M2 T2-09 backend foundations on a real database:
// - BR-DISC-05 / ADR-006 §9: the Prisma, SQL and row forms of the public-visibility predicate agree over the seed plus
//   a fixture matrix (suspended, unverified, pending, archived, revision-pending, deleted, hidden parent, hidden
//   child, archived category), and UPL-09 delegates to it (CTO decision D11a).
// - BR-DISC-01 / FX-01: the SQL price filter and price sort agree with the shared FxTable conversion.
// - D10: seeded export markets are region codes; the data migration maps ISO / label values.
// - ADR-007 §8: release switches ignore feature_flags overrides; rows of the removed M3/M4 switches are ignored (CFG-01).
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Prisma, type PrismaClient } from "@tenzen/db";
import { EXPORT_MARKET_CODES, FxTable, priceRangeMatches, type Currency } from "@tenzen/shared";
import {
  isCategoryPublic,
  isProductPublic,
  isSupplierListable,
  isSupplierProfileReachable,
  listableSupplierSql,
  listableSupplierWhere,
  loadVisibility,
  publicCategorySql,
  publicCategoryWhere,
  publicProductSql,
  publicProductWhere,
  reachableSupplierSql,
  reachableSupplierWhere,
  type VisibilityContext,
} from "../../apps/web/src/server/catalog/visibility";
import {
  convertedMinPriceSql,
  loadFxTable,
  priceFilterSql,
} from "../../apps/web/src/server/catalog/fx";
import { servingUrls } from "../../apps/web/src/server/services/uploads";
import { POST as createIntent } from "../../apps/web/src/app/api/v1/uploads/route";
import { POST as complete } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/complete/route";
import { PUT as localPut } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/local-content/route";
import { GET as publicFile } from "../../apps/web/src/app/api/v1/files/[uploadId]/route";
import { GET as config } from "../../apps/web/src/app/api/v1/config/route";
import { call, createSupplier, createUser, db, json, uniqueEmail, type Jar } from "./_helpers";
import {
  NOTIFICATION_TEMPLATES,
  dispatchNotification,
  flushNotificationEmails,
} from "../../apps/web/src/server/notify/registry";
import { PNG } from "./_images";
import { withFlag } from "./_products";
import { resetFlagCache } from "../../apps/web/src/server/flags";
import { makeCategory } from "./_supplier";
import { isolatedDatabase, runSeed } from "./db/_helpers";

const ROOT = resolve(import.meta.dirname, "..", "..");

afterAll(async () => db.$disconnect());

// ---- fixture helpers (fictional data) ---------------------------------------------------------------------------

async function supplier(
  client: PrismaClient,
  over: {
    status?: "pending" | "active" | "suspended";
    level?: "unverified" | "verified" | "audited";
    deleted?: boolean;
  } = {},
) {
  const tag = randomUUID().slice(0, 8);
  return client.supplierCompany.create({
    data: {
      id: randomUUID(),
      legalName: `Vis ${tag} Ltd (fictional)`,
      slug: `vis-${tag}`,
      companyType: "manufacturer",
      status: over.status ?? "active",
      verificationLevel: over.level ?? "verified",
      deletedAt: over.deleted ? new Date() : null,
    },
  });
}

async function category(
  client: PrismaClient,
  over: {
    parentId?: string;
    visibility?: "public" | "hidden";
    status?: "active" | "archived";
  } = {},
) {
  const slug = `vis-cat-${randomUUID().slice(0, 8)}`;
  return client.category.create({
    data: {
      id: randomUUID(),
      name: `Category ${slug}`,
      slug,
      status: over.status ?? "active",
      visibility: over.visibility ?? "public",
      parentId: over.parentId ?? null,
      archivedAt: over.status === "archived" ? new Date() : null,
    },
  });
}

async function product(
  client: PrismaClient,
  supplierId: string,
  categoryId: string,
  over: {
    status?: "draft" | "pending_review" | "approved" | "archived";
    deleted?: boolean;
    currency?: Currency;
    min?: bigint | null;
    max?: bigint | null;
  } = {},
) {
  const status = over.status ?? "approved";
  return client.product.create({
    data: {
      id: randomUUID(),
      supplierId,
      categoryId,
      name: "Fictional visibility tote",
      slug: `vis-${randomUUID().slice(0, 8)}`,
      moq: 100,
      unit: "pcs",
      status,
      archivedAt: status === "archived" ? new Date() : null,
      archivedFromStatus: status === "archived" ? "approved" : null,
      deletedAt: over.deleted ? new Date() : null,
      currency: over.currency ?? "USD",
      priceMinMinor: over.min === undefined ? 250n : over.min,
      priceMaxMinor: over.max === undefined ? 400n : over.max,
    },
  });
}

// ---- 1. the three forms agree on the seed + fixture matrix ------------------------------------------------------

describe("BR-DISC-05 one predicate, three forms (ADR-006 §9), on the seeded catalog", () => {
  let iso: PrismaClient;
  let drop: () => Promise<void>;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    const d = await isolatedDatabase("m2vis");
    iso = d.db;
    drop = d.drop;
    runSeed(d.url);
    const live = await supplier(iso);
    const root = await category(iso);
    const child = await category(iso, { parentId: root.id });
    const hiddenParent = await category(iso, { visibility: "hidden" });
    const underHidden = await category(iso, { parentId: hiddenParent.id });
    const hiddenChild = await category(iso, { parentId: root.id, visibility: "hidden" });
    const archivedCat = await category(iso, { status: "archived" });
    const suspended = await supplier(iso, { status: "suspended" });
    const unverifiedActive = await supplier(iso, { level: "unverified" });
    const pendingSupplier = await supplier(iso, { status: "pending", level: "unverified" });
    const deletedSupplier = await supplier(iso, { deleted: true });
    ids.public = (await product(iso, live.id, child.id)).id;
    ids.rootPublic = (await product(iso, live.id, root.id)).id;
    ids.suspended = (await product(iso, suspended.id, child.id)).id;
    ids.unverified = (await product(iso, unverifiedActive.id, child.id)).id;
    ids.pendingSupplier = (await product(iso, pendingSupplier.id, child.id)).id;
    ids.deletedSupplier = (await product(iso, deletedSupplier.id, child.id)).id;
    ids.pendingReview = (await product(iso, live.id, child.id, { status: "pending_review" })).id;
    ids.draft = (await product(iso, live.id, child.id, { status: "draft" })).id;
    ids.archived = (await product(iso, live.id, child.id, { status: "archived" })).id;
    ids.deleted = (await product(iso, live.id, child.id, { deleted: true })).id;
    ids.hiddenParent = (await product(iso, live.id, underHidden.id)).id;
    ids.hiddenChild = (await product(iso, live.id, hiddenChild.id)).id;
    ids.archivedCategory = (await product(iso, live.id, archivedCat.id)).id;
    // BR-PRD-03: an approved product with an open revision stays public with its live row.
    const revised = await product(iso, live.id, child.id);
    ids.revisionPending = revised.id;
    await iso.productRevision.create({
      data: {
        id: randomUUID(),
        productId: revised.id,
        revisionNo: 2,
        snapshot: { name: "Changed" },
        status: "pending_review",
      },
    });
    ids.suspendedSupplier = suspended.id;
    ids.unverifiedSupplier = unverifiedActive.id;
    ids.pendingSupplierId = pendingSupplier.id;
    ids.deletedSupplierId = deletedSupplier.id;
    ids.liveSupplier = live.id;
    ids.underHiddenCat = underHidden.id;
    ids.hiddenChildCat = hiddenChild.id;
    ids.childCat = child.id;
  }, 180_000);

  afterAll(async () => {
    await iso?.$disconnect();
    await drop?.();
  });

  it("products: Prisma where = SQL fragment = row check, with the expected outcome per fixture", async () => {
    const ctx = await loadVisibility(iso);
    const viaPrisma = (
      await iso.product.findMany({ where: publicProductWhere(ctx), select: { id: true } })
    )
      .map((r) => r.id)
      .sort();
    const viaSql = (
      await iso.$queryRaw<
        { id: string }[]
      >`SELECT p.id FROM products p WHERE ${publicProductSql(ctx, "p")}`
    )
      .map((r) => r.id)
      .sort();
    const all = await iso.product.findMany({
      select: {
        id: true,
        status: true,
        archivedAt: true,
        deletedAt: true,
        categoryId: true,
        supplier: { select: { status: true, verificationLevel: true, deletedAt: true } },
      },
    });
    const viaRow = all
      .filter((p) => isProductPublic(p, p.supplier, ctx))
      .map((p) => p.id)
      .sort();
    expect(viaSql).toEqual(viaPrisma);
    expect(viaRow).toEqual(viaPrisma);

    const visible = new Set(viaPrisma);
    for (const k of ["public", "rootPublic", "revisionPending"])
      expect(visible.has(ids[k]!), k).toBe(true);
    for (const k of [
      "suspended",
      "unverified",
      "pendingSupplier",
      "deletedSupplier",
      "pendingReview",
      "draft",
      "archived",
      "deleted",
      "hiddenParent",
      "hiddenChild",
      "archivedCategory",
    ])
      expect(visible.has(ids[k]!), k).toBe(false);

    // Seed: the D8 catalogue is public; SUP-1014 (pending, Unverified) has no public product.
    const seeded = await iso.product.findMany({
      where: { id: { in: viaPrisma } },
      select: { publicId: true, supplier: { select: { publicId: true } } },
    });
    const fixtureIds = new Set(Object.values(ids));
    const seededPublic = await iso.product.count({
      where: { id: { in: viaPrisma.filter((id) => !fixtureIds.has(id)) } },
    });
    expect(seededPublic).toBeGreaterThanOrEqual(36); // scope D8: 36 or more live products
    expect(seeded.map((p) => p.publicId)).toEqual(expect.arrayContaining(["PRD-5101", "PRD-5201"]));
    expect(seeded.some((p) => p.supplier.publicId === "SUP-1014")).toBe(false);
  });

  it("suppliers: listable and reachable forms agree", async () => {
    const all = await iso.supplierCompany.findMany({
      select: { id: true, status: true, verificationLevel: true, deletedAt: true },
    });
    const listPrisma = (
      await iso.supplierCompany.findMany({ where: listableSupplierWhere, select: { id: true } })
    )
      .map((r) => r.id)
      .sort();
    const listSql = (
      await iso.$queryRaw<
        { id: string }[]
      >`SELECT s.id FROM supplier_companies s WHERE ${listableSupplierSql("s")}`
    )
      .map((r) => r.id)
      .sort();
    expect(listSql).toEqual(listPrisma);
    expect(
      all
        .filter(isSupplierListable)
        .map((s) => s.id)
        .sort(),
    ).toEqual(listPrisma);

    const reachPrisma = (
      await iso.supplierCompany.findMany({ where: reachableSupplierWhere, select: { id: true } })
    )
      .map((r) => r.id)
      .sort();
    const reachSql = (
      await iso.$queryRaw<
        { id: string }[]
      >`SELECT s.id FROM supplier_companies s WHERE ${reachableSupplierSql("s")}`
    )
      .map((r) => r.id)
      .sort();
    expect(reachSql).toEqual(reachPrisma);
    expect(
      all
        .filter(isSupplierProfileReachable)
        .map((s) => s.id)
        .sort(),
    ).toEqual(reachPrisma);

    const listable = new Set(listPrisma);
    const reachable = new Set(reachPrisma);
    expect(listable.has(ids.liveSupplier!)).toBe(true);
    expect(listable.has(ids.unverifiedSupplier!)).toBe(false);
    expect(reachable.has(ids.unverifiedSupplier!)).toBe(true); // grey notice (BR-VER-15)
    expect(reachable.has(ids.pendingSupplierId!)).toBe(true);
    expect(reachable.has(ids.suspendedSupplier!)).toBe(false); // 404 (BR-SUP-02)
    expect(reachable.has(ids.deletedSupplierId!)).toBe(false);
  });

  it("categories: every ancestor counts (BR-CAT-06 off-behaviour)", async () => {
    const ctx: VisibilityContext = await loadVisibility(iso);
    const all = await iso.category.findMany({
      select: { id: true, parentId: true, status: true, visibility: true },
    });
    const byId = new Map(all.map((c) => [c.id, c]));
    const viaPrisma = (
      await iso.category.findMany({ where: publicCategoryWhere(ctx), select: { id: true } })
    )
      .map((r) => r.id)
      .sort();
    const viaSql = (
      await iso.$queryRaw<
        { id: string }[]
      >`SELECT c.id FROM categories c WHERE ${publicCategorySql(ctx, "c")}`
    )
      .map((r) => r.id)
      .sort();
    expect(viaSql).toEqual(viaPrisma);
    expect(
      all
        .filter((c) => isCategoryPublic(c.id, byId))
        .map((c) => c.id)
        .sort(),
    ).toEqual(viaPrisma);
    expect(viaPrisma).toContain(ids.childCat);
    expect(viaPrisma).not.toContain(ids.underHiddenCat);
    expect(viaPrisma).not.toContain(ids.hiddenChildCat);
  });

  it("BR-DISC-01: SQL price filter and price sort agree with the shared conversion, in both display currencies", async () => {
    const fx = await loadFxTable(iso);
    expect(fx.rate("USD", "BDT")?.rate).toBe("122.50000000"); // latest seeded display rate
    const live = await supplier(iso);
    const cat = await category(iso);
    // Edge prices around the conversion rounding, in both stored currencies.
    for (const [currency, min, max] of [
      ["BDT", 24500n, 36750n],
      ["BDT", 30562n, 30563n],
      ["USD", 249n, 251n],
      ["USD", 0n, null],
      ["USD", null, null],
    ] as const)
      await product(iso, live.id, cat.id, { currency, min, max });
    const ctx = await loadVisibility(iso);
    const rows = await iso.product.findMany({
      where: publicProductWhere(ctx),
      select: { id: true, currency: true, priceMinMinor: true, priceMaxMinor: true },
    });
    const filters: { min?: bigint; max?: bigint }[] = [
      { min: 250n },
      { max: 250n },
      { min: 200n, max: 300n },
      { min: 30563n },
      { min: 0n },
      { max: 0n },
    ];
    for (const display of ["USD", "BDT"] as const) {
      for (const f of filters) {
        const sqlIds = (
          await iso.$queryRaw<
            { id: string }[]
          >`SELECT p.id FROM products p WHERE ${publicProductSql(ctx)} AND ${priceFilterSql(fx, f, display)}`
        )
          .map((r) => r.id)
          .sort();
        const memIds = rows
          .filter((p) =>
            priceRangeMatches(
              fx,
              {
                currency: p.currency.trim() as Currency,
                minMinor: p.priceMinMinor,
                maxMinor: p.priceMaxMinor,
              },
              f,
              display,
            ),
          )
          .map((p) => p.id)
          .sort();
        expect(
          sqlIds,
          `${display} ${JSON.stringify(f, (_, v) => (typeof v === "bigint" ? String(v) : v))}`,
        ).toEqual(memIds);
      }
      const sorted = await iso.$queryRaw<{ id: string; converted: bigint | null }[]>`
        SELECT p.id, ${convertedMinPriceSql(fx, display)} AS converted FROM products p WHERE ${publicProductSql(ctx)}`;
      const byId = new Map(rows.map((r) => [r.id, r]));
      for (const s of sorted) {
        const r = byId.get(s.id)!;
        const expected =
          r.priceMinMinor === null
            ? null
            : fx.convert(r.priceMinMinor, r.currency.trim() as Currency, display);
        expect(s.converted === null ? null : BigInt(s.converted), s.id).toBe(expected);
      }
    }
    expect(priceFilterSql(fx, {}, "USD")).toEqual(Prisma.sql`TRUE`);
    expect(priceFilterSql(new FxTable([]), { min: 1n }, "USD").sql).not.toContain("'BDT'");
  });

  it("D10: seeded export markets are region codes and every region is used", async () => {
    const used = new Set<string>();
    for (const r of [
      ...(await iso.supplierCompany.findMany({ select: { exportMarkets: true } })),
      ...(await iso.product.findMany({ select: { exportMarkets: true } })),
    ])
      for (const m of r.exportMarkets) used.add(m);
    for (const m of used) expect(EXPORT_MARKET_CODES as readonly string[], m).toContain(m);
    expect([...used].sort()).toEqual([...EXPORT_MARKET_CODES].sort());
  });

  it("D10: the data migration maps stored ISO codes and labels to region codes (idempotent)", async () => {
    const s = await supplier(iso);
    await iso.supplierCompany.update({
      where: { id: s.id },
      data: { exportMarkets: ["DE", "USA", "India", "Middle East", "GB", "fr", "ME"] },
    });
    const cat = await category(iso);
    const p = await product(iso, s.id, cat.id);
    await iso.product.update({
      where: { id: p.id },
      data: { exportMarkets: ["AE", "Japan", "CN", "US", "us"] },
    });
    const rev = await iso.productRevision.create({
      data: {
        id: randomUUID(),
        productId: p.id,
        revisionNo: 2,
        snapshot: { name: "x", exportMarkets: ["CA", "AU", "NL"] },
        status: "pending_review",
      },
    });
    const imp = await iso.productImport.create({
      data: {
        id: randomUUID(),
        supplierId: s.id,
        fileName: "legacy.csv",
        status: "validated",
        stagedRows: {
          categoryId: cat.id,
          rows: [
            { row: 1, sku: null, state: { exportMarkets: ["DE", "SA"] } },
            { row: 2, sku: "A", state: {} },
          ],
        },
      },
    });
    const sql = readFileSync(
      resolve(
        ROOT,
        "packages/db/prisma/migrations/20261130120000_m2_export_market_codes/migration.sql",
      ),
      "utf8",
    );
    // No parameters, so the statements run as one simple-protocol batch (as `prisma migrate deploy` does).
    await iso.$executeRawUnsafe(sql);
    await iso.$executeRawUnsafe(sql); // re-running changes nothing
    expect(
      (await iso.supplierCompany.findUniqueOrThrow({ where: { id: s.id } })).exportMarkets,
    ).toEqual(["US", "EU", "UK", "ME"]);
    expect((await iso.product.findUniqueOrThrow({ where: { id: p.id } })).exportMarkets).toEqual([
      "US",
      "JP",
      "ME",
    ]);
    expect(
      (
        (await iso.productRevision.findUniqueOrThrow({ where: { id: rev.id } })).snapshot as {
          exportMarkets: string[];
        }
      ).exportMarkets,
    ).toEqual(["EU", "CA", "AU"]);
    const staged = (await iso.productImport.findUniqueOrThrow({ where: { id: imp.id } }))
      .stagedRows as {
      rows: { row: number; state: { exportMarkets?: string[] } }[];
    };
    expect(staged.rows.map((r) => [r.row, r.state.exportMarkets ?? null])).toEqual([
      [1, ["EU", "ME"]],
      [2, null],
    ]);
  });
});

// ---- 2. UPL-09 delegates to the predicate (D11a) ---------------------------------------------------------------

async function uploadPng(jar: Jar, purpose: "product_image" | "company_logo" = "product_image") {
  const intent = await json(
    await call(createIntent, "/api/v1/uploads", {
      jar,
      body: {
        purpose,
        fileName: "fictional.png",
        contentType: "image/png",
        sizeBytes: PNG.byteLength,
      },
    }),
  );
  const put = await call(localPut, intent.uploadUrl, {
    method: "PUT",
    params: { uploadId: intent.uploadId },
    rawBody: Uint8Array.from(PNG).buffer,
    origin: null,
    headers: { authorization: `Bearer ${intent.clientToken}`, "content-type": "image/png" },
  });
  expect(put.status).toBe(200);
  expect(
    (await call(complete, "/x", { jar, body: {}, params: { uploadId: intent.uploadId } })).status,
  ).toBe(200);
  return intent.uploadId as string;
}

const served = async (id: string) =>
  (await call(publicFile, "/x", { params: { uploadId: id } })).status;

describe("UPL-09 follows BR-DISC-05 (CTO decision D11a)", () => {
  it("product images: served for a public product; 404 when the supplier is Unverified or a category ancestor is hidden", async () => {
    const s = await createSupplier("upl09-vis");
    const parent = await makeCategory();
    const child = await makeCategory({ parentId: parent.id });
    const p = await product(db, s.company.id, child.id);
    const img = await uploadPng(s.jar);
    await db.fileObject.update({
      where: { id: img },
      data: { status: "attached", attachedType: "Product", attachedId: p.id },
    });
    expect(await served(img)).toBe(200);
    expect((await servingUrls(db, [img])).get(img)).toMatch(/\/api\/v1\/files\//);

    // Differs from M1: an active but Unverified supplier is not listable (BR-VER-15), so its product is not public.
    await db.supplierCompany.update({
      where: { id: s.company.id },
      data: { verificationLevel: "unverified" },
    });
    expect(await served(img)).toBe(404);
    // The owner still sees the image through the authorised UPL-05 path.
    expect((await servingUrls(db, [img])).get(img)).toBe(`/api/v1/uploads/${img}/content`);
    await db.supplierCompany.update({
      where: { id: s.company.id },
      data: { verificationLevel: "verified" },
    });
    expect(await served(img)).toBe(200);

    // Differs from M1: hiding the parent category hides the subtree (approved BR-DISC-05 over proposed BR-CAT-06, D11e).
    await db.category.update({ where: { id: parent.id }, data: { visibility: "hidden" } });
    expect(await served(img)).toBe(404);
    await db.category.update({ where: { id: parent.id }, data: { visibility: "public" } });
    expect(await served(img)).toBe(200);

    // Unchanged from M1: suspension hides it.
    await db.supplierCompany.update({ where: { id: s.company.id }, data: { status: "suspended" } });
    expect(await served(img)).toBe(404);
  });

  it("company assets: served for a listable supplier; for an unverified one only with FF_UNVERIFIED_PROFILE_MEDIA (BR-DISC-14, B-61 approved D-31)", async () => {
    const s = await createSupplier("upl09-logo");
    const logo = await uploadPng(s.jar, "company_logo");
    await db.fileObject.update({
      where: { id: logo },
      data: { status: "attached", attachedType: "SupplierCompany", attachedId: s.company.id },
    });
    expect(await served(logo)).toBe(200);
    await db.supplierCompany.update({
      where: { id: s.company.id },
      data: { verificationLevel: "unverified" },
    });
    // On (the default outside production since D-31): the unverified profile keeps its logo.
    expect(await served(logo)).toBe(200);
    // Off (production keeps approved flags off): only a listable supplier's assets are served.
    await withFlag("FF_UNVERIFIED_PROFILE_MEDIA", false, async () => {
      expect(await served(logo)).toBe(404);
    });
    // Suspended: never served, whatever the flag.
    await db.supplierCompany.update({ where: { id: s.company.id }, data: { status: "suspended" } });
    expect(await served(logo)).toBe(404);
  });

  it("category images: an image of a category under a hidden parent is 404", async () => {
    const s = await createSupplier("upl09-cat");
    const parent = await makeCategory({ visibility: "hidden" });
    const child = await makeCategory({ parentId: parent.id });
    const img = await uploadPng(s.jar);
    await db.fileObject.update({
      where: { id: img },
      data: { status: "attached", attachedType: "Category", attachedId: child.id },
    });
    expect(await served(img)).toBe(404);
    await db.category.update({ where: { id: parent.id }, data: { visibility: "public" } });
    expect(await served(img)).toBe(200);
  });
});

// ---- 3. release switches are code-only (ADR-007 §8) -----------------------------------------------------------

describe("release switches (CTO decision D2, ADR-007 §8)", () => {
  it("leftover rows of every removed release switch are ignored; registered flags stay overridable (CFG-01)", async () => {
    // T5-00 (M5 scope §9 D1, C5-5) removed the M3 quoting and M4 orders switches and T6-00 the M5 money and support
    // switch (shipped on in T5-19, M5 D1). Was: a row could not change a switch's code default. Now: a leftover row of
    // either value (e.g. on staging, where the seed wrote them before their removal) is an unknown key, so CFG-01
    // never exposes it and the M5 entry points are unconditional.
    const removed = ["M3_QUOTING", "M4_ORDERS", "M5_MONEY_SUPPORT"].map((k) => `FF_RELEASE_${k}`);
    const before = await db.featureFlag.findMany({ where: { key: { in: removed } } });
    try {
      for (const enabled of [false, true]) {
        for (const key of removed)
          await db.featureFlag.upsert({ where: { key }, create: { id: randomUUID(), key, enabled }, update: { enabled } });
        resetFlagCache();
        const body = await json(await call(config, "/api/v1/config"));
        for (const key of removed) expect(key in body.features, `${key} row=${enabled}`).toBe(false);
        expect(Object.keys(body.features).filter((k) => k.startsWith("FF_RELEASE_")), `row=${enabled}`).toEqual([]);
      }
    } finally {
      await db.featureFlag.deleteMany({ where: { key: { in: removed } } });
      for (const row of before) await db.featureFlag.create({ data: row });
      resetFlagCache();
    }
    await withFlag("FF_SAVED_LISTS", true, async () => {
      // Proposed flags stay overridable (tests and the founder's later approval use rows).
      expect((await json(await call(config, "/api/v1/config"))).features.FF_SAVED_LISTS).toBe(true);
    });
    await withFlag("FF_SEARCH_RANKING_BOOSTS", false, async () => {
      // Approved flags (D-31) stay overridable too: a row turns one off again.
      expect((await json(await call(config, "/api/v1/config"))).features.FF_SEARCH_RANKING_BOOSTS).toBe(false);
    });
    const body = await json(await call(config, "/api/v1/config"));
    expect(body.features.FF_SAVED_LISTS).toBe(false); // proposed: off
    expect(body.features.FF_SEARCH_RANKING_BOOSTS).toBe(true); // approved (B-66, D-31): on outside production
    expect(body.features.FF_COLLECTIONS).toBe(true); // D-10 flag on outside production
  });
});

// ---- 4. notification template registry (INQ-01, CRON-09, RTKT-04; BR-NOT-01/13/17) -----------------------------

describe("notification registry honours the BR-NOT-17 in-app x email matrix", () => {
  it("writes in-app rows and emails per recipient switches; duplicates once; no row = both on", async () => {
    const [a, b, c] = await Promise.all(
      ["ntf-a", "ntf-b", "ntf-c"].map((t) => createUser({ email: uniqueEmail(t) })),
    );
    await db.notificationPreference.createMany({
      data: [
        { userId: b!.id, eventKey: "inquiry.received", inAppEnabled: false, emailEnabled: true },
        { userId: c!.id, eventKey: "inquiry.received", inAppEnabled: true, emailEnabled: false },
        // A switch for another event does not apply.
        { userId: a!.id, eventKey: "ticket.status", inAppEnabled: false, emailEnabled: false },
      ],
    });
    const to = [a!, b!, c!, a!].map((u) => ({ userId: u.id, email: u.email }));
    const emails = await db.$transaction((tx) =>
      dispatchNotification(
        tx,
        "inquiry.received",
        to,
        { inquiryPublicId: "INQ-990001", buyerCompanyName: "Hamburg Home GmbH", productName: null },
        { inquiryId: "x" },
      ),
    );
    expect(emails.map((e) => e.to).sort()).toEqual([a!.email, b!.email].sort());
    // Security review M2 L-2: title (= email subject) is fixed text + public ID; the company name is a body line.
    expect(emails[0]).toMatchObject({
      title: "New inquiry INQ-990001",
      body: "From: “Hamburg Home GmbH”",
    });
    expect(emails[0]!.url).toMatch(/\/supplier\/inquiries\/INQ-990001$/);
    const rows = await db.notification.findMany({
      where: { userId: { in: [a!.id, b!.id, c!.id] } },
    });
    expect(rows.map((r) => r.userId).sort()).toEqual([a!.id, c!.id].sort());
    expect(rows[0]).toMatchObject({
      type: "inquiry.received",
      link: "/supplier/inquiries/INQ-990001",
    });
    expect(rows[0]!.data).toMatchObject({
      workspace: "supplier",
      category: "inquiries",
      event: "inquiry.received",
      inquiryId: "x",
    });

    const before = await db.emailOutbox.count({ where: { toEmail: { in: [a!.email, b!.email] } } });
    await flushNotificationEmails(emails);
    expect(await db.emailOutbox.count({ where: { toEmail: { in: [a!.email, b!.email] } } })).toBe(
      before + 2,
    );
  });

  it("saved-search and ticket templates map to their NPREF events", () => {
    expect(NOTIFICATION_TEMPLATES["saved_search.new_matches"].event).toBe("saved_search.alert");
    expect(
      NOTIFICATION_TEMPLATES["saved_search.new_matches"].render({
        savedSearchId: "s1",
        searchName: "Jute",
        newMatches: 1,
      }).title,
    ).toBe("1 new product matches your saved search");
    expect(NOTIFICATION_TEMPLATES["ticket.requester_replied"]).toMatchObject({
      event: "ticket.status",
      workspace: "support",
    });
    expect(
      NOTIFICATION_TEMPLATES["ticket.requester_replied"].render({
        ticketPublicId: "TKT-8821",
        subject: "Late",
        audience: "support",
      }).link,
    ).toBe("/support/tickets/TKT-8821");
  });
});
