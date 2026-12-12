"use client";
// Typed browser client for the buyer RFQ list and detail (WF-016, WF-017; T3-23). Mirrors docs/api/openapi.yaml
// (x-api-id RFQ-02, RFQ-04, RFQ-05, RFQ-06, RFQ-08, RFQ-09, RFQ-10, BQT-02..06); request bodies use the shared Zod
// input types (@tenzen/shared). Same-origin, cookie session. Never throws: callers render loading / error / conflict /
// permission / session-expired states from the result. The failure shape and copy are the shared portal ones.
import type {
  BUYER_RFQ_TABS,
  QuotationStatus,
  RfqStatus,
  RfqUpdateInput,
  RFQ_FREQUENCIES,
  RFQ_PAYMENT_PREFERENCES,
  RFQ_SHIPPING_METHODS,
  RFQ_VISIBILITIES,
} from "@tenzen/shared";
import { SESSION_EXPIRED_EVENT } from "@/components/shell/client-api";
import type { QuotationThreadPage, QuotationThreadPostResult } from "@/components/quotation-thread/messages-panel";
import type { ApiFailure, ApiResult, FieldIssue } from "@/components/supplier/api";

export type { ApiFailure, ApiResult, FieldIssue };
export { describeFailure } from "@/components/supplier/api";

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

export type Currency = "USD" | "BDT";
export interface MoneyValue {
  amountMinor: number;
  currency: Currency;
}
export type BuyerRfqTab = (typeof BUYER_RFQ_TABS)[number];
export type RfqVisibility = (typeof RFQ_VISIBILITIES)[number];
export type RfqFrequency = (typeof RFQ_FREQUENCIES)[number];
export type RfqShippingMethod = (typeof RFQ_SHIPPING_METHODS)[number];
export type RfqPaymentPreference = (typeof RFQ_PAYMENT_PREFERENCES)[number];
export type VerificationLevel = "unverified" | "verified" | "verified_exporter" | "audited";
export type { QuotationStatus, RfqStatus };

/** components/schemas/RfqSummary (RFQ-04 rows). */
export interface RfqSummary {
  id: string;
  status: RfqStatus;
  title: string;
  category: { id: string; slug: string; name: string } | null;
  quantity: number | null;
  unit: string | null;
  destinationCountry: string | null;
  deadline: string | null;
  visibility: RfqVisibility;
  quoteCount: number;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}
/** components/schemas/RfqPage */
export interface RfqPage {
  items: RfqSummary[];
  nextCursor: string | null;
  counts: Record<BuyerRfqTab, number>;
}

/** components/schemas/RfqActions (BR-GEN-10): the server decides; the UI only shows what is true. */
export interface RfqActions {
  edit: boolean;
  extendDeadline: boolean;
  publish: boolean;
  delete: boolean;
  close: boolean;
  cancel: boolean;
  compare: boolean;
}
export interface TradeAttachment {
  uploadId: string;
  fileName: string;
  contentType: string | null;
  sizeBytes: number | null;
  contentUrl: string;
}
export interface ActorRef {
  id: string | null;
  name: string;
  kind: "user" | "staff" | "system";
  role: string | null;
}
export interface RfqTimelineEntry {
  status: RfqStatus | "order_created";
  at: string;
  actor: ActorRef | null;
}
export interface SupplierRef {
  id: string;
  slug: string;
  name: string;
  logoUrl: string | null;
  verificationLevel: VerificationLevel;
  country: string | null;
}
/** components/schemas/Rfq (RFQ-05). */
export interface Rfq extends RfqSummary {
  version: number;
  description: string;
  attachments: TradeAttachment[];
  sampleRequired: boolean;
  targetUnitPrice: MoneyValue | null;
  currency: Currency;
  frequency: RfqFrequency | null;
  destinationPort: string | null;
  incoterm: string | null;
  requiredBy: string | null;
  shippingMethod: RfqShippingMethod | null;
  packaging: string | null;
  paymentPreference: RfqPaymentPreference | null;
  invitedSuppliers: SupplierRef[];
  certificationsRequired: string[];
  sourceInquiryId: string | null;
  closedAt: string | null;
  cancelReason: string | null;
  removedReason: string | null;
  awardedQuotationId: string | null;
  /** The order created on award; linked to WF-026 by OrderRef. */
  order: { id: string; status: string } | null;
  createdBy: { id: string; name: string } | null;
  timeline: RfqTimelineEntry[];
  actions: RfqActions;
  lockedFields: string[];
}

/** RFQ-06 row actions (the same rules as BQT-03..06). */
export interface QuotationRowActions {
  view: boolean;
  shortlist: boolean;
  requestRevision: boolean;
  reject: boolean;
  accept: boolean;
}
/** components/schemas/RfqQuotationRow */
export interface RfqQuotationRow {
  id: string;
  version: number;
  status: QuotationStatus;
  shortlisted: boolean;
  supplier: SupplierRef;
  unitPrice: MoneyValue;
  total: MoneyValue;
  quantity: number;
  unit: string;
  moq: number | null;
  leadTimeDays: number | null;
  validUntil: string | null;
  incoterm: string | null;
  port: string | null;
  submittedAt: string;
  updatedAt: string;
  actions: QuotationRowActions;
}
export interface RfqQuotationPage {
  items: RfqQuotationRow[];
  nextCursor: string | null;
}

export interface QuotationTerms {
  product: { id: string; name: string; slug: string; public: boolean } | null;
  quantity: number | null;
  unit: string | null;
  unitPrice: MoneyValue;
  freight: MoneyValue | null;
  total: MoneyValue;
  moq: number | null;
  leadTimeDays: number | null;
  incoterm: string | null;
  port: string | null;
  paymentTerms: string | null;
  validUntil: string | null;
  sampleTerms: string | null;
  notes: string | null;
  attachments: TradeAttachment[];
}
export interface RevisionRequest {
  note: string;
  fields: string[];
  requestedAt: string;
  requestedBy: ActorRef | null;
}
export interface QuotationVersion extends QuotationTerms {
  version: number;
  versionId: string;
  status: QuotationStatus;
  isCurrent: boolean;
  submittedAt: string | null;
  supersededAt: string | null;
  revisionRequest: RevisionRequest | null;
}
/** components/schemas/BuyerQuotationActions (BQT-02). */
export interface BuyerQuotationActions {
  shortlist: boolean;
  unshortlist: boolean;
  requestRevision: boolean;
  reject: boolean;
  accept: boolean;
  message: boolean;
}
/** components/schemas/BuyerQuotation (BQT-02). */
export interface BuyerQuotation extends QuotationTerms {
  id: string;
  version: number;
  status: QuotationStatus;
  shortlisted: boolean;
  source: {
    kind: "rfq" | "inquiry";
    rfq: { id: string; title: string; status: RfqStatus; deadline: string | null } | null;
    inquiry: { id: string; status: string } | null;
  };
  supplier: SupplierRef;
  submittedAt: string;
  updatedAt: string;
  order: { id: string; status: string } | null;
  revisionRequest: RevisionRequest | null;
  decision: {
    decidedAt: string | null;
    decidedBy: ActorRef | null;
    rejectReason: string | null;
    rejectReasonCode: string | null;
    rejectNote: string | null;
    withdrawReason: string | null;
    withdrawnAt: string | null;
  };
  versions: QuotationVersion[];
  diff: { fromVersion: number; toVersion: number; changes: { field: string }[] } | null;
  actions: BuyerQuotationActions;
}
export interface BuyerQuotationActionResult {
  quotation: BuyerQuotation;
  rfq: { id: string; status: RfqStatus } | null;
}
/** components/schemas/QuotationAcceptResult (BQT-06). */
export interface QuotationAcceptResult {
  quotation: BuyerQuotation;
  rfq: { id: string; status: RfqStatus; awardedQuotationId: string } | null;
  inquiry: { id: string; status: string } | null;
  notSelectedQuotationIds: string[];
  order: {
    id: string;
    status: string;
    currency: Currency;
    total: MoneyValue;
    acceptanceDeadline: string;
    quotationId: string;
  };
}

// ---- RFQ-04 / RFQ-05 / RFQ-06 reads ------------------------------------------------------------------------------

export function listMyRfqs(q: {
  tab?: BuyerRfqTab | null;
  q?: string;
  cursor?: string | null;
  limit?: number;
}) {
  const p = new URLSearchParams({ limit: String(q.limit ?? 20) });
  if (q.tab) p.set("tab", q.tab);
  if (q.q) p.set("q", q.q);
  if (q.cursor) p.set("cursor", q.cursor);
  return request<RfqPage>(`/api/v1/buyer/rfqs?${p.toString()}`);
}
export const getRfq = (id: string) => request<Rfq>(`/api/v1/buyer/rfqs/${enc(id)}`);
export function listRfqResponses(id: string, cursor?: string | null) {
  const p = new URLSearchParams({ limit: "50" });
  if (cursor) p.set("cursor", cursor);
  return request<RfqQuotationPage>(`/api/v1/buyer/rfqs/${enc(id)}/quotations?${p.toString()}`);
}
export const getQuotation = (id: string) =>
  request<BuyerQuotation>(`/api/v1/buyer/quotations/${enc(id)}`);

// ---- RFQ-02 / RFQ-08 / RFQ-09 / RFQ-10 writes ---------------------------------------------------------------------

export const updateRfq = (id: string, body: RfqUpdateInput) =>
  request<Rfq>(`/api/v1/buyer/rfqs/${enc(id)}`, { method: "PATCH", body });
export const closeRfq = (id: string) =>
  request<Rfq>(`/api/v1/buyer/rfqs/${enc(id)}/close`, { body: {} });
export const cancelRfq = (id: string, reason?: string) =>
  request<Rfq>(`/api/v1/buyer/rfqs/${enc(id)}/cancel`, { body: reason ? { reason } : {} });
export const deleteRfqDraft = (id: string, version: number) =>
  request<null>(`/api/v1/buyer/rfqs/${enc(id)}?version=${version}`, { method: "DELETE" });

// ---- BQT-03..06 quotation decisions ---------------------------------------------------------------------------------

export const shortlistQuotation = (id: string) =>
  request<BuyerQuotationActionResult>(`/api/v1/buyer/quotations/${enc(id)}/shortlist`, {
    body: {},
  });
export const requestQuotationRevision = (id: string, note: string) =>
  request<BuyerQuotationActionResult>(`/api/v1/buyer/quotations/${enc(id)}/request-revision`, {
    body: { note },
  });
export const rejectQuotation = (
  id: string,
  body: { reason?: string; reasonCode?: string; note?: string },
) => request<BuyerQuotationActionResult>(`/api/v1/buyer/quotations/${enc(id)}/reject`, { body });
/**
 * BQT-06 (`Idempotency-Key` required). The caller makes ONE key per accept attempt and passes the same key again when
 * it retries that attempt, so a retried request after a lost response replays the stored result instead of failing.
 */
export const acceptQuotation = (id: string, idempotencyKey: string) =>
  request<QuotationAcceptResult>(`/api/v1/buyer/quotations/${enc(id)}/accept`, {
    body: {},
    idempotencyKey,
  });

// ---- BQT-08 / BQT-09 quotation thread (FF_RFQ_MESSAGES, B-71) ------------------------------------------------------

/** BQT-08: the thread of one RFQ quotation, newest page first (items oldest first; `nextCursor` = older). */
export const listQuotationMessages = (id: string, cursor: string | null) =>
  request<QuotationThreadPage>(
    `/api/v1/buyer/quotations/${enc(id)}/messages${cursor ? `?cursor=${enc(cursor)}` : ""}`,
  );
/** BQT-09 (optional Idempotency-Key: the caller keeps one per payload so a retry never posts twice). */
export const sendQuotationMessage = (
  id: string,
  body: { body: string; attachmentUploadIds?: string[] },
  idempotencyKey: string,
) =>
  request<QuotationThreadPostResult>(`/api/v1/buyer/quotations/${enc(id)}/messages`, { body, idempotencyKey });

// ---- RFQ-07 comparison (WF-018, T3-24) ------------------------------------------------------------------------------

/** components/schemas/ComparisonColumn: `actions` mirror BQT-04..06 for the caller (the server decides). */
export interface ComparisonColumn {
  quotation: { id: string; version: number; status: QuotationStatus; shortlisted: boolean };
  supplier: SupplierRef & {
    yearsInBusiness?: number | null;
    certifications: string[];
    /** Null unless FF_SUPPLIER_METRICS is on (B-23): the table shows "—". */
    metrics: { responseRate: number | null; onTimeRate: number | null };
  };
  unitPrice: MoneyValue;
  total: MoneyValue;
  quantity?: number;
  unit?: string;
  moq?: number | null;
  leadTimeDays?: number | null;
  incoterm?: string | null;
  port?: string | null;
  paymentTerms?: string | null;
  validUntil?: string | null;
  sampleTerms?: string | null;
  notes?: string | null;
  attachments: TradeAttachment[];
  actions: { accept: boolean; requestRevision: boolean; reject: boolean };
}
/** components/schemas/RfqComparison (RFQ-07). */
export interface RfqComparison {
  rfq: {
    id: string;
    title: string;
    status: RfqStatus;
    quantity?: number | null;
    unit?: string | null;
  };
  columns: ComparisonColumn[];
  highlights: { unitPrice: string[]; total: string[]; leadTime: string[] };
}
/** RFQ-07: 2–4 quotation ids of this RFQ, in column order (`quotationIds` repeated). */
export function compareRfqQuotations(rfqId: string, quotationIds: readonly string[]) {
  const p = new URLSearchParams();
  for (const id of quotationIds) p.append("quotationIds", id);
  return request<RfqComparison>(`/api/v1/buyer/rfqs/${enc(rfqId)}/compare?${p.toString()}`);
}
