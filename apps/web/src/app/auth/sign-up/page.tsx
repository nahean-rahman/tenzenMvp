import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { passwordRuleOf } from "@/components/auth/password-rule";
import { SignUpView } from "@/components/auth/sign-up-form";
import { getPublicConfig } from "@/components/shell/session";
import { countryOptions } from "@/lib/countries";
import { getCurrentUser } from "@/server/guards";

export const metadata: Metadata = { title: "Create Account | Tenzen.shop" };
export const dynamic = "force-dynamic";

/** WF-132 step 1: account type (Buyer / Supplier, BR-ACC-01) and account details. */
export default async function SignUpPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  if (await getCurrentUser()) redirect("/auth/continue");
  const cfg = await getPublicConfig();
  // CFG-01 carries the password rule in force (B-24 / BR-AUTH-12: 8 by default; 10, not the e-mail and a strength
  // meter while FF_AUTH_POLICY is on).
  const rule = passwordRuleOf(cfg);
  return (
    <div className="flex flex-col gap-6" data-testid="sign-up-page">
      <SignUpView
        initialType={sp.type === "supplier" ? "supplier" : "buyer"}
        countries={countryOptions()}
        passwordMinLength={rule.minLength}
        strengthMeter={rule.strengthMeter}
      />
    </div>
  );
}
