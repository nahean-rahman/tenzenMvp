// ADR-011 item 1 (dispute-access): the ONLY implementation of "may this caller see / act on this dispute", its evidence,
// its thread and its files (UPL-05 `dispute_evidence`). DSP-01…10, ADSP-01…13, the dispute notices' recipients and
// uploads.ts call it. A second copy is a blocking review finding (ADR-009 item 1 rule).
//
// Readers (scope §7, D14; BR-DSP-03):
// - Buyer: `buyer.disputes.manage` for the order's buyer company (owner, manager; viewers see only the Disputed badge on
//   the order, 12 Buyer Viewer "—"). A Support "view as" overlay of such a buyer reads through it too
//   (`IMPERSONATION_READ_KEYS`, T5-13); `disputeWriteSide` is null for any overlay.
// - Supplier: `supplier.disputes.view` for the order's supplier (owner, manager, sales, logistics, finance).
// - Staff: `admin.disputes.view` (Super Admin, Operations, Finance, Disputes, Support).
// Writers: buyer `buyer.disputes.manage` (DSP-01/05/07/09); supplier `supplier.disputes.open` to open (DSP-02, owner and
// manager) and `supplier.disputes.respond` to reply / add evidence / appeal (DSP-06/08/10); staff `admin.disputes.manage`.
// Internal notes (`messages.is_internal`) and staff-only timeline kinds are never returned to parties (BR-DSP-07).
// Cross-company or unknown → 404 from the endpoint; a same-company member without the key → 403 from the route.
import type { DbOrTx, Prisma } from "@tenzen/db";
import { can, type DisputeStatus, type OrderStatus, type Principal } from "@tenzen/shared";

type Caller = { principal: Principal };
export type DisputeReadVia = "buyer" | "supplier" | "staff";

/** The dispute and order columns the predicates read. */
export interface DisputeAccessRow {
  order: { buyerCompanyId: string; supplierId: string; deletedAt: Date | null };
}

export const disputeAccessSelect = {
  id: true,
  publicId: true,
  status: true,
  orderId: true,
  order: { select: { id: true, publicId: true, buyerCompanyId: true, supplierId: true, deletedAt: true } },
} as const satisfies Prisma.DisputeSelect;

/** disputeReadVia (ADR-011 item 1): how the caller may read this dispute, or null (the endpoint answers 404). */
export function disputeReadVia(ctx: Caller, d: DisputeAccessRow): DisputeReadVia | null {
  if (d.order.deletedAt) return null;
  if (can(ctx.principal, "buyer.disputes.manage", { buyerCompanyId: d.order.buyerCompanyId })) return "buyer";
  if (can(ctx.principal, "supplier.disputes.view", { supplierCompanyId: d.order.supplierId })) return "supplier";
  if (can(ctx.principal, "admin.disputes.view")) return "staff";
  return null;
}

export const canReadDispute = (ctx: Caller, d: DisputeAccessRow): boolean => disputeReadVia(ctx, d) !== null;

/** The party side a caller writes for on this dispute (DSP-05…10): `buyer`, `supplier`, or null. */
export function disputeWriteSide(
  ctx: Caller,
  d: DisputeAccessRow,
  action: "open" | "respond",
): "buyer" | "supplier" | null {
  // A "view as" overlay reads through `buyer.disputes.manage` (IMPERSONATION_READ_KEYS) but never writes (BR-IMP-02).
  if (ctx.principal.impersonation) return null;
  if (can(ctx.principal, "buyer.disputes.manage", { buyerCompanyId: d.order.buyerCompanyId })) return "buyer";
  const key = action === "open" ? "supplier.disputes.open" : "supplier.disputes.respond";
  if (can(ctx.principal, key, { supplierCompanyId: d.order.supplierId })) return "supplier";
  return null;
}

// ---- Intake window and the order pages' dispute links (WF-026, WF-050; T5-19) ---------------------------------------

/** BR-DSP-04: the order statuses a party may open a dispute from (flag off). */
export const BUYER_DISPUTE_WINDOW: readonly OrderStatus[] = ["in_transit", "delivered"];
/**
 * BR-DSP-04 with B-104 (approved D-31, no flag): the supplier's window starts at Accepted, so the statuses before it
 * (Draft, Pending Supplier Acceptance) are refused like the terminal ones (409 `invalid_state_transition`).
 */
export const SUPPLIER_DISPUTE_CLOSED: readonly OrderStatus[] = [
  "draft",
  "pending_supplier_acceptance",
  "completed",
  "cancelled",
  "rejected",
];
/** BR-DSP-05 (approved D-31, FF_DISPUTE_WINDOW_EXTENDED): both parties, Accepted through Payment Cleared. */
export const EXTENDED_DISPUTE_WINDOW: readonly OrderStatus[] = [
  "accepted",
  "processing",
  "ready_for_shipment",
  "shipped",
  "in_transit",
  "delivered",
  "payment_cleared",
];

export function disputeWindowOpen(side: "buyer" | "supplier", status: OrderStatus, extended: boolean): boolean {
  if (extended) return EXTENDED_DISPUTE_WINDOW.includes(status);
  return side === "buyer" ? BUYER_DISPUTE_WINDOW.includes(status) : !SUPPLIER_DISPUTE_CLOSED.includes(status);
}

/**
 * Whether DSP-01 (buyer) / DSP-02 (supplier) would accept an intake from this caller now: the open key for the order's
 * company (BR-DSP-03), no "view as" overlay (BR-IMP-02), the BR-DSP-04 window (BR-DSP-05 with FF_DISPUTE_WINDOW_EXTENDED)
 * and, with that flag on, no other open dispute. Feeds ORD-06 `actions.reportProblem` and SORD-02 `actions.reportIssue`
 * so the order pages offer "Report a problem" / "Report issue" only when the endpoint would accept it.
 */
export function partyMayOpenDispute(
  ctx: Caller,
  side: "buyer" | "supplier",
  o: { status: OrderStatus; hasOpenDispute: boolean; buyerCompanyId: string; supplierId: string },
  extended: boolean,
): boolean {
  if (ctx.principal.impersonation) return false;
  const allowed =
    side === "buyer"
      ? can(ctx.principal, "buyer.disputes.manage", { buyerCompanyId: o.buyerCompanyId })
      : can(ctx.principal, "supplier.disputes.open", { supplierCompanyId: o.supplierId });
  if (!allowed || !disputeWindowOpen(side, o.status, extended)) return false;
  return !(extended && o.hasOpenDispute);
}

/**
 * ORD-06 / SORD-02 / AORD-02 `disputes` (`linkedDisputes`): the order's disputes, oldest first, when the caller may read
 * them (disputeReadVia), else an empty list, so every listed case opens for the caller.
 */
export async function orderDisputeRefs(
  client: DbOrTx,
  ctx: Caller,
  order: { id: string; buyerCompanyId: string; supplierId: string; deletedAt: Date | null },
): Promise<{ id: string; status: DisputeStatus }[]> {
  if (!canReadDispute(ctx, { order })) return [];
  const rows = await client.dispute.findMany({
    where: { orderId: order.id },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { publicId: true, status: true },
    take: 50,
  });
  return rows.map((r) => ({ id: r.publicId, status: r.status as DisputeStatus }));
}

// ---- List scopes ----------------------------------------------------------------------------------------------------

/** Disputes of the buyer company's orders (buyer case list / order page). */
export function buyerDisputesWhere(buyerCompanyId: string): Prisma.DisputeWhereInput {
  return { order: { buyerCompanyId, deletedAt: null } };
}

/** Disputes of the supplier's orders. */
export function supplierDisputesWhere(supplierId: string): Prisma.DisputeWhereInput {
  return { order: { supplierId, deletedAt: null } };
}

/** ADSP-01: every dispute of a live order (staff). */
export function staffDisputesWhere(): Prisma.DisputeWhereInput {
  return { order: { deletedAt: null } };
}

/** Thread rows a reader may see: parties never get internal notes (BR-DSP-07). */
export function disputeMessagesWhere(disputeId: string, via: DisputeReadVia): Prisma.MessageWhereInput {
  return { threadType: "dispute", threadId: disputeId, deletedAt: null, ...(via === "staff" ? {} : { isInternal: false }) };
}

/** Timeline rows a reader may see: parties get `visibility = parties` only. */
export function disputeEventsWhere(disputeId: string, via: DisputeReadVia): Prisma.DisputeEventWhereInput {
  return { disputeId, ...(via === "staff" ? {} : { visibility: "parties" }) };
}

// ---- UPL-05 (`dispute_evidence`, ADR-009 item 3 as amended by T5-06) -----------------------------------------------

export interface DisputeFileRow {
  id: string;
  purpose: string | null;
  attachedType: string | null;
  attachedId: string | null;
}

/** The `attached_type` values a `dispute_evidence` file may carry and how each binds to its dispute. */
export const DISPUTE_FILE_ATTACHED_TYPES = ["Dispute", "Evidence", "Message"] as const;

/**
 * UPL-05 attached-entity path for `dispute_evidence`: the file must be listed on the entity it is attached to —
 * `Dispute` (an evidence row of that dispute with this file), `Evidence` (that evidence row's file) or `Message` (a
 * non-deleted dispute-thread message listing the file; an internal note's file is staff-only) — and the caller must read
 * the dispute (`entity` for a party, `staff`). Anything else → null (404).
 */
export async function disputeFileReadVia(db: DbOrTx, ctx: Caller, f: DisputeFileRow): Promise<"entity" | "staff" | null> {
  if (f.purpose !== "dispute_evidence" || !f.attachedId) return null;
  let disputeId: string | null = null;
  let internal = false;
  switch (f.attachedType) {
    case "Dispute": {
      const ev = await db.evidence.findFirst({ where: { disputeId: f.attachedId, fileObjectId: f.id }, select: { disputeId: true } });
      disputeId = ev?.disputeId ?? null;
      break;
    }
    case "Evidence": {
      const ev = await db.evidence.findFirst({ where: { id: f.attachedId, fileObjectId: f.id }, select: { disputeId: true } });
      disputeId = ev?.disputeId ?? null;
      break;
    }
    case "Message": {
      const m = await db.message.findFirst({
        where: { id: f.attachedId, threadType: "dispute", deletedAt: null, attachmentFileIds: { has: f.id } },
        select: { threadId: true, isInternal: true },
      });
      disputeId = m?.threadId ?? null;
      internal = m?.isInternal ?? false;
      break;
    }
    default:
      return null;
  }
  if (!disputeId) return null;
  const d = await db.dispute.findFirst({ where: { id: disputeId }, select: disputeAccessSelect });
  if (!d) return null;
  const via = disputeReadVia(ctx, d);
  if (via === null || (internal && via !== "staff")) return null;
  return via === "staff" ? "staff" : "entity";
}
