// Page guards for server components and layouts. They enforce on the server (BR-GEN-09); the UI only renders
// what they allow. Unauthenticated visitors are redirected to the right sign-in page with `?next=`; signed-in
// users without access get a typed "denied" result so the page can render its permission-denied state.
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import {
  WORKSPACE_SIGN_IN,
  can,
  type PermissionKey,
  type StaffRole,
  type Workspace,
  type WorkspaceKind,
} from "@tenzen/shared";
import { resolveSession, type SessionContext, type SessionResolution } from "./session";

export type DeniedReason = "forbidden" | "onboarding_required";

export type GuardDecision =
  | { type: "ok"; ctx: SessionContext }
  | { type: "redirect"; to: string }
  | { type: "denied"; reason: DeniedReason; ctx: SessionContext; onboardingPath?: string };

export type GuardResult =
  | { ok: true; ctx: SessionContext }
  | { ok: false; reason: DeniedReason; ctx: SessionContext; onboardingPath?: string };

/** Staff 2FA enrolment / verification step (WF-057), reached before any staff page. */
export const STAFF_TWO_FACTOR_PATH: Record<"admin" | "support", string> = {
  admin: "/admin/sign-in?step=two-factor",
  support: "/support/sign-in?step=two-factor",
};

function withNext(path: string, next: string | null, extra?: Record<string, string>): string {
  const url = new URL(path, "http://x");
  if (next && next.startsWith("/") && !next.startsWith("//")) url.searchParams.set("next", next);
  for (const [k, v] of Object.entries(extra ?? {})) url.searchParams.set(k, v);
  return `${url.pathname}${url.search}`;
}

const CONSOLE_ACCESS_KEY: Record<"admin" | "support", PermissionKey> = {
  admin: "console.admin.access",
  support: "console.support.access",
};

/** Pure decision used by the guards (and tested directly). */
export function decideAccess(
  res: SessionResolution,
  target: { workspace?: WorkspaceKind; staffRoles?: readonly StaffRole[] },
  next: string | null,
): GuardDecision {
  const kind = target.workspace ?? (target.staffRoles ? "admin" : undefined);
  const signIn = kind ? WORKSPACE_SIGN_IN[kind] : "/auth/sign-in";
  if (!res.ctx) {
    const extra: Record<string, string> = {};
    if (res.reason === "session_idle_timeout") extra.reason = "timeout";
    if (res.reason === "account_suspended") extra.reason = "suspended";
    return { type: "redirect", to: withNext(signIn, next, extra) };
  }
  const ctx = res.ctx;
  const consoleKind: "admin" | "support" | null =
    kind === "admin" || kind === "support" ? kind : target.staffRoles ? "admin" : null;

  if (ctx.isStaff && !ctx.twoFactorSatisfied) {
    // Staff without TOTP in this session may only reach the enrolment / verification step.
    return { type: "redirect", to: withNext(STAFF_TWO_FACTOR_PATH[consoleKind ?? "admin"], next) };
  }
  if (target.staffRoles) {
    const ok = ctx.isStaff && (target.staffRoles.length === 0 || ctx.staffRoles.some((r) => target.staffRoles!.includes(r)));
    if (!ok) return { type: "denied", reason: "forbidden", ctx };
  }
  switch (kind) {
    case "admin":
    case "support": {
      // BR-ACC-12 (QA-02): the console guard and the ME-01 switcher use the same list, built by consoleAccessFor in
      // @tenzen/shared workspaces.ts, so a console is reachable exactly when the switcher offers it. The spec 12 key
      // is checked as well (defence in depth; it also carries the STAFF_GLOBAL 2FA condition).
      const holds = ctx.workspaces.some((w) => w.kind === kind) && can(ctx.principal, CONSOLE_ACCESS_KEY[kind]);
      return holds ? { type: "ok", ctx } : { type: "denied", reason: "forbidden", ctx };
    }
    case "buyer":
    case "supplier": {
      if (ctx.memberships.some((m) => m.companyKind === kind)) return { type: "ok", ctx };
      // BR-ACC-05 (proposed, B-29): staff hold no company. Enforced only while FF_STAFF_NO_COMPANY is on.
      if (ctx.isStaff && ctx.rules.staffNoCompany) return { type: "denied", reason: "forbidden", ctx };
      return { type: "denied", reason: "onboarding_required", ctx, onboardingPath: `/onboarding/${kind}` };
    }
    default:
      return { type: "ok", ctx };
  }
}

async function currentPath(): Promise<string | null> {
  return (await headers()).get("x-tz-pathname");
}

const resolveCurrent = cache(async (): Promise<SessionResolution> => resolveSession(await headers()));

function settle(d: GuardDecision): GuardResult {
  if (d.type === "redirect") redirect(d.to);
  if (d.type === "ok") return { ok: true, ctx: d.ctx };
  return { ok: false, reason: d.reason, ctx: d.ctx, onboardingPath: d.onboardingPath };
}

/** The signed-in user's context, or null. Never redirects. Staff without 2FA in this session count as signed in. */
export async function getCurrentUser(): Promise<SessionContext | null> {
  return (await resolveCurrent()).ctx;
}

/** Any signed-in user; redirects to `/auth/sign-in?next=…` otherwise (staff without 2FA → 2FA step). */
export async function requireUser(): Promise<SessionContext> {
  const d = decideAccess(await resolveCurrent(), {}, await currentPath());
  const r = settle(d);
  return r.ctx;
}

/** Staff with 2FA verified in this session, optionally limited to some roles. */
export async function requireStaff(roles?: readonly StaffRole[]): Promise<GuardResult> {
  return settle(decideAccess(await resolveCurrent(), { staffRoles: roles ?? [] }, await currentPath()));
}

/** Gate for a whole app area: `/buyer/*`, `/supplier/*`, `/admin/*`, `/support/*`. */
export async function requireWorkspace(kind: WorkspaceKind): Promise<GuardResult> {
  return settle(decideAccess(await resolveCurrent(), { workspace: kind }, await currentPath()));
}

/**
 * Page-level permission check inside an area the layout already guarded ("pages still check their own key",
 * ROLES_AND_PERMISSIONS). Returns the guard result; `ok: false` renders the page's permission-denied state.
 */
export async function requirePermission(kind: WorkspaceKind, key: PermissionKey): Promise<GuardResult> {
  const r = await requireWorkspace(kind);
  if (!r.ok) return r;
  return can(r.ctx.principal, key) ? r : { ok: false, reason: "forbidden", ctx: r.ctx };
}

/** Workspaces for the switcher (D-13) and the active one; empty when signed out. */
export async function getWorkspaces(): Promise<{ workspaces: Workspace[]; active: Workspace | null }> {
  const ctx = await getCurrentUser();
  if (!ctx || (ctx.isStaff && !ctx.twoFactorSatisfied)) return { workspaces: [], active: null };
  return { workspaces: ctx.workspaces, active: ctx.activeWorkspace };
}
