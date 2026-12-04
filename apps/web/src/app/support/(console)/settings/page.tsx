import type { Metadata } from "next";
import { SupportDenied } from "@/components/support/common";
import { supportPageAccess } from "@/components/support/access";
import { SupportSettingsScreen } from "@/components/support/settings-screen";

export const metadata: Metadata = { title: "Support Settings | Support Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-084 Support Settings & Team `/support/settings` (F-SUPP-09, D-10; SSET-01…04 behind FF_SUPPORT_SETTINGS). Super
 * Admin only (`support.settings.manage`); every endpoint checks again.
 */
export default async function SupportSettingsPage() {
  const access = await supportPageAccess(
    "support.settings.manage",
    ["admin.staff.manage"] as const,
    ["FF_SUPPORT_SETTINGS", "FF_TICKET_AUTO_ROUTING"] as const,
  );
  if (!access.ok)
    return access.layout ? null : (
      <SupportDenied resource="support settings" hint="Support settings and team management are for Super Admins." />
    );
  return (
    <SupportSettingsScreen
      featureOn={access.flags.FF_SUPPORT_SETTINGS}
      canInvite={access.caps["admin.staff.manage"]}
      autoRoutingOn={access.flags.FF_TICKET_AUTO_ROUTING}
    />
  );
}
