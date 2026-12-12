"use client";
// Browser client for the supplier inquiry screens (WF-044 list, WF-045 detail): SINQ-01 list, SINQ-02 detail, SINQ-03
// thread (internal notes included), SINQ-04 reply / internal note, SINQ-05 mark read, SINQ-06 assign, SINQ-07 close;
// message attachments go through UPL-01/02 with purpose `inquiry_attachment` (shared helper). Mirrors
// docs/api/openapi.yaml. Same-origin, cookie session. Never throws: callers render the loading / error / permission /
// session-expired states from the result.
import type { Currency } from "@tenzen/shared";
import type { UploadContext } from "@tenzen/ui";
import { SESSION_EXPIRED_EVENT } from "@/components/shell/client-api";
import {
  describeFailure,
  uploadFile,
  type ApiFailure,
  type ApiResult,
  type FieldIssue,
} from "@/components/supplier/api";

export type { ApiFailure, ApiResult, FieldIssue };
export { describeFailure };

type Json = Record<string, unknown>;

async function request<T>(
  path: string,
  init: { method?: string; body?: unknown; idempotencyKey?: string } = {},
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
        ...(init.idempotencyKey ? { "idempotency-key": init.idempotencyKey } : {}),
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
  const err = (json?.error ?? null) as {
    code?: string;
    message?: string;
    requestId?: string;
    details?: Json;
  } | null;
  const details = err?.details ?? {};
  if (res.status === 401 && typeof window !== "undefined") {
    window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
  }
  return {
    ok: false,
    status: res.status,
    code: err?.code ?? null,
    reason: typeof details.reason === "string" ? details.reason : null,
    message: err?.message ?? null,
    issues: Array.isArray(details.issues) ? (details.issues as FieldIssue[]) : [],
    requestId: err?.requestId ?? res.headers.get("x-request-id"),
    details,
  };
}

function failure(status: number): ApiFailure {
  return {
    ok: false,
    status,
    code: null,
    reason: null,
    message: null,
    issues: [],
    requestId: null,
    details: {},
  };
}

const enc = encodeURIComponent;

// ---- Response types (components/schemas) ---------------------------------------------------------------------------

export type InquiryStatus =
  | "sent"
  | "awaiting_supplier"
  | "replied"
  | "quoted"
  | "closed"
  | "converted_rfq"
  | "converted_order";

/** components/schemas/BuyerInquiryTab (the same tab set on the supplier side, SINQ-01). */
export type InquiryTab = "all" | "unread" | "awaiting_supplier" | "replied" | "closed";

export type QuotationStatus =
  | "draft"
  | "submitted"
  | "revision_requested"
  | "revised"
  | "accepted"
  | "rejected"
  | "not_selected"
  | "expired"
  | "withdrawn";

export interface Money {
  amountMinor: number;
  currency: Currency;
}

/** components/schemas/TradeAttachment */
export interface TradeAttachment {
  uploadId: string;
  fileName: string;
  contentType?: string | null;
  sizeBytes?: number | null;
  contentUrl: string;
}

/** components/schemas/TradeProductRef */
export interface ProductRef {
  id: string;
  name: string;
  slug?: string | null;
  imageUrl?: string | null;
  public?: boolean;
}

/** components/schemas/InquiryResponseTiming (BR-INQ-11). */
export interface ResponseTiming {
  receivedAt: string;
  firstRepliedAt?: string | null;
  replyDueAt?: string | null;
}

/** components/schemas/SupplierInquirySummary (SINQ-01 rows). */
export interface SupplierInquirySummary {
  id: string;
  status: InquiryStatus;
  buyer: { id: string; companyName: string; country: string | null };
  product: ProductRef | null;
  quantity: number | null;
  unit: string | null;
  lastMessage: { preview: string; at: string; side: "buyer" | "supplier" } | null;
  unreadCount: number;
  assignedTo: { id: string; name: string } | null;
  quoteRequested: boolean;
  timing: ResponseTiming;
  lastMessageAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type InquiryTabCounts = Record<InquiryTab, number>;

/** components/schemas/SupplierInquiryPage */
export interface SupplierInquiryPage {
  items: SupplierInquirySummary[];
  nextCursor: string | null;
  counts: InquiryTabCounts;
  /** FF_SUPPLIER_METRICS only (B-23); null otherwise. */
  responseRate: number | null;
}

/** components/schemas/InquiryBuyerInfo */
export interface InquiryBuyerInfo {
  id: string;
  companyName: string;
  country: string | null;
  businessType?: string | null;
  memberSince: string;
  emailVerified: boolean;
  phoneVerified?: boolean | null;
  pastOrdersWithYou: number;
  /** Only when the buyer chose "Share my business card" (INQ-01). */
  contact?: { name: string; email?: string | null; phone?: string | null } | null;
}

/** components/schemas/InquiryQuotationCard */
export interface InquiryQuotationCard {
  id: string;
  status: QuotationStatus;
  version: number;
  unitPrice?: Money | null;
  total: Money;
  validUntil?: string | null;
  createdAt: string;
  order?: { id: string; status: string } | null;
}

/** components/schemas/SupplierInquiryActions (BR-GEN-10). */
export interface SupplierInquiryActions {
  reply: boolean;
  note: boolean;
  sendQuotation: boolean;
  assign: boolean;
  close: boolean;
  convertToOrder: boolean;
}

/** components/schemas/SupplierInquiry (SINQ-02, SINQ-06 / SINQ-07 responses). */
export interface SupplierInquiry extends SupplierInquirySummary {
  buyerInfo: InquiryBuyerInfo;
  requirements?: string | null;
  attachments: TradeAttachment[];
  quotations: InquiryQuotationCard[];
  closedAt?: string | null;
  responseRate?: number | null;
  actions: SupplierInquiryActions;
}

/** components/schemas/InquiryMessage */
export interface InquiryMessage {
  id: string;
  body: string;
  side: "buyer" | "supplier" | "system";
  sender?: { id?: string | null; name: string } | null;
  isInternal: boolean;
  isMine: boolean;
  attachments: TradeAttachment[];
  readAt?: string | null;
  createdAt: string;
}

/** components/schemas/InquiryMessagePage (items oldest first; nextCursor = older). */
export interface InquiryMessagePage {
  items: InquiryMessage[];
  nextCursor: string | null;
}

/** components/schemas/InquiryMessageResult */
export interface InquiryMessageResult {
  message: InquiryMessage;
  inquiry: {
    id: string;
    status: InquiryStatus;
    lastMessageAt?: string | null;
    firstRepliedAt?: string | null;
  };
}

// ---- SINQ-01 … SINQ-07 ---------------------------------------------------------------------------------------------

export function listInquiries(q: {
  tab: InquiryTab;
  q: string;
  assignee: string | null;
  cursor?: string | null;
  limit: number;
}) {
  const sp = new URLSearchParams();
  if (q.tab !== "all") sp.set("tab", q.tab);
  if (q.q) sp.set("q", q.q);
  if (q.assignee) sp.set("assignee", q.assignee);
  if (q.cursor) sp.set("cursor", q.cursor);
  sp.set("limit", String(q.limit));
  return request<SupplierInquiryPage>(`/api/v1/supplier/inquiries?${sp.toString()}`);
}

export const getInquiry = (id: string) =>
  request<SupplierInquiry>(`/api/v1/supplier/inquiries/${enc(id)}`);

export function listMessages(id: string, cursor: string | null = null, limit = 30) {
  const sp = new URLSearchParams({ limit: String(limit) });
  if (cursor) sp.set("cursor", cursor);
  return request<InquiryMessagePage>(
    `/api/v1/supplier/inquiries/${enc(id)}/messages?${sp.toString()}`,
  );
}

/** SINQ-04: `internal: true` stores an internal note (BR-INQ-09). One key per send attempt (retries never post twice). */
export const postMessage = (
  id: string,
  body: { body: string; attachmentUploadIds: string[]; internal: boolean },
  idempotencyKey: string,
) =>
  request<InquiryMessageResult>(`/api/v1/supplier/inquiries/${enc(id)}/messages`, {
    body,
    idempotencyKey,
  });

export const markRead = (id: string) =>
  request<{ markedCount: number }>(`/api/v1/supplier/inquiries/${enc(id)}/read`, { body: {} });

export const assignInquiry = (id: string, assigneeUserId: string | null) =>
  request<SupplierInquiry>(`/api/v1/supplier/inquiries/${enc(id)}/assign`, {
    body: { assigneeUserId },
  });

export const closeInquiry = (id: string) =>
  request<SupplierInquiry>(`/api/v1/supplier/inquiries/${enc(id)}/close`, { body: {} });

/** UPL-01/02 with purpose `inquiry_attachment` (the caller's own upload; SINQ-04 attaches it). */
export const uploadInquiryFile = (file: File, ctx: UploadContext, workspaceKey: string | null) =>
  uploadFile(file, "inquiry_attachment", ctx, workspaceKey);

// ---- SINQ-13 (T4-F3) -----------------------------------------------------------------------------------------------

/** components/schemas/SupplierInquiryAssigneeList: active members of the caller's company (id + name only). */
export interface InquiryAssigneeList {
  items: { id: string; name: string; isCaller: boolean }[];
}

/** SINQ-13: the people an inquiry may be assigned to (WF-044 assignee filter, WF-045 picker; BR-INQ-10). */
export const listAssignees = () =>
  request<InquiryAssigneeList>("/api/v1/supplier/inquiries/assignees");

// ---- SINQ-08 Convert to order (T4-32, D7) ---------------------------------------------------------------------------

export interface ConvertToOrderBody {
  currency: Currency;
  lines: {
    productId: string | null;
    name: string;
    quantity: number;
    unit: string;
    unitPrice: { amountMinor: number; currency: Currency };
  }[];
  incoterm: string | null;
  paymentTerms: string | null;
  message?: string;
}

/** components/schemas/InquiryConvertToOrderResult (the order is a SupplierOrder; only these fields are read here). */
export interface ConvertToOrderResult {
  order: { id: string; status: string; total: Money };
  inquiry: { id: string; status: InquiryStatus };
}

/** SINQ-08: Idempotency-Key required (it creates an order); the caller keeps one key per body. */
export const convertToOrder = (id: string, body: ConvertToOrderBody, idempotencyKey: string) =>
  request<ConvertToOrderResult>(`/api/v1/supplier/inquiries/${enc(id)}/convert-to-order`, {
    body,
    idempotencyKey,
  });

// ---- SINQ-09…12 saved replies (FF_SAVED_REPLIES, B-73) -------------------------------------------------------------

/** components/schemas/SavedReply */
export interface SavedReply {
  id: string;
  body: string;
  createdBy: { id: string; name: string } | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}
/** components/schemas/SavedReplyList (at most `max` = 20 per company, not paged). */
export interface SavedReplyList {
  items: SavedReply[];
  max: number;
}
/** SINQ-09 */
export const listSavedReplies = () => request<SavedReplyList>("/api/v1/supplier/saved-replies");
/** SINQ-10 (a fresh Idempotency-Key per click: a retried click after a lost response replays it). */
export const createSavedReply = (body: string) =>
  request<SavedReply>("/api/v1/supplier/saved-replies", { body: { body }, idempotencyKey: crypto.randomUUID() });
/** SINQ-11 (ADR-005 `version`: 409 `stale_version` when a teammate changed it first). */
export const updateSavedReply = (id: string, body: string, version: number) =>
  request<SavedReply>(`/api/v1/supplier/saved-replies/${enc(id)}`, { method: "PATCH", body: { body, version } });
/** SINQ-12 */
export const deleteSavedReply = (id: string) =>
  request<null>(`/api/v1/supplier/saved-replies/${enc(id)}`, { method: "DELETE" });
