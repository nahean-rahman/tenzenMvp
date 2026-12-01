import type { Metadata } from "next";
import { SupplierPageDenied, guardSupplierPage } from "@/components/supplier/page-guard";
import { InquiryListScreen } from "@/components/supplier/inquiries/inquiry-screens";
import { assigneeFilter, inquiryTab, searchText } from "@/components/supplier/inquiries/labels";
import { privateMetadata } from "@/server/seo/metadata";
import { inquiryTeamMembers } from "./team-members";

export const metadata: Metadata = privateMetadata("Inquiries");
export const dynamic = "force-dynamic";

/**
 * WF-044 `/supplier/inquiries` (SINQ-01; spec 05 §7). Server guard: `supplier.inquiries.view` (Owner, Manager, Sales,
 * Logistics, Viewer; Finance sees this page's denial, buyer-only and staff users the layout's). The API checks the
 * same key and the company on every call. Reachable directly while FF_RELEASE_M3_QUOTING is off: the switch only
 * hides entry points (ADR-007 §8), and no M2 screen links here until T3-30.
 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const r = await guardSupplierPage("supplier.inquiries.view");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <SupplierPageDenied resource="inquiries" />;
  const sp = await searchParams;
  const view = {
    tab: inquiryTab(sp.tab),
    q: searchText(sp.q),
    assignee: assigneeFilter(sp.assignee),
  };
  const members = await inquiryTeamMembers(r.ctx);
  return (
    <InquiryListScreen
      key={`${view.tab}|${view.q}|${view.assignee ?? ""}`}
      view={view}
      members={members}
      meId={r.ctx.user.id}
    />
  );
}
