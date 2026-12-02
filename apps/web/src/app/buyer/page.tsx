import type { Metadata } from "next";
import { can } from "@tenzen/shared";
import { BuyerPageDenied, guardBuyerPage } from "@/components/buyer/page-guard";
import { BuyerDashboardScreen } from "@/components/buyer/dashboard/dashboard";
import { inquiryViewerOf } from "@/components/inquiry";
import { getFlags } from "@/server/flags";
import { privateMetadata } from "@/server/seo/metadata";

export const metadata: Metadata = privateMetadata("Buyer Dashboard");
export const dynamic = "force-dynamic";

async function flagsOrOff() {
  try {
    const f = await getFlags();
    return { quote: f.FF_PDP_REQUEST_QUOTE, orders: f.FF_RELEASE_M4_ORDERS };
  } catch {
    return { quote: false, orders: false };
  }
}

/**
 * WF-024 buyer dashboard `/buyer` (04 §7, BDASH-01; T4-24), replacing the M2 placeholder. Every page guards itself
 * (docs/SYSTEM_ARCHITECTURE.md): App Router renders layouts and pages in parallel, so the layout's guard alone does
 * not stop this page from running. When the workspace guard denies, the layout shows the permission-denied state and
 * this page renders nothing; a buyer member without `buyer.orders.view` (BDASH-01's key) sees this page's denial.
 */
export default async function BuyerDashboardPage() {
  const r = await guardBuyerPage("buyer.orders.view");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <BuyerPageDenied resource="the buyer dashboard" />;
  const flags = await flagsOrOff();
  return (
    <BuyerDashboardScreen
      firstName={(r.ctx.user.name ?? "").trim().split(/\s+/)[0] ?? ""}
      canCreateRfq={can(r.ctx.principal, "buyer.rfqs.write") && !r.ctx.impersonation}
      inquiryViewer={inquiryViewerOf(r.ctx)}
      quoteRequestEnabled={flags.quote}
      currency={r.ctx.user.currency || null}
      ordersLive={flags.orders}
    />
  );
}
