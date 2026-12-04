// BR-NOT-12 (CTO D7, scope §8): dispute notices, added to the transaction's NoticeBatch. Parties: members holding a
// dispute key of their side (buyer `buyer.disputes.manage`; supplier `supplier.disputes.view`), in-app + e-mail per
// NPREF; Disputes staff in-app. "Updated" = status change, information request, non-internal message or evidence;
// internal notes notify nobody. B-96 escalation alerts are gated by FF_ESCALATION_ROUTING in trade-notify.ts.
import type { DisputeStatus } from "@tenzen/shared";
import type { TradeContext } from "../trade-state";

export interface DisputeNoticeTarget {
  publicId: string;
  status: DisputeStatus;
  order: { publicId: string; buyerCompanyId: string; supplierId: string };
}

export type DisputeNoticeKind = "opened" | "updated" | "resolved";
export type DisputeSide = "buyer" | "supplier";

export interface DisputeNoticeOptions {
  change?: "status" | "info_requested" | "message" | "evidence";
  /**
   * ADSP-05 (BR-DSP-08): the party asked for information. With `change: "info_requested"` the named party gets in-app +
   * e-mail (per NPREF) and the other party in-app only.
   */
  infoRequestedFrom?: DisputeSide | null;
  /** DSP-09/10 appeal: the appellant's side hears nothing (the other party and staff do). */
  exceptParty?: DisputeSide | null;
  /** Disputes staff in-app (default true). */
  staff?: boolean;
}

/** One BR-NOT-12 notice to the parties and Disputes staff (options above narrow it for ADSP-05 and appeals). */
export function notifyDispute(t: TradeContext, d: DisputeNoticeTarget, kind: DisputeNoticeKind, o: DisputeNoticeOptions = {}): void {
  const params = {
    disputePublicId: d.publicId,
    orderPublicId: d.order.publicId,
    status: d.status,
    change: o.change ?? null,
    infoRequestedFrom: o.infoRequestedFrom ?? null,
  };
  const data = { disputeId: d.publicId, orderId: d.order.publicId };
  const named = o.change === "info_requested" && o.infoRequestedFrom ? o.infoRequestedFrom : null;
  const inAppOnly = (side: DisputeSide) => named !== null && named !== side;
  if (o.exceptParty !== "buyer")
    t.notices.add(`dispute.${kind}_buyer`, { kind: "buyer", companyId: d.order.buyerCompanyId, permission: "buyer.disputes.manage" }, params, { data, inAppOnly: inAppOnly("buyer") });
  if (o.exceptParty !== "supplier")
    t.notices.add(`dispute.${kind}_supplier`, { kind: "supplier", companyId: d.order.supplierId, permission: "supplier.disputes.view" }, params, { data, inAppOnly: inAppOnly("supplier") });
  if (o.staff !== false) t.notices.add(`dispute.${kind}_staff`, { kind: "staff", roles: ["disputes"] }, params, { data, inAppOnly: true });
}

/** B-96 (FF_ESCALATION_ROUTING, proposed): every Super Admin in-app (dropped at flush while the flag is off). */
export function notifyDisputeEscalated(t: TradeContext, d: { publicId: string }, reason: string): void {
  t.notices.add("dispute.escalated_staff", { kind: "staff", roles: ["super_admin"] }, { kind: "dispute", publicId: d.publicId, reason }, { data: { disputeId: d.publicId }, inAppOnly: true });
}
