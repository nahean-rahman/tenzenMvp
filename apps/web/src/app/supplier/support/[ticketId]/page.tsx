import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SupplierPageDenied, guardSupplierPage, supplierWorkspaceKey } from "@/components/supplier/page-guard";
import { SupplierTicketDetail } from "@/components/support/requester/ticket-detail";

export const metadata: Metadata = { title: "Support Ticket | Supplier Portal | Tenzen.shop" };
export const dynamic = "force-dynamic";

/** `/supplier/support/:ticketId` (F-SUP-08; RTKT-03/04). Another user's ticket answers 404 from the API (ownership). */
export default async function Page({ params }: { params: Promise<{ ticketId: string }> }) {
  const r = await guardSupplierPage("support.tickets.own");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <SupplierPageDenied resource="support tickets" />;
  const { ticketId } = await params;
  if (!/^TKT-[0-9]{4,8}$/.test(ticketId)) notFound();
  return <SupplierTicketDetail ticketId={ticketId} workspaceKey={supplierWorkspaceKey(r.ctx)} />;
}
