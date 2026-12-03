"use client";
// Typed browser client for the buyer inquiry inbox and thread (WF-019, T3-25) and the received-quotations list
// (`/buyer/quotations`, F-QT-02). Mirrors docs/api/openapi.yaml (x-api-id INQ-02..INQ-10, BQT-01); quotation detail and
// decisions (BQT-02, BQT-04, BQT-06) are the T3-23 client in ../rfqs/api.ts, imported, not copied. Request bodies use
// the shared Zod input types. Same-origin, cookie session. Never throws: callers render loading / error / conflict /
// permission / session-expired states from the result.
import type {
  BUYER_INQUIRY_TABS,
  InquiryMessageCreateInput,
  InquiryStatus,
  QuotationStatus,
  RfqStatus,
  TRADE_FLAG_REASONS,
} from "@tenzen/shared";
import type { UploadContext } from "@tenzen/ui";
import { SESSION_EXPIRED_EVENT } from "@/components/shell/client-api";
import {
  uploadFile,
  type ApiFailure,
  type ApiResult,
  type FieldIssue,
} from "@/components/supplier/api";
import type {
  Currency,
  MoneyValue,
  Rfq,
  TradeAttachment,
  VerificationLevel,
} from "@/components/buyer/rfqs/api";

export type { ApiFailure, ApiResult, FieldIssue, InquiryStatus, MoneyValue, TradeAttachment };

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
    return {
      ok: false,
      status: 0,
      code: null,
      reason: null,
      message: null,
      issues: [],
      requestId: null,
      details: {},
    };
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

const enc = encodeURIComponent;

// ---- Response types (OpenAPI components) ----------------------------------------------------------------------

export type BuyerInquiryTab = (typeof BUYER_INQUIRY_TABS)[number];
export type TradeFlagReason = (typeof TRADE_FLAG_REASONS)[number];

/** components/schemas/TradeSupplierRef */
export interface TradeSupplierRef {
  id: string;
  slug: string;
  name: string;
  logoUrl: string | null;
  verificationLevel: VerificationLevel;
  country: string | null;
}
/** components/schemas/TradeProductRef */
export interface TradeProductRef {
  id: string;
  name: string;
  slug: string | null;
  imageUrl: string | null;
  /** The UI links to /p/… only while true (BR-DISC-05). */
  public: boolean;
}
/** components/schemas/BuyerInquirySummary (INQ-02 rows). */
export interface BuyerInquirySummary {
  id: string;
  status: InquiryStatus;
  supplier: TradeSupplierRef;
  product: TradeProductRef | null;
  quantity: number | null;
  unit: string | null;
  lastMessage: { preview: string; at: string; side: "buyer" | "supplier" } | null;
  unreadCount: number;
  quoteRequested: boolean;
  lastMessageAt: string | null;
  createdAt: string;
  updatedAt: string;
}
/** components/schemas/BuyerInquiryPage */
export interface BuyerInquiryPage {
  items: BuyerInquirySummary[];
  nextCursor: string | null;
  counts: Record<BuyerInquiryTab, number>;
}
export interface QuotationOrderRef {
  id: string;
  status: string;
}
/** components/schemas/InquiryQuotationCard (never draft, BR-QT-09). */
export interface InquiryQuotationCard {
  id: string;
  status: QuotationStatus;
  version: number;
  unitPrice: MoneyValue | null;
  total: MoneyValue;
  validUntil: string | null;
  createdAt: string;
  /** The order created on accept; linked to WF-026 by OrderRef. */
  order: QuotationOrderRef | null;
}
/** components/schemas/BuyerInquiryActions (BR-GEN-10: the server decides). */
export interface BuyerInquiryActions {
  message: boolean;
  requestQuotation: boolean;
  convertToRfq: boolean;
  close: boolean;
  report: boolean;
}
/** components/schemas/BuyerInquiry (INQ-03; also the INQ-07 / INQ-09 responses). */
export interface BuyerInquiry extends BuyerInquirySummary {
  requirements: string | null;
  attachments: TradeAttachment[];
  quotations: InquiryQuotationCard[];
  rfq: { id: string; status: RfqStatus } | null;
  order: QuotationOrderRef | null;
  shareBusinessCard: boolean;
  closedAt: string | null;
  actions: BuyerInquiryActions;
}
/** components/schemas/InquiryMessage (buyer responses never carry internal notes, BR-INQ-09). */
export interface InquiryMessage {
  id: string;
  body: string;
  side: "buyer" | "supplier" | "system";
  sender: { id: string | null; name: string } | null;
  isInternal: boolean;
  isMine: boolean;
  attachments: TradeAttachment[];
  readAt: string | null;
  createdAt: string;
}
/** components/schemas/InquiryMessagePage: items oldest first; `nextCursor` loads OLDER messages. */
export interface InquiryMessagePage {
  items: InquiryMessage[];
  nextCursor: string | null;
}
export interface InquiryMessageResult {
  message: InquiryMessage;
  inquiry: { id: string; status: InquiryStatus; lastMessageAt?: string | null };
}
export interface InquiryConvertToRfqResult {
  inquiry: { id: string; status: InquiryStatus };
  rfq: Rfq;
}
export interface InquiryReportResult {
  id: string;
  reason: TradeFlagReason;
  status: "open";
  createdAt: string;
}

/** components/schemas/BuyerQuotationSummary (BQT-01 rows). */
export interface BuyerQuotationSummary {
  id: string;
  version: number;
  status: QuotationStatus;
  shortlisted: boolean;
  source: {
    kind: "rfq" | "inquiry";
    rfq: { id: string; title: string; status: RfqStatus; deadline: string | null } | null;
    inquiry: { id: string; status: InquiryStatus } | null;
  };
  supplier: TradeSupplierRef;
  product: TradeProductRef | null;
  quantity: number;
  unit: string;
  unitPrice: MoneyValue;
  total: MoneyValue;
  leadTimeDays: number | null;
  validUntil: string | null;
  submittedAt: string;
  updatedAt: string;
  order: QuotationOrderRef | null;
}
export interface BuyerQuotationPage {
  items: BuyerQuotationSummary[];
  nextCursor: string | null;
}
export type QuotationSort = "updated_desc" | "valid_until_asc" | "total_asc";
export type { Currency };

// ---- INQ-02..04 reads --------------------------------------------------------------------------------------------

export function listInquiries(q: {
  tab?: BuyerInquiryTab | null;
  q?: string;
  cursor?: string | null;
  limit?: number;
}) {
  const p = new URLSearchParams({ limit: String(q.limit ?? 20) });
  if (q.tab && q.tab !== "all") p.set("tab", q.tab);
  if (q.q) p.set("q", q.q);
  if (q.cursor) p.set("cursor", q.cursor);
  return request<BuyerInquiryPage>(`/api/v1/buyer/inquiries?${p.toString()}`);
}
export const getInquiry = (id: string) =>
  request<BuyerInquiry>(`/api/v1/buyer/inquiries/${enc(id)}`);
export function listInquiryMessages(id: string, cursor?: string | null) {
  const p = new URLSearchParams({ limit: "30" });
  if (cursor) p.set("cursor", cursor);
  return request<InquiryMessagePage>(`/api/v1/buyer/inquiries/${enc(id)}/messages?${p.toString()}`);
}

// ---- INQ-05..10 writes -------------------------------------------------------------------------------------------

/** INQ-05. The caller keeps one key per message attempt so a retried send replays instead of posting twice. */
export const sendInquiryMessage = (
  id: string,
  body: InquiryMessageCreateInput,
  idempotencyKey: string,
) =>
  request<InquiryMessageResult>(`/api/v1/buyer/inquiries/${enc(id)}/messages`, {
    body,
    idempotencyKey,
  });
/** INQ-06: marks the supplier's messages read (Viewers may). */
export const markInquiryRead = (id: string) =>
  request<{ inquiryId: string; markedCount: number; status: InquiryStatus }>(
    `/api/v1/buyer/inquiries/${enc(id)}/read`,
    { body: {} },
  );
/** INQ-07 (every call notifies the supplier; the key stops a retry notifying twice). */
export const requestInquiryQuotation = (id: string, idempotencyKey: string) =>
  request<BuyerInquiry>(`/api/v1/buyer/inquiries/${enc(id)}/request-quotation`, {
    body: {},
    idempotencyKey,
  });
/** INQ-08: a Draft RFQ prefilled from the inquiry; the buyer continues in the RFQ wizard (WF-014). */
export const convertInquiryToRfq = (id: string, idempotencyKey: string) =>
  request<InquiryConvertToRfqResult>(`/api/v1/buyer/inquiries/${enc(id)}/convert-to-rfq`, {
    body: {},
    idempotencyKey,
  });
/** INQ-09 */
export const closeInquiry = (id: string) =>
  request<BuyerInquiry>(`/api/v1/buyer/inquiries/${enc(id)}/close`, { body: {} });
/** INQ-10 */
export const reportInquiry = (
  id: string,
  body: { reason: TradeFlagReason; note?: string },
  idempotencyKey: string,
) =>
  request<InquiryReportResult>(`/api/v1/buyer/inquiries/${enc(id)}/report`, {
    body,
    idempotencyKey,
  });

/** UPL-01 → storage → UPL-02 with purpose `inquiry_attachment` (BR-FILE-03: PDF, JPG, PNG, WEBP, XLSX). */
export const uploadInquiryFile = (file: File, ctx: UploadContext, workspaceKey: string | null) =>
  uploadFile(file, "inquiry_attachment", ctx, workspaceKey);

// ---- BQT-01 -------------------------------------------------------------------------------------------------------

export function listQuotations(q: {
  source?: "rfq" | "inquiry" | null;
  inquiryId?: string | null;
  q?: string;
  sort?: QuotationSort;
  cursor?: string | null;
  limit?: number;
}) {
  const p = new URLSearchParams({ limit: String(q.limit ?? 20) });
  if (q.source) p.set("source", q.source);
  if (q.inquiryId) p.set("inquiryId", q.inquiryId);
  if (q.q) p.set("q", q.q);
  if (q.sort && q.sort !== "updated_desc") p.set("sort", q.sort);
  if (q.cursor) p.set("cursor", q.cursor);
  return request<BuyerQuotationPage>(`/api/v1/buyer/quotations?${p.toString()}`);
}
