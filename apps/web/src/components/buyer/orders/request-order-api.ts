"use client";
// ORD-01 "Request order" (CTO D6) and the request helper of the buyer orders client. Kept apart from ./api.ts so the
// public "Request order" islands (WF-004 search cards, WF-006 / WF-007 product detail) ship only this, not the whole
// buyer orders and shipments client (perf M4 P1). ./api.ts builds every other call on `orderRequest`.
import type { z } from "zod";
import type { OrderDraftCreateInput, orderCreateResultSchema } from "@tenzen/shared";
import type { ApiResult, FieldIssue } from "@/components/shell/api-failure";
import { SESSION_EXPIRED_EVENT } from "@/components/shell/client-api";

export type OrderCreateResult = z.infer<typeof orderCreateResultSchema>;

type Json = Record<string, unknown>;

export async function orderRequest<T>(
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

/** ORD-01: adds the lines to the company's Draft for that supplier, creating it if none. */
export const requestOrder = (body: OrderDraftCreateInput, idempotencyKey: string) =>
  orderRequest<OrderCreateResult>(`/api/v1/buyer/orders`, { body, idempotencyKey });
