import type { Metadata } from "next";
import { LIBRARY_DEFAULTS } from "@tenzen/shared";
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
  // CFG-01 carries the password rule in force (B-24: 8 by default, 10 while FF_AUTH_POLICY is on).
  const cfg = await getPublicConfig();
  const minLength =
    (cfg.ok
      ? (cfg.data as { auth?: { passwordMinLength?: number } }).auth?.passwordMinLength
      : null) ?? LIBRARY_DEFAULTS.passwordMinLength;
  return <SecuritySettings passwordMinLength={minLength} />;
}
