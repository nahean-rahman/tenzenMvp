import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BuyerPageDenied, buyerWorkspaceKey, guardBuyerPage } from "@/components/buyer/page-guard";
import { TicketDetail } from "@/components/buyer/ticket-detail";

export const metadata: Metadata = { title: "Support Ticket | Tenzen.shop" };
export const dynamic = "force-dynamic";

/** WF-030 `/buyer/support/:ticketId` (RTKT-03/04). Another user's ticket answers 404 from the API (ownership). */
export default async function Page({ params }: { params: Promise<{ ticketId: string }> }) {
  const r = await guardBuyerPage("support.tickets.own");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <BuyerPageDenied resource="support tickets" />;
  const { ticketId } = await params;
  if (!/^TKT-[0-9]{4,8}$/.test(ticketId)) notFound();
  return <TicketDetail ticketId={ticketId} workspaceKey={buyerWorkspaceKey(r.ctx)} />;
}
