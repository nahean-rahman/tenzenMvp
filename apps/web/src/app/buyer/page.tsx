import { DashboardPlaceholder } from "@/components/shell/dashboard-placeholder";

export default function BuyerDashboardPage() {
  return (
    <DashboardPlaceholder
      title="Buyer dashboard"
      milestone="M4"
      greeting="Track your inquiries, RFQs, orders and shipments in one place."
      action={{ href: "/", label: "Browse the Marketplace" }}
    />
  );
}
