// Post-sign-in destination for /auth/continue (BR-AUTH-17), as a pure function so it is testable per role:
// - signed out -> sign-in (keeping a validated `next`);
// - staff without 2FA in this session -> the console 2FA step first (BR-AUTH-01);
// - a validated `next`, else the active workspace's home (for staff consoles: the first nav item the role can see,
//   T1-00, set on ctx.workspaces by buildSessionContext), else onboarding for the account type chosen at sign-up.
import { withNextParam } from "@/lib/safe-next";
import type { SessionContext } from "./session";

export function continueTarget(ctx: SessionContext | null, next: string | null): string {
  if (!ctx) return withNextParam("/auth/sign-in", next);
  if (ctx.isStaff && !ctx.twoFactorSatisfied) {
    const supportOnly = ctx.staffRoles.every((r) => r === "support");
    const consoleKind = next?.startsWith("/support") || (!next && supportOnly) ? "support" : "admin";
    return withNextParam(`/${consoleKind}/sign-in`, next, { step: "two-factor" });
  }
  if (next) return next;
  const home = ctx.activeWorkspace ?? ctx.workspaces[0];
  if (home) return home.homePath;
  return ctx.user.signupAccountType === "supplier" ? "/onboarding/supplier" : "/onboarding/buyer";
}
