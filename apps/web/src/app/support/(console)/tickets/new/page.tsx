import type { Metadata } from "next";
import { SupportDenied } from "@/components/support/common";
import { param, supportPageAccess } from "@/components/support/access";
import { TicketNewScreen } from "@/components/support/ticket-new-screen";

export const metadata: Metadata = { title: "New Ticket | Support Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * `/support/tickets/new` create a ticket on behalf of a user (spec 07 "Create ticket"; F-SUPP-10; TKT-03). Needs
 * `support.tickets.manage` (Super Admin, Support); the API checks again.
 */
export default async function SupportTicketNewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await supportPageAccess("support.tickets.manage", [] as const);
  if (!access.ok)
    return access.layout ? null : (
      <SupportDenied
        resource="ticket creation"
        hint="Creating tickets on behalf of users needs the Support or Super Admin role."
      />
    );
  const sp = await searchParams;
  const id = param(sp.requester);
  const name = param(sp.name);
  return <TicketNewScreen initialRequester={id ? { id, name: name ?? "Selected user" } : null} />;
}
