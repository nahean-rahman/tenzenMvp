import type { Metadata } from "next";
import { adminPageAccess } from "@/components/admin/common/access";
import { DeniedPage } from "@/components/admin/common/ui";
import { SettingsSectionPage } from "@/components/admin/settings/section-page";

export const metadata: Metadata = { title: "Order Settings | Admin Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * `/admin/settings/orders` (06 §14 Orders; F-ADM-33; SET-01/02 section `orders`). Server guard `admin.settings.orders`
 * (Super Admin, Operations). The 5 / 7 / 3-day windows are fixed (CLAUDE.md domain rules) and become editable only
 * with FF_EDITABLE_ORDER_RULES (BR-ORD-31 proposed, B-16); the server reports which.
 */
export default async function AdminOrderSettingsPage() {
  const access = await adminPageAccess("admin.settings.orders", [] as const, ["FF_EDITABLE_ORDER_RULES"] as const);
  if (!access.ok) {
    return <DeniedPage resource="Order Settings" hint="Super Admins and Operations open order settings. Ask a Super Admin if you need access." />;
  }
  return (
    <SettingsSectionPage
      title="Orders"
      subtitle="Automatic order windows. The platform's order jobs use these values."
      next="/admin/settings/orders"
      note={
        access.flags.FF_EDITABLE_ORDER_RULES
          ? null
          : {
              title: "These windows are fixed",
              body: "Auto-cancel after 5 days, auto-confirm 7 days after delivery and clearance 3 days after confirmation are approved business rules. Changing them needs a founder ruling (B-16).",
            }
      }
      cards={[{ section: "orders", title: "Order windows", description: "Auto-cancel unaccepted orders, delivery confirmation window, clearance eligibility." }]}
    />
  );
}
