import type { Metadata } from "next";
import {
  SupplierPageDenied,
  guardSupplierPage,
  supplierWorkspaceKey,
} from "@/components/supplier/page-guard";
import { SupplierTicketNew } from "@/components/support/requester/ticket-new";

export const metadata: Metadata = { title: "Contact Support | Supplier Portal | Tenzen.shop" };
export const dynamic = "force-dynamic";

/** `/supplier/support/new` (F-SUP-08; RTKT-02, UPL-01/02). `?from=TKT-…` pre-fills a follow-up to a closed ticket. */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ from?: string | string[] }>;
}) {
  const r = await guardSupplierPage("support.tickets.own");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <SupplierPageDenied resource="support tickets" />;
  const from = (await searchParams).from;
  const fromTicket = typeof from === "string" && /^TKT-[0-9]{4,8}$/.test(from) ? from : null;
  return (
    <SupplierTicketNew
      workspaceKey={supplierWorkspaceKey(r.ctx)}
      fromTicket={fromTicket}
      readOnly={!!r.ctx.impersonation}
    />
  );
}
