import type { Metadata } from "next";
import { passwordRuleOf } from "@/components/auth/password-rule";
import { BuyerPageDenied, guardBuyerPage } from "@/components/buyer/page-guard";
import { SecuritySettings } from "@/components/buyer/security-settings";
import { getPublicConfig } from "@/components/shell/session";

export const metadata: Metadata = { title: "Security | Account Settings | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-029 `/buyer/settings/security` (AUTH-09/10, AUTH-12..15). Server guard: `account.security.manage`; the auth
 * wrapper checks the session owner on every call and refuses 2FA removal for staff (BR-AUTH-01).
 */
export default async function Page() {
  const r = await guardBuyerPage("account.security.manage");
  if (r.status === "layout") return null;
  if (r.status === "denied")
    return <BuyerPageDenied resource="security settings" headingLevel={2} />;
  // CFG-01 carries the password rule in force (B-24 / BR-AUTH-12, FF_AUTH_POLICY).
  const rule = passwordRuleOf(await getPublicConfig());
  return <SecuritySettings passwordMinLength={rule.minLength} strengthMeter={rule.strengthMeter} />;
}
