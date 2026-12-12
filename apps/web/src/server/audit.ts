// Audit helpers for M1 status changes (CLAUDE.md: every state change on a verification, product, category, ... writes
// an audit row). transition() is the ONLY way services change the status of these entities: it checks the move
// against the entity's status machine in @tenzen/shared (illegal → InvalidTransitionError → 409
// invalid_state_transition), then writes the audit row with the contract's x-audit-event name, in the caller's
// transaction so the change and its audit row commit or roll back together.
import { writeAudit, type AuditActor, type DbOrTx } from "@tenzen/db";
import {
  assertTransition,
  categoryMachine,
  inquiryMachine,
  orderMachine,
  paymentMachine,
  quotationMachine,
  shipmentMachine,
  rfqMachine,
  TRADE_AUDIT_ENTITY_TYPES,
  type INQUIRY_TRANSITION_AUDIT_EVENTS,
  type MachineFlags,
  type OrderAuditEvent,
  type UNREACHED_MACHINE_AUDIT_EVENTS,
  type QUOTATION_TRANSITION_AUDIT_EVENTS,
  type RFQ_TRANSITION_AUDIT_EVENTS,
  type DisputeAuditEvent,
  type FinanceAuditEvent,
  type SupportAuditEvent,
  disputeMachine,
  settlementMachine,
  documentMachine,
  flagHitMachine,
  invitationMachine,
  moderationAppealMachine,
  supplierStatusMachine,
  productImportMachine,
  ticketMachine,
  productMachine,
  productRevisionMachine,
  userStatusMachine,
  verificationCaseMachine,
  type StatusMachine,
} from "@tenzen/shared";
import type { SessionContext } from "./session";

type InquiryEvent = (typeof INQUIRY_TRANSITION_AUDIT_EVENTS)[number];
type RfqEvent = (typeof RFQ_TRANSITION_AUDIT_EVENTS)[number];
type QuotationEvent = (typeof QUOTATION_TRANSITION_AUDIT_EVENTS)[number];
/**
 * ADR-010 item 2 (O7) and C5-2 (M5): the contract's M4 names (schemas/m4.ts ORDER_AUDIT_EVENTS), the M5 order moves
 * written by PAY-05 / STL-05 / CRON-06 (`order.payment_cleared`, `order.completed`, in FINANCE_AUDIT_EVENTS) and the
 * unreached `preparing → ready` shipment row (`shipment.ready`, UNREACHED_MACHINE_AUDIT_EVENTS; all three are listed in
 * the contract's `info.x-machine-audit-events`).
 */
type OrderMachineEvent =
  | OrderAuditEvent
  | Extract<FinanceAuditEvent, "order.payment_cleared" | "order.completed">
  | (typeof UNREACHED_MACHINE_AUDIT_EVENTS)[number];

/** Transition action → AuditLog action (docs/api/openapi.yaml x-audit-event). */
export const TRANSITION_AUDIT_EVENTS = {
  // M3 trade machines (ADR-008 item 2; names from @tenzen/shared schemas/m3.ts, entity types TRADE_AUDIT_ENTITY_TYPES).
  // Only services/trade-state.ts calls transition() for these three.
  inquiry: {
    machine: inquiryMachine,
    entityType: TRADE_AUDIT_ENTITY_TYPES.inquiry,
    events: {
      supplier_opened: "inquiry.awaiting_supplier",
      buyer_message: "inquiry.awaiting_supplier",
      supplier_reply: "inquiry.replied",
      quotation_sent: "inquiry.quoted",
      convert_to_rfq: "inquiry.converted_to_rfq",
      convert_to_order: "inquiry.converted_to_order",
      quotation_accepted: "inquiry.converted_to_order",
      close: "inquiry.closed",
      close_held: "inquiry.closed",
      draft_ended: "inquiry.reopened",
    } satisfies Record<string, InquiryEvent>,
  },
  rfq: {
    machine: rfqMachine,
    entityType: TRADE_AUDIT_ENTITY_TYPES.rfq,
    events: {
      publish: "rfq.published",
      first_quotation: "rfq.quotes_received",
      shortlist: "rfq.shortlisted",
      unshortlist: "rfq.unshortlisted",
      award: "rfq.awarded",
      close: "rfq.closed",
      order_accepted: "rfq.closed",
      cancel: "rfq.cancelled",
      close_before_award: "rfq.cancelled",
      expire: "rfq.expired",
      remove: "rfq.removed",
    } satisfies Record<string, RfqEvent>,
  },
  quotation: {
    machine: quotationMachine,
    entityType: TRADE_AUDIT_ENTITY_TYPES.quotation,
    events: {
      submit: "quotation.submitted",
      request_revision: "quotation.revision_requested",
      submit_revision: "quotation.revised",
      accept: "quotation.accepted",
      other_accepted: "quotation.not_selected",
      rfq_ended: "quotation.not_selected",
      reject: "quotation.rejected",
      withdraw: "quotation.withdrawn",
      supplier_suspended: "quotation.withdrawn",
      expire: "quotation.expired",
    } satisfies Record<string, QuotationEvent>,
  },
  // M4 order machines (ADR-010 item 2, O7). Only services/order-state/ calls transition() for these three.
  order: {
    machine: orderMachine,
    entityType: TRADE_AUDIT_ENTITY_TYPES.order,
    events: {
      submit: "order.submitted",
      cancel: "order.cancelled",
      accept: "order.accepted",
      reject: "order.rejected",
      start_processing: "order.processing_started",
      mark_ready: "order.ready_for_shipment",
      ship: "order.shipped",
      in_transit: "order.in_transit",
      deliver: "order.delivered",
      confirm_delivery: "order.delivered",
      clear_payment: "order.payment_cleared",
      complete: "order.completed",
      hold: "order.on_hold",
      release: "order.released",
    } satisfies Record<string, OrderMachineEvent>,
  },
  shipment: {
    machine: shipmentMachine,
    entityType: "Shipment",
    events: {
      mark_ready: "shipment.ready",
      book: "shipment.booked",
      pick_up: "shipment.picked_up",
      at_origin_port: "shipment.at_origin_port",
      depart: "shipment.departed",
      in_transit: "shipment.in_transit",
      arrive: "shipment.arrived",
      customs_cleared: "shipment.customs_cleared",
      out_for_delivery: "shipment.out_for_delivery",
      deliver: "shipment.delivered",
    } satisfies Record<string, OrderMachineEvent>,
  },
  // M4 delivery-confirmation move (CTO D1) and the M5 Finance / dispute / settlement moves (ADR-011 items 3–5, scope
  // §5 M10; names from schemas/m5-finance.ts FINANCE_AUDIT_EVENTS). Only services/order-state/ calls transition() here.
  payment: {
    machine: paymentMachine,
    entityType: "Payment",
    events: {
      delivery_confirmed: "payment.pending_clearance",
      record_receipt: "payment.received",
      clear: "payment.cleared",
      hold: "payment.on_hold",
      release: "payment.released",
      settlement_paid: "payment.settled",
      record_refund: "payment.refunded",
      record_partial_refund: "payment.partially_refunded",
      resume_after_refund: "payment.refund_remainder_resumed",
    } satisfies Record<string, OrderMachineEvent | FinanceAuditEvent>,
  },
  // M5 settlements (ADR-011 item 5): only services/settlement-state/ calls transition() here. The first of two approvals
  // is a non-status `settlement.first_approved` (audit()).
  settlement: {
    machine: settlementMachine,
    entityType: "Settlement",
    events: {
      approve: "settlement.approved",
      mark_paid: "settlement.paid",
      mark_failed: "settlement.failed",
      retry: "settlement.retried",
    } satisfies Record<string, FinanceAuditEvent>,
  },
  // M5 disputes (ADR-011 item 8): only services/dispute-state/ calls transition() here. Opening is `dispute.opened`
  // (audit(), a creation), escalation `dispute.escalated` (non-status).
  dispute: {
    machine: disputeMachine,
    entityType: "Dispute",
    events: {
      start_investigation: "dispute.investigation_started",
      request_info: "dispute.info_requested",
      resume: "dispute.resumed",
      party_resume: "dispute.resumed",
      resolve: "dispute.resolved",
      close: "dispute.closed",
      appeal: "dispute.appealed",
    } satisfies Record<string, DisputeAuditEvent>,
  },
  verification_case: {
    machine: verificationCaseMachine,
    entityType: "VerificationCase",
    events: {
      submit: "verification_case.submitted",
      start_review: "verification_case.assigned",
      request_info: "verification_case.info_requested",
      resubmit: "verification_case.resubmitted",
      approve: "verification_case.approved",
      reject: "verification_case.rejected",
      escalate: "verification_case.escalated",
      legal_field_changed: "verification_case.reopened",
      reject_re_review: "verification_case.re_review_rejected",
    },
  },
  supplier: {
    machine: supplierStatusMachine,
    entityType: "SupplierCompany",
    events: {
      // First approval activates the company (VCASE-07 / ASUP-05); the row also carries the level change.
      approve: "supplier_company.level_changed",
      suspend: "supplier_company.suspended",
      reactivate: "supplier_company.reactivated",
    },
  },
  document: {
    machine: documentMachine,
    entityType: "Document",
    events: {
      upload: "verification_document.uploaded",
      approve: "verification_document.approved",
      reject: "verification_document.rejected",
      request_info: "verification_document.info_requested",
      expiry_near: "verification_document.expiring",
      expire: "verification_document.expired",
    },
  },
  product: {
    machine: productMachine,
    entityType: "Product",
    events: {
      submit: "product.submitted",
      approve: "product.approved",
      reject: "product.rejected",
      request_changes: "product.changes_requested",
      archive: "product.archived",
      unarchive: "product.unarchived",
      unarchive_live: "product.unarchived",
      appeal: "product.submitted",
    },
  },
  product_revision: {
    machine: productRevisionMachine,
    entityType: "ProductRevision",
    events: {
      submit: "product_revision.submitted",
      edit: "product_revision.updated",
      approve: "product_revision.approved",
      reject: "product_revision.rejected",
      request_changes: "product_revision.changes_requested",
    },
  },
  moderation_appeal: {
    machine: moderationAppealMachine,
    entityType: "ModerationAppeal",
    events: { overturn: "moderation_appeal.decided", uphold: "moderation_appeal.decided" },
  },
  flag_hit: {
    machine: flagHitMachine,
    entityType: "FlagHit",
    events: { dismiss: "flag_hit.dismissed", action: "flag_hit.actioned" },
  },
  product_import: {
    machine: productImportMachine,
    entityType: "ProductImport",
    events: { validate: "product_import.validated", fail: "product_import.failed", commit: "product_import.committed" },
  },
  category: {
    machine: categoryMachine,
    entityType: "Category",
    events: { archive: "category.archived", merge: "category.merged" },
  },
  invitation: {
    machine: invitationMachine,
    entityType: "Invitation",
    events: {
      accept: "invitation.accepted",
      revoke: "invitation.revoked",
      expire: "invitation.expired",
      resend: "invitation.resent",
    },
  },
  // Requester side (RTKT-04, M2) and the M5 Support Console (ADR-011 item 8; names from schemas/m5-support.ts
  // SUPPORT_AUDIT_EVENTS). Every ticket status change goes through services/ticket-state/ (`moveTicket`).
  ticket: {
    machine: ticketMachine,
    entityType: "Ticket",
    events: {
      assign: "ticket.assigned",
      unassign: "ticket.unassigned",
      set_pending: "ticket.pending",
      resume: "ticket.resumed",
      resolve: "ticket.resolved",
      customer_reply: "ticket.reopened",
      auto_close: "ticket.auto_closed",
      reopen: "ticket.reopened",
      close: "ticket.closed",
      merge: "ticket.merged",
    } satisfies Record<string, SupportAuditEvent>,
  },
  user: {
    machine: userStatusMachine,
    entityType: "User",
    events: {
      suspend: "user.suspended",
      reactivate: "user.reactivated",
      deactivate: "user.deactivated",
      verify_email: "user.email_verified",
    },
  },
} as const;

export type AuditedEntity = keyof typeof TRANSITION_AUDIT_EVENTS;
type ActionOf<E extends AuditedEntity> = keyof (typeof TRANSITION_AUDIT_EVENTS)[E]["events"] & string;
type StateOf<E extends AuditedEntity> = (typeof TRANSITION_AUDIT_EVENTS)[E]["machine"]["states"][number];

export interface RequestMeta {
  ip: string | null;
  userAgent: string | null;
}

/**
 * Audit actor during a read-only "view as" overlay (BR-IMP-04, review M1 S5 / security M-2): the row names the STAFF
 * member (id, `staff:<roles>`, `impersonatorId`), never the viewed user; audit()/transition() add
 * `metadata.impersonationId` and `metadata.viewingAsUserId`.
 */
export interface ContextActor extends AuditActor {
  impersonationId?: string;
  viewingAsUserId?: string;
}

/** The staff actor of an impersonation overlay, else `fallback`. Use for every audit row written from a request. */
export function requestActor(ctx: SessionContext, fallback: AuditActor): ContextActor {
  const imp = ctx.impersonation;
  if (!imp) return fallback;
  const s = imp.staff;
  return {
    id: s.user.id,
    role: `staff:${s.staffRoles.join(",")}`,
    impersonatorId: s.user.id,
    impersonationId: imp.id,
    viewingAsUserId: imp.targetUserId,
  };
}

/** Actor label for audit rows: `staff:<roles>`, `supplier:<role>`, `buyer:<role>` or `user` (staff while impersonating). */
export function actorOf(ctx: SessionContext, companyKind?: "buyer" | "supplier"): ContextActor {
  if (ctx.impersonation) return requestActor(ctx, { id: ctx.user.id, role: "user" });
  if (companyKind) {
    const m = ctx.memberships.find((x) => x.companyKind === companyKind);
    if (m) return { id: ctx.user.id, role: `${companyKind}:${m.role}` };
  }
  if (ctx.isStaff) return { id: ctx.user.id, role: `staff:${ctx.staffRoles.join(",")}` };
  return { id: ctx.user.id, role: "user" };
}

/** Adds the impersonation ids of a ContextActor to the row's metadata. */
export function auditMetadata(actor: AuditActor, metadata: unknown): unknown {
  const a = actor as ContextActor;
  if (!a.impersonationId) return metadata;
  const extra = { impersonationId: a.impersonationId, viewingAsUserId: a.viewingAsUserId ?? null };
  if (metadata === undefined || metadata === null) return extra;
  if (typeof metadata === "object" && !Array.isArray(metadata)) return { ...(metadata as Record<string, unknown>), ...extra };
  return { value: metadata, ...extra };
}

export const SYSTEM_ACTOR: AuditActor = { id: null, role: "system" };

export interface TransitionInput<E extends AuditedEntity> {
  entity: E;
  entityId: string;
  entityPublicId?: string | null;
  from: StateOf<E>;
  to: StateOf<E>;
  action: ActionOf<E>;
  actor: AuditActor;
  /** Snapshot fields beyond the status (reason, level, assignee, ...). */
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  metadata?: unknown;
  /** Overrides the default audit action name (e.g. `verification_case.reopened` with a field list). */
  auditAction?: string;
  meta?: RequestMeta;
  /** Resolved flags: a flagged (proposed) machine row is legal only with its flag on (ADR-008 item 2). */
  flags?: MachineFlags;
}

/**
 * Validates a status change against the entity's machine and writes its audit row in `tx`.
 * Call it BEFORE (or in the same transaction as) the update; it throws on an illegal move.
 */
export async function transition<E extends AuditedEntity>(tx: DbOrTx, t: TransitionInput<E>): Promise<string> {
  const def = TRANSITION_AUDIT_EVENTS[t.entity];
  assertTransition(def.machine as StatusMachine<string>, t.from, t.to, t.action, t.flags);
  const action = t.auditAction ?? (def.events as Record<string, string>)[t.action]!;
  await writeAudit(tx, {
    actor: t.actor,
    action,
    entityType: def.entityType,
    entityId: t.entityId,
    entityPublicId: t.entityPublicId ?? null,
    before: { status: t.from, ...(t.before ?? {}) },
    after: { status: t.to, ...(t.after ?? {}) },
    metadata: auditMetadata(t.actor, t.metadata),
    ip: t.meta?.ip ?? null,
    userAgent: t.meta?.userAgent ?? null,
  });
  return action;
}

/** Audit row for a non-status change (created, updated, role_changed, ...) with the request metadata. */
export async function audit(
  tx: DbOrTx,
  e: {
    actor: AuditActor;
    action: string;
    entityType: string;
    entityId?: string | null;
    entityPublicId?: string | null;
    before?: unknown;
    after?: unknown;
    metadata?: unknown;
    meta?: RequestMeta;
  },
): Promise<void> {
  await writeAudit(tx, {
    actor: e.actor,
    action: e.action,
    entityType: e.entityType,
    entityId: e.entityId ?? null,
    entityPublicId: e.entityPublicId ?? null,
    before: e.before,
    after: e.after,
    metadata: auditMetadata(e.actor, e.metadata),
    ip: e.meta?.ip ?? null,
    userAgent: e.meta?.userAgent ?? null,
  });
}
