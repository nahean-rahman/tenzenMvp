import type { Metadata } from "next";
import { adminPageAccess } from "@/components/admin/common/access";
import { DeniedPage } from "@/components/admin/common/ui";
import { RolesScreen } from "@/components/admin/settings/roles-screen";

export const metadata: Metadata = { title: "Roles & Permissions | Admin Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * `/admin/settings/roles` (06 §14 Roles & permissions; F-ADM-33; ROLE-01…04; BR-ADM-04, M5 scope §9 D12). Server guard
 * `admin.settings.roles` (Super Admin); the API checks the same key, keeps system roles read-only and refuses keys a
 * custom role may not hold.
 */
export default async function AdminRolesSettingsPage() {
  const access = await adminPageAccess("admin.settings.roles", [] as const);
  if (!access.ok) {
    return <DeniedPage resource="Roles & Permissions" hint="Only Super Admins manage roles. Ask a Super Admin if you need access." />;
  }
  return <RolesScreen />;
}
