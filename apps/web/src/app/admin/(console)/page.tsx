import { PermissionDenied } from "@tenzen/ui";
import { DASHBOARD_RANGE_VALUES, can, type DashboardRange } from "@tenzen/shared";
import { param } from "@/components/admin/common/access";
import { AdminDashboardScreen } from "@/components/admin/dashboard/dashboard-screen";
import { getFlags } from "@/server/flags";
import { requirePermission } from "@/server/guards";

export const dynamic = "force-dynamic";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * WF-058 Admin dashboard `/admin` (06 §2; F-ADM-22; ADASH-01; M5 scope §9 D11). The layout admits staff who hold the
 * Admin console (BR-ACC-12); the page needs `admin.dashboard.view`, which Support does not hold (spec 12, B-46). Every
 * figure comes from ADASH-01 live queries; the API checks the same key and masks amounts per role.
 */
export default async function AdminDashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const r = await requirePermission("admin", "admin.dashboard.view");
  if (!r.ok) {
    const other = r.ctx.workspaces.find((w) => w.kind !== "admin");
    return (
      <div className="mx-auto max-w-(--layout-content-max)" data-testid="page-permission-denied">
        <PermissionDenied
          headingLevel={1}
          resource="the Admin dashboard"
          hint="Your staff role does not include the Admin dashboard. Ask a Super Admin if you need access."
          exit={other ? { href: other.homePath, label: `Go to ${other.label}` } : { href: "/", label: "Go to Homepage" }}
        />
      </div>
    );
  }
  const sp = await searchParams;
  const rawRange = param(sp.range);
  const range: DashboardRange = (DASHBOARD_RANGE_VALUES as readonly string[]).includes(rawRange ?? "")
    ? (rawRange as DashboardRange)
    : "30d";
  const from = param(sp.from);
  const to = param(sp.to);
  const p = r.ctx.principal;
  // M5 pages (finance, disputes, audit, support tickets) are linked only once the M5 release switch is on (M3 D4).
  const m5 = (await getFlags()).FF_RELEASE_M5_MONEY_SUPPORT;
  const firstName = r.ctx.user.name.trim().split(/\s+/)[0] || "there";
  return (
    <AdminDashboardScreen
      firstName={firstName}
      initial={{
        range,
        from: range === "custom" && from && ISO_DATE.test(from) ? from : null,
        to: range === "custom" && to && ISO_DATE.test(to) ? to : null,
      }}
      links={{
        users: can(p, "admin.users.view"),
        suppliers: can(p, "admin.suppliers.view"),
        verification: can(p, "admin.verification.view"),
        moderation: can(p, "admin.moderation.view"),
        trade: can(p, "admin.trade.view"),
        orders: can(p, "admin.orders.view"),
        shipments: can(p, "admin.shipments.view"),
        disputes: m5 && can(p, "admin.disputes.view"),
        finance: m5 && can(p, "admin.finance.view"),
        tickets: m5 && can(p, "support.tickets.view"),
        audit: m5 && can(p, "admin.audit.view"),
      }}
    />
  );
}
