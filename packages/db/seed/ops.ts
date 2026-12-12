import type { Prisma } from "../src/generated/client";
import { SUPPLIERS } from "./data/parties";
import { SAMPLE_DOC_ID } from "./catalog";
import { addDays, d, insertMany, NOW, uid, type Db } from "./helpers";
import { seedFlagRules } from "./flag-rules";
import { userId } from "./identity";
import { buyerUser, supplierUser } from "./trade";

// FICTIONAL support, trust and system records (docs/spec/11-sample-data.md).
const u = (email: string) => userId(`${email}@example.test`);
const farhana = u("farhana.akter");
const sabbir = u("sabbir.rahman");
const mitu = u("mitu.chowdhury");
const arif = u("arif.hossain");
const superAdmin = u("super.admin");

/**
 * Proposed flags approved by the founder (D-31, 12 Dec 2026); mirrored from APPROVED_FLAGS in @tenzen/shared
 * feature-flags.ts (tests/api/db/seed.api.test.ts keeps the two equal). Seeded ON (the seed never runs in production).
 */
export const APPROVED_FEATURE_FLAGS: readonly string[] = [
  "FF_ACCEPT_SHIP_TO",
  "FF_AUTH_POLICY",
  "FF_AUTO_DOWNGRADE",
  "FF_BANK_CHANGE_ALERTS",
  "FF_BANK_RECONCILIATION",
  "FF_BLOCK_SELF_ORDERS",
  "FF_CATEGORY_DELETE",
  "FF_CATEGORY_HIDDEN_RULES",
  "FF_COMPLETE_ON_SETTLEMENT",
  "FF_CONTACT_FORM_TICKETS",
  "FF_DELIVERY_CONDITION_ALERTS",
  "FF_DIRECT_ORDER_MOQ_CHECK",
  "FF_DISCOVERY_PERSONALIZATION",
  "FF_DISPUTE_APPEAL",
  "FF_DISPUTE_PARTY_RESUME",
  "FF_DISPUTE_WINDOW_EXTENDED",
  "FF_ESCALATION_ROUTING",
  "FF_EXTRA_EXPORTS",
  "FF_FLAG_RULE_EXTRAS",
  "FF_FX_RATE_SANITY_BAND",
  "FF_GUEST_RECENTLY_VIEWED",
  "FF_HOLD_PAUSES_TIMERS",
  "FF_INQUIRY_REOPEN_ON_DRAFT_END",
  "FF_INQUIRY_STATUS_AUTOMATION",
  "FF_INVOICE_STATUS",
  "FF_MODERATION_PRIORITY",
  "FF_MULTI_SHIPMENT",
  "FF_NOTIFY_EXTRA",
  "FF_NOTIFY_INQUIRY_MESSAGES",
  "FF_NOTIFY_ORDER_EVENTS",
  "FF_NOTIFY_TRADE_EVENTS",
  "FF_ORDER_CHANGE_REQUESTS",
  "FF_ORDER_DOCUMENT_LOCKS",
  "FF_ORDER_EXCEPTION_RULES",
  "FF_PAYMENT_INSTALMENTS",
  "FF_PAYMENT_RECEIPTS",
  "FF_PDP_REQUEST_QUOTE",
  "FF_PLATFORM_FEE",
  "FF_PRODUCT_FAQ",
  "FF_PRODUCT_LIFECYCLE_EXT",
  "FF_PRODUCT_ORDER_COUNT",
  "FF_PRODUCT_REVISION_REPLACE",
  "FF_PUBLIC_CERTIFICATE_DOWNLOAD",
  "FF_QUOTATION_REASON_CODES",
  "FF_QUOTATION_TEMPLATES",
  "FF_REFUND_OUTCOMES",
  "FF_REMINDER_LIMITS",
  "FF_RFQ_CLOSE_RULES",
  "FF_RFQ_FEED_RULES",
  "FF_RFQ_LIMITS",
  "FF_RFQ_MESSAGES",
  "FF_SAVED_REPLIES",
  "FF_SEARCH_RANKING_BOOSTS",
  "FF_SETTLEMENT_AGGREGATE_THRESHOLD",
  "FF_SETTLEMENT_GUARDS",
  "FF_SHIPMENT_INCIDENTS",
  "FF_SHIPMENT_REASSIGN",
  "FF_STAFF_NO_COMPANY",
  "FF_SUPPLIER_METRICS",
  "FF_SUPPLIER_REVIEWS",
  "FF_SUPPLIER_TYPE_BUCKETS",
  "FF_SUPPORT_NO_ADMIN_CONSOLE",
  "FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS",
  "FF_SUSPENDED_SUPPLIER_ORDERS",
  "FF_SUSPENDED_SUPPLIER_QUOTES",
  "FF_TICKET_CUSTOMER_REOPEN",
  "FF_TRADE_ESCALATION",
  "FF_TRADE_HOLD",
  "FF_UNIT_PREFERENCE",
  "FF_UNVERIFIED_PRODUCT_PAGE",
  "FF_UNVERIFIED_PROFILE_MEDIA",
  "FF_UNVERIFIED_SUPPLIER_LISTING",
  "FF_VERIFICATION_DOCUMENT_RENEWAL",
  "FF_VERIFICATION_NEW_CASE",
  "FF_VERIFICATION_PARTIAL_APPROVE",
  "FF_VERIFICATION_REREVIEW_RESTORE",
  "FF_VERIFICATION_SUBMIT_CHECK",
];
const APPROVED_FLAG_SET = new Set(APPROVED_FEATURE_FLAGS);
const PROPOSED_OFF_DESCRIPTION = "Proposed default off. See docs/BLOCKERS.md.";
const APPROVED_DESCRIPTION = "Approved by the founder (D-31): on in development, test and staging.";

/** D-10 proposed-screen flags (docs/FEATURE_INVENTORY.md names); mirrored in @tenzen/shared feature-flags.ts. */
export const D10_FEATURE_FLAGS = [
  "FF_COLLECTIONS",
  "FF_FEATURED_SUPPLIERS_HUB",
  "FF_SAVED_SEARCHES",
  "FF_PRODUCT_CSV_IMPORT",
  "FF_MODERATION_APPEALS",
  "FF_HS_CODE_MAPPING",
  "FF_SLA_ESCALATION_RULES",
  "FF_KB_EDITOR",
  "FF_SUPPORT_SETTINGS",
];

export const FEATURE_FLAGS = [
  "FF_ANNOUNCEMENTS",
  "FF_ASSET_LIBRARY",
  "FF_AUTH_POLICY",
  "FF_AUTO_CLEAR",
  "FF_AUTO_DOWNGRADE",
  "FF_BANK_CERT_REQUIRED",
  "FF_BANK_RECONCILIATION",
  "FF_CATEGORY_DELETE",
  "FF_CATEGORY_HIDDEN_RULES",
  "FF_COMPLETE_ON_SETTLEMENT",
  "FF_CONTACT_FORM_TICKETS",
  "FF_DIRECT_ORDER_MOQ_CHECK",
  "FF_DISCOVERY_PERSONALIZATION",
  "FF_DISPUTE_APPEAL",
  "FF_DISPUTE_MEDIATION",
  "FF_DISPUTE_WINDOW_EXTENDED",
  "FF_EDITABLE_ORDER_RULES",
  "FF_EXTRA_EXPORTS",
  "FF_FLAG_RULE_EXTRAS",
  "FF_GUEST_RECENTLY_VIEWED",
  "FF_HOME_TESTIMONIALS",
  "FF_INQUIRY_STATUS_AUTOMATION",
  "FF_INVOICE_PDF",
  "FF_MODERATION_PRIORITY",
  "FF_NOTIFY_EXTRA",
  "FF_ORDER_CHANGE_REQUESTS",
  "FF_PAYMENT_INSTALMENTS",
  "FF_PAYMENT_RECEIPTS",
  "FF_PDP_REQUEST_QUOTE",
  "FF_PLATFORM_FEE",
  "FF_PRODUCT_FAQ",
  "FF_PRODUCT_LIFECYCLE_EXT",
  "FF_PRODUCT_ORDER_COUNT",
  "FF_PRODUCT_REVISION_REPLACE",
  "FF_PUBLIC_CERTIFICATE_DOWNLOAD",
  "FF_QUOTATION_TEMPLATES",
  "FF_RFQ_CLOSE_RULES",
  "FF_RFQ_LIMITS",
  "FF_SAVED_LISTS",
  "FF_SEARCH_RANKING_BOOSTS",
  "FF_SHIPMENT_INCIDENTS",
  "FF_SOURCING_INSIGHTS",
  "FF_STAFF_NO_COMPANY",
  "FF_SUPPLIER_METRICS",
  "FF_SUPPLIER_REVIEWS",
  "FF_SUPPLIER_TYPE_BUCKETS",
  "FF_SUPPORT_NO_ADMIN_CONSOLE",
  "FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS",
  "FF_TICKET_AUTO_ROUTING",
  "FF_TICKET_CUSTOMER_REOPEN",
  "FF_TRUST_SCORE",
  "FF_UNIT_PREFERENCE",
  "FF_UNVERIFIED_PRODUCT_PAGE",
  "FF_UNVERIFIED_PROFILE_MEDIA",
  "FF_UNVERIFIED_SUPPLIER_LISTING",
  "FF_VERIFICATION_DOCUMENT_RENEWAL",
  "FF_VERIFICATION_NEW_CASE",
  "FF_VERIFICATION_PARTIAL_APPROVE",
  "FF_VERIFICATION_REREVIEW_RESTORE",
  "FF_VERIFICATION_SUBMIT_CHECK",
];

// Release switches (M2 scope, CTO decision D2) are no longer seeded: the M3 quoting and M4 orders switches were removed
// in T5-00 (M5 scope §9 D1) and the M5 money and support switch in T6-00 (ADR-007 §8). Leftover rows in an existing
// database are unknown keys, which the flag service ignores.

/**
 * M3 proposed flags (scope §2/§9, B-68..B-75, B-78, B-79), all off. T3-08 registers the same keys in @tenzen/shared
 * PROPOSED_FLAGS; until then the flag service ignores these rows (resolveFlags reads registered keys only).
 */
export const M3_FEATURE_FLAGS = [
  "FF_NOTIFY_TRADE_EVENTS", // B-68, BR-NOT-20
  "FF_ACCEPT_SHIP_TO", // B-69, BR-ORD-32
  "FF_TRADE_HOLD", // B-70, BR-ADM-16
  "FF_RFQ_MESSAGES", // B-71, BR-RFQ-18
  "FF_RFQ_FEED_RULES", // B-72, BR-RFQ-19
  "FF_SAVED_REPLIES", // B-73, BR-INQ-17
  "FF_QUOTATION_REASON_CODES", // B-74, BR-QT-12
  "FF_TRADE_ESCALATION", // B-75, BR-ADM-15
  "FF_NOTIFY_INQUIRY_MESSAGES", // B-78, BR-NOT-21
  "FF_SUSPENDED_SUPPLIER_QUOTES", // B-79, BR-QT-14
];

/** M4 proposed flags (scope §4/§9, B-84..B-92; review fix loop B-94, B-95), all off; registered in @tenzen/shared
 * PROPOSED_FLAGS by T4-08 and T4-43. */
export const M4_FEATURE_FLAGS = [
  "FF_ORDER_EXCEPTION_RULES", // B-84, BR-ORD-33
  "FF_ORDER_DOCUMENT_LOCKS", // B-85, BR-ORD-34
  "FF_SHIPMENT_REASSIGN", // B-86, BR-SHP-11
  "FF_MULTI_SHIPMENT", // B-87, BR-SHP-12
  "FF_HOLD_PAUSES_TIMERS", // B-88, BR-ORD-35
  "FF_REMINDER_LIMITS", // B-89, BR-NOT-22
  "FF_SUSPENDED_SUPPLIER_ORDERS", // B-90, BR-SUP-07
  "FF_DELIVERY_CONDITION_ALERTS", // B-91, BR-ORD-36
  "FF_NOTIFY_ORDER_EVENTS", // B-92, BR-NOT-23
  "FF_INQUIRY_REOPEN_ON_DRAFT_END", // B-94, BR-INQ-18 (M4 review fix loop, T4-43)
  "FF_BLOCK_SELF_ORDERS", // B-95, BR-ORD-38 (M4 review fix loop, T4-43)
];

/** M5 proposed flags (scope §9 D3, D5, D6, D12, D16; B-31, B-58, B-96..B-99, B-101), all off; registered in @tenzen/shared
 * PROPOSED_FLAGS by T5-07. */
export const M5_FEATURE_FLAGS = [
  "FF_ESCALATION_ROUTING", // B-96, BR-DSP-16, BR-TKT-19
  "FF_REFUND_OUTCOMES", // B-97, BR-PAY-12
  "FF_INVOICE_STATUS", // B-98, BR-FIN-23
  "FF_SETTLEMENT_GUARDS", // B-99, BR-FIN-24
  "FF_EDITABLE_PLATFORM_SETTINGS", // B-101, BR-ADM-18
  "FF_DISPUTE_PARTY_RESUME", // B-31
  "FF_BANK_CHANGE_ALERTS", // B-58, BR-FIN-22
  "FF_FX_RATE_SANITY_BAND", // B-102, BR-FIN-25 (M5 review fix loop, T5-28)
  "FF_SETTLEMENT_AGGREGATE_THRESHOLD", // B-103, BR-FIN-26 (M5 review fix loop, T5-28)
];

export async function seedOps(db: Db): Promise<void> {
  // ---- verification cases + documents ---------------------------------------------------------
  const cases = SUPPLIERS.map((s, i) => ({
    s,
    i,
    id: s.id === "SUP-1014" ? "VC-311" : `VC-${298 + i - (i > 13 ? 1 : 0)}`,
  }));
  const vcId = (supplier: string) => cases.find((c) => c.s.id === supplier)!.id;
  await insertMany("verification cases", cases, (rows) =>
    db.verificationCase.createMany({
      skipDuplicates: true,
      data: rows.map(({ s, i, id }) => {
        const pending = s.id === "SUP-1014";
        return {
          id: uid(id),
          publicId: id,
          supplierId: uid(s.id),
          levelRequested: pending ? ("verified" as const) : s.level,
          status: pending ? ("info_requested" as const) : ("approved" as const),
          assignedToId: farhana,
          submittedAt: pending ? d("2026-11-20T09:00:00Z") : addDays(NOW, -110 + i),
          decidedAt: pending ? null : addDays(NOW, -105 + i),
          decidedById: pending ? null : farhana,
          notes: pending
            ? "Trade licence approved. TIN pending. Factory evidence needs a recent utility bill."
            : null,
          createdAt: pending ? d("2026-11-19T09:00:00Z") : addDays(NOW, -112 + i),
          updatedAt: pending ? d("2026-11-26T09:00:00Z") : addDays(NOW, -105 + i),
        };
      }),
    }),
  );

  type Doc = Prisma.DocumentCreateManyInput;
  const docs: Doc[] = [];
  const exporter = (l: string) => l === "verified_exporter" || l === "audited";
  for (const { s, i } of cases) {
    if (s.id === "SUP-1014") continue;
    const base = (kind: Doc["kind"], extra: Partial<Doc> = {}): Doc => ({
      id: uid(`doc:${s.id}:${kind}`),
      ownerType: "supplier_company",
      ownerId: uid(s.id),
      verificationCaseId: uid(vcId(s.id)),
      kind,
      fileObjectId: SAMPLE_DOC_ID,
      fileName: `${kind}-${s.slug}.pdf`,
      sizeBytes: 640,
      status: "approved",
      reviewerId: farhana,
      reviewedAt: addDays(NOW, -105 + i),
      visibility: "buyers",
      uploadedById: supplierUser(s.id),
      createdAt: addDays(NOW, -111 + i),
      updatedAt: addDays(NOW, -105 + i),
      ...extra,
    });
    docs.push(
      base("trade_license", {
        number: `TL-${s.since}-${1200 + i * 7}`,
        issuer: `${s.district} City Corporation`,
        issuedAt: d("2025-07-01"),
        expiresAt: s.id === "SUP-1009" ? d("2026-12-20") : d("2027-06-30"),
        status: s.id === "SUP-1009" ? "expiring" : "approved",
      }),
    );
    docs.push(
      base("tin_bin", {
        number: `TIN-${4000 + i * 13}`,
        issuer: "National Board of Revenue",
        issuedAt: d("2020-01-15"),
      }),
    );
    // UX-33: every level from Verified up needs ownership proof and factory evidence (BR-VER-03, LEVEL_OWN_DOCUMENTS);
    // seeding them approved keeps each seeded supplier consistent with the level it holds.
    docs.push(
      base("ownership", {
        issuer: "Registrar of Joint Stock Companies and Firms",
        issuedAt: d(`${s.since}-01-15`),
      }),
    );
    docs.push(base("factory_evidence", { fileName: `factory_evidence-${s.slug}.png` }));
    if (exporter(s.level))
      docs.push(
        base("erc", {
          number: `ERC-${8800 + i * 11}`,
          issuer: "Chief Controller of Imports and Exports",
          issuedAt: d("2025-07-01"),
          expiresAt: d("2027-06-30"),
        }),
      );
    if (s.level === "audited")
      docs.push(
        base("audit_report", {
          issuer: "Third-party social compliance auditor (fictional)",
          issuedAt: d("2026-03-10"),
          expiresAt: d("2027-03-09"),
        }),
      );
  }
  // VC-311 Tangail Weavers Co-op
  const tw = "SUP-1014";
  const twBase = {
    ownerType: "supplier_company" as const,
    ownerId: uid(tw),
    verificationCaseId: uid("VC-311"),
    fileObjectId: SAMPLE_DOC_ID,
    uploadedById: supplierUser(tw),
    createdAt: d("2026-11-19T09:00:00Z"),
    updatedAt: d("2026-11-26T09:00:00Z"),
  };
  docs.push(
    {
      ...twBase,
      id: uid("doc:SUP-1014:trade_license"),
      kind: "trade_license",
      fileName: "trade-license-tangail.pdf",
      sizeBytes: 640,
      number: "TL-2018-0412",
      issuer: "Tangail Pourashava",
      issuedAt: d("2025-07-01"),
      expiresAt: d("2027-06-30"),
      status: "approved",
      reviewerId: farhana,
      reviewedAt: d("2026-11-23T09:00:00Z"),
    },
    {
      ...twBase,
      id: uid("doc:SUP-1014:tin_bin"),
      kind: "tin_bin",
      fileName: "tin-certificate.pdf",
      sizeBytes: 640,
      status: "pending_review",
    },
    {
      ...twBase,
      id: uid("doc:SUP-1014:factory_evidence"),
      kind: "factory_evidence",
      fileName: "factory-photo.pdf",
      sizeBytes: 640,
      status: "info_requested",
      reviewerId: farhana,
      reviewedAt: d("2026-11-26T09:00:00Z"),
      comment: "Upload a utility bill dated within 3 months.",
    },
  );
  // Ownership / factory evidence were added to the seed later (UX-33). On an existing database a supplier may already
  // hold such a document uploaded through the app: never add a second one of the same kind.
  const laterKinds = new Set<Doc["kind"]>(["ownership", "factory_evidence"]);
  const held = new Set(
    (
      await db.document.findMany({
        where: {
          ownerType: "supplier_company",
          kind: { in: [...laterKinds] },
          deletedAt: null,
          id: { notIn: docs.map((x) => x.id!) },
        },
        select: { ownerId: true, kind: true },
      })
    ).map((x) => `${x.ownerId}:${x.kind}`),
  );
  const newDocs = docs.filter((x) => !(laterKinds.has(x.kind) && held.has(`${x.ownerId}:${x.kind}`)));
  await insertMany("documents", newDocs, (rows) =>
    db.document.createMany({ skipDuplicates: true, data: rows }),
  );

  // ---- dispute DSP-0107 -------------------------------------------------------------------------
  await db.dispute.createMany({
    skipDuplicates: true,
    data: [
      {
        id: uid("DSP-0107"),
        publicId: "DSP-0107",
        orderId: uid("ORD-23871"),
        openedById: buyerUser("BUY-2003"),
        openedByKind: "buyer",
        category: "Short shipment",
        description: "Short shipment: 40 of 300 basket sets missing.",
        amountClaimedMinor: 25600n,
        currency: "USD",
        priority: "medium",
        status: "investigating",
        ownerId: sabbir,
        assignedAt: d("2026-11-15T10:00:00Z"), // M5 S3 stamps (money-support.ts repairs older rows)
        investigationStartedAt: d("2026-11-15T10:00:00Z"),
        firstResponseDue: d("2026-11-15T09:00:00Z"),
        createdAt: d("2026-11-13T09:00:00Z"),
        updatedAt: d("2026-11-18T10:00:00Z"),
      },
    ],
  });
  await db.evidence.createMany({
    skipDuplicates: true,
    data: [
      {
        id: uid("evid:0107:1"),
        disputeId: uid("DSP-0107"),
        uploadedById: buyerUser("BUY-2003"),
        fileObjectId: SAMPLE_DOC_ID,
        note: "Photo of the unpacked pallets (260 sets counted).",
        createdAt: d("2026-11-13T09:05:00Z"),
        updatedAt: d("2026-11-13T09:05:00Z"),
      },
      {
        id: uid("evid:0107:2"),
        disputeId: uid("DSP-0107"),
        uploadedById: supplierUser("SUP-1007"),
        fileObjectId: SAMPLE_DOC_ID,
        note: "Packing list showing 300 sets.",
        createdAt: d("2026-11-14T08:10:00Z"),
        updatedAt: d("2026-11-14T08:10:00Z"),
      },
    ],
  });

  // ---- tickets ----------------------------------------------------------------------------------
  const tickets: Prisma.TicketCreateManyInput[] = [
    {
      id: uid("TKT-8821"),
      publicId: "TKT-8821",
      requesterId: buyerUser("BUY-2004"),
      companyKind: "buyer",
      buyerCompanyId: uid("BUY-2004"),
      channel: "web",
      category: "Shipment",
      priority: "high",
      status: "assigned",
      assigneeId: mitu,
      subject: "Bulk shipping defaulting to LCL rates for 45 cbm",
      description:
        "Our 45 cbm consolidated order is being quoted at LCL rates. Please check the FCL threshold.",
      firstResponseDue: d("2026-11-29T08:30:00Z"),
      resolutionDue: d("2026-11-29T10:20:00Z"),
      firstRespondedAt: d("2026-11-29T07:50:00Z"),
      createdAt: d("2026-11-29T06:20:00Z"),
      updatedAt: d("2026-11-29T07:50:00Z"),
    },
    {
      id: uid("TKT-8745"),
      publicId: "TKT-8745",
      requesterId: supplierUser("SUP-1004"),
      companyKind: "supplier",
      supplierCompanyId: uid("SUP-1004"),
      channel: "web",
      category: "Verification",
      priority: "medium",
      status: "pending",
      assigneeId: arif,
      slaPausedAt: d("2026-11-25T11:00:00Z"), // BR-TKT-03: Pending pauses the SLA (money-support.ts repairs older rows)
      subject: "Verified badge not showing after approval",
      description:
        "Our verification was approved last week but the badge is missing on our profile.",
      firstResponseDue: d("2026-11-26T09:00:00Z"),
      resolutionDue: d("2026-12-01T09:00:00Z"),
      firstRespondedAt: d("2026-11-25T11:00:00Z"),
      createdAt: d("2026-11-25T08:00:00Z"),
      updatedAt: d("2026-11-25T11:00:00Z"),
    },
    {
      id: uid("TKT-8612"),
      publicId: "TKT-8612",
      requesterId: buyerUser("BUY-2007"),
      companyKind: "buyer",
      buyerCompanyId: uid("BUY-2007"),
      channel: "email",
      category: "Payment",
      priority: "high",
      status: "open",
      subject: "Payment failed for ORD-24002",
      description: "My payment attempt for ORD-24002 failed twice. Please advise.",
      relatedType: "order",
      relatedId: uid("ORD-24002"),
      firstResponseDue: d("2026-11-29T13:00:00Z"),
      resolutionDue: d("2026-11-30T09:00:00Z"),
      createdAt: d("2026-11-29T05:00:00Z"),
      updatedAt: d("2026-11-29T05:00:00Z"),
    },
  ];
  await insertMany("tickets", tickets, (rows) =>
    db.ticket.createMany({ skipDuplicates: true, data: rows }),
  );
  await db.ticketMessage.createMany({
    skipDuplicates: true,
    data: [
      {
        id: uid("tm:8821:1"),
        ticketId: uid("TKT-8821"),
        senderId: buyerUser("BUY-2004"),
        body: "Our 45 cbm consolidated order is being quoted at LCL rates. Please check the FCL threshold.",
        createdAt: d("2026-11-29T06:20:00Z"),
        updatedAt: d("2026-11-29T06:20:00Z"),
      },
      {
        id: uid("tm:8821:2"),
        ticketId: uid("TKT-8821"),
        senderId: mitu,
        body: "Thanks James, I am checking the rate card with Operations and will confirm shortly.",
        createdAt: d("2026-11-29T07:50:00Z"),
        updatedAt: d("2026-11-29T07:50:00Z"),
      },
      {
        id: uid("tm:8821:3"),
        ticketId: uid("TKT-8821"),
        senderId: mitu,
        body: "Internal: Rafiq, please confirm whether 45 cbm qualifies for a 20ft FCL quote.",
        isInternal: true,
        createdAt: d("2026-11-29T07:55:00Z"),
        updatedAt: d("2026-11-29T07:55:00Z"),
      },
      {
        id: uid("tm:8745:1"),
        ticketId: uid("TKT-8745"),
        senderId: supplierUser("SUP-1004"),
        body: "Our verification was approved last week but the badge is missing on our profile.",
        createdAt: d("2026-11-25T08:00:00Z"),
        updatedAt: d("2026-11-25T08:00:00Z"),
      },
      {
        id: uid("tm:8745:2"),
        ticketId: uid("TKT-8745"),
        senderId: arif,
        body: "Could you send a screenshot of the profile page? We are refreshing the badge cache meanwhile.",
        createdAt: d("2026-11-25T11:00:00Z"),
        updatedAt: d("2026-11-25T11:00:00Z"),
      },
      {
        id: uid("tm:8612:1"),
        ticketId: uid("TKT-8612"),
        senderId: buyerUser("BUY-2007"),
        body: "My payment attempt for ORD-24002 failed twice. Please advise.",
        createdAt: d("2026-11-29T05:00:00Z"),
        updatedAt: d("2026-11-29T05:00:00Z"),
      },
    ],
  });

  // ---- knowledge base (WF-030 Help Center, WF-082/083): seedKnowledgeBase() in discovery.ts (M2) ----------------

  // ---- notifications, preferences, saved items, searches, recent views ------------------------------
  const emma = u("emma.schneider");
  const notes: [string, string, string, string, string, string][] = [
    [
      "n1",
      emma,
      "shipment.in_transit",
      "Shipment in transit",
      "SHP-7731 for ORD-24018 is in transit. ETA 12 Dec 2026.",
      "/buyer/shipments",
    ],
    [
      "n2",
      emma,
      "quotation.received",
      "New quotation received",
      "Rupsha Jute Mills sent QT-1040 for RFQ-8821.",
      "/buyer/rfqs",
    ],
    [
      "n3",
      supplierUser("SUP-1001"),
      "order.status",
      "Order update",
      "ORD-24018 is in transit.",
      "/supplier/orders",
    ],
    [
      "n4",
      supplierUser("SUP-1010"),
      "order.created",
      "New order request",
      "ORD-24002 awaits your acceptance until 2 Dec 2026.",
      "/supplier/orders",
    ],
    [
      "n5",
      sabbir,
      "dispute.opened",
      "Dispute needs attention",
      "DSP-0107 is investigating.",
      "/admin/disputes",
    ],
    [
      "n6",
      mitu,
      "ticket.assigned",
      "Ticket assigned",
      "TKT-8821 is assigned to you. SLA 1h 20m left.",
      "/support/tickets",
    ],
    [
      "n7",
      buyerUser("BUY-2005"),
      "order.delivered",
      "Delivery recorded",
      "ORD-23987 was delivered. Please confirm delivery.",
      "/buyer/orders",
    ],
    [
      "n8",
      u("nusrat.jahan"),
      "delivery.confirmed",
      "Clearance eligible",
      "ORD-23950 is eligible for payment clearance.",
      "/admin/finance",
    ],
  ];
  await insertMany("notifications", notes, (rows) =>
    db.notification.createMany({
      skipDuplicates: true,
      data: rows.map(([k, user, type, title, body, link], i) => ({
        id: uid(`notif:${k}`),
        userId: user,
        type,
        title,
        body,
        link,
        channel: "in_app" as const,
        readAt: i % 3 === 0 ? addDays(NOW, -1) : null,
        createdAt: addDays(NOW, -2 + (i % 2)),
        updatedAt: addDays(NOW, -2 + (i % 2)),
      })),
    }),
  );
  await db.notificationPreference.createMany({
    skipDuplicates: true,
    data: [
      {
        id: uid("np:emma:shipment"),
        userId: emma,
        eventKey: "shipment.status",
        emailEnabled: true,
      },
      {
        id: uid("np:emma:quotation"),
        userId: emma,
        eventKey: "quotation.received",
        emailEnabled: false,
      },
    ],
  });
  await db.savedItem.createMany({
    skipDuplicates: true,
    data: [
      { id: uid("saved:emma:5101"), userId: emma, itemType: "product", itemId: uid("PRD-5101") },
      { id: uid("saved:emma:5601"), userId: emma, itemType: "product", itemId: uid("PRD-5601") },
      { id: uid("saved:emma:1001"), userId: emma, itemType: "supplier", itemId: uid("SUP-1001") },
      { id: uid("saved:emma:rfq"), userId: emma, itemType: "rfq", itemId: uid("RFQ-8821") },
    ],
  });
  await db.savedSearch.createMany({
    skipDuplicates: true,
    data: [
      {
        id: uid("ss:emma:jute"),
        userId: emma,
        name: "Jute bags, verified exporters",
        query: { type: "products", q: "jute shopping bag", verification: ["verified_exporter"], moqMax: 5000 },
        alertsEnabled: true,
      },
      {
        id: uid("ss:emma:linen"),
        userId: emma,
        name: "OEKO-TEX bed linen",
        query: { type: "products", q: "bed sheet", certifications: ["OEKO-TEX"] },
        alertsEnabled: false,
      },
    ],
  });
  await db.recentView.createMany({
    skipDuplicates: true,
    data: ["PRD-5101", "PRD-5102", "PRD-5601", "PRD-5701"].map((p, i) => ({
      id: uid(`rv:emma:${p}`),
      userId: emma,
      productId: uid(p),
      viewedAt: addDays(NOW, -i),
    })),
  });

  // ---- system: flags, settings, FX, flagging rules ------------------------------------------------------
  await insertMany("feature flags", FEATURE_FLAGS.filter((k) => !APPROVED_FLAG_SET.has(k)), (rows) =>
    db.featureFlag.createMany({
      skipDuplicates: true,
      data: rows.map((key) => ({
        id: uid(`ff:${key}`),
        key,
        enabled: false,
        description: PROPOSED_OFF_DESCRIPTION,
      })),
    }),
  );
  await insertMany("feature flags (M3 proposed)", M3_FEATURE_FLAGS.filter((k) => !APPROVED_FLAG_SET.has(k)), (rows) =>
    db.featureFlag.createMany({
      skipDuplicates: true,
      data: rows.map((key) => ({
        id: uid(`ff:${key}`),
        key,
        enabled: false,
        description: PROPOSED_OFF_DESCRIPTION,
      })),
    }),
  );
  await insertMany("feature flags (M4 proposed)", M4_FEATURE_FLAGS.filter((k) => !APPROVED_FLAG_SET.has(k)), (rows) =>
    db.featureFlag.createMany({
      skipDuplicates: true,
      data: rows.map((key) => ({
        id: uid(`ff:${key}`),
        key,
        enabled: false,
        description: PROPOSED_OFF_DESCRIPTION,
      })),
    }),
  );
  await insertMany("feature flags (M5 proposed)", M5_FEATURE_FLAGS.filter((k) => !APPROVED_FLAG_SET.has(k)), (rows) =>
    db.featureFlag.createMany({
      skipDuplicates: true,
      data: rows.map((key) => ({
        id: uid(`ff:${key}`),
        key,
        enabled: false,
        description: PROPOSED_OFF_DESCRIPTION,
      })),
    }),
  );
  // D-31 approved flags: on outside production. Rows the seed wrote off before D-31 (unchanged description) are turned
  // on; a row an admin changed since keeps its value.
  await db.featureFlag.updateMany({
    where: { key: { in: [...APPROVED_FEATURE_FLAGS] }, enabled: false, description: PROPOSED_OFF_DESCRIPTION },
    data: { enabled: true, description: APPROVED_DESCRIPTION },
  });
  await insertMany("feature flags (D-31 approved)", [...APPROVED_FEATURE_FLAGS], (rows) =>
    db.featureFlag.createMany({
      skipDuplicates: true,
      data: rows.map((key) => ({ id: uid(`ff:${key}`), key, enabled: true, description: APPROVED_DESCRIPTION })),
    }),
  );
  // D-10 proposed screens: on for review outside production (the seed never runs in production).
  await insertMany("feature flags (D-10)", D10_FEATURE_FLAGS, (rows) =>
    db.featureFlag.createMany({
      skipDuplicates: true,
      data: rows.map((key) => ({
        id: uid(`ff:${key}`),
        key,
        enabled: true,
        description: "D-10 proposed screen: on in development, test and staging for review.",
      })),
    }),
  );
  const settings: [string, unknown, string][] = [
    [
      "order.automation",
      { acceptanceTimeoutDays: 5, autoConfirmDays: 7, clearanceDelayDays: 3 },
      "Order automation values (read-only in V1, B-16)",
    ],
    [
      "quotation.defaultValidityDays",
      14,
      "Default quotation validity, supplier-editable (D-25 J1)",
    ],
    ["rfq.expiryDays", 30, "RFQ expiry after publish (D-25 J2)"],
    [
      "ticket.sla",
      { p1FirstResponseHours: 4, p2FirstResponseHours: 24, p3FirstResponseHours: 72 },
      "Fallback ticket SLA (D-25 J3)",
    ],
    [
      "uploads.limits",
      {
        imageMaxBytes: 10485760,
        documentMaxBytes: 20971520,
        imageTypes: ["image/jpeg", "image/png", "image/webp"],
        documentTypes: ["application/pdf"],
      },
      "Upload limits (D-25 J5)",
    ],
    [
      "finance.settlement",
      { secondApprovalThresholdUsdMinor: 5000000 },
      "Settlements strictly above this need a second Finance approval",
    ],
    ["finance.platformFeePercent", 0, "Platform fee percent (0% in V1, B-17)"],
    [
      "localization",
      {
        language: "en",
        languageLocked: true,
        dateFormat: "DD MMM YYYY",
        defaultCurrency: "USD",
        supportedCurrencies: ["USD", "BDT"],
        timezone: "Asia/Dhaka",
      },
      "Localization (D-04, English only)",
    ],
    ["staff.session", { idleTimeoutMinutes: 30, twoFactorRequired: true }, "Staff session policy"],
    ["impersonation", { maxMinutes: 30, readOnly: true }, "Impersonation limits (B-37)"],
  ];
  await insertMany("system settings", settings, (rows) =>
    db.systemSetting.createMany({
      skipDuplicates: true,
      data: rows.map(([key, value, description]) => ({
        id: uid(`set:${key}`),
        key,
        value: value as Prisma.InputJsonValue,
        description,
        updatedById: superAdmin,
      })),
    }),
  );
  await db.fxRate.createMany({
    skipDuplicates: true,
    data: [
      {
        id: uid("fx:2026-11-20"),
        base: "USD",
        quote: "BDT",
        rate: "122.20000000",
        source: "manual (fictional display rate)",
        effectiveAt: d("2026-11-20T00:00:00Z"),
        createdById: u("nusrat.jahan"),
      },
      {
        id: uid("fx:2026-11-27"),
        base: "USD",
        quote: "BDT",
        rate: "122.50000000",
        source: "manual (fictional display rate)",
        effectiveAt: d("2026-11-27T00:00:00Z"),
        createdById: u("nusrat.jahan"),
      },
    ],
  });
  await seedFlagRules(db); // FR-0001..0006 (WF-090), shape { matchType, config } (UX-26)
  await db.supplierFlag.createMany({
    skipDuplicates: true,
    data: [
      {
        id: uid("flag:1014:fr2"),
        supplierId: uid("SUP-1014"),
        ruleId: null, // staff risk flag, not a rule match (no rule tests response rate)
        reason: "Response rate 72% is below 80%",
        severity: "medium",
        status: "open",
      },
    ],
  });
  await db.contactMessage.createMany({
    skipDuplicates: true,
    data: [
      {
        id: uid("contact:1"),
        name: "Pieter de Vries",
        email: "pieter.devries@example.test",
        subject: "Partnership question",
        message:
          "Hello, we are a Dutch distributor interested in listing Bangladeshi home textiles. Who should we contact?",
        status: "new",
      },
    ],
  });

  // ---- audit trail for seeded state (append-only; ids are deterministic so reruns insert nothing) --------
  const audit: Prisma.AuditLogCreateManyInput[] = [];
  const add = (
    id: string,
    actor: string,
    role: string,
    action: string,
    type: string,
    publicId: string,
    after: unknown,
    at: string,
  ) =>
    audit.push({
      id: uid(`audit:${id}`),
      actorId: actor,
      actorRole: role,
      action,
      entityType: type,
      entityId: uid(publicId),
      entityPublicId: publicId,
      after: after as Prisma.InputJsonValue,
      metadata: { seed: true, fictional: true },
      createdAt: d(at),
    });
  add(
    "ord24018",
    u("rafiq.islam"),
    "operations",
    "order.status_changed",
    "Order",
    "ORD-24018",
    { status: "in_transit" },
    "2026-11-18T10:00:00Z",
  );
  add(
    "ord24011",
    supplierUser("SUP-1002"),
    "supplier:owner",
    "order.status_changed",
    "Order",
    "ORD-24011",
    { status: "processing" },
    "2026-11-05T08:30:00Z",
  );
  add(
    "ord23987",
    u("rafiq.islam"),
    "operations",
    "order.status_changed",
    "Order",
    "ORD-23987",
    { status: "delivered" },
    "2026-11-27T10:00:00Z",
  );
  add(
    "ord23950",
    u("nusrat.jahan"),
    "finance",
    "order.status_changed",
    "Order",
    "ORD-23950",
    { status: "payment_cleared" },
    "2026-11-02T08:00:00Z",
  );
  add(
    "ord23902",
    u("nusrat.jahan"),
    "finance",
    "order.status_changed",
    "Order",
    "ORD-23902",
    { status: "completed" },
    "2026-11-20T10:00:00Z",
  );
  add(
    "ord24002",
    buyerUser("BUY-2007"),
    "buyer:owner",
    "order.created",
    "Order",
    "ORD-24002",
    { status: "pending_supplier_acceptance" },
    "2026-11-27T11:00:00Z",
  );
  add(
    "rfq8821",
    emma,
    "buyer:owner",
    "rfq.published",
    "Rfq",
    "RFQ-8821",
    { status: "published" },
    "2026-11-12T09:00:00Z",
  );
  add(
    "rfq8821s",
    emma,
    "buyer:owner",
    "rfq.shortlisted",
    "Rfq",
    "RFQ-8821",
    { status: "shortlisted" },
    "2026-11-22T10:00:00Z",
  );
  add(
    "qt1040",
    emma,
    "buyer:owner",
    "quotation.shortlisted",
    "Quotation",
    "QT-1040",
    { shortlisted: true },
    "2026-11-22T10:00:00Z",
  );
  add(
    "qt1042",
    emma,
    "buyer:owner",
    "quotation.revision_requested",
    "Quotation",
    "QT-1042",
    { status: "revision_requested" },
    "2026-11-20T10:00:00Z",
  );
  add(
    "dsp0107",
    sabbir,
    "disputes",
    "dispute.status_changed",
    "Dispute",
    "DSP-0107",
    { status: "investigating" },
    "2026-11-15T10:00:00Z",
  );
  add(
    "vc311",
    farhana,
    "verification",
    "verification_case.info_requested",
    "VerificationCase",
    "VC-311",
    { status: "info_requested" },
    "2026-11-26T09:00:00Z",
  );
  add(
    "tkt8821",
    mitu,
    "support",
    "ticket.assigned",
    "Ticket",
    "TKT-8821",
    { status: "assigned", assignee: "Mitu Chowdhury" },
    "2026-11-29T07:50:00Z",
  );
  add(
    "stl0409a",
    u("nusrat.jahan"),
    "finance",
    "settlement.first_approved",
    "Settlement",
    "STL-0409",
    { status: "scheduled" },
    "2026-11-17T09:00:00Z",
  );
  add(
    "stl0409b",
    superAdmin,
    "super_admin",
    "settlement.second_approved",
    "Settlement",
    "STL-0409",
    { status: "processing" },
    "2026-11-18T09:00:00Z",
  );
  add(
    "stl0409c",
    u("nusrat.jahan"),
    "finance",
    "settlement.paid",
    "Settlement",
    "STL-0409",
    { status: "paid" },
    "2026-11-20T10:00:00Z",
  );
  await insertMany("audit log rows", audit, (rows) =>
    db.auditLog.createMany({ skipDuplicates: true, data: rows }),
  );
}
