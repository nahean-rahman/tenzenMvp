// CATL-03 product detail, CATL-04 related, CATL-06 supplier profile, CATL-07 supplier catalogue (T2-10).
// States and 404s per BR-DISC-04/05, BR-SUP-01/02, BR-VER-15, BR-PRD-03; contact block per BR-ACC-10; documents per
// BR-FILE-07/09; flag on/off for FF_UNVERIFIED_PRODUCT_PAGE, FF_UNVERIFIED_PROFILE_MEDIA, FF_PUBLIC_CERTIFICATE_DOWNLOAD,
// FF_PRODUCT_ORDER_COUNT, FF_PRODUCT_FAQ, FF_SUPPLIER_METRICS; release switches off (D2).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as detail } from "../../apps/web/src/app/api/v1/catalog/products/[productId]/route";
import { GET as related } from "../../apps/web/src/app/api/v1/catalog/products/[productId]/related/route";
import { GET as profile } from "../../apps/web/src/app/api/v1/catalog/suppliers/[supplierId]/route";
import { GET as catalog } from "../../apps/web/src/app/api/v1/catalog/suppliers/[supplierId]/products/route";
import { call, createBuyer, createUser, db, json, signIn, type Jar } from "./_helpers";
import { staff, withFlag } from "./_products";
import { memberOf } from "./_supplier";
import { attachedFile, category, guest, product, supplier, token } from "./_catalog";

afterAll(async () => db.$disconnect());

const T = token();
type Row = { id: string; publicId: string; slug: string };
let leaf: Awaited<ReturnType<typeof category>>;
let hiddenCat: Awaited<ReturnType<typeof category>>;
let active: Awaited<ReturnType<typeof supplier>>;
let other: Awaited<ReturnType<typeof supplier>>;
let suspended: Awaited<ReturnType<typeof supplier>>;
let unverified: Awaited<ReturnType<typeof supplier>>;
let pending: Awaited<ReturnType<typeof supplier>>;
const P: Record<string, Row> = {};

const get = async (handler: typeof detail, path: string, params: Record<string, string>, jar: Jar = guest()) => {
  const res = await call(handler, path, { jar, params });
  return { res, body: await json(res) };
};
const pdp = (id: string, jar?: Jar) => get(detail, `/api/v1/catalog/products/${id}`, { productId: id }, jar);
const prof = (id: string, jar?: Jar) => get(profile, `/api/v1/catalog/suppliers/${id}`, { supplierId: id }, jar);

beforeAll(async () => {
  const root = await category({ name: `Root ${T}` });
  leaf = await category({ parentId: root.id, name: `Leaf ${T}` });
  const sibling = await category({ parentId: root.id, name: `Sibling ${T}` });
  hiddenCat = await category({ parentId: root.id, visibility: "hidden" });
  await db.categoryAttribute.createMany({
    data: [
      { categoryId: leaf.id, key: "fabric", name: "Fabric", type: "select", options: ["jute"], showOnCard: true, position: 1 },
      { categoryId: leaf.id, key: "gsm", name: "Weight", type: "number", options: [], unit: "gsm", position: 2 },
    ],
  });
  active = await supplier({ level: "audited", contactVisibility: "buyers_only", about: "<p>Fictional jute mill.</p>", mainProducts: ["Jute bags"] });
  other = await supplier({ level: "verified" });
  suspended = await supplier({ status: "suspended", level: "verified" });
  unverified = await supplier({ status: "active", level: "unverified" });
  pending = await supplier({ status: "pending", level: "unverified" });
  const mk = async (key: string, sup: string, cat: string, over: Parameters<typeof product>[2] = {}) => {
    P[key] = await product(sup, cat, { name: `${key} ${T}`, ...over });
  };
  await mk("live", active.id, leaf.id, { attributes: { fabric: "jute", gsm: 300 }, priceType: "tiered" });
  await db.product.update({
    where: { id: P.live!.id },
    data: { priceTiers: [{ minQty: 500, unitPrice: { amountMinor: 300, currency: "USD" } }, { minQty: 2000, unitPrice: { amountMinor: 250, currency: "USD" } }] },
  });
  await mk("sameLeafOther", other.id, leaf.id);
  await mk("sameLeafSelf", active.id, leaf.id);
  await mk("sibling", other.id, sibling.id);
  await mk("ofSuspended", suspended.id, leaf.id);
  await mk("ofUnverified", unverified.id, leaf.id);
  await mk("ofPending", pending.id, leaf.id);
  await mk("draft", active.id, leaf.id, { status: "draft" });
  await mk("archived", active.id, leaf.id, { status: "archived" });
  await mk("rejected", active.id, leaf.id, { status: "rejected" });
  await mk("deleted", active.id, leaf.id, { deletedAt: new Date() });
  await mk("hidden", active.id, hiddenCat.id);
  await mk("suspendedHidden", suspended.id, hiddenCat.id);
});

describe("CATL-03 product detail", () => {
  it("available: full live product, supplier rail, server actions (M3 and M4 switches on), trust and faq off", async () => {
    await db.productRevision.create({ data: { productId: P.live!.id, revisionNo: 1, status: "pending_review", snapshot: { name: `Revised ${T}` } } });
    // FF_PRODUCT_FAQ is approved and on by default (D-31, B-60); this test pins the off branch production keeps
    // (empty faq), and the FF_PRODUCT_FAQ test below covers the on branch. Without the pin the result depended on
    // which product-faq articles other files had published.
    const { res, body } = await withFlag("FF_PRODUCT_FAQ", false, () => pdp(P.live!.publicId));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(body).toMatchObject({
      state: "available",
      notice: null,
      // Request quote and Request order (ORD-01, D-01) show on an available product (unconditional since the M3 / M4
      // release switches were removed in T5-00, M5 D1).
      actions: { sendInquiry: true, save: true, requestQuote: true, requestOrder: true },
      trust: { orderCount: null },
      faq: [],
      alternatives: [],
      // FF_SUPPLIER_METRICS on (approved B-23, D-31): numbers once CRON-11 has computed them, null fields until then.
      supplier: {
        id: active.publicId,
        verificationLevel: "audited",
        metrics: { responseRate: null, avgResponseHours: null, onTimeRate: null },
        orderCount: null,
        exportMarkets: ["EU"],
      },
    });
    expect(body.product).toMatchObject({
      id: P.live!.publicId,
      slug: P.live!.slug, // canonical slug for the 308 (ADR-007 §4)
      name: `live ${T}`,
      breadcrumbs: [{ name: `Root ${T}` }, { id: leaf.id, name: `Leaf ${T}` }],
      specifications: [
        { key: "fabric", name: "Fabric", value: "jute", unit: null },
        { key: "gsm", name: "Weight", value: "300", unit: "gsm" },
      ],
      keySpecs: [{ name: "Fabric", value: "jute" }],
      priceTiers: [{ minQty: 500, unitPrice: { amountMinor: 300, currency: "USD" } }, { minQty: 2000, unitPrice: { amountMinor: 250, currency: "USD" } }],
      documents: [],
    });
    expect(JSON.stringify(body)).not.toContain(`Revised ${T}`);
  });

  it("supplier_suspended (BR-SUP-01): stub only, notice, every action false, public alternatives of the category", async () => {
    const { res, body } = await pdp(P.ofSuspended!.publicId);
    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      state: "supplier_suspended",
      notice: "supplier_suspended",
      supplier: null,
      actions: { sendInquiry: false, save: false, requestQuote: false, requestOrder: false },
    });
    expect(Object.keys(body.product).sort()).toEqual(["category", "id", "name", "slug"]);
    const alt = (body.alternatives as { id: string }[]).map((a) => a.id);
    expect(alt).toEqual(expect.arrayContaining([P.live!.publicId, P.sameLeafOther!.publicId, P.sameLeafSelf!.publicId]));
    for (const k of ["ofSuspended", "ofUnverified", "ofPending", "draft"]) expect(alt).not.toContain(P[k]!.publicId);
  });

  it("every other case is the same 404 product_unavailable (BR-DISC-04): draft, archived, rejected, deleted, hidden category, pending or unverified supplier, unknown", async () => {
    const bodies: string[] = [];
    const unavailable = async (k: string) => {
      const { res, body } = await pdp(P[k]!.publicId);
      expect(res.status, k).toBe(404);
      expect(body.error).toMatchObject({ code: "NOT_FOUND", details: { reason: "product_unavailable" } });
      bodies.push(JSON.stringify({ ...body.error, requestId: undefined }));
    };
    for (const k of ["draft", "archived", "rejected", "deleted", "hidden", "suspendedHidden", "ofPending"]) await unavailable(k);
    // An active Unverified supplier's product is 404 only with FF_UNVERIFIED_PRODUCT_PAGE off, which production keeps
    // (D-31); on (B-61 (a) approved, the default elsewhere) it opens with the grey notice (next test).
    await withFlag("FF_UNVERIFIED_PRODUCT_PAGE", false, () => unavailable("ofUnverified"));
    const unknown = await pdp("PRD-99999999");
    expect(unknown.res.status).toBe(404);
    bodies.push(JSON.stringify({ ...unknown.body.error, requestId: undefined }));
    expect(new Set(bodies).size).toBe(1);
    expect((await pdp("not-an-id")).res.status).toBe(422);
  });

  it("FF_UNVERIFIED_PRODUCT_PAGE on: an active Unverified supplier's approved product opens with the grey notice, actions off; a pending supplier stays 404", async () => {
    await withFlag("FF_UNVERIFIED_PRODUCT_PAGE", true, async () => {
      const { res, body } = await pdp(P.ofUnverified!.publicId);
      expect(res.status).toBe(200);
      expect(body).toMatchObject({
        state: "supplier_unverified",
        notice: "supplier_unverified",
        actions: { sendInquiry: false, save: false, requestQuote: false, requestOrder: false },
      });
      expect(body.product.name).toBe(`ofUnverified ${T}`);
      expect((await pdp(P.ofPending!.publicId)).res.status).toBe(404);
    });
  });

  it("documents: public spec sheet downloadable via UPL-09; certificate badge unless FF_PUBLIC_CERTIFICATE_DOWNLOAD; private / other kinds hidden", async () => {
    const spec = await attachedFile({ attachedType: "Product", attachedId: P.live!.id, purpose: "product_document" });
    const cert = await attachedFile({ attachedType: "Product", attachedId: P.live!.id, purpose: "product_document" });
    const other = await attachedFile({ attachedType: "Product", attachedId: P.live!.id, purpose: "product_document" });
    await db.document.createMany({
      data: [
        { ownerType: "product", ownerId: P.live!.id, kind: "spec_sheet", fileObjectId: spec.id, fileName: "Spec", visibility: "public", status: "approved" },
        { ownerType: "product", ownerId: P.live!.id, kind: "certification", fileObjectId: cert.id, fileName: "GOTS", visibility: "public", status: "approved", issuer: "Body (fictional)" },
        { ownerType: "product", ownerId: P.live!.id, kind: "other", fileObjectId: other.id, fileName: "Other", visibility: "public", status: "approved" },
      ],
    });
    // Off (production keeps approved flags off, D-31): the certificate is a badge only (B-61 (c)).
    await withFlag("FF_PUBLIC_CERTIFICATE_DOWNLOAD", false, async () => {
      const off = (await pdp(P.live!.publicId)).body.product.documents;
      expect(off).toEqual([
        expect.objectContaining({ kind: "spec_sheet", title: "Spec", badgeOnly: false, downloadUrl: expect.stringMatching(new RegExp(`/api/v1/files/${spec.id}$`)) }),
        expect.objectContaining({ kind: "certification", title: "GOTS", badgeOnly: true, downloadUrl: null, issuer: "Body (fictional)" }),
      ]);
    });
    await withFlag("FF_PUBLIC_CERTIFICATE_DOWNLOAD", true, async () => {
      const on = (await pdp(P.live!.publicId)).body.product.documents;
      expect(on[1]).toMatchObject({ kind: "certification", badgeOnly: false, downloadUrl: expect.stringContaining(cert.id) });
    });
  });

  it("FF_PRODUCT_ORDER_COUNT and FF_PRODUCT_FAQ on: order counts (null when 0) and published product-faq articles", async () => {
    const slug = `faq-${randomUUID().slice(0, 8)}`;
    await db.kbArticle.create({ data: { slug, title: `FAQ ${T}`, body: "Fictional answer.", category: "Orders", tags: ["product-faq"], status: "published", publishedAt: new Date() } });
    await db.kbArticle.create({ data: { slug: `${slug}-d`, title: `Draft FAQ ${T}`, body: "x", category: "Orders", tags: ["product-faq"], status: "draft" } });
    await withFlag("FF_PRODUCT_ORDER_COUNT", true, async () => {
      await withFlag("FF_PRODUCT_FAQ", true, async () => {
        const { body } = await pdp(P.live!.publicId);
        expect(body.trust).toEqual({ orderCount: null });
        expect(body.supplier.orderCount).toBeNull();
        const titles = (body.faq as { title: string }[]).map((f) => f.title);
        expect(titles).toContain(`FAQ ${T}`);
        expect(titles).not.toContain(`Draft FAQ ${T}`);
      });
    });
  });

  it("FF_SUPPLIER_METRICS: stored metrics are numbers (null fields when unset); off, metrics are null (shown as —)", async () => {
    await db.supplierCompany.update({ where: { id: active.id }, data: { responseRate: "92.50" } });
    const { body } = await pdp(P.live!.publicId);
    expect(body.supplier.metrics).toEqual({ responseRate: 92.5, avgResponseHours: null, onTimeRate: null });
    // Off branch kept on purpose: production keeps approved flags off (B-23 off → "—").
    await withFlag("FF_SUPPLIER_METRICS", false, async () => {
      const off = await pdp(P.live!.publicId);
      expect(off.body.supplier.metrics).toBeNull();
    });
  });
});

describe("CATL-04 related", () => {
  it("same leaf first (other suppliers before the same supplier), then the parent subtree; similar suppliers exclude this one; 404 for non-public", async () => {
    const { res, body } = await get(related, `/api/v1/catalog/products/${P.live!.publicId}/related`, { productId: P.live!.publicId });
    expect(res.status).toBe(200);
    const ids = (body.products as { id: string }[]).map((p) => p.id);
    expect(ids.indexOf(P.sameLeafOther!.publicId)).toBeLessThan(ids.indexOf(P.sameLeafSelf!.publicId));
    expect(ids).toContain(P.sibling!.publicId);
    expect(ids.indexOf(P.sameLeafSelf!.publicId)).toBeLessThan(ids.indexOf(P.sibling!.publicId));
    for (const k of ["live", "ofSuspended", "ofUnverified", "draft", "hidden"]) expect(ids).not.toContain(P[k]!.publicId);
    const sups = (body.suppliers as { id: string }[]).map((s) => s.id);
    expect(sups).toContain(other.publicId);
    expect(sups).not.toContain(active.publicId);
    expect(sups).not.toContain(suspended.publicId);
    for (const k of ["ofSuspended", "draft", "hidden"]) {
      const r = await get(related, `/api/v1/catalog/products/${P[k]!.publicId}/related`, { productId: P[k]!.publicId });
      expect(r.res.status, k).toBe(404);
    }
  });
});

describe("CATL-06 supplier profile", () => {
  it("active: card, about, factory, badges, timeline from approved cases, actions; contact via Tenzen for guests", async () => {
    await db.verificationCase.create({
      data: { supplierId: active.id, levelRequested: "verified", levelGranted: "verified", status: "approved", submittedAt: new Date("2026-01-01T00:00:00Z"), decidedAt: new Date("2026-01-05T00:00:00Z") },
    });
    await db.verificationCase.create({
      data: { supplierId: active.id, levelRequested: "audited", levelGranted: "audited", status: "approved", submittedAt: new Date("2026-06-01T00:00:00Z"), decidedAt: new Date("2026-06-10T00:00:00Z") },
    });
    await db.verificationCase.create({ data: { supplierId: active.id, levelRequested: "audited", status: "rejected", submittedAt: new Date("2026-03-01T00:00:00Z"), decidedAt: new Date("2026-03-02T00:00:00Z") } });
    await db.document.createMany({
      data: [
        { ownerType: "supplier_company", ownerId: active.id, kind: "trade_license", status: "approved", number: "TL-SECRET-1", visibility: "private" },
        { ownerType: "supplier_company", ownerId: active.id, kind: "erc", status: "pending_review", number: "ERC-SECRET-2", visibility: "private" },
        { ownerType: "supplier_company", ownerId: active.id, kind: "certification", fileName: "BSCI", status: "expiring", issuer: "Auditor (fictional)", expiresAt: new Date("2026-12-20"), visibility: "buyers" },
        { ownerType: "supplier_company", ownerId: active.id, kind: "certification", fileName: "Pending cert", status: "pending_review", visibility: "buyers" },
      ],
    });
    // FF_SUPPLIER_METRICS on (approved B-23, D-31): the stored CRON-11 values (set here, not left to test order).
    await db.supplierCompany.update({ where: { id: active.id }, data: { responseRate: "92.50", avgResponseHours: null, onTimeRate: null } });
    const { res, body } = await prof(active.publicId);
    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      id: active.publicId,
      state: "active",
      notice: null,
      about: "<p>Fictional jute mill.</p>",
      mainProducts: ["Jute bags"],
      contact: { mode: "via_tenzen", person: null, website: null },
      actions: { sendInquiry: true, save: true, requestQuote: true }, // M3 switch on (T3-30)
      trust: { orderCount: null },
      metrics: { responseRate: 92.5, avgResponseHours: null, onTimeRate: null },
      companyDocumentBadges: [{ kind: "trade_license", label: "Trade licence verified" }],
      certificationBadges: [{ name: "BSCI", issuer: "Auditor (fictional)", expiresAt: "2026-12-20", status: "expiring", downloadUrl: null }],
      verificationTimeline: [
        { at: "2026-01-01T00:00:00.000Z", event: "submitted", level: null },
        { at: "2026-01-05T00:00:00.000Z", event: "approved", level: "verified" },
        { at: "2026-06-01T00:00:00.000Z", event: "submitted", level: null },
        { at: "2026-06-10T00:00:00.000Z", event: "level_changed", level: "audited" },
      ],
    });
    expect(body.publicProductCount).toBe(2);
    const text = JSON.stringify(body);
    for (const secret of ["TL-SECRET-1", "ERC-SECRET-2", "Pending cert", "+8801700000000"]) expect(text).not.toContain(secret);
  });

  it("BR-ACC-10 contact block: buyers see details unless hidden; supplier-only, staff and guests never", async () => {
    const buyer = await createBuyer("catl06");
    const shown = await prof(active.publicId, buyer.jar);
    expect(shown.body.contact).toMatchObject({ mode: "shown", person: { name: "Rahim Fictional", phone: "+8801700000000" }, website: expect.stringContaining("example.test") });
    // public behaves like buyers_only (no guest exposure, B-61 d)
    await db.supplierCompany.update({ where: { id: active.id }, data: { contactVisibility: "public" } });
    expect((await prof(active.publicId)).body.contact.mode).toBe("via_tenzen");
    expect((await prof(active.publicId, buyer.jar)).body.contact.mode).toBe("shown");
    await db.supplierCompany.update({ where: { id: active.id }, data: { contactVisibility: "hidden" } });
    expect((await prof(active.publicId, buyer.jar)).body.contact).toEqual({ mode: "via_tenzen", person: null, website: null });
    await db.supplierCompany.update({ where: { id: active.id }, data: { contactVisibility: "buyers_only" } });
    const supplierOnly = await memberOf(other.id, "owner");
    expect((await prof(active.publicId, supplierOnly.jar)).body.contact.mode).toBe("via_tenzen");
    const support = await staff("support");
    expect((await prof(active.publicId, support.jar)).body.contact.mode).toBe("via_tenzen");
    const plain = await createUser({});
    const { jar } = await signIn(plain.email);
    expect((await prof(active.publicId, jar)).body.contact.mode).toBe("via_tenzen");
  });

  it("unverified (BR-VER-15): grey notice, actions off, no products, media hidden unless FF_UNVERIFIED_PROFILE_MEDIA", async () => {
    const logo = await attachedFile({ attachedType: "SupplierCompany", attachedId: pending.id, purpose: "company_logo" });
    await db.supplierCompany.update({ where: { id: pending.id }, data: { logoUrl: `/api/v1/files/${logo.id}`, photoUrls: [`/api/v1/files/${logo.id}`] } });
    // Off (production keeps approved flags off, D-31): placeholder logo, no photos (B-61 (b)).
    await withFlag("FF_UNVERIFIED_PROFILE_MEDIA", false, async () => {
      const off = await prof(pending.publicId);
      expect(off.res.status).toBe(200);
      expect(off.body).toMatchObject({
        state: "unverified",
        notice: "supplier_unverified",
        actions: { sendInquiry: false, save: false, requestQuote: false },
        logoUrl: null,
        photos: [],
        productThumbnails: [],
        publicProductCount: 0,
      });
    });
    await withFlag("FF_UNVERIFIED_PROFILE_MEDIA", true, async () => {
      const on = await prof(pending.publicId);
      expect(on.body.logoUrl).toMatch(new RegExp(`/api/v1/files/${logo.id}$`));
      expect(on.body.photos).toHaveLength(1);
    });
    expect((await prof(unverified.publicId)).body.state).toBe("unverified");
  });

  it("BR-SUP-02: suspended, deleted and unknown profiles are 404 supplier_unavailable; malformed id 422", async () => {
    const deleted = await supplier({ deletedAt: new Date() });
    for (const id of [suspended.publicId, deleted.publicId, "SUP-99999999"]) {
      const { res, body } = await prof(id);
      expect(res.status, id).toBe(404);
      expect(body.error.details).toEqual({ reason: "supplier_unavailable" });
    }
    expect((await prof("PRD-1001")).res.status).toBe(422);
  });

  it("documents: public catalog / brochure downloadable; certificate download only with FF_PUBLIC_CERTIFICATE_DOWNLOAD and visibility public", async () => {
    const cat = await attachedFile({ attachedType: "SupplierCompany", attachedId: other.id, purpose: "company_catalog" });
    const certFile = await attachedFile({ attachedType: "SupplierCompany", attachedId: other.id, purpose: "certification", visibility: "private" });
    await db.document.createMany({
      data: [
        { ownerType: "supplier_company", ownerId: other.id, kind: "catalog", fileObjectId: cat.id, fileName: "Catalog 2026", visibility: "public", status: "approved" },
        { ownerType: "supplier_company", ownerId: other.id, kind: "certification", fileObjectId: certFile.id, fileName: "GOTS", visibility: "public", status: "approved" },
      ],
    });
    // Off (production keeps approved flags off, D-31): certificates are badges only (B-61 (c)).
    await withFlag("FF_PUBLIC_CERTIFICATE_DOWNLOAD", false, async () => {
      const off = (await prof(other.publicId)).body;
      expect(off.documents).toEqual([expect.objectContaining({ kind: "catalog", title: "Catalog 2026", badgeOnly: false, downloadUrl: expect.stringContaining(cat.id) })]);
      expect(off.certificationBadges).toEqual([expect.objectContaining({ name: "GOTS", status: "valid", downloadUrl: null })]);
    });
    await withFlag("FF_PUBLIC_CERTIFICATE_DOWNLOAD", true, async () => {
      const on = (await prof(other.publicId)).body;
      expect(on.certificationBadges[0].downloadUrl).toContain(certFile.id);
    });
  });
});

describe("CATL-07 supplier catalogue", () => {
  it("lists only the supplier's public products (newest first) with facets; unverified 200 empty; suspended / unknown 404", async () => {
    const path = (id: string, qs = "") => `/api/v1/catalog/suppliers/${id}/products${qs}`;
    const { res, body } = await get(catalog, path(active.publicId), { supplierId: active.publicId });
    expect(res.status).toBe(200);
    const ids = (body.items as { id: string }[]).map((p) => p.id);
    expect(ids.sort()).toEqual([P.live!.publicId, P.sameLeafSelf!.publicId].sort());
    expect(body.total).toBe(2);
    expect(body.facets.categories.length).toBeGreaterThan(0);
    const filtered = await get(catalog, path(active.publicId, "?q=live"), { supplierId: active.publicId });
    expect((filtered.body.items as { id: string }[]).map((p) => p.id)).toEqual([P.live!.publicId]);
    const unv = await get(catalog, path(pending.publicId), { supplierId: pending.publicId });
    expect(unv.res.status).toBe(200);
    expect(unv.body).toMatchObject({ items: [], total: 0 });
    for (const id of [suspended.publicId, "SUP-99999998"]) {
      expect((await get(catalog, path(id), { supplierId: id })).res.status).toBe(404);
    }
    expect((await get(catalog, path(active.publicId, "?sort=relevance"), { supplierId: active.publicId })).res.status).toBe(422);
  });
});
