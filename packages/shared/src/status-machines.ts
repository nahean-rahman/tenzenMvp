// One transition table per entity (docs/WORKFLOWS.md, spec 08 §B–K, CLAUDE.md fixed domain rules).
// State changes go ONLY through assertTransition(); a transition not listed here is rejected with 409
// (`invalid_state_transition`, BR-GEN-01). Status values are the snake_case database enums.
// The "actor" column is the permission key (or `system`) that may trigger the transition; endpoints still
// run their own permission + ownership checks.
//
// ADR-008 item 2: a row may carry a `flag` (a proposed rule behind a feature flag that is off by default). A flagged
// row counts as absent while its flag is off: findTransition/assertTransition/canTransition/nextStatuses take the
// resolved flags and skip such rows, so a move that only matches an off row is 409 `invalid_state_transition`.
// Callers that pass no flags see every flagged row as off.
//
// ADR-010 item 2: a row may instead carry an `unlessFlag` (the mirror image): the row counts as absent while that flag
// is ON. Used where a proposed rule REMOVES an approved move (B-13: with FF_PAYMENT_INSTALMENTS on, delivery
// confirmation no longer moves an `awaiting` payment).
//
// Actors (ADR-010 item 2, CTO D2): `assertTransitionBy()` also checks that the caller's permission key (or `system`) is
// listed on the matched row; a mismatch throws TransitionActorError, which the HTTP layer maps to 403 `forbidden`.
import type { FlagKey } from "./feature-flags";

/** Resolved feature flags as the machine helpers read them (a missing key counts as off). */
export type MachineFlags = Partial<Record<FlagKey, boolean>>;

export interface Transition<S extends string> {
  from: S;
  to: S;
  action: string;
  /** Permission keys (or "system") allowed to perform it, per WORKFLOWS.md. */
  actors: readonly string[];
  /** Proposed row (ADR-008 item 2): legal only while this flag is on. */
  flag?: FlagKey;
  /** ADR-010 item 2: legal only while this flag is OFF (a proposed rule that removes an approved move). */
  unlessFlag?: FlagKey;
}

/** The optional fifth element of a machine row: a flag name (ADR-008) or both gates (ADR-010). */
export type RowGate = FlagKey | { flag?: FlagKey; unlessFlag?: FlagKey };

export interface StatusMachine<S extends string> {
  name: string;
  states: readonly S[];
  initial: readonly S[];
  terminal: readonly S[];
  transitions: readonly Transition<S>[];
}

function machine<S extends string>(
  name: string,
  states: readonly S[],
  initial: readonly S[],
  terminal: readonly S[],
  rows: readonly (
    | readonly [S | readonly S[], S, string, readonly string[]]
    | readonly [S | readonly S[], S, string, readonly string[], RowGate]
  )[],
): StatusMachine<S> {
  const transitions: Transition<S>[] = [];
  for (const [from, to, action, actors, gate] of rows) {
    const g = typeof gate === "string" ? { flag: gate } : (gate ?? {});
    for (const f of (Array.isArray(from) ? from : [from]) as S[]) {
      if (f === to) throw new Error(`${name}: self transition ${f} (${action}) is not a status change`);
      transitions.push({
        from: f,
        to,
        action,
        actors,
        ...(g.flag ? { flag: g.flag } : {}),
        ...(g.unlessFlag ? { unlessFlag: g.unlessFlag } : {}),
      });
    }
  }
  return { name, states, initial, terminal, transitions };
}

// ---- Order (fixed by CLAUDE.md) --------------------------------------------------------------------------
export const ORDER_STATUSES = [
  "draft",
  "pending_supplier_acceptance",
  "accepted",
  "processing",
  "ready_for_shipment",
  "shipped",
  "in_transit",
  "delivered",
  "payment_cleared",
  "completed",
  "cancelled",
  "rejected",
  "on_hold",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
const ORDER_HOLDABLE = [
  "pending_supplier_acceptance",
  "accepted",
  "processing",
  "ready_for_shipment",
  "shipped",
  "in_transit",
  "delivered",
  "payment_cleared",
] as const satisfies readonly OrderStatus[];

export const orderMachine = machine<OrderStatus>(
  "order",
  ORDER_STATUSES,
  ["draft", "pending_supplier_acceptance"],
  ["completed", "cancelled", "rejected"],
  [
    ["draft", "pending_supplier_acceptance", "submit", ["buyer.orders.place"]],
    ["draft", "cancelled", "cancel", ["buyer.orders.place"]],
    ["pending_supplier_acceptance", "accepted", "accept", ["supplier.orders.decide"]],
    ["pending_supplier_acceptance", "rejected", "reject", ["supplier.orders.decide"]],
    [
      "pending_supplier_acceptance",
      "cancelled",
      "cancel",
      ["buyer.orders.place", "admin.orders.intervene", "system"],
    ],
    ["accepted", "processing", "start_processing", ["supplier.orders.update"]],
    ["accepted", "cancelled", "cancel", ["admin.orders.intervene"]],
    [
      "processing",
      "ready_for_shipment",
      "mark_ready",
      ["supplier.orders.update", "supplier.shipments.write"],
    ],
    // ADR-010 item 2 / CTO sign-off point 1: Operations may step the order through Shipped on the way to an evidenced
    // "mark delivered" (ASHP-05 from a `ready` or `booked` shipment).
    ["ready_for_shipment", "shipped", "ship", ["supplier.shipments.write", "admin.shipments.manage"]],
    // CTO D2: no carrier actor in V1 (D-02); supplier logistics and Operations record the events.
    ["shipped", "in_transit", "in_transit", ["supplier.shipments.write", "admin.shipments.manage"]],
    ["in_transit", "delivered", "deliver", ["supplier.shipments.write", "admin.shipments.manage"]],
    ["in_transit", "delivered", "confirm_delivery", ["buyer.orders.confirm_delivery"]],
    ["delivered", "payment_cleared", "clear_payment", ["admin.finance.clear"]],
    // BR-PAY-09 (proposed, B-14): CRON-06 clears with the system actor only while FF_AUTO_CLEAR is on (T5-13).
    ["delivered", "payment_cleared", "clear_payment", ["system"], "FF_AUTO_CLEAR"],
    ["payment_cleared", "completed", "complete", ["system"]],
    // BR-PAY-12 (approved D-31, B-97; FF_REFUND_OUTCOMES): a fully refunded order moves to Completed without clearance.
    ["delivered", "completed", "complete", ["system"], "FF_REFUND_OUTCOMES"],
    [ORDER_HOLDABLE, "on_hold", "hold", ["admin.orders.hold"]],
    [
      "on_hold",
      // release returns to the stored prior status; any holdable status is a legal target
      "pending_supplier_acceptance",
      "release",
      ["admin.orders.hold", "admin.orders.intervene"],
    ],
    ["on_hold", "accepted", "release", ["admin.orders.hold", "admin.orders.intervene"]],
    ["on_hold", "processing", "release", ["admin.orders.hold", "admin.orders.intervene"]],
    ["on_hold", "ready_for_shipment", "release", ["admin.orders.hold", "admin.orders.intervene"]],
    ["on_hold", "shipped", "release", ["admin.orders.hold", "admin.orders.intervene"]],
    ["on_hold", "in_transit", "release", ["admin.orders.hold", "admin.orders.intervene"]],
    ["on_hold", "delivered", "release", ["admin.orders.hold", "admin.orders.intervene"]],
    ["on_hold", "payment_cleared", "release", ["admin.orders.hold", "admin.orders.intervene"]],
  ],
);

/**
 * "Force status change" (admin.orders.intervene, reason required) may move an order to any lifecycle or side
 * state (WORKFLOWS.md Order, last rows). It is deliberately separate from the table so normal endpoints can
 * never reach it by accident.
 */
export function assertForcedOrderStatus(from: OrderStatus, to: OrderStatus): void {
  if (from === to) throw new InvalidTransitionError("order", from, to, "force_status");
  if (!ORDER_STATUSES.includes(to)) throw new InvalidTransitionError("order", from, to, "force_status");
  // Security M4 L-3 (T4-43, ADR-010 item 4 amendment) and M5 CTO D4 / C5-4 (ADR-011 item 4): Payment Cleared and
  // Completed belong to Finance clearance (PAY-05, `admin.finance.clear`, BR-DSP-02 / BR-PAY-04 dispute hold), so force
  // status may not reach them (409) ...
  if (FORCE_STATUS_REFUSED_TARGETS.includes(to)) throw new InvalidTransitionError("order", from, to, "force_status");
  // ... nor leave them: no machine row un-clears a payment (08 §I), so forcing such an order back would leave the order
  // and its payment record disagreeing (ADR-011 item 4).
  if (FORCE_STATUS_REFUSED_SOURCES.includes(from)) throw new InvalidTransitionError("order", from, to, "force_status");
}

/**
 * Targets force status refuses: `on_hold` (use AORD-06 so `on_hold_from_status` is set) and the clearance statuses
 * `payment_cleared` / `completed` (security M4 L-3; M5 D4 keeps the refusal: Finance clearance is the only path).
 */
export const FORCE_STATUS_REFUSED_TARGETS: readonly OrderStatus[] = ["on_hold", "payment_cleared", "completed"];
/** Sources force status refuses (ADR-011 item 4, C5-4): an order that reached clearance never moves by force. */
export const FORCE_STATUS_REFUSED_SOURCES: readonly OrderStatus[] = ["payment_cleared", "completed"];

/** The statuses Operations may choose for force status (AORD-04) from `from`. */
export const forceStatusTargets = (from: OrderStatus): OrderStatus[] =>
  FORCE_STATUS_REFUSED_SOURCES.includes(from)
    ? []
    : ORDER_STATUSES.filter((s) => s !== from && !FORCE_STATUS_REFUSED_TARGETS.includes(s));

// ---- Inquiry --------------------------------------------------------------------------------------------
export const INQUIRY_STATUSES = [
  "sent",
  "awaiting_supplier",
  "replied",
  "quoted",
  "closed",
  "converted_rfq",
  "converted_order",
] as const;
export type InquiryStatus = (typeof INQUIRY_STATUSES)[number];
export const INQUIRY_OPEN = ["sent", "awaiting_supplier", "replied", "quoted"] as const satisfies readonly InquiryStatus[];
// docs/WORKFLOWS.md "Inquiry". Messages, internal notes, assignment and Request quotation change no status (ADR-008
// item 2); a supplier reply on replied/quoted leaves the status unchanged (ADR-008 item 3).
export const inquiryMachine = machine<InquiryStatus>(
  "inquiry",
  INQUIRY_STATUSES,
  ["sent"],
  ["closed", "converted_rfq", "converted_order"],
  [
    // BR-INQ-13 (proposed, B-05): supplier opens the thread (SINQ-05 read receipt POST, never a GET).
    ["sent", "awaiting_supplier", "supplier_opened", ["system"], "FF_INQUIRY_STATUS_AUTOMATION"],
    [["sent", "awaiting_supplier"], "replied", "supplier_reply", ["supplier.inquiries.write"]],
    // BR-INQ-13 (proposed, B-05): a buyer message on a replied inquiry; off → status unchanged.
    ["replied", "awaiting_supplier", "buyer_message", ["buyer.inquiries.write"], "FF_INQUIRY_STATUS_AUTOMATION"],
    [["sent", "awaiting_supplier", "replied"], "quoted", "quotation_sent", ["supplier.quotations.write"]],
    [INQUIRY_OPEN, "converted_rfq", "convert_to_rfq", ["buyer.inquiries.write"]],
    // BR-INQ-07: supplier "Convert to order" (SINQ-08, M4).
    [INQUIRY_OPEN, "converted_order", "convert_to_order", ["supplier.inquiries.write"]],
    // B-05 (proposed): an order created from the inquiry's quotation (accept, ADR-008 item 4.5).
    ["quoted", "converted_order", "quotation_accepted", ["system"], "FF_INQUIRY_STATUS_AUTOMATION"],
    [INQUIRY_OPEN, "closed", "close", ["buyer.inquiries.write", "supplier.inquiries.write"]],
    // BR-ADM-16 (proposed, B-70): staff Close of a held inquiry (ATRD-14).
    [INQUIRY_OPEN, "closed", "close_held", ["admin.trade.manage"], "FF_TRADE_HOLD"],
    // BR-INQ-18 (proposed, B-94; T4-43): the Draft a Convert to order (SINQ-08) created was deleted (ORD-04) or
    // cancelled (ORD-07 / AORD-08) → the inquiry returns to the open status it had before the conversion. One row per
    // open status; the service picks the one the conversion's audit row names. Off → `converted_order` stays terminal.
    ...INQUIRY_OPEN.map((to) => ["converted_order", to, "draft_ended", ["system"], "FF_INQUIRY_REOPEN_ON_DRAFT_END"] as const),
  ],
);

// ---- RFQ ------------------------------------------------------------------------------------------------
export const RFQ_STATUSES = [
  "draft",
  "published",
  "quotes_received",
  "shortlisted",
  "awarded",
  "closed",
  "expired",
  "cancelled",
  "removed",
] as const;
export type RfqStatus = (typeof RFQ_STATUSES)[number];
export const RFQ_LIVE = ["published", "quotes_received", "shortlisted"] as const satisfies readonly RfqStatus[];
// docs/WORKFLOWS.md "RFQ". Edits and deadline extension change no status (ADR-008 item 2).
export const rfqMachine = machine<RfqStatus>(
  "rfq",
  RFQ_STATUSES,
  ["draft"],
  ["closed", "expired", "cancelled", "removed"],
  [
    ["draft", "published", "publish", ["buyer.rfqs.write"]],
    ["published", "quotes_received", "first_quotation", ["system"]],
    ["quotes_received", "shortlisted", "shortlist", ["buyer.quotations.respond"]],
    // BR-QT-12 (proposed, B-74): the last shortlist removed; off → shortlist is one-way.
    ["shortlisted", "quotes_received", "unshortlist", ["buyer.quotations.respond"], "FF_QUOTATION_REASON_CODES"],
    [["quotes_received", "shortlisted"], "awarded", "award", ["buyer.quotations.accept"]],
    ["awarded", "closed", "close", ["buyer.rfqs.write"]],
    // BR-RFQ-12 (proposed, B-07): closed by the system when the order is Accepted (trigger in M4).
    ["awarded", "closed", "order_accepted", ["system"], "FF_RFQ_CLOSE_RULES"],
    [RFQ_LIVE, "cancelled", "cancel", ["buyer.rfqs.write"]],
    // BR-RFQ-12 (proposed, B-07): Close before award; off → RFQ-08 on a live RFQ is 409 and the buyer uses Cancel.
    [RFQ_LIVE, "cancelled", "close_before_award", ["buyer.rfqs.write"], "FF_RFQ_CLOSE_RULES"],
    [RFQ_LIVE, "expired", "expire", ["system"]],
    [RFQ_LIVE, "removed", "remove", ["admin.trade.manage"]],
  ],
);

// ---- Quotation (fixed by CLAUDE.md) ---------------------------------------------------------------------
export const QUOTATION_STATUSES = [
  "draft",
  "submitted",
  "revision_requested",
  "revised",
  "accepted",
  "rejected",
  "not_selected",
  "expired",
  "withdrawn",
] as const;
export type QuotationStatus = (typeof QUOTATION_STATUSES)[number];
export const QUOTATION_OPEN = ["submitted", "revision_requested", "revised"] as const satisfies readonly QuotationStatus[];
const QT_OPEN = QUOTATION_OPEN;
// docs/WORKFLOWS.md "Quotation". Shortlisting is a flag on the row, not a status (ADR-008 item 3).
export const quotationMachine = machine<QuotationStatus>(
  "quotation",
  QUOTATION_STATUSES,
  ["draft"],
  ["accepted", "rejected", "not_selected", "expired", "withdrawn"],
  [
    ["draft", "submitted", "submit", ["supplier.quotations.write"]],
    [["submitted", "revised"], "revision_requested", "request_revision", ["buyer.quotations.respond"]],
    ["revision_requested", "revised", "submit_revision", ["supplier.quotations.write"]],
    [["submitted", "revised"], "accepted", "accept", ["buyer.quotations.accept"]],
    // BR-RFQ-08: another quotation on the same RFQ accepted (RFQ quotations only, ADR-008 item 4.4).
    [QT_OPEN, "not_selected", "other_accepted", ["system"]],
    // BR-RFQ-12 (proposed, B-07): the RFQ was Cancelled, Expired or Removed.
    [QT_OPEN, "not_selected", "rfq_ended", ["system"], "FF_RFQ_CLOSE_RULES"],
    [QT_OPEN, "rejected", "reject", ["buyer.quotations.respond"]],
    [["submitted", "revised"], "withdrawn", "withdraw", ["supplier.quotations.write"]],
    // BR-SUP-03: every open RFQ quotation of a suspended supplier (ADR-008 item 2 fix: all three open statuses).
    [QT_OPEN, "withdrawn", "supplier_suspended", ["system"]],
    [QT_OPEN, "expired", "expire", ["system"]],
  ],
);

// ---- Effective (time-based) status, ADR-008 item 6 ----------------------------------------------------------------
/** `YYYY-MM-DD` of an instant in UTC. */
function utcDate(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/**
 * BR-QT-13 (proposed default, B-77): a quotation is valid through the end of its `valid_until` date in UTC and expired
 * from 00:00 UTC the next day (`valid_until < UTC date(at)`). `validUntil` is the DATE column (Prisma gives midnight
 * UTC); null means no validity set yet (drafts).
 */
export function isQuotationPastValidity(validUntil: Date | null, at: Date): boolean {
  return validUntil !== null && utcDate(validUntil) < utcDate(at);
}

/** An open quotation past its validity counts as `expired` before CRON-02 writes it (ADR-008 item 6, BR-QT-03). */
export function effectiveQuotationStatus(
  status: QuotationStatus,
  validUntil: Date | null,
  at: Date,
): QuotationStatus {
  return (QUOTATION_OPEN as readonly string[]).includes(status) && isQuotationPastValidity(validUntil, at)
    ? "expired"
    : status;
}

/** A live RFQ whose deadline is at or before `at` counts as `expired` before CRON-03 writes it (BR-RFQ-05). */
export function effectiveRfqStatus(status: RfqStatus, deadline: Date | null, at: Date): RfqStatus {
  return (RFQ_LIVE as readonly string[]).includes(status) && deadline !== null && deadline.getTime() <= at.getTime()
    ? "expired"
    : status;
}

// ---- Product moderation ---------------------------------------------------------------------------------
export const PRODUCT_STATUSES = [
  "draft",
  "pending_review",
  "approved",
  "rejected",
  "changes_requested",
  "archived",
] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];
export const productMachine = machine<ProductStatus>(
  "product",
  PRODUCT_STATUSES,
  ["draft"],
  [],
  [
    [["draft", "rejected", "changes_requested"], "pending_review", "submit", ["supplier.products.write"]],
    ["pending_review", "approved", "approve", ["admin.moderation.decide"]],
    ["pending_review", "rejected", "reject", ["admin.moderation.decide"]],
    ["pending_review", "changes_requested", "request_changes", ["admin.moderation.decide"]],
    [["draft", "approved", "rejected", "changes_requested"], "archived", "archive", ["supplier.products.manage"]],
    ["archived", "draft", "unarchive", ["supplier.products.manage"]],
    // BR-PRD-14 (proposed, FF_PRODUCT_LIFECYCLE_EXT, B-39): only while the flag is on, and only when the product was
    // archived from Approved and its category is still active (checked by PRD-07).
    ["archived", "approved", "unarchive_live", ["supplier.products.manage"]],
    // D-10 (FF_MODERATION_APPEALS, BR-PRD-19): "Appeal submitted" puts a rejected product back in the queue.
    ["rejected", "pending_review", "appeal", ["supplier.products.write"]],
  ],
);

// ---- Product revision (BR-PRD-03, spec 08 §F "Approved | Edit → submit") -------------------------------------
// One open revision per approved product (draft / pending_review / rejected / changes_requested); `approved` closes
// it (snapshot applied to the live product). Editing a rejected or changes-requested revision reopens it as draft.
// Editing a pending_review revision is not a status change (BR-PRD-20, FF_PRODUCT_REVISION_REPLACE).
export const PRODUCT_REVISION_STATUSES = [
  "draft",
  "pending_review",
  "approved",
  "rejected",
  "changes_requested",
] as const;
export type ProductRevisionStatus = (typeof PRODUCT_REVISION_STATUSES)[number];
export const productRevisionMachine = machine<ProductRevisionStatus>(
  "product_revision",
  PRODUCT_REVISION_STATUSES,
  ["draft"],
  ["approved"],
  [
    [["draft", "rejected", "changes_requested"], "pending_review", "submit", ["supplier.products.write"]],
    [["rejected", "changes_requested"], "draft", "edit", ["supplier.products.write"]],
    ["pending_review", "approved", "approve", ["admin.moderation.decide"]],
    ["pending_review", "rejected", "reject", ["admin.moderation.decide"]],
    ["pending_review", "changes_requested", "request_changes", ["admin.moderation.decide"]],
  ],
);

// ---- Moderation appeal (WF-043, D-10 FF_MODERATION_APPEALS, BR-PRD-19) ------------------------------------------
// DB values; the API shows submitted / rejected / approved as open / upheld / overturned.
export const APPEAL_STATUS_VALUES = ["submitted", "approved", "rejected"] as const;
export type AppealStatusValue = (typeof APPEAL_STATUS_VALUES)[number];
export const moderationAppealMachine = machine<AppealStatusValue>(
  "moderation_appeal",
  APPEAL_STATUS_VALUES,
  ["submitted"],
  ["approved", "rejected"],
  [
    ["submitted", "approved", "overturn", ["admin.moderation.decide"]],
    ["submitted", "rejected", "uphold", ["admin.moderation.decide"]],
  ],
);

// ---- Rule-flag hit (D-09, BR-PRD-12; FLAG-06) ------------------------------------------------------------------
export const FLAG_HIT_STATUSES = ["open", "dismissed", "actioned"] as const;
export type FlagHitStatus = (typeof FLAG_HIT_STATUSES)[number];
export const flagHitMachine = machine<FlagHitStatus>(
  "flag_hit",
  FLAG_HIT_STATUSES,
  ["open"],
  ["dismissed", "actioned"],
  [
    ["open", "dismissed", "dismiss", ["admin.moderation.decide", "admin.verification.review"]],
    ["open", "actioned", "action", ["admin.moderation.decide", "admin.verification.review"]],
  ],
);

// ---- Product CSV import (WF-042, D-10 FF_PRODUCT_CSV_IMPORT, BR-PRD-18) --------------------------------------
// PRD-12 validates synchronously, so a row is created as `validated` or `failed`; PRD-14 commits a validated import.
export const PRODUCT_IMPORT_STATUSES = [
  "validating",
  "validated",
  "importing",
  "completed",
  "failed",
  "cancelled",
] as const;
export type ProductImportStatusValue = (typeof PRODUCT_IMPORT_STATUSES)[number];
export const productImportMachine = machine<ProductImportStatusValue>(
  "product_import",
  PRODUCT_IMPORT_STATUSES,
  ["validating", "validated", "failed"],
  ["completed", "failed", "cancelled"],
  [
    ["validating", "validated", "validate", ["system"]],
    ["validating", "failed", "fail", ["system"]],
    ["validated", "completed", "commit", ["supplier.products.manage"]],
  ],
);

// ---- Category (spec 06 §7, BR-CAT-01; Active / Archived) ------------------------------------------------------
export const CATEGORY_STATUS_VALUES = ["active", "archived"] as const;
export type CategoryStatusValue = (typeof CATEGORY_STATUS_VALUES)[number];
export const categoryMachine = machine<CategoryStatusValue>(
  "category",
  CATEGORY_STATUS_VALUES,
  ["active"],
  [],
  [
    // BR-CAT-07 (proposed, strictest reading): archive or merge into another category; no unarchive in V1.
    ["active", "archived", "archive", ["admin.categories.manage"]],
    ["active", "archived", "merge", ["admin.categories.manage"]],
  ],
);

// ---- Team / staff invitation (spec 05 §13, 06 §14; BR-ACC-06 proposed default B-29) ----------------------------
// `expired` is also reported for a `pending` row past expires_at (effectiveInvitationStatus); resend renews it.
export const INVITATION_STATUS_VALUES = ["pending", "accepted", "revoked", "expired"] as const;
export type InvitationStatusValue = (typeof INVITATION_STATUS_VALUES)[number];
export const invitationMachine = machine<InvitationStatusValue>(
  "invitation",
  INVITATION_STATUS_VALUES,
  ["pending"],
  ["accepted", "revoked"],
  [
    ["pending", "accepted", "accept", ["self"]],
    ["pending", "revoked", "revoke", ["supplier.team.manage", "buyer.team.manage", "admin.staff.manage"]],
    ["pending", "expired", "expire", ["system"]],
    ["expired", "pending", "resend", ["supplier.team.manage", "buyer.team.manage", "admin.staff.manage"]],
  ],
);

/** A pending invitation past its expiry counts as expired (no job needs to run first). */
export function effectiveInvitationStatus(
  status: InvitationStatusValue,
  expiresAt: Date,
  at: Date,
): InvitationStatusValue {
  return status === "pending" && expiresAt.getTime() <= at.getTime() ? "expired" : status;
}

// ---- Verification case and documents --------------------------------------------------------------------
export const VERIFICATION_STATUSES = [
  "not_started",
  "submitted",
  "in_review",
  "info_requested",
  "resubmitted",
  "approved",
  "rejected",
  "escalated",
] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];
export const verificationCaseMachine = machine<VerificationStatus>(
  "verification_case",
  VERIFICATION_STATUSES,
  ["not_started"],
  ["rejected"],
  [
    ["not_started", "submitted", "submit", ["supplier.verification.submit"]],
    [["submitted", "resubmitted"], "in_review", "start_review", ["admin.verification.review"]],
    ["in_review", "info_requested", "request_info", ["admin.verification.review"]],
    [
      "info_requested",
      "resubmitted",
      "resubmit",
      ["supplier.verification.submit", "supplier.verification.documents.write"],
    ],
    ["in_review", "approved", "approve", ["admin.verification.review"]],
    ["in_review", "rejected", "reject", ["admin.verification.review"]],
    [["in_review", "info_requested"], "escalated", "escalate", ["admin.verification.review"]],
    ["escalated", "approved", "approve", ["admin.verification.review"]],
    ["escalated", "rejected", "reject", ["admin.verification.review"]],
    ["approved", "in_review", "legal_field_changed", ["supplier.company.legal.manage"]],
    // Review M1 R1 (BR-VER-08): a verified company whose latest case is not Approved (ASUP-05 manual level, or a
    // rejected re-review) sends held legal changes to review on an unsubmitted / new case.
    ["not_started", "in_review", "legal_field_changed", ["supplier.company.legal.manage"]],
    // Review M1 R1 (BR-VER-25, proposed, FF_VERIFICATION_REREVIEW_RESTORE, B-56): rejecting a legal-field re-review of an
    // approved case returns it to Approved; the held changes are discarded and the level is unchanged.
    [["in_review", "escalated"], "approved", "reject_re_review", ["admin.verification.review"]],
  ],
);

export const DOCUMENT_STATUSES = [
  "not_uploaded",
  "pending_review",
  "approved",
  "rejected",
  "info_requested",
  "expiring",
  "expired",
] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];
export const documentMachine = machine<DocumentStatus>(
  "document",
  DOCUMENT_STATUSES,
  ["not_uploaded", "pending_review"],
  [],
  [
    [
      ["not_uploaded", "rejected", "info_requested", "expiring", "expired"],
      "pending_review",
      "upload",
      ["supplier.verification.documents.write"],
    ],
    ["pending_review", "approved", "approve", ["admin.verification.review"]],
    ["pending_review", "rejected", "reject", ["admin.verification.review"]],
    ["pending_review", "info_requested", "request_info", ["admin.verification.review"]],
    ["approved", "expiring", "expiry_near", ["system"]],
    [["approved", "expiring"], "expired", "expire", ["system"]],
  ],
);

// ---- User account status --------------------------------------------------------------------------------
export const USER_STATUSES = ["pending_email", "active", "suspended", "deactivated"] as const;
export type UserStatus = (typeof USER_STATUSES)[number];
export const userStatusMachine = machine<UserStatus>(
  "user",
  USER_STATUSES,
  ["pending_email"],
  [],
  [
    ["pending_email", "active", "verify_email", ["self"]],
    ["active", "suspended", "suspend", ["admin.users.suspend", "admin.suppliers.decide"]],
    ["suspended", "active", "reactivate", ["admin.users.suspend", "admin.suppliers.decide"]],
    // AUSR-10 / AUSR-04 (06 §14, BR-ADM-13): staff accounts only; a deactivated staff account is reactivated by a
    // Super Admin (admin.staff.manage).
    [["active", "suspended"], "deactivated", "deactivate", ["admin.staff.manage"]],
    ["deactivated", "active", "reactivate", ["admin.staff.manage"]],
  ],
);

// ---- Supplier company status ----------------------------------------------------------------------------
export const SUPPLIER_STATUSES = ["pending", "active", "suspended"] as const;
export type SupplierStatus = (typeof SUPPLIER_STATUSES)[number];
export const supplierStatusMachine = machine<SupplierStatus>(
  "supplier",
  SUPPLIER_STATUSES,
  ["pending"],
  [],
  [
    ["pending", "active", "approve", ["admin.verification.review", "admin.suppliers.decide"]],
    [["pending", "active"], "suspended", "suspend", ["admin.suppliers.decide"]],
    ["suspended", "active", "reactivate", ["admin.suppliers.decide"]],
  ],
);

// ---- Shipment -------------------------------------------------------------------------------------------
export const SHIPMENT_STATUSES = [
  "preparing",
  "ready",
  "booked",
  "picked_up",
  "at_origin_port",
  "departed",
  "in_transit",
  "arrived",
  "customs_cleared",
  "out_for_delivery",
  "delivered",
] as const;
export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];
const SHP_W = ["supplier.shipments.write"];
const SHP_WA = ["supplier.shipments.write", "admin.shipments.manage"];
// ADR-010 item 2 (S1, CTO D4): SSHP-02 creates every M4 shipment in `ready`; `preparing` and `preparing → ready` stay
// for later use and no M4 endpoint reaches them. `deliver` also lists `system`: the buyer's confirmation from In
// Transit (ORD-08) delivers the shipment with the system actor (CTO D2).
export const shipmentMachine = machine<ShipmentStatus>(
  "shipment",
  SHIPMENT_STATUSES,
  ["preparing", "ready"],
  ["delivered"],
  [
    ["preparing", "ready", "mark_ready", SHP_W],
    ["ready", "booked", "book", SHP_W],
    [["booked", "ready"], "picked_up", "pick_up", SHP_W],
    ["picked_up", "at_origin_port", "at_origin_port", SHP_W],
    [["picked_up", "at_origin_port"], "departed", "depart", SHP_W],
    ["departed", "in_transit", "in_transit", SHP_WA],
    ["in_transit", "arrived", "arrive", SHP_WA],
    [["in_transit", "arrived"], "customs_cleared", "customs_cleared", SHP_WA],
    [["in_transit", "arrived", "customs_cleared"], "out_for_delivery", "out_for_delivery", SHP_WA],
    [
      [
        "preparing",
        "ready",
        "booked",
        "picked_up",
        "at_origin_port",
        "departed",
        "in_transit",
        "arrived",
        "customs_cleared",
        "out_for_delivery",
      ],
      "delivered",
      "deliver",
      [...SHP_WA, "system"],
    ],
  ],
);

// ---- Order payment (D-24 tracking only) -----------------------------------------------------------------
export const PAYMENT_STATUSES = [
  "awaiting",
  "received",
  "pending_clearance",
  "cleared",
  "settled",
  "on_hold",
  "refunded",
  "partially_refunded",
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];
const PAY_POST_RECEIPT = ["received", "pending_clearance", "cleared", "settled", "on_hold"] as const;
/** The statuses a payment may be held from (and released back to): ADR-011 item 3, CTO D3. */
export const PAYMENT_HOLDABLE = ["received", "pending_clearance"] as const satisfies readonly PaymentStatus[];
// ADR-011 items 3 and 4 (scope §5 M5): hold and release carry their source in `payments.hold_source` (`finance` for
// PAY-06/07, `dispute` for DSP-01/02 and the dispute resolve / close path, actor `system`); release ALWAYS returns to the
// stored `on_hold_from_status`, never to a client target (the service picks the row). Clear (PAY-05) also requires the
// clearance predicate (`clearanceState`, ./clearance.ts) under the lock. Settlement Paid (STL-05) moves `cleared →
// settled` with the system actor.
export const paymentMachine = machine<PaymentStatus>(
  "payment",
  PAYMENT_STATUSES,
  ["awaiting"],
  ["refunded"],
  [
    ["awaiting", "received", "record_receipt", ["admin.finance.clear"]],
    // BR-PAY-03 / CTO D1 (P1): delivery confirmation moves the tracking record to Pending Clearance from Awaiting or
    // Received. B-13 (FF_PAYMENT_INSTALMENTS, approved D-31) requires full receipt first: with it on, only Received
    // moves (on delivery confirmation, or on the last full receipt of an order whose delivery is already confirmed).
    ["awaiting", "pending_clearance", "delivery_confirmed", ["system"], { unlessFlag: "FF_PAYMENT_INSTALMENTS" }],
    ["received", "pending_clearance", "delivery_confirmed", ["system"]],
    ["pending_clearance", "cleared", "clear", ["admin.finance.clear"]],
    // BR-PAY-09 (proposed, B-14): CRON-06 automatic clearance, system actor, only while FF_AUTO_CLEAR is on (T5-13).
    ["pending_clearance", "cleared", "clear", ["system"], "FF_AUTO_CLEAR"],
    [["pending_clearance", "received"], "on_hold", "hold", ["admin.finance.clear", "system"]],
    ["on_hold", "received", "release", ["admin.finance.clear", "system"]],
    ["on_hold", "pending_clearance", "release", ["admin.finance.clear", "system"]],
    ["cleared", "settled", "settlement_paid", ["system"]],
    [PAY_POST_RECEIPT, "refunded", "record_refund", ["admin.finance.refund_record"]],
    [PAY_POST_RECEIPT, "partially_refunded", "record_partial_refund", ["admin.finance.refund_record"]],
    // BR-PAY-12 (approved D-31, B-97; FF_REFUND_OUTCOMES): the remainder of a partial refund (amount − refunded) goes
    // back to the normal path in the same transaction: the status it had before the refund (a held payment returns to
    // its stored prior status; the refund ends the hold), then clears and settles as usual.
    ["partially_refunded", "received", "resume_after_refund", ["system"], "FF_REFUND_OUTCOMES"],
    ["partially_refunded", "pending_clearance", "resume_after_refund", ["system"], "FF_REFUND_OUTCOMES"],
    ["partially_refunded", "cleared", "resume_after_refund", ["system"], "FF_REFUND_OUTCOMES"],
    ["partially_refunded", "settled", "resume_after_refund", ["system"], "FF_REFUND_OUTCOMES"],
  ],
);

// ---- Settlement -----------------------------------------------------------------------------------------
export const SETTLEMENT_STATUSES = ["scheduled", "processing", "paid", "failed"] as const;
export type SettlementStatus = (typeof SETTLEMENT_STATUSES)[number];
// ADR-011 item 5 (scope §5 M7, B-15): `approve` is the one status row. Above the two-person threshold
// (`SETTLEMENT_SECOND_APPROVAL_THRESHOLD_USD_MINOR`, net USD, strictly greater; frozen at creation) the FIRST approval
// is a guarded non-status update (`first_approved_by_id`, audit `settlement.first_approved`) and only the second, by a
// different `admin.finance.settle` holder, moves Scheduled → Processing (409 `second_approver_required` otherwise).
export const settlementMachine = machine<SettlementStatus>(
  "settlement",
  SETTLEMENT_STATUSES,
  ["scheduled"],
  ["paid"],
  [
    ["scheduled", "processing", "approve", ["admin.finance.settle"]],
    ["processing", "paid", "mark_paid", ["admin.finance.settle"]],
    ["processing", "failed", "mark_failed", ["admin.finance.settle"]],
    ["failed", "processing", "retry", ["admin.finance.settle"]],
  ],
);

/** BR-FIN-04 / B-15 (ADR-011 item 5): a settlement whose net USD minor amount is ABOVE this needs two approvals. */
export const SETTLEMENT_SECOND_APPROVAL_THRESHOLD_USD_MINOR = 5_000_000n;
/** Whether a settlement of `netUsdMinor` needs a second Finance approval (strictly greater than $50,000.00). */
export const requiresSecondApproval = (netUsdMinor: bigint | number): boolean =>
  BigInt(netUsdMinor) > SETTLEMENT_SECOND_APPROVAL_THRESHOLD_USD_MINOR;

// ---- Dispute (fixed by CLAUDE.md) -----------------------------------------------------------------------
export const DISPUTE_STATUSES = ["open", "investigating", "waiting_info", "resolved", "closed"] as const;
export type DisputeStatus = (typeof DISPUTE_STATUSES)[number];
/** Open / Investigating / Waiting for Information: the statuses that count as an open dispute (CTO D7, BR-PAY-04). */
export const DISPUTE_OPEN_STATUSES = ["open", "investigating", "waiting_info"] as const satisfies readonly DisputeStatus[];
// ADR-011 item 8 (scope §5 M1–M4): staff resume (ADSP-06) is approved; a party reply moving Waiting for Information →
// Investigating is B-31 (proposed), so it is a separate row `party_resume` behind FF_DISPUTE_PARTY_RESUME (off: a party
// reply leaves the status unchanged). Appeal (DSP-09/10) is B-31 behind FF_DISPUTE_APPEAL. Staff close of a Resolved
// dispute is kept beside CRON-08's 7-day close (M3). Escalation is a guarded non-status update (M4, `dispute.escalated`).
export const disputeMachine = machine<DisputeStatus>(
  "dispute",
  DISPUTE_STATUSES,
  ["open"],
  ["closed"],
  [
    ["open", "investigating", "start_investigation", ["admin.disputes.manage"]],
    ["investigating", "waiting_info", "request_info", ["admin.disputes.manage"]],
    ["waiting_info", "investigating", "resume", ["admin.disputes.manage"]],
    [
      "waiting_info",
      "investigating",
      "party_resume",
      ["buyer.disputes.manage", "supplier.disputes.respond"],
      "FF_DISPUTE_PARTY_RESUME",
    ],
    [["investigating", "waiting_info"], "resolved", "resolve", ["admin.disputes.manage"]],
    ["resolved", "closed", "close", ["system", "admin.disputes.manage"]],
    ["resolved", "investigating", "appeal", ["buyer.disputes.manage", "supplier.disputes.respond"], "FF_DISPUTE_APPEAL"],
  ],
);

// ---- Support ticket (fixed by CLAUDE.md) ----------------------------------------------------------------
export const TICKET_STATUSES = ["open", "assigned", "pending", "resolved", "closed"] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];
export const ticketMachine = machine<TicketStatus>(
  "ticket",
  TICKET_STATUSES,
  ["open"],
  [],
  [
    ["open", "assigned", "assign", ["support.tickets.manage"]],
    // B-30 update (approved D-31): back to the queue. Support managers (TKT-17) and the escalation rule action
    // "reassign" (CRON-07, system) clear the assignee; the statuses stay the five fixed ones.
    ["assigned", "open", "unassign", ["support.tickets.manage", "system"]],
    ["assigned", "pending", "set_pending", ["support.tickets.work"]],
    ["pending", "assigned", "resume", ["support.tickets.work", "system"]],
    [["assigned", "pending"], "resolved", "resolve", ["support.tickets.work"]],
    ["resolved", "assigned", "customer_reply", ["system"]],
    ["resolved", "closed", "auto_close", ["system"]],
    [["resolved", "closed"], "assigned", "reopen", ["support.tickets.own", "support.tickets.manage"]],
    [["open", "assigned", "pending"], "closed", "close", ["support.tickets.manage"]],
    // Scope §5 M9 (BR-TKT-04): merge closes the source ticket as a Duplicate (`resolution_type = duplicate`,
    // `merged_into_id`), both tickets locked in ascending id. Its own row so the audit name is `ticket.merged`.
    [["open", "assigned", "pending"], "closed", "merge", ["support.tickets.manage"]],
  ],
);
// ADR-011 item 8 (scope §5 M8): `resume` by `system` on a requester reply (B-30 default, BR-TKT-13) is kept.

export const MACHINES = {
  order: orderMachine,
  inquiry: inquiryMachine,
  rfq: rfqMachine,
  quotation: quotationMachine,
  product: productMachine,
  product_revision: productRevisionMachine,
  moderation_appeal: moderationAppealMachine,
  flag_hit: flagHitMachine,
  product_import: productImportMachine,
  verification_case: verificationCaseMachine,
  document: documentMachine,
  user: userStatusMachine,
  supplier: supplierStatusMachine,
  shipment: shipmentMachine,
  payment: paymentMachine,
  settlement: settlementMachine,
  dispute: disputeMachine,
  ticket: ticketMachine,
  category: categoryMachine,
  invitation: invitationMachine,
} as const;

/** Thrown for an illegal transition; the HTTP layer maps it to 409 `invalid_state_transition`. */
export class InvalidTransitionError extends Error {
  readonly reason = "invalid_state_transition";
  constructor(
    readonly machine: string,
    readonly from: string,
    readonly to: string,
    readonly attemptedAction?: string,
    /** ADR-008 item 6: the status time already gave the record (e.g. `expired`) before a job wrote it. */
    readonly effectiveStatus?: string,
  ) {
    super(
      `${machine}: cannot move from ${effectiveStatus ?? from} to ${to}${attemptedAction ? ` (${attemptedAction})` : ""}`,
    );
    this.name = "InvalidTransitionError";
  }
}

/** True when the row is usable with these flags (an unflagged row always is; `unlessFlag` rows only while it is off). */
export function rowEnabled(t: Transition<string>, flags?: MachineFlags): boolean {
  return (!t.flag || flags?.[t.flag] === true) && (!t.unlessFlag || flags?.[t.unlessFlag] !== true);
}

export function findTransition<S extends string>(
  m: StatusMachine<S>,
  from: S,
  to: S,
  action?: string,
  flags?: MachineFlags,
): Transition<S> | undefined {
  return m.transitions.find(
    (t) =>
      t.from === from &&
      t.to === to &&
      (action === undefined || t.action === action) &&
      rowEnabled(t, flags),
  );
}

export function canTransition<S extends string>(
  m: StatusMachine<S>,
  from: S,
  to: S,
  action?: string,
  flags?: MachineFlags,
): boolean {
  return !!findTransition(m, from, to, action, flags);
}

/** Returns the transition or throws InvalidTransitionError (→ 409). Flagged rows count only with their flag on. */
export function assertTransition<S extends string>(
  m: StatusMachine<S>,
  from: S,
  to: S,
  action?: string,
  flags?: MachineFlags,
): Transition<S> {
  const t = findTransition(m, from, to, action, flags);
  if (!t) throw new InvalidTransitionError(m.name, from, to, action);
  return t;
}

/** Statuses reachable in one step (for "available actions" UIs); flagged rows only with their flag on. */
export function nextStatuses<S extends string>(m: StatusMachine<S>, from: S, flags?: MachineFlags): S[] {
  return [...new Set(m.transitions.filter((t) => t.from === from && rowEnabled(t, flags)).map((t) => t.to))];
}

/**
 * Thrown when a legal move is attempted by an actor its machine row does not list (ADR-010 item 2, CTO D2). The HTTP
 * layer maps it to 403 `forbidden`; nothing is written.
 */
export class TransitionActorError extends Error {
  readonly reason = "forbidden";
  constructor(
    readonly machine: string,
    readonly from: string,
    readonly to: string,
    readonly attemptedAction: string,
    readonly actor: string,
  ) {
    super(`${machine}: ${actor} may not ${attemptedAction} (${from} → ${to})`);
    this.name = "TransitionActorError";
  }
}

/**
 * `assertTransition` plus the actor check: the row (from, to, action) must exist and be enabled with these flags
 * (else InvalidTransitionError → 409), and `actor` (the permission key the endpoint checked, or `system`) must be one of
 * its actors (else TransitionActorError → 403).
 */
export function assertTransitionBy<S extends string>(
  m: StatusMachine<S>,
  from: S,
  to: S,
  action: string,
  actor: string,
  flags?: MachineFlags,
): Transition<S> {
  const t = assertTransition(m, from, to, action, flags);
  if (t.actors.includes(actor)) return t;
  // A flagged row may add an actor to an existing move (e.g. `system` on `clear` behind FF_AUTO_CLEAR): any enabled
  // row with the same (from, to, action) that lists the actor makes the move legal for it.
  const alt = m.transitions.find(
    (r) => r.from === from && r.to === to && r.action === action && rowEnabled(r, flags) && r.actors.includes(actor),
  );
  if (!alt) throw new TransitionActorError(m.name, from, to, action, actor);
  return alt;
}

// ---- Orders and shipments: lifecycle, BR-ORD-13 mapping and deadlines (ADR-010 items 2, 4 and 6) ---------------------
/** The ten lifecycle statuses in CLAUDE.md order (side states `cancelled`, `rejected`, `on_hold` excluded). */
export const ORDER_LIFECYCLE = [
  "draft",
  "pending_supplier_acceptance",
  "accepted",
  "processing",
  "ready_for_shipment",
  "shipped",
  "in_transit",
  "delivered",
  "payment_cleared",
  "completed",
] as const satisfies readonly OrderStatus[];
export type OrderLifecycleStatus = (typeof ORDER_LIFECYCLE)[number];
export const ORDER_SIDE_STATES = ["cancelled", "rejected", "on_hold"] as const satisfies readonly OrderStatus[];

/** Position of a status in ORDER_LIFECYCLE; -1 for a side state. */
export function orderLifecycleIndex(s: OrderStatus): number {
  return (ORDER_LIFECYCLE as readonly string[]).indexOf(s);
}

/**
 * BR-ORD-13 (scope §5 S2): the order status a shipment status implies. Ready ↔ Ready for Shipment; Picked Up / At
 * Origin Port / Departed ↔ Shipped; In Transit / Arrived / Customs Cleared / Out for Delivery ↔ In Transit; Delivered ↔
 * Delivered. `preparing` and `booked` have no order counterpart (null: the order stays where it is).
 */
export function orderStatusForShipment(s: ShipmentStatus): OrderStatus | null {
  switch (s) {
    case "preparing":
    case "booked":
      return null;
    case "ready":
      return "ready_for_shipment";
    case "picked_up":
    case "at_origin_port":
    case "departed":
      return "shipped";
    case "in_transit":
    case "arrived":
    case "customs_cleared":
    case "out_for_delivery":
      return "in_transit";
    case "delivered":
      return "delivered";
  }
}

/**
 * BR-SHP-12 (B-87, approved D-31; several shipments per order with FF_MULTI_SHIPMENT): the order status the order's
 * shipments imply together = the LEAST advanced one, so the order is Shipped only when every shipment is at least
 * Picked Up and Delivered only when every shipment is Delivered. A shipment without an order counterpart (`preparing`,
 * `booked`) holds the order at Ready for Shipment while another shipment has moved on; when no shipment has a
 * counterpart the result is null (the order stays where it is). One shipment → exactly `orderStatusForShipment`.
 */
export function orderStatusForShipments(statuses: readonly ShipmentStatus[]): OrderStatus | null {
  const targets = statuses.map(orderStatusForShipment);
  if (targets.every((t) => t === null)) return null;
  let least: OrderStatus | null = null;
  for (const t of targets) {
    const s = t ?? "ready_for_shipment";
    if (least === null || orderLifecycleIndex(s) < orderLifecycleIndex(least)) least = s;
  }
  return least;
}

/** The order machine action that steps the order INTO each status a shipment can drive it to (ADR-010 item 4). */
export const ORDER_STEP_ACTIONS: Partial<Record<OrderStatus, string>> = {
  ready_for_shipment: "mark_ready",
  shipped: "ship",
  in_transit: "in_transit",
  delivered: "deliver",
};

/**
 * ADR-010 item 4 (S3, CTO D4): the statuses an order passes through to follow its shipment to `target`, in order and
 * including `target`. Empty when the target is null, equal, or behind the order (after a force status); null when the
 * order is in a side state (the caller answers 409 for the whole request).
 */
export function orderStepsTo(current: OrderStatus, target: OrderStatus | null): OrderStatus[] | null {
  if ((ORDER_SIDE_STATES as readonly string[]).includes(current)) return null;
  if (target === null) return [];
  const from = orderLifecycleIndex(current);
  const to = orderLifecycleIndex(target);
  if (to <= from) return [];
  return ORDER_LIFECYCLE.slice(from + 1, to + 1) as OrderStatus[];
}

/** CLAUDE.md automatic rules; constants while FF_EDITABLE_ORDER_RULES is off (B-16). */
export const ORDER_ACCEPTANCE_DAYS = 5;
export const ORDER_AUTO_CONFIRM_DAYS = 7;
export const ORDER_CLEARANCE_DAYS = 3;
const ORDER_DAY_MS = 86_400_000;
/** `at` plus whole days (timestamps; no day rounding, ADR-010 item 6). */
export const addOrderDays = (at: Date, days: number): Date => new Date(at.getTime() + days * ORDER_DAY_MS);

/**
 * ADR-010 item 6 (CTO D12): `cancelled` when the order waits for the supplier and its acceptance deadline is at or
 * before `at`; otherwise the stored status. Writes judge against this, so a late accept is 409 before CRON-04 runs.
 */
export function effectiveOrderStatus(status: OrderStatus, acceptanceDeadline: Date | null, at: Date): OrderStatus {
  return status === "pending_supplier_acceptance" && acceptanceDeadline !== null && acceptanceDeadline.getTime() <= at.getTime()
    ? "cancelled"
    : status;
}

/**
 * ADR-010 item 6: when CRON-05 may auto-confirm the order: the stored `auto_confirm_due_at` (set to `delivered_at` +
 * 7 d on entering Delivered; B-88 may move it later). Null when the order is not waiting for confirmation.
 */
export function autoConfirmDueAt(order: {
  status: OrderStatus;
  deliveryConfirmedAt: Date | null;
  autoConfirmDueAt: Date | null;
}): Date | null {
  return order.status === "delivered" && order.deliveryConfirmedAt === null ? order.autoConfirmDueAt : null;
}
