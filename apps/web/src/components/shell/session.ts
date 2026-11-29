import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { apiGet } from "./server-api";
import type { ApiResult, CategoryNode, Me, PublicConfig, WorkspaceKind } from "./types";

/**
 * THE ONE PLACE the shell reads auth state and shared platform data (T0-06).
 * Today it calls the documented API (ME-01, CAT-01, CFG-01) with the visitor's cookies. When the backend's
 * server guards (apps/web/src/server: getCurrentUser, requireUser, requireStaff, requireWorkspace) are the
 * preferred in-process route, change only the bodies of getMe() and the redirect rules below.
 */

/** ME-01. Deduplicated per request. */
export const getMe = cache((): Promise<ApiResult<Me>> =>
  apiGet<Me>("/api/v1/me", { withSession: true }),
);

/** CFG-01 (public, cacheable 60 s). */
export const getPublicConfig = cache((): Promise<ApiResult<PublicConfig>> =>
  apiGet<PublicConfig>("/api/v1/config", { revalidate: 60 }),
);

/** CFG-01 read fresh (the /maintenance page must reflect a change immediately). */
export const getPublicConfigFresh = cache((): Promise<ApiResult<PublicConfig>> =>
  apiGet<PublicConfig>("/api/v1/config"),
);

/** CAT-01 (public, cacheable 300 s). Fetched on the server, never hardcoded. */
export const getCategories = cache(async (): Promise<ApiResult<CategoryNode[]>> => {
  const r = await apiGet<{ items: CategoryNode[] }>("/api/v1/categories?depth=2", {
    revalidate: 300,
  });
  return r.ok ? { ok: true, data: r.data.items } : r;
});

/** The signed-in user, or null for visitors (and for any session problem; guards handle those explicitly). */
export async function getOptionalMe(): Promise<Me | null> {
  const r = await getMe();
  return r.ok ? r.data : null;
}

export async function currentPath(fallback = "/"): Promise<string> {
  const h = await headers();
  const p = h.get("x-tz-pathname");
  return p && p.startsWith("/") && !p.startsWith("//") ? p : fallback;
}

/** Staff consoles use their own sign-in (spec 03 section B; support route is proposed, WF-076). */
export function signInPath(kind: WorkspaceKind, next: string, reason?: string): string {
  const base =
    kind === "admin" ? "/admin/sign-in" : kind === "support" ? "/support/sign-in" : "/auth/sign-in";
  const q = new URLSearchParams({ next });
  if (reason) q.set("reason", reason);
  return `${base}?${q.toString()}`;
}

export type WorkspaceAccess =
  { status: "ok"; me: Me } | { status: "denied"; me: Me; home: { href: string; label: string } };

/**
 * Page guard for the /buyer, /supplier, /admin and /support layouts.
 * Unauthenticated, expired or half-authenticated (staff without 2FA) sessions are redirected to sign-in with `next`;
 * a signed-in user without that workspace gets `denied` (render PermissionDenied). Other failures throw to error.tsx.
 */
export async function requireWorkspaceAccess(kind: WorkspaceKind): Promise<WorkspaceAccess> {
  const r = await getMe();
  if (!r.ok) {
    const next = await currentPath(`/${kind}`);
    if (r.status === 401) redirect(signInPath(kind, next));
    if (r.status === 403 && r.reason === "session_idle_timeout")
      redirect(signInPath(kind, next, "session_expired"));
    if (r.status === 403 && r.reason === "two_factor_required")
      redirect(signInPath(kind, next, "two_factor_required"));
    throw new Error(
      `Could not load your session (ME-01 status ${r.status}${r.requestId ? `, ref ${r.requestId}` : ""})`,
    );
  }
  const me = r.data;
  if (me.workspaces.some((w) => w.kind === kind)) return { status: "ok", me };
  const own = me.workspaces[0];
  return {
    status: "denied",
    me,
    home: own
      ? { href: own.homePath, label: `Go to ${own.label}` }
      : { href: "/", label: "Go to Homepage" },
  };
}
