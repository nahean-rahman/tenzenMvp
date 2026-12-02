import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { inquiryIdSchema } from "@tenzen/shared";
import { BuyerPageDenied, buyerWorkspaceKey, guardBuyerPage } from "@/components/buyer/page-guard";
import { InquiryThreadScreen } from "@/components/buyer/inquiries/inquiry-screens";
import { inquiryTab, searchText } from "@/components/buyer/inquiries/labels";
import { orderViewerOf } from "@/components/inquiry/viewer";
import { isEnabled } from "@/server/flags";

/** A11Y-03 / A11Y-10: the record id in the tab title ("INQ-3303 · Inquiry"); the screen adds the subject once loaded. */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ inquiryId: string }>;
}): Promise<Metadata> {
  const { inquiryId } = await params;
  return {
    title: inquiryIdSchema.safeParse(inquiryId).success
      ? `${inquiryId} · Inquiry | Tenzen.shop`
      : "Inquiry | Tenzen.shop",
  };
}
export const dynamic = "force-dynamic";

/** FF_RELEASE_M4_ORDERS (CFG-01): "Request order" on the thread (D-01, ORD-01). */
async function ordersLive(): Promise<boolean> {
  try {
    return await isEnabled("FF_RELEASE_M4_ORDERS");
  } catch {
    return false;
  }
}

/**
 * WF-019 `/buyer/inquiries/:id` split view (INQ-03..10, BQT-02/04/06, UPL-01/02). Server guard: `buyer.inquiries.view`;
 * another company's inquiry is 404 from the API (ownership) and renders the not-found state; a malformed id is a 404
 * page. Actions follow the API's `actions`; impersonation is read-only. `?tab=` / `?q=` keep the inbox pane's view.
 * Reached directly while FF_RELEASE_M3_QUOTING is off (ADR-007 §8). "Request order" follows FF_RELEASE_M4_ORDERS.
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
      orderViewer={(await ordersLive()) ? orderViewerOf(r.ctx) : null}
    />
  );
}
