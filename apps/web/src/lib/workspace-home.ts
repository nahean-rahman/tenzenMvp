// Shared by the server session (server/session.ts) and the shell. T1-00 (UX R2 N1): role-specific home of a staff console = the first sidebar item the caller's role can see, so the
// workspace switcher, the logo link and every permission-denied exit open a page the role holds (a Support Agent no
// longer lands on the denied /admin dashboard, Finance not on the denied /support dashboard). Uses navFor(), i.e.
// the shared can() the server enforces with; customer workspaces keep their fixed home.
import { WORKSPACE_HOME, type Principal, type Workspace } from "@tenzen/shared";
import { SIDEBARS, navFor } from "@/components/shell/nav-config";
import type { WorkspaceKind } from "@/components/shell/types";

/** First visible nav item of a console for this principal; the static home when the role sees no item at all. */
export function consoleHomePath(kind: WorkspaceKind, principal: Principal): string {
  if (kind !== "admin" && kind !== "support") return WORKSPACE_HOME[kind];
  const first = navFor(SIDEBARS[kind], principal)[0]?.items[0];
  return first?.href ?? WORKSPACE_HOME[kind];
}

/** The workspaces with role-specific console homes (customer workspaces unchanged). */
export function withRoleHomes<W extends Pick<Workspace, "kind" | "homePath">>(workspaces: readonly W[], principal: Principal): W[] {
  return workspaces.map((w) =>
    w.kind === "admin" || w.kind === "support" ? { ...w, homePath: consoleHomePath(w.kind, principal) } : w,
  );
}
