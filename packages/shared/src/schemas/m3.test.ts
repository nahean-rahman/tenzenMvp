import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { INQUIRY_STATUSES, QUOTATION_STATUSES, RFQ_STATUSES } from "../status-machines";
import {
  API_ERROR_REASONS,
  BUYER_INQUIRY_TABS,
  BUYER_RFQ_TABS,
  QUOTATION_REJECT_REASONS,
  QUOTATION_REVISION_FIELDS,
  QUOTATION_SOURCE_KINDS,
  RFQ_FREQUENCIES,
  RFQ_PAYMENT_PREFERENCES,
  RFQ_SHIPPING_METHODS,
  RFQ_VISIBILITIES,
  SUPPLIER_QUOTATION_TABS,
  SUPPLIER_RFQ_RESPONSE_STATUSES,
  TRADE_AUDIT_ENTITY_TYPES,
  TRADE_AUDIT_EVENTS,
  TRADE_FLAG_REASONS,
  TRADE_SIGNALS,
  TRADE_TRANSITION_AUDIT_EVENTS,
  TRADE_WRITE_AUDIT_EVENTS,
  TRANSITION_ERROR_ENTITIES,
  adminInquiriesQuerySchema,
  adminQuotationsQuerySchema,
  adminRfqsQuerySchema,
  apiErrorDetailsSchema,
  buyerInquiriesQuerySchema,
  buyerQuotationsQuerySchema,
  buyerRfqsQuerySchema,
  inquiryAssignRequestSchema,
  inquiryMessageCreateSchema,
  inquiryReportCreateSchema,
  quotationCreateSchema,
  quotationRejectRequestSchema,
  quotationReviseSchema,
  quotationRevisionRequestCreateSchema,
  quotationTemplateCreateSchema,
  quotationTemplateUpdateSchema,
  quotationUpdateSchema,
  rfqCancelRequestSchema,
  rfqCompareQuerySchema,
  rfqCreateSchema,
  rfqDeleteQuerySchema,
  rfqParamsSchema,
  rfqQuotationsQuerySchema,
  rfqUpdateSchema,
  savedReplyUpdateSchema,
  supplierInquiriesQuerySchema,
  supplierInquiryAssigneeListSchema,
  supplierInquiryMessageCreateSchema,
  supplierQuotationsQuerySchema,
  supplierRfqsQuerySchema,
  tradeEntityParamsSchema,
  tradeFlagClearRequestSchema,
  tradeFlagCreateSchema,
  tradeFlagParamsSchema,
  tradeAuditEntityType,
  tradeHoldParamsSchema,
} from "./m3";

const ok = (s: { safeParse: (v: unknown) => { success: boolean } }, v: unknown) =>
  expect(
    s.safeParse(v).success,
    JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? `${x}n` : x)),
  ).toBe(true);
const bad = (s: { safeParse: (v: unknown) => { success: boolean } }, v: unknown) =>
  expect(s.safeParse(v).success, JSON.stringify(v)).toBe(false);

// The contract is the source of truth: these checks read docs/api/openapi.yaml so the shared lists cannot drift.
const SPEC = readFileSync(new URL("../../../../docs/api/openapi.yaml", import.meta.url), "utf8");
const UUID = "0190f3a4-5b6c-7d8e-9f01-23456789abcd";

/** `enum: [a, b]` or a block `enum:` list of a top-level component schema. */
function componentEnum(name: string): string[] {
  const inline = new RegExp(
    `\\n    ${name}:\\n      type: string\\n      enum: \\[([^\\]]*)\\]`,
  ).exec(SPEC);
  if (inline) return inline[1]!.split(",").map((s) => s.trim());
  const block = new RegExp(
    `\\n    ${name}:\\n      type: string\\n      enum:\\n((?:        - \\S+\\n)+)`,
  ).exec(SPEC);
  if (!block) throw new Error(`no enum for ${name}`);
  return block[1]!
    .trim()
    .split("\n")
    .map((l) => l.replace(/^\s*- /, "").trim());
}

/** x-audit-event values per operation, keyed by x-api-id. */
function auditEventsByOperation(): Map<string, { milestone: string; events: string[] }> {
  const out = new Map<string, { milestone: string; events: string[] }>();
  let id = "";
  let milestone = "";
  for (const line of SPEC.split("\n")) {
    const idm = /^\s+x-api-id: (\S+)/.exec(line);
    if (idm) id = idm[1]!;
    const msm = /^\s+x-milestone: (\S+)/.exec(line);
    if (msm) milestone = msm[1]!;
    const am = /^\s+x-audit-event: \[(.*)\]\s*$/.exec(line);
    if (am)
      out.set(id, {
        milestone,
        events: am[1]!
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      });
  }
  return out;
}

describe("M3 enums mirror components/schemas", () => {
  it.each([
    ["BuyerInquiryTab", BUYER_INQUIRY_TABS],
    ["BuyerRfqTab", BUYER_RFQ_TABS],
    ["SupplierQuotationTab", SUPPLIER_QUOTATION_TABS],
    ["SupplierRfqResponseStatus", SUPPLIER_RFQ_RESPONSE_STATUSES],
    ["QuotationSourceKind", QUOTATION_SOURCE_KINDS],
    ["RfqVisibility", RFQ_VISIBILITIES],
    ["RfqFrequency", RFQ_FREQUENCIES],
    ["RfqShippingMethod", RFQ_SHIPPING_METHODS],
    ["RfqPaymentPreference", RFQ_PAYMENT_PREFERENCES],
    ["TradeFlagReason", TRADE_FLAG_REASONS],
    ["QuotationRevisionField", QUOTATION_REVISION_FIELDS],
    ["QuotationRejectReason", QUOTATION_REJECT_REASONS],
    ["TradeSignal", TRADE_SIGNALS],
    ["InquiryStatus", INQUIRY_STATUSES],
    ["RfqStatus", RFQ_STATUSES],
    ["QuotationStatus", QUOTATION_STATUSES],
  ] as const)("%s", (name, values) => {
    expect([...values]).toEqual(componentEnum(name));
  });
});

describe("M3 audit actions mirror x-audit-event (ADR-008 item 2)", () => {
  const ops = auditEventsByOperation();
  const trade = [...ops].filter(([id]) =>
    /^(INQ|SINQ|RFQ|SRFQ|BQT|SQT|ATRD)-\d+$|^CRON-0[23]$/.test(id),
  );

  it("covers every M3 operation's audit events, and every listed name is written by a trade operation", () => {
    const m3 = new Set(
      [...ops.values()].filter((o) => o.milestone === "M3").flatMap((o) => o.events),
    );
    for (const e of m3) expect(TRADE_AUDIT_EVENTS as readonly string[], e).toContain(e);
    // `inquiry.reopened` (BR-INQ-18, B-94, T4-43) is written when a converted Draft ends, i.e. by the M4 order
    // operations ORD-04 / ORD-07 / AORD-08, which therefore count as writers of trade events too.
    const orderWriters = [...ops].filter(([id]) => /^(ORD-0[47]|AORD-08)$/.test(id));
    const used = new Set([...trade, ...orderWriters].flatMap(([, o]) => o.events));
    for (const e of TRADE_AUDIT_EVENTS) expect(used.has(e), e).toBe(true);
  });

  it("transition and write lists are disjoint and unique", () => {
    expect(new Set(TRADE_AUDIT_EVENTS).size).toBe(TRADE_AUDIT_EVENTS.length);
    const writes = new Set<string>(TRADE_WRITE_AUDIT_EVENTS);
    for (const e of TRADE_TRANSITION_AUDIT_EVENTS) expect(writes.has(e), e).toBe(false);
  });

  it("audit entity types are Prisma model names (CTO decision for T3-08)", () => {
    const prisma = readFileSync(
      new URL("../../../db/prisma/schema.prisma", import.meta.url),
      "utf8",
    );
    const models = new Set([...prisma.matchAll(/^model (\w+) \{/gm)].map((m) => m[1]));
    for (const name of Object.values(TRADE_AUDIT_ENTITY_TYPES))
      expect(models.has(name), name).toBe(true);
    for (const e of TRADE_AUDIT_EVENTS) expect(models.has(tradeAuditEntityType(e)), e).toBe(true);
    expect(tradeAuditEntityType("inquiry.flagged")).toBe("Inquiry");
    expect(tradeAuditEntityType("rfq.published")).toBe("Rfq");
    expect(tradeAuditEntityType("order.created")).toBe("Order");
    expect(tradeAuditEntityType("trade_case.assigned")).toBe("TradeCase");
  });

  it("names follow <entity>.<past tense> per entity (ADR-008 item 2)", () => {
    for (const e of TRADE_TRANSITION_AUDIT_EVENTS)
      expect(e).toMatch(/^(inquiry|rfq|quotation)\.[a-z_]+$/);
  });
});

describe("M3 error details (components/schemas/Error)", () => {
  it("lists exactly the contract's reasons, including the M3 ones", () => {
    const m = /Machine reason, e\.g\. ([a-z_, ]+)\n/.exec(SPEC);
    expect(m).not.toBeNull();
    expect([...API_ERROR_REASONS]).toEqual(m![1]!.split(",").map((s) => s.trim()));
    for (const r of [
      "concurrent_update",
      "fx_rate_unavailable",
      "not_available",
      "supplier_suspended",
    ])
      expect(API_ERROR_REASONS as readonly string[]).toContain(r);
  });

  it("details.entity mirrors the contract enum", () => {
    const m = /\n\s+entity:\n\s+type: string\n\s+enum: \[([^\]]*)\]/.exec(SPEC);
    expect([...TRANSITION_ERROR_ENTITIES]).toEqual(m![1]!.split(",").map((s) => s.trim()));
  });

  it("parses an ADR-008 effective-expiry refusal and keeps unknown keys", () => {
    const d = apiErrorDetailsSchema.parse({
      reason: "invalid_state_transition",
      entity: "quotation",
      currentStatus: "submitted",
      effectiveStatus: "expired",
      attemptedAction: "accept",
      extra: 1,
    });
    expect(d).toMatchObject({ entity: "quotation", effectiveStatus: "expired", extra: 1 });
    bad(apiErrorDetailsSchema, { entity: "product" });
  });
});

describe("M3 path parameters", () => {
  it("public IDs per record type", () => {
    ok(rfqParamsSchema, { rfqId: "RFQ-8821" });
    bad(rfqParamsSchema, { rfqId: "QT-8821" });
    ok(tradeEntityParamsSchema, { entityType: "inquiries", entityId: "INQ-3301" });
    ok(tradeEntityParamsSchema, { entityType: "quotations", entityId: "QT-4410" });
    bad(tradeEntityParamsSchema, { entityType: "rfqs", entityId: "INQ-3301" });
    bad(tradeEntityParamsSchema, { entityType: "orders", entityId: "ORD-24018" });
    ok(tradeFlagParamsSchema, { entityType: "rfqs", entityId: "RFQ-8821", flagId: UUID });
    bad(tradeFlagParamsSchema, { entityType: "rfqs", entityId: "RFQ-8821", flagId: "1" });
    ok(tradeHoldParamsSchema, { entityType: "messages", entityId: UUID });
    bad(tradeHoldParamsSchema, { entityType: "messages", entityId: "INQ-3301" });
    bad(tradeHoldParamsSchema, { entityType: "quotations", entityId: "QT-4410" });
  });
});

describe("M3 inquiry schemas (INQ-02…10, SINQ-01…12)", () => {
  it("list queries: tabs, exact statuses (repeated keys), assignee", () => {
    expect(buyerInquiriesQuerySchema.parse({ status: "sent" })).toMatchObject({
      status: ["sent"],
      limit: 20,
    });
    bad(buyerInquiriesQuerySchema, { tab: "archived" });
    bad(buyerInquiriesQuerySchema, { status: ["sent", "sent"] });
    ok(supplierInquiriesQuerySchema, { assignee: "me" });
    ok(supplierInquiriesQuerySchema, { assignee: UUID });
    bad(supplierInquiriesQuerySchema, { assignee: "someone" });
  });

  it("messages: body 1–5000, at most 5 unique attachments; internal notes default off", () => {
    ok(inquiryMessageCreateSchema, { body: "Can you do 500 pcs?" });
    bad(inquiryMessageCreateSchema, { body: "   " });
    bad(inquiryMessageCreateSchema, { body: "x".repeat(5001) });
    bad(inquiryMessageCreateSchema, { body: "hi", attachmentUploadIds: [UUID, UUID] });
    bad(inquiryMessageCreateSchema, { body: "hi", internal: true });
    expect(supplierInquiryMessageCreateSchema.parse({ body: "hi" }).internal).toBe(false);
  });

  it("report, assign (null unassigns), saved replies", () => {
    ok(inquiryReportCreateSchema, { reason: "off_platform_payment", note: "Asked for WhatsApp" });
    bad(inquiryReportCreateSchema, { reason: "rude" });
    ok(inquiryAssignRequestSchema, { assigneeUserId: null });
    bad(inquiryAssignRequestSchema, {});
    ok(savedReplyUpdateSchema, { body: "Thanks!", version: 2 });
    bad(savedReplyUpdateSchema, { body: "Thanks!" });
  });
});

/** Body of one top-level component schema (up to the next 4-space key). */
function componentBlock(name: string): string {
  const m = new RegExp(`\\n    ${name}:\\n((?:      .*\\n|\\n)+)`).exec(SPEC);
  if (!m) throw new Error(`no component ${name}`);
  return m[1]!;
}

describe("T4-F3 assignable members (SINQ-13) and T4-F2 staffNotes (ATRD-06), T4-03", () => {
  it("SINQ-13 is contracted with supplier.inquiries.view and the shared schema mirrors its fields", () => {
    const op = /\n {2}\/api\/v1\/supplier\/inquiries\/assignees:\n([\s\S]*?)\n {2}\/api\//.exec(
      SPEC,
    );
    expect(op).not.toBeNull();
    expect(op![1]).toContain("x-api-id: SINQ-13");
    expect(op![1]).toContain("x-permission: supplier.inquiries.view");
    expect(componentBlock("SupplierInquiryAssignee")).toContain("required: [id, name, isCaller]");
    ok(supplierInquiryAssigneeListSchema, { items: [{ id: UUID, name: "Rahim", isCaller: true }] });
    ok(supplierInquiryAssigneeListSchema, { items: [] });
    // id and name only: no e-mail or role may leak through the shared parser
    bad(supplierInquiryAssigneeListSchema, {
      items: [{ id: UUID, name: "Rahim", isCaller: false, email: "r@example.test" }],
    });
    bad(supplierInquiryAssigneeListSchema, {
      items: [{ id: "1", name: "Rahim", isCaller: false }],
    });
  });

  it("AdminQuotation names the staff notes staffNotes so QuotationTerms.notes keeps the notes to the buyer", () => {
    const block = componentBlock("AdminQuotation");
    expect(block).toContain("required: [versions, diff, decision, flags, staffNotes, actions]");
    expect(block).toMatch(/\n {12}staffNotes:\n/);
    expect(block).not.toMatch(/\n {12}notes:\n/);
    expect(componentBlock("QuotationTerms")).toMatch(/\n {8}notes:\n/);
  });
});

describe("M3 RFQ schemas (RFQ-01…10, SRFQ-01…06)", () => {
  it("a draft needs only a title; full RFQs carry money as minor units with a currency", () => {
    ok(rfqCreateSchema, { title: "Jute tote bags" });
    bad(rfqCreateSchema, {});
    bad(rfqCreateSchema, { title: "ab" });
    const r = rfqCreateSchema.parse({
      title: "Jute tote bags",
      quantity: 5000,
      unit: "pcs",
      targetUnitPrice: { amountMinor: 125, currency: "USD" },
      destinationCountry: "US",
      incoterm: "FOB",
      requiredBy: "2027-02-01",
      deadline: "2026-12-20T00:00:00Z",
      visibility: "invited",
      invitedSupplierIds: ["SUP-1001"],
      certificationsRequired: ["OEKO-TEX"],
    });
    expect(r.targetUnitPrice?.amountMinor).toBe(125n);
    bad(rfqCreateSchema, { title: "Jute", targetUnitPrice: { amountMinor: 125 } });
    bad(rfqCreateSchema, { title: "Jute", targetUnitPrice: { amountMinor: 1.5, currency: "USD" } });
    bad(rfqCreateSchema, { title: "Jute", invitedSupplierIds: ["SUP-1001", "SUP-1001"] });
    bad(rfqCreateSchema, { title: "Jute", quantity: 0 });
    bad(rfqCreateSchema, { title: "Jute", status: "published" });
  });

  it("updates need the ADR-005 version; null clears a nullable field", () => {
    ok(rfqUpdateSchema, { version: 3, quantity: null, deadline: null });
    bad(rfqUpdateSchema, { quantity: 10 });
    bad(rfqUpdateSchema, { version: 3, title: null });
    expect(rfqDeleteQuerySchema.parse({ version: "4" })).toEqual({ version: 4 });
    ok(rfqCancelRequestSchema, {});
    bad(rfqCancelRequestSchema, { reason: "no" });
  });

  it("buyer lists, compare 2–4 quotations", () => {
    expect(buyerRfqsQuerySchema.parse({})).toMatchObject({ sort: "updated_desc", limit: 20 });
    expect(rfqQuotationsQuerySchema.parse({ shortlisted: "true" })).toMatchObject({
      shortlisted: true,
      sort: "submitted_desc",
    });
    expect(rfqCompareQuerySchema.parse({ quotationIds: ["QT-1", "QT-2"] }).quotationIds).toEqual([
      "QT-1",
      "QT-2",
    ]);
    bad(rfqCompareQuerySchema, { quotationIds: "QT-1" });
    bad(rfqCompareQuerySchema, { quotationIds: ["QT-1", "QT-2", "QT-3", "QT-4", "QT-5"] });
  });

  it("supplier marketplace filters and defaults", () => {
    expect(supplierRfqsQuerySchema.parse({})).toMatchObject({
      view: "matching",
      saved: false,
      dismissed: false,
      sort: "posted_desc",
    });
    const f = supplierRfqsQuerySchema.parse({
      destinationCountry: "US",
      quantityMin: "100",
      deadlineBefore: "2026-12-31",
      responseStatus: ["quoted", "shortlisted"],
    });
    expect(f).toMatchObject({ destinationCountry: ["US"], quantityMin: 100 });
    bad(supplierRfqsQuerySchema, { quantityMin: "0" });
    bad(supplierRfqsQuerySchema, { deadlineBefore: "31/12/2026" });
    bad(supplierRfqsQuerySchema, { view: "saved" });
  });
});

describe("M3 quotation schemas (BQT-01…09, SQT-01…14)", () => {
  const terms = {
    quantity: 5000,
    unit: "pcs",
    unitPrice: { amountMinor: 118, currency: "USD" },
    moq: 1000,
    leadTimeDays: 30,
    incoterm: "FOB",
    port: "Chattogram",
    paymentTerms: "30% advance, 70% against BL",
    validUntil: "2026-12-31",
  };

  it("create quotes exactly one of an RFQ or an inquiry", () => {
    ok(quotationCreateSchema, { rfqId: "RFQ-8821", ...terms });
    ok(quotationCreateSchema, { inquiryId: "INQ-3301" });
    bad(quotationCreateSchema, terms);
    bad(quotationCreateSchema, { rfqId: "RFQ-8821", inquiryId: "INQ-3301" });
    bad(quotationCreateSchema, { rfqId: "RFQ-8821", leadTimeDays: 3651 });
    bad(quotationCreateSchema, {
      rfqId: "RFQ-8821",
      unitPrice: { amountMinor: 1, currency: "EUR" },
    });
  });

  it("drafts need editVersion; revisions keep omitted fields", () => {
    ok(quotationUpdateSchema, { editVersion: 1, notes: null });
    bad(quotationUpdateSchema, { notes: "x" });
    ok(quotationReviseSchema, {});
    ok(quotationReviseSchema, { unitPrice: { amountMinor: 110, currency: "USD" } });
    bad(quotationReviseSchema, { rfqId: "RFQ-8821" });
  });

  it("buyer responses: revision note, reject reason or code", () => {
    ok(quotationRevisionRequestCreateSchema, { note: "Please lower the MOQ", fields: ["moq"] });
    bad(quotationRevisionRequestCreateSchema, { note: "ok" });
    bad(quotationRevisionRequestCreateSchema, { note: "Lower it", fields: ["moq", "moq"] });
    ok(quotationRejectRequestSchema, { reason: "Price too high" });
    ok(quotationRejectRequestSchema, { reasonCode: "price_too_high", note: "" });
    bad(quotationRejectRequestSchema, { reasonCode: "cheaper" });
  });

  it("list queries", () => {
    expect(buyerQuotationsQuerySchema.parse({ status: "submitted" })).toMatchObject({
      status: ["submitted"],
      sort: "updated_desc",
    });
    bad(buyerQuotationsQuerySchema, { supplierId: "PRD-1" });
    expect(supplierQuotationsQuerySchema.parse({ tab: "revision_requested" }).tab).toBe(
      "revision_requested",
    );
    bad(supplierQuotationsQuerySchema, { tab: "revised" });
  });

  it("templates never carry quantity or unit price (B-08)", () => {
    ok(quotationTemplateCreateSchema, {
      name: "Standard FOB",
      terms: { incoterm: "FOB", validityDays: 14 },
    });
    bad(quotationTemplateCreateSchema, {
      name: "x",
      terms: { unitPrice: { amountMinor: 1, currency: "USD" } },
    });
    bad(quotationTemplateCreateSchema, { name: "x", terms: { validityDays: 366 } });
    bad(quotationTemplateUpdateSchema, { name: "x" });
  });
});

describe("M3 trade monitoring schemas (ATRD-01…14)", () => {
  it("admin list filters", () => {
    expect(
      adminInquiriesQuerySchema.parse({ minAgeHours: "48", flagged: "true", assignedTo: "none" }),
    ).toMatchObject({
      minAgeHours: 48,
      flagged: true,
      assignedTo: "none",
      sort: "created_desc",
    });
    bad(adminInquiriesQuerySchema, { minAgeHours: "8761" });
    expect(adminRfqsQuerySchema.parse({ signal: "zero_quotes_72h" }).sort).toBe("published_desc");
    bad(adminRfqsQuerySchema, { visibility: "public" });
    expect(adminQuotationsQuerySchema.parse({ source: "inquiry" }).sort).toBe("created_desc");
  });

  it("flag and clear bodies", () => {
    ok(tradeFlagCreateSchema, { reason: "spam" });
    bad(tradeFlagCreateSchema, { reason: "spam", note: "x".repeat(1001) });
    ok(tradeFlagClearRequestSchema, {});
    bad(tradeFlagClearRequestSchema, { reason: "spam" });
  });
});
