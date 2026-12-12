// Pure helpers of the M5 finance screens (T5-15): labels, date ranges, export validation, the actions a row offers and
// the settlement candidates. No React, no fetch, so they are unit-tested (format.test.ts). The server decides every
// rule again (clearance predicate, two-person approval, holds); these only choose what to offer.
import { formatDate, formatMoney, type Currency } from "@tenzen/shared";

export type MoneyLike = { amountMinor: number; currency: Currency | string };

/** PAY-04 views of the WF-071 clearance queue (`?view=`). */
export const CLEARANCE_VIEWS = ["all", "eligible", "upcoming", "blocked"] as const;
export type ClearanceViewKey = (typeof CLEARANCE_VIEWS)[number];

export const INVOICE_TYPE_LABEL: Record<string, string> = {
  proforma: "Proforma invoice",
  commercial: "Commercial invoice",
  platform_fee: "Platform fee invoice",
};
export const invoiceTypeLabel = (t: string) => INVOICE_TYPE_LABEL[t] ?? t;

/** BR-FIN-23 values, only shown while FF_INVOICE_STATUS is on (B-98). */
export const INVOICE_STATUS_LABEL: Record<string, string> = {
  unpaid: "Unpaid",
  partially_paid: "Partially Paid",
  paid: "Paid",
  overdue: "Overdue",
};

export const EXCEPTION_KIND_LABEL: Record<string, string> = {
  payment_on_hold: "Payment on hold",
  payment_refunded: "Payment refunded",
  payment_partially_refunded: "Payment partially refunded",
  cancelled_order_payment: "Cancelled order, payment awaiting",
  settlement_failed: "Settlement failed",
  settlement_awaiting_second_approval: "Awaiting second approval",
};
export const exceptionKindLabel = (k: string) => EXCEPTION_KIND_LABEL[k] ?? k;

/** The FinanceDashboard `statusTotals` keys in the 06 §11 order. */
export const DASHBOARD_STATUS_LABEL: Record<string, string> = {
  awaiting: "Awaiting payment",
  received: "Received",
  pending_clearance: "Pending clearance",
  cleared: "Cleared",
  settled: "Settled",
  exceptions: "Exceptions",
};

export const HOLD_SOURCE_LABEL: Record<string, string> = {
  finance: "Finance hold",
  dispute: "Dispute hold",
};

/** "2026-11-24" (contract `date`) → the instant at 00:00 UTC, for <DateText/>. */
export const isoDay = (d: string) => `${d}T00:00:00Z`;

/** `24 Nov 2026`, or "—" for a missing / invalid value. */
export function dateText(v: string | null | undefined): string {
  if (!v) return "—";
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(v) ? isoDay(v) : v;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : formatDate(d);
}

/** Settlement period "1 Nov 2026 – 30 Nov 2026" (one date when start = end). */
export function periodText(start: string, end: string): string {
  return start === end ? dateText(start) : `${dateText(start)} – ${dateText(end)}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-11" → "Nov 2026" (`short`: "Nov"). */
export function monthLabel(ym: string, short = false): string {
  const m = /^(\d{4})-(\d{2})$/.exec(ym);
  if (!m) return ym;
  const name = MONTHS[Number(m[2]) - 1] ?? m[2];
  return short ? name! : `${name} ${m[1]}`;
}

/** Money text, "Hidden" when masked, "—" when absent (never a fake value). */
export function moneyText(m: MoneyLike | null | undefined, masked?: boolean): string {
  if (masked) return "Hidden";
  if (!m) return "—";
  return formatMoney({ amountMinor: m.amountMinor, currency: m.currency as Currency });
}

/** Per-currency totals without conversion ("$12,400.00 · ৳ 1,20,000.00"); "—" when there are none. */
export function totalsText(
  totals: readonly MoneyLike[] | null | undefined,
  masked?: boolean,
): string {
  if (masked) return "Hidden";
  if (!totals || totals.length === 0) return "—";
  return totals.map((t) => moneyText(t)).join(" · ");
}

// ---- Date ranges (exports) -------------------------------------------------------------------------------------------

const DAY_MS = 86_400_000;
const isoDate = (t: number) => new Date(t).toISOString().slice(0, 10);

/** The last 30 days ending today (UTC), as ISO dates. */
export function defaultRange(now = Date.now()): { from: string; to: string } {
  return { from: isoDate(now - 29 * DAY_MS), to: isoDate(now) };
}

/** STL-10 / SFIN-05 range rule: both dates, from ≤ to, at most 366 days apart. Null when valid. */
export function rangeError(from: string, to: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to))
    return "Choose both a start and an end date.";
  const a = Date.parse(isoDay(from));
  const b = Date.parse(isoDay(to));
  if (Number.isNaN(a) || Number.isNaN(b)) return "Choose both a start and an end date.";
  if (a > b) return "The start date must be on or before the end date.";
  if ((b - a) / DAY_MS > 366) return "Choose a range of at most 366 days.";
  return null;
}

// ---- FX rate (FX-03) -------------------------------------------------------------------------------------------------

/** BR-FIN-15 / FxRateSet: a positive decimal with at most 12 integer and 8 fraction digits. Null when valid. */
export function fxRateError(raw: string): string | null {
  const v = raw.trim();
  if (!v) return "Enter the rate.";
  if (!/^[0-9]{1,12}(\.[0-9]{1,8})?$/.test(v))
    return "Enter a number such as 121.40, with at most 8 decimal places.";
  if (Number(v) <= 0) return "The rate must be greater than 0.";
  return null;
}

// ---- Row actions -----------------------------------------------------------------------------------------------------

export interface PaymentLike {
  status: string;
  receiptRecorded: boolean;
  clearance: { eligible: boolean };
  hold: { source: string } | null;
  settlement?: unknown;
}

/** What a Finance user may try on one payment row (PAY-03, PAY-05…07); the server re-checks every move. */
export function paymentActions(p: PaymentLike, canClear: boolean) {
  if (!canClear) return { recordReceipt: false, clear: false, hold: false, release: false };
  return {
    recordReceipt:
      p.status === "awaiting" || (p.status === "pending_clearance" && !p.receiptRecorded),
    clear: p.status === "pending_clearance" && p.clearance.eligible,
    hold: p.status === "received" || p.status === "pending_clearance",
    release: p.status === "on_hold" && p.hold?.source === "finance",
  };
}

export interface SettlementLike {
  status: string;
  requiresSecondApproval: boolean;
  firstApprovedBy: { id?: string | null } | null;
}

/**
 * Actions of a settlement list row (STL-04…07) for a caller with `admin.finance.settle`. The detail page uses the
 * server's `actions` instead; here the first approver of a two-person settlement is not offered Approve again.
 */
export function settlementRowActions(
  s: SettlementLike,
  canSettle: boolean,
  viewerId: string | null,
  /** B-106 (approved D-31): only a Finance user gives the second approval of a two-person settlement. */
  viewerIsFinance = true,
) {
  if (!canSettle) return { approve: false, markPaid: false, markFailed: false, retry: false };
  const firstIsViewer = !!viewerId && !!s.firstApprovedBy?.id && s.firstApprovedBy.id === viewerId;
  const second = s.requiresSecondApproval && !!s.firstApprovedBy;
  return {
    approve: s.status === "scheduled" && !(s.requiresSecondApproval && firstIsViewer) && !(second && !viewerIsFinance),
    markPaid: s.status === "processing",
    markFailed: s.status === "processing",
    retry: s.status === "failed",
  };
}

// ---- Settlement candidates (STL-02) ----------------------------------------------------------------------------------

export interface CandidatePayment {
  id: string;
  status: string;
  amount: MoneyLike | null;
  settlement: unknown;
  order: { id: string; supplier: { id: string; name: string } };
}

export interface CandidateGroup<P extends CandidatePayment> {
  key: string;
  supplierId: string;
  supplierName: string;
  currency: string;
  payments: P[];
  /** Sum in minor units of the currency (null when an amount is masked). */
  totalMinor: number | null;
}

/**
 * Cleared payments not yet in a settlement, grouped per supplier and currency (CTO D5: one batch = one supplier, one
 * currency). Groups sorted by supplier name, then currency.
 */
export function settlementCandidates<P extends CandidatePayment>(
  payments: readonly P[],
): CandidateGroup<P>[] {
  const groups = new Map<string, CandidateGroup<P>>();
  for (const p of payments) {
    if (p.status !== "cleared" || p.settlement) continue;
    const currency = p.amount?.currency ?? "—";
    const key = `${p.order.supplier.id}|${currency}`;
    let g = groups.get(key);
    if (!g) {
      g = {
        key,
        supplierId: p.order.supplier.id,
        supplierName: p.order.supplier.name,
        currency,
        payments: [],
        totalMinor: 0,
      };
      groups.set(key, g);
    }
    g.payments.push(p);
    g.totalMinor = g.totalMinor === null || !p.amount ? null : g.totalMinor + p.amount.amountMinor;
  }
  return [...groups.values()].sort(
    (a, b) => a.supplierName.localeCompare(b.supplierName) || a.currency.localeCompare(b.currency),
  );
}

/** Sum of the selected payments of one group (minor units), null when any amount is masked. */
export function selectedTotal(
  payments: readonly CandidatePayment[],
  selected: ReadonlySet<string>,
): number | null {
  let sum = 0;
  for (const p of payments) {
    if (!selected.has(p.id)) continue;
    if (!p.amount) return null;
    sum += p.amount.amountMinor;
  }
  return sum;
}

/** "Last 4" bank text per BR-FIN-14 ("•••• 4417"), "Not on file" when missing. */
export const bankText = (last4: string | null | undefined) =>
  last4 ? `•••• ${last4}` : "Not on file";

// ---- Audit history ---------------------------------------------------------------------------------------------------

const AUDIT_LABEL: Record<string, string> = {
  "payment.received": "Payment receipt recorded",
  "payment.receipt_recorded": "Payment receipt recorded",
  "payment.cleared": "Payment cleared",
  "payment.on_hold": "Payment put on hold",
  "payment.released": "Hold released",
  "payment.hold_source_changed": "Hold moved to the dispute",
  "payment.hold_from_status_changed": "Delivery confirmed during the hold",
  "payment.refunded": "Refund recorded",
  "payment.partially_refunded": "Partial refund recorded",
  "payment.settled": "Payment settled",
  "order.payment_cleared": "Order moved to Payment Cleared",
  "order.completed": "Order completed",
  "invoice.created": "Invoice recorded",
  "settlement.created": "Settlement created",
  "settlement.first_approved": "First approval recorded",
  "settlement.approved": "Settlement approved",
  "settlement.paid": "Marked paid",
  "settlement.failed": "Marked failed",
  "settlement.retried": "Payout retried",
  "settlement.reconciled": "Reconciled",
  "fx_rate.updated": "Rate updated",
};

/** Plain words for an audit action ("payment.on_hold" → "Payment put on hold"; unknown → "Payment on hold"). */
export function auditActionLabel(action: string): string {
  const known = AUDIT_LABEL[action];
  if (known) return known;
  const words = action.replace(/[._]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : action;
}

/** The message for a refused clearance (PAY-05 409 `details.blockedBy`). */
export function clearRefusalText(blockedBy: unknown): string | null {
  switch (blockedBy) {
    case "not_yet":
      return "This payment isn't eligible yet: clearance opens 3 days after delivery is confirmed.";
    case "dispute":
      return "An open dispute holds clearance. It can be cleared once the dispute is resolved or closed.";
    case "hold":
      return "The payment is on hold. Release the hold before clearing it.";
    case "not_pending":
      return "This payment is no longer pending clearance. Reload to see its current status.";
    default:
      return null;
  }
}
