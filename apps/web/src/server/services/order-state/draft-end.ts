// BR-INQ-18 (proposed, B-94; FF_INQUIRY_REOPEN_ON_DRAFT_END, off; T4-43, review M4 R-2). When the buyer deletes
// (ORD-04) or a Draft is cancelled (ORD-07, AORD-08) and that Draft was created by Convert to order (SINQ-08, D7), the
// inquiry returns to the open status it had before the conversion (the `inquiry.converted_to_order` audit row's
// `before.status`), the supplier's inquiry members are told, and the supplier can convert it again. Flag off: the
// inquiry stays `converted_order` (the approved behaviour; WORKFLOWS has no row back).
//
// Lock order (ADR-010 item 3): the inquiry is locked BEFORE the order, so the caller locks it first with
// `lockConvertedDraftInquiry` (unlocked read of the immutable `orders.inquiry_id`), then the order, then calls
// `reopenInquiryOnDraftEnd` after the Draft has ended.
import { INQUIRY_OPEN, TRADE_AUDIT_ENTITY_TYPES, type InquiryStatus } from "@tenzen/shared";
import { SYSTEM_ACTOR } from "../../audit";
import { lockInquiry, move, type LockedInquiry, type TradeContext } from "../trade-state";
import type { OrderCaller } from "./events";
import type { LockedOrder } from "./locks";
import { orderParties } from "./notices";

/** Flag on and the order is a converted Draft: the inquiry, locked; otherwise null (nothing is locked). */
export async function lockConvertedDraftInquiry(t: TradeContext, orderId: string): Promise<LockedInquiry | null> {
  if (t.flags.FF_INQUIRY_REOPEN_ON_DRAFT_END !== true) return null;
  const o = await t.tx.order.findUnique({ where: { id: orderId }, select: { inquiryId: true, status: true, deletedAt: true } });
  if (!o?.inquiryId || o.status !== "draft" || o.deletedAt) return null;
  return lockInquiry(t, o.inquiryId);
}

/** The open status the inquiry had when it was converted (its conversion audit row), else `replied`. */
async function statusBeforeConversion(t: TradeContext, inquiryId: string): Promise<InquiryStatus> {
  const row = await t.tx.auditLog.findFirst({
    where: { entityType: TRADE_AUDIT_ENTITY_TYPES.inquiry, entityId: inquiryId, action: "inquiry.converted_to_order" },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { before: true },
  });
  const s = (row?.before as { status?: unknown } | null)?.status;
  return typeof s === "string" && (INQUIRY_OPEN as readonly string[]).includes(s) ? (s as InquiryStatus) : "replied";
}

/**
 * After the converted Draft `order` (locked, status before the end was Draft) was deleted or cancelled: moves the
 * locked inquiry `converted_order → <status before conversion>` (`draft_ended`, system actor, audit `inquiry.reopened`)
 * and tells the supplier. No-op when `inquiry` is null or no longer converted to this order.
 */
export async function reopenInquiryOnDraftEnd(
  t: TradeContext,
  inquiry: LockedInquiry | null,
  order: Pick<LockedOrder, "publicId" | "inquiryId" | "buyerCompanyId" | "supplierId">,
  caller: OrderCaller,
  ended: "deleted" | "cancelled",
): Promise<void> {
  if (!inquiry || inquiry.id !== order.inquiryId || inquiry.status !== "converted_order") return;
  const to = await statusBeforeConversion(t, inquiry.id);
  await move(t, "inquiry", inquiry, {
    to,
    action: "draft_ended",
    actor: SYSTEM_ACTOR,
    metadata: { orderId: order.publicId, ended, triggeredBy: caller.party.userId },
    meta: caller.meta,
  });
  const names = await orderParties(t, order.buyerCompanyId, order.supplierId);
  t.notices.add(
    "order.draft_ended_supplier",
    { kind: "supplier", companyId: order.supplierId, permission: "supplier.inquiries.view" },
    { orderPublicId: order.publicId, inquiryPublicId: inquiry.publicId, companyName: names.buyerName, ended },
    { data: { orderId: order.publicId, inquiryId: inquiry.publicId } },
  );
}
