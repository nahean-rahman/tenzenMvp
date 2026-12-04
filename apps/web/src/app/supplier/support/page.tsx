import type { Metadata } from "next";
import { SupplierPageDenied, guardSupplierPage } from "@/components/supplier/page-guard";
import { SupplierTicketsList } from "@/components/support/requester/tickets-list";

export const metadata: Metadata = { title: "Support Tickets | Supplier Portal | Tenzen.shop" };
export const dynamic = "force-dynamic";

/** `/supplier/support` (F-SUP-08; RTKT-01). Server guard: `support.tickets.own`; the API returns only the caller's tickets. */
export default async function Page() {
  const r = await guardSupplierPage("support.tickets.own");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <SupplierPageDenied resource="support tickets" />;
  return (
    <div className="mx-auto w-full max-w-(--layout-content-max)">
      <SupplierTicketsList />
    </div>
  );
}
