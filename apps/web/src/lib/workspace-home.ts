// Shared by the server session (server/session.ts) and the shell. T1-00 (UX R2 N1): role-specific home of a staff console = the first sidebar item the caller's role can see, so the
// workspace switcher, the logo link and every permission-denied exit open a page the role holds (a Support Agent no
// longer lands on the denied /admin dashboard, Finance not on the denied /support dashboard). Uses navFor(), i.e.
// the shared can() the server enforces with; customer workspaces keep their fixed home.
// Every sidebar page is built: the release switches that narrowed the sidebar first (M3 D4) were removed (T5-00 for
// M3/M4, T6-00 for M5, ADR-007 §8), so a ticket-only staff member's support home is the ticket queue.
import { WORKSPACE_HOME, type Principal, type Workspace } from "@tenzen/shared";
import { SIDEBARS, navFor } from "@/components/shell/nav-config";
import type { WorkspaceKind } from "@/components/shell/types";

/**
 * First visible nav item of a console for this principal. When it sees no item at all (e.g. staff before 2FA): the
 * static home, whose guard handles it.
 */
export function consoleHomePath(kind: WorkspaceKind, principal: Principal): string {
  if (kind !== "admin" && kind !== "support") return WORKSPACE_HOME[kind];
  return navFor(SIDEBARS[kind], principal)[0]?.items[0]?.href ?? WORKSPACE_HOME[kind];
}

/** The workspaces with role-specific console homes (customer workspaces unchanged). */
export function withRoleHomes<W extends Pick<Workspace, "kind" | "homePath">>(
  workspaces: readonly W[],
  principal: Principal,
): W[] {
  return workspaces.map((w) =>
    w.kind === "admin" || w.kind === "support" ? { ...w, homePath: consoleHomePath(w.kind, principal) } : w,
  );
}
