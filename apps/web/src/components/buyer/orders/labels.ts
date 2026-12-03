// Labels and URL state for the buyer order and shipment screens (WF-025..027, WF-095). Pure: no React, so unit tests
// and server pages can import it.
import { BUYER_SHIPMENT_TABS, ORDER_STATUSES, supplierIdSchema, type OrderStatus } from "@tenzen/shared";
import { getStatus } from "@tenzen/ui";

export type { OrderStatus };
export type BuyerShipmentTabValue = (typeof BUYER_SHIPMENT_TABS)[number];

/** Payment terms (BR-PAY-10; RFQ payment preference codes). */
export const PAYMENT_TERMS_LABELS: Record<string, string> = {
  tt: "T/T",
  lc_at_sight: "L/C at sight",
  dp: "D/P",
  tt_30_70: "30/70 T/T",
};

export const orderStatusLabel = (s: string) => getStatus("order", s).label;
export const paymentStatusLabel = (s: string) => getStatus("payment", s).label;

/** The status filter options of WF-025, in lifecycle order (spec 08 §B names). */
export const ORDER_STATUS_OPTIONS: readonly { value: OrderStatus; label: string }[] = ORDER_STATUSES.map(
  (s) => ({ value: s, label: orderStatusLabel(s) }),
);

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export interface OrderListFilters {
  status: OrderStatus | null;
  supplierId: string | null;
  createdFrom: string | null;
  createdTo: string | null;
  q: string;
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** Reads the WF-025 filters from the URL; unknown or malformed values are ignored (never a 422 on the page). */
export function orderFiltersFrom(sp: Record<string, string | string[] | undefined>): OrderListFilters {
  const status = one(sp.status);
  const supplier = one(sp.supplier);
  const from = one(sp.from);
  const to = one(sp.to);
  const q = (one(sp.q) ?? "").trim().slice(0, 200);
  return {
    status: status && (ORDER_STATUSES as readonly string[]).includes(status) ? (status as OrderStatus) : null,
    supplierId: supplier && supplierIdSchema.safeParse(supplier).success ? supplier : null,
    createdFrom: from && ISO_DAY.test(from) ? from : null,
    createdTo: to && ISO_DAY.test(to) ? to : null,
    q,
  };
}

/** `/buyer/orders` with the filters as query parameters (empty ones dropped). */
export function ordersHref(f: Partial<OrderListFilters>): string {
  const p = new URLSearchParams();
  if (f.status) p.set("status", f.status);
  if (f.supplierId) p.set("supplier", f.supplierId);
  if (f.createdFrom) p.set("from", f.createdFrom);
  if (f.createdTo) p.set("to", f.createdTo);
  if (f.q) p.set("q", f.q);
  const s = p.toString();
  return s ? `/buyer/orders?${s}` : "/buyer/orders";
}

export const filtersActive = (f: OrderListFilters) =>
  !!(f.status || f.supplierId || f.createdFrom || f.createdTo || f.q);

/** `/buyer/shipments` tabs (BSHP-03, D9). */
export const SHIPMENT_TABS: readonly { tab: BuyerShipmentTabValue; label: string }[] = [
  { tab: "all", label: "All" },
  { tab: "active", label: "Active" },
  { tab: "delayed", label: "Delayed" },
  { tab: "missing_tracking", label: "Missing tracking" },
  { tab: "delivered", label: "Delivered" },
];

export function shipmentTab(v: string | string[] | undefined): BuyerShipmentTabValue {
  const t = one(v);
  return t && (BUYER_SHIPMENT_TABS as readonly string[]).includes(t) ? (t as BuyerShipmentTabValue) : "all";
}

export function shipmentsHref(tab: BuyerShipmentTabValue, q: string): string {
  const p = new URLSearchParams();
  if (tab !== "all") p.set("tab", tab);
  if (q) p.set("q", q);
  const s = p.toString();
  return s ? `/buyer/shipments?${s}` : "/buyer/shipments";
}

export const searchText = (v: string | string[] | undefined) => (one(v) ?? "").trim().slice(0, 200);

/** `YYYY-MM-DD` → an ISO instant at UTC midnight, for DateText (dates display as `24 Nov 2026`). */
export const dayInstant = (d: string) => (ISO_DAY.test(d) ? `${d}T00:00:00Z` : d);

/** Country code → English name ("DE" → "Germany"). */
export function countryName(code: string | null | undefined): string | null {
  if (!code) return null;
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code.toUpperCase()) ?? code;
  } catch {
    return code;
  }
}

/** Plain-language copy for an order action failure (spec 10: never blames the user, always a way forward). */
export function describeOrderActionFailure(
  f: { status: number; reason: string | null; code: string | null; message: string | null; details: Record<string, unknown>; requestId: string | null },
  fallback: string,
): string {
  if (f.status === 0) return "We couldn't reach Tenzen. Check your connection and try again.";
  if (f.status === 401) return "Your session has ended. Sign in again to continue.";
  if (f.status === 403) {
    if (f.reason === "impersonation_read_only") return "You're viewing as this user, which is read-only.";
    if (f.reason === "email_not_verified") return "Verify your email address first, then try again.";
    return "Your role doesn't allow this action. Ask your company Owner for access.";
  }
  if (f.status === 409) {
    if (f.details.effectiveStatus === "cancelled")
      return "This order was not accepted in time and counts as cancelled. Reload to see its current status.";
    if (f.details.deliveryConfirmedAt) return "Delivery was already confirmed. Reload to see the latest status.";
    return "This order changed meanwhile. Reload to see its current status and try again.";
  }
  if (f.status === 429) return "Too many requests in a short time. Wait a moment and try again.";
  if (f.status === 422) {
    const issue = (f.details.issues as { message?: string }[] | undefined)?.[0]?.message;
    return issue ?? f.message ?? fallback;
  }
  if (f.status >= 500)
    return `Something went wrong on our side. Try again in a moment${f.requestId ? ` (reference ${f.requestId})` : ""}.`;
  return f.message ?? fallback;
}
