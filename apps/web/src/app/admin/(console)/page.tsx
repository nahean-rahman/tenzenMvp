import { PermissionDenied } from "@tenzen/ui";
import { DashboardPlaceholder } from "@/components/shell/dashboard-placeholder";
import { requirePermission } from "@/server/guards";

/**
 * Admin dashboard (spec 06 §2). The layout admits staff who hold the Admin console (BR-ACC-12); the page itself needs
 * `admin.dashboard.view`, which Support does not hold (spec 12 "Dashboard: V (support)", ROLES_AND_PERMISSIONS).
 */
export default async function AdminDashboardPage() {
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
  return (
    <DashboardPlaceholder
      title="Admin dashboard"
      greeting="Verification, moderation, operations, finance and disputes at a glance."
      action={{ href: "/", label: "View the Marketplace" }}
    />
  );
}
