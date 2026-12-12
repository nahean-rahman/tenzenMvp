import type { Metadata } from "next";
import { can } from "@tenzen/shared";
import { DeniedPage } from "@/components/admin/common/ui";
import { SettingsSectionPage, type SectionCardSpec } from "@/components/admin/settings/section-page";
import { requireWorkspace } from "@/server/guards";

export const metadata: Metadata = { title: "Marketplace & Fees | Admin Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * `/admin/settings/marketplace` (06 §14 Marketplace; F-ADM-33; SET-01/02 sections `marketplace` and `fees`). Server
 * guard: `admin.settings.marketplace` (Super Admin) or `admin.settings.fees` (Super Admin, Finance); each card loads only
 * with its own key, which SET-01/02 check again. Currencies are USD + BDT (D-07); supported countries are editable only
 * with FF_EDITABLE_PLATFORM_SETTINGS (B-101); the platform fee (0 % in V1) is editable by Super Admin and Finance while
 * FF_PLATFORM_FEE is on (BR-FIN-07 approved D-31, B-17; SET-02 audits it); the $50,000 threshold stays fixed (BR-FIN-04).
 */
export default async function AdminMarketplaceSettingsPage() {
  const r = await requireWorkspace("admin");
  if (!r.ok) return null;
  const marketplace = can(r.ctx.principal, "admin.settings.marketplace");
  const fees = can(r.ctx.principal, "admin.settings.fees");
  if (!marketplace && !fees) {
    return (
      <DeniedPage
        resource="Marketplace & Fees"
        hint="Super Admins open marketplace settings; Finance opens fees. Ask a Super Admin if you need access."
      />
    );
  }
  const cards: SectionCardSpec[] = [
    ...(marketplace
      ? [{ section: "marketplace" as const, title: "Marketplace", description: "Currencies, default currency and supported countries." }]
      : []),
    ...(fees ? [{ section: "fees" as const, title: "Fees & approvals", description: "Platform fee and the settlement second-approval threshold." }] : []),
  ];
  return (
    <SettingsSectionPage
      title="Marketplace & Fees"
      subtitle="Marketplace defaults. Changes are audit-logged."
      next="/admin/settings/marketplace"
      cards={cards}
    />
  );
}
