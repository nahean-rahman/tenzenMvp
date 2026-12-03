// Backend package B (T5-10): the party dispute endpoints (WF-105 intake and case view, WF-026 / WF-050 links, WF-109
// resolution). DSP-01 / DSP-02 open, DSP-03 / DSP-04 read, DSP-05 / DSP-06 reply, DSP-07 / DSP-08 evidence, DSP-09 /
// DSP-10 appeal (FF_DISPUTE_APPEAL; 404 while off, at the route).
//
// - Keys (BR-DSP-03, scope §3): buyer `buyer.disputes.manage` (owner, manager; viewers 403 at the route); supplier opens
//   with `supplier.disputes.open` (owner, manager; sales / logistics 403), reads with `supplier.disputes.view`, replies /
//   adds evidence / appeals with `supplier.disputes.respond`. Another company's order or dispute → 404.
// - Window (BR-DSP-04): buyer In Transit or Delivered; supplier any non-terminal status. With FF_DISPUTE_WINDOW_EXTENDED
//   (BR-DSP-05 proposed, B-11): both parties Accepted … Payment Cleared and one open dispute per order (409
//   `already_exists`); off: several open disputes per order (CTO D7).
// - Every write refuses a "view as" session first (403 `impersonation_read_only`; route() also records the attempt),
//   runs in one runTradeTransaction (order → payment → dispute locks), writes its audit row and `dispute_events` row in
//   that transaction and adds the BR-NOT-12 notices to the transaction's batch (CTO D7 "updated").
import {
  InvalidTransitionError,
  type DisputeAppealRequestInput,
  type DisputeCreateInput,
  type DisputeEvidenceCreateInput,
  type DisputeMessageCreateInput,
  type OrderStatus,
  can,
} from "@tenzen/shared";
import { audit, type RequestMeta } from "../../audit";
import { db } from "../../db";
import { getFlags } from "../../flags";
import { conflict, notFound } from "../../http/errors";
import { assertWriteAllowed } from "../../http/write-gate";
import type { SessionContext } from "../../session";
import { appealDispute, createDispute, moveDispute, notifyDispute, writeDisputeEvent } from "../dispute-state";
import { buyerCanReadOrder, orderAccessSelect, supplierCanReadOrder } from "../order-access";
import { lockDisputeGraph, lockOrderGraph, orderCaller, type LockedDispute, type LockedOrder } from "../order-state";
import { runTradeTransaction, type TradeContext } from "../trade-state";
import {
  assertDisputeUploads,
  attachDisputeUploads,
  disputeActionRefused,
  readableDispute,
  writableDispute,
  type DisputeParty,
} from "./common";
import { DISPUTE_APPEAL_DAYS, loadDisputeDetail, loadEvidenceDtos, messageDtos, messageSelect, partyDisputeDto } from "./dto";

const OPEN_KEY = { buyer: "buyer.disputes.manage", supplier: "supplier.disputes.open" } as const;
const WRITE_KEY = { buyer: "buyer.disputes.manage", supplier: "supplier.disputes.respond" } as const;

/** BR-DSP-04: the order statuses a party may open a dispute from (flag off). */
export const BUYER_DISPUTE_WINDOW: readonly OrderStatus[] = ["in_transit", "delivered"];
export const SUPPLIER_DISPUTE_CLOSED: readonly OrderStatus[] = ["completed", "cancelled", "rejected"];
/** BR-DSP-05 (proposed, FF_DISPUTE_WINDOW_EXTENDED): both parties, Accepted through Payment Cleared. */
export const EXTENDED_DISPUTE_WINDOW: readonly OrderStatus[] = [
  "accepted",
  "processing",
  "ready_for_shipment",
  "shipped",
  "in_transit",
  "delivered",
  "payment_cleared",
];
/** BR-DSP-14 (proposed, FF_DISPUTE_MEDIATION): the first-response target. */
const FIRST_RESPONSE_MS = 48 * 3_600_000;

export function disputeWindowOpen(side: DisputeParty, status: OrderStatus, extended: boolean): boolean {
  if (extended) return EXTENDED_DISPUTE_WINDOW.includes(status);
  return side === "buyer" ? BUYER_DISPUTE_WINDOW.includes(status) : !SUPPLIER_DISPUTE_CLOSED.includes(status);
}

const target = (order: Pick<LockedOrder, "publicId" | "buyerCompanyId" | "supplierId">, d: Pick<LockedDispute, "publicId" | "status">) => ({
  publicId: d.publicId,
  status: d.status,
  order: { publicId: order.publicId, buyerCompanyId: order.buyerCompanyId, supplierId: order.supplierId },
});

async function partyView(ctx: SessionContext, side: DisputeParty, disputeId: string) {
  const flags = await getFlags();
  const d = await loadDisputeDetail(db(), disputeId);
  return partyDisputeDto(db(), ctx, side, d, flags, new Date());
}

// ---- DSP-01 / DSP-02 open ---------------------------------------------------------------------------------------------
export async function openDispute(ctx: SessionContext, side: DisputeParty, orderPublicId: string, input: DisputeCreateInput, meta: RequestMeta) {
  assertWriteAllowed(ctx);
  const order = await db().order.findUnique({ where: { publicId: orderPublicId }, select: orderAccessSelect });
  const readable = order && (side === "buyer" ? buyerCanReadOrder(ctx, order) : supplierCanReadOrder(ctx, order));
  if (!order || !readable) throw notFound("Order");
  const scope = side === "buyer" ? { buyerCompanyId: order.buyerCompanyId } : { supplierCompanyId: order.supplierId };
  if (!can(ctx.principal, OPEN_KEY[side], scope)) throw notFound("Order");
  const uploads = input.evidenceUploadIds ?? [];
  await assertDisputeUploads(db(), ctx.user.id, uploads, "evidenceUploadIds");
  const caller = orderCaller(ctx, side, OPEN_KEY[side], side === "buyer" ? order.buyerCompanyId : order.supplierId, meta);
  const flags = await getFlags();
  const id = await runTradeTransaction(
    async (t) => {
      const g = await lockOrderGraph(t, order.id, { payments: true });
      if (!g || g.order.deletedAt) throw notFound("Order");
      const extended = t.flags.FF_DISPUTE_WINDOW_EXTENDED === true;
      if (!disputeWindowOpen(side, g.order.status, extended)) {
        throw new InvalidTransitionError("order", g.order.status, g.order.status, "open_dispute");
      }
      if (extended && g.order.hasOpenDispute) {
        throw conflict("already_exists", "This order already has an open dispute.", { entity: "order", attemptedAction: "open_dispute" });
      }
      const { dispute } = await createDispute(t, g.order, g.payments, caller, {
        openedByKind: side,
        category: input.category,
        description: input.description,
        amountClaimedMinor: input.amountClaimedMinor === undefined ? null : BigInt(input.amountClaimedMinor),
        currency: g.order.currency,
        firstResponseDue: t.flags.FF_DISPUTE_MEDIATION === true ? new Date(t.at.getTime() + FIRST_RESPONSE_MS) : null,
      });
      for (const fileObjectId of uploads) {
        await t.tx.evidence.create({
          data: { disputeId: dispute.id, uploadedById: ctx.user.id, fileObjectId, note: input.evidenceNote?.trim() || null, createdAt: t.at },
        });
      }
      await attachDisputeUploads(t.tx, ctx.user.id, uploads, "Dispute", dispute.id);
      notifyDispute(t, target(g.order, dispute), "opened");
      return dispute.id;
    },
    { flags },
  );
  return partyView(ctx, side, id);
}

// ---- DSP-03 / DSP-04 read ---------------------------------------------------------------------------------------------
export async function getPartyDispute(ctx: SessionContext, side: DisputeParty, publicId: string) {
  const row = await readableDispute(db(), ctx, publicId, side);
  return partyView(ctx, side, row.id);
}

/** Locks the dispute graph of a party write; the dispute vanished or its order was deleted meanwhile → 404. */
async function lockedGraph(t: TradeContext, disputeId: string) {
  const g = await lockDisputeGraph(t, disputeId);
  if (!g || g.order.deletedAt) throw notFound("Dispute");
  return g;
}

// ---- DSP-05 / DSP-06 reply --------------------------------------------------------------------------------------------
export async function postPartyMessage(ctx: SessionContext, side: DisputeParty, publicId: string, input: DisputeMessageCreateInput, meta: RequestMeta) {
  assertWriteAllowed(ctx);
  const row = await writableDispute(db(), ctx, publicId, side);
  const uploads = input.attachmentUploadIds ?? [];
  await assertDisputeUploads(db(), ctx.user.id, uploads, "attachmentUploadIds");
  const caller = orderCaller(ctx, side, WRITE_KEY[side], side === "buyer" ? row.order.buyerCompanyId : row.order.supplierId, meta);
  const flags = await getFlags();
  const messageId = await runTradeTransaction(
    async (t) => {
      const g = await lockedGraph(t, row.id);
      if (g.dispute.status === "closed") throw disputeActionRefused("closed", "message", "A closed dispute can't take new messages.");
      const m = await t.tx.message.create({
        data: { threadType: "dispute", threadId: g.dispute.id, senderId: ctx.user.id, body: input.body, attachmentFileIds: [...uploads], isInternal: false, createdAt: t.at },
        select: { id: true },
      });
      await attachDisputeUploads(t.tx, ctx.user.id, uploads, "Message", m.id);
      await audit(t.tx, {
        actor: caller.audit,
        action: "dispute.message_posted",
        entityType: "Dispute",
        entityId: g.dispute.id,
        entityPublicId: g.dispute.publicId,
        metadata: { messageId: m.id, side, attachments: uploads.length },
        meta,
      });
      await writeDisputeEvent(t, { disputeId: g.dispute.id, kind: "message_posted", party: caller.party, metadata: { messageId: m.id, side } });
      // BR-DSP-14 (proposed, B-31): with FF_DISPUTE_PARTY_RESUME a reply from the named party resumes the case.
      if (t.flags.FF_DISPUTE_PARTY_RESUME === true && g.dispute.status === "waiting_info" && g.dispute.infoRequestedFrom === side) {
        await moveDispute(t, g.dispute, { to: "investigating", action: "party_resume", caller, eventMetadata: { messageId: m.id } });
      }
      notifyDispute(t, target(g.order, g.dispute), "updated", { change: "message" });
      return m.id;
    },
    { flags },
  );
  const d = await loadDisputeDetail(db(), row.id);
  const rows = await db().message.findMany({ where: { id: messageId }, select: messageSelect });
  const [message] = await messageDtos(db(), side, d, rows);
  return { message: message!, status: d.status };
}

// ---- DSP-07 / DSP-08 evidence -----------------------------------------------------------------------------------------
/** Evidence rows for `uploads` (shared with ADSP-12): audit `dispute.evidence_added`, one `evidence_added` event. */
export async function insertEvidence(
  t: TradeContext,
  g: { order: LockedOrder; dispute: LockedDispute },
  caller: ReturnType<typeof orderCaller>,
  side: "buyer" | "supplier" | "staff",
  userId: string,
  uploads: readonly string[],
  note: string | null,
): Promise<string[]> {
  if (g.dispute.status === "resolved" || g.dispute.status === "closed") {
    throw disputeActionRefused(g.dispute.status, "add_evidence", "Evidence can't be added once the dispute is resolved.");
  }
  const ids: string[] = [];
  for (const fileObjectId of uploads) {
    const ev = await t.tx.evidence.create({ data: { disputeId: g.dispute.id, uploadedById: userId, fileObjectId, note, createdAt: t.at }, select: { id: true } });
    ids.push(ev.id);
  }
  await attachDisputeUploads(t.tx, userId, uploads, "Dispute", g.dispute.id);
  await audit(t.tx, {
    actor: caller.audit,
    action: "dispute.evidence_added",
    entityType: "Dispute",
    entityId: g.dispute.id,
    entityPublicId: g.dispute.publicId,
    metadata: { evidenceIds: ids, side, count: ids.length },
    meta: caller.meta,
  });
  await writeDisputeEvent(t, { disputeId: g.dispute.id, kind: "evidence_added", party: caller.party, note, metadata: { evidenceIds: ids, side, count: ids.length } });
  notifyDispute(t, target(g.order, g.dispute), "updated", { change: "evidence" });
  return ids;
}

export async function addPartyEvidence(ctx: SessionContext, side: DisputeParty, publicId: string, input: DisputeEvidenceCreateInput, meta: RequestMeta) {
  assertWriteAllowed(ctx);
  const row = await writableDispute(db(), ctx, publicId, side);
  await assertDisputeUploads(db(), ctx.user.id, input.uploadIds, "uploadIds");
  const caller = orderCaller(ctx, side, WRITE_KEY[side], side === "buyer" ? row.order.buyerCompanyId : row.order.supplierId, meta);
  const flags = await getFlags();
  const ids = await runTradeTransaction(
    async (t) => insertEvidence(t, await lockedGraph(t, row.id), caller, side, ctx.user.id, input.uploadIds, input.note?.trim() || null),
    { flags },
  );
  const d = await loadDisputeDetail(db(), row.id);
  return { items: await loadEvidenceDtos(db(), side, d, ids) };
}

// ---- DSP-09 / DSP-10 appeal (FF_DISPUTE_APPEAL, BR-DSP-14 proposed) ---------------------------------------------------
export async function appealPartyDispute(ctx: SessionContext, side: DisputeParty, publicId: string, input: DisputeAppealRequestInput, meta: RequestMeta) {
  assertWriteAllowed(ctx);
  const row = await writableDispute(db(), ctx, publicId, side);
  const caller = orderCaller(ctx, side, WRITE_KEY[side], side === "buyer" ? row.order.buyerCompanyId : row.order.supplierId, meta);
  const flags = await getFlags();
  await runTradeTransaction(
    async (t) => {
      const g = await lockedGraph(t, row.id);
      const until = g.dispute.resolvedAt ? g.dispute.resolvedAt.getTime() + DISPUTE_APPEAL_DAYS * 86_400_000 : null;
      if (g.dispute.status !== "resolved" || until === null || t.at.getTime() > until) {
        throw new InvalidTransitionError("dispute", g.dispute.status, "investigating", "appeal");
      }
      await appealDispute(t, g, caller, { reason: input.reason.trim() });
      // Notice: Disputes staff (in-app) and the other party.
      const other = side === "buyer" ? "supplier" : "buyer";
      const params = { disputePublicId: g.dispute.publicId, orderPublicId: g.order.publicId, status: g.dispute.status, change: "status" as const, infoRequestedFrom: null };
      const data = { disputeId: g.dispute.publicId, orderId: g.order.publicId };
      if (other === "buyer") t.notices.add("dispute.updated_buyer", { kind: "buyer", companyId: g.order.buyerCompanyId, permission: "buyer.disputes.manage" }, params, { data });
      else t.notices.add("dispute.updated_supplier", { kind: "supplier", companyId: g.order.supplierId, permission: "supplier.disputes.view" }, params, { data });
      t.notices.add("dispute.updated_staff", { kind: "staff", roles: ["disputes"] }, params, { data, inAppOnly: true });
    },
    { flags },
  );
  return partyView(ctx, side, row.id);
}
