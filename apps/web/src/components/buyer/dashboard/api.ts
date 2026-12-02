"use client";
// Typed browser client for the buyer dashboard (WF-024, T4-24). Mirrors docs/api/openapi.yaml x-api-id BDASH-01 and
// ORD-05 (`status=draft`, the D6 cart count); saved products (SAVE-01) and recently viewed (RECV-01) come from the
// buyer client (components/buyer/api.ts). Responses use the shared Zod output types (@tenzen/shared, schemas/m4.ts).
// Never throws: callers render loading / error / permission / session-expired states from the result.
import type { z } from "zod";
import type { buyerDashboardSchema } from "@tenzen/shared";
import { listDraftOrders, type ApiResult } from "@/components/buyer/orders/checkout/api";
import { SESSION_EXPIRED_EVENT } from "@/components/shell/client-api";

export type BuyerDashboard = z.infer<typeof buyerDashboardSchema>;
export type AttentionItem = BuyerDashboard["needsAttention"][number];
export {
  describeFailure,
  type ApiFailure,
  type ApiResult,
} from "@/components/buyer/orders/checkout/api";
export { listRecentlyViewed, listSavedItems } from "@/components/buyer/api";

/** BDASH-01 GET /api/v1/buyer/dashboard. */
export async function getDashboard(): Promise<ApiResult<BuyerDashboard>> {
  let res: Response;
  try {
    res = await fetch("/api/v1/buyer/dashboard", {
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
  if (res.ok) return { ok: true, data: (await res.json()) as BuyerDashboard };
  // Same failure shape as every portal client (401 dispatches the session-expired event there).
  return failureOf(res);
}

async function failureOf(res: Response): Promise<ApiResult<never>> {
  let body: {
    error?: {
      code?: string;
      message?: string;
      requestId?: string;
      details?: Record<string, unknown>;
    };
  } = {};
  try {
    body = (await res.json()) as typeof body;
  } catch {
    body = {};
  }
  const details = body.error?.details ?? {};
  if (res.status === 401 && typeof window !== "undefined") {
    window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
  }
  return {
    ok: false,
    status: res.status,
    code: body.error?.code ?? null,
    reason: typeof details.reason === "string" ? details.reason : null,
    message: body.error?.message ?? null,
    issues: [],
    requestId: body.error?.requestId ?? res.headers.get("x-request-id"),
    details,
  };
}

/** The number of Draft orders in the cart (ORD-05 `status=draft`; one per supplier, D6). */
export async function draftCount(): Promise<ApiResult<number>> {
  const r = await listDraftOrders();
  return r.ok ? { ok: true, data: r.data.items.length } : r;
}
