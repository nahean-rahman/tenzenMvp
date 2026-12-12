// ADR-011 items 1 and 5 (scope §5 M7, B-15; BR-FIN-02/03/04/06; CLAUDE.md two-person rule): the settlement state service,
// the ONLY code that writes `settlements.status` and the approval columns. Endpoints STL-02…07 (backend package A,
// T5-09, services/finance/**) create the batch, then call these inside one `runTradeTransaction` with the settlement
// locked last (order-state/locks.ts `lockSettlementGraph` / `lockSettlements`).
//
// Two-person rule: `requires_second_approval` is computed ONCE at creation from `net_usd_minor` (> 5,000,000 USD minor,
// `requiresSecondApproval` in @tenzen/shared) and frozen; approval re-reads the stored row, never recomputes it, so a
// later FX change neither adds nor removes the second approval. Above the threshold the first approval is a guarded
// non-status update (`first_approved_*`, audit `settlement.first_approved`), and only a DIFFERENT `admin.finance.settle`
// holder moves Scheduled → Processing (`second_approved_*`, audit `settlement.approved`); the same user again → 409
// `second_approver_required`. The creator may approve first and a Super Admin may approve first; the SECOND approver
// must hold the Finance system role (B-106 approved D-31, narrowing the B-15 default): otherwise 409
// `finance_approver_required`.
import { assertTransitionBy, InvalidTransitionError, settlementMachine, type SettlementStatus } from "@tenzen/shared";
import { audit, transition } from "../../audit";
import { conflict } from "../../http/errors";
import { assertWriteAllowed } from "../../http/write-gate";
import { heldSettlement, type LockedSettlement } from "../order-state/locks";
import type { OrderCaller } from "../order-state/events";
import type { TradeContext } from "../trade-state";

const settlementConflict = (s: LockedSettlement, attemptedAction: string, reason = "invalid_state_transition", message?: string) =>
  conflict(reason, message ?? `This settlement can't ${attemptedAction.replace(/_/g, " ")} while ${s.status}.`, {
    entity: "settlement",
    currentStatus: s.status,
    attemptedAction,
  });

export interface SettlementMoveInput {
  to: SettlementStatus;
  /** approve, mark_paid, mark_failed, retry. */
  action: string;
  caller: OrderCaller;
  data?: Record<string, unknown>;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

/** One settlement status change: machine row + actor, one audit row, status-guarded update bumping `version`. */
export async function moveSettlement(t: TradeContext, row: LockedSettlement, m: SettlementMoveInput): Promise<string> {
  assertWriteAllowed(m.caller);
  const s = heldSettlement(t, row.id);
  if (!s) throw new Error(`settlement-state: settlement ${row.id} must be locked in this transaction before it moves`);
  const from = s.status;
  if (from === m.to) throw new InvalidTransitionError("settlement", from, m.to, m.action);
  assertTransitionBy(settlementMachine, from, m.to, m.action, m.caller.by, t.flags);
  const action = await transition(t.tx, {
    entity: "settlement",
    entityId: s.id,
    entityPublicId: s.publicId,
    from,
    to: m.to,
    action: m.action as never,
    actor: m.caller.audit,
    before: m.before,
    after: m.after,
    metadata: m.metadata,
    meta: m.caller.meta,
    flags: t.flags,
  });
  const { count } = await t.tx.settlement.updateMany({
    where: { id: s.id, status: from },
    data: { ...m.data, status: m.to, version: { increment: 1 } } as never,
  });
  if (count !== 1) throw new InvalidTransitionError("settlement", from, m.to, m.action);
  s.status = m.to;
  s.version += 1;
  if (row !== s) Object.assign(row, s);
  return action;
}

export type ApproveResult = "first_approved" | "approved";

/** STL-04: one approval of a Scheduled settlement (see the file header for the two-person rule). */
export async function approveSettlement(
  t: TradeContext,
  row: LockedSettlement,
  caller: OrderCaller,
  input: { note?: string | null } = {},
): Promise<ApproveResult> {
  assertWriteAllowed(caller);
  const s = heldSettlement(t, row.id);
  if (!s) throw new Error(`settlement-state: settlement ${row.id} must be locked in this transaction`);
  const userId = caller.party.userId;
  if (!userId) throw new Error("settlement-state: approvals are given by a user");
  if (s.status !== "scheduled") throw settlementConflict(s, "approve");
  // Defence in depth: the approver must be an actor of the approve row (`admin.finance.settle`).
  assertTransitionBy(settlementMachine, "scheduled", "processing", "approve", caller.by, t.flags);
  const meta = { requiresSecondApproval: s.requiresSecondApproval, netUsdMinor: Number(s.netUsdMinor), ...(input.note ? { note: input.note } : {}) };
  if (!s.requiresSecondApproval) {
    await moveSettlement(t, s, {
      to: "processing",
      action: "approve",
      caller,
      data: { firstApprovedById: userId, firstApprovedAt: t.at },
      metadata: meta,
    });
    s.firstApprovedById = userId;
    return "approved";
  }
  if (s.firstApprovedById === null) {
    const { count } = await t.tx.settlement.updateMany({
      where: { id: s.id, status: "scheduled", firstApprovedById: null },
      data: { firstApprovedById: userId, firstApprovedAt: t.at, version: { increment: 1 } },
    });
    if (count !== 1) throw settlementConflict(s, "approve");
    await audit(t.tx, {
      actor: caller.audit,
      action: "settlement.first_approved",
      entityType: "Settlement",
      entityId: s.id,
      entityPublicId: s.publicId,
      before: { status: "scheduled", firstApprovedById: null },
      after: { status: "scheduled", firstApprovedById: userId },
      metadata: meta,
      meta: caller.meta,
    });
    s.firstApprovedById = userId;
    s.version += 1;
    if (row !== s) Object.assign(row, s);
    return "first_approved";
  }
  if (s.firstApprovedById === userId)
    throw settlementConflict(
      s,
      "approve",
      "second_approver_required",
      "This settlement is above $50,000 and needs a second approval from a different Finance user.",
    );
  // B-106: read in the transaction from the approver's system role assignments (custom roles never count).
  const financeRole = await t.tx.staffRoleAssignment.count({ where: { userId, role: "finance" } });
  if (financeRole === 0)
    throw settlementConflict(
      s,
      "approve",
      "finance_approver_required",
      "The second approval of a settlement above $50,000 must come from a Finance user.",
    );
  await moveSettlement(t, s, {
    to: "processing",
    action: "approve",
    caller,
    data: { secondApprovedById: userId, secondApprovedAt: t.at },
    after: { secondApprovedById: userId },
    metadata: { ...meta, firstApprovedById: s.firstApprovedById },
  });
  s.secondApprovedById = userId;
  return "approved";
}

/** BR-NOT-14 (STL-06): a failed settlement alerts every active Super Admin (system alert, in-app + e-mail). */
export function notifySettlementFailed(t: TradeContext, s: { publicId: string }, reason: string): void {
  t.notices.add("settlement.failed_staff", { kind: "staff", roles: ["super_admin"] }, { settlementPublicId: s.publicId, reason }, { data: { settlementId: s.publicId } });
}

/**
 * BR-NOT-09 / BR-FIN-06 (STL-05): supplier members, the buyers of the included orders (one notice per order) and Finance
 * staff (in-app). No amounts are rendered.
 */
export function notifySettlementPaid(
  t: TradeContext,
  s: { publicId: string; supplierId: string; payoutReference: string | null },
  orders: readonly { publicId: string; buyerCompanyId: string }[],
): void {
  const data = { settlementId: s.publicId };
  t.notices.add(
    "settlement.paid_supplier",
    { kind: "supplier", companyId: s.supplierId, permission: "supplier.finance.view" },
    { settlementPublicId: s.publicId, reference: s.payoutReference },
    { data },
  );
  for (const o of orders)
    t.notices.add("settlement.paid_buyer", { kind: "buyer", companyId: o.buyerCompanyId, permission: "buyer.orders.view" }, { orderPublicId: o.publicId }, { data: { orderId: o.publicId } });
  t.notices.add("settlement.paid_finance", { kind: "staff", roles: ["finance"] }, { settlementPublicId: s.publicId, reference: s.payoutReference }, { data, inAppOnly: true });
}
