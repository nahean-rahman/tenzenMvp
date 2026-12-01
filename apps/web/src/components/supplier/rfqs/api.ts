"use client";
// Browser client for the supplier RFQ marketplace (WF-046 `/supplier/rfqs`, spec-only `/supplier/rfqs/:id` and
// `/supplier/rfqs/saved`; spec 05 §8): SRFQ-01 feed, SRFQ-02 detail, SRFQ-03/04 save / unsave, SRFQ-05 Not interested,
// SRFQ-06 undo (FF_RFQ_FEED_RULES on only). Mirrors docs/api/openapi.yaml. Same-origin, cookie session. Never throws:
// callers render the loading / error / permission / session-expired states from the result.
import type { Currency } from "@tenzen/shared";
import type { RfqOpportunity } from "@tenzen/ui";
import type {
  RfqFrequency,
  RfqPaymentPreference,
  RfqShippingMethod,
} from "@/components/buyer/rfqs/api";
import { SESSION_EXPIRED_EVENT } from "@/components/shell/client-api";
import { describeFailure, type ApiFailure, type ApiResult } from "@/components/supplier/api";

export type { ApiFailure, ApiResult };
export { describeFailure };

type Json = Record<string, unknown>;

async function request<T>(path: string, method = "GET"): Promise<ApiResult<T>> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      headers: { accept: "application/json" },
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
    issues: Array.isArray(details.issues) ? (details.issues as ApiFailure["issues"]) : [],
    requestId: err?.requestId ?? res.headers.get("x-request-id"),
    details,
  };
}

const enc = encodeURIComponent;

// ---- Response types (components/schemas) ---------------------------------------------------------------------------

/** components/schemas/SupplierRfqCard (the DS card's props are the same shape). */
export type SupplierRfqCard = RfqOpportunity & {
  category: { id: string; slug: string; name: string } | null;
  targetUnitPrice: { amountMinor: number; currency: Currency } | null;
  certificationsRequired: string[];
};

/** components/schemas/SupplierRfqPage */
export interface SupplierRfqPage {
  items: SupplierRfqCard[];
  nextCursor: string | null;
}

/** components/schemas/TradeAttachment */
export interface TradeAttachment {
  uploadId: string;
  fileName: string;
  contentType: string | null;
  sizeBytes: number | null;
  contentUrl: string;
}

/** components/schemas/SupplierRfq (SRFQ-02). */
export interface SupplierRfq extends SupplierRfqCard {
  description: string;
  attachments: TradeAttachment[];
  sampleRequired: boolean;
  frequency: RfqFrequency | null;
  incoterm: string | null;
  requiredBy: string | null;
  shippingMethod: RfqShippingMethod | null;
  packaging: string | null;
  paymentPreference: RfqPaymentPreference | null;
}

// ---- SRFQ-01 … SRFQ-06 -------------------------------------------------------------------------------------------

/** SRFQ-01; `query` is the API query string built by `feedApiQuery` (feed-query.ts). */
export const listSupplierRfqs = (query: string) =>
  request<SupplierRfqPage>(`/api/v1/supplier/rfqs?${query}`);

export const getSupplierRfq = (id: string) =>
  request<SupplierRfq>(`/api/v1/supplier/rfqs/${enc(id)}`);

export const saveRfq = (id: string, saved: boolean) =>
  request<{ rfqId: string; saved: boolean }>(
    `/api/v1/supplier/rfqs/${enc(id)}/saved`,
    saved ? "PUT" : "DELETE",
  );

export const dismissRfq = (id: string) =>
  request<{ rfqId: string; dismissed: boolean; scope: "user" | "company" }>(
    `/api/v1/supplier/rfqs/${enc(id)}/not-interested`,
    "POST",
  );

/** SRFQ-06: only served while FF_RFQ_FEED_RULES is on (404 otherwise); the screens offer it only then. */
export const undoDismissRfq = (id: string) =>
  request<{ rfqId: string; dismissed: boolean; scope: "company" }>(
    `/api/v1/supplier/rfqs/${enc(id)}/not-interested`,
    "DELETE",
  );
