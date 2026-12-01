import type { Metadata } from "next";
import { can, rfqIdSchema } from "@tenzen/shared";
import { SupplierPageDenied, guardSupplierPage } from "@/components/supplier/page-guard";
import { RfqDetailScreen } from "@/components/supplier/rfqs/rfq-detail";
import { isEnabled } from "@/server/flags";
import { privateMetadata } from "@/server/seo/metadata";

/** A11Y-10 (M3 accessibility review): the record id in the tab title, e.g. "RFQ-8821 · RFQ". */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ rfqId: string }>;
}): Promise<Metadata> {
  const { rfqId } = await params;
  const id = decodeURIComponent(rfqId);
  return privateMetadata(rfqIdSchema.safeParse(id).success ? `${id} · RFQ` : "RFQ");
}
export const dynamic = "force-dynamic";

/**
 * Spec-only `/supplier/rfqs/:id` (SRFQ-02; SRFQ-03…06; spec 05 §8 "RFQ detail"). Server guard: `supplier.rfqs.view`
 * (Finance sees this page's denial, buyer-only and staff users the layout's). Save / Not interested need
 * `supplier.rfqs.write` and are not offered in view-as sessions. Quote Now needs `supplier.quotations.write` (not in
 * view-as) and the link to an existing quotation `supplier.quotations.view`: no button leads to a denial. SRFQ-02
 * applies RFQ_VISIBLE (404 otherwise) and never returns buyer name or contact (BR-RFQ-13). The sidebar entry shows
 * while FF_RELEASE_M3_QUOTING is on (ADR-007 §8).
 */
export default async function Page({ params }: { params: Promise<{ rfqId: string }> }) {
  const r = await guardSupplierPage("supplier.rfqs.view");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <SupplierPageDenied resource="the RFQ marketplace" />;
  const { rfqId } = await params;
  return (
    <RfqDetailScreen
      rfqId={decodeURIComponent(rfqId).slice(0, 40)}
      canWrite={can(r.ctx.principal, "supplier.rfqs.write") && !r.ctx.impersonation}
      canQuote={can(r.ctx.principal, "supplier.quotations.write") && !r.ctx.impersonation}
      canViewQuotations={can(r.ctx.principal, "supplier.quotations.view")}
      feedRules={await isEnabled("FF_RFQ_FEED_RULES")}
      accountPending={
        r.ctx.memberships.find((m) => m.companyKind === "supplier")?.companyStatus === "pending"
      }
    />
  );
}
