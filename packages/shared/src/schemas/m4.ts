// Zod schemas for the M4 Orders and fulfilment API (docs/api/openapi.yaml, x-milestone M4: T4-02 commit 0ff6e25,
// T4-03 commit a55bb92). Shared by the server (validation at the API boundary, BR-GEN-11) and the frontend (forms, URL
// state, parsing responses). Each schema names the operation or component it mirrors; `m4.test.ts` compares every one
// of them with the contract (property names, required properties, enums) so they cannot drift.
//
// Requests are strict (`additionalProperties: false` in the contract). Responses are strict as well, so a DTO that
// leaks a field the contract does not list fails the shared parser (the SINQ-13 precedent in m3.ts).
//
// Business preconditions are enforced by the order state service and the order access module (ADR-010, T4-09/T4-10),
// not here: status machines and actors, effective deadlines (D12), one shipment per order (FF_MULTI_SHIPMENT), upload
// ownership and purpose (ADR-009 item 4), flag-dependent endpoints (404 while off), MOQ warnings, currency rules
// (BR-GEN-03/04) and masking (BR-FIN-11).
//
// SINQ-13 (supplier inquiry assignees, x-milestone M4) lives in m3.ts next to the other inquiry schemas
// (`supplierInquiryAssigneeListSchema`).
// Zod is configured (jitless in the browser) before this module creates a schema; see zod-config.ts.
import "../zod-config";
import { z } from "zod";
import { currencySchema } from "../money";
import { publicIdSchema } from "../ids";
import {
  DISPUTE_STATUSES,
  INQUIRY_STATUSES,
  ORDER_STATUSES,
  PAYMENT_STATUSES,
  RFQ_STATUSES,
  SHIPMENT_STATUSES,
  SUPPLIER_STATUSES,
  TICKET_STATUSES,
} from "../status-machines";
import {
  BUYER_BUSINESS_TYPES,
  countryCodeSchema,
  cursorSchema,
  emailSchema,
  limitSchema,
  phoneSchema,
  uuidSchema,
} from "./m0";
import {
  INCOTERMS,
  VERIFICATION_LEVELS,
  productIdSchema,
  reasonText,
  supplierIdSchema,
  versionSchema,
} from "./m1";
import { orderIdSchema, queryArray, queryBool, queryInt, ticketIdSchema } from "./m2";
import {
  RFQ_PAYMENT_PREFERENCES,
  inquiryIdSchema,
  moneyInputSchema,
  quotationIdSchema,
  rfqIdSchema,
} from "./m3";

const isoDate = z.iso.date();
const isoDateTime = z.iso.datetime({ offset: true });

// ---- IDs ---------------------------------------------------------------------------------------------------------
/** components/schemas/ShipmentId */
export const shipmentIdSchema = publicIdSchema("SHP");
/** components/schemas/BuyerId */
export const buyerIdSchema = publicIdSchema("BUY");
/** components/schemas/DisputeId */
export const disputeIdSchema = publicIdSchema("DSP");
/** components/schemas/ExceptionId (FF_SHIPMENT_INCIDENTS records; EXC- is not a CLAUDE.md entity prefix). */
export const exceptionIdSchema = z
  .string()
  .regex(/^EXC-[0-9]{4,8}$/, "Expected an ID like EXC-1001");

// ---- Enums (mirror components/schemas) -----------------------------------------------------------------------------
/** components/schemas/OrderEventKind (ADR-010 item 5; `documents_unlocked` B-85 and `shipment_reassigned` B-86 flag-on). */
export const ORDER_EVENT_KINDS = [
  "status_changed",
  "delivery_confirmed",
  "auto_confirmed",
  "shipment_created",
  "shipment_status",
  "shipment_delayed",
  "tracking_added",
  "document_uploaded",
  "progress_note",
  "deadline_extended",
  "deadline_warning",
  "reminder_sent",
  "payment_status",
  "flag_set",
  "flag_cleared",
  "staff_note",
  "nudge",
  "documents_unlocked",
  "shipment_reassigned",
] as const;
export type OrderEventKind = (typeof ORDER_EVENT_KINDS)[number];
/** components/schemas/OrderFlagType (06 §9 manual Ops flags, CTO D3). */
export const ORDER_FLAG_TYPES = [
  "late_acceptance",
  "production_delay",
  "shipment_delayed",
  "document_missing",
  "payment_exception",
  "supplier_suspended",
  "delivery_issue",
] as const;
export type OrderFlagType = (typeof ORDER_FLAG_TYPES)[number];
/** components/schemas/OrderSignal (AORD-01 filters and the WF-068 attention sort). */
export const ORDER_SIGNALS = [
  "supplier_suspended",
  "disputed",
  "on_hold",
  "flagged",
  "shipment_delayed",
  "missing_tracking",
  "awaiting_confirmation",
  "late_acceptance",
  "production_delay",
  "document_missing",
  "payment_exception",
  "delivery_issue",
  "shipment_exception",
] as const;
export type OrderSignal = (typeof ORDER_SIGNALS)[number];
/** components/schemas/OrderDocumentKind */
export const ORDER_DOCUMENT_KINDS = [
  "pi",
  "ci",
  "packing_list",
  "bl",
  "awb",
  "coo",
  "inspection",
  "other",
] as const;
export type OrderDocumentKind = (typeof ORDER_DOCUMENT_KINDS)[number];
/** components/schemas/DeliveryCondition (ORD-08). */
export const DELIVERY_CONDITIONS = ["good", "damaged", "short"] as const;
export type DeliveryCondition = (typeof DELIVERY_CONDITIONS)[number];
/** components/schemas/ShipmentMethod */
export const SHIPMENT_METHODS = ["sea_fcl", "sea_lcl", "air", "courier", "road"] as const;
export type ShipmentMethod = (typeof SHIPMENT_METHODS)[number];
/** components/schemas/ShipmentDelayReason (BR-SHP-03). */
export const SHIPMENT_DELAY_REASONS = [
  "port_congestion",
  "vessel_delay",
  "customs",
  "weather",
  "production_delay",
  "other",
] as const;
export type ShipmentDelayReason = (typeof SHIPMENT_DELAY_REASONS)[number];
/** components/schemas/ShipmentExceptionType (BR-SHP-02). */
export const SHIPMENT_EXCEPTION_TYPES = ["customs_hold", "lost", "damaged"] as const;
/** components/schemas/ShipmentExceptionSeverity (WF-098 Low / Medium / High; B-32 incident records). */
export const SHIPMENT_EXCEPTION_SEVERITIES = ["low", "medium", "high"] as const;
/** components/schemas/ShipmentExceptionEventKind (WF-098 Incident Timeline, D-31 B-32). */
export const SHIPMENT_EXCEPTION_EVENT_KINDS = ["opened", "updated", "comment", "resolved"] as const;
/** components/schemas/OrderSourceKind */
export const ORDER_SOURCE_KINDS = ["quotation", "direct", "inquiry", "reorder"] as const;
/** components/schemas/OrderActor `kind`. */
export const ORDER_ACTOR_KINDS = ["buyer", "supplier", "staff", "system"] as const;

/** ORD-05 `sort`. */
export const BUYER_ORDER_SORTS = ["created_desc", "updated_desc", "total_desc"] as const;
/** SORD-01 `sort`. */
export const SUPPLIER_ORDER_SORTS = ["created_desc", "updated_desc", "deadline_asc"] as const;
/** AORD-01 `sort`. */
export const ADMIN_ORDER_SORTS = [
  "attention",
  "created_desc",
  "value_desc",
  "deadline_asc",
] as const;
/** BSHP-03 `tab` (D9). */
export const BUYER_SHIPMENT_TABS = [
  "all",
  "active",
  "delayed",
  "missing_tracking",
  "delivered",
] as const;
/** SSHP-01 `tab` (WF-051; `to_prepare` = Accepted / Processing orders without a shipment, D4). */
export const SUPPLIER_SHIPMENT_TABS = [
  "to_prepare",
  "ready",
  "shipped",
  "in_transit",
  "delayed",
  "delivered",
] as const;
/** ASHP-01 `tab` (WF-070, CTO D3). */
export const ADMIN_SHIPMENT_TABS = [
  "all",
  "in_transit",
  "delayed",
  "missing_tracking",
  "delivered",
  "awaiting_confirmation",
] as const;

// ---- Shared pieces -----------------------------------------------------------------------------------------------
const q = z.string().min(1).max(200);
const pageFields = { cursor: cursorSchema.optional(), limit: limitSchema };
const reason = reasonText;
const uploadIds = (max: number, min = 0) =>
  z
    .array(uuidSchema)
    .min(min)
    .max(max)
    .refine((a) => new Set(a).size === a.length, "Attach each file once");
/** The largest quantity of one order line (ORD-01/02, SINQ-08); ORD-01 re-checks it after summing repeated lines. */
export const ORDER_LINE_QUANTITY_MAX = 100_000_000;
const quantity = z.number().int().min(1).max(ORDER_LINE_QUANTITY_MAX);
const unit = z.string().trim().min(1).max(30);
const count = z.number().int().min(0);

// ---- Path parameters ---------------------------------------------------------------------------------------------
/** ORD-02…14, SORD-02…12, SSHP-02, AORD-02, AORD-04…11. */
export const orderParamsSchema = z.object({ orderId: orderIdSchema });
/** BSHP-01/02, SSHP-03…07, ASHP-02…06. */
export const shipmentParamsSchema = z.object({ shipmentId: shipmentIdSchema });
/** AORD-13. */
export const orderFlagParamsSchema = z.object({ orderId: orderIdSchema, flagId: uuidSchema });
/** SORD-13 / SORD-14 (FF_ORDER_DOCUMENT_LOCKS). */
export const orderDocumentParamsSchema = z.object({ orderId: orderIdSchema, documentId: uuidSchema });
/** AORD-12 (FF_SHIPMENT_REASSIGN). */
export const orderShipmentParamsSchema = z.object({
  orderId: orderIdSchema,
  shipmentId: shipmentIdSchema,
});
/** ASHP-07: an EXC- id, or `current` for the flag-only exception (FF_ORDER_EXCEPTION_RULES). */
export const shipmentExceptionParamsSchema = z.object({
  shipmentId: shipmentIdSchema,
  exceptionId: z.union([exceptionIdSchema, z.literal("current")]),
});

// ---- Queries -----------------------------------------------------------------------------------------------------
/** ORD-05 GET /api/v1/buyer/orders (`status=draft` lists the D6 carts). */
export const buyerOrdersQuerySchema = z.object({
  status: queryArray(z.enum(ORDER_STATUSES), ORDER_STATUSES.length).optional(),
  supplierId: supplierIdSchema.optional(),
  createdFrom: isoDate.optional(),
  createdTo: isoDate.optional(),
  disputed: queryBool.optional(),
  includeLines: queryBool.default(false),
  sort: z.enum(BUYER_ORDER_SORTS).default("created_desc"),
  q: q.optional(),
  ...pageFields,
});
/** SORD-01 GET /api/v1/supplier/orders */
export const supplierOrdersQuerySchema = z.object({
  status: queryArray(z.enum(ORDER_STATUSES), ORDER_STATUSES.length).optional(),
  buyerId: buyerIdSchema.optional(),
  country: countryCodeSchema.optional(),
  paymentStatus: z.enum(PAYMENT_STATUSES).optional(),
  createdFrom: isoDate.optional(),
  createdTo: isoDate.optional(),
  sort: z.enum(SUPPLIER_ORDER_SORTS).default("created_desc"),
  q: q.optional(),
  ...pageFields,
});
/** AORD-01 GET /api/v1/admin/orders */
export const adminOrdersQuerySchema = z.object({
  status: queryArray(z.enum(ORDER_STATUSES), ORDER_STATUSES.length).optional(),
  supplierId: supplierIdSchema.optional(),
  buyerId: buyerIdSchema.optional(),
  country: countryCodeSchema.optional(),
  valueMinUsd: queryInt(0, 9_999_999_999).optional(),
  valueMaxUsd: queryInt(0, 9_999_999_999).optional(),
  signal: queryArray(z.enum(ORDER_SIGNALS), ORDER_SIGNALS.length).optional(),
  flagType: z.enum(ORDER_FLAG_TYPES).optional(),
  disputed: queryBool.optional(),
  sort: z.enum(ADMIN_ORDER_SORTS).default("attention"),
  q: q.optional(),
  ...pageFields,
});
/** ORD-09, SORD-11: cursor pages of the order thread. */
export const orderMessagesQuerySchema = z.object(pageFields);
/** BSHP-03 GET /api/v1/buyer/shipments */
export const buyerShipmentsQuerySchema = z.object({
  tab: z.enum(BUYER_SHIPMENT_TABS).default("all"),
  q: q.optional(),
  ...pageFields,
});
/** SSHP-01 GET /api/v1/supplier/shipments */
export const supplierShipmentsQuerySchema = z.object({
  tab: z.enum(SUPPLIER_SHIPMENT_TABS).default("to_prepare"),
  q: q.optional(),
  ...pageFields,
});
/** ASHP-01 GET /api/v1/admin/shipments */
export const adminShipmentsQuerySchema = z.object({
  tab: z.enum(ADMIN_SHIPMENT_TABS).default("all"),
  supplierId: supplierIdSchema.optional(),
  buyerId: buyerIdSchema.optional(),
  carrierId: uuidSchema.optional(),
  q: q.optional(),
  ...pageFields,
});
/** CARR-01 GET /api/v1/carriers */
export const carriersQuerySchema = z.object({ mode: z.enum(SHIPMENT_METHODS).optional() });

// ---- Request bodies ----------------------------------------------------------------------------------------------
/** components/schemas/InquiryOrderLineInput (SINQ-08 lines; the supplier prices them, D7). */
export const inquiryOrderLineInputSchema = z.strictObject({
  productId: productIdSchema.nullable().optional(),
  name: z.string().trim().min(1).max(200),
  specs: z.string().max(2000).optional(),
  quantity,
  unit,
  unitPrice: moneyInputSchema,
});
/** components/schemas/InquiryConvertToOrderRequest (SINQ-08, D7). */
export const inquiryConvertToOrderSchema = z.strictObject({
  currency: currencySchema,
  lines: z.array(inquiryOrderLineInputSchema).min(1).max(50),
  incoterm: z.enum(INCOTERMS).nullable().optional(),
  paymentTerms: z.enum(RFQ_PAYMENT_PREFERENCES).nullable().optional(),
  message: z.string().trim().max(2000).optional(),
});
export type InquiryConvertToOrderInput = z.infer<typeof inquiryConvertToOrderSchema>;

/** components/schemas/OrderLineInput (ORD-01; prices come from the product, D6). */
export const orderLineInputSchema = z.strictObject({
  productId: productIdSchema,
  quantity,
  unit: unit.optional(),
});
/** components/schemas/OrderDraftCreate (ORD-01). */
export const orderDraftCreateSchema = z.strictObject({
  supplierId: supplierIdSchema,
  lines: z.array(orderLineInputSchema).min(1).max(50),
});
export type OrderDraftCreateInput = z.infer<typeof orderDraftCreateSchema>;
/** components/schemas/OrderLineEdit (ORD-02: `lineId` edits a line, `productId` adds one). */
export const orderLineEditSchema = z.strictObject({
  lineId: uuidSchema.optional(),
  productId: productIdSchema.optional(),
  quantity,
  unit: unit.optional(),
});
/** components/schemas/OrderDraftUpdate (ORD-02, ADR-005 `version`; null clears). */
export const orderDraftUpdateSchema = z.strictObject({
  version: versionSchema,
  lines: z.array(orderLineEditSchema).min(1).max(50).optional(),
  shipToAddressId: uuidSchema.nullable().optional(),
  incoterm: z.enum(INCOTERMS).nullable().optional(),
  paymentTerms: z.enum(RFQ_PAYMENT_PREFERENCES).nullable().optional(),
  buyerPoNumber: z.string().trim().max(60).nullable().optional(),
  forwarderNote: z.string().trim().max(500).nullable().optional(),
});
export type OrderDraftUpdateInput = z.infer<typeof orderDraftUpdateSchema>;

/**
 * BR-ORD-27 (B-40, FF_DIRECT_ORDER_MOQ_CHECK): the WF-021 shipping options of a direct Draft = an incoterm from the
 * products' incoterms. Given each product line's incoterm list: those every listing product offers; their union when
 * they share none (so the buyer can still choose one a product offers); every incoterm when no product lists any.
 * Always in INCOTERMS order.
 */
export function directOrderShippingOptions(lists: readonly (readonly string[])[]): (typeof INCOTERMS)[number][] {
  const listed = lists.filter((l) => l.length > 0);
  if (!listed.length) return [...INCOTERMS];
  const common = INCOTERMS.filter((i) => listed.every((l) => l.includes(i)));
  return common.length ? common : INCOTERMS.filter((i) => listed.some((l) => l.includes(i)));
}
/** components/schemas/OrderSubmitRequest (ORD-03). */
export const orderSubmitRequestSchema = z.strictObject({ version: versionSchema });
// components/schemas/ReasonRequest (ORD-07, SORD-04, AORD-06, AORD-08; AORD-09 takes DocumentUnlock since D-31) and NoteCreate (AORD-11, ASHP-04,
// staff-only trade notes) are the M1 components: use `reasonRequestSchema` and `noteCreateSchema` from m1.ts.
/** components/schemas/ConfirmDeliveryRequest (ORD-08). */
export const confirmDeliveryRequestSchema = z.strictObject({
  condition: z.enum(DELIVERY_CONDITIONS),
  photoUploadId: uuidSchema.nullable().optional(),
  note: z.string().trim().max(1000).optional(),
});
export type ConfirmDeliveryInput = z.infer<typeof confirmDeliveryRequestSchema>;
/** components/schemas/OrderMessageCreate (ORD-10, SORD-12; `order_message_attachment` uploads). */
export const orderMessageCreateSchema = z.strictObject({
  body: z.string().trim().min(1).max(5000),
  attachmentUploadIds: uploadIds(10).optional(),
});
export type OrderMessageCreateInput = z.infer<typeof orderMessageCreateSchema>;
/** components/schemas/SupplierReviewCreate (ORD-14, FF_SUPPLIER_REVIEWS). */
export const supplierReviewCreateSchema = z.strictObject({
  rating: z.number().int().min(1).max(5),
  comment: z.string().trim().max(2000).optional(),
});
/** components/schemas/OrderChangeRequestCreate (SORD-05). */
export const orderChangeRequestCreateSchema = z.strictObject({
  message: z.string().trim().min(3).max(5000),
  attachmentUploadIds: uploadIds(10).optional(),
});
/** components/schemas/StartProcessingRequest (SORD-06; optional PI upload). */
export const startProcessingRequestSchema = z.strictObject({
  piUploadId: uuidSchema.nullable().optional(),
});
/** components/schemas/ProgressNoteCreate (SORD-07). */
export const progressNoteCreateSchema = z.strictObject({
  note: z.string().trim().min(1).max(2000),
});
/** components/schemas/OrderDocumentCreate (SORD-08 `order_document`, SSHP-07 `shipment_document`). */
export const orderDocumentCreateSchema = z.strictObject({
  uploadId: uuidSchema,
  kind: z.enum(ORDER_DOCUMENT_KINDS),
  label: z.string().trim().min(1).max(120).optional(),
});
/** components/schemas/OrderDocumentReplace (SORD-14: the new file; kind and label stay those of the replaced document). */
export const orderDocumentReplaceSchema = z.strictObject({
  uploadId: uuidSchema,
});
const carrierName = z.string().trim().min(1).max(120);
const trackingNumber = z.string().trim().min(3).max(64);
/** components/schemas/ShipmentCreate (SSHP-02, D4: created in `ready`). */
export const shipmentCreateSchema = z.strictObject({
  method: z.enum(SHIPMENT_METHODS),
  carrierId: uuidSchema.nullable().optional(),
  carrier: carrierName.nullable().optional(),
  pickupDate: isoDate,
  origin: z.string().trim().max(200).nullable().optional(),
  destination: z.string().trim().max(200).nullable().optional(),
  trackingNumber: trackingNumber.nullable().optional(),
  containerNo: z.string().trim().max(64).nullable().optional(),
  vessel: z.string().trim().max(120).nullable().optional(),
  etd: isoDate.nullable().optional(),
  eta: isoDate.nullable().optional(),
});
export type ShipmentCreateInput = z.infer<typeof shipmentCreateSchema>;
/** components/schemas/ShipmentUpdate (SSHP-04; `shipments.version`, at least one field besides it). */
export const shipmentUpdateSchema = z
  .strictObject({
    version: versionSchema,
    carrierId: uuidSchema.nullable().optional(),
    carrier: carrierName.nullable().optional(),
    trackingNumber: trackingNumber.nullable().optional(),
    containerNo: z.string().trim().max(64).nullable().optional(),
    vessel: z.string().trim().max(120).nullable().optional(),
    origin: z.string().trim().max(200).nullable().optional(),
    destination: z.string().trim().max(200).nullable().optional(),
    pickupDate: isoDate.optional(),
    etd: isoDate.nullable().optional(),
    eta: isoDate.nullable().optional(),
  })
  .refine((v) => Object.keys(v).some((k) => k !== "version"), "Change at least one field");
export type ShipmentUpdateInput = z.infer<typeof shipmentUpdateSchema>;
/** components/schemas/ShipmentEventCreate (SSHP-05; BR-SHP-07). */
export const shipmentEventCreateSchema = z.strictObject({
  status: z.enum(SHIPMENT_STATUSES),
  occurredAt: isoDateTime,
  location: z.string().trim().max(200).optional(),
  note: z.string().trim().max(1000).optional(),
});
/** components/schemas/ShipmentDelayCreate (SSHP-06; BR-SHP-03). */
export const shipmentDelayCreateSchema = z.strictObject({
  reason: z.enum(SHIPMENT_DELAY_REASONS),
  note: z.string().trim().min(3).max(1000).optional(),
  newEta: isoDate,
});
/** components/schemas/ForceStatusRequest (AORD-04). */
export const forceStatusRequestSchema = z.strictObject({
  toStatus: z.enum(ORDER_STATUSES),
  reason,
});
/** components/schemas/ExtendDeadlineRequest (AORD-05). */
export const extendDeadlineRequestSchema = z.strictObject({ newDeadline: isoDateTime, reason });
/** components/schemas/ReleaseHoldRequest (AORD-07; a `toStatus` other than the stored one is 409, O5). */
export const releaseHoldRequestSchema = z.strictObject({
  reason,
  toStatus: z.enum(ORDER_STATUSES).optional(),
});
/** components/schemas/OrderFlagCreate (AORD-10). */
export const orderFlagCreateSchema = z.strictObject({
  type: z.enum(ORDER_FLAG_TYPES),
  note: reason,
});
/** components/schemas/OrderFlagClearRequest (AORD-13). */
export const orderFlagClearRequestSchema = z.strictObject({
  note: z.string().trim().max(1000).optional(),
});
/** components/schemas/ShipmentReassignRequest (AORD-12, FF_SHIPMENT_REASSIGN). */
export const shipmentReassignRequestSchema = z.strictObject({
  targetOrderId: orderIdSchema,
  reason,
});
/** components/schemas/NudgeRequest (ASHP-03). */
export const nudgeRequestSchema = z.strictObject({
  target: z.enum(["supplier", "buyer"]),
  message: z.string().trim().max(1000).optional(),
});
/** components/schemas/MarkDeliveredRequest (ASHP-05; evidence required, BR-ORD-15). */
export const markDeliveredRequestSchema = z.strictObject({
  evidenceUploadIds: uploadIds(5, 1),
  deliveredAt: isoDateTime.optional(),
  reason,
});
/** WF-098 "Impact" line of an incident (free text, FF_SHIPMENT_INCIDENTS). */
const incidentImpact = z.string().trim().min(3).max(500);
/** components/schemas/ShipmentExceptionCreate (ASHP-06, flagged; `impact`, `severity` and evidence need FF_SHIPMENT_INCIDENTS). */
export const shipmentExceptionCreateSchema = z.strictObject({
  type: z.enum(SHIPMENT_EXCEPTION_TYPES),
  note: z.string().trim().min(3).max(2000),
  impact: incidentImpact.optional(),
  severity: z.enum(SHIPMENT_EXCEPTION_SEVERITIES).optional(),
  evidenceUploadIds: uploadIds(5).optional(),
});
export type ShipmentExceptionCreateInput = z.infer<typeof shipmentExceptionCreateSchema>;
/**
 * components/schemas/ShipmentExceptionUpdate (ASHP-07, flagged; at least one field). `impact`, `severity` and `comment`
 * (a WF-098 timeline entry) exist on EXC- incidents only (FF_SHIPMENT_INCIDENTS).
 */
export const shipmentExceptionUpdateSchema = z
  .strictObject({
    note: z.string().trim().min(3).max(2000).optional(),
    impact: incidentImpact.optional(),
    severity: z.enum(SHIPMENT_EXCEPTION_SEVERITIES).optional(),
    comment: z.string().trim().min(3).max(1000).optional(),
    status: z.enum(["resolved"]).optional(),
    resolutionNote: z.string().trim().min(3).max(1000).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Change at least one field");

// ---- Response components -----------------------------------------------------------------------------------------
/** components/schemas/Money in a response: int64 minor units as a JSON number. */
export const moneyResponseSchema = z.strictObject({
  amountMinor: z.number().int().safe(),
  currency: currencySchema,
});
const fileDisplayUrl = z.string().max(2048);
const url = z.url().max(2048);
const dateTimeOrNull = isoDateTime.nullable();

/** components/schemas/CronResult (CRON-04/05). */
export const cronResultSchema = z.strictObject({
  job: z.string(),
  ranAt: isoDateTime,
  processed: z.number().int(),
  affected: z.number().int(),
  affectedIds: z.array(z.string()).max(500).optional(),
});
/** components/schemas/ActorRef */
export const actorRefSchema = z.strictObject({
  id: uuidSchema.nullable().optional(),
  name: z.string(),
  kind: z.enum(["user", "staff", "system"]),
  role: z.string().nullable().optional(),
});
/** components/schemas/InternalNote */
export const internalNoteSchema = z.strictObject({
  id: uuidSchema,
  body: z.string(),
  author: actorRefSchema,
  createdAt: isoDateTime,
});
/** components/schemas/TradeAttachment */
export const tradeAttachmentSchema = z.strictObject({
  uploadId: uuidSchema,
  fileName: z.string(),
  contentType: z.string().nullable().optional(),
  sizeBytes: z.number().int().nullable().optional(),
  contentUrl: z.string(),
});
/** components/schemas/TradeBuyerRef */
export const tradeBuyerRefSchema = z.strictObject({
  id: buyerIdSchema,
  companyName: z.string(),
  country: countryCodeSchema.nullable().optional(),
});
/** components/schemas/TradeProductRef */
export const tradeProductRefSchema = z.strictObject({
  id: productIdSchema,
  name: z.string(),
  slug: z.string().nullable().optional(),
  imageUrl: fileDisplayUrl.nullable().optional(),
  public: z.boolean().optional(),
});
/** components/schemas/TradeSupplierRef */
export const tradeSupplierRefSchema = z.strictObject({
  id: supplierIdSchema,
  slug: z.string(),
  name: z.string(),
  logoUrl: fileDisplayUrl.nullable().optional(),
  verificationLevel: z.enum(VERIFICATION_LEVELS),
  country: countryCodeSchema.nullable().optional(),
});
/** TradeSupplierRef + `status` (AdminOrderSummary, AdminOrder). */
export const adminTradeSupplierRefSchema = tradeSupplierRefSchema.extend({
  status: z.enum(SUPPLIER_STATUSES).optional(),
});

/** components/schemas/OrderActor (parties see staff as "Tenzen Operations", ADR-010 item 5). */
export const orderActorSchema = z.strictObject({
  kind: z.enum(ORDER_ACTOR_KINDS),
  name: z.string(),
  companyName: z.string().nullable().optional(),
  role: z.string().nullable().optional(),
});
/** components/schemas/OrderShipTo */
export const orderShipToSchema = z.strictObject({
  /** BR-ORD-32 (B-69): how an order created on accept got it; absent on addresses chosen at checkout / ORD-13. */
  source: z.enum(["default_address", "rfq_destination"]).optional(),
  addressId: uuidSchema.nullable().optional(),
  label: z.string().nullable().optional(),
  contactName: z.string().nullable().optional(),
  contactPhone: z.string().nullable().optional(),
  /** Absent only on an `rfq_destination` snapshot (country and port, no street address). */
  line1: z.string().optional(),
  line2: z.string().nullable().optional(),
  city: z.string().optional(),
  region: z.string().nullable().optional(),
  postcode: z.string().nullable().optional(),
  country: countryCodeSchema.nullable(),
  /** `rfq_destination` only: the RFQ destination port. */
  port: z.string().nullable().optional(),
});
/** components/schemas/OrderLine */
export const orderLineSchema = z.strictObject({
  id: uuidSchema,
  product: tradeProductRefSchema.nullable().optional(),
  name: z.string(),
  specs: z.record(z.string(), z.unknown()).nullable().optional(),
  quantity: z.number().int().min(1),
  unit: z.string(),
  unitPrice: moneyResponseSchema,
  lineTotal: moneyResponseSchema,
  moq: z.number().int().min(1).nullable().optional(),
  belowMoq: z.boolean(),
});
/** components/schemas/OrderSource */
export const orderSourceSchema = z.strictObject({
  kind: z.enum(ORDER_SOURCE_KINDS),
  quotationId: quotationIdSchema.nullable().optional(),
  rfqId: rfqIdSchema.nullable().optional(),
  inquiryId: inquiryIdSchema.nullable().optional(),
  reorderedFromId: orderIdSchema.nullable().optional(),
});
/** components/schemas/OrderPayment (D1; `amount` null with `masked: true` without a finance key, BR-FIN-11). */
export const orderPaymentSchema = z.strictObject({
  id: uuidSchema,
  status: z.enum(PAYMENT_STATUSES),
  amount: moneyResponseSchema.nullable(),
  receivedAmount: moneyResponseSchema.nullable().optional(),
  masked: z.boolean(),
  receivedAt: dateTimeOrNull.optional(),
  clearanceEligibleAt: dateTimeOrNull.optional(),
  clearedAt: dateTimeOrNull.optional(),
  /** B-13 (FF_PAYMENT_INSTALMENTS): instalment label, e.g. "Balance (70%)". */
  label: z.string().nullable().optional(),
  createdAt: isoDateTime,
});
/** components/schemas/OrderDelivery */
export const orderDeliverySchema = z.strictObject({
  deliveredAt: dateTimeOrNull,
  autoConfirmAt: dateTimeOrNull,
  confirmedAt: dateTimeOrNull,
  autoConfirmed: z.boolean(),
  condition: z.enum(DELIVERY_CONDITIONS).nullable().optional(),
  photo: tradeAttachmentSchema.nullable().optional(),
  note: z.string().nullable().optional(),
  confirmedBy: orderActorSchema.nullable().optional(),
  remindBuyerFrom: dateTimeOrNull.optional(),
});
/** components/schemas/OrderBuyerInfo (D5: order surfaces only, never quotation surfaces). */
export const orderBuyerInfoSchema = z.strictObject({
  company: z.strictObject({
    id: buyerIdSchema,
    name: z.string(),
    country: countryCodeSchema.nullable().optional(),
    businessType: z.enum(BUYER_BUSINESS_TYPES).nullable().optional(),
    memberSince: isoDate.nullable().optional(),
  }),
  contact: z
    .strictObject({
      name: z.string(),
      email: emailSchema.nullable().optional(),
      phone: phoneSchema.nullable().optional(),
    })
    .nullable()
    .optional(),
});
/** components/schemas/OrderShipmentRef */
export const orderShipmentRefSchema = z.strictObject({
  id: shipmentIdSchema,
  status: z.enum(SHIPMENT_STATUSES),
  method: z.enum(SHIPMENT_METHODS),
  carrierName: z.string().nullable().optional(),
  trackingNumber: z.string().nullable().optional(),
  trackingUrl: url.nullable().optional(),
  eta: isoDate.nullable().optional(),
  newEta: isoDate.nullable().optional(),
  delayed: z.boolean(),
  missingTracking: z.boolean(),
});
/** components/schemas/OrderStatusCounts (and the other count maps). */
export const orderStatusCountsSchema = z.record(z.string(), count);
/** components/schemas/OrderEvent (D8 timeline). */
export const orderEventSchema = z.strictObject({
  id: uuidSchema,
  kind: z.enum(ORDER_EVENT_KINDS),
  fromStatus: z.enum(ORDER_STATUSES).nullable().optional(),
  toStatus: z.enum(ORDER_STATUSES).nullable().optional(),
  shipmentId: shipmentIdSchema.nullable().optional(),
  shipmentStatus: z.enum(SHIPMENT_STATUSES).nullable().optional(),
  actor: orderActorSchema,
  note: z.string().max(2000).nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).nullable().optional(),
  visibility: z.enum(["parties", "staff"]),
  occurredAt: isoDateTime,
});
/** components/schemas/OrderDocument */
/** components/schemas/DocumentUnlock (AORD-09, BR-ORD-34 approved D-31): Operations unlock ONE current locked document. */
export const documentUnlockRequestSchema = z.strictObject({ documentId: uuidSchema, reason: reasonText });
export const orderDocumentSchema = z.strictObject({
  id: uuidSchema,
  kind: z.enum(ORDER_DOCUMENT_KINDS),
  label: z.string().max(120).nullable().optional(),
  fileName: z.string(),
  contentType: z.string().nullable().optional(),
  sizeBytes: z.number().int().nullable().optional(),
  contentUrl: z.string(),
  attachedTo: z.enum(["order", "shipment"]),
  shipmentId: shipmentIdSchema.nullable().optional(),
  uploadedBy: orderActorSchema,
  uploadedAt: isoDateTime,
  current: z.boolean(),
  locked: z.boolean().optional(),
});
/** components/schemas/OrderDocumentList (ORD-11). */
export const orderDocumentListSchema = z.strictObject({
  items: z.array(orderDocumentSchema),
  documentCount: count,
  archiveUrl: z.string().nullable().optional(),
});
/** components/schemas/OrderFlag (AORD-10/13). */
export const orderFlagSchema = z.strictObject({
  id: uuidSchema,
  type: z.enum(ORDER_FLAG_TYPES),
  source: z.enum(["staff", "rule"]),
  note: z.string().nullable().optional(),
  status: z.enum(["open", "cleared"]),
  createdBy: actorRefSchema.nullable().optional(),
  createdAt: isoDateTime,
  clearedBy: actorRefSchema.nullable().optional(),
  clearedAt: dateTimeOrNull.optional(),
  clearNote: z.string().nullable().optional(),
});
/** components/schemas/OrderMessage */
export const orderMessageSchema = z.strictObject({
  id: uuidSchema,
  body: z.string(),
  side: z.enum(["buyer", "supplier", "system"]),
  kind: z.enum(["message", "change_request"]).optional(),
  sender: z
    .strictObject({
      id: uuidSchema.nullable().optional(),
      name: z.string(),
      companyName: z.string().nullable().optional(),
    })
    .nullable()
    .optional(),
  isMine: z.boolean(),
  attachments: z.array(tradeAttachmentSchema),
  createdAt: isoDateTime,
});
/** components/schemas/OrderMessagePage (ORD-09, SORD-11). */
export const orderMessagePageSchema = z.strictObject({
  items: z.array(orderMessageSchema),
  nextCursor: z.string().nullable(),
});
/** components/schemas/OrderMessageResult (ORD-10, SORD-05, SORD-12). */
export const orderMessageResultSchema = z.strictObject({ message: orderMessageSchema });
/** components/schemas/OrderNoteResult (AORD-11, ASHP-04). */
export const orderNoteResultSchema = z.strictObject({ note: internalNoteSchema });

// ---- Orders ------------------------------------------------------------------------------------------------------
const onHoldSchema = z.strictObject({
  fromStatus: z.enum(ORDER_STATUSES),
  since: isoDateTime,
  reason: z.string().nullable().optional(),
});
/** components/schemas/OrderCore: the fields every order detail shares. */
export const orderCoreSchema = z.strictObject({
  id: orderIdSchema,
  status: z.enum(ORDER_STATUSES),
  /** D12: `cancelled` for an overdue Pending Supplier Acceptance order before CRON-04 runs. */
  effectiveStatus: z.enum(ORDER_STATUSES),
  hasOpenDispute: z.boolean(),
  source: orderSourceSchema,
  currency: currencySchema,
  subtotal: moneyResponseSchema,
  shippingCost: moneyResponseSchema,
  total: moneyResponseSchema,
  fxRateToUsd: z
    .string()
    .regex(/^[0-9]+(\.[0-9]{1,8})?$/)
    .nullable()
    .optional(),
  incoterm: z.enum(INCOTERMS).nullable().optional(),
  paymentTerms: z.string().nullable().optional(),
  paymentTermsCode: z.enum(RFQ_PAYMENT_PREFERENCES).nullable().optional(),
  shipTo: orderShipToSchema.nullable().optional(),
  buyerPoNumber: z.string().nullable().optional(),
  forwarderNote: z.string().nullable().optional(),
  lines: z.array(orderLineSchema),
  version: versionSchema,
  acceptanceDeadline: dateTimeOrNull.optional(),
  submittedAt: dateTimeOrNull.optional(),
  acceptedAt: dateTimeOrNull.optional(),
  processingStartedAt: dateTimeOrNull.optional(),
  readyAt: dateTimeOrNull.optional(),
  shippedAt: dateTimeOrNull.optional(),
  deliveredAt: dateTimeOrNull.optional(),
  completedAt: dateTimeOrNull.optional(),
  cancelledAt: dateTimeOrNull.optional(),
  cancelReason: z.string().nullable().optional(),
  cancelledBy: orderActorSchema.nullable().optional(),
  rejectedAt: dateTimeOrNull.optional(),
  rejectReason: z.string().nullable().optional(),
  onHold: onHoldSchema.nullable().optional(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  statusChangedAt: isoDateTime,
});
/** components/schemas/OrderSummary: list rows. */
export const orderSummarySchema = z.strictObject({
  id: orderIdSchema,
  status: z.enum(ORDER_STATUSES),
  effectiveStatus: z.enum(ORDER_STATUSES),
  hasOpenDispute: z.boolean(),
  source: orderSourceSchema,
  total: moneyResponseSchema,
  itemCount: count,
  firstItemName: z.string().nullable().optional(),
  firstItemImageUrl: fileDisplayUrl.nullable().optional(),
  paymentStatus: z.enum(PAYMENT_STATUSES).nullable().optional(),
  shipment: orderShipmentRefSchema.nullable().optional(),
  acceptanceDeadline: dateTimeOrNull.optional(),
  autoConfirmAt: dateTimeOrNull.optional(),
  lines: z.array(orderLineSchema).nullable().optional(),
  createdAt: isoDateTime,
  submittedAt: dateTimeOrNull.optional(),
  updatedAt: isoDateTime,
});
const buyerCompanyRef = z.strictObject({
  id: buyerIdSchema,
  companyName: z.string(),
  country: countryCodeSchema.nullable().optional(),
});
/** components/schemas/BuyerOrderSummary (ORD-05). */
export const buyerOrderSummarySchema = orderSummarySchema.extend({
  supplier: tradeSupplierRefSchema,
});
/** components/schemas/SupplierOrderSummary (SORD-01). */
export const supplierOrderSummarySchema = orderSummarySchema.extend({ buyer: buyerCompanyRef });
/** components/schemas/AdminOrderSummary (AORD-01). */
export const adminOrderSummarySchema = orderSummarySchema.extend({
  buyer: tradeBuyerRefSchema,
  supplier: adminTradeSupplierRefSchema,
  totalUsd: moneyResponseSchema.nullable().optional(),
  signals: z.array(z.enum(ORDER_SIGNALS)),
  openFlagCount: count,
});

/** components/schemas/BuyerOrderActions */
export const buyerOrderActionsSchema = z.strictObject({
  edit: z.boolean(),
  submit: z.boolean(),
  delete: z.boolean(),
  cancel: z.boolean(),
  confirmDelivery: z.boolean(),
  message: z.boolean(),
  reorder: z.boolean(),
  review: z.boolean(),
  reportProblem: z.boolean(),
});
/** components/schemas/SupplierOrderActions */
export const supplierOrderActionsSchema = z.strictObject({
  accept: z.boolean(),
  reject: z.boolean(),
  requestChanges: z.boolean(),
  startProcessing: z.boolean(),
  addProgressNote: z.boolean(),
  uploadDocument: z.boolean(),
  uploadableKinds: z.array(z.enum(ORDER_DOCUMENT_KINDS)).optional(),
  markReady: z.boolean(),
  createShipment: z.boolean(),
  remindBuyer: z.boolean(),
  message: z.boolean(),
  /** WF-050 "Report issue": DSP-02 would accept an intake now (T5-19). */
  reportIssue: z.boolean(),
});
/** components/schemas/AdminOrderActions */
export const adminOrderActionsSchema = z.strictObject({
  forceStatus: z.boolean(),
  extendDeadline: z.boolean(),
  hold: z.boolean(),
  releaseHold: z.boolean(),
  cancel: z.boolean(),
  unlockDocuments: z.boolean(),
  addFlag: z.boolean(),
  addNote: z.boolean(),
  reassignShipment: z.boolean(),
});
/** components/schemas/OrderDisputeRef: a dispute of the order (ORD-06 / SORD-02 `disputes`, AORD-02 `linkedDisputes`). */
export const orderDisputeRefSchema = z.strictObject({ id: disputeIdSchema, status: z.enum(DISPUTE_STATUSES) });
const partyOrderShape = {
  payment: orderPaymentSchema.nullable(),
  delivery: orderDeliverySchema,
  shipments: z.array(orderShipmentRefSchema),
  timeline: z.array(orderEventSchema),
  documentCount: count,
  /** T5-19: the order's disputes the caller may read (dispute-access), oldest first; empty otherwise. */
  disputes: z.array(orderDisputeRefSchema).max(50),
};
/** components/schemas/SupplierReview (ORD-14, BuyerOrder.review; BR-ORD-26, FF_SUPPLIER_REVIEWS). */
export const supplierReviewSchema = z.strictObject({
  id: uuidSchema,
  orderId: orderIdSchema,
  rating: z.number().int().min(1).max(5),
  comment: z.string().nullable().optional(),
  createdAt: isoDateTime,
});
export type SupplierReview = z.infer<typeof supplierReviewSchema>;
/** components/schemas/BuyerOrder (ORD-02/03/06/07). */
export const buyerOrderSchema = orderCoreSchema.extend({
  supplier: tradeSupplierRefSchema,
  ...partyOrderShape,
  /** BR-ORD-26: the order's supplier review; null when none or while FF_SUPPLIER_REVIEWS is off. */
  review: supplierReviewSchema.nullable().optional(),
  /** B-13 (FF_PAYMENT_INSTALMENTS): every payment row of the order when it was split into instalments; empty otherwise. */
  instalments: z.array(orderPaymentSchema).max(20).optional(),
  /** BR-ORD-27 (B-40): the direct Draft's incoterm choices with FF_DIRECT_ORDER_MOQ_CHECK on; null otherwise. */
  shippingOptions: z.array(z.enum(INCOTERMS)).nullable().optional(),
  actions: buyerOrderActionsSchema,
});
export type BuyerOrder = z.infer<typeof buyerOrderSchema>;
/** components/schemas/SupplierOrder (SORD-02/04/06/09; `documents` as ORD-11 builds them, T4-35b). */
export const supplierOrderSchema = orderCoreSchema.extend({
  buyer: orderBuyerInfoSchema,
  ...partyOrderShape,
  documents: z.array(orderDocumentSchema),
  actions: supplierOrderActionsSchema,
});
export type SupplierOrder = z.infer<typeof supplierOrderSchema>;
/** components/schemas/AdminOrder (AORD-02, AORD-04…09, AORD-12). */
export const adminOrderSchema = orderCoreSchema.extend({
  buyer: tradeBuyerRefSchema,
  buyerInfo: orderBuyerInfoSchema,
  supplier: adminTradeSupplierRefSchema,
  payment: orderPaymentSchema.nullable(),
  delivery: orderDeliverySchema,
  shipments: z.array(orderShipmentRefSchema),
  timeline: z.array(orderEventSchema),
  documents: z.array(orderDocumentSchema),
  flags: z.array(orderFlagSchema),
  notes: z.array(internalNoteSchema),
  messages: z.array(orderMessageSchema).max(50),
  signals: z.array(z.enum(ORDER_SIGNALS)),
  linkedDisputes: z.array(orderDisputeRefSchema).max(50),
  linkedTickets: z.array(z.strictObject({ id: ticketIdSchema, status: z.enum(TICKET_STATUSES) })).max(50),
  actions: adminOrderActionsSchema,
});
export type AdminOrder = z.infer<typeof adminOrderSchema>;

/** components/schemas/BuyerOrderPage (ORD-05). */
export const buyerOrderPageSchema = z.strictObject({
  items: z.array(buyerOrderSummarySchema),
  nextCursor: z.string().nullable(),
  statusCounts: orderStatusCountsSchema,
});
/** components/schemas/SupplierOrderPage (SORD-01). */
export const supplierOrderPageSchema = z.strictObject({
  items: z.array(supplierOrderSummarySchema),
  nextCursor: z.string().nullable(),
  statusCounts: orderStatusCountsSchema,
});
/** components/schemas/AdminOrderPage (AORD-01). */
export const adminOrderPageSchema = z.strictObject({
  items: z.array(adminOrderSummarySchema),
  nextCursor: z.string().nullable(),
  statusCounts: orderStatusCountsSchema,
  signalCounts: z.record(z.string(), count),
});
/** components/schemas/AdminOrderLifecycle (AORD-03; constants while FF_EDITABLE_ORDER_RULES is off, B-16). */
export const adminOrderLifecycleSchema = z.strictObject({
  statusCounts: orderStatusCountsSchema,
  disputedCount: count,
  rules: z.strictObject({
    autoCancelDays: z.literal(5),
    autoConfirmDays: z.literal(7),
    clearanceDays: z.literal(3),
    editable: z.boolean(),
  }),
});

/** components/schemas/OrderCreateResult (ORD-01: `created` false when the line joined an existing Draft, D6). */
export const orderCreateResultSchema = z.strictObject({
  order: buyerOrderSchema,
  created: z.boolean(),
});
/** components/schemas/InquiryConvertToOrderResult (SINQ-08). */
export const inquiryConvertToOrderResultSchema = z.strictObject({
  order: supplierOrderSchema,
  inquiry: z.strictObject({ id: inquiryIdSchema, status: z.enum(INQUIRY_STATUSES) }),
});
/** components/schemas/ConfirmDeliveryResult (ORD-08). */
export const confirmDeliveryResultSchema = z.strictObject({ order: buyerOrderSchema });
/** components/schemas/ReorderResult (ORD-13). */
export const reorderResultSchema = z.strictObject({
  order: buyerOrderSchema,
  skippedLines: z.array(
    z.strictObject({
      productId: productIdSchema.nullable().optional(),
      name: z.string(),
      reason: z.enum(["product_unavailable"]),
    }),
  ),
});
/** components/schemas/SupplierOrderAcceptResult (SORD-03: D1 payment record, D11 RFQ close). */
export const supplierOrderAcceptResultSchema = z.strictObject({
  order: supplierOrderSchema,
  payment: orderPaymentSchema,
  rfq: z.strictObject({ id: rfqIdSchema, status: z.enum(RFQ_STATUSES) }).nullable(),
});
/** components/schemas/ReminderResult (SORD-10, BSHP-02, ASHP-03). */
export const reminderResultSchema = z.strictObject({
  sentAt: isoDateTime,
  recipientCount: count,
  nextAllowedAt: dateTimeOrNull.optional(),
});

// ---- Buyer dashboard (BDASH-01) ----------------------------------------------------------------------------------
/** components/schemas/BuyerDashboardAttentionItem */
export const buyerDashboardAttentionItemSchema = z.strictObject({
  kind: z.enum(["quotation_decision", "revision_response", "delivery_to_confirm"]),
  entityId: z.string(),
  title: z.string(),
  supplierName: z.string().nullable().optional(),
  dueAt: dateTimeOrNull.optional(),
  href: z.string(),
});
/** components/schemas/BuyerDashboard */
export const buyerDashboardSchema = z.strictObject({
  kpis: z.strictObject({
    activeInquiries: count,
    openRfqs: count,
    quotationsReceived: count,
    activeOrders: count,
    shipmentsInTransit: count,
  }),
  needsAttention: z.array(buyerDashboardAttentionItemSchema).max(10),
  activeOrders: z
    .array(
      z.strictObject({
        id: orderIdSchema,
        status: z.enum(ORDER_STATUSES),
        hasOpenDispute: z.boolean().optional(),
        supplier: tradeSupplierRefSchema,
        total: moneyResponseSchema,
        step: z.number().int().min(1).max(10),
        shipmentEta: isoDate.nullable().optional(),
      }),
    )
    .max(5),
  recentRfqs: z
    .array(
      z.strictObject({
        id: rfqIdSchema,
        title: z.string(),
        status: z.enum(RFQ_STATUSES),
        quoteCount: count,
      }),
    )
    .max(5),
  recentInquiries: z
    .array(
      z.strictObject({
        id: inquiryIdSchema,
        status: z.enum(INQUIRY_STATUSES),
        productName: z.string().nullable().optional(),
        supplierName: z.string().nullable().optional(),
        unread: z.boolean(),
      }),
    )
    .max(5),
  isNewBuyer: z.boolean(),
});

// ---- Carriers and shipments --------------------------------------------------------------------------------------
/** The carrier link placeholder (`carriers_ck`; CARR-01 serves the template as stored). */
export const CARRIER_TRACKING_PLACEHOLDER = "{tracking}";
/** components/schemas/Carrier (CARR-01). */
export const carrierSchema = z.strictObject({
  id: uuidSchema,
  code: z.string(),
  name: z.string(),
  modes: z.array(z.enum(SHIPMENT_METHODS)),
  trackingUrlTemplate: z
    .string()
    .refine((v) => v.includes(CARRIER_TRACKING_PLACEHOLDER), "The template must contain {tracking}.")
    .nullable()
    .optional(),
});
/** components/schemas/CarrierList */
export const carrierListSchema = z.strictObject({ items: z.array(carrierSchema) });
/** components/schemas/ShipmentSummary */
export const shipmentSummarySchema = z.strictObject({
  id: shipmentIdSchema,
  version: versionSchema,
  orderId: orderIdSchema,
  orderStatus: z.enum(ORDER_STATUSES).optional(),
  status: z.enum(SHIPMENT_STATUSES),
  method: z.enum(SHIPMENT_METHODS),
  carrierId: uuidSchema.nullable().optional(),
  carrierName: z.string().nullable().optional(),
  trackingNumber: z.string().nullable().optional(),
  trackingUrl: url.nullable().optional(),
  containerNo: z.string().nullable().optional(),
  vessel: z.string().nullable().optional(),
  origin: z.string().nullable().optional(),
  destination: z.string().nullable().optional(),
  pickupDate: isoDate.nullable().optional(),
  etd: isoDate.nullable().optional(),
  eta: isoDate.nullable().optional(),
  shippedAt: dateTimeOrNull.optional(),
  deliveredAt: dateTimeOrNull.optional(),
  delayed: z.boolean(),
  delayReason: z.enum(SHIPMENT_DELAY_REASONS).nullable().optional(),
  delayNote: z.string().nullable().optional(),
  newEta: isoDate.nullable().optional(),
  missingTracking: z.boolean(),
  exception: z.string().nullable().optional(),
  deliveryConfirmed: z.boolean().optional(),
  paymentStatus: z.enum(PAYMENT_STATUSES).nullable().optional(),
  buyer: buyerCompanyRef.nullable().optional(),
  supplier: tradeSupplierRefSchema.nullable().optional(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});
/** components/schemas/ShipmentActions */
export const shipmentActionsSchema = z.strictObject({
  update: z.boolean(),
  addEvent: z.boolean(),
  nextStatuses: z.array(z.enum(SHIPMENT_STATUSES)).optional(),
  reportDelay: z.boolean(),
  uploadDocument: z.boolean(),
  remindSupplier: z.boolean(),
  confirmDelivery: z.boolean(),
  nudge: z.boolean(),
  nudgeSupplier: z.boolean(),
  nudgeBuyer: z.boolean(),
  addNote: z.boolean(),
  markDelivered: z.boolean(),
  hold: z.boolean(),
  /** ASHP-06 (staff, while served): set the Exception flag / open an incident. */
  openException: z.boolean().optional(),
  /** ASHP-07 (staff, while served): update or resolve the open exception. */
  resolveException: z.boolean().optional(),
});
/** components/schemas/ShipmentEventEntry (BR-SHP-07). */
export const shipmentEventEntrySchema = z.strictObject({
  id: uuidSchema,
  status: z.enum(SHIPMENT_STATUSES),
  location: z.string().nullable().optional(),
  occurredAt: isoDateTime,
  note: z.string().nullable().optional(),
  source: z.enum(["supplier", "admin", "system", "carrier"]),
  author: z.string().nullable().optional(),
  recordedAt: isoDateTime,
});
/** components/schemas/ShipmentExceptionEvent (WF-098 Incident Timeline, oldest first). */
export const shipmentExceptionEventSchema = z.strictObject({
  id: uuidSchema,
  kind: z.enum(SHIPMENT_EXCEPTION_EVENT_KINDS),
  note: z.string().nullable().optional(),
  actor: actorRefSchema,
  occurredAt: isoDateTime,
});
/** components/schemas/ShipmentException (ASHP-06/07, flagged; `impact`, `severity`, `timeline` on EXC- incidents). */
export const shipmentExceptionSchema = z.strictObject({
  id: exceptionIdSchema.nullable().optional(),
  type: z.enum(SHIPMENT_EXCEPTION_TYPES),
  status: z.enum(["open", "resolved"]),
  note: z.string(),
  impact: z.string().nullable().optional(),
  severity: z.enum(SHIPMENT_EXCEPTION_SEVERITIES).optional(),
  timeline: z.array(shipmentExceptionEventSchema).optional(),
  evidence: z.array(tradeAttachmentSchema).optional(),
  createdBy: actorRefSchema,
  createdAt: isoDateTime,
  resolvedBy: actorRefSchema.nullable().optional(),
  resolvedAt: dateTimeOrNull.optional(),
  resolutionNote: z.string().nullable().optional(),
});
/** components/schemas/Shipment (BSHP-01, SSHP-02…06, ASHP-02). */
export const shipmentSchema = shipmentSummarySchema.extend({
  events: z.array(shipmentEventEntrySchema),
  documents: z.array(orderDocumentSchema),
  delivery: orderDeliverySchema,
  buyerInfo: orderBuyerInfoSchema.nullable().optional(),
  notes: z.array(internalNoteSchema).nullable().optional(),
  incidents: z.array(shipmentExceptionSchema).nullable().optional(),
  /** ASHP-02: the open shipment Exception flag (BR-ORD-33 / BR-SHP-09), while ASHP-06/07 are served; null when none. */
  exceptionFlag: shipmentExceptionSchema.nullable().optional(),
  actions: shipmentActionsSchema,
});
export type Shipment = z.infer<typeof shipmentSchema>;
/** components/schemas/ShipmentEventResult (SSHP-05, ASHP-05: `steps` = the order statuses stepped through, S3). */
export const shipmentEventResultSchema = z.strictObject({
  shipment: shipmentSchema,
  order: z.strictObject({
    id: orderIdSchema,
    status: z.enum(ORDER_STATUSES),
    steps: z.array(z.enum(ORDER_STATUSES)),
  }),
});
/** components/schemas/ShipmentPage (BSHP-03, ASHP-01). */
export const shipmentPageSchema = z.strictObject({
  items: z.array(shipmentSummarySchema),
  nextCursor: z.string().nullable(),
  counts: z.record(z.string(), count),
});
/** components/schemas/AdminShipmentPage (ASHP-01: the page plus the WF-070 Top Exception Causes, T4-35b). */
export const adminShipmentPageSchema = shipmentPageSchema.extend({
  exceptionCauses: z.array(
    z.strictObject({ reason: z.enum(SHIPMENT_DELAY_REASONS), count: z.number().int().min(1) }),
  ),
  /**
   * WF-070 "On-time Performance" (BR-ADM-08, B-23): the last 4 ISO weeks, oldest first, of shipments delivered on or
   * before their ETA day vs after it. Null while FF_SUPPLIER_METRICS is off (the chart is not shown).
   */
  onTimePerformance: z
    .array(
      z.strictObject({
        weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        label: z.string().regex(/^W\d{1,2}$/),
        onTime: z.number().int().min(0),
        delayed: z.number().int().min(0),
      }),
    )
    .nullable(),
});
export type AdminShipmentPage = z.infer<typeof adminShipmentPageSchema>;
/** components/schemas/SupplierShipmentRow (SSHP-01; `shipment` null on the To prepare tab). */
export const supplierShipmentRowSchema = z.strictObject({
  order: z.strictObject({
    id: orderIdSchema,
    status: z.enum(ORDER_STATUSES),
    hasOpenDispute: z.boolean().optional(),
    buyer: buyerCompanyRef,
    destination: z.string().nullable().optional(),
  }),
  shipment: shipmentSummarySchema.nullable(),
});
/** components/schemas/SupplierShipmentPage (SSHP-01). */
export const supplierShipmentPageSchema = z.strictObject({
  items: z.array(supplierShipmentRowSchema),
  nextCursor: z.string().nullable(),
  counts: z.record(z.string(), count),
});

// ---- Audit actions (x-audit-event of the M4 operations; ADR-010 item 2) ------------------------------------------
/** Status changes written through the order state service (`transition()` rows, one per step). */
export const ORDER_TRANSITION_AUDIT_EVENTS = [
  "order.submitted",
  "order.accepted",
  "order.rejected",
  "order.cancelled",
  "order.processing_started",
  "order.ready_for_shipment",
  "order.shipped",
  "order.in_transit",
  "order.delivered",
  "order.on_hold",
  "order.released",
  "shipment.booked",
  "shipment.picked_up",
  "shipment.at_origin_port",
  "shipment.departed",
  "shipment.in_transit",
  "shipment.arrived",
  "shipment.customs_cleared",
  "shipment.out_for_delivery",
  "shipment.delivered",
  "payment.pending_clearance",
  "inquiry.converted_to_order",
  "inquiry.reopened",
  "rfq.closed",
] as const;
/** Non-status writes of the M4 operations (`audit()` rows). */
export const ORDER_WRITE_AUDIT_EVENTS = [
  "order.created",
  "order.updated",
  "order.deleted",
  "order.delivery_confirmed",
  "order.auto_confirmed",
  "order.status_forced",
  "order.deadline_extended",
  "order.documents_unlocked",
  "order.documents_downloaded",
  "order.flagged",
  "order.flag_cleared",
  "order.note_added",
  "order.message_sent",
  "order.reviewed",
  "order.changes_requested",
  "order.document_added",
  "order.document_deleted",
  "order.document_replaced",
  "order.progress_note_added",
  "order.reminded",
  "shipment.created",
  "shipment.updated",
  "shipment.tracking_added",
  "shipment.delayed",
  "shipment.reminded",
  "shipment.note_added",
  "shipment.document_added",
  "shipment.document_deleted",
  "shipment.document_replaced",
  "shipment.reassigned",
  "shipment.exception_opened",
  "shipment.exception_updated",
  "payment.created",
  "payment.hold_from_status_changed",
] as const;
/** Every audit action an M4 operation lists in `x-audit-event`. */
export const ORDER_AUDIT_EVENTS = [
  ...ORDER_TRANSITION_AUDIT_EVENTS,
  ...ORDER_WRITE_AUDIT_EVENTS,
] as const;
export type OrderAuditEvent = (typeof ORDER_AUDIT_EVENTS)[number];
/**
 * C5-2 (M5, `info.x-machine-audit-events` in the contract): machine audit names no endpoint writes in V1. Shipments are
 * created in Ready (M4 CTO D4), so the `preparing → ready` row (`shipment.ready`) is named but never reached. The other
 * two names listed there (`order.payment_cleared`, `order.completed`) are written by PAY-05 / STL-05 / CRON-06 and live in
 * FINANCE_AUDIT_EVENTS (schemas/m5-finance.ts).
 */
export const UNREACHED_MACHINE_AUDIT_EVENTS = ["shipment.ready"] as const;
