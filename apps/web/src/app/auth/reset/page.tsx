import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { resetPortal } from "@tenzen/shared";
import { ResetLinkExpired } from "@/components/auth/password-reset";

// Security S-14: the reset token arrives in this page's query string, so the page never sends it on as a Referer
// (like /auth/reset/:token and the invite page).
export const metadata: Metadata = { title: "Reset Password | Tenzen.shop", referrer: "no-referrer" };
export const dynamic = "force-dynamic";

/**
 * Landing for the emailed reset link: Better Auth checks the token at /api/auth/reset-password/:token and redirects
 * here with `?token=` (valid) or `?error=INVALID_TOKEN`. Valid tokens continue to `/auth/reset/:token` (spec 03 §B).
 * A whitelisted `?portal=admin|support` (staff reset) is carried along so staff return to their console sign-in.
 */
export default async function ResetLandingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const token = typeof sp.token === "string" ? sp.token : null;
  const portal = resetPortal(sp.portal);
  const portalQuery = portal ? `?portal=${portal}` : "";
  if (token && /^[A-Za-z0-9_-]{1,512}$/.test(token)) redirect(`/auth/reset/${token}${portalQuery}`);
  if (sp.error) {
    return (
      <div className="mx-auto flex w-full max-w-[520px] flex-col gap-6">
        <ResetLinkExpired portal={portal} />
      </div>
    );
  }
  redirect(`/auth/forgot${portalQuery}`);
}
