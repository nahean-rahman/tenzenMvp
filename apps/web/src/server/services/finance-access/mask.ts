// ADR-011 item 9 (CTO D11, D13; BR-FIN-11/12, BR-TKT-11): the ONLY amount-visibility rule for M5 DTOs (PAY, STL, INV,
// SFIN, ADSP, ADASH, TKT-04/14, AUD-02). Masked = `null` + `masked: true`, never 0.
// - Parties: `buyer.finance.view` / `supplier.finance.view` for the order (order-access `mayViewOrderPaymentAmounts`).
// - Staff: `admin.finance.amounts.view` (Super Admin, Finance, Dispute Manager).
// - During impersonation the result is ANDed with the IMPERSONATING staff user's own `admin.finance.amounts.view`, so
//   Support viewing as a supplier Finance user stays masked (D13).
// Order totals and line prices stay visible to anyone who may read the order (B-28); payment STATUS is never masked.
import { can, type Principal } from "@tenzen/shared";
import { mayViewOrderPaymentAmounts } from "../order-access/mask";

/** A session (or anything with its principal and the optional "view as" overlay). */
export interface FinanceCaller {
  principal: Principal;
  impersonation?: { staff: { principal: Principal } } | null;
}

export interface MoneyDto {
  amountMinor: number;
  currency: string;
}

/** D13: the impersonating staff member's own right to see amounts (true outside impersonation). */
function staffOwnAmountsRight(ctx: FinanceCaller): boolean {
  return !ctx.impersonation || can(ctx.impersonation.staff.principal, "admin.finance.amounts.view");
}

/** Staff amounts right (no order context): dashboards, settlements, audit diffs, ticket finance panels. */
export function mayViewStaffFinanceAmounts(ctx: FinanceCaller): boolean {
  return can(ctx.principal, "admin.finance.amounts.view") && staffOwnAmountsRight(ctx);
}

/** Amounts of one order's finance records (payment, invoice, dispute claim, refund) for this caller. */
export function mayViewFinanceAmounts(ctx: FinanceCaller, order: { buyerCompanyId: string; supplierId: string }): boolean {
  return mayViewOrderPaymentAmounts(ctx, order) && staffOwnAmountsRight(ctx);
}

/** Amounts of a supplier's settlement (SFIN-03/04 for `supplier.finance.view`; staff key otherwise). */
export function mayViewSettlementAmounts(ctx: FinanceCaller, s: { supplierId: string }): boolean {
  return (
    (can(ctx.principal, "supplier.finance.view", { supplierCompanyId: s.supplierId }) || can(ctx.principal, "admin.finance.amounts.view")) &&
    staffOwnAmountsRight(ctx)
  );
}

export const moneyDto = (minor: bigint | number, currency: string): MoneyDto => ({ amountMinor: Number(minor), currency });

/** `{ amount, masked }` for one amount (`null` when no amount is stored). */
export function maskedMoney(visible: boolean, minor: bigint | number | null | undefined, currency: string): { amount: MoneyDto | null; masked: boolean } {
  if (!visible) return { amount: null, masked: true };
  return { amount: minor === null || minor === undefined ? null : moneyDto(minor, currency), masked: false };
}

/** Field names that carry money inside audit `before` / `after` and settings / dashboard blobs. */
const AMOUNT_KEY = /(minor|amount|total|gross|^net|netusd|fees?)$/i;

/**
 * AUD-02 / AUD-01 (ADR-011 item 9): masks money fields inside an audit `before` / `after` (or any JSON blob) for a
 * caller without the staff amounts right. Keys matching amount names get `null`; nested objects and arrays are walked.
 * Returns the value unchanged when the caller may see amounts, plus whether anything was masked.
 */
export function maskAuditAmounts(ctx: FinanceCaller, value: unknown): { value: unknown; masked: boolean } {
  if (mayViewStaffFinanceAmounts(ctx)) return { value, masked: false };
  let masked = false;
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        if (AMOUNT_KEY.test(k) && (typeof x === "number" || typeof x === "string" || typeof x === "bigint" || (x !== null && typeof x === "object"))) {
          out[k] = null;
          masked = true;
        } else out[k] = walk(x);
      }
      return out;
    }
    return v;
  };
  return { value: walk(value), masked };
}
