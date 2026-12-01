// Wording for WF-067 trade monitoring (spec 06 §8). Labels only: the values are the contract enums (TradeSignal,
// TradeFlagReason, RfqVisibility, QuotationSourceKind) and the status maps of @tenzen/ui (spec 08).
import { INQUIRY_STATUSES, QUOTATION_STATUSES, RFQ_STATUSES } from "@tenzen/shared";
import { getStatus, type BadgeTone } from "@tenzen/ui";
import type { QuotationSourceKind, RfqVisibility, TradeFlag, TradeFlagReason, TradePath, TradeSignal } from "./api";

export type TradeKind = "inquiry" | "rfq" | "quotation";

export const KIND_PATH: Record<TradeKind, TradePath> = { inquiry: "inquiries", rfq: "rfqs", quotation: "quotations" };
export const LIST_HREF: Record<TradeKind, string> = {
  inquiry: "/admin/inquiries",
  rfq: "/admin/rfqs",
  quotation: "/admin/quotations",
};
export const detailHref = (kind: TradeKind, id: string) => `${LIST_HREF[kind]}/${encodeURIComponent(id)}`;
export const KIND_TITLE: Record<TradeKind, string> = { inquiry: "Inquiries", rfq: "RFQs", quotation: "Quotations" };
export const KIND_NOUN: Record<TradeKind, string> = { inquiry: "inquiry", rfq: "RFQ", quotation: "quotation" };

/** 06 §8 monitoring signals (TradeSignal). */
export const SIGNAL_LABEL: Record<TradeSignal, string> = {
  unanswered_48h: "Unanswered > 48h",
  zero_quotes_72h: "0 quotes after 72h",
  flagged: "Flagged",
  held: "Held",
  escalated: "Escalated",
};
export const SIGNAL_TONE: Record<TradeSignal, BadgeTone> = {
  unanswered_48h: "warning",
  zero_quotes_72h: "warning",
  flagged: "error",
  held: "action",
  escalated: "action",
};

/** The signals each list offers (06 §8); held / escalated only with their flags (422 `not_available` while off). */
export function signalsFor(kind: TradeKind, flags: { hold: boolean; escalation: boolean }): TradeSignal[] {
  const base: TradeSignal[] =
    kind === "inquiry" ? ["unanswered_48h", "flagged"] : kind === "rfq" ? ["zero_quotes_72h", "flagged"] : ["flagged"];
  // Quotations are never held (ADR-008 item 8).
  if (flags.hold && kind !== "quotation") base.push("held");
  if (flags.escalation) base.push("escalated");
  return base;
}

/** 06 §8 flag reasons (TradeFlagReason); the same wording as the buyer's report dialog (INQ-10). */
export const FLAG_REASON_LABEL: Record<TradeFlagReason, string> = {
  spam: "Spam",
  off_platform_payment: "Off-platform payment attempt",
  abusive: "Abusive",
};
export const FLAG_REASON_OPTIONS = (Object.keys(FLAG_REASON_LABEL) as TradeFlagReason[]).map((value) => ({
  value,
  label: FLAG_REASON_LABEL[value],
}));

export const FLAG_SOURCE_LABEL: Record<TradeFlag["source"], string> = {
  rule: "Flagging rule",
  staff: "Staff flag",
  buyer_report: "Buyer report",
};
export const FLAG_STATUS: Record<TradeFlag["status"], { label: string; tone: BadgeTone }> = {
  open: { label: "Open", tone: "error" },
  dismissed: { label: "Cleared", tone: "neutral" },
  actioned: { label: "Actioned", tone: "neutral" },
};

/** ATRD-03: "All verified / Verified Exporters only / Invited" (BR-RFQ-03; the wireframe's "Public" does not exist). */
export const VISIBILITY_LABEL: Record<RfqVisibility, string> = {
  all_verified: "All verified",
  exporters_only: "Verified Exporters only",
  invited: "Invited",
};

export const SOURCE_LABEL: Record<QuotationSourceKind, string> = { rfq: "RFQ", inquiry: "Inquiry" };

/** Age filter (`minAgeHours`). */
export const AGE_OPTIONS = [
  { value: "any", label: "Any age" },
  { value: "24", label: "Older than 24 hours" },
  { value: "48", label: "Older than 48 hours" },
  { value: "72", label: "Older than 72 hours" },
  { value: "168", label: "Older than 7 days" },
  { value: "720", label: "Older than 30 days" },
];

const statusOptions = (domain: "inquiry" | "rfq" | "quotation", values: readonly string[]) => [
  { value: "any", label: "Any status" },
  ...values.map((v) => ({ value: v, label: getStatus(domain, v).label })),
];
export const STATUS_OPTIONS: Record<TradeKind, { value: string; label: string }[]> = {
  inquiry: statusOptions("inquiry", INQUIRY_STATUSES),
  // ATRD-03 lists every RFQ except drafts.
  rfq: statusOptions(
    "rfq",
    RFQ_STATUSES.filter((s) => s !== "draft"),
  ),
  quotation: statusOptions("quotation", QUOTATION_STATUSES),
};

export const SORT_OPTIONS: Record<TradeKind, { value: string; label: string }[]> = {
  inquiry: [
    { value: "created_desc", label: "Newest first" },
    { value: "created_asc", label: "Oldest first" },
    { value: "last_message_desc", label: "Latest message" },
  ],
  rfq: [
    { value: "published_desc", label: "Newest first" },
    { value: "published_asc", label: "Oldest first" },
    { value: "deadline_asc", label: "Deadline soonest" },
  ],
  quotation: [
    { value: "created_desc", label: "Newest first" },
    { value: "updated_desc", label: "Recently updated" },
    { value: "valid_until_asc", label: "Expiring soonest" },
  ],
};

export const ASSIGNED_OPTIONS = [
  { value: "any", label: "Anyone" },
  { value: "me", label: "Assigned to me" },
  { value: "none", label: "Unassigned" },
];

/**
 * The list URL for the filters the page reads back on load (`?signal=`, `?status=`, `?flagged=true`, `?q=`), so a
 * reload or a shared link shows the same list, and Clear Filters / a new search never leave a stale value behind.
 */
export function tradeListUrl(kind: TradeKind, f: { signal: string; status: string; flagged: boolean }, q: string): string {
  const p = new URLSearchParams();
  if (f.signal !== "any") p.set("signal", f.signal);
  if (f.status !== "any") p.set("status", f.status);
  if (f.flagged) p.set("flagged", "true");
  if (q.trim()) p.set("q", q.trim());
  const s = p.toString();
  return `${LIST_HREF[kind]}${s ? `?${s}` : ""}`;
}
