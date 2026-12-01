import type { Metadata } from "next";
import { BuyerPageDenied, guardBuyerPage } from "@/components/buyer/page-guard";
import { TicketsList } from "@/components/buyer/tickets-list";

export const metadata: Metadata = { title: "My Support Tickets | Tenzen.shop" };
export const dynamic = "force-dynamic";

/** WF-030 `/buyer/support` (RTKT-01). Server guard: `support.tickets.own`; the API returns only the caller's tickets. */
export default async function Page() {
  const r = await guardBuyerPage("support.tickets.own");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <BuyerPageDenied resource="support tickets" />;
  return (
    <div className="mx-auto w-full max-w-(--layout-content-max)">
      <TicketsList />
    </div>
  );
}
