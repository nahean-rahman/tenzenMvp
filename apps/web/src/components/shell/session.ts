import { cache } from "react";
import { headers } from "next/headers";
import { WORKSPACE_SIGN_IN, type Principal } from "@tenzen/shared";
import { getCurrentUser, requireWorkspace } from "@/server/guards";
import { idleRemainingSeconds, type SessionContext } from "@/server/session";
import { getFlags } from "@/server/flags";
import { categoryTree, publicConfig } from "@/server/services/catalog-config";
import { listCollections } from "@/server/services/discovery-hub";
import { withRoleHomes } from "@/lib/workspace-home";
import { marketplaceViewer, type MarketplaceViewer } from "./nav-config";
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
 * Everything is read in-process from the backend (apps/web/src/server): the session and workspaces (ME-01 data)
 * from the guards, which also enforce access, and categories / public config from the same services that back
 * CAT-01 and CFG-01. No HTTP self-calls (they recursed through not-found and trusted the Host header).
 */

/** Runs a backend read and turns a failure into an error result, so each shell piece shows its own error state. */
async function attempt<T>(read: () => Promise<T>): Promise<ApiResult<T>> {
  try {
    return { ok: true, data: await read() };
  } catch (e) {
    console.error("shell: backend read failed", e instanceof Error ? e.message : e);
    return { ok: false, status: 500 };
  }
}

/** CFG-01 data (maintenance, currencies), in-process. Deduplicated per request. */
export const getPublicConfig = cache((): Promise<ApiResult<PublicConfig>> =>
  attempt(async () => (await publicConfig(await getFlags())) as PublicConfig),
);

/** CAT-01 data (visible + active tree, depth 2), in-process. Never hardcoded. */
export const getCategories = cache((): Promise<ApiResult<CategoryNode[]>> =>
  attempt(async () => (await categoryTree(2)) as CategoryNode[]),
);

/**
 * CATL-10 live collections for the header "Collections" menu (WF-010, D-10), in-process. Empty while FF_COLLECTIONS
 * is off or on failure (the menu is simply absent; the collection pages show their own states).
 */
export const getCollectionLinks = cache(
  async (enabled: boolean): Promise<{ slug: string; title: string }[]> => {
    if (!enabled) return [];
    const r = await attempt(async () => (await listCollections()).items);
    return r.ok ? r.data.map((c) => ({ slug: c.slug, title: c.title })) : [];
  },
);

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
    // T1-00: staff consoles open at the first page the role can see (the switcher, logo and denied exits use this).
    workspaces: usable ? withRoleHomes(ctx.workspaces, ctx.principal, ctx.rules.releaseGates) : [],
    activeWorkspace: usable ? (ctx.activeWorkspace?.key ?? null) : null,
    // Read-only view-as overlay (IMP-01, BR-IMP-03): the shell shows the banner with End Session.
    impersonation: ctx.impersonation
      ? { active: true, targetUserId: ctx.impersonation.targetUserId, readOnly: true }
      : null,
  };
}

/**
 * What the marketplace chrome may offer the caller (M3 D4): buyer entries only with the target page's buyer key,
 * the bottom-nav Account of a non-buyer opens its own workspace. Deduplicated per request.
 */
export const getMarketplaceViewer = cache(async (): Promise<MarketplaceViewer> => {
  const ctx = await getCurrentUser();
  if (!ctx) return marketplaceViewer(null);
  const me = toMe(ctx);
  return marketplaceViewer(ctx.principal, me.workspaces, me.activeWorkspace);
});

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

/** Staff only: the idle window the page was rendered with (BR-AUTH-02), for the timeout modal. Null otherwise. */
export type IdleInfo = { remainingSeconds: number } | null;

export type WorkspaceAccess =
  | { status: "ok"; me: Me; idle: IdleInfo; principal: Principal }
  | {
      status: "denied";
      me: Me;
      idle: IdleInfo;
      principal: Principal;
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
  const remaining = idleRemainingSeconds(r.ctx);
  const idle: IdleInfo = remaining === null ? null : { remainingSeconds: remaining };
  const principal = r.ctx.principal;
  if (r.ok) return { status: "ok", me, idle, principal };
  if (r.reason === "onboarding_required" && r.onboardingPath) {
    return {
      status: "denied",
      me,
      idle,
      principal,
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
    idle,
    principal,
    reason: "forbidden",
    home: own
      ? { href: own.homePath, label: `Go to ${own.label}` }
      : { href: "/", label: "Go to Homepage" },
  };
}
