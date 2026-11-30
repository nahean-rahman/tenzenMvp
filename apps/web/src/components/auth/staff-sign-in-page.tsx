import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { safeNext } from "@/lib/safe-next";
import { getCurrentUser } from "@/server/guards";
import { StaffAuthShell } from "./auth-layout";
import { StaffSignIn, type StaffConsole, type StaffStep } from "./staff-sign-in";

type Search = Record<string, string | string[] | undefined>;

/**
 * Server part of the staff sign-in pages (WF-056 / WF-076, 2FA step WF-057 at `?step=two-factor`). Works out which
 * step to show from the real session: a staff session without 2FA → enrol (no TOTP yet) or verify; a pending
 * sign-in challenge (Better Auth two_factor cookie) → challenge; a fully signed-in staff member → straight on.
 */
export async function StaffSignInPage({
  console: kind,
  searchParams,
}: {
  console: StaffConsole;
  searchParams: Search;
}) {
  const next = safeNext(searchParams.next);
  const reasonRaw = typeof searchParams.reason === "string" ? searchParams.reason : null;
  const reason = reasonRaw === "timeout" || reasonRaw === "suspended" ? reasonRaw : null;
  const wantsTwoFactor = searchParams.step === "two-factor";

  const ctx = await getCurrentUser();
  let step: StaffStep = "credentials";
  let email: string | null = null;
  if (ctx?.isStaff) {
    if (ctx.twoFactorSatisfied) redirect(next ?? `/${kind}`);
    step = ctx.user.twoFactorEnabled ? "verify" : "enrol";
    email = ctx.user.email;
  } else if (!ctx && wantsTwoFactor) {
    const jar = await cookies();
    const pending = jar.getAll().some((c) => c.name.endsWith("better-auth.two_factor"));
    if (pending) step = "challenge";
  }

  return (
    <StaffAuthShell console={kind}>
      <StaffSignIn console={kind} initialStep={step} email={email} next={next} reason={reason} />
    </StaffAuthShell>
  );
}
