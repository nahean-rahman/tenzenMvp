// ADR-011 item 1 (finance-access): read rules and 404 checks for payments, settlements and invoices; the read-side
// counterpart of order-state (payments) and settlement-state. Cross-company or unknown → the endpoint answers 404 with
// the same body; a same-company member without the key → 403 from the route (`permission`). A second copy of these
// rules is a blocking review finding (ADR-009 item 1 rule).
// - Payments: staff `admin.finance.view`; the order's supplier with `supplier.finance.view` (SFIN-02). Buyers read the
//   payment STATUS through the order (ORD-05/06, order-access), never these finance records.
// - Settlements: staff `admin.finance.view`; the settlement's supplier with `supplier.finance.view` (SFIN-03/04).
// - Invoices: staff `admin.finance.view`; the order's buyer with `buyer.finance.view` (INV-05/06); the order's supplier
//   with `supplier.finance.view` (INV-07/08). Soft-deleted orders are unreadable for everyone.
import type { Prisma } from "@tenzen/db";
import { can, type Principal } from "@tenzen/shared";

type Caller = { principal: Principal };
export type FinanceReadVia = "buyer" | "supplier" | "staff";

/** The order columns the predicates read. */
export interface FinanceOrderAccessRow {
  buyerCompanyId: string;
  supplierId: string;
  deletedAt: Date | null;
}

export const financeOrderAccessSelect = { buyerCompanyId: true, supplierId: true, deletedAt: true } as const;

/** PAY-01…09 / SFIN-02: how the caller may read a payment of this order, or null (404). */
export function paymentReadVia(ctx: Caller, order: FinanceOrderAccessRow): FinanceReadVia | null {
  if (order.deletedAt) return null;
  if (can(ctx.principal, "admin.finance.view")) return "staff";
  if (can(ctx.principal, "supplier.finance.view", { supplierCompanyId: order.supplierId })) return "supplier";
  return null;
}

/** STL-01…07 / SFIN-03/04: how the caller may read this settlement, or null (404). */
export function settlementReadVia(ctx: Caller, s: { supplierId: string }): FinanceReadVia | null {
  if (can(ctx.principal, "admin.finance.view")) return "staff";
  if (can(ctx.principal, "supplier.finance.view", { supplierCompanyId: s.supplierId })) return "supplier";
  return null;
}

/** INV-01…08: how the caller may read an invoice of this order, or null (404). */
export function invoiceReadVia(ctx: Caller, order: FinanceOrderAccessRow): FinanceReadVia | null {
  if (order.deletedAt) return null;
  if (can(ctx.principal, "buyer.finance.view", { buyerCompanyId: order.buyerCompanyId })) return "buyer";
  if (can(ctx.principal, "supplier.finance.view", { supplierCompanyId: order.supplierId })) return "supplier";
  if (can(ctx.principal, "admin.finance.view")) return "staff";
  return null;
}

// ---- List scopes (Prisma forms of the same rules; the endpoint passes the active company it checked) ---------------

/** SFIN-02: the supplier's payment records. */
export function supplierPaymentsWhere(supplierId: string): Prisma.PaymentWhereInput {
  return { order: { supplierId, deletedAt: null } };
}

/** SFIN-03: the supplier's settlements. */
export function supplierSettlementsWhere(supplierId: string): Prisma.SettlementWhereInput {
  return { supplierId };
}

/** INV-05: invoices of the buyer company's orders. */
export function buyerInvoicesWhere(buyerCompanyId: string): Prisma.InvoiceWhereInput {
  return { order: { buyerCompanyId, deletedAt: null } };
}

/** INV-07: invoices of the supplier's orders. */
export function supplierInvoicesWhere(supplierId: string): Prisma.InvoiceWhereInput {
  return { order: { supplierId, deletedAt: null } };
}

/** INV-01 / PAY-02: every live order's records (staff). */
export function staffInvoicesWhere(): Prisma.InvoiceWhereInput {
  return { order: { deletedAt: null } };
}
