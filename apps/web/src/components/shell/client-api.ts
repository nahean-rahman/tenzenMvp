"use client";
import type { AppNotification, ApiResult, Me, NotificationPage, WorkspaceKind } from "./types";

/**
 * Browser-side calls to the documented API (docs/api/openapi.yaml). Same-origin, cookie session.
 * Never throws: callers render loading / error / session-expired states from the result.
 */
async function call<T>(path: string, init: RequestInit = {}): Promise<ApiResult<T>> {
  try {
    const res = await fetch(path, {
      credentials: "same-origin",
      ...init,
      headers: {
        accept: "application/json",
        ...(init.body ? { "content-type": "application/json" } : {}),
        ...init.headers,
      },
    });
    if (res.ok) {
      const text = await res.text();
      return { ok: true, data: (text ? JSON.parse(text) : null) as T };
    }
    let reason: string | undefined;
    let requestId: string | undefined;
    try {
      const body = (await res.json()) as {
        error?: { details?: { reason?: string }; requestId?: string };
      };
      reason = body.error?.details?.reason;
      requestId = body.error?.requestId;
    } catch {
      /* non-JSON error body */
    }
    requestId ??= res.headers.get("x-request-id") ?? undefined;
    return {
      ok: false,
      status: res.status,
      ...(reason ? { reason } : {}),
      ...(requestId ? { requestId } : {}),
    };
  } catch {
    return { ok: false, status: 0 };
  }
}

/** True when the failure means the visitor must sign in again (spec 10 session-expired state). */
export function isSessionProblem(r: ApiResult<unknown>): boolean {
  return (
    !r.ok &&
    (r.status === 401 ||
      (r.status === 403 &&
        (r.reason === "session_idle_timeout" || r.reason === "two_factor_required")))
  );
}

/** NTF-01 */
export function listNotifications(opts: {
  workspace?: WorkspaceKind | undefined;
  unread?: boolean;
  limit?: number;
}): Promise<ApiResult<NotificationPage>> {
  const q = new URLSearchParams();
  if (opts.workspace) q.set("workspace", opts.workspace);
  if (opts.unread) q.set("unread", "true");
  q.set("limit", String(opts.limit ?? 10));
  return call<NotificationPage>(`/api/v1/notifications?${q.toString()}`);
}

/** NTF-02 */
export function unreadCount(
  workspace?: WorkspaceKind,
): Promise<ApiResult<{ unreadCount: number }>> {
  const q = workspace ? `?workspace=${workspace}` : "";
  return call<{ unreadCount: number }>(`/api/v1/notifications/unread-count${q}`);
}

/** NTF-03 */
export function markRead(id: string): Promise<ApiResult<AppNotification>> {
  return call<AppNotification>(`/api/v1/notifications/${encodeURIComponent(id)}/read`, {
    method: "POST",
  });
}

/** NTF-04 */
export function markAllRead(workspace?: WorkspaceKind): Promise<ApiResult<{ updated: number }>> {
  return call<{ updated: number }>("/api/v1/notifications/read-all", {
    method: "POST",
    body: JSON.stringify(workspace ? { workspace } : {}),
  });
}

/** ME-02 */
export function setActiveWorkspace(key: string): Promise<ApiResult<Me>> {
  return call<Me>("/api/v1/me/active-workspace", {
    method: "PUT",
    body: JSON.stringify({ workspace: key }),
  });
}

/** Better Auth sign-out (AUTH). */
export function signOut(): Promise<ApiResult<unknown>> {
  return call<unknown>("/api/auth/sign-out", { method: "POST", body: "{}" });
}
