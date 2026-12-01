import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { inquiryIdSchema } from "@tenzen/shared";
import { BuyerPageDenied, buyerWorkspaceKey, guardBuyerPage } from "@/components/buyer/page-guard";
import { InquiryThreadScreen } from "@/components/buyer/inquiries/inquiry-screens";
import { inquiryTab, searchText } from "@/components/buyer/inquiries/labels";

export const metadata: Metadata = { title: "Inquiry | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-019 `/buyer/inquiries/:id` split view (INQ-03..10, BQT-02/04/06, UPL-01/02). Server guard: `buyer.inquiries.view`;
 * another company's inquiry is 404 from the API (ownership) and renders the not-found state; a malformed id is a 404
 * page. Actions follow the API's `actions`; impersonation is read-only. `?tab=` / `?q=` keep the inbox pane's view.
 * Reached directly while FF_RELEASE_M3_QUOTING is off (ADR-007 §8).
 */
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ inquiryId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const r = await guardBuyerPage("buyer.inquiries.view");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <BuyerPageDenied resource="inquiries" />;
  const { inquiryId } = await params;
  if (!inquiryIdSchema.safeParse(inquiryId).success) notFound();
  const sp = await searchParams;
  return (
    <InquiryThreadScreen
      inquiryId={inquiryId}
      tab={inquiryTab(sp.tab)}
      q={searchText(sp.q)}
      readOnly={!!r.ctx.impersonation}
      workspaceKey={buyerWorkspaceKey(r.ctx)}
    />
  );
}
