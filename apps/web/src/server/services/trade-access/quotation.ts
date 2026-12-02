// ADR-009 item 1 (trade-access, quotation part): the ONLY implementation of "may this caller see this quotation" (head
// row or revision snapshot). SQT-01/03, BQT-01/02, ATRD-05/06 and UPL-05 (`quotation_attachment`) use it.
//
// Readers (ROLES_AND_PERMISSIONS ownership; BR-QT-09; ADR-009 item 2 `quotation_attachment` row):
// - Supplier: `supplier.quotations.view` for `quotation.supplier_id` (owner, manager, sales, finance, viewer; never
//   logistics).
// - Buyer: `buyer.quotations.view` for `quotation.buyer_company_id`, only while the HEAD status ≠ `draft` (buyers never
//   see drafts). Withdrawn, rejected, not_selected, expired and accepted quotations stay readable (history).
// - Staff: `admin.trade.view`.
// - Other suppliers (for example another supplier on the same RFQ): never.
// A revision snapshot (`parent_quotation_id` set) is judged by its head: pass the head's status and parties.
import { Prisma } from "@tenzen/db";
import { can } from "@tenzen/shared";
import type { SessionContext } from "../../session";

/** The quotation (head) columns the predicate reads. */
export interface QuotationAccessRow {
  supplierId: string;
  buyerCompanyId: string;
  /** The head row's status (for a snapshot, its head's). */
  status: string;
}

export type QuotationReadVia = "supplier" | "buyer" | "staff";

/** The buyer arm of canReadQuotation: the addressed buyer company, never a draft (BR-QT-09). BQT-01…07 use it. */
export function buyerCanReadQuotation(ctx: Pick<SessionContext, "principal">, q: QuotationAccessRow): boolean {
  return q.status !== "draft" && can(ctx.principal, "buyer.quotations.view", { buyerCompanyId: q.buyerCompanyId });
}

/** canReadQuotation (ADR-009 item 1). Returns how the read is granted, or null (the caller answers 404). */
export function canReadQuotation(ctx: Pick<SessionContext, "principal">, q: QuotationAccessRow): QuotationReadVia | null {
  if (can(ctx.principal, "supplier.quotations.view", { supplierCompanyId: q.supplierId })) return "supplier";
  if (buyerCanReadQuotation(ctx, q)) return "buyer";
  if (can(ctx.principal, "admin.trade.view")) return "staff";
  return null;
}

/** Head rows only: revision snapshots are never listed as quotations (ADR-008 item 7). */
export const HEAD_QUOTATION: Prisma.QuotationWhereInput = { parentQuotationId: null };

/** SQL form for the quoting supplier's lists (SQT-01): its own head quotations, every status. */
export function supplierQuotationsWhere(supplierId: string): Prisma.QuotationWhereInput {
  return { supplierId, parentQuotationId: null };
}

/** SQL form for the addressed buyer's lists (BQT-01): head rows, never drafts (BR-QT-09). */
export function buyerQuotationsWhere(buyerCompanyId: string): Prisma.QuotationWhereInput {
  return { buyerCompanyId, parentQuotationId: null, status: { not: "draft" } };
}

// ---- Quotation thread (B-71, BR-RFQ-18 proposed, FF_RFQ_MESSAGES) ---------------------------------------------------
// One thread per non-draft RFQ head quotation (`messages.thread_type = quotation`, `thread_id` = the head row). An
// inquiry quotation has no thread of its own (it uses the inquiry thread). Readers are the quotation's readers through
// the supplier or buyer arm above (BQT-08 / SQT-13); there are no internal notes, and a message held by a D-09 rule
// (FF_TRADE_HOLD, B-70) is returned to neither party until released. Files of these messages are NOT served by UPL-05
// (uploads.ts reads only inquiry-thread messages) until ADR-009 is amended to cover them.

/** Does this head quotation have a B-71 thread? RFQ quotations only, never a draft or a revision snapshot. */
export function quotationHasThread(q: { rfqId: string | null; status: string; parentQuotationId?: string | null }): boolean {
  return q.rfqId !== null && q.status !== "draft" && !q.parentQuotationId;
}

const qIdent = (alias: string) => Prisma.raw(`"${alias.replace(/"/g, "")}"`);

/**
 * The side of message `m` of the thread of quotation `q` (aliases: `m` a row of `messages`, `q` a row of
 * `quotations`): no sender → `system`; a member of the quoting supplier → `supplier`; a member of the addressed buyer
 * company → `buyer`; otherwise `unknown` (a sender who has since left).
 */
export function quotationMessageSideSql(m = "m", q = "q"): Prisma.Sql {
  const M = qIdent(m);
  const Q = qIdent(q);
  return Prisma.sql`(CASE
    WHEN ${M}.sender_id IS NULL THEN 'system'
    WHEN EXISTS (SELECT 1 FROM memberships mb_side
                  WHERE mb_side.user_id = ${M}.sender_id AND mb_side.company_kind = 'supplier'
                    AND mb_side.supplier_company_id = ${Q}.supplier_id) THEN 'supplier'
    WHEN EXISTS (SELECT 1 FROM memberships mb_side
                  WHERE mb_side.user_id = ${M}.sender_id AND mb_side.company_kind = 'buyer'
                    AND mb_side.buyer_company_id = ${Q}.buyer_company_id) THEN 'buyer'
    ELSE 'unknown' END)`;
}

/** Messages of quotation `q`'s thread that either party may see: not deleted, not internal, not held (BQT-08). */
export function visibleQuotationMessageSql(m = "m", q = "q"): Prisma.Sql {
  const M = qIdent(m);
  const Q = qIdent(q);
  return Prisma.sql`${M}.thread_type = 'quotation' AND ${M}.thread_id = ${Q}.id AND ${M}.deleted_at IS NULL
    AND ${M}.is_internal = false AND ${M}.held_at IS NULL`;
}
