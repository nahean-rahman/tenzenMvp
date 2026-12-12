// Supplier order screens (WF-049, WF-050): list tabs, URL state and failure wording. Pure functions (unit-tested).
import type { OrderStatus } from "@tenzen/shared";
import type { ApiFailure } from "@/components/supplier/api";

export const LIST_PATH = "/supplier/orders";
export const orderHref = (id: string) => `${LIST_PATH}/${encodeURIComponent(id)}`;
export const shipmentHref = (id: string) => `/supplier/shipments/${encodeURIComponent(id)}`;

/**
 * WF-049 status tabs (05 §10 order flow). Each tab is a set of order statuses (SORD-01 `status`); "All" also holds
 * the converted Drafts (D7) and On Hold orders, which have no tab of their own in the wireframe.
 */
export const ORDER_TABS = [
  { tab: "all", label: "All", statuses: [] },
  { tab: "to_accept", label: "To Accept", statuses: ["pending_supplier_acceptance"] },
  { tab: "in_production", label: "In Production", statuses: ["accepted", "processing"] },
  { tab: "to_ship", label: "To Ship", statuses: ["ready_for_shipment"] },
  { tab: "shipped", label: "Shipped", statuses: ["shipped", "in_transit", "delivered"] },
  { tab: "completed", label: "Completed", statuses: ["payment_cleared", "completed"] },
  { tab: "closed", label: "Cancelled / Rejected", statuses: ["cancelled", "rejected"] },
] as const satisfies readonly { tab: string; label: string; statuses: readonly OrderStatus[] }[];

export type OrderTab = (typeof ORDER_TABS)[number]["tab"];

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export function orderTab(v: string | string[] | undefined): OrderTab {
  const s = first(v);
  return ORDER_TABS.some((t) => t.tab === s) ? (s as OrderTab) : "all";
}

export function searchText(v: string | string[] | undefined): string {
  return (first(v) ?? "").trim().slice(0, 200);
}

export const tabStatuses = (tab: OrderTab): readonly OrderStatus[] =>
  ORDER_TABS.find((t) => t.tab === tab)?.statuses ?? [];

/** The badge count of a tab from SORD-01 `statusCounts` (counts ignore the status filter). */
export function tabCount(tab: OrderTab, counts: Readonly<Record<string, number>>): number {
  const statuses = tabStatuses(tab);
  if (tab === "all") return Object.values(counts).reduce((a, b) => a + b, 0);
  return statuses.reduce((a, s) => a + (counts[s] ?? 0), 0);
}

export function listHref(tab: OrderTab, q: string): string {
  const p = new URLSearchParams();
  if (tab !== "all") p.set("tab", tab);
  if (q) p.set("q", q);
  const s = p.toString();
  return s ? `${LIST_PATH}?${s}` : LIST_PATH;
}

export type OrderAction =
  | "load"
  | "accept"
  | "reject"
  | "changes"
  | "start"
  | "note"
  | "document"
  | "document_delete"
  | "document_replace"
  | "ready"
  | "remind"
  | "message"
  | "shipment";

/** What failed, verb first ("We couldn't accept this order."). */
export const ORDER_ACTION_TEXT: Record<OrderAction, string> = {
  load: "load this order",
  accept: "accept this order",
  reject: "reject this order",
  changes: "send the change request",
  start: "start processing",
  note: "add the progress note",
  document: "add the document",
  document_delete: "delete the document",
  document_replace: "replace the document",
  ready: "mark the order ready for shipment",
  remind: "send the reminder",
  message: "send the message",
  shipment: "create the shipment",
};

/** Error copy for an order action (spec 10: never blames the person, always says what to do next). */
export function describeOrderFailure(f: ApiFailure, action: OrderAction): string {
  if (f.status === 0) return "We couldn't reach Tenzen. Check your connection and try again.";
  if (f.status === 401) return "Your session has ended. Sign in again to continue.";
  if (f.status === 403) {
    if (f.reason === "impersonation_read_only")
      return "You're viewing this account as support. Changes are turned off.";
    if (f.reason === "supplier_suspended")
      return f.message ?? "Your company account is suspended, so changes are turned off.";
    return "Your role doesn't allow this action. Ask your company Owner for access.";
  }
  if (f.status === 404) return "This order is no longer available.";
  if (f.status === 429) {
    if (f.reason === "reminder_too_soon")
      return "A reminder was sent recently. You can send another one later.";
    return "Too many requests in a short time. Wait a moment and try again.";
  }
  if (f.status === 409) {
    if (f.details.effectiveStatus === "cancelled")
      return "The acceptance deadline has passed, so this order was cancelled automatically. We've reloaded it.";
    if (f.reason === "shipment_exists")
      return "This order already has a shipment. We've reloaded it.";
    if (f.reason === "document_locked")
      return "This document is locked. Upload a newer version, or ask Tenzen Operations to unlock it. We've reloaded the order.";
    if (f.reason === "not_current")
      return "Only the latest version of a document can be changed. We've reloaded the order.";
    if (f.reason === "upload_in_use")
      return "This file is already attached elsewhere. Upload it again.";
    return "This order changed meanwhile. We've reloaded it, so check its status and try again.";
  }
  if (f.status === 422) {
    const issue = f.issues[0];
    if (issue?.code === "invalid_upload" || f.reason === "invalid_upload")
      return "The file can't be attached. Upload it again as a PDF up to 20 MB.";
    if (issue?.message) return issue.message;
  }
  const ref = f.requestId ? ` (reference ${f.requestId})` : "";
  return `We couldn't ${ORDER_ACTION_TEXT[action]}. Try again in a moment${ref}.`;
}

/** "Hamburg Home GmbH · Germany" style buyer line; the country is the ISO code name when known. */
export function countryName(code: string | null | undefined): string | null {
  if (!code) return null;
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}
