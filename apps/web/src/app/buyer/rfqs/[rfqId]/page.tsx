import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { can, rfqIdSchema } from "@tenzen/shared";
import { BuyerPageDenied, buyerWorkspaceKey, guardBuyerPage } from "@/components/buyer/page-guard";
import { RfqDetail } from "@/components/buyer/rfqs/rfq-detail";
import { getFlags, isEnabled } from "@/server/flags";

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
 * FF_QUOTATION_REASON_CODES only picks the reject form (reason code vs free text, B-74). FF_RFQ_MESSAGES (B-71) adds
 * the Messages panel; replying needs `buyer.quotations.respond` (BQT-09 checks it again).
 */
export default async function Page({ params }: { params: Promise<{ rfqId: string }> }) {
  const r = await guardBuyerPage("buyer.rfqs.view");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <BuyerPageDenied resource="RFQs" />;
  const { rfqId } = await params;
  if (!rfqIdSchema.safeParse(rfqId).success) notFound();
  const messagesOn = await isEnabled("FF_RFQ_MESSAGES").catch(() => false);
  return (
    <RfqDetail
      rfqId={rfqId}
      readOnly={!!r.ctx.impersonation}
      reasonCodes={await reasonCodesOn()}
      formPath="/buyer/rfqs/new"
      acceptShipTo={await isEnabled("FF_ACCEPT_SHIP_TO").catch(() => false)}
      messages={
        messagesOn
          ? {
              canWrite: can(r.ctx.principal, "buyer.quotations.respond") && !r.ctx.impersonation,
              workspaceKey: buyerWorkspaceKey(r.ctx),
            }
          : null
      }
    />
  );
}
