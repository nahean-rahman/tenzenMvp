/**
 * Pure helpers for the M3 components B (T3-21): message threads, inbox rows, RFQ opportunity cards and reason
 * dialogs. No React, no network. Shapes follow docs/api/openapi.yaml (InquiryMessage, SupplierInquirySummary,
 * SupplierRfqCard, ReasonRequest / QuotationRejectRequest / RfqCancelRequest) so screens need little mapping.
 */
import { formatDate } from "@tenzen/shared";

const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

/* ------------------------------------------------------------------ Times */
/** `HH:MM` (24 h) in a time zone (default UTC, so server and client render the same text). */
export function formatClock(value: string | Date, timeZone = "UTC"): string {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "–";
  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
  }).format(d);
}

/** The calendar day of an instant in a time zone, as `YYYY-MM-DD` (for day separators). */
export function dayKey(value: string | Date, timeZone = "UTC"): string {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "invalid";
  const parts = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone,
  }).format(d);
  return parts;
}

/** `24 Nov 2026` for a day key from `dayKey`. */
export function formatDayKey(key: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(key) ? formatDate(`${key}T00:00:00Z`) : "–";
}

/** Message time: `24 Nov 2026, 09:12` (dates per CLAUDE.md, 24 h clock). */
export function formatMessageTime(value: string | Date, timeZone = "UTC"): string {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "–";
  return `${formatDayKey(dayKey(d, timeZone))}, ${formatClock(d, timeZone)}`;
}

/** Short elapsed time: "just now", "35 min", "9 h", "3 days". Never negative. */
export function formatElapsed(ms: number): string {
  if (ms < MINUTE) return "just now";
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)} min`;
  if (ms < DAY) return `${Math.floor(ms / HOUR)} h`;
  const d = Math.floor(ms / DAY);
  return `${d} day${d === 1 ? "" : "s"}`;
}

/**
 * Inbox timestamp: the clock time for today (in the zone), else the date. `now` is injected so tests and
 * server renders are stable.
 */
export function formatInboxTime(
  value: string | Date,
  now: Date | number,
  timeZone = "UTC",
): string {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "–";
  const today = dayKey(new Date(typeof now === "number" ? now : now.getTime()), timeZone);
  const key = dayKey(d, timeZone);
  return key === today ? formatClock(d, timeZone) : formatDayKey(key);
}

/* ------------------------------------------------------ 24 h reply indicator */
export interface ResponseTiming {
  receivedAt: string;
  firstRepliedAt?: string | null;
  /** receivedAt + 24 h while unanswered (BR-INQ-11); null after the first reply. */
  replyDueAt?: string | null;
}

export type ReplyDueTone = "due" | "soon" | "overdue";

export interface ReplyDueState {
  tone: ReplyDueTone;
  /** Short chip text: "Reply within 15 h", "Reply within 40 min", "Reply overdue". */
  short: string;
  /** Sentence for detail screens (spec 05 §7): "Received 9 h ago, reply within 24 h to keep your response rate." */
  sentence: string;
}

/**
 * BR-INQ-11 reply indicator for an unanswered inquiry. Null once the supplier has replied (or the timing is
 * unreadable). `soon` = under 4 h left. `responseRate` (FF_SUPPLIER_METRICS only, else null) adds the rate to the
 * sentence; without it the sentence never mentions a number.
 */
export function replyDueState(
  timing: ResponseTiming | null | undefined,
  now: Date | number,
  responseRate?: number | null,
): ReplyDueState | null {
  if (!timing || timing.firstRepliedAt) return null;
  const received = new Date(timing.receivedAt).getTime();
  if (Number.isNaN(received)) return null;
  const dueAt = timing.replyDueAt ? new Date(timing.replyDueAt).getTime() : received + DAY;
  const t = typeof now === "number" ? now : now.getTime();
  const left = dueAt - t;
  const age = `Received ${formatElapsed(Math.max(0, t - received))}${t - received < MINUTE ? "" : " ago"}`;
  const keep =
    responseRate === null || responseRate === undefined
      ? "to keep your response rate"
      : `to keep your ${Math.round(responseRate)}% response rate`;
  if (left <= 0)
    return {
      tone: "overdue",
      short: "Reply overdue",
      sentence: `${age}. The 24 h reply window has passed; reply now ${keep}.`,
    };
  const leftText =
    left < HOUR ? `${Math.max(1, Math.ceil(left / MINUTE))} min` : `${Math.ceil(left / HOUR)} h`;
  return {
    tone: left < 4 * HOUR ? "soon" : "due",
    short: `Reply within ${leftText}`,
    sentence: `${age}, reply within 24 h ${keep}.`,
  };
}

/* ---------------------------------------------------------------- Threads */
/** The fields of an InquiryMessage the thread helpers need. */
export interface ThreadMessageLike {
  id: string;
  side: "buyer" | "supplier" | "system";
  isInternal: boolean;
  isMine: boolean;
  createdAt: string;
}

/**
 * Index of the first unread message, given the inbox `unreadCount` (messages from the other side not yet read by
 * the caller; internal notes and system lines never count). -1 when nothing is unread.
 */
export function firstUnreadIndex(
  messages: readonly ThreadMessageLike[],
  unreadCount: number | null | undefined,
): number {
  if (!unreadCount || unreadCount <= 0) return -1;
  let left = unreadCount;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.isMine || m.isInternal || m.side === "system") continue;
    left -= 1;
    if (left === 0) return i;
  }
  // Fewer incoming messages loaded than unread: the divider goes before the earliest one we have.
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]!;
    if (!m.isMine && !m.isInternal && m.side !== "system") return i;
  }
  return -1;
}

/** Read state of one of the caller's own messages: notes and incoming messages have none. */
export function readState(m: {
  isMine: boolean;
  isInternal: boolean;
  side: string;
  readAt?: string | null;
}): "sent" | "read" | null {
  if (!m.isMine || m.isInternal || m.side === "system") return null;
  return m.readAt ? "read" : "sent";
}

/** Exact wording for internal notes (BR-INQ-09, spec 05 §7). */
export const INTERNAL_NOTE_LABEL = "Internal note — only your team can see this";

/** Message body limits (InquiryMessageCreate / SupplierInquiryMessageCreate). */
export const MESSAGE_MAX_LENGTH = 5000;
export const MESSAGE_MAX_ATTACHMENTS = 5;

/* ------------------------------------------------------- RFQ opportunities */
/** components/schemas/SupplierRfqResponseStatus with the spec 05 §8 labels. */
export const RFQ_RESPONSE_STATUS = {
  not_responded: { label: "Not responded", tone: "neutral" },
  draft_quote: { label: "Draft quote", tone: "neutral" },
  quoted: { label: "Quoted", tone: "info" },
  shortlisted: { label: "Shortlisted", tone: "info" },
  revision_requested: { label: "Revision requested", tone: "action" },
  accepted: { label: "Accepted", tone: "success" },
  not_selected: { label: "Not selected", tone: "neutral" },
  rejected: { label: "Rejected", tone: "error" },
  expired: { label: "Expired", tone: "warning" },
  withdrawn: { label: "Withdrawn", tone: "neutral" },
} as const;
export type RfqResponseStatus = keyof typeof RFQ_RESPONSE_STATUS;

/** components/schemas/RfqQuoteLock.reason. */
export type RfqQuoteLockReason =
  | "supplier_not_verified"
  | "verified_exporter_required"
  | "supplier_suspended"
  | "deadline_passed"
  | "rfq_not_open";

/** Fallback text for a locked "Quote Now" (BR-VER-13) when the API sends no `message`. */
export const QUOTE_LOCK_TEXT: Record<RfqQuoteLockReason, string> = {
  supplier_not_verified:
    "Get verified to quote. You can view RFQs now; quoting needs a Verified supplier account.",
  verified_exporter_required:
    "This RFQ is for Verified Exporters only. Upgrade your verification level to quote.",
  supplier_suspended: "Your company account is suspended, so you can't quote right now.",
  deadline_passed: "The quote deadline has passed.",
  rfq_not_open: "This RFQ is no longer open for quotes.",
};

/** Reasons the supplier can act on in the Verification Center. */
export const QUOTE_LOCK_VERIFY_REASONS: readonly RfqQuoteLockReason[] = [
  "supplier_not_verified",
  "verified_exporter_required",
];

export const BUYER_BUSINESS_TYPE_LABELS = {
  importer: "Importer",
  brand: "Brand",
  retailer: "Retailer",
  wholesaler: "Wholesaler",
  sourcing_agent: "Sourcing agent",
  distributor: "Distributor",
} as const;
export type BuyerBusinessType = keyof typeof BUYER_BUSINESS_TYPE_LABELS;

/** English country name for an ISO 3166-1 alpha-2 code ("DE" → "Germany"); the code itself when unknown. */
export function countryName(code: string | null | undefined): string | null {
  if (!code) return null;
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code.toUpperCase()) ?? code;
  } catch {
    return code;
  }
}

/** RfqBuyerSummary: only these four fields exist, so a name or contact can't be passed (BR-RFQ-13). */
export interface RfqBuyerSummaryLike {
  country: string | null;
  businessType: BuyerBusinessType | null;
  memberSince?: number | null;
  emailVerified?: boolean | null;
}

/** "Germany · Retailer · Member since 2019 · Email verified" (missing parts left out; never a name). */
export function buyerSummaryParts(b: RfqBuyerSummaryLike): string[] {
  const parts: string[] = [];
  const c = countryName(b.country);
  if (c) parts.push(c);
  if (b.businessType) parts.push(BUYER_BUSINESS_TYPE_LABELS[b.businessType] ?? b.businessType);
  if (b.memberSince) parts.push(`Member since ${b.memberSince}`);
  if (b.emailVerified === true) parts.push("Email verified");
  return parts;
}

/* ------------------------------------------------------------ Reason dialog */
export type ReasonAction =
  | "accept"
  | "reject"
  | "withdraw"
  | "close"
  | "cancel"
  | "remove"
  // M4 order interventions (T4-14, BR-GEN-14 / BR-ORD-06…11, BR-ORD-15)
  | "hold"
  | "release"
  | "force_status"
  | "mark_delivered"
  | "extend_deadline";
export type ReasonEntity = "quotation" | "rfq" | "inquiry" | "order";
export type ReasonMode = "required" | "optional" | "none";

export interface ReasonPreset {
  /** Title before the record id: "Accept quotation" → "Accept quotation QT-55102?" */
  verb: string;
  /** Verb-first button label (never OK / Yes). */
  confirmLabel: string;
  /** Default consequence sentence (BR-GEN-14). */
  consequence: string;
  reason: ReasonMode;
  minLength: number;
  maxLength: number;
  tone: "default" | "danger";
  /**
   * Title with `{id}` for the record id when the verb does not lead ("Put order {id} on hold"). Without it the
   * title is "{verb} {id}". A "?" is appended either way.
   */
  title?: string;
}

const preset = (
  verb: string,
  confirmLabel: string,
  consequence: string,
  reason: ReasonMode,
  maxLength = 1000,
  tone: "default" | "danger" = "danger",
): ReasonPreset => ({ verb, confirmLabel, consequence, reason, minLength: 3, maxLength, tone });

/**
 * Contract-backed defaults per action. Reason modes follow the request bodies: quotation reject `reason` 3–500
 * (required while FF_QUOTATION_REASON_CODES is off), withdraw `ReasonRequest` (required, 3–1000), RFQ cancel
 * `RfqCancelRequest` (optional, 3–1000), admin remove `ReasonRequest` (required); accept and close have no body.
 */
export const REASON_PRESETS: Partial<Record<`${ReasonEntity}.${ReasonAction}`, ReasonPreset>> = {
  "quotation.accept": preset(
    "Accept quotation",
    "Accept Quotation",
    "An order is created for the supplier to accept, and any other open quotations on this RFQ become Not Selected. This can't be undone.",
    "none",
    1000,
    "default",
  ),
  "quotation.reject": preset(
    "Reject quotation",
    "Reject Quotation",
    "The quotation moves to Rejected and can no longer be accepted. This can't be undone.",
    "required",
    500,
  ),
  "quotation.withdraw": preset(
    "Withdraw quotation",
    "Withdraw Quotation",
    "The buyer can no longer accept this quotation. This can't be undone.",
    "required",
  ),
  "rfq.close": preset(
    "Close RFQ",
    "Close RFQ",
    "The RFQ is closed and no further changes can be made. This can't be undone.",
    "none",
  ),
  "rfq.cancel": preset(
    "Cancel RFQ",
    "Cancel RFQ",
    "Suppliers can no longer quote and open quotations can't be accepted. This can't be undone.",
    "optional",
  ),
  "rfq.remove": preset(
    "Remove RFQ",
    "Remove RFQ",
    "The RFQ is closed for a policy violation and disappears from supplier feeds. Your reason is stored in the audit log.",
    "required",
  ),
  "inquiry.close": preset(
    "Close inquiry",
    "Close Inquiry",
    "The inquiry moves to Closed. Quotations already sent are not changed.",
    "none",
  ),
  // M4 orders (T4-14). Bodies: SORD-02 accept none; SORD-03 reject, ORD-07 / AORD-07 cancel, AORD-05 hold,
  // AORD-06 release, AORD-03 force status, AORD-04 extend deadline and ASHP mark delivered all need a 3–1000 reason.
  "order.accept": preset(
    "Accept order",
    "Accept Order",
    "The order moves to Accepted and the buyer is notified. Payment tracking starts as Awaiting Payment.",
    "none",
    1000,
    "default",
  ),
  "order.reject": preset(
    "Reject order",
    "Reject Order",
    "The order moves to Rejected. The buyer and Tenzen Operations see your reason. This can't be undone.",
    "required",
  ),
  "order.cancel": preset(
    "Cancel order",
    "Cancel Order",
    "The order moves to Cancelled and the other party sees your reason. This can't be undone.",
    "required",
  ),
  "order.hold": {
    ...preset(
      "Put on hold",
      "Put On Hold",
      "The order stops at its current status until it is released. Your reason is stored in the audit log.",
      "required",
      1000,
      "default",
    ),
    title: "Put order {id} on hold",
  },
  "order.release": {
    ...preset(
      "Release",
      "Release Hold",
      "The order returns to the status it had before the hold. Your reason is stored in the audit log.",
      "required",
      1000,
      "default",
    ),
    title: "Release order {id} from hold",
  },
  "order.force_status": {
    ...preset(
      "Force status",
      "Force Status",
      "The order moves to the status you choose, outside the normal flow. Both parties see the new status; your reason and the before and after status are stored in the audit log.",
      "required",
    ),
    title: "Force the status of order {id}",
  },
  "order.mark_delivered": {
    ...preset(
      "Mark delivered",
      "Mark Delivered",
      "The order and its shipment move to Delivered. The buyer can confirm delivery, or it confirms automatically after 7 days. Your evidence and reason are stored in the audit log.",
      "required",
      1000,
      "default",
    ),
    title: "Mark order {id} delivered",
  },
  "order.extend_deadline": {
    ...preset(
      "Extend deadline",
      "Extend Deadline",
      "The supplier gets more time to accept. Both parties see the new deadline; your reason is stored in the audit log.",
      "required",
      1000,
      "default",
    ),
    title: "Extend the acceptance deadline of order {id}",
  },
};

/** Dialog title for a preset: "Reject order ORD-24031?", "Put order ORD-24031 on hold?" (BR-GEN-14 names the record). */
export function reasonTitle(p: ReasonPreset, recordId: string, objectName?: string): string {
  const ref = `${recordId}${objectName ? ` (${objectName})` : ""}`;
  return `${p.title ? p.title.replace("{id}", ref) : `${p.verb} ${ref}`}?`;
}

/** Preset for an entity + action, or a generic one ("Withdraw quotation", reason required) when none is defined. */
export function reasonPreset(entity: ReasonEntity, action: ReasonAction): ReasonPreset {
  const p = REASON_PRESETS[`${entity}.${action}`];
  if (p) return p;
  const noun = entity === "rfq" ? "RFQ" : entity;
  const verb = (action.charAt(0).toUpperCase() + action.slice(1)).replace(/_/g, " ");
  return preset(
    `${verb} ${noun}`,
    `${verb} ${entity === "rfq" ? "RFQ" : noun.charAt(0).toUpperCase() + noun.slice(1)}`,
    "This can't be undone.",
    "required",
  );
}

/** Validates a reason against the contract bounds. Null when fine. Text never blames the person. */
export function validateReason(
  text: string,
  {
    mode,
    minLength = 3,
    maxLength = 1000,
  }: { mode: ReasonMode; minLength?: number; maxLength?: number },
): string | null {
  const t = text.trim();
  if (mode === "none") return null;
  if (t === "") return mode === "required" ? "Add a reason to continue." : null;
  if (t.length < minLength) return `Add a few more words: at least ${minLength} characters.`;
  if (t.length > maxLength) return `Shorten the reason to ${maxLength} characters or fewer.`;
  return null;
}
