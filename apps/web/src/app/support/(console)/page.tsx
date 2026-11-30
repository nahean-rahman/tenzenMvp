import { PermissionDenied } from "@tenzen/ui";
import { can } from "@tenzen/shared";
import { DashboardPlaceholder } from "@/components/shell/dashboard-placeholder";
import { requireWorkspace } from "@/server/guards";

/** The ticket queue (spec 07). Staff who work tickets but lack the dashboard are sent there. */
const TICKET_QUEUE = "/support/tickets";

/**
 * Support dashboard (spec 07). The layout admits every staff role that works tickets (BR-ACC-12); the dashboard
 * itself needs `support.dashboard.view` (Super Admin and Support, ROLES_AND_PERMISSIONS). Every page guards itself
 * (docs/SYSTEM_ARCHITECTURE.md): when the workspace guard denies, the layout shows the denied state and this page
 * renders nothing.
 */
export default async function SupportDashboardPage() {
  const r = await requireWorkspace("support");
  if (!r.ok) return null;
  if (!can(r.ctx.principal, "support.dashboard.view")) {
    return (
      <div className="mx-auto max-w-(--layout-content-max)" data-testid="page-permission-denied">
        <PermissionDenied
          headingLevel={1}
          resource="the Support dashboard"
          hint="Your staff role works tickets in the Support console but does not include its dashboard."
          exit={{ href: TICKET_QUEUE, label: "Go to the ticket queue" }}
        />
      </div>
    );
  }
  return (
    <DashboardPlaceholder
      title="Support dashboard"
      greeting="Your ticket queue, SLAs and customer lookups."
      action={{ href: "/help", label: "Open the Help Center" }}
    />
  );
}
