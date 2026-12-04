"use client";
// Small same-origin JSON client for the M5 platform screens (T5-18): the notification centres (NTF-01…04, NPREF), the
// admin dashboard (ADASH-01), audit search (AUD-01…03) and the settings sections (SET, ROLE, NTPL). Response types come
// from the shared Zod schemas in @tenzen/shared (z.infer), which m5.test.ts keeps equal to docs/api/openapi.yaml.
// Never throws: callers render loading / error / permission / session-expired states from the result. A 401 (or a staff
// idle timeout) raises the shell's session-expired event, like every other portal client.
import type { ApiFailure, ApiResult, FieldIssue } from "@/components/shell/api-failure";
import { SESSION_EXPIRED_EVENT } from "@/components/shell/client-api";

export type { ApiFailure, ApiResult, FieldIssue };

type Json = Record<string, unknown>;
export type QueryValue = string | number | boolean | null | undefined | readonly string[];

/** Query string with repeatable keys; empty values are left out. */
export function query(q: Record<string, QueryValue>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) {
    if (v === undefined || v === null || v === "") continue;
    if (Array.isArray(v)) for (const x of v) p.append(k, String(x));
    else p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : "";
}

export function failure(status: number, json: Json | null = null, requestId: string | null = null): ApiFailure {
  const err = (json?.error ?? null) as {
    code?: string;
    message?: string;
    requestId?: string;
    details?: Json;
  } | null;
  const details = err?.details ?? {};
  const issues = Array.isArray(details.issues) ? (details.issues as FieldIssue[]) : [];
  return {
    ok: false,
    status,
    code: err?.code ?? null,
    reason: typeof details.reason === "string" ? details.reason : null,
    message: err?.message ?? null,
    issues,
    requestId: err?.requestId ?? requestId,
    details,
  };
}

function announceExpiry(f: ApiFailure): void {
  if (
    typeof window !== "undefined" &&
    (f.status === 401 || (f.status === 403 && f.reason === "session_idle_timeout"))
  ) {
    window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
  }
}

export async function request<T>(
  path: string,
  init: { method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; body?: unknown } = {},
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
        ...(init.method && init.method !== "GET" ? { "idempotency-key": crypto.randomUUID() } : {}),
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
  const f = failure(res.status, json, res.headers.get("x-request-id"));
  announceExpiry(f);
  return f;
}

/**
 * Downloads a file endpoint (CSV export) through fetch so a refusal (422 range, 403) shows on the page instead of a
 * raw JSON tab. Resolves with the file name on success.
 */
export async function download(path: string, fallbackName: string): Promise<ApiResult<{ fileName: string }>> {
  let res: Response;
  try {
    res = await fetch(path, { credentials: "same-origin", cache: "no-store" });
  } catch {
    return failure(0);
  }
  if (!res.ok) {
    let json: Json | null = null;
    try {
      json = (await res.json()) as Json;
    } catch {
      json = null;
    }
    const f = failure(res.status, json, res.headers.get("x-request-id"));
    announceExpiry(f);
    return f;
  }
  const blob = await res.blob();
  const cd = res.headers.get("content-disposition") ?? "";
  const fileName = /filename="([^"]+)"/.exec(cd)?.[1] ?? fallbackName;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { ok: true, data: { fileName } };
}

/** True when the visitor must sign in again (spec 10 session-expired state). */
export function isSessionExpired(f: ApiFailure): boolean {
  return (
    f.status === 401 ||
    (f.status === 403 && (f.reason === "session_idle_timeout" || f.reason === "two_factor_required"))
  );
}

/** Read-only "view as" session (BR-IMP-02, CTO D13): every write answers 403 `impersonation_read_only`. */
export const isImpersonationReadOnly = (f: ApiFailure) =>
  f.status === 403 && f.reason === "impersonation_read_only";

export const IMPERSONATION_READ_ONLY_TEXT =
  "You are viewing this account read-only. Changes are disabled while you view as another user.";
