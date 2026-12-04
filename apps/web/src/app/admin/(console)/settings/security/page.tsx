import type { Metadata } from "next";
import { adminPageAccess } from "@/components/admin/common/access";
import { DeniedPage } from "@/components/admin/common/ui";
import { SettingsSectionPage } from "@/components/admin/settings/section-page";

export const metadata: Metadata = { title: "Security Settings | Admin Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * `/admin/settings/security` (06 §14 Security; F-ADM-33; SET-01/02 section `security`). Server guard
 * `admin.settings.security` (Super Admin). Staff 2FA and the 30-minute timeout are fixed (CLAUDE.md, BR-AUTH-01/02);
 * the admin IP allowlist is editable only with FF_EDITABLE_PLATFORM_SETTINGS (B-101).
 */
export default async function AdminSecuritySettingsPage() {
  const access = await adminPageAccess("admin.settings.security", [] as const);
  if (!access.ok) {
    return <DeniedPage resource="Security Settings" hint="Only Super Admins open security settings. Ask a Super Admin if you need access." />;
  }
  return (
    <SettingsSectionPage
      title="Security"
      subtitle="Sign-in and session rules for staff. Changes are audit-logged."
      next="/admin/settings/security"
      cards={[{ section: "security", title: "Security", description: "Password policy, session timeout, IP allowlist for admin, 2FA enforcement." }]}
    />
  );
}
