// Labels and URL helpers for the supplier inquiry screens (WF-044 list, WF-045 detail; spec 05 §7). Pure: no React,
// no network, so the unit tests cover them directly.
import type { ApiFailure, InquiryTab } from "./api";

export const LIST_PATH = "/supplier/inquiries";

/** SINQ-01 tabs (the buyer's tab set, 04 §8); "Awaiting reply" is the WF-044 wording for `awaiting_supplier`. */
export const INQUIRY_TABS: readonly { tab: InquiryTab; label: string }[] = [
  { tab: "all", label: "All" },
  { tab: "unread", label: "Unread" },
  { tab: "awaiting_supplier", label: "Awaiting reply" },
  { tab: "replied", label: "Replied" },
  { tab: "closed", label: "Closed" },
];

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `?tab=` → a valid tab, or "all". */
export function inquiryTab(value: string | string[] | undefined): InquiryTab {
  const v = first(value);
  return INQUIRY_TABS.some((t) => t.tab === v) ? (v as InquiryTab) : "all";
}

/** `?q=` trimmed to the contract's 200 characters. */
export function searchText(value: string | string[] | undefined): string {
  return (first(value) ?? "").trim().slice(0, 200);
}

/** `?assignee=` → `me`, `unassigned`, a member user id (BR-INQ-10), or null (everyone). */
export function assigneeFilter(value: string | string[] | undefined): string | null {
  const v = first(value)?.trim();
  if (!v) return null;
  if (v === "me" || v === "unassigned") return v;
  return UUID.test(v) ? v.toLowerCase() : null;
}

export interface InboxView {
  tab: InquiryTab;
  q: string;
  assignee: string | null;
}

/** The list query carried from the list into the thread, so the list pane keeps its view. */
export function inboxQuery(v: InboxView): string {
  const p = new URLSearchParams();
  if (v.tab !== "all") p.set("tab", v.tab);
  if (v.q) p.set("q", v.q);
  if (v.assignee) p.set("assignee", v.assignee);
  const s = p.toString();
  return s ? `?${s}` : "";
}

export const inboxHref = (v: InboxView) => `${LIST_PATH}${inboxQuery(v)}`;
export const threadHref = (id: string, v: InboxView) =>
  `${LIST_PATH}/${encodeURIComponent(id)}${inboxQuery(v)}`;

/** WF-045 "Send quotation" → the T3-28 composer prefilled from the inquiry (SINQ-02 source panel). */
export const sendQuotationHref = (id: string) =>
  `/supplier/quotations/new?inquiry=${encodeURIComponent(id)}`;
export const quotationHref = (id: string) => `/supplier/quotations/${encodeURIComponent(id)}`;

/** Public product page, only while the product is public (TradeProductRef.public, BR-DISC-05). */
export const productPath = (p: { id: string; slug?: string | null; public?: boolean }) =>
  p.public && p.slug ? `/p/${p.slug}-${p.id}` : null;

/** English country name for an ISO code (CLDR via Intl.DisplayNames). */
export function countryLabel(code: string | null | undefined): string | null {
  if (!code) return null;
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code.toUpperCase()) ?? code;
  } catch {
    return code;
  }
}

/** components/schemas/BuyerBusinessType (the words of the buyer's company settings). */
const BUSINESS_TYPE_LABELS: Record<string, string> = {
  importer: "Importer",
  brand: "Brand",
  retailer: "Retailer",
  wholesaler: "Wholesaler",
  sourcing_agent: "Sourcing agent",
  distributor: "Distributor",
};
export const businessTypeLabel = (v: string | null | undefined) =>
  v ? (BUSINESS_TYPE_LABELS[v] ?? v) : null;

export const qtyText = (n: number | null | undefined, unit: string | null | undefined) =>
  n === null || n === undefined ? null : `${n.toLocaleString("en-US")}${unit ? ` ${unit}` : ""}`;

/** The order as plain text, "ORD-… · Pending Supplier Acceptance" (CTO D2 wording; screens link the id since T5-00). */
export const orderText = (o: { id: string } | null | undefined) =>
  o ? `${o.id} · Pending Supplier Acceptance` : null;

export type InquiryAction = "reply" | "note" | "assign" | "close" | "load" | "convert";

const ACTION_VERB: Record<InquiryAction, string> = {
  reply: "send your reply",
  note: "add the internal note",
  assign: "change the assignee",
  close: "close this inquiry",
  load: "load this",
  convert: "create the order",
};

/** A failed inquiry action in words that say what happened and what to do next (spec 10). */
export function describeInquiryFailure(f: ApiFailure, action: InquiryAction): string {
  if (f.status === 0) return "We couldn't reach Tenzen. Check your connection and try again.";
  if (f.status === 401) return "Your session has ended. Sign in again to continue.";
  if (f.status === 403) {
    if (f.reason === "impersonation_read_only")
      return "You're viewing this account as support. Changes are turned off.";
    if (f.reason === "supplier_suspended")
      return f.message ?? "Your company account is suspended, so changes are turned off.";
    return "Your role doesn't allow this action. Ask your company Owner for access.";
  }
  if (f.status === 404) return "This inquiry is no longer available.";
  if (f.status === 429) return "Too many requests in a short time. Wait a moment and try again.";
  if (f.status === 409) {
    if (f.reason === "invalid_state_transition")
      return action === "convert"
        ? "This inquiry was already converted to an order or closed meanwhile. We've reloaded it."
        : "This inquiry changed meanwhile (it may be closed). We've reloaded it.";
    if (f.reason === "upload_in_use")
      return "One of the files is already attached elsewhere. Remove it and attach it again.";
    return f.message ?? "This inquiry changed meanwhile. We've reloaded it.";
  }
  if (f.status === 422) {
    const issue = f.issues[0];
    if (issue?.code === "invalid_upload" || f.reason === "invalid_upload")
      return "One of the files can't be attached. Remove it and upload it again.";
    if (issue?.message) return issue.message;
  }
  return `We couldn't ${ACTION_VERB[action]}. Try again in a moment.`;
}
