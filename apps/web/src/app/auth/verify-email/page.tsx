import type { Metadata } from "next";
import { VerifyEmailForm } from "@/components/auth/verify-email-form";
import { safeNext } from "@/lib/safe-next";

export const metadata: Metadata = { title: "Verify Email | Tenzen.shop" };
export const dynamic = "force-dynamic";

/** WF-132 step 2: email verification with a 6-digit code. */
export default async function VerifyEmailPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const type = sp.type === "supplier" ? "supplier" : sp.type === "buyer" ? "buyer" : null;
  return (
    <div
      className="mx-auto flex w-full max-w-[520px] flex-col gap-6"
      data-testid="verify-email-page"
    >
      <VerifyEmailForm type={type} next={safeNext(sp.next)} />
    </div>
  );
}
