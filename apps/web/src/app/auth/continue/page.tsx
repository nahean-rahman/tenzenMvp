import { redirect } from "next/navigation";
import { getCurrentUser } from "@/server/guards";
import { safeNext, withNextParam } from "@/lib/safe-next";

export const dynamic = "force-dynamic";

type Search = Promise<Record<string, string | string[] | undefined>>;

/**
 * Post-sign-in router (BR-AUTH-17): validated `next`, else the user's active workspace from the session (ME-01
 * data), else onboarding for the account type chosen at sign-up. Staff without 2FA in this session go to the
 * console 2FA step first (BR-AUTH-01). Never renders.
 */
export default async function ContinuePage({ searchParams }: { searchParams: Search }) {
  const next = safeNext((await searchParams).next);
  const ctx = await getCurrentUser();
  if (!ctx) redirect(withNextParam("/auth/sign-in", next));
  if (ctx.isStaff && !ctx.twoFactorSatisfied) {
    const supportOnly = ctx.staffRoles.every((r) => r === "support");
    const consoleKind =
      next?.startsWith("/support") || (!next && supportOnly) ? "support" : "admin";
    redirect(withNextParam(`/${consoleKind}/sign-in`, next, { step: "two-factor" }));
  }
  if (next) redirect(next);
  const home = ctx.activeWorkspace ?? ctx.workspaces[0];
  if (home) redirect(home.homePath);
  redirect(
    ctx.user.signupAccountType === "supplier" ? "/onboarding/supplier" : "/onboarding/buyer",
  );
}
