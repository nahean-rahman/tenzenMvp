"use client";
// Browser client for WF-067 trade monitoring (`/admin/inquiries`, `/admin/rfqs`, `/admin/quotations`; spec 06 §8):
// ATRD-01..06 lists and details, ATRD-07 flag, ATRD-08 escalate (FF_TRADE_ESCALATION), ATRD-09 assign, ATRD-10 staff
// note, ATRD-11 remove RFQ, ATRD-12 clear flag, ATRD-13/14 release / close held (FF_TRADE_HOLD). Assignees come from
// AUSR-01 (staff holding `admin.trade.view`, B-75). Mirrors docs/api/openapi.yaml; request bodies use the Zod types
// from @tenzen/shared. Same-origin, cookie session. Never throws: callers render loading / error / permission /
// session-expired states from the result.
import type {
  InquiryStatus,
  QuotationStatus,
  RfqStatus,
  StaffRole,
  TRADE_FLAG_REASONS,
  TRADE_SIGNALS,
  RFQ_VISIBILITIES,
  QUOTATION_SOURCE_KINDS,
} from "@tenzen/shared";
import { SESSION_EXPIRED_EVENT } from "@/components/shell/client-api";
import type { QuotationTerms, QuotationVersion, RevisionRequest } from "@/components/supplier/quotations/api";
import { qs, type ApiFailure, type ApiResult, type FieldIssue, type Page, type VerificationLevel } from "../common/api";

export type { ApiFailure, ApiResult };

type Json = Record<string, unknown>;

async function request<T>(
  path: string,
  init: { method?: string; body?: unknown; idempotent?: boolean } = {},
): Promise<ApiResult<T>> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
      credentials: "same-origin",
      cache: "no-store",
      headers: {
        accept: "application/json",
        ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
        ...(init.idempotent ? { "idempotency-key": crypto.randomUUID() } : {}),
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
  } catch {
    return failure(0);
  }
  let json: Json | null = null;
  try {
    const text = await res.text();
    json = text ? (JSON.parse(text) as Json) : null;
  } catch {
    json = null;
  }
  if (res.ok) return { ok: true, data: (json ?? null) as T };
  const err = (json?.error ?? null) as { code?: string; message?: string; requestId?: string; details?: Json } | null;
  const details = err?.details ?? {};
  const reason = typeof details.reason === "string" ? details.reason : null;
  if (
    typeof window !== "undefined" &&
    (res.status === 401 || (res.status === 403 && reason === "session_idle_timeout"))
  ) {
    window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
  }
  return {
    ok: false,
    status: res.status,
    code: err?.code ?? null,
    reason,
    message: err?.message ?? null,
    issues: Array.isArray(details.issues) ? (details.issues as FieldIssue[]) : [],
    requestId: err?.requestId ?? res.headers.get("x-request-id"),
    details,
  };
}

function failure(status: number): ApiFailure {
  return { ok: false, status, code: null, reason: null, message: null, issues: [], requestId: null, details: {} };
}

// ---- Shared shapes (components/schemas) ---------------------------------------------------------------------------

export type TradeSignal = (typeof TRADE_SIGNALS)[number];
export type TradeFlagReason = (typeof TRADE_FLAG_REASONS)[number];
export type RfqVisibility = (typeof RFQ_VISIBILITIES)[number];
export type QuotationSourceKind = (typeof QUOTATION_SOURCE_KINDS)[number];
/** ATRD-07..12 path segment. */
export type TradePath = "inquiries" | "rfqs" | "quotations";

export interface Money {
  amountMinor: number;
  currency: string;
}
export interface ActorRef {
  id: string | null;
  name: string;
  kind: "user" | "staff" | "system";
  role: string | null;
}
export interface TradeBuyerRef {
  id: string;
  companyName: string;
  country: string | null;
}
export interface TradeSupplierRef {
  id: string;
  slug: string;
  name: string;
  logoUrl: string | null;
  verificationLevel: VerificationLevel;
  country: string | null;
}
export interface TradeAttachment {
  uploadId: string;
  fileName: string;
  contentType: string | null;
  sizeBytes: number | null;
  contentUrl: string;
}

/** components/schemas/TradeCase */
export interface TradeCase {
  entityType: "inquiry" | "rfq" | "quotation";
  entityId: string;
  assignee: ActorRef | null;
  assignedAt: string | null;
  escalatedAt: string | null;
  escalatedBy: ActorRef | null;
  escalationReason: string | null;
}

/** components/schemas/TradeFlag */
export interface TradeFlag {
  id: string;
  entityType: "inquiry" | "rfq" | "quotation" | "message";
  entityId: string;
  inquiryId: string | null;
  source: "rule" | "staff" | "buyer_report";
  reason: TradeFlagReason | null;
  ruleLabel: string | null;
  text: string | null;
  matchedText: string | null;
  status: "open" | "dismissed" | "actioned";
  holding: boolean;
  createdBy: ActorRef | null;
  createdAt: string;
  resolvedAt: string | null;
  resolvedBy: ActorRef | null;
  resolutionNote: string | null;
}

/** components/schemas/InternalNote */
export interface TradeNote {
  id: string;
  body: string;
  author: ActorRef;
  createdAt: string;
}

/** components/schemas/TradeAdminActions (BR-GEN-10: the server decides; the UI only shows what is true). */
export interface TradeActions {
  flag: boolean;
  clearFlag: boolean;
  assign: boolean;
  note: boolean;
  escalate: boolean;
  remove: boolean;
  release: boolean;
  closeHeld: boolean;
  /** ATRD-13/14 on held thread messages (FF_TRADE_HOLD, admin.trade.manage, the thread has one). */
  releaseMessages: boolean;
}

interface TradeRow {
  signals: TradeSignal[];
  openFlagCount: number;
  case: TradeCase;
  heldAt: string | null;
}
interface TradeDetail {
  flags: TradeFlag[];
  notes: TradeNote[];
  actions: TradeActions;
  postedBy?: ActorRef | null;
}

/** components/schemas/AdminTradeMessage */
export interface AdminTradeMessage {
  id: string;
  body: string;
  side: "buyer" | "supplier" | "system";
  sender: ActorRef | null;
  attachments: TradeAttachment[];
  createdAt: string;
  readAt: string | null;
  heldAt: string | null;
}

// ---- Inquiries (ATRD-01/02) ----------------------------------------------------------------------------------------

/** components/schemas/AdminInquirySummary */
export interface AdminInquirySummary extends TradeRow {
  id: string;
  status: InquiryStatus;
  buyer: TradeBuyerRef;
  supplier: TradeSupplierRef;
  product: { id: string; name: string; slug: string; imageUrl: string | null; public: boolean } | null;
  quantity: number | null;
  unit: string | null;
  createdAt: string;
  lastMessageAt: string | null;
  firstRepliedAt: string | null;
  messageCount: number;
}

/** components/schemas/AdminInquiry */
export interface AdminInquiry extends AdminInquirySummary, TradeDetail {
  messages: AdminTradeMessage[];
  quotations: {
    id: string;
    status: QuotationStatus;
    version: number;
    unitPrice: Money | null;
    total: Money;
    validUntil: string | null;
    createdAt: string;
    order: { id: string; status: string } | null;
  }[];
  rfq: { id: string; status: RfqStatus } | null;
  orders: { id: string; status: string }[];
  closedAt: string | null;
}

// ---- RFQs (ATRD-03/04) ---------------------------------------------------------------------------------------------

/** components/schemas/AdminRfqSummary */
export interface AdminRfqSummary extends TradeRow {
  id: string;
  status: RfqStatus;
  title: string;
  buyer: TradeBuyerRef;
  category: { id: string; slug: string; name: string } | null;
  quantity: number | null;
  unit: string | null;
  destinationCountry: string | null;
  visibility: RfqVisibility;
  deadline: string | null;
  publishedAt: string | null;
  quoteCount: number;
  createdAt: string;
}

/** components/schemas/AdminRfq */
export interface AdminRfq extends AdminRfqSummary, TradeDetail {
  description: string;
  attachments: TradeAttachment[];
  targetUnitPrice: Money | null;
  destinationPort: string | null;
  incoterm: string | null;
  requiredBy: string | null;
  invitedSuppliers: TradeSupplierRef[];
  removedReason: string | null;
  cancelReason: string | null;
  order: { id: string; status: string } | null;
  timeline: { status: RfqStatus | "order_created"; at: string; actor: ActorRef | null }[];
  quotations: AdminQuotationSummary[];
}

// ---- Quotations (ATRD-05/06) ---------------------------------------------------------------------------------------

/** components/schemas/AdminQuotationSummary */
export interface AdminQuotationSummary extends TradeRow {
  id: string;
  version: number;
  status: QuotationStatus;
  shortlisted: boolean;
  source: {
    kind: QuotationSourceKind;
    rfq: { id: string; title: string; status: RfqStatus; deadline: string | null } | null;
    inquiry: { id: string; status: InquiryStatus } | null;
  };
  supplier: TradeSupplierRef;
  buyer: TradeBuyerRef;
  total: Money | null;
  validUntil: string | null;
  submittedAt: string | null;
  createdAt: string;
  updatedAt: string;
  order: { id: string; status: string } | null;
}

/**
 * components/schemas/AdminQuotation. `notes` is QuotationTerms.notes (the supplier's notes to the buyer); the staff
 * notes (ATRD-10) are `staffNotes` (T4-F2).
 */
export interface AdminQuotation extends AdminQuotationSummary, QuotationTerms, Omit<TradeDetail, "postedBy" | "notes"> {
  staffNotes: TradeNote[];
  total: QuotationTerms["total"];
  revisionRequest: RevisionRequest | null;
  decision: {
    decidedAt: string | null;
    rejectReason: string | null;
    rejectReasonCode: string | null;
    rejectNote: string | null;
    withdrawReason: string | null;
    withdrawnAt: string | null;
  };
  versions: QuotationVersion[];
  createdBy: ActorRef | null;
  /** FF_RFQ_MESSAGES on: the quotation thread (B-71); null while off. */
  messages: AdminTradeMessage[] | null;
}

// ---- Queries -------------------------------------------------------------------------------------------------------

interface CommonQuery {
  category?: string | undefined;
  minAgeHours?: number | undefined;
  flagged?: boolean | undefined;
  signal?: TradeSignal | undefined;
  assignedTo?: string | undefined;
  q?: string | undefined;
  cursor?: string | undefined;
}
export interface InquiryListQuery extends CommonQuery {
  status?: InquiryStatus | undefined;
  buyerCountry?: string | undefined;
  supplierCountry?: string | undefined;
  held?: boolean | undefined;
  sort?: "created_desc" | "created_asc" | "last_message_desc" | undefined;
}
export interface RfqListQuery extends CommonQuery {
  status?: RfqStatus | undefined;
  buyerCountry?: string | undefined;
  destinationCountry?: string | undefined;
  visibility?: RfqVisibility | undefined;
  held?: boolean | undefined;
  sort?: "published_desc" | "published_asc" | "deadline_asc" | undefined;
}
export interface QuotationListQuery extends CommonQuery {
  status?: QuotationStatus | undefined;
  supplierCountry?: string | undefined;
  buyerCountry?: string | undefined;
  source?: QuotationSourceKind | undefined;
  sort?: "created_desc" | "updated_desc" | "valid_until_asc" | undefined;
}

const enc = encodeURIComponent;

/** ATRD-01 */
export const listInquiries = (q: InquiryListQuery) =>
  request<Page<AdminInquirySummary>>(`/api/v1/admin/inquiries${qs({ limit: 25, ...q })}`);
/** ATRD-02 */
export const getInquiry = (id: string) => request<AdminInquiry>(`/api/v1/admin/inquiries/${enc(id)}`);
/** ATRD-03 */
export const listRfqs = (q: RfqListQuery) =>
  request<Page<AdminRfqSummary>>(`/api/v1/admin/rfqs${qs({ limit: 25, ...q })}`);
/** ATRD-04 */
export const getRfq = (id: string) => request<AdminRfq>(`/api/v1/admin/rfqs/${enc(id)}`);
/** ATRD-05 */
export const listQuotations = (q: QuotationListQuery) =>
  request<Page<AdminQuotationSummary>>(`/api/v1/admin/quotations${qs({ limit: 25, ...q })}`);
/** ATRD-06 */
export const getQuotation = (id: string) => request<AdminQuotation>(`/api/v1/admin/quotations/${enc(id)}`);

const tradePath = (type: TradePath, id: string) => `/api/v1/admin/trade/${type}/${enc(id)}`;

/** ATRD-07 */
export const flagRecord = (type: TradePath, id: string, body: { reason: TradeFlagReason; note?: string }) =>
  request<TradeFlag>(`${tradePath(type, id)}/flags`, { body, idempotent: true });
/** ATRD-12 */
export const clearFlag = (type: TradePath, id: string, flagId: string, body: { note?: string }) =>
  request<TradeFlag>(`${tradePath(type, id)}/flags/${enc(flagId)}/clear`, { body });
/** ATRD-09 (null unassigns) */
export const assignRecord = (type: TradePath, id: string, assigneeUserId: string | null) =>
  request<TradeCase>(`${tradePath(type, id)}/assign`, { body: { assigneeUserId } });
/** ATRD-10 */
export const addNote = (type: TradePath, id: string, body: string) =>
  request<TradeNote>(`${tradePath(type, id)}/notes`, { body: { body }, idempotent: true });
/** ATRD-08 (FF_TRADE_ESCALATION) */
export const escalateRecord = (type: TradePath, id: string, reason: string) =>
  request<TradeCase>(`${tradePath(type, id)}/escalate`, { body: { reason } });
/** ATRD-11 */
export const removeRfq = (id: string, reason: string) =>
  request<AdminRfq>(`/api/v1/admin/rfqs/${enc(id)}/remove`, { body: { reason } });
/** ATRD-13 (FF_TRADE_HOLD); `messages` takes the message UUID (inquiry or B-71 quotation thread). */
export const releaseHeld = (type: "inquiries" | "rfqs" | "messages", id: string) =>
  request<unknown>(`/api/v1/admin/trade/${type}/${enc(id)}/release`, { method: "POST" });
/** ATRD-14 (FF_TRADE_HOLD) */
export const closeHeld = (type: "inquiries" | "rfqs" | "messages", id: string, reason: string) =>
  request<unknown>(`/api/v1/admin/trade/${type}/${enc(id)}/close-held`, { body: { reason } });

// ---- Assignees (AUSR-01) -------------------------------------------------------------------------------------------

/** The staff roles holding `admin.trade.view` (spec 12; ATRD-09 accepts any of them, B-75). */
export const TRADE_VIEW_ROLES: readonly StaffRole[] = [
  "super_admin",
  "verification",
  "moderator",
  "operations",
  "disputes",
  "support",
];

export interface StaffOption {
  id: string;
  name: string;
}

/** Every active staff member holding `role`, following AUSR-01's cursor to the last page (one page of 100 can drop people). */
async function activeStaff(role: string): Promise<ApiResult<StaffOption[]>> {
  const all: StaffOption[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 50; i++) {
    const page = await request<Page<StaffOption>>(
      `/api/v1/admin/users${qs({ type: "staff", role, status: "active", sort: "name_asc", limit: 100, cursor })}`,
    );
    if (!page.ok) return page;
    all.push(...page.data.items);
    if (!page.data.nextCursor) break;
    cursor = page.data.nextCursor;
  }
  return { ok: true, data: all };
}

/** Active staff a trade record can be assigned to, from AUSR-01 (one call per role), sorted by name. */
export async function listAssignees(): Promise<ApiResult<StaffOption[]>> {
  const pages = await Promise.all(TRADE_VIEW_ROLES.map((role) => activeStaff(role)));
  const seen = new Map<string, StaffOption>();
  for (const p of pages) {
    if (!p.ok) return p;
    for (const u of p.data) if (!seen.has(u.id)) seen.set(u.id, { id: u.id, name: u.name });
  }
  return { ok: true, data: [...seen.values()].sort((a, b) => a.name.localeCompare(b.name)) };
}
