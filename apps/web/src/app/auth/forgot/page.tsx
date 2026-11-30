import type { Metadata } from "next";
import { LIBRARY_DEFAULTS, resetPortal } from "@tenzen/shared";
import { ForgotPasswordForm } from "@/components/auth/password-reset";

export const metadata: Metadata = { title: "Reset Password | Tenzen.shop" };
export const dynamic = "force-dynamic";

/** Forgot password (spec 03 §B `/auth/forgot`, WF-131 state). `?portal=admin|support` from the staff sign-in. */
export default async function ForgotPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  return (
    <div className="mx-auto flex w-full max-w-[520px] flex-col gap-6" data-testid="forgot-page">
      {/* The reset link lifetime is 60 minutes under both the library default and the B-24 policy. */}
      <ForgotPasswordForm
        linkMinutes={Math.round(LIBRARY_DEFAULTS.resetLinkExpiresInSeconds / 60)}
        portal={resetPortal(sp.portal)}
      />
    </div>
  );
}
