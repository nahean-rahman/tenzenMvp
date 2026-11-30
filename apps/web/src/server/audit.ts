// Audit helpers for M1 status changes (CLAUDE.md: every state change on a verification, product, category, ... writes
// an audit row). transition() is the ONLY way services change the status of these entities: it checks the move
// against the entity's status machine in @tenzen/shared (illegal → InvalidTransitionError → 409
// invalid_state_transition), then writes the audit row with the contract's x-audit-event name, in the caller's
// transaction so the change and its audit row commit or roll back together.
import { writeAudit, type AuditActor, type DbOrTx } from "@tenzen/db";
import {
  assertTransition,
  categoryMachine,
  documentMachine,
  flagHitMachine,
  invitationMachine,
  moderationAppealMachine,
  supplierStatusMachine,
  productImportMachine,
  productMachine,
  productRevisionMachine,
  userStatusMachine,
  verificationCaseMachine,
  type StatusMachine,
} from "@tenzen/shared";
import type { SessionContext } from "./session";

/** Transition action → AuditLog action (docs/api/openapi.yaml x-audit-event). */
export const TRANSITION_AUDIT_EVENTS = {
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
      unarchive_live: "product.unarchived",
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

/** Actor label for audit rows: `staff:<roles>`, `supplier:<role>`, `buyer:<role>` or `user`. */
export function actorOf(ctx: SessionContext, companyKind?: "buyer" | "supplier"): AuditActor {
  if (companyKind) {
    const m = ctx.memberships.find((x) => x.companyKind === companyKind);
    if (m) return { id: ctx.user.id, role: `${companyKind}:${m.role}` };
  }
  if (ctx.isStaff) return { id: ctx.user.id, role: `staff:${ctx.staffRoles.join(",")}` };
  return { id: ctx.user.id, role: "user" };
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
}

/**
 * Validates a status change against the entity's machine and writes its audit row in `tx`.
 * Call it BEFORE (or in the same transaction as) the update; it throws on an illegal move.
 */
export async function transition<E extends AuditedEntity>(tx: DbOrTx, t: TransitionInput<E>): Promise<string> {
  const def = TRANSITION_AUDIT_EVENTS[t.entity];
  assertTransition(def.machine as StatusMachine<string>, t.from, t.to, t.action);
  const action = t.auditAction ?? (def.events as Record<string, string>)[t.action]!;
  await writeAudit(tx, {
    actor: t.actor,
    action,
    entityType: def.entityType,
    entityId: t.entityId,
    entityPublicId: t.entityPublicId ?? null,
    before: { status: t.from, ...(t.before ?? {}) },
    after: { status: t.to, ...(t.after ?? {}) },
    metadata: t.metadata,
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
    metadata: e.metadata,
    ip: e.meta?.ip ?? null,
    userAgent: e.meta?.userAgent ?? null,
  });
}
