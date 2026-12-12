import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { rfqIdSchema } from "@tenzen/shared";
import { BuyerPageDenied, guardBuyerPage } from "@/components/buyer/page-guard";
import { RfqCompare } from "@/components/buyer/rfqs/compare";
import { parseCompareIds } from "@/components/buyer/rfqs/compare-url";
import { getFlags, isEnabled } from "@/server/flags";

export const metadata: Metadata = { title: "Compare Quotations | Tenzen.shop" };
export const dynamic = "force-dynamic";

async function reasonCodesOn(): Promise<boolean> {
  try {
    return (await getFlags()).FF_QUOTATION_REASON_CODES;
  } catch {
    return false;
  }
}

/**
 * WF-018 `/buyer/rfqs/:id/compare?quotationIds=QT-…` (RFQ-07, BQT-04..06). Server guard: `buyer.rfqs.view` (RFQ-07's
 * permission); another company's RFQ is 404 from the API (ownership) and renders the not-found state. Column actions
 * follow the API's `actions`. Reached from the WF-017 selection.
 */
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ rfqId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const r = await guardBuyerPage("buyer.rfqs.view");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <BuyerPageDenied resource="RFQs" />;
  const { rfqId } = await params;
  if (!rfqIdSchema.safeParse(rfqId).success) notFound();
  const ids = parseCompareIds((await searchParams).quotationIds);
  return (
    <RfqCompare
      key={ids.join(",")}
      rfqId={rfqId}
      quotationIds={ids}
      readOnly={!!r.ctx.impersonation}
      reasonCodes={await reasonCodesOn()}
      acceptShipTo={await isEnabled("FF_ACCEPT_SHIP_TO").catch(() => false)}
    />
  );
}
