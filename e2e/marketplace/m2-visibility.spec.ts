// T2-28 QA: BR-DISC-05 end to end, "never public anywhere". One fixture world per test, every name carrying a random
// token word so a search for it returns exactly the fixtures:
//   - S_ok      active, verified supplier (featured)            → P_ok (approved, featured) and P_rev (approved, with
//                                                                  an open revision under another token, BR-PRD-03)
//                                                                  plus P_draft, P_pending, P_archived (not public)
//   - S_susp    suspended supplier (featured)                   → P_susp (approved)          BR-SUP-01/02
//   - S_unv     active but Unverified supplier (featured)       → P_unv (approved)           BR-VER-15, BR-DISC-13 off
//   - hidden    hidden category under a public root, and a public child of a hidden root
//                                                               → P_hid, P_anc (approved, S_ok) BR-CAT-06, D11e
// Each non-public record must be absent from: CATL-01 home, CATL-02 results + facets, CATL-04 related, CATL-05
// directory, CATL-07 supplier catalogue, CATL-08 collection, CATL-09 featured hub, SRCH-01 suggest, CAT-01 tree, the
// sitemap, saved and recently viewed lists (BR-DISC-02), INQ-01 targets, UPL-09 files (images, catalog / brochure,
// private document kinds, revision-only images; unverified profile media are served under FF_UNVERIFIED_PROFILE_MEDIA
// and public certificates under FF_PUBLIC_CERTIFICATE_DOWNLOAD, B-61), and their pages (/p 404, the suspended notice
// or, for P_unv, the grey unverified notice under FF_UNVERIFIED_PRODUCT_PAGE; /s 404 or the grey Unverified notice;
// /c 404). Server output, so one width; layouts are covered by the WF specs.
import { createHash, randomInt, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { createUser, db, isolateClient } from "../auth/helpers";
import { NEEDS_DB, REMOTE } from "../remote";
import {
  PNG_BYTES,
  PDF_BYTES,
  jutebagsCategory,
  originHeader,
  signInFresh,
} from "../supplier/helpers";

const ONCE = "chromium-1280";

test.beforeEach(async ({ page }, info) => {
  test.skip(REMOTE, NEEDS_DB);
  test.skip(info.project.name !== ONCE, "server-side visibility, one width is enough");
  await isolateClient(page);
});

/** A lower-case letters-only word no seed row contains (survives English stemming unchanged). */
function token(): string {
  const letters = "bcdfghjkmnpqrstvwxz";
  let t = "qv";
  // 16 random letters: with 8, two of the hundreds of fixtures in a full run often shared a 4–6 letter prefix, enough
  // for typo-tolerant (trigram) search to match one fixture's query on another's product (verify M2, merge run 2).
  for (let i = 0; i < 16; i++) t += letters[randomInt(letters.length)];
  return t;
}

async function supplier(
  tok: string,
  tag: string,
  over: { status?: "active" | "suspended" | "pending"; level?: "verified" | "unverified" },
) {
  return db.supplierCompany.create({
    data: {
      id: randomUUID(),
      legalName: `${tok} ${tag} Jute Mills Ltd (fictional)`,
      slug: `qa-vis-${tok}-${tag}`,
      companyType: "manufacturer",
      status: over.status ?? "active",
      verificationLevel: over.level ?? "verified",
      division: "Khulna",
      district: "Khulna",
      mainProducts: [`${tok} sacks`],
      exportMarkets: ["EU"],
      onboardingStep: 3,
      onboardingCompletedAt: new Date(),
      featured: true,
      featuredAt: new Date(),
      featuredPosition: 1,
    },
    select: { id: true, publicId: true, slug: true, legalName: true },
  });
}

async function product(
  tok: string,
  tag: string,
  supplierId: string,
  categoryId: string,
  over: { status?: "approved" | "draft" | "pending_review" | "archived"; publishedAt?: Date } = {},
) {
  const status = over.status ?? "approved";
  return db.product.create({
    data: {
      id: randomUUID(),
      supplierId,
      categoryId,
      name: `${tok} ${tag} Jute Sack (fictional)`,
      slug: `qa-vis-${tok}-${tag}`,
      description: `Heavy ${tok} jute sack for grain, ${tag}.`,
      currency: "USD",
      priceType: "range",
      priceMinMinor: 150n,
      priceMaxMinor: 210n,
      moq: 500,
      unit: "pc",
      stockType: "made_to_order",
      leadTimeDays: 30,
      exportMarkets: ["EU"],
      incoterms: ["FOB"],
      certifications: [],
      status,
      featured: true,
      ...(status === "archived" ? { archivedAt: new Date(), archivedFromStatus: "approved" } : {}),
      publishedAt:
        status === "approved" || status === "archived" ? (over.publishedAt ?? new Date()) : null,
    },
    select: { id: true, publicId: true, slug: true, name: true },
  });
}

/** A file in the local upload store (the app runs from the same repo root) attached to an entity. */
async function file(
  attachedType: string,
  attachedId: string,
  over: { visibility?: "public" | "private"; purpose?: string; pdf?: boolean } = {},
) {
  const id = randomUUID();
  const storageKey = `e2e-qa/${id}.${over.pdf ? "pdf" : "png"}`;
  const dest = path.join(process.cwd(), ".local", "uploads", storageKey);
  await mkdir(path.dirname(dest), { recursive: true });
  await writeFile(dest, over.pdf ? PDF_BYTES : PNG_BYTES);
  await db.fileObject.create({
    data: {
      id,
      storageKey,
      driver: "local",
      visibility: over.visibility ?? "public",
      mime: over.pdf ? "application/pdf" : "image/png",
      sizeBytes: (over.pdf ? PDF_BYTES : PNG_BYTES).byteLength,
      sha256: createHash("sha256")
        .update(over.pdf ? PDF_BYTES : PNG_BYTES)
        .digest("hex"),
      originalName: over.pdf ? "qa-document.pdf" : "qa-image.png",
      purpose: over.purpose ?? (attachedType === "Product" ? "product_image" : "company_photo"),
      status: "attached",
      attachedType,
      attachedId,
    },
  });
  return id;
}

async function doc(
  ownerType: "supplier_company" | "product",
  ownerId: string,
  kind:
    "catalog" | "brochure" | "trade_license" | "certification" | "spec_sheet" | "bank_certificate",
  visibility: "public" | "private" = "public",
) {
  const fileId = await file(ownerType === "product" ? "Product" : "SupplierCompany", ownerId, {
    pdf: true,
    purpose: ownerType === "product" ? "product_document" : "company_document",
    visibility: visibility === "public" ? "public" : "private",
  });
  await db.document.create({
    data: {
      id: randomUUID(),
      ownerType,
      ownerId,
      kind,
      fileObjectId: fileId,
      fileName: "qa-document.pdf",
      status: "approved",
      visibility,
    },
  });
  return fileId;
}

/**
 * Featured slots this file created are withdrawn after each test so the WF-011 hub settles. Collections are kept
 * published (archiving one would 404 a URL another spec may have just read from the sitemap); they only exist in the
 * two tests that never suspend their supplier, so they always hold a public product.
 */
const createdSuppliers: string[] = [];

test.afterEach(async () => {
  if (createdSuppliers.length)
    await db.supplierCompany.updateMany({
      where: { id: { in: createdSuppliers.splice(0) } },
      data: { featured: false, featuredAt: null, featuredPosition: null },
    });
});

async function world(opts: { collection?: boolean } = {}) {
  const tok = token();
  const { top, sub } = await jutebagsCategory();
  const sOk = await supplier(tok, "ok", {});
  const sSusp = await supplier(tok, "susp", { status: "suspended" });
  const sUnv = await supplier(tok, "unv", { status: "active", level: "unverified" });
  createdSuppliers.push(sOk.id, sSusp.id, sUnv.id);
  const hiddenCat = await db.category.create({
    data: {
      id: randomUUID(),
      name: `${tok} Hidden Sacks`,
      slug: `qa-vis-hidden-${tok}`,
      status: "active",
      visibility: "hidden",
      parentId: top.id,
      position: 9001,
    },
  });
  const hiddenRoot = await db.category.create({
    data: {
      id: randomUUID(),
      name: `${tok} Hidden Root`,
      slug: `qa-vis-root-${tok}`,
      status: "active",
      visibility: "hidden",
      position: 9002,
    },
  });
  const childOfHidden = await db.category.create({
    data: {
      id: randomUUID(),
      name: `${tok} Public Child`,
      slug: `qa-vis-child-${tok}`,
      status: "active",
      visibility: "public",
      parentId: hiddenRoot.id,
      position: 0,
    },
  });
  const future = new Date(Date.now() + 86_400_000); // first among featured products on the homepage
  const pOk = await product(tok, "ok", sOk.id, sub.id, { publishedAt: future });
  const pRev = await product(tok, "rev", sOk.id, sub.id);
  const pDraft = await product(tok, "draft", sOk.id, sub.id, { status: "draft" });
  const pPending = await product(tok, "pending", sOk.id, sub.id, { status: "pending_review" });
  const pArchived = await product(tok, "archived", sOk.id, sub.id, { status: "archived" });
  const pSusp = await product(tok, "susp", sSusp.id, sub.id, { publishedAt: future });
  const pUnv = await product(tok, "unv", sUnv.id, sub.id, { publishedAt: future });
  const pHid = await product(tok, "hid", sOk.id, hiddenCat.id, { publishedAt: future });
  const pAnc = await product(tok, "anc", sOk.id, childOfHidden.id, { publishedAt: future });
  // An open revision of P_rev under a second token (BR-PRD-03: the public keeps the live row).
  const revTok = token();
  await db.productRevision.create({
    data: {
      id: randomUUID(),
      productId: pRev.id,
      revisionNo: 1,
      status: "pending_review",
      submittedAt: new Date(),
      snapshot: {
        name: `${revTok} Renamed Sack (fictional)`,
        description: `${revTok} pending wording`,
      },
    },
  });
  const collection = opts.collection
    ? await db.collection.create({
        data: {
          id: randomUUID(),
          slug: `qa-vis-${tok}`,
          title: `${tok} QA collection fictional`,
          status: "published",
          position: 9000,
          startsAt: new Date(Date.now() - 86_400_000),
          endsAt: new Date(Date.now() + 7 * 86_400_000),
        },
      })
    : null;
  let pos = 0;
  for (const p of collection ? [pOk, pSusp, pUnv, pDraft, pArchived, pHid, pAnc] : []) {
    await db.collectionItem.create({
      data: { id: randomUUID(), collectionId: collection!.id, productId: p.id, position: pos++ },
    });
  }
  return {
    tok,
    revTok,
    sOk,
    sSusp,
    sUnv,
    hiddenCat,
    hiddenRoot,
    childOfHidden,
    pOk,
    pRev,
    pDraft,
    pPending,
    pArchived,
    pSusp,
    pUnv,
    pHid,
    pAnc,
    collection,
  };
}

type World = Awaited<ReturnType<typeof world>>;
const nonPublicProducts = (w: World) => [
  w.pDraft,
  w.pPending,
  w.pArchived,
  w.pSusp,
  w.pUnv,
  w.pHid,
  w.pAnc,
];
const nonListedSuppliers = (w: World) => [w.sSusp, w.sUnv];

/**
 * Every public read spends the public-read budget (120 per minute per client IP, SSR pages included), and one test
 * here makes more than that (CTO verify M2 at a2ff242: RATE-LIMITED page loads). Each public API read gets its own
 * client IP, and each page load re-isolates the browser context first. No assertion depends on the IP.
 */
const ownIp = () => ({
  "x-forwarded-for": `10.${randomInt(1, 255)}.${randomInt(0, 256)}.${randomInt(1, 255)}`,
});
async function visit(page: Page, url: string) {
  await isolateClient(page);
  return page.goto(url);
}

async function json(page: Page, url: string, status = 200) {
  const res = await page.request.get(url, { headers: ownIp() });
  expect(res.status(), url).toBe(status);
  return res.text();
}

/** Text of every sitemap segment (index → segments). */
async function sitemapText(page: Page) {
  const index = await page.request.get("/sitemap.xml", { headers: ownIp() });
  expect(index.status()).toBe(200);
  const locs = [...(await index.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!);
  expect(locs.length).toBeGreaterThan(0);
  const parts: string[] = [];
  for (const loc of locs) {
    const r = await page.request.get(new URL(loc).pathname, { headers: ownIp() });
    expect(r.status(), loc).toBe(200);
    parts.push(await r.text());
  }
  return parts.join("\n");
}

test.describe("@WF-001 @WF-002 @WF-003 @WF-006 @WF-008 @WF-009 @WF-010 @WF-011 @WF-113 BR-DISC-05 on every public API", () => {
  test("@WF-001 @WF-002 @WF-003 @WF-008 @WF-010 @WF-011 @WF-113 suspended, unverified, draft, pending, archived and hidden-category records are in no list, facet, hub or suggestion", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const w = await world({ collection: true });
    const bad = [
      ...nonPublicProducts(w).map((p) => p.publicId),
      ...nonListedSuppliers(w).map((s) => s.publicId),
    ];
    const badNames = [
      ...nonPublicProducts(w).map((p) => p.name),
      ...nonListedSuppliers(w).map((s) => s.legalName),
    ];
    const failures: string[] = [];
    const none = (where: string, text: string) => {
      for (const id of bad) if (text.includes(`"${id}"`)) failures.push(`${where}: lists ${id}`);
      for (const n of badNames) if (text.includes(n)) failures.push(`${where}: shows ${n}`);
      if (
        text.includes(w.hiddenCat.slug) ||
        text.includes(w.childOfHidden.slug) ||
        text.includes(w.hiddenRoot.slug)
      )
        failures.push(`${where}: exposes a hidden category`);
    };
    const has = (where: string, text: string, id: string) => {
      if (!text.includes(id)) failures.push(`${where}: missing public ${id}`);
    };

    // CATL-02 search + facets: exactly P_ok and P_rev.
    const search = await json(page, `/api/v1/catalog/products?q=${w.tok}&pageSize=48`);
    none("CATL-02", search);
    has("CATL-02", search, w.pOk.publicId);
    has("CATL-02", search, w.pRev.publicId);
    const parsed = JSON.parse(search) as { total?: number; pagination?: { total?: number } };
    const total = parsed.total ?? parsed.pagination?.total;
    if (total !== undefined && total !== 2) failures.push(`CATL-02 total ${total}, expected 2`);
    // The revision's wording never matches (BR-PRD-03).
    const rev = await json(page, `/api/v1/catalog/products?q=${w.revTok}`);
    if (rev.includes(w.pRev.publicId)) failures.push("CATL-02: matched an open revision's text");
    // The category filter on a hidden category finds nothing.
    const hiddenFilter = await page.request.get(
      `/api/v1/catalog/products?category=${w.hiddenCat.slug}`,
      { headers: ownIp() },
    );
    if (hiddenFilter.status() === 200) none("CATL-02 category=hidden", await hiddenFilter.text());

    // CATL-05 directory: exactly S_ok.
    const dir = await json(page, `/api/v1/catalog/suppliers?q=${w.tok}`);
    none("CATL-05", dir);
    has("CATL-05", dir, w.sOk.publicId);

    // SRCH-01 suggest (overlay WF-113 and hero type-ahead).
    for (const type of ["", "&type=products", "&type=suppliers"]) {
      const s = await json(page, `/api/v1/search/suggest?q=${w.tok}&limit=10${type}`);
      none(`SRCH-01${type}`, s);
    }

    // CATL-01 home: P_ok is the newest featured product; none of the others (all featured, same publish time).
    const home = await json(page, "/api/v1/catalog/home");
    none("CATL-01", home);
    has("CATL-01", home, w.pOk.publicId);

    // CATL-04 related of P_ok (same leaf as P_susp / P_unv / drafts).
    none("CATL-04", await json(page, `/api/v1/catalog/products/${w.pOk.publicId}/related`));

    // CATL-07 catalogue of S_ok: P_ok and P_rev only (no draft, pending, archived, hidden-category product).
    const cat = await json(
      page,
      `/api/v1/catalog/suppliers/${w.sOk.publicId}/products?pageSize=48`,
    );
    none("CATL-07 S_ok", cat);
    has("CATL-07 S_ok", cat, w.pOk.publicId);
    for (const s of nonListedSuppliers(w)) {
      const r = await page.request.get(`/api/v1/catalog/suppliers/${s.publicId}/products`, {
        headers: ownIp(),
      });
      if (r.status() === 200) none(`CATL-07 ${s.publicId}`, await r.text());
      else if (r.status() !== 404) failures.push(`CATL-07 ${s.publicId}: ${r.status()}`);
    }

    // CATL-08 collection holds all seven; only P_ok is shown.
    const coll = await json(page, `/api/v1/catalog/collections/${w.collection!.slug}?pageSize=48`);
    none("CATL-08", coll);
    has("CATL-08", coll, w.pOk.publicId);

    // CATL-09 featured hub: S_ok featured at position 0; S_susp / S_unv featured too but not listable.
    const hub = await json(page, "/api/v1/catalog/featured-suppliers?limit=24");
    none("CATL-09", hub);
    has("CATL-09", hub, w.sOk.publicId);

    // CAT-01 tree / CAT-02 node: no hidden category, its subtree or a public child of a hidden root.
    none("CAT-01", await json(page, "/api/v1/categories"));
    for (const slug of [w.hiddenCat.slug, w.childOfHidden.slug, w.hiddenRoot.slug]) {
      const r = await page.request.get(`/api/v1/categories/${slug}`, { headers: ownIp() });
      if (r.status() !== 404) failures.push(`CAT-02 ${slug}: ${r.status()}, expected 404`);
    }

    expect(failures, failures.join("\n")).toEqual([]);
  });

  test("@WF-006 @WF-009 direct reads: CATL-03 / CATL-06 states, pages, and the sitemap", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const w = await world({ collection: true });
    const failures: string[] = [];

    // CATL-03: P_ok 200 with its live name (not the revision); not-public products 404, except the suspended
    // supplier's approved product, which answers the BR-SUP-01 notice state, and the unverified supplier's approved
    // product, which answers the grey notice state (FF_UNVERIFIED_PRODUCT_PAGE, B-61 (a) approved).
    const ok = await json(page, `/api/v1/catalog/products/${w.pOk.publicId}`);
    expect(ok).toContain(w.pOk.name);
    const live = await json(page, `/api/v1/catalog/products/${w.pRev.publicId}`);
    expect(live).toContain(w.pRev.name);
    expect(live).not.toContain(w.revTok);
    for (const p of [w.pDraft, w.pPending, w.pArchived, w.pHid, w.pAnc]) {
      const r = await page.request.get(`/api/v1/catalog/products/${p.publicId}`, {
        headers: ownIp(),
      });
      if (r.status() !== 404) failures.push(`CATL-03 ${p.name}: ${r.status()}, expected 404`);
      const pg = await visit(page, `/p/${p.slug}-${p.publicId}`);
      if (pg?.status() !== 404) failures.push(`/p ${p.name}: ${pg?.status()}, expected 404`);
    }
    const unvRead = await page.request.get(`/api/v1/catalog/products/${w.pUnv.publicId}`, {
      headers: ownIp(),
    });
    if (unvRead.status() !== 200) failures.push(`CATL-03 unverified: ${unvRead.status()}, expected 200`);
    else {
      const body = (await unvRead.json()) as { state: string; notice: string; actions: Record<string, unknown> };
      if (body.state !== "supplier_unverified" || body.notice !== "supplier_unverified")
        failures.push(`CATL-03 unverified: state ${body.state}, notice ${body.notice}`);
      if (Object.values(body.actions).some((a) => a === true))
        failures.push(`CATL-03 unverified: actions ${JSON.stringify(body.actions)}`);
    }
    const unvPage = await visit(page, `/p/${w.pUnv.slug}-${w.pUnv.publicId}`);
    if (unvPage?.status() !== 200) failures.push(`/p unverified: ${unvPage?.status()}, expected 200`);
    await expect(page.getByTestId("pdp-unverified-notice")).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    await expect(page.getByRole("button", { name: /Send Inquiry/i })).toHaveCount(0);
    const susp = await page.request.get(`/api/v1/catalog/products/${w.pSusp.publicId}`, {
      headers: ownIp(),
    });
    if (![200, 404].includes(susp.status())) failures.push(`CATL-03 suspended: ${susp.status()}`);
    await visit(page, `/p/${w.pSusp.slug}-${w.pSusp.publicId}`);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    await expect(page.getByRole("button", { name: /Send Inquiry/i })).toHaveCount(0);
    await expect(
      page.locator('script[type="application/ld+json"]', { hasText: '"Product"' }),
    ).toHaveCount(0);

    // CATL-06: S_ok 200; S_susp 404 (BR-SUP-02); S_unv reachable with unverified (BR-VER-15 grey notice) and no
    // contact or inquiry action.
    await json(page, `/api/v1/catalog/suppliers/${w.sOk.publicId}`);
    const sr = await page.request.get(`/api/v1/catalog/suppliers/${w.sSusp.publicId}`, {
      headers: ownIp(),
    });
    if (sr.status() !== 404) failures.push(`CATL-06 suspended: ${sr.status()}, expected 404`);
    const sp = await visit(page, `/s/${w.sSusp.slug}-${w.sSusp.publicId}`);
    if (sp?.status() !== 404) failures.push(`/s suspended: ${sp?.status()}, expected 404`);
    const unv = JSON.parse(
      await json(page, `/api/v1/catalog/suppliers/${w.sUnv.publicId}`),
    ) as Record<string, unknown>;
    if (!JSON.stringify(unv).includes('"notice":"supplier_unverified"'))
      failures.push("CATL-06 unverified: no supplier_unverified notice");
    await visit(page, `/s/${w.sUnv.slug}-${w.sUnv.publicId}`);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    // BR-VER-15: the grey notice is the only unverified signal (UX-5 removed the header badge this matched before).
    await expect(page.getByTestId("supplier-unverified-notice")).toBeVisible();
    await expect(page.getByText(w.pUnv.name)).toHaveCount(0);

    // Category pages: a hidden category, a hidden root and a public child of it are 404.
    const { top } = await jutebagsCategory();
    for (const p of [
      `/c/${top.slug}/${w.hiddenCat.slug}`,
      `/c/${w.hiddenRoot.slug}`,
      `/c/${w.hiddenRoot.slug}/${w.childOfHidden.slug}`,
    ]) {
      const r = await visit(page, p);
      if (r?.status() !== 404) failures.push(`${p}: ${r?.status()}, expected 404`);
    }

    // The search page lists exactly the two public products; the collection page only P_ok.
    await visit(page, `/search?q=${w.tok}`);
    await expect(page.getByTestId("search-loading")).toHaveCount(0, { timeout: 20_000 });
    const results = page.getByTestId("search-results");
    await expect(results.getByText(w.pOk.name)).toBeVisible();
    await expect(results.getByText(w.pRev.name)).toBeVisible();
    for (const p of nonPublicProducts(w)) await expect(page.getByText(p.name)).toHaveCount(0);
    await visit(page, `/collections/${w.collection!.slug}`);
    await expect(page.getByText(w.pOk.name).first()).toBeVisible();
    for (const p of nonPublicProducts(w)) await expect(page.getByText(p.name)).toHaveCount(0);
    await visit(page, `/suppliers?q=${w.tok}`);
    await expect(page.getByText(w.sOk.legalName).first()).toBeVisible();
    for (const s of nonListedSuppliers(w)) await expect(page.getByText(s.legalName)).toHaveCount(0);

    // Sitemap: P_ok, P_rev and S_ok listed; nothing else of the world (incl. hidden categories, archived, pending).
    const xml = await sitemapText(page);
    expect(xml).toContain(`/p/${w.pOk.slug}-${w.pOk.publicId}`);
    expect(xml).toContain(`/s/${w.sOk.slug}-${w.sOk.publicId}`);
    for (const p of nonPublicProducts(w))
      if (xml.includes(p.publicId)) failures.push(`sitemap lists ${p.name}`);
    for (const s of nonListedSuppliers(w))
      if (xml.includes(s.publicId)) failures.push(`sitemap lists ${s.legalName}`);
    for (const c of [w.hiddenCat, w.hiddenRoot, w.childOfHidden])
      if (xml.includes(c.slug)) failures.push(`sitemap lists category ${c.slug}`);
    expect(xml).not.toContain(w.revTok);
    expect(failures, failures.join("\n")).toEqual([]);
  });
});

test.describe("@WF-006 @WF-009 BR-DISC-05 on public files (UPL-09)", () => {
  test("@WF-006 @WF-009 images and documents are served only for public owners and public kinds", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const w = await world();
    const cases: { what: string; id: string; want: number }[] = [];
    const add = async (what: string, want: number, id: Promise<string>) =>
      cases.push({ what, want, id: await id });

    // Product images.
    await add("P_ok image", 200, file("Product", w.pOk.id));
    for (const p of nonPublicProducts(w)) await add(`${p.name} image`, 404, file("Product", p.id));
    await add(
      "P_ok private-visibility image",
      404,
      file("Product", w.pOk.id, { visibility: "private" }),
    );
    // An image attached only to the open revision (BR-PRD-03, security M1 M-1).
    const rev = await db.productRevision.findFirstOrThrow({ where: { productId: w.pRev.id } });
    await add("revision-only image", 404, file("ProductRevision", rev.id));
    // Product documents: spec sheet public; private kind never; certificate only with FF_PUBLIC_CERTIFICATE_DOWNLOAD.
    await add("P_ok spec sheet", 200, doc("product", w.pOk.id, "spec_sheet"));
    await add(
      "P_ok spec sheet (private row)",
      404,
      doc("product", w.pOk.id, "spec_sheet", "private"),
    );
    // FF_PUBLIC_CERTIFICATE_DOWNLOAD (B-61 (c) approved): a certificate is downloadable when its row is public.
    await add("P_ok certificate", 200, doc("product", w.pOk.id, "certification"));
    await add(
      "P_ok certificate (private row)",
      404,
      doc("product", w.pOk.id, "certification", "private"),
    );
    await add("P_susp spec sheet", 404, doc("product", w.pSusp.id, "spec_sheet"));
    // Supplier media and documents.
    await add("S_ok photo", 200, file("SupplierCompany", w.sOk.id));
    await add("S_ok logo", 200, file("SupplierCompany", w.sOk.id, { purpose: "company_logo" }));
    await add("S_ok catalog", 200, doc("supplier_company", w.sOk.id, "catalog"));
    await add("S_ok brochure", 200, doc("supplier_company", w.sOk.id, "brochure"));
    await add(
      "S_ok catalog (private row)",
      404,
      doc("supplier_company", w.sOk.id, "catalog", "private"),
    );
    await add(
      "S_ok trade licence marked public",
      404,
      doc("supplier_company", w.sOk.id, "trade_license"),
    );
    await add(
      "S_ok bank certificate marked public",
      404,
      doc("supplier_company", w.sOk.id, "bank_certificate"),
    );
    await add("S_ok certificate", 200, doc("supplier_company", w.sOk.id, "certification"));
    await add(
      "S_ok certificate (private row)",
      404,
      doc("supplier_company", w.sOk.id, "certification", "private"),
    );
    await add("S_susp logo", 404, file("SupplierCompany", w.sSusp.id, { purpose: "company_logo" }));
    await add("S_susp catalog", 404, doc("supplier_company", w.sSusp.id, "catalog"));
    // FF_UNVERIFIED_PROFILE_MEDIA (B-61 (b) approved): the reachable unverified profile's images are served; its
    // documents are not (not listable).
    await add(
      "S_unv logo",
      200,
      file("SupplierCompany", w.sUnv.id, { purpose: "company_logo" }),
    );
    await add(
      "S_unv private-visibility logo",
      404,
      file("SupplierCompany", w.sUnv.id, { purpose: "company_logo", visibility: "private" }),
    );
    await add("S_unv catalog", 404, doc("supplier_company", w.sUnv.id, "catalog"));
    // Category images: hidden categories never.
    await add(
      "hidden category image",
      404,
      file("Category", w.hiddenCat.id, { purpose: "category_image" }),
    );
    await add(
      "child of hidden root image",
      404,
      file("Category", w.childOfHidden.id, { purpose: "category_image" }),
    );

    const failures: string[] = [];
    for (const c of cases) {
      const r = await page.request.get(`/api/v1/files/${c.id}`, { headers: ownIp() });
      if (r.status() !== c.want) failures.push(`${c.what}: ${r.status()}, expected ${c.want}`);
    }
    // Suspending S_ok takes its served files down on the next request (no stale cache in the app).
    await db.supplierCompany.update({ where: { id: w.sOk.id }, data: { status: "suspended" } });
    for (const c of cases.filter((x) => x.want === 200 && !x.what.startsWith("S_unv"))) {
      const r = await page.request.get(`/api/v1/files/${c.id}`, { headers: ownIp() });
      if (r.status() !== 404)
        failures.push(`${c.what} after suspension: ${r.status()}, expected 404`);
    }
    await db.supplierCompany.update({ where: { id: w.sOk.id }, data: { status: "active" } });
    expect(failures, failures.join("\n")).toEqual([]);
  });
});

test.describe("@WF-012 @WF-006 @WF-009 BR-DISC-02 / INQ-01 targets follow visibility", () => {
  test("@WF-012 @WF-006 @WF-009 saved and recently viewed lists drop records that stop being public; INQ-01 refuses non-public targets", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const w = await world();
    const buyer = await createUser({
      tag: "qa-vis-buyer",
      name: "Mira Jansen (fictional)",
      buyerCompany: true,
    });
    await signInFresh(page, buyer.email);
    const headers = originHeader(page);
    const post = (url: string, data: unknown) => page.request.post(url, { headers, data });

    expect(
      (
        await post("/api/v1/me/saved-items", { itemType: "product", itemId: w.pOk.publicId })
      ).status(),
    ).toBe(201);
    expect(
      (
        await post("/api/v1/me/saved-items", { itemType: "supplier", itemId: w.sOk.publicId })
      ).status(),
    ).toBe(201);
    expect((await post("/api/v1/me/recently-viewed", { productId: w.pOk.publicId })).status()).toBe(
      204,
    );
    // Saving or viewing a non-public record is refused (never stored for a later leak).
    for (const p of nonPublicProducts(w)) {
      const s = await post("/api/v1/me/saved-items", { itemType: "product", itemId: p.publicId });
      expect([404, 422], `save ${p.name}`).toContain(s.status());
    }
    for (const s of nonListedSuppliers(w)) {
      const r = await post("/api/v1/me/saved-items", { itemType: "supplier", itemId: s.publicId });
      expect([404, 422], `save ${s.legalName}`).toContain(r.status());
    }

    // INQ-01: suspended / unverified supplier and non-public products are refused; P_ok goes through.
    const inquiry = (supplierId: string, productId?: string) =>
      post("/api/v1/buyer/inquiries", {
        supplierId,
        ...(productId ? { productId } : {}),
        message: "Fictional QA inquiry about jute sacks for the EU market.",
      });
    for (const [sid, pid, what] of [
      [w.sSusp.publicId, undefined, "suspended supplier"],
      [w.sUnv.publicId, undefined, "unverified supplier"],
      [w.sSusp.publicId, w.pSusp.publicId, "suspended supplier's product"],
      [w.sOk.publicId, w.pDraft.publicId, "draft product"],
      [w.sOk.publicId, w.pHid.publicId, "hidden-category product"],
      [w.sOk.publicId, w.pSusp.publicId, "another supplier's product"],
    ] as const) {
      const r = await inquiry(sid, pid);
      expect(r.status(), what).toBe(422);
    }
    expect(
      await db.inquiry.count({
        where: { buyerCompany: { memberships: { some: { userId: buyer.id } } } },
      }),
    ).toBe(0);
    expect((await inquiry(w.sOk.publicId, w.pOk.publicId)).status()).toBe(201);

    // Suspend S_ok: the saved product, saved supplier and the recent view are no longer returned (BR-DISC-02), and
    // come back when the supplier is reinstated (rows are kept, not deleted).
    await db.supplierCompany.update({ where: { id: w.sOk.id }, data: { status: "suspended" } });
    const lists = async () =>
      [
        await (await page.request.get("/api/v1/me/saved-items?itemType=product")).text(),
        await (await page.request.get("/api/v1/me/saved-items?itemType=supplier")).text(),
        await (await page.request.get("/api/v1/me/recently-viewed")).text(),
      ].join("\n");
    const hidden = await lists();
    expect(hidden).not.toContain(w.pOk.publicId);
    expect(hidden).not.toContain(w.sOk.publicId);
    await page.goto("/buyer/saved?tab=products");
    await expect(page.getByTestId("saved-products")).toBeVisible();
    await expect(page.getByText(w.pOk.name)).toHaveCount(0);
    await page.goto("/buyer/recent");
    await expect(page.locator("#main")).toBeVisible();
    await expect(page.getByText(w.pOk.name)).toHaveCount(0);

    await db.supplierCompany.update({ where: { id: w.sOk.id }, data: { status: "active" } });
    const back = await lists();
    expect(back).toContain(w.pOk.publicId);
    expect(back).toContain(w.sOk.publicId);
  });
});
