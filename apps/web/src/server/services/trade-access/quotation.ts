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
import type { Prisma } from "@tenzen/db";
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
