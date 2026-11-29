import { DashboardPlaceholder } from "@/components/shell/dashboard-placeholder";
import { requireWorkspace } from "@/server/guards";

/**
 * Buyer dashboard. Every page guards itself (docs/SYSTEM_ARCHITECTURE.md): App Router renders layouts and pages in
 * parallel, so the layout's guard alone does not stop this page from running. When the guard denies, the layout
 * shows the permission-denied state and this page renders nothing.
 */
export default async function BuyerDashboardPage() {
  const r = await requireWorkspace("buyer");
  if (!r.ok) return null;
  return (
    <DashboardPlaceholder
      title="Buyer dashboard"
      milestone="M4"
      greeting="Track your inquiries, RFQs, orders and shipments in one place."
      action={{ href: "/", label: "Browse the Marketplace" }}
    />
  );
}
