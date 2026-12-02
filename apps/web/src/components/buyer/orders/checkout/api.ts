"use client";
// Typed browser client for the direct-order checkout (WF-020…023, D-01 tracking only, CTO D6; T4-23). Mirrors
// docs/api/openapi.yaml (x-api-id ORD-02, ORD-03, ORD-04, ORD-05, ORD-06, BUY-03); request bodies use the shared Zod
// input types and responses the shared Zod output types (@tenzen/shared, schemas/m4.ts). Same-origin, cookie session.
// Never throws: callers render loading / error / conflict / permission / session-expired states from the result. The
// failure shape and copy are the shared portal ones (supplier/api.ts).
import type { z } from "zod";
import type { BuyerOrder, OrderDraftUpdateInput, buyerOrderPageSchema } from "@tenzen/shared";
import { SESSION_EXPIRED_EVENT } from "@/components/shell/client-api";
import type { ApiFailure, ApiResult, FieldIssue } from "@/components/supplier/api";
import type { AddressPage } from "@/components/buyer/api";

export type { ApiFailure, ApiResult, FieldIssue, BuyerOrder };
export { describeFailure } from "@/components/supplier/api";

export type BuyerOrderPage = z.infer<typeof buyerOrderPageSchema>;
export type BuyerOrderSummary = BuyerOrderPage["items"][number];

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

/** ORD-05 `status=draft&includeLines=true`: the company's Draft orders, one per supplier (the D6 cart). */
export const listDraftOrders = () =>
  request<BuyerOrderPage>("/api/v1/buyer/orders?status=draft&includeLines=true&limit=20");

/** ORD-06 order detail (the checkout steps read the Draft; WF-023 reads the placed order). */
export const getOrder = (id: string) => request<BuyerOrder>(`/api/v1/buyer/orders/${enc(id)}`);

/** ORD-02 edit a Draft (lines, ship-to, incoterm, payment terms); versioned (409 `stale_version`). */
export const updateDraft = (id: string, body: OrderDraftUpdateInput) =>
  request<BuyerOrder>(`/api/v1/buyer/orders/${enc(id)}`, { method: "PATCH", body });

/** ORD-04 delete a Draft (soft delete, 204). */
export const deleteDraft = (id: string) =>
  request<null>(`/api/v1/buyer/orders/${enc(id)}`, { method: "DELETE" });

/** ORD-03 Place order: Draft → Pending Supplier Acceptance. The key makes a retried click replay the first answer. */
export const submitDraft = (id: string, version: number, idempotencyKey: string) =>
  request<BuyerOrder>(`/api/v1/buyer/orders/${enc(id)}/submit`, {
    body: { version },
    idempotencyKey,
  });

/** BUY-03 the company's addresses (ship-to choices on WF-021, BR-ACC-15). */
export const listAddresses = () => request<AddressPage>("/api/v1/buyer/addresses?limit=100");
