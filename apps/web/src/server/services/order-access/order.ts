// ADR-010 item 9 (order-access, order part): the ONLY implementation of "may this caller see this order" and of the
// write gates every M4 order / shipment write shares (impersonation, suspended supplier). ORD-05/06, SORD-01/02,
// AORD-01…03, BDASH-01 and, through the other files of this module, shipments, documents, order messages and UPL-05
// call these functions. A second copy of these rules (in a page, a DTO builder or uploads.ts) is a blocking review
// finding (ADR-009 item 1 rule).
//
// Readers of an order (soft-deleted orders are unreadable for everyone):
// - Buyer: `buyer.orders.view` for `order.buyer_company_id` (owner, manager, viewer), every status including Draft.
// - Supplier: `supplier.orders.view` for `order.supplier_id` (all six supplier roles). A Draft only when the supplier
//   created it by Convert to order (SINQ-08, D7: `inquiry_id` set); a buyer's cart Draft (D6) is buyer-only.
// - Staff: `admin.orders.view` (all seven staff roles; 2FA is part of `can` for staff keys). Never a buyer's cart Draft,
//   which is a private cart (CTO ruling 2 Dec 2026, review M4 R-3, ADR-010 item 9 amendment); a Convert-to-order Draft is
//   visible.
// Anyone else gets 404 from the endpoint, with the same body as an unknown ID (ADR-010 item 9). During a "view as"
// overlay no staff key holds, so the viewed user's rights apply.
import { Prisma } from "@tenzen/db";
import { can, type FlagKey, type Principal } from "@tenzen/shared";
import { conflict, forbidden } from "../../http/errors";
import { assertWriteAllowed } from "../../http/write-gate";

/** The order columns the predicates read. */
export interface OrderAccessRow {
  buyerCompanyId: string;
  supplierId: string;
  status: string;
  /** Set on a Draft created by Convert to order (SINQ-08, D7). */
  inquiryId: string | null;
  deletedAt: Date | null;
}

export const orderAccessSelect = {
  id: true,
  publicId: true,
  buyerCompanyId: true,
  supplierId: true,
  status: true,
  inquiryId: true,
  deletedAt: true,
} as const satisfies Prisma.OrderSelect;

export type OrderReadVia = "buyer" | "supplier" | "staff";

type Caller = { principal: Principal };

/** D6: a buyer's cart Draft (not created by Convert to order) is visible to the buyer company only. */
export const isBuyerCartDraft = (o: Pick<OrderAccessRow, "status" | "inquiryId">): boolean =>
  o.status === "draft" && o.inquiryId === null;

/** Buyer path: `buyer.orders.view` for the order's buyer company, any status. */
export function buyerCanReadOrder(ctx: Caller, o: OrderAccessRow): boolean {
  return !o.deletedAt && can(ctx.principal, "buyer.orders.view", { buyerCompanyId: o.buyerCompanyId });
}

/** Supplier path: `supplier.orders.view` for the order's supplier, never a buyer's cart Draft. */
export function supplierCanReadOrder(ctx: Caller, o: OrderAccessRow): boolean {
  return (
    !o.deletedAt &&
    !isBuyerCartDraft(o) &&
    can(ctx.principal, "supplier.orders.view", { supplierCompanyId: o.supplierId })
  );
}

/** Staff path: `admin.orders.view`, never a buyer's cart Draft (R-3). */
export function staffCanReadOrder(ctx: Caller, o: OrderAccessRow): boolean {
  return !o.deletedAt && !isBuyerCartDraft(o) && can(ctx.principal, "admin.orders.view");
}

/** orderReadVia (ADR-010 item 9): how the caller may read this order, or null (the caller answers 404). */
export function orderReadVia(ctx: Caller, o: OrderAccessRow): OrderReadVia | null {
  if (buyerCanReadOrder(ctx, o)) return "buyer";
  if (supplierCanReadOrder(ctx, o)) return "supplier";
  if (staffCanReadOrder(ctx, o)) return "staff";
  return null;
}

/** May the caller see this order (any path)? */
export function canReadOrder(ctx: Caller, o: OrderAccessRow): boolean {
  return orderReadVia(ctx, o) !== null;
}

// ---- List scopes (Prisma forms of the same rules) -----------------------------------------------------------------

/** ORD-05, BDASH-01: the buyer company's orders, Drafts included (WF-020 `status=draft`). */
export function buyerOrdersWhere(buyerCompanyId: string): Prisma.OrderWhereInput {
  return { buyerCompanyId, deletedAt: null };
}

/** Not a buyer's cart Draft (D6): any status but Draft, or a Convert-to-order Draft (D7). */
const notCartDraft = (): Prisma.OrderWhereInput["OR"] => [{ status: { not: "draft" } }, { inquiryId: { not: null } }];

/** SORD-01: the supplier's orders, never a buyer's cart Draft (D6); Convert-to-order Drafts are included (D7). */
export function supplierOrdersWhere(supplierId: string): Prisma.OrderWhereInput {
  return { supplierId, deletedAt: null, OR: notCartDraft() };
}

/** AORD-01, ASHP-01: every live order except buyers' cart Drafts (R-3). */
export function staffOrdersWhere(): Prisma.OrderWhereInput {
  return { deletedAt: null, OR: notCartDraft() };
}

/**
 * The SQL form of `staffOrdersWhere` for raw queries over `orders` (the AORD-01 monitor CTE, AORD-03 lifecycle counts):
 * `alias` is the table alias the query uses, or null for an unaliased `orders`.
 */
export function staffOrderScopeSql(alias: "o" | null): Prisma.Sql {
  const c = (col: string) => Prisma.raw(alias ? `${alias}.${col}` : col);
  return Prisma.sql`${c("deleted_at")} IS NULL AND NOT (${c("status")} = 'draft' AND ${c("inquiry_id")} IS NULL)`;
}

// ---- Write gates --------------------------------------------------------------------------------------------------

type ImpersonationCaller = { impersonation?: unknown };

/**
 * BR-IMP-02: every M4 order / shipment / document / message write is refused during a "view as" overlay with 403
 * `impersonation_read_only`, before any lock. `route()` already refuses mutating methods; the state service and every
 * write service call this again (defence in depth, ADR-010 item 9).
 */
export function assertOrderWriteAllowed(ctx: ImpersonationCaller): void {
  // ADR-011 item 10: the shared write gate (http/write-gate.ts) holds the rule; this is its M4 name.
  assertWriteAllowed(ctx);
}

/** Lifecycle statuses from Accepted onward ("active orders continue", BR-SUP-04; BR-SUP-06 / BR-SUP-07). */
export const ORDER_STATUSES_FROM_ACCEPTED: readonly string[] = [
  "accepted",
  "processing",
  "ready_for_shipment",
  "shipped",
  "in_transit",
  "delivered",
  "payment_cleared",
  "completed",
];

/** The order facts the suspended-supplier gate reads. */
export interface SupplierWriteOrder {
  status: string;
  /** For a held order, the status it was held from (O5). */
  onHoldFromStatus?: string | null;
  /** The supplier company's current status (fresh from the database). */
  supplierStatus: string;
}

/** `accept` is SORD-03; `write` is every other supplier order or shipment write. */
export type SupplierOrderWriteAction = "accept" | "write";

const fromAccepted = (o: SupplierWriteOrder) =>
  ORDER_STATUSES_FROM_ACCEPTED.includes(o.status) ||
  (o.status === "on_hold" && !!o.onHoldFromStatus && ORDER_STATUSES_FROM_ACCEPTED.includes(o.onHoldFromStatus));

/**
 * BR-SUP-04 (approved) with the B-25 / B-90 off-behaviour (ADR-010 item 9): may a member of the order's supplier make
 * this write? Never during impersonation. A non-suspended supplier always may (the route and the state service decide
 * the rest). For a suspended supplier:
 * - both flags off (the approved rules only): every order and shipment write continues, accept included;
 * - FF_SUSPENDED_SUPPLIER_ORDERS on (BR-SUP-07, B-90): SORD-03 accept is refused; orders from Accepted onward continue;
 * - FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS on (BR-SUP-06, B-25): only orders from Accepted onward are writable.
 */
export function supplierOrderWriteAllowed(
  ctx: ImpersonationCaller,
  order: SupplierWriteOrder,
  flags: Partial<Record<FlagKey, boolean>>,
  action: SupplierOrderWriteAction = "write",
): boolean {
  if (ctx.impersonation) return false;
  if (order.supplierStatus !== "suspended") return true;
  if (flags.FF_SUSPENDED_SUPPLIER_ORDERS && action === "accept") return false;
  if (flags.FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS && !fromAccepted(order)) return false;
  return true;
}

/** Throwing form: 403 `impersonation_read_only`, else 409 `supplier_suspended` (flag-on only, ADR-010 item 11). */
export function assertSupplierOrderWriteAllowed(
  ctx: ImpersonationCaller,
  order: SupplierWriteOrder,
  flags: Partial<Record<FlagKey, boolean>>,
  action: SupplierOrderWriteAction = "write",
): void {
  assertOrderWriteAllowed(ctx);
  if (!supplierOrderWriteAllowed(ctx, order, flags, action)) {
    throw conflict("supplier_suspended", "This supplier is suspended, so this order can't be changed now.");
  }
}

// ---- Self-orders (BR-ORD-38 proposed, B-95; FF_BLOCK_SELF_ORDERS, off; T4-43) ---------------------------------------

type MembershipCaller = { memberships: readonly { companyKind: "buyer" | "supplier"; companyId: string }[] };

/** The acting user is a member of both the buyer company and the supplier company of the order. */
export function isSelfOrder(ctx: MembershipCaller, buyerCompanyId: string, supplierId: string): boolean {
  return (
    ctx.memberships.some((m) => m.companyKind === "buyer" && m.companyId === buyerCompanyId) &&
    ctx.memberships.some((m) => m.companyKind === "supplier" && m.companyId === supplierId)
  );
}

/**
 * B-95 proposed default: with FF_BLOCK_SELF_ORDERS on, placing, requesting or creating an order (ORD-01, ORD-03,
 * ORD-13, SINQ-08, BQT-06 accept) is 403 `self_order` when the acting user belongs to both companies. Off: allowed (no
 * approved rule forbids it).
 */
export function assertNotSelfOrder(
  ctx: MembershipCaller,
  buyerCompanyId: string,
  supplierId: string,
  flags: Partial<Record<FlagKey, boolean>>,
): void {
  if (flags.FF_BLOCK_SELF_ORDERS !== true || !isSelfOrder(ctx, buyerCompanyId, supplierId)) return;
  throw forbidden("self_order", "You belong to both companies, so you can't order from your own supplier company.");
}

/** BR-SUP-04: staff surfaces flag orders of a suspended supplier ("Supplier suspended"). */
export const supplierSuspendedFlag = (supplierStatus: string): boolean => supplierStatus === "suspended";
