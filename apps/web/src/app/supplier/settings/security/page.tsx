import type { Metadata } from "next";
import { can } from "@tenzen/shared";
import { passwordRuleOf } from "@/components/auth/password-rule";
import { SecuritySettings } from "@/components/buyer/security-settings";
import { SupplierSettingsFrame } from "@/components/notifications/supplier-settings-frame";
import { getPublicConfig } from "@/components/shell/session";
import { SupplierPageDenied, guardSupplierPage } from "@/components/supplier/page-guard";

export const metadata: Metadata = { title: "Security | Settings | Supplier Portal | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-055 Security block, `/supplier/settings/security` (03 §D; F-SUP-09): change password, two-factor authentication
 * and active sessions, the same account APIs as `/buyer/settings/security` (AUTH-09/10, AUTH-12…15; M5 scope §9 D10).
 * Server guard: `account.security.manage`; the auth wrapper checks the session owner on every call.
 */
export default async function Page() {
  const r = await guardSupplierPage("account.security.manage");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <SupplierPageDenied resource="security settings" />;
  // CFG-01 carries the password rule in force (B-24 / BR-AUTH-12, FF_AUTH_POLICY).
  const rule = passwordRuleOf(await getPublicConfig());
  return (
    <SupplierSettingsFrame showTeam={can(r.ctx.principal, "supplier.team.manage")} readOnly={Boolean(r.ctx.impersonation)}>
      <SecuritySettings passwordMinLength={rule.minLength} strengthMeter={rule.strengthMeter} />
    </SupplierSettingsFrame>
  );
}
