// SFIN-06 client (WF-053 ledger; BR-FIN-19 approved D-31, B-18, FF_BANK_RECONCILIATION). Kept apart from ../api.ts so
// the ledger stays self-contained. Same failure shape as the other finance clients (shell/api-failure).
import type { SupplierLedgerPage } from "@tenzen/shared";
import type { ApiFailure, ApiResult } from "@/components/shell/api-failure";
import { SESSION_EXPIRED_EVENT } from "@/components/shell/client-api";

export type SupplierLedgerPageView = SupplierLedgerPage;
export type SupplierLedgerEntryView = SupplierLedgerPage["items"][number];

const failure = (status: number, body: Record<string, unknown> | null, requestId: string | null): ApiFailure => {
  const err = (body?.error ?? null) as { code?: string; message?: string; requestId?: string; details?: Record<string, unknown> } | null;
  const details = err?.details ?? {};
  const reason = typeof details.reason === "string" ? details.reason : null;
  return {
    ok: false,
    status,
    code: err?.code ?? null,
    reason,
    message: err?.message ?? null,
    issues: [],
    requestId: err?.requestId ?? requestId,
    details,
  };
};

/** SFIN-06 GET /api/v1/supplier/finance/ledger (newest first, running balance per currency). */
export async function listSupplierLedger(q: { cursor?: string; limit?: number } = {}): Promise<ApiResult<SupplierLedgerPageView>> {
  const p = new URLSearchParams();
  if (q.cursor) p.set("cursor", q.cursor);
  if (q.limit) p.set("limit", String(q.limit));
  const qs = p.toString();
  let res: Response;
  try {
    res = await fetch(`/api/v1/supplier/finance/ledger${qs ? `?${qs}` : ""}`, {
      credentials: "same-origin",
      cache: "no-store",
      headers: { accept: "application/json" },
    });
  } catch {
    return failure(0, null, null);
  }
  let body: Record<string, unknown> | null = null;
  try {
    const text = await res.text();
    body = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  } catch {
    body = null;
  }
  if (!res.ok) {
    const f = failure(res.status, body, res.headers.get("x-request-id"));
    if (typeof window !== "undefined" && (res.status === 401 || (res.status === 403 && f.reason === "session_idle_timeout")))
      window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    return f;
  }
  return { ok: true, data: body as unknown as SupplierLedgerPageView };
}
