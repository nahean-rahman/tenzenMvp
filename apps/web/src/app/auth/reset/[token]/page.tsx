import type { Metadata } from "next";
import { resetPortal } from "@tenzen/shared";
import { passwordRuleOf } from "@/components/auth/password-rule";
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
  const rule = passwordRuleOf(await getPublicConfig());
  return (
    <div className="mx-auto flex w-full max-w-[520px] flex-col gap-6" data-testid="reset-page">
      {valid ? (
        <ResetPasswordForm token={token} passwordMinLength={rule.minLength} strengthMeter={rule.strengthMeter} portal={portal} />
      ) : (
        <ResetLinkExpired portal={portal} />
      )}
    </div>
  );
}
