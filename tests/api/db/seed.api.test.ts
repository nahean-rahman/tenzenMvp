import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  APPROVED_FLAGS,
  D10_FLAGS,
  DISPUTE_STATUSES,
  FLAG_KEYS,
  ORDER_DOCUMENT_KINDS,
  ORDER_STATUSES,
  PAYMENT_STATUSES,
  SETTLEMENT_STATUSES,
  TICKET_STATUSES,
  disputeMachine,
  paymentMachine,
  ticketMachine,
  type StatusMachine,
  productImageDimensionIssue,
  requiredDocumentKinds,
  type VerificationLevelValue,
} from "@tenzen/shared";
import type { PrismaClient } from "@tenzen/db";
import { imageSize } from "../../../apps/web/src/server/images/reencode";
import { isolatedDatabase, runSeed, tableCounts } from "./_helpers";
import { SEED_FLAG_RULES, seedFlagRules } from "../../../packages/db/seed/flag-rules";
import { NOW, addDays, uid } from "../../../packages/db/seed/helpers";
import { repairSeedBuyerContacts } from "../../../packages/db/seed/repair";
import * as seedOps from "../../../packages/db/seed/ops";
import {
  APPROVED_FEATURE_FLAGS,
  M3_FEATURE_FLAGS,
  M4_FEATURE_FLAGS,
  M5_FEATURE_FLAGS,
} from "../../../packages/db/seed/ops";
import { NOTIFICATION_EVENT_KEYS } from "../../../packages/db/seed/data/money-support";

// The seed runs in its own fresh database: other API tests insert users, companies and categories into the
// shared run database, so exact counts there would depend on test file order.
let db: PrismaClient;
let url: string;
let drop: () => Promise<void>;

const EXPECTED: Record<string, number> = {
  // 37 spec 11 accounts + 7 M1 supplier owners (SUP-1015..1021) + M4: owner of suspended SUP-1022 + M5: a second
  // Finance user (two-person rule, BR-FIN-04)
  users: 46,
  accounts: 46,
  staff_role_assignments: 9,
  supplier_companies: 22, // + M4: SUP-1022, suspended after its order was accepted (BR-SUP-04)
  memberships: 37, // + M4: SUP-1022 owner
  categories: 51,
  category_attributes: 41,
  hs_codes: 43,
  category_hs_codes: 39,
  products: 45, // + 24 approved M2 products from spec 11 "Main products" (scope D8)
  product_revisions: 45,
  product_images: 133, // 42 sample rows + a 3rd stored image for 19 non-draft products (UX-25; PRD-6305 keeps 2) + 3 x 24 M2
  collections: 2,
  inquiries: 10, // + M3: INQ-3307 quoted, 3308 closed, 3309 converted to RFQ, 3310 sent (unanswered, flagged)
  // + M3: 11 inquiry messages (INQ-3303 thread + the four new inquiries); + M4: 3 on ORD-24045; + M5: 20 dispute
  // thread messages (DSP-0108..0116)
  messages: 48,
  rfqs: 8, // + M3: RFQ-8822..8828
  quotations: 24, // + M3: 9 head rows QT-1047..1055 and the revision snapshot QT-1047-v1
  // + M3: ORD-24019 created on accepting QT-1050; + M4: ORD-24040..24054 (every status and side state); + M5:
  // ORD-24060..24069 (payment, settlement and dispute cases)
  orders: 33,
  order_items: 33,
  shipments: 22, // + M4: SHP-7736..7740, 7742, 7743 (7741 is a wireframe-only id); + M5: SHP-7744..7751, 7753, 7754
  // - SHP-7731 `preparing` (shipments start in `ready`, D4) + 11 machine steps added to SHP-7732..7735 + 36 M4 events
  // + 71 M5 events
  shipment_events: 138,
  payments: 27, // D1: one record per accepted order; - ORD-24002 (still pending, no record) + 11 M4 + 10 M5 orders
  // M4 timeline (D8) of all 23 orders, + M5: the timeline of the 10 M5 orders and the payment history (`payment_status`)
  // of the spec 11 and M5 payments
  order_events: 461,
  carriers: 10, // spec 11 reference list (CARR-01)
  settlements: 5, // + M5: STL-0414 (Scheduled, BDT), STL-0415 (Scheduled, > $50,000, one approval), STL-0416 (Failed)
  settlement_items: 5,
  invoices: 11, // + M5: INV-4407..4411 recorded by Finance (D6)
  verification_cases: 21,
  documents: 119, // + ownership proof and factory evidence for the 13 verified spec-11 suppliers (UX-33)
  // + M4: 16 order and shipment documents covering every OrderDocumentKind
  // + M2: 4 public product documents, 1 brochure, 3 certificates (valid / expiring / expired)
  // + M4: DSP-0108 open on ORD-24047 (delivered 8 days ago); + M5: DSP-0109/0110/0111/0113/0115/0116
  disputes: 8,
  evidence: 15, // + M5: both sides on every M5 dispute, the buyer's photos on DSP-0108
  tickets: 11, // + M5: TKT-8822..8825, 8827..8829, 8831
  ticket_messages: 22,
  kb_articles: 15, // KB-0101..0105 + 8 WF-030 Help Center articles (M2 scope §6.7) + M5: KB-0114/0115 drafts
  feature_flags: 99, // + FF_STAFF_NO_COMPANY, FF_SUPPORT_NO_ADMIN_CONSOLE, 8 M1 proposed flags, 2 M1 review flags,
  // 11 M2 proposed flags and FF_SEARCH_RANKING_BOOSTS (B-66), 10 M3 proposed flags and 11 M4 proposed flags
  // (B-84..B-92, T4-08; B-94, B-95, T4-43). The release switches (M3 quoting, M4 orders: T5-00, M5 scope §9 D1;
  // M5 money and support: T6-00, ADR-007 §8) were removed, so the seed no longer writes them.
  // + 7 M5 proposed flags (B-31, B-58, B-96..B-99, B-101) + 2 from the M5 review fix loop (B-102, B-103; T5-28).
  // (all off)
  system_settings: 10,
  fx_rates: 2,
  flag_rules: 6,
  // M1 supply side
  team_invites: 8,
  supplier_consents: 60,
  internal_notes: 4,
  moderation_appeals: 1,
  flag_hits: 8, // + M3: the open manual trade flag on INQ-3310; + M4: 4 open Ops order flags (BR-ORD-23)
  product_imports: 0,
  // M2 discovery
  addresses: 7, // + M4 review (UX-16): BUY-2004's ship-to for the seeded cart Draft ORD-24040
  search_synonyms: 28,
  saved_items: 17,
  saved_searches: 7,
  recent_views: 17,
  // M3 quoting
  rfq_invites: 2,
  rfq_dismissals: 0,
  trade_cases: 1,
  trade_notes: 3, // + M4: one order note, one shipment note
  quotation_templates: 0,
  saved_replies: 0,
  // M5 money, trust, support (T5-05)
  dispute_events: 76,
  ticket_events: 38,
  ticket_escalations: 1,
  canned_responses: 6,
  notification_templates: 34, // 17 event keys x (in_app, email)
  sla_policies: 4, // BR-TKT-02
  escalation_rules: 2, // D-10 (FF_SLA_ESCALATION_RULES)
  support_agent_profiles: 2, // D-10 (FF_SUPPORT_SETTINGS)
  custom_roles: 0, // created in the app only (BR-ADM-04)
  custom_role_permissions: 0,
  custom_role_assignments: 0,
  payment_receipts: 0, // B-19 (FF_PAYMENT_RECEIPTS off)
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
    // Spec 11 SUP-1001..1014 plus the M1 verification-state suppliers SUP-1015..1021 and the M4 suspended SUP-1022.
    expect(sup.map((s) => s.publicId)).toEqual(
      Array.from({ length: 22 }, (_, i) => `SUP-${1001 + i}`),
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

  it("keeps public-ID counters above every seeded ID; proposed flags off, D-10 and D-31 approved flags on (D-10, D-31)", async () => {
    const counters = Object.fromEntries(
      (await db.idCounter.findMany()).map((c) => [c.prefix, c.value]),
    );
    expect(counters.ORD).toBeGreaterThanOrEqual(24018n);
    expect(counters.RFQ).toBeGreaterThanOrEqual(8821n);
    expect(counters.SUP).toBeGreaterThanOrEqual(1014n);
    const flags = await db.featureFlag.findMany({ select: { key: true, enabled: true } });
    // Every registered flag has a row; only the D-10 proposed-screen flags are on (BR-GEN-19). The M3 flags are seeded
    // (off) before T3-08 registers them in @tenzen/shared; the union keeps this exact once they are registered.
    // The M4 proposed flags (B-84..B-92) are registered by T4-08 and seeded off in the same change.
    // The M5 proposed flags (B-31, B-58, B-96..B-99, B-101) are seeded off (T5-05) before T5-07 registers them.
    const m3 = [...M3_FEATURE_FLAGS, ...M4_FEATURE_FLAGS, ...M5_FEATURE_FLAGS];
    expect(M4_FEATURE_FLAGS).toHaveLength(11);
    // + FF_FX_RATE_SANITY_BAND (B-102) and FF_SETTLEMENT_AGGREGATE_THRESHOLD (B-103) from the M5 review fix loop (T5-28).
    expect(M5_FEATURE_FLAGS).toHaveLength(9);
    // No release switch is seeded or exported any more (T5-00, T6-00): no row key starts with FF_RELEASE_.
    expect("RELEASE_FEATURE_FLAGS" in seedOps).toBe(false);
    expect(flags.filter((f) => f.key.startsWith("FF_RELEASE_"))).toEqual([]);
    expect(flags.map((f) => f.key).sort()).toEqual([...new Set([...FLAG_KEYS, ...m3])].sort());
    // D-31: the approved flags are seeded on; the seed mirror equals APPROVED_FLAGS in @tenzen/shared.
    expect([...APPROVED_FEATURE_FLAGS].sort()).toEqual([...APPROVED_FLAGS].sort());
    const approved = new Set<string>(APPROVED_FLAGS);
    for (const key of m3) expect(flags.find((f) => f.key === key)?.enabled, key).toBe(approved.has(key));
    expect(flags.filter((f) => f.enabled).map((f) => f.key).sort()).toEqual(
      [...D10_FLAGS.map((f) => f.key), ...APPROVED_FLAGS].sort(),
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
          // D-29: the committed Pexels sample photos (database/seed/assets/photos) are JPEGs.
          mime: "image/jpeg",
          deletedAt: null,
        });
        expect(f.storageKey, p.publicId).toMatch(/\.jpg$/);
        expect(i.url).toBe(`/api/v1/files/${f.id}`);
        const bytes = readFileSync(resolve(import.meta.dirname, "..", "..", "..", ".local", "uploads", f.storageKey));
        expect(bytes.length).toBe(f.sizeBytes);
        // Decoded with the upload path's own reader, so the stored bytes really are a valid image of that size.
        const { width, height } = await imageSize(bytes);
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
    // UX-16 (M4): BUY-2004 (James Whitaker) has a default ship-to, so his seeded cart Draft ORD-24040 can be checked out.
    expect(await db.address.count({ where: { buyerCompanyId: uid("BUY-2004"), type: "ship_to", isDefault: true, deletedAt: null } })).toBe(1);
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
          // D-29: cover and factory photos are Pexels sample photos; the logo stays a labelled placeholder.
          mime: f.purpose === "company_logo" ? "image/png" : "image/jpeg",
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

  it("M3 (scope §5, T3-05): trade records in every status, consistent across RFQ, quotation, inquiry and order", async () => {
    const rfqs = await db.rfq.findMany({
      where: { publicId: { gte: "RFQ-8821", lte: "RFQ-8828" } },
      include: { quotations: true, invites: { include: { supplier: true } } },
      orderBy: { publicId: "asc" },
    });
    const rfq = Object.fromEntries(rfqs.map((r) => [r.publicId, r]));
    expect(Object.fromEntries(rfqs.map((r) => [r.publicId, [r.status, r.visibility]]))).toEqual({
      "RFQ-8821": ["shortlisted", "all_verified"],
      "RFQ-8822": ["published", "all_verified"],
      "RFQ-8823": ["quotes_received", "exporters_only"],
      "RFQ-8824": ["quotes_received", "invited"],
      "RFQ-8825": ["awarded", "all_verified"],
      "RFQ-8826": ["draft", "all_verified"],
      "RFQ-8827": ["expired", "all_verified"],
      "RFQ-8828": ["published", "all_verified"],
    });
    for (const r of rfqs) {
      const heads = r.quotations.filter((q) => q.parentQuotationId === null);
      // quote_count = submitted head quotations; an RFQ with one is at least Quotes Received.
      expect(r.quoteCount, r.publicId).toBe(heads.filter((q) => q.submittedAt !== null).length);
      if (r.quoteCount > 0) expect(["published", "draft"], r.publicId).not.toContain(r.status);
      if (r.status !== "draft") expect(r.publishedAt, r.publicId).not.toBeNull();
    }

    // J2 (WORKFLOWS): RFQ-8822 is open, quotable for months, and >= 2 active Verified+ suppliers have its category as a
    // main category; the unverified SUP-1014 matches too and is locked out of quoting (BR-VER-13).
    const j2 = rfq["RFQ-8822"]!;
    expect(j2.quoteCount).toBe(0);
    expect(j2.deadline!.getTime()).toBeGreaterThan(new Date("2027-02-01T00:00:00Z").getTime());
    const matching = await db.supplierCompany.findMany({
      where: { mainCategories: { has: j2.categoryId! }, deletedAt: null },
      select: { publicId: true, status: true, verificationLevel: true },
      orderBy: { publicId: "asc" },
    });
    expect(matching.filter((s) => s.status === "active" && s.verificationLevel !== "unverified").map((s) => s.publicId)).toEqual(
      expect.arrayContaining(["SUP-1002", "SUP-1003"]),
    );
    expect(matching.find((s) => s.publicId === "SUP-1014")?.verificationLevel).toBe("unverified");

    expect(rfq["RFQ-8824"]!.invites.map((i) => i.supplier.publicId).sort()).toEqual(["SUP-1007", "SUP-1021"]);
    for (const q of rfq["RFQ-8824"]!.quotations)
      expect(rfq["RFQ-8824"]!.invites.map((i) => i.supplierId), q.publicId).toContain(q.supplierId);
    for (const q of rfq["RFQ-8823"]!.quotations) {
      const s = await db.supplierCompany.findUniqueOrThrow({ where: { id: q.supplierId } });
      expect(["verified_exporter", "audited"], q.publicId).toContain(s.verificationLevel);
    }
    const draft = rfq["RFQ-8826"]!;
    expect(draft.deadline).toBeNull();
    expect((await db.inquiry.findUniqueOrThrow({ where: { id: draft.sourceInquiryId! } })).status).toBe("converted_rfq");

    // Awarded RFQ: exactly one Accepted quotation, every other open one Not Selected, one order Pending Supplier
    // Acceptance with the quotation's money (ADR-008 §4).
    const awarded = rfq["RFQ-8825"]!;
    const accepted = awarded.quotations.filter((q) => q.status === "accepted");
    expect(accepted).toHaveLength(1);
    expect(awarded.awardedQuotationId).toBe(accepted[0]!.id);
    for (const q of awarded.quotations.filter((x) => x.id !== accepted[0]!.id))
      expect(q.status, q.publicId).toBe("not_selected");
    const order = await db.order.findFirstOrThrow({ where: { quotationId: accepted[0]!.id }, include: { items: true } });
    expect(order).toMatchObject({
      publicId: "ORD-24019",
      status: "pending_supplier_acceptance",
      buyerCompanyId: awarded.buyerCompanyId,
      supplierId: accepted[0]!.supplierId,
      totalMinor: accepted[0]!.totalMinor,
      currency: accepted[0]!.currency,
      shipTo: null,
    });
    expect(order.acceptanceDeadline!.getTime() - order.submittedAt!.getTime()).toBe(5 * 86_400_000);
    expect(await db.payment.count({ where: { orderId: order.id } })).toBe(0);

    // One head quotation per status (Revised is v2 with a frozen v1 snapshot, ADR-008 §7).
    const heads = await db.quotation.findMany({ where: { parentQuotationId: null } });
    expect(new Set(heads.map((q) => q.status))).toEqual(
      new Set(["draft", "submitted", "revision_requested", "revised", "accepted", "rejected", "not_selected", "expired", "withdrawn"]),
    );
    const revised = heads.find((q) => q.publicId === "QT-1047")!;
    expect(revised).toMatchObject({ status: "revised", version: 2 });
    const snap = await db.quotation.findFirstOrThrow({ where: { parentQuotationId: revised.id } });
    expect(snap).toMatchObject({ publicId: "QT-1047-v1", version: 1, status: "revision_requested", rfqId: revised.rfqId });
    expect(snap.unitPriceMinor).not.toBe(revised.unitPriceMinor);
    expect(heads.find((q) => q.status === "withdrawn")?.withdrawReason).toBeTruthy();
    expect(heads.find((q) => q.status === "draft")?.submittedAt).toBeNull();
    const expired = heads.find((q) => q.status === "expired")!;
    expect(expired.validUntil!.getTime()).toBeLessThan(new Date("2026-11-29T00:00:00Z").getTime());

    // Inquiries in every status; quoted/closed ones have a quotation; replies are recorded; unread on both sides.
    const inq = await db.inquiry.findMany({ include: { quotations: true } });
    expect(new Set(inq.map((i) => i.status))).toEqual(
      new Set(["sent", "awaiting_supplier", "replied", "quoted", "closed", "converted_rfq", "converted_order"]),
    );
    for (const i of inq.filter((x) => x.status === "quoted" || x.status === "closed"))
      expect(i.quotations.some((q) => q.submittedAt !== null), i.publicId).toBe(true);
    const closed = inq.find((i) => i.status === "closed")!;
    expect(closed.closedAt).not.toBeNull();
    expect(closed.closedById).not.toBeNull();
    const unanswered = inq.filter((i) => i.firstRepliedAt === null && i.createdAt < new Date("2026-11-27T09:00:00Z"));
    expect(unanswered.map((i) => i.publicId)).toContain("INQ-3310");
    for (const i of inq.filter((x) => ["replied", "quoted", "closed", "converted_rfq", "converted_order"].includes(x.status)))
      expect(i.firstRepliedAt, i.publicId).not.toBeNull();
    const unread = await db.message.findMany({ where: { threadType: "inquiry", readAt: null } });
    const sides = new Set<string>();
    for (const m of unread) {
      const thread = inq.find((i) => i.id === m.threadId)!;
      const fromSupplier = await db.membership.count({ where: { userId: m.senderId!, supplierCompanyId: thread.supplierId } });
      sides.add(fromSupplier ? "unread by buyer" : "unread by supplier");
    }
    expect(sides).toEqual(new Set(["unread by buyer", "unread by supplier"]));

    // BR-RFQ-14: a published RFQ with 0 quotes for more than 72 h at the seed's NOW.
    expect(
      rfqs.some((r) => r.status === "published" && r.quoteCount === 0 && r.publishedAt! < new Date("2026-11-26T09:00:00Z")),
    ).toBe(true);

    // One open trade flag (manual, off-platform payment), assigned, with a staff note.
    const hit = await db.flagHit.findFirstOrThrow({ where: { targetType: "inquiry", ruleId: null, status: "open" } });
    expect(hit).toMatchObject({ reasonCode: "off_platform_payment", targetId: inq.find((i) => i.publicId === "INQ-3310")!.id });
    expect(await db.tradeCase.count({ where: { inquiryId: hit.targetId, assignedToId: { not: null } } })).toBe(1);
    expect(await db.tradeNote.count({ where: { inquiryId: hit.targetId } })).toBe(1);

    // Every seeded M3 status change has an audit row whose `after.status` is the entity's current status.
    const rows = await db.auditLog.findMany({ where: { entityType: { in: ["Rfq", "Quotation", "Inquiry", "Order"] } } });
    const last = new Map<string, { at: Date; status: string }>();
    for (const r of rows) {
      const status = (r.after as { status?: string } | null)?.status;
      if (!status || !r.entityId) continue;
      const prev = last.get(r.entityId);
      if (!prev || prev.at < r.createdAt) last.set(r.entityId, { at: r.createdAt, status });
    }
    const m3Rfqs = rfqs.filter((r) => r.publicId !== "RFQ-8821");
    for (const r of m3Rfqs) expect(last.get(r.id)?.status, r.publicId).toBe(r.status);
    for (const q of heads.filter((x) => x.publicId >= "QT-1047" && x.status !== "draft"))
      expect(last.get(q.id)?.status, q.publicId).toBe(q.status);
    for (const i of inq.filter((x) => x.publicId >= "INQ-3307" && x.status !== "sent"))
      expect(last.get(i.id)?.status, i.publicId).toBe(i.status);
    expect(last.get(order.id)?.status).toBe("pending_supplier_acceptance");
  });

  it("M4 (scope §6, T4-05): orders in every status, timelines and audit rows that match, D1 payments, D4 shipments", async () => {
    const orders = await db.order.findMany({
      include: { shipments: { include: { events: true, carrierRef: true } }, payments: true, events: true, supplier: true },
      orderBy: { publicId: "asc" },
    });
    const by = (id: string) => orders.find((o) => o.publicId === id)!;
    // Every order status, lifecycle and side state.
    expect(new Set(orders.map((o) => o.status))).toEqual(new Set(ORDER_STATUSES));

    const audits = await db.auditLog.findMany({ where: { entityType: "Order" }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
    for (const o of orders) {
      // Timeline (D8): status entries chain from creation to the current status, in time order.
      const steps = o.events.filter((e) => e.kind === "status_changed").sort((a, b) => +a.occurredAt - +b.occurredAt);
      expect(steps[0]?.fromStatus, o.publicId).toBeNull();
      for (let i = 1; i < steps.length; i++) expect(steps[i]!.fromStatus, o.publicId).toBe(steps[i - 1]!.toStatus);
      expect(steps.at(-1)?.toStatus, o.publicId).toBe(o.status);
      // Audit: the latest order row with a status names the current status (CLAUDE.md: every state change audited).
      const last = audits.filter((a) => a.entityId === o.id && (a.after as { status?: string } | null)?.status).at(-1);
      expect((last?.after as { status: string }).status, o.publicId).toBe(o.status);
      // D1: one tracking record from acceptance; none before.
      const tracking = o.payments.filter((p) => p.createdReason === "order_accepted");
      expect(tracking, o.publicId).toHaveLength(o.acceptedAt ? 1 : 0);
      for (const p of tracking) expect([p.amountMinor, p.currency], o.publicId).toEqual([o.totalMinor, o.currency]);
      // M4 orders only: the M5 orders ORD-24060..24069 carry later payment states (asserted in the M5 test below).
      if (o.publicId >= "ORD-24040" && o.publicId <= "ORD-24054" && tracking[0])
        expect(tracking[0].status, o.publicId).toBe(o.deliveryConfirmedAt ? "pending_clearance" : "awaiting");
      // ADR-010 item 6: auto-confirm due 7 days after delivery.
      expect(o.autoConfirmDueAt?.getTime() ?? null, o.publicId).toBe(o.deliveredAt ? addDays(o.deliveredAt, 7).getTime() : null);
      // D4: every shipment starts in `ready`; its status is its latest event.
      for (const s of o.shipments) {
        const evs = [...s.events].sort((a, b) => +a.occurredAt - +b.occurredAt);
        expect(evs[0]?.status, s.publicId).toBe("ready");
        expect(evs.at(-1)?.status, s.publicId).toBe(s.status);
        expect(evs.some((e) => e.source === "carrier"), s.publicId).toBe(false); // no carrier feed (D-02)
      }
    }

    // Carriers (CARR-01): spec 11 list, https templates with {tracking}; seeded shipments with a listed carrier are linked.
    const carriers = await db.carrier.findMany({ orderBy: { position: "asc" } });
    expect(carriers.map((c) => c.name)).toEqual(["Maersk", "MSC", "CMA CGM", "Hapag-Lloyd", "ONE", "Evergreen", "DHL", "FedEx", "UPS", "Emirates SkyCargo"]);
    for (const c of carriers) expect(c.trackingUrlTemplate, c.code).toMatch(/^https:\/\/.*\{tracking\}/);
    const ships = orders.flatMap((o) => o.shipments);
    for (const s of ships) if (carriers.some((c) => c.name === s.carrier)) expect(s.carrierRef?.name, s.publicId).toBe(s.carrier);

    // The T4-05 special cases.
    const late = by("ORD-24041");
    expect([late.status, late.submittedAt!.getTime()]).toEqual(["pending_supplier_acceptance", addDays(NOW, -4).getTime()]);
    expect(ships.some((s) => s.status === "picked_up" && !s.trackingNumber && s.missingTracking)).toBe(true);
    expect(ships.find((s) => s.delayed)).toMatchObject({ delayReason: expect.any(String), newEta: expect.any(Date), delayedAt: expect.any(Date) });
    const six = by("ORD-24046");
    expect([six.status, six.deliveredAt!.getTime(), six.deliveryConfirmedAt, six.hasOpenDispute]).toEqual(["delivered", addDays(NOW, -6).getTime(), null, false]);
    const eight = by("ORD-24047");
    expect([eight.status, eight.deliveredAt!.getTime(), eight.deliveryConfirmedAt, eight.hasOpenDispute]).toEqual(["delivered", addDays(NOW, -8).getTime(), null, true]);
    expect(await db.dispute.count({ where: { orderId: eight.id, status: "open" } })).toBe(1);
    expect(by("ORD-24053")).toMatchObject({ status: "on_hold", onHoldFromStatus: "processing", onHoldAt: expect.any(Date) });
    expect(by("ORD-24040")).toMatchObject({ status: "draft", placedByUserId: null, submittedAt: null, quotationId: null, inquiryId: null });
    expect(by("ORD-24054").supplier.status).toBe("suspended");
    expect(by("ORD-24049")).toMatchObject({ autoConfirmed: true, deliveryConfirmedAt: expect.any(Date) });
    expect(by("ORD-24048")).toMatchObject({ autoConfirmed: false, deliveryCondition: "good", deliveryPhotoFileId: expect.any(String) });
    expect(by("ORD-24052")).toMatchObject({ status: "rejected", rejectReason: expect.any(String), rejectedAt: expect.any(Date) });
    for (const o of orders.filter((x) => x.status !== "draft")) expect(o.placedByUserId, o.publicId).not.toBeNull();

    // Documents of every order kind, each with its own private file; an order message thread; Ops order flags.
    const docs = await db.document.findMany({ where: { ownerType: { in: ["order", "shipment"] } }, include: { fileObject: true } });
    expect(new Set(docs.map((x) => x.kind))).toEqual(new Set(ORDER_DOCUMENT_KINDS));
    for (const x of docs) expect(x.fileObject?.purpose, x.id).toMatch(/^(order|shipment)_document$/);
    expect(docs.some((x) => x.version === 2 && x.supersedesId)).toBe(true);
    expect(await db.message.count({ where: { threadType: "order", threadId: by("ORD-24045").id } })).toBe(3);
    const flags = await db.flagHit.findMany({ where: { targetType: "order", status: "open" } });
    expect(new Set(flags.map((f) => f.orderFlagType))).toEqual(new Set(["late_acceptance", "shipment_delayed", "delivery_issue", "supplier_suspended"]));
    for (const f of flags) expect(f.orderId).toBe(f.targetId);
  });
  it("M5 (scope §6, T5-05): payments, settlements, invoices, disputes and tickets in every state, consistent histories", async () => {
    const allowed = <S extends string>(m: StatusMachine<S>, from: string, to: string) =>
      m.transitions.some((t) => t.from === from && t.to === to);
    const day = 86_400_000;

    // ---- payments: every status; the D2 predicate cases; holds by Finance and by disputes (S1) ----
    const payments = await db.payment.findMany({ include: { order: true, refundDispute: true } });
    expect(new Set(payments.map((p) => p.status))).toEqual(new Set(PAYMENT_STATUSES));
    const pay = (order: string) => payments.find((p) => p.order.publicId === order)!;
    const notYet = pay("ORD-24060");
    expect([notYet.status, notYet.order.deliveryConfirmedAt!.getTime(), notYet.clearanceEligibleAt!.getTime()]).toEqual([
      "pending_clearance",
      NOW.getTime() - 2 * day,
      NOW.getTime() + day,
    ]);
    const eligible = payments.filter(
      (p) => p.status === "pending_clearance" && p.clearanceEligibleAt! <= NOW && !p.order.hasOpenDispute,
    );
    expect(eligible.length).toBeGreaterThanOrEqual(1);
    const financeHold = payments.filter((p) => p.status === "on_hold" && p.holdSource === "finance");
    expect(financeHold).toHaveLength(1);
    expect(financeHold[0]).toMatchObject({ holdReason: expect.any(String), heldById: expect.any(String), onHoldFromStatus: "pending_clearance" });
    const disputeHolds = payments.filter((p) => p.status === "on_hold" && p.holdSource === "dispute");
    expect(disputeHolds.length).toBeGreaterThanOrEqual(2);
    for (const p of disputeHolds) expect(p.order.hasOpenDispute, p.order.publicId).toBe(true);
    for (const p of payments.filter((x) => x.status === "refunded" || x.status === "partially_refunded")) {
      expect(p.refundDispute?.decision, p.order.publicId).toBe(p.status === "refunded" ? "full_refund" : "partial_refund");
      expect(p.refundedAmountMinor, p.order.publicId).toBe(p.refundDispute!.refundAmountMinor);
      expect(p.refundedAmountMinor === p.receivedAmountMinor, p.order.publicId).toBe(p.status === "refunded");
    }
    // Clearing completes the order at once while FF_COMPLETE_ON_SETTLEMENT is off (D4).
    for (const p of payments.filter((x) => x.status === "cleared" || x.status === "settled"))
      expect(["payment_cleared", "completed"], p.order.publicId).toContain(p.order.status);
    // Payment history on the order timeline follows the payment machine and ends in the current status.
    const payEvents = await db.orderEvent.findMany({ where: { kind: "payment_status" }, orderBy: [{ occurredAt: "asc" }, { id: "asc" }] });
    for (const p of payments) {
      const steps = payEvents.filter((e) => e.orderId === p.orderId).map((e) => (e.metadata as { paymentStatus: string }).paymentStatus);
      expect(steps[0], p.order.publicId).toBe("awaiting");
      for (let i = 1; i < steps.length; i++) expect(allowed(paymentMachine, steps[i - 1]!, steps[i]!), `${p.order.publicId} ${steps[i - 1]}->${steps[i]}`).toBe(true);
      expect(steps.at(-1), p.order.publicId).toBe(p.status);
    }

    // ---- settlements: every status, the two-person case, BDT at the FX-03 rate, items consistent (S2) ----
    const stl = await db.settlement.findMany({ include: { items: { include: { payment: true } } } });
    expect(new Set(stl.map((x) => x.status))).toEqual(new Set(SETTLEMENT_STATUSES));
    const big = stl.filter((x) => x.status === "scheduled" && x.requiresSecondApproval);
    expect(big).toHaveLength(1);
    expect(big[0]!.netUsdMinor).toBeGreaterThan(5_000_000n);
    expect([big[0]!.firstApprovedById, big[0]!.secondApprovedById]).toEqual([expect.any(String), null]);
    const bdt = stl.find((x) => x.currency === "BDT")!;
    expect(bdt.fxRateEffectiveAt).not.toBeNull();
    expect(Number(bdt.netUsdMinor)).toBeCloseTo(Number(bdt.netMinor) * Number(bdt.fxRateToUsd), -2);
    for (const x of stl) {
      expect(x.items.reduce((sum, i) => sum + i.netMinor, 0n), x.publicId).toBe(x.netMinor);
      for (const i of x.items) {
        expect(i.payment?.currency, x.publicId).toBe(x.currency);
        expect(i.payment?.status, x.publicId).toBe(x.status === "paid" ? "settled" : "cleared");
      }
    }
    const finance = await db.staffRoleAssignment.findMany({ where: { role: "finance" } });
    expect(finance.length).toBeGreaterThanOrEqual(2); // two-person rule (BR-FIN-04)

    // ---- invoices: proforma and commercial; Finance records carry their own invoice_document file (D6) ----
    const inv = await db.invoice.findMany({ include: { fileObject: true } });
    expect(new Set(inv.map((i) => i.type))).toEqual(new Set(["proforma", "commercial"]));
    for (const i of inv.filter((x) => x.publicId >= "INV-4407")) expect(i.fileObject?.purpose, i.publicId).toBe("invoice_document");

    // ---- disputes: every status and decision, evidence from both sides, timelines that follow the machine ----
    const dsp = await db.dispute.findMany({ include: { evidence: { include: { fileObject: true } }, events: true, order: true } });
    expect(new Set(dsp.map((x) => x.status))).toEqual(new Set(DISPUTE_STATUSES));
    expect(new Set(dsp.map((x) => x.decision).filter(Boolean))).toEqual(
      new Set(["full_refund", "partial_refund", "replacement", "claim_rejected", "mutual_agreement"]),
    );
    const categories = ["Not received", "Quality not as described", "Short shipment", "Damaged", "Late delivery", "Wrong item", "Documentation issue", "Payment issue"];
    for (const x of dsp) {
      expect(categories, x.publicId).toContain(x.category); // BR-DSP-06
      if (x.status !== "open") {
        const sides = new Set(x.evidence.map((e) => (e.uploadedById === x.openedById ? "opener" : "other")));
        expect(sides, x.publicId).toEqual(new Set(["opener", "other"]));
      }
      const steps = x.events.filter((e) => e.kind === "status_changed").sort((a, b) => +a.occurredAt - +b.occurredAt);
      expect(steps[0]?.fromStatus, x.publicId).toBeNull();
      for (let i = 1; i < steps.length; i++) {
        expect(steps[i]!.fromStatus, x.publicId).toBe(steps[i - 1]!.toStatus);
        expect(allowed(disputeMachine, steps[i]!.fromStatus!, steps[i]!.toStatus!), x.publicId).toBe(true);
      }
      expect(steps.at(-1)?.toStatus, x.publicId).toBe(x.status);
      // BR-DSP-11 / D3: the order flag is "any dispute in Open / Investigating / Waiting for Information".
      const open = dsp.some((y) => y.orderId === x.orderId && ["open", "investigating", "waiting_info"].includes(y.status));
      expect(x.order.hasOpenDispute, x.publicId).toBe(open);
    }
    const resolved = dsp.filter((x) => x.status === "resolved");
    expect(resolved.map((x) => x.resolvedAt!.getTime())).toContain(NOW.getTime() - 8 * day);
    expect(dsp.find((x) => x.status === "waiting_info")?.infoRequestedFrom).toMatch(/^(buyer|supplier)$/);
    for (const e of dsp.flatMap((x) => x.evidence).filter((e) => e.id !== uid("evid:0107:1") && e.id !== uid("evid:0107:2")))
      expect(e.fileObject?.purpose).toBe("dispute_evidence");

    // ---- tickets: every status and priority, SLA cases, escalation, merge, internal channel ----
    const tickets = await db.ticket.findMany({ include: { events: true, escalations: true } });
    expect(new Set(tickets.map((t) => t.status))).toEqual(new Set(TICKET_STATUSES));
    expect(new Set(tickets.map((t) => t.priority))).toEqual(new Set(["low", "medium", "high", "urgent"]));
    const live = tickets.filter((t) => t.status === "open" || t.status === "assigned");
    const atRisk = live.filter((t) => {
      const total = +t.resolutionDue! - +t.createdAt;
      const left = +t.resolutionDue! - +NOW;
      return left > 0 && left <= total * 0.25; // BR-TKT-03
    });
    expect(atRisk.length).toBeGreaterThanOrEqual(1);
    expect(live.some((t) => t.resolutionDue! < NOW && t.slaBreachedAt)).toBe(true);
    expect(tickets.find((t) => t.status === "pending")?.slaPausedAt).not.toBeNull();
    expect(tickets.filter((t) => t.status === "resolved").map((t) => t.resolvedAt!.getTime())).toContain(NOW.getTime() - 6 * day);
    expect(tickets.flatMap((t) => t.escalations).filter((e) => e.status === "open").length).toBeGreaterThanOrEqual(1);
    expect(tickets.some((t) => t.channel === "internal")).toBe(true);
    const merged = tickets.find((t) => t.mergedIntoId)!;
    expect(merged).toMatchObject({ status: "closed", resolutionType: "duplicate" });
    for (const t of tickets) {
      const steps = t.events.filter((e) => e.kind === "status_changed").sort((a, b) => +a.occurredAt - +b.occurredAt);
      expect(steps[0]?.fromStatus, t.publicId).toBeNull();
      for (let i = 1; i < steps.length; i++) {
        expect(steps[i]!.fromStatus, t.publicId).toBe(steps[i - 1]!.toStatus);
        expect(allowed(ticketMachine, steps[i]!.fromStatus!, steps[i]!.toStatus!), t.publicId).toBe(true);
      }
      expect(steps.at(-1)?.toStatus, t.publicId).toBe(t.status);
    }

    // ---- audit (CLAUDE.md): the latest status audit row of every dispute, ticket and settlement is its status ----
    const audits = await db.auditLog.findMany({ where: { entityType: { in: ["Dispute", "Ticket", "Settlement", "Payment"] } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
    const current = new Map<string, string>([
      ...dsp.map((x) => [x.id, x.status] as const),
      ...tickets.map((t) => [t.id, t.status] as const),
      ...stl.map((x) => [x.id, x.status] as const),
      ...payments.map((p) => [p.id, p.status] as const),
    ]);
    for (const [id, status] of current) {
      const last = audits.filter((a) => a.entityId === id && (a.after as { status?: string } | null)?.status).at(-1);
      expect((last?.after as { status: string } | undefined)?.status, id).toBe(status);
    }

    // ---- support content ----
    const kb = await db.kbArticle.groupBy({ by: ["status"], _count: true });
    expect(new Set(kb.map((k) => k.status))).toEqual(new Set(["published", "draft"]));
    const canned = await db.cannedResponse.findMany();
    expect(new Set(canned.map((c) => c.status))).toEqual(new Set(["published", "draft"]));
    const templates = await db.notificationTemplate.findMany();
    expect(templates.map((t) => `${t.eventKey}:${t.channel}`).sort()).toEqual(
      NOTIFICATION_EVENT_KEYS.flatMap((k) => [`${k}:email`, `${k}:in_app`]).sort(),
    );
    const sla = Object.fromEntries((await db.slaPolicy.findMany()).map((p) => [p.priority, [p.firstResponseMinutes, p.resolutionMinutes, p.resolutionBusinessDays]]));
    expect(sla).toEqual({ urgent: [60, 480, null], high: [240, 1440, null], medium: [480, null, 3], low: [1440, null, 5] }); // BR-TKT-02
    const fx = await db.fxRate.findMany({ where: { base: "USD", quote: "BDT" } });
    expect(fx.length).toBeGreaterThanOrEqual(1);
  });
});
