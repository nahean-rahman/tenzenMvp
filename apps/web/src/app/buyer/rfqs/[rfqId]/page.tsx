import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { rfqIdSchema } from "@tenzen/shared";
import { BuyerPageDenied, guardBuyerPage } from "@/components/buyer/page-guard";
import { RfqDetail } from "@/components/buyer/rfqs/rfq-detail";
import { getFlags } from "@/server/flags";

/** A11Y-10 (M3 accessibility review): the record id in the tab title, e.g. "RFQ-8821 · RFQ". */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ rfqId: string }>;
}): Promise<Metadata> {
  const { rfqId } = await params;
  return {
    title: rfqIdSchema.safeParse(rfqId).success
      ? `${rfqId} · RFQ | Tenzen.shop`
      : "RFQ | Tenzen.shop",
  };
}
export const dynamic = "force-dynamic";

async function reasonCodesOn(): Promise<boolean> {
  try {
    return (await getFlags()).FF_QUOTATION_REASON_CODES;
  } catch {
    return false;
  }
}

/**
 * WF-017 `/buyer/rfqs/:id` (RFQ-05/06, BQT-02..06, RFQ-02/08/09/10). Server guard: `buyer.rfqs.view`; another
 * company's RFQ is 404 from the API (ownership) and renders the not-found state. Actions follow the API's `actions`.
 * FF_QUOTATION_REASON_CODES only picks the reject form (reason code vs free text, B-74). Reached directly while
 * FF_RELEASE_M3_QUOTING is off (ADR-007 §8).
 */
export default async function Page({ params }: { params: Promise<{ rfqId: string }> }) {
  const r = await guardBuyerPage("buyer.rfqs.view");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <BuyerPageDenied resource="RFQs" />;
  const { rfqId } = await params;
  if (!rfqIdSchema.safeParse(rfqId).success) notFound();
  return (
    <RfqDetail
      rfqId={rfqId}
      readOnly={!!r.ctx.impersonation}
      reasonCodes={await reasonCodesOn()}
      formPath="/buyer/rfqs/new"
    />
  );
}
