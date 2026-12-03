// ADR-010 item 9 (order-access, masking): payment-record amounts are sent only to callers holding a finance key for
// that order (BR-FIN-11/12; ROLES "Masked (M) semantics"; scope §7 "masked payment amounts for supplier roles without
// `supplier.finance.view`"):
// - `buyer.finance.view` for the order's buyer company (owner, manager, viewer),
// - `supplier.finance.view` for the order's supplier (owner, manager, finance; never sales, logistics, viewer),
// - `admin.finance.amounts.view` (Super Admin, Finance, Dispute Manager; never Operations, Support, Verification,
//   Moderator).
// Without one, the amount is `null` with `masked: true`, never `0`, and the value is never sent. Order totals and line
// prices are never masked for anyone who may read the order (B-28), and the payment STATUS is visible to every reader.
import { can, type Principal } from "@tenzen/shared";
import type { OrderAccessRow } from "./order";

type Caller = { principal: Principal };
type OrderParties = Pick<OrderAccessRow, "buyerCompanyId" | "supplierId">;

/** May the caller see the payment amounts of this order? */
export function mayViewOrderPaymentAmounts(ctx: Caller, order: OrderParties): boolean {
  const p = ctx.principal;
  return (
    can(p, "buyer.finance.view", { buyerCompanyId: order.buyerCompanyId }) ||
    can(p, "supplier.finance.view", { supplierCompanyId: order.supplierId }) ||
    can(p, "admin.finance.amounts.view")
  );
}

export interface MoneyDto {
  amountMinor: number;
  currency: string;
}

const money = (minor: bigint, currency: string): MoneyDto => ({ amountMinor: Number(minor), currency });

/** The payment columns the DTO reads. */
export interface OrderPaymentRow {
  id: string;
  status: string;
  amountMinor: bigint;
  receivedAmountMinor: bigint;
  currency: string;
  receivedAt: Date | null;
  clearanceEligibleAt: Date | null;
  clearedAt: Date | null;
  createdAt: Date;
}

export const orderPaymentSelect = {
  id: true,
  status: true,
  amountMinor: true,
  receivedAmountMinor: true,
  currency: true,
  receivedAt: true,
  clearanceEligibleAt: true,
  clearedAt: true,
  createdAt: true,
} as const;

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/**
 * components/schemas/OrderPayment for this caller (D1): amounts only with a finance key for the order, otherwise
 * `amount: null, receivedAmount: null, masked: true`. Call only after the order access check passed.
 */
export function orderPaymentDto(ctx: Caller, order: OrderParties, p: OrderPaymentRow) {
  const visible = mayViewOrderPaymentAmounts(ctx, order);
  return {
    id: p.id,
    status: p.status,
    amount: visible ? money(p.amountMinor, p.currency) : null,
    receivedAmount: visible ? money(p.receivedAmountMinor, p.currency) : null,
    masked: !visible,
    receivedAt: iso(p.receivedAt),
    clearanceEligibleAt: iso(p.clearanceEligibleAt),
    clearedAt: iso(p.clearedAt),
    createdAt: p.createdAt.toISOString(),
  };
}

/** Any other payment-record amount on an order surface: the value or `{ amount: null, masked: true }`. */
export function maskedOrderAmount(ctx: Caller, order: OrderParties, minor: bigint, currency: string) {
  return mayViewOrderPaymentAmounts(ctx, order)
    ? { amount: money(minor, currency), masked: false as const }
    : { amount: null, masked: true as const };
}
