import { DashboardPlaceholder } from "@/components/shell/dashboard-placeholder";
import { requireWorkspace } from "@/server/guards";

/**
 * Supplier dashboard. Every page guards itself (docs/SYSTEM_ARCHITECTURE.md); when the guard denies, the layout
 * shows the permission-denied state and this page renders nothing.
 */
export default async function SupplierDashboardPage() {
  const r = await requireWorkspace("supplier");
  if (!r.ok) return null;
  return (
    <DashboardPlaceholder
      title="Supplier dashboard"
      milestone="M1"
      greeting="Manage your products, inquiries, quotations and orders."
    />
  );
}
