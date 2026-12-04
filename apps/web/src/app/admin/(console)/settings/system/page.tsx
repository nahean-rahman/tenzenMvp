import type { Metadata } from "next";
import { adminPageAccess } from "@/components/admin/common/access";
import { DeniedPage } from "@/components/admin/common/ui";
import { SystemSettingsScreen } from "@/components/admin/settings/system-screen";
import { getFlags } from "@/server/flags";

export const metadata: Metadata = { title: "System Settings & Localization | Admin Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-075 `/admin/settings/system` (06 §14 System; F-ADM-32, F-ADM-33; SET-01/02, CFG-01; M5 scope §9 D12). Server guard
 * `admin.settings.system` (Super Admin); SET-01/02 check the same key per section. The page shows the other sections'
 * fixed values only for the keys the caller holds.
 */
export default async function AdminSystemSettingsPage() {
  const access = await adminPageAccess("admin.settings.system", [
    "admin.settings.marketplace",
    "admin.settings.orders",
    "admin.settings.fees",
    "admin.settings.security",
    "admin.settings.fx_rates",
    "support.settings.manage",
  ] as const);
  if (!access.ok) {
    return <DeniedPage resource="System Settings" hint="Only Super Admins change system settings. Ask a Super Admin if you need access." />;
  }
  const flags = await getFlags();
  // Support settings (WF-084) is a D-10 screen behind FF_SUPPORT_SETTINGS and the M5 release switch.
  const supportOn = flags.FF_SUPPORT_SETTINGS && flags.FF_RELEASE_M5_MONEY_SUPPORT;
  return (
    <SystemSettingsScreen
      caps={{
        marketplace: access.caps["admin.settings.marketplace"],
        orders: access.caps["admin.settings.orders"],
        fees: access.caps["admin.settings.fees"],
        security: access.caps["admin.settings.security"],
        supportSettings: supportOn && access.caps["support.settings.manage"],
        currency: access.caps["admin.settings.fx_rates"],
      }}
    />
  );
}
