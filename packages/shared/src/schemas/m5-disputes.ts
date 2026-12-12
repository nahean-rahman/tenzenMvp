// Zod schemas for the M5 disputes API (docs/api/openapi.yaml, x-milestone M5; T5-03 commit 9f61dc6): party intake and
// case view (DSP-01…10), the admin case board and actions (ADSP-01…13) and CRON-08. Owned by backend package B (T5-10)
// after T5-07; shared with the frontend. `m5.test.ts` compares every schema with the contract.
// Business rules (BR-DSP-03/04 window and keys, BR-DSP-09 decisions, refund ≤ order total, holds) are enforced by the
// dispute state service and dispute-access (ADR-011), not here.
// Zod is configured (jitless in the browser) before this module creates a schema; see zod-config.ts.
import "../zod-config";
import { z } from "zod";
import { DISPUTE_STATUSES, ORDER_STATUSES, PAYMENT_STATUSES } from "../status-machines";
import { countryCodeSchema, cursorSchema, limitSchema, uuidSchema } from "./m0";
import { supplierIdSchema } from "./m1";
import { COMPANY_KINDS, orderIdSchema, queryArray, queryBool } from "./m2";
import {
  actorRefSchema,
  buyerIdSchema,
  disputeIdSchema,
  moneyResponseSchema,
  orderActorSchema,
} from "./m4";
import { financeCompanyRefSchema, paymentHoldSchema } from "./m5-finance";

const isoDateTime = z.iso.datetime({ offset: true });
const q = z.string().min(1).max(200);
const unique = (a: readonly unknown[]) => new Set(a).size === a.length;

/** components/schemas/DisputeCategory: BR-DSP-06 (06 §12) */
export const DISPUTE_CATEGORY_VALUES = [
  "not_received",
  "quality_not_as_described",
  "short_shipment",
  "damaged",
  "late_delivery",
  "wrong_item",
  "documentation_issue",
  "payment_issue",
] as const;
export type DisputeCategory = (typeof DISPUTE_CATEGORY_VALUES)[number];
export const disputeCategorySchema = z.enum(DISPUTE_CATEGORY_VALUES);

/** components/schemas/DisputeSide */
export const DISPUTE_SIDE_VALUES = ["buyer", "supplier", "staff"] as const;
export type DisputeSide = (typeof DISPUTE_SIDE_VALUES)[number];
export const disputeSideSchema = z.enum(DISPUTE_SIDE_VALUES);

/** components/schemas/DisputePriority: BR-DSP-14 (B-31, approved D-31, ungated), set by Disputes staff (ADSP-14) */
export const DISPUTE_PRIORITY_VALUES = ["low", "medium", "high"] as const;
export type DisputePriority = (typeof DISPUTE_PRIORITY_VALUES)[number];
export const disputePrioritySchema = z.enum(DISPUTE_PRIORITY_VALUES);

/** components/schemas/AdminDisputeSummary */
export const adminDisputeSummarySchema = z.strictObject({
  id: disputeIdSchema,
  order: z.strictObject({
    id: orderIdSchema,
    status: z.enum(ORDER_STATUSES),
  }),
  buyer: financeCompanyRefSchema,
  supplier: financeCompanyRefSchema,
  category: z.enum(DISPUTE_CATEGORY_VALUES),
  amountAtStake: moneyResponseSchema.nullable(),
  masked: z.boolean(),
  status: z.enum(DISPUTE_STATUSES),
  owner: actorRefSchema.nullable(),
  openedBy: z.enum(DISPUTE_SIDE_VALUES),
  openedAt: isoDateTime,
  escalated: z.boolean(),
  priority: z.enum(DISPUTE_PRIORITY_VALUES).nullable().optional(),
  firstResponseDue: isoDateTime.nullable().optional(),
  updatedAt: isoDateTime,
});
export type AdminDisputeSummary = z.infer<typeof adminDisputeSummarySchema>;

/** components/schemas/DisputeOrderRef */
export const disputeOrderRefSchema = z.strictObject({
  id: orderIdSchema,
  status: z.enum(ORDER_STATUSES),
  hasOpenDispute: z.boolean(),
  total: moneyResponseSchema,
  buyer: z.strictObject({
    id: buyerIdSchema.nullable().optional(),
    name: z.string(),
    country: countryCodeSchema.nullable().optional(),
  }),
  supplier: z.strictObject({
    id: supplierIdSchema.nullable().optional(),
    name: z.string(),
    country: countryCodeSchema.nullable().optional(),
  }),
});
export type DisputeOrderRef = z.infer<typeof disputeOrderRefSchema>;

/** components/schemas/DisputeDecision: BR-DSP-09 */
export const DISPUTE_DECISION_VALUES = [
  "full_refund",
  "partial_refund",
  "replacement",
  "claim_rejected",
  "mutual_agreement",
] as const;
export type DisputeDecision = (typeof DISPUTE_DECISION_VALUES)[number];
export const disputeDecisionSchema = z.enum(DISPUTE_DECISION_VALUES);

/** components/schemas/DisputeFile */
export const disputeFileSchema = z.strictObject({
  uploadId: uuidSchema,
  fileName: z.string(),
  contentType: z.string().nullable().optional(),
  sizeBytes: z.number().int().nullable().optional(),
  contentUrl: z.string(),
});
export type DisputeFile = z.infer<typeof disputeFileSchema>;

/** components/schemas/DisputeEvidence */
export const disputeEvidenceSchema = z.strictObject({
  id: uuidSchema,
  side: z.enum(DISPUTE_SIDE_VALUES),
  uploadedBy: orderActorSchema,
  file: disputeFileSchema.nullable(),
  note: z.string().max(1000).nullable().optional(),
  createdAt: isoDateTime,
});
export type DisputeEvidence = z.infer<typeof disputeEvidenceSchema>;

/** components/schemas/DisputeEventKind: `dispute_events.kind` (CTO D9, ADR-011 item 8). Party views return `visibility = parties` only; `internal_note`, `escalated` and `assigned` are staff-only */
export const DISPUTE_EVENT_KIND_VALUES = [
  "status_changed",
  "assigned",
  "priority_changed",
  "info_requested",
  "evidence_added",
  "message_posted",
  "refund_recorded",
  "internal_note",
  "escalated",
] as const;
export type DisputeEventKind = (typeof DISPUTE_EVENT_KIND_VALUES)[number];
export const disputeEventKindSchema = z.enum(DISPUTE_EVENT_KIND_VALUES);

/** components/schemas/DisputeEvent — One dispute timeline row (`dispute_events`), written in the same transaction as the audit row */
export const disputeEventSchema = z.strictObject({
  id: uuidSchema,
  kind: z.enum(DISPUTE_EVENT_KIND_VALUES),
  fromStatus: z.enum(DISPUTE_STATUSES).nullable().optional(),
  toStatus: z.enum(DISPUTE_STATUSES).nullable().optional(),
  actor: orderActorSchema,
  note: z.string().max(5000).nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).nullable().optional(),
  visibility: z.enum(["parties", "staff"]),
  occurredAt: isoDateTime,
});
export type DisputeEvent = z.infer<typeof disputeEventSchema>;

/** components/schemas/AdminDisputeActions */
export const adminDisputeActionsSchema = z.strictObject({
  assign: z.boolean(),
  startInvestigation: z.boolean(),
  requestInfo: z.boolean(),
  resume: z.boolean(),
  escalate: z.boolean(),
  resolve: z.boolean(),
  close: z.boolean(),
  message: z.boolean(),
  addEvidence: z.boolean(),
});
export type AdminDisputeActions = z.infer<typeof adminDisputeActionsSchema>;

/** components/schemas/AdminDispute — WF-073 / WF-107 case detail (06 §12). Messages come from ADSP-10 */
export const adminDisputeSchema = adminDisputeSummarySchema.extend({
  description: z.string(),
  orderContext: disputeOrderRefSchema,
  payment: z
    .strictObject({
      id: uuidSchema,
      status: z.enum(PAYMENT_STATUSES),
      amount: moneyResponseSchema.nullable(),
      masked: z.boolean(),
      hold: paymentHoldSchema.nullable().optional(),
    })
    .nullable(),
  clearanceHeld: moneyResponseSchema.nullable(),
  decision: z.enum(DISPUTE_DECISION_VALUES).nullable(),
  resolutionNotes: z.string().nullable(),
  refundAmount: moneyResponseSchema.nullable(),
  decidedBy: actorRefSchema.nullable().optional(),
  resolvedAt: isoDateTime.nullable().optional(),
  closedAt: isoDateTime.nullable().optional(),
  infoRequestedFrom: z.enum(COMPANY_KINDS).nullable().optional(),
  infoRequestedAt: isoDateTime.nullable().optional(),
  assignedAt: isoDateTime.nullable().optional(),
  investigationStartedAt: isoDateTime.nullable().optional(),
  escalation: z
    .strictObject({
      at: isoDateTime,
      by: actorRefSchema.nullable(),
      reason: z.string(),
      to: actorRefSchema.nullable().optional(),
    })
    .nullable()
    .optional(),
  evidence: z.array(disputeEvidenceSchema),
  timeline: z.array(disputeEventSchema),
  actions: adminDisputeActionsSchema,
  otherOpenDisputeIds: z.array(disputeIdSchema),
  version: z.number().int().min(1),
});
export type AdminDispute = z.infer<typeof adminDisputeSchema>;

/** components/schemas/DisputeStatusCounts */
export const disputeStatusCountsSchema = z.strictObject({
  open: z.number().int().min(0),
  investigating: z.number().int().min(0),
  waiting_info: z.number().int().min(0),
  resolved: z.number().int().min(0),
  closed: z.number().int().min(0),
});
export type DisputeStatusCounts = z.infer<typeof disputeStatusCountsSchema>;

/** components/schemas/AdminDisputePage */
export const adminDisputePageSchema = z.strictObject({
  items: z.array(adminDisputeSummarySchema),
  nextCursor: z.string().nullable(),
  statusCounts: disputeStatusCountsSchema,
});
export type AdminDisputePage = z.infer<typeof adminDisputePageSchema>;

/** components/schemas/DisputeAppealRequest */
export const disputeAppealRequestSchema = z.strictObject({
  reason: z.string().trim().min(10).max(2000),
});
export type DisputeAppealRequestInput = z.input<typeof disputeAppealRequestSchema>;

/** components/schemas/DisputeAssignRequest */
export const disputeAssignRequestSchema = z.strictObject({
  ownerId: uuidSchema,
});
export type DisputeAssignRequestInput = z.input<typeof disputeAssignRequestSchema>;

/** components/schemas/DisputePriorityRequest (ADSP-14, BR-DSP-14) */
export const disputePriorityRequestSchema = z.strictObject({
  priority: disputePrioritySchema,
});
export type DisputePriorityRequestInput = z.input<typeof disputePriorityRequestSchema>;

/** components/schemas/DisputeCreate */
export const disputeCreateSchema = z.strictObject({
  category: z.enum(DISPUTE_CATEGORY_VALUES),
  description: z.string().trim().min(10).max(5000),
  amountClaimedMinor: z.number().int().safe().min(1).optional(),
  evidenceUploadIds: z.array(uuidSchema).max(10).refine(unique, "Values must be unique").optional(),
  evidenceNote: z.string().trim().max(1000).optional(),
});
export type DisputeCreateInput = z.input<typeof disputeCreateSchema>;

/** components/schemas/DisputeEscalateRequest */
export const disputeEscalateRequestSchema = z.strictObject({
  reason: z.string().trim().min(3).max(1000),
  escalateToId: uuidSchema.optional(),
});
export type DisputeEscalateRequestInput = z.input<typeof disputeEscalateRequestSchema>;

/** components/schemas/DisputeEvidenceCreate */
export const disputeEvidenceCreateSchema = z.strictObject({
  uploadIds: z.array(uuidSchema).min(1).max(10).refine(unique, "Values must be unique"),
  note: z.string().trim().max(1000).optional(),
});
export type DisputeEvidenceCreateInput = z.input<typeof disputeEvidenceCreateSchema>;

/** components/schemas/DisputeEvidenceResult */
export const disputeEvidenceResultSchema = z.strictObject({
  items: z.array(disputeEvidenceSchema),
});
export type DisputeEvidenceResult = z.infer<typeof disputeEvidenceResultSchema>;

/** components/schemas/DisputeMessage — One message of the single 3-way thread (`messages`, `thread_type = dispute`; BR-DSP-07, CTO D7) */
export const disputeMessageSchema = z.strictObject({
  id: uuidSchema,
  side: z.enum(DISPUTE_SIDE_VALUES),
  author: orderActorSchema,
  body: z.string().max(5000),
  internal: z.boolean(),
  attachments: z.array(disputeFileSchema),
  createdAt: isoDateTime,
});
export type DisputeMessage = z.infer<typeof disputeMessageSchema>;

/** components/schemas/DisputeMessageCreate */
export const disputeMessageCreateSchema = z.strictObject({
  body: z.string().trim().min(1).max(5000),
  attachmentUploadIds: z
    .array(uuidSchema)
    .max(5)
    .refine(unique, "Values must be unique")
    .optional(),
});
export type DisputeMessageCreateInput = z.input<typeof disputeMessageCreateSchema>;

/** components/schemas/DisputeMessagePage */
export const disputeMessagePageSchema = z.strictObject({
  items: z.array(disputeMessageSchema),
  nextCursor: z.string().nullable(),
});
export type DisputeMessagePage = z.infer<typeof disputeMessagePageSchema>;

/** components/schemas/DisputeMessageResult */
export const disputeMessageResultSchema = z.strictObject({
  message: disputeMessageSchema,
  status: z.enum(DISPUTE_STATUSES),
});
export type DisputeMessageResult = z.infer<typeof disputeMessageResultSchema>;

/** components/schemas/DisputeNoteRequest */
export const disputeNoteRequestSchema = z.strictObject({
  note: z.string().trim().max(2000).optional(),
});
export type DisputeNoteRequestInput = z.input<typeof disputeNoteRequestSchema>;

/** components/schemas/DisputeProposal */
export const disputeProposalSchema = z.strictObject({
  id: uuidSchema,
  kind: z.enum(["share", "record_agreed"]),
  decision: z.enum(DISPUTE_DECISION_VALUES),
  refundAmount: moneyResponseSchema.nullable().optional(),
  terms: z.string(),
  partyDeadlineAt: isoDateTime.nullable().optional(),
  createdBy: actorRefSchema.nullable().optional(),
  createdAt: isoDateTime,
});
export type DisputeProposal = z.infer<typeof disputeProposalSchema>;

/** components/schemas/DisputeProposalCreate */
export const disputeProposalCreateSchema = z.strictObject({
  kind: z.enum(["share", "record_agreed"]),
  decision: z.enum(DISPUTE_DECISION_VALUES),
  refundAmountMinor: z.number().int().safe().min(1).optional(),
  terms: z.string().trim().min(3).max(5000),
  partyDeadlineAt: isoDateTime.optional(),
});
export type DisputeProposalCreateInput = z.input<typeof disputeProposalCreateSchema>;

/** components/schemas/DisputeRequestInfo */
export const disputeRequestInfoSchema = z.strictObject({
  from: z.enum(COMPANY_KINDS),
  message: z.string().trim().min(3).max(5000),
});
export type DisputeRequestInfoInput = z.input<typeof disputeRequestInfoSchema>;

/** components/schemas/DisputeResolveRequest */
export const disputeResolveRequestSchema = z.strictObject({
  decision: z.enum(DISPUTE_DECISION_VALUES),
  notes: z.string().trim().min(3).max(5000),
  refundAmountMinor: z.number().int().safe().min(1).optional(),
});
export type DisputeResolveRequestInput = z.input<typeof disputeResolveRequestSchema>;

/** components/schemas/DisputeStaffMessageCreate */
export const disputeStaffMessageCreateSchema = z.strictObject({
  body: z.string().trim().min(1).max(5000),
  internal: z.boolean().optional(),
  attachmentUploadIds: z
    .array(uuidSchema)
    .max(5)
    .refine(unique, "Values must be unique")
    .optional(),
});
export type DisputeStaffMessageCreateInput = z.input<typeof disputeStaffMessageCreateSchema>;

/** components/schemas/PartyDisputeActions */
export const partyDisputeActionsSchema = z.strictObject({
  reply: z.boolean(),
  addEvidence: z.boolean(),
  appeal: z.boolean(),
});
export type PartyDisputeActions = z.infer<typeof partyDisputeActionsSchema>;

/** components/schemas/PartyDispute — Party view of a dispute (DSP-03 / DSP-04; WF-105 case view, CTO D7) */
export const partyDisputeSchema = z.strictObject({
  id: disputeIdSchema,
  order: disputeOrderRefSchema,
  status: z.enum(DISPUTE_STATUSES),
  category: z.enum(DISPUTE_CATEGORY_VALUES),
  description: z.string().max(5000),
  openedBy: z.strictObject({
    side: z.enum(DISPUTE_SIDE_VALUES),
    name: z.string(),
  }),
  openedAt: isoDateTime,
  amountClaimed: moneyResponseSchema.nullable(),
  masked: z.boolean(),
  decision: z.enum(DISPUTE_DECISION_VALUES).nullable(),
  resolutionNotes: z.string().nullable(),
  refundAmount: moneyResponseSchema.nullable(),
  infoRequestedFrom: z.enum(COMPANY_KINDS).nullable(),
  infoRequestedAt: isoDateTime.nullable().optional(),
  resolvedAt: isoDateTime.nullable().optional(),
  closedAt: isoDateTime.nullable().optional(),
  appealUntil: isoDateTime.nullable().optional(),
  messages: z.array(disputeMessageSchema),
  evidence: z.array(disputeEvidenceSchema),
  timeline: z.array(disputeEventSchema),
  actions: partyDisputeActionsSchema,
});
export type PartyDispute = z.infer<typeof partyDisputeSchema>;

// ---- Path and query parameters ---------------------------------------------------------------------------------
// DSP-01/02 path: `orderParamsSchema` from m4.ts ({ orderId }).
/** Path parameters: disputeId. */
export const disputeParamsSchema = z.object({ disputeId: disputeIdSchema });
/** ADSP-01 GET /api/v1/admin/disputes query. */
export const adminListDisputesQuerySchema = z.object({
  status: queryArray(z.enum(DISPUTE_STATUSES), 5).optional(),
  category: z.enum(DISPUTE_CATEGORY_VALUES).optional(),
  ownerId: uuidSchema.optional(),
  unassigned: queryBool.optional(),
  escalated: queryBool.optional(),
  orderId: orderIdSchema.optional(),
  supplierId: supplierIdSchema.optional(),
  buyerId: buyerIdSchema.optional(),
  sort: z.enum(["created_asc", "created_desc", "updated_desc"]).default("created_asc"),
  q: q.optional(),
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});
/** ADSP-10 GET /api/v1/admin/disputes/{disputeId}/messages query. */
export const adminListDisputeMessagesQuerySchema = z.object({
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});

// ---- Audit actions (x-audit-event of this package's operations; ADR-011 items 1 and 12, scope §5 M10) -----------------
/** Every audit action an operation of this package lists in `x-audit-event` (m5.test.ts keeps it equal to the contract). */
export const DISPUTE_AUDIT_EVENTS = [
  "dispute.appealed",
  "dispute.assigned",
  "dispute.closed",
  "dispute.escalated",
  "dispute.evidence_added",
  "dispute.info_requested",
  "dispute.internal_note_added",
  "dispute.investigation_started",
  "dispute.message_posted",
  "dispute.opened",
  "dispute.priority_changed",
  "dispute.proposal_agreed",
  "dispute.proposal_shared",
  "dispute.resolved",
  "dispute.resumed",
  "payment.on_hold",
  "payment.released",
] as const;
export type DisputeAuditEvent = (typeof DISPUTE_AUDIT_EVENTS)[number];
