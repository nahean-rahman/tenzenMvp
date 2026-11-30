import type { Metadata } from "next";
import { LIBRARY_DEFAULTS, resetPortal } from "@tenzen/shared";
import { ResetLinkExpired, ResetPasswordForm } from "@/components/auth/password-reset";
import { getPublicConfig } from "@/components/shell/session";

export const metadata: Metadata = {
  title: "Choose a New Password | Tenzen.shop",
  referrer: "no-referrer",
};
export const dynamic = "force-dynamic";

/**
 * `/auth/reset/:token` (spec 03 §B): new password + confirm; expired links get their own state (BR-AUTH-06).
 * `?portal=admin|support` (staff reset, whitelisted) sends "Sign In" to that console's sign-in.
 */
export default async function ResetPasswordPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { token } = await params;
  const portal = resetPortal((await searchParams).portal);
  const valid = /^[A-Za-z0-9_-]{1,512}$/.test(token);
  const cfg = await getPublicConfig();
  const minLength =
    (cfg.ok
      ? (cfg.data as { auth?: { passwordMinLength?: number } }).auth?.passwordMinLength
      : null) ?? LIBRARY_DEFAULTS.passwordMinLength;
  return (
    <div className="mx-auto flex w-full max-w-[520px] flex-col gap-6" data-testid="reset-page">
      {valid ? (
        <ResetPasswordForm token={token} passwordMinLength={minLength} portal={portal} />
      ) : (
        <ResetLinkExpired portal={portal} />
      )}
    </div>
  );
}
