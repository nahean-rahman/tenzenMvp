"use client";
// Browser client for the supplier quotation screens (WF-047 composer, WF-048 list): SQT-01 list, SQT-02 create draft,
// SQT-03 detail, SQT-04 autosave / edit (ADR-005 `editVersion`), SQT-05 submit, SQT-06 withdraw, SQT-07 revise,
// SQT-08 delete draft; the composer's source panels read SRFQ-02 (RFQ, quote lock) and SINQ-02 (inquiry); the product
// picker reads PRD-01; uploads go through UPL-01/02 (`quotation_attachment`, shared helper). Mirrors
// docs/api/openapi.yaml. Same-origin, cookie session. Never throws: callers render the loading / error / conflict /
// permission / session-expired states from the result.
import type { Currency } from "@tenzen/shared";
import { SESSION_EXPIRED_EVENT } from "@/components/shell/client-api";
import type { QuotationThreadPage, QuotationThreadPostResult } from "@/components/quotation-thread/messages-panel";
import type { TemplateTerms } from "./quotation-model";
import {
  describeFailure,
  listProducts,
  uploadFile,
  UploadError,
  type ApiFailure,
  type ApiResult,
  type FieldIssue,
} from "@/components/supplier/api";

export type { ApiFailure, ApiResult, FieldIssue };
export { describeFailure, listProducts, uploadFile, UploadError };

type Json = Record<string, unknown>;

async function request<T>(
  path: string,
  init: { method?: string; body?: unknown; idempotent?: boolean; idempotencyKey?: string } = {},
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
        ...(init.idempotencyKey
          ? { "idempotency-key": init.idempotencyKey }
          : init.idempotent
            ? { "idempotency-key": crypto.randomUUID() }
            : {}),
      },
      ...(init.body !== undefined
        ? {
            // Money is minor units; a bigint never reaches JSON.stringify (it is a safe integer here).
            body: JSON.stringify(init.body, (_k, v: unknown) =>
              typeof v === "bigint" ? Number(v) : v,
            ),
          }
        : {}),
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

/** components/schemas/SupplierQuotationTab (CTO D5). */
export type SupplierQuotationTab =
  "draft" | "submitted" | "revision_requested" | "accepted" | "rejected" | "expired" | "withdrawn";

export type QuoteLockReason =
  | "supplier_not_verified"
  | "verified_exporter_required"
  | "supplier_suspended"
  | "deadline_passed"
  | "rfq_not_open";

export interface Money {
  amountMinor: number;
  currency: Currency;
}

/** components/schemas/TradeAttachment */
export interface TradeAttachment {
  uploadId: string;
  fileName: string;
  contentType: string | null;
  sizeBytes: number | null;
  contentUrl: string;
}

/** components/schemas/TradeProductRef */
export interface ProductRef {
  id: string;
  name: string;
  slug?: string | null;
  public?: boolean;
}

/** components/schemas/RfqBuyerSummary (no contact, BR-RFQ-13). */
export interface RfqBuyerSummary {
  country: string | null;
  businessType: string | null;
  memberSince?: number | null;
  emailVerified?: boolean | null;
}

/** components/schemas/QuotationSourceRef */
export interface QuotationSourceRef {
  kind: "rfq" | "inquiry";
  rfq?: { id: string; title: string; status: string; deadline?: string | null } | null;
  inquiry?: { id: string; status: string } | null;
}

/** components/schemas/QuotationBuyerRef */
export interface QuotationBuyerRef {
  kind: "rfq_summary" | "inquiry_buyer";
  rfqBuyer?: RfqBuyerSummary | null;
  inquiryBuyer?: { id: string; companyName: string; country: string | null } | null;
}

/** components/schemas/SupplierQuotationSummary (SQT-01 rows). */
export interface QuotationSummary {
  id: string;
  version: number;
  status: QuotationStatus;
  shortlisted: boolean;
  source: QuotationSourceRef;
  buyer: QuotationBuyerRef;
  product: ProductRef | null;
  quantity: number | null;
  unit: string | null;
  unitPrice: Money | null;
  total: Money | null;
  validUntil: string | null;
  submittedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** The order created on accept; screens link it to `/supplier/orders/:id` ("View Order"). */
  order: { id: string; status: string } | null;
}

/** components/schemas/QuotationTerms */
export interface QuotationTerms {
  product: ProductRef | null;
  quantity: number | null;
  unit: string | null;
  unitPrice: Money | null;
  freight: Money | null;
  total: Money | null;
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
  requestedBy?: { name: string } | null;
}

/** components/schemas/QuotationVersion */
export interface QuotationVersion extends QuotationTerms {
  version: number;
  versionId: string;
  status: QuotationStatus;
  isCurrent: boolean;
  submittedAt: string | null;
  supersededAt: string | null;
  revisionRequest: RevisionRequest | null;
}

/** components/schemas/QuotationDiff */
export interface QuotationDiff {
  fromVersion: number;
  toVersion: number;
  changes: { field: string; before: unknown; after: unknown }[];
}

/** components/schemas/SupplierQuotation (SQT-03). */
export interface SupplierQuotation extends QuotationSummary, QuotationTerms {
  editVersion: number;
  revisionRequest: RevisionRequest | null;
  decision: {
    decidedAt?: string | null;
    rejectReason?: string | null;
    rejectReasonCode?: string | null;
    rejectNote?: string | null;
    withdrawReason?: string | null;
    withdrawnAt?: string | null;
  };
  versions: QuotationVersion[];
  diff: QuotationDiff | null;
  quoteLock: { reason: QuoteLockReason; message?: string } | null;
  createdBy: { id: string; name: string } | null;
  actions: {
    edit: boolean;
    delete: boolean;
    submit: boolean;
    withdraw: boolean;
    revise: boolean;
    message: boolean;
  };
}

export type QuotationTabCounts = Record<SupplierQuotationTab, number>;

/** components/schemas/SupplierQuotationPage */
export interface QuotationPage {
  items: QuotationSummary[];
  nextCursor: string | null;
  counts: QuotationTabCounts;
}

/** components/schemas/QuotationReviseResult */
export interface ReviseResult {
  quotation: SupplierQuotation;
  diff: QuotationDiff;
}

/** components/schemas/SupplierRfq (the fields the composer's RFQ panel reads). */
export interface SupplierRfq {
  id: string;
  status: string;
  title: string;
  quantity: number;
  unit: string;
  destinationCountry: string | null;
  destinationPort: string | null;
  targetUnitPrice: Money | null;
  deadline: string;
  buyer: RfqBuyerSummary;
  description: string;
  incoterm: string | null;
  paymentPreference: string | null;
  sampleRequired: boolean;
  certificationsRequired?: string[];
  myQuotation: { id: string; status: QuotationStatus; version: number } | null;
  quotable: boolean;
  quoteLock: { reason: QuoteLockReason; message?: string } | null;
}

/** components/schemas/SupplierInquiry (the fields the composer's inquiry panel reads). */
export interface SupplierInquiry {
  id: string;
  status: string;
  buyer: { id: string; companyName: string; country: string | null };
  product: ProductRef | null;
  quantity: number | null;
  unit: string | null;
  requirements?: string | null;
  quotations: { id: string; status: QuotationStatus }[];
  actions: { sendQuotation: boolean };
}

/** Writable terms (components/schemas/QuotationFields): omitted = unchanged / prefilled, null clears. */
export interface QuotationFieldsBody {
  productId?: string | null;
  quantity?: number | null;
  unit?: string | null;
  unitPrice?: Money | null;
  freight?: Money | null;
  moq?: number | null;
  leadTimeDays?: number | null;
  incoterm?: string | null;
  port?: string | null;
  paymentTerms?: string | null;
  validUntil?: string | null;
  sampleTerms?: string | null;
  notes?: string | null;
  attachmentUploadIds?: string[];
}

// ---- SQT-01 … SQT-08 ---------------------------------------------------------------------------------------------

export function listQuotations(q: {
  tab: SupplierQuotationTab | null;
  q: string;
  cursor: string | null;
  limit: number;
}) {
  const sp = new URLSearchParams();
  if (q.tab) sp.set("tab", q.tab);
  if (q.q) sp.set("q", q.q);
  if (q.cursor) sp.set("cursor", q.cursor);
  sp.set("limit", String(q.limit));
  return request<QuotationPage>(`/api/v1/supplier/quotations?${sp.toString()}`);
}

export const getQuotation = (id: string) =>
  request<SupplierQuotation>(`/api/v1/supplier/quotations/${enc(id)}`);

export const createQuotation = (
  body: QuotationFieldsBody & ({ rfqId: string } | { inquiryId: string }),
) => request<SupplierQuotation>("/api/v1/supplier/quotations", { body, idempotent: true });

export const updateQuotation = (id: string, body: QuotationFieldsBody & { editVersion: number }) =>
  request<SupplierQuotation>(`/api/v1/supplier/quotations/${enc(id)}`, { method: "PATCH", body });

export const deleteQuotation = (id: string) =>
  request<null>(`/api/v1/supplier/quotations/${enc(id)}`, { method: "DELETE" });

export const submitQuotation = (id: string) =>
  request<SupplierQuotation>(`/api/v1/supplier/quotations/${enc(id)}/submit`, { body: {} });

export const withdrawQuotation = (id: string, reason: string) =>
  request<SupplierQuotation>(`/api/v1/supplier/quotations/${enc(id)}/withdraw`, {
    body: { reason },
  });

export const reviseQuotation = (id: string, body: QuotationFieldsBody) =>
  request<ReviseResult>(`/api/v1/supplier/quotations/${enc(id)}/revise`, {
    body,
    idempotent: true,
  });

// ---- Sources (SRFQ-02, SINQ-02) -----------------------------------------------------------------------------------

// ---- SQT-09…12 quotation templates (FF_QUOTATION_TEMPLATES, B-08) ---------------------------------------------------

/** components/schemas/QuotationTemplate */
export interface QuotationTemplate {
  id: string;
  name: string;
  terms: TemplateTerms;
  version: number;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
}
export interface QuotationTemplatePage {
  items: QuotationTemplate[];
  nextCursor: string | null;
}
/** SQT-09: most recently updated first. */
export const listQuotationTemplates = (cursor: string | null = null) =>
  request<QuotationTemplatePage>(
    `/api/v1/supplier/quotation-templates?limit=50${cursor ? `&cursor=${enc(cursor)}` : ""}`,
  );
/** SQT-10 (409 `already_exists` when the company has a template with that name). */
export const createQuotationTemplate = (body: { name: string; terms: TemplateTerms }) =>
  request<QuotationTemplate>("/api/v1/supplier/quotation-templates", { body, idempotent: true });
/** SQT-11 (ADR-005 `version`; omitted keys keep their value). */
export const updateQuotationTemplate = (id: string, body: { version: number; name?: string; terms?: TemplateTerms }) =>
  request<QuotationTemplate>(`/api/v1/supplier/quotation-templates/${enc(id)}`, { method: "PATCH", body });
/** SQT-12 */
export const deleteQuotationTemplate = (id: string) =>
  request<null>(`/api/v1/supplier/quotation-templates/${enc(id)}`, { method: "DELETE" });

// ---- SQT-13 / SQT-14 quotation thread (FF_RFQ_MESSAGES, B-71) ------------------------------------------------------

/** SQT-13: the thread of one RFQ quotation, newest page first (items oldest first; `nextCursor` = older). */
export const listQuotationMessages = (id: string, cursor: string | null) =>
  request<QuotationThreadPage>(
    `/api/v1/supplier/quotations/${enc(id)}/messages${cursor ? `?cursor=${enc(cursor)}` : ""}`,
  );
/** SQT-14 (optional Idempotency-Key: the caller keeps one per payload so a retry never posts twice). */
export const sendQuotationMessage = (
  id: string,
  body: { body: string; attachmentUploadIds?: string[] },
  idempotencyKey: string,
) =>
  request<QuotationThreadPostResult>(`/api/v1/supplier/quotations/${enc(id)}/messages`, { body, idempotencyKey });

export const getSupplierRfq = (id: string) =>
  request<SupplierRfq>(`/api/v1/supplier/rfqs/${enc(id)}`);

export const getSupplierInquiry = (id: string) =>
  request<SupplierInquiry>(`/api/v1/supplier/inquiries/${enc(id)}`);
