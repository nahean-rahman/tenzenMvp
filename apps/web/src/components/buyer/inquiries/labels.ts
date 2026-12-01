// Display labels, URLs and failure copy for the buyer inquiry screens (WF-019) and the received-quotations list.
// Tab labels come from spec 04 §8, report reasons from spec 06 §8; nothing here decides what a user may do (the
// server's `actions` do that).
import { getStatus } from "@tenzen/ui";
import type { ApiFailure, BuyerInquiryTab, QuotationSort, TradeFlagReason } from "./api";

/** INQ-02 tabs in spec 04 §8 order. */
export const INQUIRY_TABS: readonly { tab: BuyerInquiryTab; label: string }[] = [
  { tab: "all", label: "All" },
  { tab: "unread", label: "Unread" },
  { tab: "awaiting_supplier", label: "Awaiting supplier" },
  { tab: "replied", label: "Replied" },
  { tab: "closed", label: "Closed" },
];

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** `?tab=` → a known tab, else `all`. */
export function inquiryTab(value: string | string[] | undefined): BuyerInquiryTab {
  const v = first(value);
  return INQUIRY_TABS.some((t) => t.tab === v) ? (v as BuyerInquiryTab) : "all";
}

/** `?q=` trimmed to the contract's 200 characters. */
export function searchText(value: string | string[] | undefined): string {
  return (first(value) ?? "").trim().slice(0, 200);
}

/** The inbox query (`tab`, `q`) carried from the list into the thread so the list pane keeps its view. */
export function inboxQuery(tab: BuyerInquiryTab, q: string): string {
  const p = new URLSearchParams();
  if (tab !== "all") p.set("tab", tab);
  if (q) p.set("q", q);
  const s = p.toString();
  return s ? `?${s}` : "";
}
export const inboxHref = (tab: BuyerInquiryTab, q: string) =>
  `/buyer/inquiries${inboxQuery(tab, q)}`;
export const threadHref = (id: string, tab: BuyerInquiryTab = "all", q = "") =>
  `/buyer/inquiries/${encodeURIComponent(id)}${inboxQuery(tab, q)}`;

/** Spec 06 §8 flag reasons (INQ-10 `reason`). */
export const REPORT_REASONS: readonly { value: TradeFlagReason; label: string }[] = [
  { value: "spam", label: "Spam" },
  { value: "off_platform_payment", label: "Off-platform payment attempt" },
  { value: "abusive", label: "Abusive" },
];

/** BQT-01 sort options (contract `sort`). */
export const QUOTATION_SORTS: readonly { value: QuotationSort; label: string }[] = [
  { value: "updated_desc", label: "Recently updated" },
  { value: "valid_until_asc", label: "Validity, soonest first" },
  { value: "total_asc", label: "Total, lowest first" },
];
export function quotationSort(value: string | string[] | undefined): QuotationSort {
  const v = first(value);
  return QUOTATION_SORTS.some((s) => s.value === v) ? (v as QuotationSort) : "updated_desc";
}
export function quotationSource(value: string | string[] | undefined): "rfq" | "inquiry" | null {
  const v = first(value);
  return v === "rfq" || v === "inquiry" ? v : null;
}

/** "PRD page" and "supplier profile" paths (public routes). */
export const productPath = (p: { slug: string | null; id: string }) =>
  p.slug ? `/p/${p.slug}-${p.id}` : null;
export const supplierPath = (s: { slug: string; id: string }) => `/s/${s.slug}-${s.id}`;

export type InquiryAction = "message" | "request_quotation" | "convert_to_rfq" | "close" | "report";

const ACTION_VERB: Record<InquiryAction, string> = {
  message: "send your message",
  request_quotation: "request a quotation",
  convert_to_rfq: "convert this inquiry",
  close: "close this inquiry",
  report: "send your report",
};

/**
 * Copy for a failed inquiry action (spec 10, never blaming). A 409 means the inquiry moved since the page loaded
 * (the supplier closed it, a teammate converted it): say what it is now; the caller reloads.
 */
export function describeInquiryFailure(f: ApiFailure, action: InquiryAction): string {
  if (f.status === 0) return "We couldn't reach Tenzen. Check your connection and try again.";
  if (f.status === 401) return "Your session has ended. Sign in again to continue.";
  if (f.status === 403) {
    if (f.reason === "impersonation_read_only")
      return "You're viewing this account as support. Changes are turned off.";
    return "Your role doesn't allow this action. Ask your company Owner for access.";
  }
  if (f.status === 404) return "This inquiry is no longer available.";
  if (f.status === 429) return "Too many requests in a short time. Wait a moment and try again.";
  if (f.status === 409) {
    if (f.reason === "already_exists")
      return "You've already reported this inquiry. Tenzen staff are reviewing it.";
    if (f.reason === "upload_in_use")
      return "One of the files is already attached elsewhere. Remove it and attach it again.";
    if (f.reason === "idempotency_in_progress")
      return "Your earlier request is still being processed. Wait a moment, then reload the page.";
    if (f.reason === "concurrent_update")
      return "Someone else is changing this inquiry right now. Wait a moment and try again.";
    if (f.reason === "invalid_state_transition") {
      const s = f.details.effectiveStatus ?? f.details.currentStatus;
      const now = typeof s === "string" ? getStatus("inquiry", s).label : null;
      return now
        ? `This inquiry changed since you opened it: it is now ${now}. We've loaded the latest details.`
        : "This inquiry changed since you opened it. We've loaded the latest details.";
    }
    return f.message ?? "This inquiry changed meanwhile. We've loaded the latest details.";
  }
  if (f.status === 422) {
    if (f.issues.some((i) => i.code === "invalid_upload"))
      return "One of the files can't be attached. Use PDF, JPG, PNG, WEBP or XLSX files up to 20 MB.";
    return f.issues[0]?.message ?? f.message ?? "Check the highlighted fields.";
  }
  const ref = f.requestId ? ` (reference ${f.requestId})` : "";
  if (f.status >= 500) return `Something went wrong on our side. Try again in a moment${ref}.`;
  return f.message ?? `We couldn't ${ACTION_VERB[action]}. Try again${ref}.`;
}
