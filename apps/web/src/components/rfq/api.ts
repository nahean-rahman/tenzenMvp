"use client";
// Browser client for the RFQ create wizard (WF-014 / WF-015): RFQ-01 create draft, RFQ-02 autosave / edit (ADR-005
// `version`), RFQ-03 publish, RFQ-05 draft reload, CAT-01 category tree, CATL-05 invite-supplier search and CATL-06
// for a `?supplier=` pre-selection; uploads go through UPL-01/02 (`rfq_attachment`, shared helper). Mirrors
// docs/api/openapi.yaml; request bodies are the shared Zod-inferred types. Same-origin, cookie session. Never throws:
// callers render loading / error / conflict / permission / session-expired states from the result.
import type { Currency, RfqCreateInput, RfqUpdateInput } from "@tenzen/shared";
import { SESSION_EXPIRED_EVENT } from "@/components/shell/client-api";
import {
  describeFailure,
  issuesByPath,
  uploadFile,
  UploadError,
  type ApiFailure,
  type ApiResult,
  type FieldIssue,
} from "@/components/supplier/api";
import type {
  Incoterm,
  RfqFrequency,
  RfqPaymentPreference,
  RfqShippingMethod,
  RfqVisibility,
} from "./labels";

export type { ApiFailure, ApiResult, FieldIssue };
export { describeFailure, issuesByPath, uploadFile, UploadError };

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

export type VerificationLevel = "unverified" | "verified" | "verified_exporter" | "audited";

/** components/schemas/TradeAttachment */
export interface TradeAttachment {
  uploadId: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  contentUrl: string;
}

/** components/schemas/TradeSupplierRef (invited suppliers). */
export interface SupplierRef {
  id: string;
  slug?: string;
  name: string;
  logoUrl?: string | null;
  verificationLevel: VerificationLevel;
}

/** components/schemas/Rfq (the fields the wizard reads). */
export interface Rfq {
  id: string;
  status: string;
  version: number;
  title: string;
  category: { id: string; name: string; slug?: string } | null;
  description: string;
  attachments: TradeAttachment[];
  sampleRequired: boolean;
  quantity: number | null;
  unit: string | null;
  targetUnitPrice: { amountMinor: number; currency: Currency } | null;
  currency: Currency;
  frequency: RfqFrequency | null;
  destinationCountry: string | null;
  destinationPort: string | null;
  incoterm: Incoterm | null;
  requiredBy: string | null;
  shippingMethod: RfqShippingMethod | null;
  packaging: string | null;
  paymentPreference: RfqPaymentPreference | null;
  deadline: string | null;
  visibility: RfqVisibility;
  invitedSuppliers: SupplierRef[];
  certificationsRequired: string[];
  sourceInquiryId: string | null;
  updatedAt: string;
}

/** components/schemas/RfqPublishResult */
export interface RfqPublishResult {
  rfq: Rfq;
  notifiedSupplierCount: number;
}

/** CAT-01 node. */
export interface CategoryNode {
  id: string;
  slug: string;
  name: string;
  children?: CategoryNode[];
}

// ---- RFQ-01, RFQ-02, RFQ-03, RFQ-05 -------------------------------------------------------------------------------

export const getRfq = (id: string) => request<Rfq>(`/api/v1/buyer/rfqs/${enc(id)}`);

export const createRfq = (body: RfqCreateInput) =>
  request<Rfq>("/api/v1/buyer/rfqs", { body, idempotent: true });

export const updateRfq = (id: string, body: RfqUpdateInput) =>
  request<Rfq>(`/api/v1/buyer/rfqs/${enc(id)}`, { method: "PATCH", body });

export const publishRfq = (id: string) =>
  request<RfqPublishResult>(`/api/v1/buyer/rfqs/${enc(id)}/publish`, {
    body: {},
    idempotent: true,
  });

// ---- CAT-01, CATL-05, CATL-06 -------------------------------------------------------------------------------------

export const getCategoryTree = () =>
  request<{ items: CategoryNode[] }>("/api/v1/categories?depth=3");

/** CATL-05 (public): listable suppliers only (BR-DISC-05), the invite picker's search. */
export const searchSuppliers = (q: string) =>
  request<{ items: SupplierRef[]; total: number }>(
    `/api/v1/catalog/suppliers?${new URLSearchParams({ q, pageSize: "8", facets: "false" }).toString()}`,
  );

/** CATL-06 (public): the supplier named by `?supplier=` (404 when not listable). */
export const getSupplier = (id: string) =>
  request<SupplierRef>(`/api/v1/catalog/suppliers/${enc(id)}`);
