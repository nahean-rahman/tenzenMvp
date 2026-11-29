import { cache } from "react";
import { headers } from "next/headers";
import { WORKSPACE_SIGN_IN } from "@tenzen/shared";
import { getCurrentUser, requireWorkspace } from "@/server/guards";
import type { SessionContext } from "@/server/session";
import { apiGet } from "./server-api";
import type {
  ApiResult,
  CategoryNode,
  CurrencyCode,
  Me,
  PublicConfig,
  WorkspaceKind,
} from "./types";

/**
 * THE ONE PLACE the shell reads auth state and shared platform data (T0-06).
 * - Session + workspaces (ME-01 data) come in-process from the backend guards (apps/web/src/server/guards.ts),
 *   which also enforce access on the server.
 * - Categories (CAT-01) and public config (CFG-01) are read from the documented API.
 */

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

const asCurrency = (c: string): CurrencyCode => (c === "BDT" ? "BDT" : "USD");

/** SessionContext -> the ME-01 `Me` shape the shell components use. */
export function toMe(ctx: SessionContext): Me {
  // Staff who have not passed 2FA in this session hold no usable workspace yet (BR-AUTH-01).
  const usable = !ctx.isStaff || ctx.twoFactorSatisfied;
  return {
    user: {
      id: ctx.user.id,
      email: ctx.user.email,
      name: ctx.user.name,
      avatarUrl: ctx.user.image,
      currency: asCurrency(ctx.user.currency),
      emailVerified: ctx.user.emailVerified,
    },
    workspaces: usable ? ctx.workspaces : [],
    activeWorkspace: usable ? (ctx.activeWorkspace?.key ?? null) : null,
    impersonation: null,
  };
}

/** The signed-in user, or null for visitors. */
export async function getOptionalMe(): Promise<Me | null> {
  const ctx = await getCurrentUser();
  return ctx ? toMe(ctx) : null;
}

export async function currentPath(fallback = "/"): Promise<string> {
  const h = await headers();
  const p = h.get("x-tz-pathname");
  return p && p.startsWith("/") && !p.startsWith("//") ? p : fallback;
}

/** Sign-in page for a workspace (staff consoles have their own, spec 03 section B) with `?next=`. */
export function signInPath(kind: WorkspaceKind, next: string): string {
  return `${WORKSPACE_SIGN_IN[kind]}?${new URLSearchParams({ next }).toString()}`;
}

export type WorkspaceAccess =
  | { status: "ok"; me: Me }
  | {
      status: "denied";
      me: Me;
      reason: "forbidden" | "onboarding_required";
      home: { href: string; label: string };
    };

/**
 * Page guard for the /buyer, /supplier, /admin and /support layouts (server-enforced by requireWorkspace):
 * no session / idle timeout -> redirect to sign-in with `?next=`; staff without 2FA -> the 2FA step;
 * signed in without that workspace -> `denied` (render PermissionDenied with a safe exit).
 */
export async function requireWorkspaceAccess(kind: WorkspaceKind): Promise<WorkspaceAccess> {
  const r = await requireWorkspace(kind);
  const me = toMe(r.ctx);
  if (r.ok) return { status: "ok", me };
  if (r.reason === "onboarding_required" && r.onboardingPath) {
    return {
      status: "denied",
      me,
      reason: r.reason,
      home: {
        href: r.onboardingPath,
        label: kind === "supplier" ? "Set Up a Supplier Account" : "Set Up a Buyer Account",
      },
    };
  }
  const own = me.workspaces[0];
  return {
    status: "denied",
    me,
    reason: "forbidden",
    home: own
      ? { href: own.homePath, label: `Go to ${own.label}` }
      : { href: "/", label: "Go to Homepage" },
  };
}
