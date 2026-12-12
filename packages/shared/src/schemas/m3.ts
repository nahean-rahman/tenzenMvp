// Zod schemas for the M3 Quoting API bodies, queries and path parameters (docs/api/openapi.yaml, x-milestone M3:
// inquiries and RFQs in T3-02, commits 34fc087 / b01f6f0; quotations, trade monitoring and CRON-02/03 in T3-03,
// commit f9e4fe3). Shared by the server (validation at the API boundary, BR-GEN-11) and the frontend (forms, URL
// state). Each schema names the operation or component it mirrors.
//
// Business preconditions are enforced by the services, not here: status machines and effective expiry (ADR-008),
// RFQ_VISIBLE / RFQ_QUOTABLE (permissions.ts, ADR-009), flag-dependent fields (`freight` with FF_QUOTATION_TEMPLATES,
// `reasonCode` / `fields` with FF_QUOTATION_REASON_CODES, `dismissed` / `held` filters: 422 `not_available` while
// off), `invitedSupplierIds` only with visibility `invited`, RFQ-03 completeness, `amountMinor > 0` at submit,
// `validUntil` not before today (BR-QT-02) and the money currency rules (BR-GEN-03/04).
//
// Also the shared names the M3 services use: the contract's `x-audit-event` values (ADR-008 item 2, BR-GEN-06/07) and
// the error `details` of components/schemas/Error (reasons, `entity`, `effectiveStatus`).
// Zod is configured (jitless in the browser) before this module creates a schema; see zod-config.ts.
import "../zod-config";
import { z } from "zod";
import { currencySchema } from "../money";
import { publicIdSchema } from "../ids";
import { INQUIRY_STATUSES, QUOTATION_STATUSES, RFQ_STATUSES } from "../status-machines";
import { countryCodeSchema, cursorSchema, limitSchema, uuidSchema } from "./m0";
import {
  INCOTERMS,
  productIdSchema,
  supplierIdSchema,
  versionQuerySchema,
  versionSchema,
} from "./m1";
import { queryArray, queryBool, queryInt } from "./m2";

const isoDate = z.iso.date();

// ---- IDs ---------------------------------------------------------------------------------------------------------
/** components/schemas/InquiryId */
export const inquiryIdSchema = publicIdSchema("INQ");
/** components/schemas/RfqId */
export const rfqIdSchema = publicIdSchema("RFQ");
/** components/schemas/QuotationId */
export const quotationIdSchema = publicIdSchema("QT");

// ---- Enums (mirror components/schemas) -----------------------------------------------------------------------------
/** components/schemas/BuyerInquiryTab (INQ-02, SINQ-01). */
export const BUYER_INQUIRY_TABS = [
  "all",
  "unread",
  "awaiting_supplier",
  "replied",
  "closed",
] as const;
/** components/schemas/BuyerRfqTab (RFQ-04). */
export const BUYER_RFQ_TABS = ["draft", "open", "quoting", "awarded", "closed", "expired"] as const;
/** components/schemas/SupplierQuotationTab (SQT-01, CTO D5). */
export const SUPPLIER_QUOTATION_TABS = [
  "draft",
  "submitted",
  "revision_requested",
  "accepted",
  "rejected",
  "expired",
  "withdrawn",
] as const;
/** components/schemas/SupplierRfqResponseStatus (SRFQ-01). */
export const SUPPLIER_RFQ_RESPONSE_STATUSES = [
  "not_responded",
  "draft_quote",
  "quoted",
  "shortlisted",
  "revision_requested",
  "accepted",
  "not_selected",
  "rejected",
  "expired",
  "withdrawn",
] as const;
/** components/schemas/QuotationSourceKind */
export const QUOTATION_SOURCE_KINDS = ["rfq", "inquiry"] as const;
/** components/schemas/RfqVisibility (RFQ_VISIBLE). */
export const RFQ_VISIBILITIES = ["all_verified", "exporters_only", "invited"] as const;
/** components/schemas/RfqFrequency */
export const RFQ_FREQUENCIES = ["one_time", "recurring"] as const;
/** components/schemas/RfqShippingMethod */
export const RFQ_SHIPPING_METHODS = ["sea_fcl", "sea_lcl", "air", "courier"] as const;
/** components/schemas/RfqPaymentPreference */
export const RFQ_PAYMENT_PREFERENCES = ["tt", "lc_at_sight", "dp", "tt_30_70"] as const;
/** components/schemas/TradeFlagReason (INQ-10 buyer report, ATRD-07 staff flag). */
export const TRADE_FLAG_REASONS = ["spam", "off_platform_payment", "abusive"] as const;
/** components/schemas/QuotationRevisionField (BQT-04 `fields`, FF_QUOTATION_REASON_CODES, B-74). */
export const QUOTATION_REVISION_FIELDS = [
  "unit_price",
  "quantity",
  "moq",
  "lead_time",
  "incoterm_port",
  "payment_terms",
  "validity",
  "sample_terms",
  "attachments",
] as const;
/** components/schemas/QuotationRejectReason (BQT-05 `reasonCode`, FF_QUOTATION_REASON_CODES, B-74). */
export const QUOTATION_REJECT_REASONS = [
  "price_too_high",
  "lead_time_too_long",
  "terms_not_acceptable",
  "chose_another_supplier",
  "other",
] as const;
/** Display labels of QuotationRejectReason (B-74), shared by the buyer reject dialog and the supplier notice. */
export const QUOTATION_REJECT_REASON_LABELS: Record<(typeof QUOTATION_REJECT_REASONS)[number], string> = {
  price_too_high: "Price too high",
  lead_time_too_long: "Lead time too long",
  terms_not_acceptable: "Terms not acceptable",
  chose_another_supplier: "Chose another supplier",
  other: "Other",
};
/** components/schemas/TradeSignal (ATRD-01/03/05). */
export const TRADE_SIGNALS = [
  "unanswered_48h",
  "zero_quotes_72h",
  "flagged",
  "held",
  "escalated",
] as const;
/** ATRD-07…12 `entityType` path values. */
export const TRADE_ENTITY_TYPES = ["inquiries", "rfqs", "quotations"] as const;
/** ATRD-13/14 `entityType` path values (FF_TRADE_HOLD, B-70). */
export const TRADE_HOLD_ENTITY_TYPES = ["inquiries", "rfqs", "messages"] as const;

export const RFQ_SORTS = ["updated_desc", "deadline_asc", "created_desc"] as const;
export const RFQ_QUOTATION_SORTS = [
  "submitted_desc",
  "unit_price_asc",
  "total_asc",
  "lead_time_asc",
] as const;
export const SUPPLIER_RFQ_VIEWS = ["matching", "all"] as const;
export const SUPPLIER_RFQ_SORTS = ["posted_desc", "deadline_asc"] as const;
export const BUYER_QUOTATION_SORTS = ["updated_desc", "valid_until_asc", "total_asc"] as const;
export const SUPPLIER_QUOTATION_SORTS = [
  "updated_desc",
  "valid_until_asc",
  "created_desc",
] as const;
export const ADMIN_INQUIRY_SORTS = ["created_desc", "created_asc", "last_message_desc"] as const;
export const ADMIN_RFQ_SORTS = ["published_desc", "published_asc", "deadline_asc"] as const;
export const ADMIN_QUOTATION_SORTS = ["created_desc", "updated_desc", "valid_until_asc"] as const;

// ---- Shared pieces -----------------------------------------------------------------------------------------------
/**
 * components/schemas/Money as a request field: minor units (int64) with a required ISO currency (BR-GEN-03/04).
 * Unlike `moneySchema` (M1 products), the contract requires `currency` here.
 */
export const moneyInputSchema = z.object({
  amountMinor: z
    .bigint()
    .or(z.number().int().safe())
    .transform((v) => BigInt(v)),
  currency: currencySchema,
});

const uniqueList = <T extends z.ZodType>(item: T, max: number) =>
  z
    .array(item)
    .max(max)
    .refine((a) => new Set(a as unknown[]).size === a.length, "Items must be unique");
const attachmentUploadIds = (max: number) =>
  z
    .array(uuidSchema)
    .max(max)
    .refine((a) => new Set(a).size === a.length, "Attach each file once");
const nullableText = (max: number) => z.string().trim().max(max).nullable();
const q = z.string().min(1).max(200);
const pageFields = { cursor: cursorSchema.optional(), limit: limitSchema };

// ---- Path parameters ---------------------------------------------------------------------------------------------
export const inquiryParamsSchema = z.object({ inquiryId: inquiryIdSchema });
export const rfqParamsSchema = z.object({ rfqId: rfqIdSchema });
export const quotationParamsSchema = z.object({ quotationId: quotationIdSchema });

const TRADE_ENTITY_PREFIX: Record<(typeof TRADE_ENTITY_TYPES)[number], "INQ" | "RFQ" | "QT"> = {
  inquiries: "INQ",
  rfqs: "RFQ",
  quotations: "QT",
};
/** ATRD-07…11 path: `entityId` is the public ID of the record type (INQ-, RFQ-, QT-; head quotations only). */
export const tradeEntityParamsSchema = z
  .object({ entityType: z.enum(TRADE_ENTITY_TYPES), entityId: z.string().max(40) })
  .refine((v) => publicIdSchema(TRADE_ENTITY_PREFIX[v.entityType]).safeParse(v.entityId).success, {
    path: ["entityId"],
    message: "Use the public ID of this record type",
  });
/** ATRD-12 path. */
export const tradeFlagParamsSchema = z
  .object({
    entityType: z.enum(TRADE_ENTITY_TYPES),
    entityId: z.string().max(40),
    flagId: uuidSchema,
  })
  .refine((v) => publicIdSchema(TRADE_ENTITY_PREFIX[v.entityType]).safeParse(v.entityId).success, {
    path: ["entityId"],
    message: "Use the public ID of this record type",
  });
/** ATRD-13/14 path (FF_TRADE_HOLD): INQ- or RFQ- public id, or a message UUID. */
export const tradeHoldParamsSchema = z
  .object({ entityType: z.enum(TRADE_HOLD_ENTITY_TYPES), entityId: z.string().max(40) })
  .refine(
    (v) =>
      (v.entityType === "inquiries"
        ? inquiryIdSchema
        : v.entityType === "rfqs"
          ? rfqIdSchema
          : uuidSchema
      ).safeParse(v.entityId).success,
    { path: ["entityId"], message: "Use the ID of this record type" },
  );

// ---- Inquiries (INQ-02…10, SINQ-01…07, SINQ-09…12) ---------------------------------------------------------------
/** INQ-02 GET /api/v1/buyer/inquiries */
export const buyerInquiriesQuerySchema = z.object({
  tab: z.enum(BUYER_INQUIRY_TABS).optional(),
  status: queryArray(z.enum(INQUIRY_STATUSES), 7).optional(),
  q: q.optional(),
  ...pageFields,
});
/** SINQ-01 GET /api/v1/supplier/inquiries; `assignee` = `me`, `unassigned` or a member user id (BR-INQ-10). */
export const supplierInquiriesQuerySchema = buyerInquiriesQuerySchema.extend({
  assignee: z.union([z.enum(["me", "unassigned"]), uuidSchema]).optional(),
});
/** INQ-04, SINQ-03, BQT-08, SQT-13, SQT-09: cursor pages. */
export const tradePageQuerySchema = z.object(pageFields);

/** components/schemas/InquiryMessageCreate (INQ-05; also BQT-09 / SQT-14 under FF_RFQ_MESSAGES). */
export const inquiryMessageCreateSchema = z.strictObject({
  body: z.string().trim().min(1).max(5000),
  attachmentUploadIds: attachmentUploadIds(5).optional(),
});
export type InquiryMessageCreateInput = z.infer<typeof inquiryMessageCreateSchema>;
/** components/schemas/SupplierInquiryMessageCreate (SINQ-04); `internal` = note for the supplier team (BR-INQ-09). */
export const supplierInquiryMessageCreateSchema = inquiryMessageCreateSchema.extend({
  internal: z.boolean().default(false),
});
export type SupplierInquiryMessageCreateInput = z.infer<typeof supplierInquiryMessageCreateSchema>;
/** components/schemas/InquiryReportCreate (INQ-10). */
export const inquiryReportCreateSchema = z.strictObject({
  reason: z.enum(TRADE_FLAG_REASONS),
  note: z.string().trim().max(1000).optional(),
});
/** components/schemas/InquiryAssignRequest (SINQ-06, ATRD-09); null unassigns. */
export const inquiryAssignRequestSchema = z.strictObject({ assigneeUserId: uuidSchema.nullable() });
/**
 * components/schemas/SupplierInquiryAssigneeList (SINQ-13, T4-F3): the active members of the caller's supplier company
 * that SINQ-06 accepts as assignee, id and name only (BR-INQ-10). The WF-044 filter and WF-045 picker parse it.
 */
export const supplierInquiryAssigneeSchema = z.strictObject({
  id: uuidSchema,
  name: z.string(),
  isCaller: z.boolean(),
});
export type SupplierInquiryAssignee = z.infer<typeof supplierInquiryAssigneeSchema>;
export const supplierInquiryAssigneeListSchema = z.strictObject({
  items: z.array(supplierInquiryAssigneeSchema),
});
export type SupplierInquiryAssigneeList = z.infer<typeof supplierInquiryAssigneeListSchema>;
/** components/schemas/SavedReplyCreate (SINQ-10, FF_SAVED_REPLIES). */
export const savedReplyCreateSchema = z.strictObject({ body: z.string().trim().min(1).max(1000) });
/** components/schemas/SavedReplyUpdate (SINQ-11, ADR-005 version). */
export const savedReplyUpdateSchema = savedReplyCreateSchema.extend({ version: versionSchema });

// ---- Buyer RFQs (RFQ-01…10) --------------------------------------------------------------------------------------
const rfqFieldsShape = {
  title: z.string().trim().min(3).max(200),
  /** Rich text, sanitized on the server. */
  description: z.string().max(20000),
  categoryId: uuidSchema.nullable(),
  attachmentUploadIds: attachmentUploadIds(10),
  sampleRequired: z.boolean(),
  quantity: z.number().int().min(1).max(1_000_000_000).nullable(),
  unit: z.string().trim().min(1).max(20).nullable(),
  /** Target unit price; its currency is the RFQ currency. */
  targetUnitPrice: moneyInputSchema.nullable(),
  frequency: z.enum(RFQ_FREQUENCIES).nullable(),
  destinationCountry: countryCodeSchema.nullable(),
  destinationPort: nullableText(120),
  incoterm: z.enum(INCOTERMS).nullable(),
  requiredBy: isoDate.nullable(),
  shippingMethod: z.enum(RFQ_SHIPPING_METHODS).nullable(),
  packaging: nullableText(1000),
  paymentPreference: z.enum(RFQ_PAYMENT_PREFERENCES).nullable(),
  /** null on publish → publish + 30 days (BR-RFQ-04). */
  deadline: z.iso.datetime({ offset: true }).nullable(),
  visibility: z.enum(RFQ_VISIBILITIES),
  /** Only with visibility `invited` (service check); the full list replaces the stored invites. */
  invitedSupplierIds: uniqueList(supplierIdSchema, 50),
  certificationsRequired: uniqueList(z.string().trim().min(1).max(80), 20),
};
const optionalShape = <S extends Record<string, z.ZodType>>(shape: S) =>
  Object.fromEntries(Object.entries(shape).map(([k, v]) => [k, v.optional()])) as {
    [K in keyof S]: z.ZodOptional<S[K]>;
  };

/** components/schemas/RfqCreate (RFQ-01 draft): only `title` is required; RFQ-03 checks completeness. */
export const rfqCreateSchema = z.strictObject({
  ...optionalShape(rfqFieldsShape),
  title: rfqFieldsShape.title,
});
export type RfqCreateInput = z.infer<typeof rfqCreateSchema>;
/** components/schemas/RfqUpdate (RFQ-02): omitted fields unchanged, null clears; ADR-005 `version`. */
export const rfqUpdateSchema = z.strictObject({
  ...optionalShape(rfqFieldsShape),
  version: versionSchema,
});
export type RfqUpdateInput = z.infer<typeof rfqUpdateSchema>;
/** RFQ-10 DELETE query (ADR-005). */
export const rfqDeleteQuerySchema = z.object({ version: versionQuerySchema });
/** components/schemas/RfqCancelRequest (RFQ-09). */
export const rfqCancelRequestSchema = z.strictObject({
  reason: z.string().trim().min(3).max(1000).optional(),
});

/** RFQ-04 GET /api/v1/buyer/rfqs */
export const buyerRfqsQuerySchema = z.object({
  tab: z.enum(BUYER_RFQ_TABS).optional(),
  status: queryArray(z.enum(RFQ_STATUSES), 9).optional(),
  q: q.optional(),
  sort: z.enum(RFQ_SORTS).default("updated_desc"),
  ...pageFields,
});
/** RFQ-06 GET /api/v1/buyer/rfqs/{rfqId}/quotations */
export const rfqQuotationsQuerySchema = z.object({
  status: queryArray(z.enum(QUOTATION_STATUSES), 9).optional(),
  shortlisted: queryBool.optional(),
  sort: z.enum(RFQ_QUOTATION_SORTS).default("submitted_desc"),
  ...pageFields,
});
/** RFQ-07 GET /api/v1/buyer/rfqs/{rfqId}/compare: 2 to 4 quotation ids, order kept (BR-RFQ-15). */
export const rfqCompareQuerySchema = z.object({
  quotationIds: queryArray(quotationIdSchema, 4).refine(
    (a) => a.length >= 2,
    "Compare 2 to 4 quotations",
  ),
});

// ---- Supplier RFQ marketplace (SRFQ-01…06) -----------------------------------------------------------------------
/** SRFQ-01 GET /api/v1/supplier/rfqs (`dismissed=true` needs FF_RFQ_FEED_RULES: service 422 while off). */
export const supplierRfqsQuerySchema = z.object({
  view: z.enum(SUPPLIER_RFQ_VIEWS).default("matching"),
  saved: queryBool.default(false),
  dismissed: queryBool.default(false),
  category: z.string().min(1).max(120).optional(),
  destinationCountry: queryArray(countryCodeSchema, 20).optional(),
  buyerCountry: queryArray(countryCodeSchema, 20).optional(),
  quantityMin: queryInt(1, 9_999_999_999).optional(),
  quantityMax: queryInt(1, 9_999_999_999).optional(),
  deadlineBefore: isoDate.optional(),
  postedAfter: isoDate.optional(),
  certifications: queryArray(z.string().min(1).max(80), 20).optional(),
  responseStatus: queryArray(z.enum(SUPPLIER_RFQ_RESPONSE_STATUSES), 10).optional(),
  q: q.optional(),
  sort: z.enum(SUPPLIER_RFQ_SORTS).default("posted_desc"),
  ...pageFields,
});

// ---- Quotations (BQT-01…09, SQT-01…14) ---------------------------------------------------------------------------
const quotationTermsShape = {
  /** One of the caller company's products; null = custom item. */
  productId: productIdSchema.nullable(),
  quantity: z.number().int().min(1).max(100_000_000).nullable(),
  unit: z.string().trim().min(1).max(20).nullable(),
  /** `amountMinor > 0` at submit (service). */
  unitPrice: moneyInputSchema.nullable(),
  /** FF_QUOTATION_TEMPLATES only (BR-QT-11); 422 `not_available` while off (service). */
  freight: moneyInputSchema.nullable(),
  moq: z.number().int().min(1).nullable(),
  leadTimeDays: z.number().int().min(1).max(3650).nullable(),
  incoterm: z.enum(INCOTERMS).nullable(),
  port: nullableText(120),
  paymentTerms: nullableText(500),
  /** Not before today (UTC); empty = submission + 14 days (BR-QT-02; service). */
  validUntil: isoDate.nullable(),
  sampleTerms: nullableText(1000),
  notes: nullableText(5000),
  attachmentUploadIds: attachmentUploadIds(10),
};
const quotationTermsOptional = optionalShape(quotationTermsShape);

/** components/schemas/QuotationCreate (SQT-02): exactly one of `rfqId` / `inquiryId`. */
export const quotationCreateSchema = z
  .strictObject({
    rfqId: rfqIdSchema.optional(),
    inquiryId: inquiryIdSchema.optional(),
    ...quotationTermsOptional,
  })
  .refine((v) => (v.rfqId === undefined) !== (v.inquiryId === undefined), {
    path: ["rfqId"],
    message: "Quote either an RFQ or an inquiry",
  });
export type QuotationCreateInput = z.infer<typeof quotationCreateSchema>;
/** components/schemas/QuotationUpdate (SQT-04, draft only): ADR-005 `editVersion`. */
export const quotationUpdateSchema = z.strictObject({
  editVersion: versionSchema,
  ...quotationTermsOptional,
});
export type QuotationUpdateInput = z.infer<typeof quotationUpdateSchema>;
/** components/schemas/QuotationRevise (SQT-07): version n + 1, omitted fields keep the current value. */
export const quotationReviseSchema = z.strictObject(quotationTermsOptional);
export type QuotationReviseInput = z.infer<typeof quotationReviseSchema>;
/** components/schemas/QuotationRevisionRequestCreate (BQT-04); `fields` needs FF_QUOTATION_REASON_CODES (service). */
export const quotationRevisionRequestCreateSchema = z.strictObject({
  note: z.string().trim().min(3).max(2000),
  fields: uniqueList(z.enum(QUOTATION_REVISION_FIELDS), 9).optional(),
});
/**
 * components/schemas/QuotationRejectRequest (BQT-05). Which of `reason` / `reasonCode` is required depends on
 * FF_QUOTATION_REASON_CODES (B-74), so the service checks it.
 */
export const quotationRejectRequestSchema = z.strictObject({
  reason: z.string().trim().min(3).max(500).optional(),
  reasonCode: z.enum(QUOTATION_REJECT_REASONS).optional(),
  note: z.string().trim().max(2000).optional(),
});

/** BQT-01 GET /api/v1/buyer/quotations (never drafts, BR-QT-09). */
export const buyerQuotationsQuerySchema = z.object({
  status: queryArray(z.enum(QUOTATION_STATUSES), 8).optional(),
  source: z.enum(QUOTATION_SOURCE_KINDS).optional(),
  rfqId: rfqIdSchema.optional(),
  inquiryId: inquiryIdSchema.optional(),
  supplierId: supplierIdSchema.optional(),
  shortlisted: queryBool.optional(),
  sort: z.enum(BUYER_QUOTATION_SORTS).default("updated_desc"),
  q: q.optional(),
  ...pageFields,
});
/** SQT-01 GET /api/v1/supplier/quotations */
export const supplierQuotationsQuerySchema = z.object({
  tab: z.enum(SUPPLIER_QUOTATION_TABS).optional(),
  source: z.enum(QUOTATION_SOURCE_KINDS).optional(),
  rfqId: rfqIdSchema.optional(),
  inquiryId: inquiryIdSchema.optional(),
  sort: z.enum(SUPPLIER_QUOTATION_SORTS).default("updated_desc"),
  q: q.optional(),
  ...pageFields,
});

/** components/schemas/QuotationTemplateTerms (B-08): never quantity or unit price. */
export const quotationTemplateTermsSchema = z.strictObject({
  unit: quotationTermsShape.unit.optional(),
  moq: quotationTermsShape.moq.optional(),
  leadTimeDays: quotationTermsShape.leadTimeDays.optional(),
  incoterm: quotationTermsShape.incoterm.optional(),
  port: quotationTermsShape.port.optional(),
  paymentTerms: quotationTermsShape.paymentTerms.optional(),
  sampleTerms: quotationTermsShape.sampleTerms.optional(),
  notes: quotationTermsShape.notes.optional(),
  freight: quotationTermsShape.freight.optional(),
  validityDays: z.number().int().min(1).max(365).nullable().optional(),
  currency: currencySchema.nullable().optional(),
});
/** components/schemas/QuotationTemplateCreate (SQT-10, FF_QUOTATION_TEMPLATES). */
export const quotationTemplateCreateSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  terms: quotationTemplateTermsSchema,
});
/** components/schemas/QuotationTemplateUpdate (SQT-11, ADR-005 version). */
export const quotationTemplateUpdateSchema = z.strictObject({
  version: versionSchema,
  name: quotationTemplateCreateSchema.shape.name.optional(),
  terms: quotationTemplateTermsSchema.optional(),
});

// ---- Trade monitoring (ATRD-01…14) -------------------------------------------------------------------------------
const adminTradeFilters = {
  category: z.string().min(1).max(120).optional(),
  minAgeHours: queryInt(1, 8760).optional(),
  flagged: queryBool.optional(),
  signal: z.enum(TRADE_SIGNALS).optional(),
  /** `me`, `none` or a staff user UUID. */
  assignedTo: z.union([z.enum(["me", "none"]), uuidSchema]).optional(),
  q: q.optional(),
  ...pageFields,
};
/** ATRD-01 GET /api/v1/admin/inquiries (`held` needs FF_TRADE_HOLD: service 422 while off). */
export const adminInquiriesQuerySchema = z.object({
  status: queryArray(z.enum(INQUIRY_STATUSES), 7).optional(),
  buyerCountry: countryCodeSchema.optional(),
  supplierCountry: countryCodeSchema.optional(),
  held: queryBool.optional(),
  sort: z.enum(ADMIN_INQUIRY_SORTS).default("created_desc"),
  ...adminTradeFilters,
});
/** ATRD-03 GET /api/v1/admin/rfqs */
export const adminRfqsQuerySchema = z.object({
  status: queryArray(z.enum(RFQ_STATUSES), 8).optional(),
  buyerCountry: countryCodeSchema.optional(),
  destinationCountry: countryCodeSchema.optional(),
  visibility: z.enum(RFQ_VISIBILITIES).optional(),
  held: queryBool.optional(),
  sort: z.enum(ADMIN_RFQ_SORTS).default("published_desc"),
  ...adminTradeFilters,
});
/** ATRD-05 GET /api/v1/admin/quotations */
export const adminQuotationsQuerySchema = z.object({
  status: queryArray(z.enum(QUOTATION_STATUSES), 9).optional(),
  supplierCountry: countryCodeSchema.optional(),
  buyerCountry: countryCodeSchema.optional(),
  source: z.enum(QUOTATION_SOURCE_KINDS).optional(),
  supplierId: supplierIdSchema.optional(),
  rfqId: rfqIdSchema.optional(),
  inquiryId: inquiryIdSchema.optional(),
  sort: z.enum(ADMIN_QUOTATION_SORTS).default("created_desc"),
  ...adminTradeFilters,
});
/** components/schemas/TradeFlagCreate (ATRD-07). */
export const tradeFlagCreateSchema = z.strictObject({
  reason: z.enum(TRADE_FLAG_REASONS),
  note: z.string().trim().max(1000).optional(),
});
/** components/schemas/TradeFlagClearRequest (ATRD-12). */
export const tradeFlagClearRequestSchema = z.strictObject({
  note: z.string().trim().max(1000).optional(),
});
// ATRD-08/11/14 use reasonRequestSchema, ATRD-10 noteCreateSchema and ATRD-09 inquiryAssignRequestSchema;
// CRON-02/03 use cronQuerySchema (schemas/m1.ts).

// ---- Audit actions (x-audit-event; ADR-008 item 2, BR-GEN-06/07) -------------------------------------------------
/** Inquiry status changes (ADR-008 item 2): written by the transition helper with the move. */
export const INQUIRY_TRANSITION_AUDIT_EVENTS = [
  "inquiry.awaiting_supplier",
  "inquiry.replied",
  "inquiry.quoted",
  "inquiry.closed",
  "inquiry.converted_to_rfq",
  "inquiry.converted_to_order",
  // BR-INQ-18 (proposed, B-94; FF_INQUIRY_REOPEN_ON_DRAFT_END): the converted Draft ended, the inquiry is open again.
  "inquiry.reopened",
] as const;
/** RFQ status changes (ADR-008 item 2). */
export const RFQ_TRANSITION_AUDIT_EVENTS = [
  "rfq.published",
  "rfq.quotes_received",
  "rfq.shortlisted",
  "rfq.unshortlisted",
  "rfq.awarded",
  "rfq.closed",
  "rfq.cancelled",
  "rfq.expired",
  "rfq.removed",
] as const;
/** Quotation status changes (ADR-008 item 2). */
export const QUOTATION_TRANSITION_AUDIT_EVENTS = [
  "quotation.submitted",
  "quotation.revision_requested",
  "quotation.revised",
  "quotation.accepted",
  "quotation.rejected",
  "quotation.not_selected",
  "quotation.withdrawn",
  "quotation.expired",
] as const;
/** Every status-change audit action of the three trade machines. */
export const TRADE_TRANSITION_AUDIT_EVENTS = [
  ...INQUIRY_TRANSITION_AUDIT_EVENTS,
  ...RFQ_TRANSITION_AUDIT_EVENTS,
  ...QUOTATION_TRANSITION_AUDIT_EVENTS,
] as const;
/**
 * Plain-write audit actions (no status change, BR-GEN-07; ADR-008 item 2.2), including the B-76 items (read receipts,
 * RFQ saves) that stay audited under the proposed default (BR-GEN-24, CTO D6), the hold release / hide moves
 * (FF_TRADE_HOLD), the flag moves and `order.created` on accept (ADR-008 item 4.6, CTO D2).
 */
export const TRADE_WRITE_AUDIT_EVENTS = [
  "inquiry.created",
  "inquiry.message_sent",
  "inquiry.internal_note_added",
  "inquiry.read",
  "inquiry.quotation_requested",
  "inquiry.reported",
  "inquiry.assigned",
  "inquiry.unassigned",
  "inquiry.flagged",
  "inquiry.flag_cleared",
  "inquiry.released",
  "rfq.created",
  "rfq.updated",
  "rfq.deadline_extended",
  "rfq.deleted",
  "rfq.saved",
  "rfq.unsaved",
  "rfq.dismissed",
  "rfq.dismissal_undone",
  "rfq.flagged",
  "rfq.flag_cleared",
  "rfq.released",
  "quotation.created",
  "quotation.updated",
  "quotation.deleted",
  "quotation.shortlisted",
  "quotation.unshortlisted",
  "quotation.message_sent",
  "quotation.flagged",
  "quotation.flag_cleared",
  "quotation_template.created",
  "quotation_template.updated",
  "quotation_template.deleted",
  "saved_reply.created",
  "saved_reply.updated",
  "saved_reply.deleted",
  "message.released",
  "message.hidden",
  "trade_case.assigned",
  "trade_case.unassigned",
  "trade_case.escalated",
  "trade_note.created",
  "order.created",
] as const;
/** Every audit action written by the inquiry, RFQ, quotation and trade-monitoring operations and CRON-02/03. */
export const TRADE_AUDIT_EVENTS = [
  ...TRADE_TRANSITION_AUDIT_EVENTS,
  ...TRADE_WRITE_AUDIT_EVENTS,
] as const;
export type TradeAuditEvent = (typeof TRADE_AUDIT_EVENTS)[number];

/**
 * Audit `entity_type` values for the M3 records (CTO decision for T3-08): the Prisma model name in PascalCase, the form
 * transition() and every other app audit write already use (User, SupplierCompany, Ticket, ...). Seed rows use the same.
 */
export const TRADE_AUDIT_ENTITY_TYPES = {
  inquiry: "Inquiry",
  rfq: "Rfq",
  quotation: "Quotation",
  order: "Order",
  message: "Message",
  flagHit: "FlagHit",
  tradeCase: "TradeCase",
  tradeNote: "TradeNote",
  quotationTemplate: "QuotationTemplate",
  savedReply: "SavedReply",
  rfqDismissal: "RfqDismissal",
} as const;
export type TradeAuditEntityType =
  (typeof TRADE_AUDIT_ENTITY_TYPES)[keyof typeof TRADE_AUDIT_ENTITY_TYPES];

const AUDIT_PREFIX_ENTITY: Record<string, TradeAuditEntityType> = {
  inquiry: TRADE_AUDIT_ENTITY_TYPES.inquiry,
  rfq: TRADE_AUDIT_ENTITY_TYPES.rfq,
  quotation: TRADE_AUDIT_ENTITY_TYPES.quotation,
  order: TRADE_AUDIT_ENTITY_TYPES.order,
  message: TRADE_AUDIT_ENTITY_TYPES.message,
  trade_case: TRADE_AUDIT_ENTITY_TYPES.tradeCase,
  trade_note: TRADE_AUDIT_ENTITY_TYPES.tradeNote,
  quotation_template: TRADE_AUDIT_ENTITY_TYPES.quotationTemplate,
  saved_reply: TRADE_AUDIT_ENTITY_TYPES.savedReply,
};

/**
 * The `entity_type` of a trade audit row: the record named by the action's prefix (`<entity>.<past tense>`). Flags,
 * reports, saves and dismissals are rows on the record acted on (`inquiry.flagged` → Inquiry, `rfq.dismissed` → Rfq);
 * the flag hit, saved item or dismissal id goes in the row's metadata.
 */
export function tradeAuditEntityType(event: TradeAuditEvent): TradeAuditEntityType {
  const entity = AUDIT_PREFIX_ENTITY[event.slice(0, event.indexOf("."))];
  if (!entity) throw new Error(`no audit entity for ${event}`);
  return entity;
}

// ---- Error details (components/schemas/Error) --------------------------------------------------------------------
/**
 * `details.reason` values the contract lists as examples (components/schemas/Error "Machine reason, e.g. …"). Not
 * exhaustive: M0–M2 services also use endpoint-specific reasons documented on their operations.
 */
export const API_ERROR_REASONS = [
  "invalid_state_transition",
  "concurrent_update",
  "fx_rate_unavailable",
  "not_available",
  "already_exists",
  "locked",
  "last_owner",
  "in_use",
  "stale_version",
  "revision_pending",
  "requirements_not_met",
  "self_action",
  "account_exists",
  "invitation_expired",
  "invitation_revoked",
  "invitation_accepted",
  "invitation_email_mismatch",
  "missing_permission",
  "idempotency_key_reused",
  "idempotency_in_progress",
  "email_not_verified",
  "two_factor_required",
  "session_idle_timeout",
  "supplier_not_verified",
  "impersonation_read_only",
  "product_unavailable",
  "supplier_unavailable",
  "upload_in_use",
  "supplier_suspended",
  "limit_reached",
  // M4 (T4-02 contract): SSHP-02 / AORD-12, BR-NOT-22 (FF_REMINDER_LIMITS), BR-ORD-35 (FF_HOLD_PAUSES_TIMERS).
  "shipment_exists",
  "reminder_too_soon",
  "order_on_hold",
  // M5 (T5-02/T5-03 contract, ADR-011 item 12): STL-04 two-person rule (BR-FIN-04), ROLE-04 delete of a role in use,
  // FF_SETTLEMENT_GUARDS (B-99) missing bank account, SET-02 fixed values (B-101), ROLE-02/03 refused keys
  // (`admin.users.impersonate`, D12), custom role on a non-staff user, NTPL-02 unknown placeholders, staff-only targets.
  "second_approver_required",
  "role_in_use",
  "bank_account_missing",
  "read_only",
  "permission_not_assignable",
  "not_assignable",
  "unknown_placeholder",
  "not_staff",
  // T5-28 (M5 security S6): INV-04 invoice currency ≠ order currency (also STL-02 mixed currencies, `details.issues`).
  "currency_mismatch",
  // D-31: STL-04 second approver without the Finance role (B-106), STL-08 / STL-15 bank reconciliation (B-18).
  "finance_approver_required",
  "already_reconciled",
  "already_matched",
] as const;
export type ApiErrorReason = (typeof API_ERROR_REASONS)[number];
/** `details.entity` with `invalid_state_transition` (ADR-008 item 9): which record refused the move. */
export const TRANSITION_ERROR_ENTITIES = [
  "inquiry",
  "rfq",
  "quotation",
  "order",
  "flag",
  "trade_case",
  "message",
  "shipment",
  "payment",
  // M5 (ADR-011 item 12).
  "settlement",
  "dispute",
  "ticket",
  // D-31 B-18: STL-15 / STL-16 bank-statement lines.
  "bank_line",
] as const;
export type TransitionErrorEntity = (typeof TRANSITION_ERROR_ENTITIES)[number];
/** components/schemas/Error `error.details` as the frontend reads it (unknown keys pass through). */
export const apiErrorDetailsSchema = z.looseObject({
  reason: z.string().optional(),
  currentVersion: z.number().int().optional(),
  fields: z.array(z.string()).optional(),
  issues: z
    .array(z.looseObject({ path: z.string(), code: z.string().optional(), message: z.string() }))
    .optional(),
  currentStatus: z.string().optional(),
  attemptedAction: z.string().optional(),
  entity: z.enum(TRANSITION_ERROR_ENTITIES).optional(),
  /** ADR-008 item 6: the status time has already given the record (e.g. `expired`) before the job wrote it. */
  effectiveStatus: z.string().optional(),
  /** ADR-011 item 2: why PAY-05 refused the clear (components/schemas/ClearanceBlockedBy). */
  blockedBy: z.enum(["not_pending", "not_yet", "dispute", "hold"]).optional(),
  /** ADR-011 item 3: the source of the hold that refused the move (components/schemas/PaymentHoldSource). */
  holdSource: z.enum(["finance", "dispute"]).optional(),
  retryAfterSeconds: z.number().int().optional(),
});
export type ApiErrorDetails = z.infer<typeof apiErrorDetailsSchema>;
