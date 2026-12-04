import type { Metadata } from "next";
import { can } from "@tenzen/shared";
import { ProfileSettings } from "@/components/buyer/profile-settings";
import { SupplierSettingsFrame } from "@/components/notifications/supplier-settings-frame";
import { SupplierPageDenied, guardSupplierPage } from "@/components/supplier/page-guard";

export const metadata: Metadata = { title: "My Details | Settings | Supplier Portal | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * `/supplier/settings/profile` (03 §D; F-SUP-09): the caller's own name and phone, ME-01 read / ME-03 save, the same
 * account API and panel as the buyer's "My Details" (M5 scope §9 D10). Server guard: `account.profile.manage`.
 * Company details stay on `/supplier/company`.
 */
export default async function Page() {
  const r = await guardSupplierPage("account.profile.manage");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <SupplierPageDenied resource="your details" />;
  return (
    <SupplierSettingsFrame showTeam={can(r.ctx.principal, "supplier.team.manage")} readOnly={Boolean(r.ctx.impersonation)}>
      <ProfileSettings />
    </SupplierSettingsFrame>
  );
}
