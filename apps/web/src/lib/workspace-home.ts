// Shared by the server session (server/session.ts) and the shell. T1-00 (UX R2 N1): role-specific home of a staff console = the first sidebar item the caller's role can see, so the
// workspace switcher, the logo link and every permission-denied exit open a page the role holds (a Support Agent no
// longer lands on the denied /admin dashboard, Finance not on the denied /support dashboard). Uses navFor(), i.e.
// the shared can() the server enforces with; customer workspaces keep their fixed home.
// M3 D4 (ADR-007 §8 amendment): the sidebar is first narrowed by the release switches (gatedNav), so a home is never a
// page behind an off switch (e.g. the M5 ticket queue /support/tickets while FF_RELEASE_M5_MONEY_SUPPORT is off).
import { WORKSPACE_HOME, type Principal, type Workspace } from "@tenzen/shared";
import { SIDEBARS, gatedNav, navFor, type ReleaseGate } from "@/components/shell/nav-config";
import type { WorkspaceKind } from "@/components/shell/types";

export type ReleaseGates = Partial<Record<ReleaseGate, boolean>>;

/**
 * Where a role goes when every console page it holds is behind an off release switch (ticket-only staff in the
 * Support console while M5 is off): the Help Center, the same fallback as the support Help link and the Support
 * dashboard's denial exit (`supportDeniedExit`), so the home is never a 404 or a denial.
 */
export const RELEASE_FALLBACK_HOME = "/help";

/**
 * First visible nav item of a console for this principal under the release switches `gates`. When the role holds
 * console pages but all of them are switched off: RELEASE_FALLBACK_HOME. When it sees no item at all (e.g. staff
 * before 2FA): the static home, whose guard handles it.
 */
export function consoleHomePath(kind: WorkspaceKind, principal: Principal, gates: ReleaseGates): string {
  if (kind !== "admin" && kind !== "support") return WORKSPACE_HOME[kind];
  const first = navFor(gatedNav(SIDEBARS[kind], gates), principal)[0]?.items[0];
  if (first) return first.href;
  return navFor(SIDEBARS[kind], principal).length > 0 ? RELEASE_FALLBACK_HOME : WORKSPACE_HOME[kind];
}

/** The workspaces with role-specific console homes (customer workspaces unchanged). */
export function withRoleHomes<W extends Pick<Workspace, "kind" | "homePath">>(
  workspaces: readonly W[],
  principal: Principal,
  gates: ReleaseGates,
): W[] {
  return workspaces.map((w) =>
    w.kind === "admin" || w.kind === "support" ? { ...w, homePath: consoleHomePath(w.kind, principal, gates) } : w,
  );
}
