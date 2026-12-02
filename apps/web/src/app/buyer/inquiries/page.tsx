import type { Metadata } from "next";
import { BuyerPageDenied, guardBuyerPage } from "@/components/buyer/page-guard";
import { InquiryListScreen } from "@/components/buyer/inquiries/inquiry-screens";
import { inquiryTab, searchText } from "@/components/buyer/inquiries/labels";

export const metadata: Metadata = { title: "Inquiries | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-019 `/buyer/inquiries` (INQ-02; spec 04 §8, label "Inquiries"). Server guard: `buyer.inquiries.view` (buyer Owner,
 * Manager, Viewer; supplier-only and staff users see the layout's denial). Not linked from any M2 screen while
 * FF_RELEASE_M3_QUOTING is off (ADR-007 §8: the route keeps its own permission check; T3-30 adds the entry points).
 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const r = await guardBuyerPage("buyer.inquiries.view");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <BuyerPageDenied resource="inquiries" />;
  const sp = await searchParams;
  const tab = inquiryTab(sp.tab);
  const q = searchText(sp.q);
  return <InquiryListScreen key={`${tab}|${q}`} tab={tab} q={q} />;
}
