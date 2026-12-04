import type { Metadata } from "next";
import { BuyerPageDenied, buyerWorkspaceKey, guardBuyerPage } from "@/components/buyer/page-guard";
import { TicketNew } from "@/components/buyer/ticket-new";

export const metadata: Metadata = { title: "Contact Support | Tenzen.shop" };
export const dynamic = "force-dynamic";

/** WF-030 `/buyer/support/new` (RTKT-02, UPL-01/02). `?from=TKT-…` pre-fills a follow-up to a closed ticket. */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ from?: string | string[] }>;
}) {
  const r = await guardBuyerPage("support.tickets.own");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <BuyerPageDenied resource="support tickets" />;
  const from = (await searchParams).from;
  const fromTicket = typeof from === "string" && /^TKT-[0-9]{4,8}$/.test(from) ? from : null;
  return (
    <TicketNew
      workspaceKey={buyerWorkspaceKey(r.ctx)}
      fromTicket={fromTicket}
      readOnly={!!r.ctx.impersonation}
    />
  );
}
