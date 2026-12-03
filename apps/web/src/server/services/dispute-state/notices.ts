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

/** One BR-NOT-12 notice to both parties and Disputes staff. */
export function notifyDispute(
  t: TradeContext,
  d: DisputeNoticeTarget,
  kind: DisputeNoticeKind,
  o: { change?: "status" | "info_requested" | "message" | "evidence"; infoRequestedFrom?: "buyer" | "supplier" | null; staff?: boolean } = {},
): void {
  const params = {
    disputePublicId: d.publicId,
    orderPublicId: d.order.publicId,
    status: d.status,
    change: o.change ?? null,
    infoRequestedFrom: o.infoRequestedFrom ?? null,
  };
  const data = { disputeId: d.publicId, orderId: d.order.publicId };
  t.notices.add(`dispute.${kind}_buyer`, { kind: "buyer", companyId: d.order.buyerCompanyId, permission: "buyer.disputes.manage" }, params, { data });
  t.notices.add(`dispute.${kind}_supplier`, { kind: "supplier", companyId: d.order.supplierId, permission: "supplier.disputes.view" }, params, { data });
  if (o.staff !== false) t.notices.add(`dispute.${kind}_staff`, { kind: "staff", roles: ["disputes"] }, params, { data, inAppOnly: true });
}

/** B-96 (FF_ESCALATION_ROUTING, proposed): every Super Admin in-app (dropped at flush while the flag is off). */
export function notifyDisputeEscalated(t: TradeContext, d: { publicId: string }, reason: string): void {
  t.notices.add("dispute.escalated_staff", { kind: "staff", roles: ["super_admin"] }, { kind: "dispute", publicId: d.publicId, reason }, { data: { disputeId: d.publicId }, inAppOnly: true });
}
