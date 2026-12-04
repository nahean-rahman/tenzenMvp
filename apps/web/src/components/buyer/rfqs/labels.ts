// Display labels and failure copy for the buyer RFQ screens (WF-016, WF-017). Labels come from spec 04 §9 (the RFQ
// form vocabulary) and STATUS_MAP; nothing here decides what a user may do (the server's `actions` do that).
import { getStatus, type StatusDomain } from "@tenzen/ui";
import type {
  ApiFailure,
  BuyerRfqTab,
  RfqFrequency,
  RfqPaymentPreference,
  RfqShippingMethod,
  RfqVisibility,
} from "./api";

/** RFQ-04 tabs in spec 04 §9 order; `all` is the request without `tab`. */
export const RFQ_TABS: readonly { tab: BuyerRfqTab | "all"; label: string }[] = [
  { tab: "all", label: "All" },
  { tab: "draft", label: "Draft" },
  { tab: "open", label: "Open" },
  { tab: "quoting", label: "Quoting" },
  { tab: "awarded", label: "Awarded" },
  { tab: "closed", label: "Closed" },
  { tab: "expired", label: "Expired" },
];

/** `?tab=` → a known tab, else `all`. */
export function rfqTab(value: string | string[] | undefined): BuyerRfqTab | "all" {
  const v = Array.isArray(value) ? value[0] : value;
  return RFQ_TABS.some((t) => t.tab === v) ? (v as BuyerRfqTab | "all") : "all";
}

export const VISIBILITY_LABELS: Record<RfqVisibility, string> = {
  all_verified: "All verified suppliers",
  exporters_only: "Verified Exporters only",
  invited: "Invited suppliers only",
};
export const FREQUENCY_LABELS: Record<RfqFrequency, string> = {
  one_time: "One-time",
  recurring: "Recurring",
};
export const SHIPPING_METHOD_LABELS: Record<RfqShippingMethod, string> = {
  sea_fcl: "Sea (FCL)",
  sea_lcl: "Sea (LCL)",
  air: "Air",
  courier: "Courier",
};
export const PAYMENT_PREFERENCE_LABELS: Record<RfqPaymentPreference, string> = {
  tt: "T/T",
  lc_at_sight: "L/C at sight",
  dp: "D/P",
  tt_30_70: "30/70 T/T",
};

/** Timeline entry text (RFQ-05 `timeline[].status`; `order_created` is the D2 order step). */
export function timelineLabel(status: string): string {
  return status === "order_created" ? "Order Created" : getStatus("rfq", status).label;
}

/** "ORD-24018 · Pending Supplier Acceptance": the order as plain text (toasts and timeline notes; CTO D2 wording). */
export function orderText(order: { id: string; status: string }): string {
  return `${order.id} · ${getStatus("order", order.status).label}`;
}

/** English country name for an ISO code, the code itself when unknown. */
export function countryLabel(code: string | null | undefined): string | null {
  if (!code) return null;
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code.toUpperCase()) ?? code;
  } catch {
    return code;
  }
}

const statusLabel = (domain: StatusDomain, s: unknown) =>
  typeof s === "string" ? getStatus(domain, s).label : null;

/**
 * Copy for a failed RFQ or quotation action (spec 10, never blaming). A 409 means the record moved since the page
 * loaded (another teammate, a supplier revision, the deadline passing): say what it is now, and the caller reloads.
 */
export function describeActionFailure(f: ApiFailure, subject: "rfq" | "quotation"): string {
  if (f.status === 0) return "We couldn't reach Tenzen. Check your connection and try again.";
  if (f.status === 401) return "Your session has ended. Sign in again to continue.";
  if (f.status === 403) {
    if (f.reason === "impersonation_read_only")
      return "You're viewing this account as support. Changes are turned off.";
    if (f.reason === "email_not_verified")
      return "Verify your email address before accepting a quotation.";
    return "Your role doesn't allow this action. Ask your company Owner for access.";
  }
  if (f.status === 404) return "This record is no longer available. It may have been deleted.";
  if (f.status === 429) return "Too many requests in a short time. Wait a moment and try again.";
  if (f.status === 409) {
    if (f.reason === "stale_version")
      return "Someone else changed this RFQ. We've loaded the latest version; check it and try again.";
    if (f.reason === "fx_rate_unavailable")
      return "We can't create the order right now because today's exchange rate isn't available. Try again later.";
    if (f.reason === "idempotency_in_progress")
      return "Your earlier request is still being processed. Wait a moment, then reload the page.";
    if (f.reason === "concurrent_update")
      return "Someone else is changing this RFQ right now. Wait a moment and try again.";
    if (f.reason === "invalid_state_transition") {
      const entity =
        f.details.entity === "rfq"
          ? "rfq"
          : f.details.entity === "quotation"
            ? "quotation"
            : subject;
      const now = statusLabel(entity, f.details.effectiveStatus ?? f.details.currentStatus);
      const noun = entity === "rfq" ? "This RFQ" : "This quotation";
      return now
        ? `${noun} changed since you opened this page: it is now ${now}. We've loaded the latest details.`
        : `${noun} changed since you opened this page. We've loaded the latest details.`;
    }
    return f.message ?? "This record changed meanwhile. We've loaded the latest details.";
  }
  if (f.status === 422) return f.issues[0]?.message ?? f.message ?? "Check the highlighted fields.";
  const ref = f.requestId ? ` (reference ${f.requestId})` : "";
  if (f.status >= 500) return `Something went wrong on our side. Try again in a moment${ref}.`;
  return f.message ?? `That didn't work. Try again${ref}.`;
}
