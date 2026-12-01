import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  D10_FLAGS,
  FLAG_KEYS,
  productImageDimensionIssue,
  requiredDocumentKinds,
  type VerificationLevelValue,
} from "@tenzen/shared";
import type { PrismaClient } from "@tenzen/db";
import { isolatedDatabase, runSeed, tableCounts } from "./_helpers";
import { SEED_FLAG_RULES, seedFlagRules } from "../../../packages/db/seed/flag-rules";
import { uid } from "../../../packages/db/seed/helpers";
import { repairSeedBuyerContacts } from "../../../packages/db/seed/repair";

// The seed runs in its own fresh database: other API tests insert users, companies and categories into the
// shared run database, so exact counts there would depend on test file order.
let db: PrismaClient;
let url: string;
let drop: () => Promise<void>;

const EXPECTED: Record<string, number> = {
  users: 44, // 37 spec 11 accounts + 7 M1 supplier owners (SUP-1015..1021)
  accounts: 44,
  staff_role_assignments: 8,
  supplier_companies: 21,
  memberships: 36,
  categories: 51,
  category_attributes: 41,
  hs_codes: 43,
  category_hs_codes: 39,
  products: 45, // + 24 approved M2 products from spec 11 "Main products" (scope D8)
  product_revisions: 45,
  product_images: 133, // 42 sample rows + a 3rd stored image for 19 non-draft products (UX-25; PRD-6305 keeps 2) + 3 x 24 M2
  collections: 2,
  inquiries: 6,
  messages: 14,
  rfqs: 1,
  quotations: 14,
  orders: 7,
  order_items: 7,
  shipments: 5,
  shipment_events: 21,
  payments: 7,
  settlements: 2,
  invoices: 6,
  verification_cases: 21,
  documents: 103, // + ownership proof and factory evidence for the 13 verified spec-11 suppliers (UX-33)
  // + M2: 4 public product documents, 1 brochure, 3 certificates (valid / expiring / expired)
  disputes: 1,
  evidence: 2,
  tickets: 3,
  ticket_messages: 6,
  kb_articles: 13, // KB-0101..0105 + 8 WF-030 Help Center articles (M2 scope §6.7)
  feature_flags: 71, // + FF_STAFF_NO_COMPANY, FF_SUPPORT_NO_ADMIN_CONSOLE, 8 M1 proposed flags, 2 M1 review flags,
  // 11 M2 proposed flags, 2 M2 release switches and FF_SEARCH_RANKING_BOOSTS (B-66) (all off)
  system_settings: 10,
  fx_rates: 2,
  flag_rules: 6,
  // M1 supply side
  team_invites: 8,
  supplier_consents: 60,
  internal_notes: 4,
  moderation_appeals: 1,
  flag_hits: 3,
  product_imports: 0,
  // M2 discovery
  addresses: 6,
  search_synonyms: 28,
  saved_items: 17,
  saved_searches: 7,
  recent_views: 17,
};

let first: Record<string, number>;

beforeAll(async () => {
  ({ db, url, drop } = await isolatedDatabase("seed"));
  runSeed(url);
  first = await tableCounts(Object.keys(EXPECTED), db);
}, 180_000);

afterAll(async () => {
  await drop();
});

describe("seed (fictional, docs/spec/11-sample-data.md)", () => {
  it("produces the expected row counts", () => {
    expect(first).toEqual(EXPECTED);
  });

  it("is idempotent: a second run changes nothing", async () => {
    const auditBefore = await db.auditLog.count();
    runSeed(url);
    expect(await tableCounts(Object.keys(EXPECTED), db)).toEqual(first);
    expect(await db.auditLog.count()).toBe(auditBefore);
  }, 180_000);

  it("BR-CAT-03: the top-level categories are exactly the 12 launch categories of spec 01, active and public", async () => {
    const top = await db.category.findMany({
      where: { parentId: null },
      orderBy: { position: "asc" },
      select: { name: true, status: true, visibility: true, _count: { select: { children: true } } },
    });
    expect(top.map((c) => c.name)).toEqual([
      "Garments & Textiles",
      "Home Textiles",
      "Jute Products",
      "Leather Goods",
      "Footwear",
      "Handicrafts",
      "Agro-products",
      "Light Engineering",
      "Ceramics",
      "Packaging",
      "Furniture",
      "Seafood & Processed Food",
    ]);
    for (const c of top) {
      expect(c).toMatchObject({ status: "active", visibility: "public" });
      expect(c._count.children).toBeGreaterThan(0);
    }
  });

  it("seeds the spec 11 companies, buyers and records with consistent statuses", async () => {
    const sup = await db.supplierCompany.findMany({
      orderBy: { publicId: "asc" },
      select: { publicId: true },
    });
    // Spec 11 SUP-1001..1014 plus the M1 verification-state suppliers SUP-1015..1021.
    expect(sup.map((s) => s.publicId)).toEqual(
      Array.from({ length: 21 }, (_, i) => `SUP-${1001 + i}`),
    );
    const buy = await db.buyerCompany.findMany({
      where: { publicId: { lte: "BUY-2008" } },
      orderBy: { publicId: "asc" },
    });
    expect(buy.map((b) => b.publicId)).toEqual(
      Array.from({ length: 8 }, (_, i) => `BUY-${2001 + i}`),
    );
    expect(
      (await db.supplierCompany.findUniqueOrThrow({ where: { publicId: "SUP-1014" } }))
        .verificationLevel,
    ).toBe("unverified");

    const orders = await db.order.findMany({ include: { items: true } });
    const status = Object.fromEntries(orders.map((o) => [o.publicId, o.status]));
    expect(status).toMatchObject({
      "ORD-24018": "in_transit",
      "ORD-24011": "processing",
      "ORD-23987": "delivered",
      "ORD-23950": "payment_cleared",
      "ORD-23902": "completed",
    });
    for (const o of orders)
      expect(
        o.items.reduce((s, i) => s + i.lineTotalMinor, 0n),
        o.publicId,
      ).toBe(o.subtotalMinor);
    const o24018 = orders.find((o) => o.publicId === "ORD-24018")!;
    expect(o24018.totalMinor).toBe(1_656_000n); // 12,000 pcs x $1.38 = $16,560
    expect(orders.find((o) => o.publicId === "ORD-23871")?.hasOpenDispute).toBe(true);
    expect(orders.find((o) => o.publicId === "ORD-24002")?.currency).toBe("BDT");

    const rfq = await db.rfq.findUniqueOrThrow({
      where: { publicId: "RFQ-8821" },
      include: { quotations: true },
    });
    expect(rfq.quotations).toHaveLength(7);
    expect(rfq.quoteCount).toBe(7);
    expect(rfq.quotations.find((q) => q.publicId === "QT-1040")).toMatchObject({
      shortlisted: true,
      totalMinor: 1_656_000n,
    });
    expect(rfq.quotations.find((q) => q.publicId === "QT-1042")?.status).toBe("revision_requested");

    const dsp = await db.dispute.findUniqueOrThrow({
      where: { publicId: "DSP-0107" },
      include: { owner: true, order: true },
    });
    expect(dsp).toMatchObject({ status: "investigating", amountClaimedMinor: 25_600n });
    expect(dsp.owner?.name).toBe("Sabbir Rahman");
    expect(dsp.order.publicId).toBe("ORD-23871");

    const t = await db.ticket.findUniqueOrThrow({
      where: { publicId: "TKT-8821" },
      include: { assignee: true },
    });
    expect(t).toMatchObject({ priority: "high", status: "assigned" });
    expect(t.assignee?.name).toBe("Mitu Chowdhury");

    const vc = await db.verificationCase.findUniqueOrThrow({
      where: { publicId: "VC-311" },
      include: { documents: true },
    });
    expect(vc.status).toBe("info_requested");
    expect(vc.documents.map((x) => x.status).sort()).toEqual([
      "approved",
      "info_requested",
      "pending_review",
    ]);

    const stl = await db.settlement.findUniqueOrThrow({ where: { publicId: "STL-0409" } });
    expect(stl.requiresSecondApproval).toBe(true);
    expect(stl.firstApprovedById).not.toBe(stl.secondApprovedById);
    expect(
      (await db.settlement.findUniqueOrThrow({ where: { publicId: "STL-0412" } })).status,
    ).toBe("processing");
  });

  it("covers every customer and staff role with an @example.test account and a Better Auth credential", async () => {
    const users = await db.user.findMany({
      include: { accounts: true, memberships: true, staffRoles: true },
    });
    for (const u of users) {
      expect(u.email, u.email).toMatch(/@example\.test$/);
      expect(u.status).toBe("active");
      const cred = u.accounts.find((a) => a.providerId === "credential");
      expect(cred?.password, u.email).toMatch(/^[0-9a-f]{32}:[0-9a-f]{128}$/); // Better Auth scrypt "salt:key"
    }
    const supplierRoles = new Set(
      users.flatMap((u) =>
        u.memberships.filter((m) => m.companyKind === "supplier").map((m) => m.role),
      ),
    );
    expect([...supplierRoles].sort()).toEqual([
      "finance",
      "logistics",
      "manager",
      "owner",
      "sales",
      "viewer",
    ]);
    const buyerRoles = new Set(
      users.flatMap((u) =>
        u.memberships.filter((m) => m.companyKind === "buyer").map((m) => m.role),
      ),
    );
    expect([...buyerRoles].sort()).toEqual(["manager", "owner", "viewer"]);
    const staff = new Set(users.flatMap((u) => u.staffRoles.map((r) => r.role)));
    expect([...staff].sort()).toEqual([
      "disputes",
      "finance",
      "moderator",
      "operations",
      "super_admin",
      "support",
      "verification",
    ]);
  });

  it("keeps public-ID counters above every seeded ID; proposed flags off, D-10 flags on (D-10)", async () => {
    const counters = Object.fromEntries(
      (await db.idCounter.findMany()).map((c) => [c.prefix, c.value]),
    );
    expect(counters.ORD).toBeGreaterThanOrEqual(24018n);
    expect(counters.RFQ).toBeGreaterThanOrEqual(8821n);
    expect(counters.SUP).toBeGreaterThanOrEqual(1014n);
    const flags = await db.featureFlag.findMany({ select: { key: true, enabled: true } });
    // Every registered flag has a row; only the D-10 proposed-screen flags are on (BR-GEN-19).
    expect(flags.map((f) => f.key).sort()).toEqual([...FLAG_KEYS].sort());
    expect(flags.filter((f) => f.enabled).map((f) => f.key).sort()).toEqual(
      D10_FLAGS.map((f) => f.key).sort(),
    );
  });

  it("supports full-text and trigram search over the seeded catalog", async () => {
    const fts = await db.$queryRaw<{ public_id: string }[]>`
      SELECT public_id FROM products WHERE status = 'approved' AND search_vector @@ plainto_tsquery('english', 'jute') ORDER BY public_id`;
    // M2: the jute yarn and tote lines, and the seagrass rug (jute binding) join the two spec 11 jute products.
    expect(fts.map((r) => r.public_id)).toEqual(["PRD-5101", "PRD-5102", "PRD-5103", "PRD-5104", "PRD-5703"]);
    const tri = await db.$queryRaw<{ public_id: string }[]>`
      SELECT public_id FROM supplier_companies WHERE legal_name % 'Ananta Aparels' ORDER BY public_id`;
    expect(tri.map((r) => r.public_id)).toContain("SUP-1002");
  });

  it("UX-25 / BR-PRD-04: every non-draft product has stored images (>= 800 px, 1:1 or 4:3) served by upload id", async () => {
    const products = await db.product.findMany({
      where: { status: { not: "draft" } },
      select: { publicId: true, id: true, images: { include: { fileObject: true }, orderBy: { position: "asc" } } },
    });
    expect(products).toHaveLength(44); // 20 spec 11 / M1 non-draft products + 24 M2 products
    for (const p of products) {
      const stored = p.images.filter((i) => i.fileObject);
      // PRD-6305 is "changes requested" with the moderator asking for a third image.
      expect(stored.length, p.publicId).toBe(p.publicId === "PRD-6305" ? 2 : 3);
      for (const i of stored) {
        const f = i.fileObject!;
        expect(f, p.publicId).toMatchObject({
          purpose: "product_image",
          visibility: "public",
          status: "attached",
          attachedType: "Product",
          attachedId: p.id,
          mime: "image/png",
          deletedAt: null,
        });
        expect(i.url).toBe(`/api/v1/files/${f.id}`);
        const bytes = readFileSync(resolve(import.meta.dirname, "..", "..", "..", ".local", "uploads", f.storageKey));
        expect(bytes.length).toBe(f.sizeBytes);
        const width = bytes.readUInt32BE(16);
        const height = bytes.readUInt32BE(20);
        expect(productImageDimensionIssue(width, height), `${p.publicId} ${width}x${height}`).toBeNull();
      }
    }
  });

  it("UX-26: every seeded flag rule has a renderable { matchType, config } condition", async () => {
    const rules = await db.flagRule.findMany({ select: { publicId: true, conditions: true, description: true } });
    expect(rules).toHaveLength(6);
    for (const r of rules) {
      const c = r.conditions as { matchType?: string; config?: Record<string, unknown> };
      const cfg = (c.config ?? {}) as { keywords?: string[]; fields?: string[]; field?: string; min?: number; max?: number };
      expect(["keyword_any", "field_missing", "numeric_range", "document_expired"], r.publicId).toContain(c.matchType);
      if (c.matchType === "keyword_any") expect(cfg.keywords?.length, r.publicId).toBeGreaterThan(0);
      if (c.matchType === "field_missing") expect(cfg.fields?.length, r.publicId).toBeGreaterThan(0);
      if (c.matchType === "numeric_range") {
        expect(cfg.field, r.publicId).toBeTruthy();
        expect(cfg.min !== undefined || cfg.max !== undefined, r.publicId).toBe(true);
      }
      expect(r.description ?? "", r.publicId).not.toMatch(/FF_[A-Z_]+/);
    }
  });

  it("NF-9: the flag-rule repair changes name and description only together with the old seed conditions", async () => {
    const rules = SEED_FLAG_RULES.slice(0, 3); // FR-0001..0003: old seed name differs, old description null
    const ids = rules.map((r) => uid(r.publicId));
    const snapshot = await db.flagRule.findMany({ where: { id: { in: ids } } });
    const staffConditions = { matchType: "keyword_any", config: { keywords: ["staff edit (fictional)"] } };
    try {
      const [untouched, staffEdited, renamed] = rules;
      // An untouched old seed row: conditions, name and the missing description are all repaired.
      await db.flagRule.update({
        where: { id: uid(untouched!.publicId) },
        data: { conditions: untouched!.legacy.conditions, name: untouched!.legacy.name, description: null },
      });
      // Staff saved new conditions but kept the old seed name, with no description: nothing is changed.
      await db.flagRule.update({
        where: { id: uid(staffEdited!.publicId) },
        data: { conditions: staffConditions, name: staffEdited!.legacy.name, description: null },
      });
      // Old conditions but a staff name and no description: only the conditions are repaired.
      await db.flagRule.update({
        where: { id: uid(renamed!.publicId) },
        data: { conditions: renamed!.legacy.conditions, name: "Staff renamed rule (fictional)", description: null },
      });

      await seedFlagRules(db);

      expect(await db.flagRule.findUniqueOrThrow({ where: { id: uid(untouched!.publicId) } })).toMatchObject({
        name: untouched!.name,
        description: untouched!.description,
        conditions: { matchType: untouched!.matchType, config: untouched!.config },
      });
      expect(await db.flagRule.findUniqueOrThrow({ where: { id: uid(staffEdited!.publicId) } })).toMatchObject({
        name: staffEdited!.legacy.name,
        description: null,
        conditions: staffConditions,
      });
      expect(await db.flagRule.findUniqueOrThrow({ where: { id: uid(renamed!.publicId) } })).toMatchObject({
        name: "Staff renamed rule (fictional)",
        description: null,
        conditions: { matchType: renamed!.matchType, config: renamed!.config },
      });
    } finally {
      for (const row of snapshot) {
        await db.flagRule.update({
          where: { id: row.id },
          data: { name: row.name, description: row.description, conditions: row.conditions as never },
        });
      }
    }
  });

  it("UX-33: spec 11 suppliers hold an approved document for every kind their level requires", async () => {
    const sups = await db.supplierCompany.findMany({
      where: { publicId: { lte: "SUP-1014" } },
      select: { publicId: true, id: true, verificationLevel: true },
    });
    for (const s of sups) {
      const docs = await db.document.findMany({
        where: { ownerType: "supplier_company", ownerId: s.id, deletedAt: null, status: { in: ["approved", "expiring"] } },
        select: { kind: true },
      });
      const have = new Set(docs.map((d) => d.kind as string));
      const missing = requiredDocumentKinds(s.verificationLevel as VerificationLevelValue).filter((k) => !have.has(k));
      expect(missing, s.publicId).toEqual([]);
    }
  });

  it("M2 (scope §6, D8): at least 36 live products, every launch category covered, filter coverage", async () => {
    const live = await db.$queryRaw<{ public_id: string; top: string; currency: string; price_type: string; stock_type: string; lead_time_days: number; incoterms: string[]; certifications: string[] }[]>`
      SELECT p.public_id, COALESCE(gp.slug, pc.slug, c.slug) AS top, p.currency, p.price_type::text, p.stock_type::text,
             p.lead_time_days, p.incoterms, p.certifications
      FROM products p
      JOIN supplier_companies s ON s.id = p.supplier_id
      JOIN categories c ON c.id = p.category_id
      LEFT JOIN categories pc ON pc.id = c.parent_id
      LEFT JOIN categories gp ON gp.id = pc.parent_id
      WHERE p.status = 'approved' AND p.deleted_at IS NULL AND s.status = 'active'
        AND s.verification_level <> 'unverified' AND s.deleted_at IS NULL`;
    expect(live.length).toBeGreaterThanOrEqual(36);
    expect(new Set(live.map((p) => p.top)).size).toBe(12);
    expect(live.some((p) => p.currency === "BDT")).toBe(true);
    expect(live.some((p) => p.stock_type === "in_stock")).toBe(true);
    expect(live.some((p) => p.stock_type === "made_to_order")).toBe(true);
    for (const [lo, hi] of [[0, 15], [16, 30], [31, 60], [61, 365]])
      expect(live.some((p) => p.lead_time_days >= lo! && p.lead_time_days <= hi!), `lead ${lo}-${hi}`).toBe(true);
    for (const cert of ["OEKO-TEX", "GOTS", "BSCI", "WRAP", "ISO 9001", "HACCP", "FSC"])
      expect(live.some((p) => p.certifications.includes(cert)), cert).toBe(true);
    expect(new Set(live.flatMap((p) => p.incoterms)).size).toBeGreaterThanOrEqual(5);
    const tiered = await db.product.findUniqueOrThrow({ where: { publicId: "PRD-5203" } });
    expect(tiered.priceType).toBe("tiered");
    const tiers = tiered.priceTiers as { minQty: number; unitPrice: { amountMinor: number; currency: string } }[];
    expect(tiers.map((t) => t.unitPrice.amountMinor)).toEqual([520, 480, 450]);
    expect([tiered.priceMinMinor, tiered.priceMaxMinor]).toEqual([450n, 520n]);
  });

  it("M2 search (BR-GEN-17): keywords are in the product tsvector, suppliers have one, synonyms are seeded both ways", async () => {
    // "haldi" is only a keyword of PRD-5802 (not in its name or description).
    const kw = await db.$queryRaw<{ public_id: string }[]>`
      SELECT public_id FROM products WHERE search_vector @@ plainto_tsquery('english', 'haldi') ORDER BY public_id`;
    expect(kw.map((r) => r.public_id)).toEqual(["PRD-5802"]);
    const sup = await db.$queryRaw<{ public_id: string }[]>`
      SELECT public_id FROM supplier_companies WHERE search_vector @@ plainto_tsquery('english', 'kantha') ORDER BY public_id`;
    expect(sup.map((r) => r.public_id)).toEqual(["SUP-1007"]);
    const syn = Object.fromEntries(
      (await db.searchSynonym.findMany({ where: { term: { in: ["hessian", "jute", "tee", "t-shirt"] } } })).map((r) => [r.term, r.synonyms]),
    );
    expect(syn.hessian).toContain("jute");
    expect(syn.jute).toContain("hessian");
    expect(syn.tee).toContain("t-shirt");
    expect(syn["t-shirt"]).toContain("tee");
    // CHECK search_synonyms_ck: normalised terms only.
    await expect(
      db.searchSynonym.create({ data: { id: uid("syn:test:upper"), term: "Hessian Cloth", synonyms: ["jute"] } }),
    ).rejects.toThrow();
  });

  it("M2: three featured suppliers in slot order; contact visibility covers public, buyers_only and hidden", async () => {
    const featured = await db.supplierCompany.findMany({
      where: { featured: true },
      orderBy: { featuredPosition: "asc" },
      select: { publicId: true, featuredAt: true },
    });
    expect(featured.map((s) => s.publicId)).toEqual(["SUP-1001", "SUP-1002", "SUP-1006"]);
    for (const s of featured) expect(s.featuredAt).not.toBeNull();
    const vis = new Set((await db.supplierCompany.findMany({ select: { contactVisibility: true } })).map((s) => s.contactVisibility));
    expect([...vis].sort()).toEqual(["buyers_only", "hidden", "public"]);
    // CHECK supplier_companies_featured_ck: featured needs featured_at.
    await expect(
      db.supplierCompany.update({ where: { publicId: "SUP-1003" }, data: { featured: true } }),
    ).rejects.toThrow();
  });

  it("M2 (S1, BR-ACC-15): buyer addresses with one live default per company and type", async () => {
    const hh = await db.address.findMany({ where: { buyerCompanyId: uid("BUY-2001"), deletedAt: null } });
    expect(hh.filter((a) => a.type === "ship_to")).toHaveLength(2);
    expect(hh.filter((a) => a.type === "ship_to" && a.isDefault)).toHaveLength(1);
    expect(hh.filter((a) => a.type === "bill_to" && a.isDefault)).toHaveLength(1);
    const second = hh.find((a) => a.type === "ship_to" && !a.isDefault)!;
    await expect(db.address.update({ where: { id: second.id }, data: { isDefault: true } })).rejects.toThrow();
    // BUY-2002 (Daniel Brooks) keeps empty address, saved and recent lists for the empty states.
    const daniel = await db.user.findUniqueOrThrow({
      where: { email: "daniel.brooks@example.test" },
      include: { savedItems: true, savedSearches: true, recentViews: true },
    });
    expect([daniel.savedItems.length, daniel.savedSearches.length, daniel.recentViews.length]).toEqual([0, 0, 0]);
    expect(await db.address.count({ where: { buyerCompanyId: uid("BUY-2002") } })).toBe(0);
    const kinds = new Set((await db.savedSearch.findMany({ select: { kind: true } })).map((s) => s.kind));
    expect([...kinds].sort()).toEqual(["filter_set", "search"]);
  });

  it("M2 review R-2/UX-8, UX-9: Emma has a filter set without q; buyer companies carry the owner as contact (repair fills only empty fields)", async () => {
    const fs = await db.savedSearch.findMany({ where: { kind: "filter_set", user: { email: "emma.schneider@example.test" } } });
    expect(fs).toHaveLength(1);
    expect(fs[0]!.query).not.toHaveProperty("q");
    const companies = await db.buyerCompany.findMany({ where: { publicId: { startsWith: "BUY-" } }, include: { contactUser: true } });
    expect(companies.length).toBeGreaterThanOrEqual(8);
    for (const c of companies) {
      expect(c.contactName, c.publicId).toBe(c.contactUser!.name);
      expect(c.contactEmail, c.publicId).toBe(c.contactUser!.email);
      expect(c.contactEmail!.endsWith("@example.test")).toBe(true);
      expect(c.contactPhone, c.publicId).toMatch(/^\+[1-9][0-9]{6,14}$/);
    }
    const id = uid("BUY-2001");
    const before = await db.buyerCompany.findUniqueOrThrow({ where: { id } });
    try {
      await db.buyerCompany.update({ where: { id }, data: { contactPhone: null, contactName: "", contactEmail: "edited@example.test" } });
      await repairSeedBuyerContacts(db);
      const after = await db.buyerCompany.findUniqueOrThrow({ where: { id } });
      expect(after).toMatchObject({ contactPhone: before.contactPhone, contactName: before.contactName, contactEmail: "edited@example.test" });
    } finally {
      await db.buyerCompany.update({ where: { id }, data: { contactPhone: before.contactPhone, contactName: before.contactName, contactEmail: before.contactEmail } });
    }
  });

  it("M2 (C6): public product documents and catalogs have their own public stored file", async () => {
    const docs = await db.document.findMany({
      where: { visibility: "public", kind: { in: ["spec_sheet", "test_report", "catalog", "brochure"] }, deletedAt: null, status: "approved" },
      include: { fileObject: true },
    });
    const byKey = docs.map((d) => `${d.kind}`);
    expect(byKey.filter((k) => k === "spec_sheet")).toHaveLength(2);
    expect(byKey.filter((k) => k === "test_report")).toHaveLength(2);
    for (const d of docs) expect(d.fileObject, d.id).toMatchObject({ visibility: "public", status: "attached" });
  });

  it("M2: verified spec 11 suppliers have a stored logo, cover and three captioned factory photos", async () => {
    const sups = await db.supplierCompany.findMany({
      where: { publicId: { lte: "SUP-1014" } },
      select: { id: true, publicId: true, verificationLevel: true, logoUrl: true, coverUrl: true, photoUrls: true, photoDetails: true },
    });
    for (const s of sups) {
      if (s.verificationLevel === "unverified") {
        expect([s.logoUrl, s.coverUrl, s.photoUrls.length], s.publicId).toEqual([null, null, 0]); // B-61 default
        continue;
      }
      const urls = [s.logoUrl!, s.coverUrl!, ...s.photoUrls];
      expect(urls, s.publicId).toHaveLength(5);
      const ids = urls.map((u) => u.replace("/api/v1/files/", ""));
      const files = await db.fileObject.findMany({ where: { id: { in: ids } } });
      expect(files.map((f) => f.purpose).sort(), s.publicId).toEqual([
        "company_cover",
        "company_logo",
        "company_photo",
        "company_photo",
        "company_photo",
      ]);
      for (const f of files)
        expect(f, s.publicId).toMatchObject({
          visibility: "public",
          status: "attached",
          attachedType: "SupplierCompany",
          attachedId: s.id,
          mime: "image/png",
        });
      const details = s.photoDetails as { uploadId: string; kind: string; caption: string }[];
      expect(details.map((d) => d.uploadId), s.publicId).toEqual(ids.slice(2));
      expect(details.map((d) => d.kind)).toEqual(["factory", "production", "office"]);
    }
  });

  it("M2 (WF-030, scope §6.7): DRAFT help articles in the four WF-030 categories, two tagged product-faq", async () => {
    const kb = await db.kbArticle.findMany({ where: { status: "published", deletedAt: null } });
    expect(new Set(kb.map((k) => k.category))).toEqual(
      new Set(["RFQs & Quotations", "Orders & order requests", "Shipping & Delivery", "Verification & Trust"]),
    );
    for (const k of kb) expect(k.body, k.publicId).toMatch(/^DRAFT: /);
    expect(kb.filter((k) => k.tags.includes("product-faq")).map((k) => k.publicId).sort()).toEqual(["KB-0112", "KB-0113"]);
  });
});

