import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SupportDenied } from "@/components/support/common";
import { TICKET_ID_RE, supportPageAccess } from "@/components/support/access";
import { TicketDetailScreen } from "@/components/support/ticket-detail-screen";

export const metadata: Metadata = { title: "Ticket | Support Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-079 Ticket Detail `/support/tickets/:id` (spec 07; TKT-04…12, TKT-15/16, KB-07/08). Needs `support.tickets.view`;
 * a ticket outside the caller's scope answers 404 from the API. Work actions need `support.tickets.work`, assign /
 * merge / reopen `support.tickets.manage` (each endpoint checks again).
 */
export default async function SupportTicketPage({ params }: { params: Promise<{ ticketId: string }> }) {
  const access = await supportPageAccess(
    "support.tickets.view",
    ["support.tickets.work", "support.tickets.manage", "support.kb.manage"] as const,
    ["FF_KB_EDITOR"] as const,
  );
  if (!access.ok)
    return access.layout ? null : (
      <SupportDenied resource="support tickets" exit={{ href: "/help", label: "Go to the Help Center" }} />
    );
  const { ticketId } = await params;
  if (!TICKET_ID_RE.test(ticketId)) notFound();
  return (
    <TicketDetailScreen
      ticketId={ticketId}
      userId={access.userId}
      canWork={access.caps["support.tickets.work"]}
      canManage={access.caps["support.tickets.manage"]}
      canEditKb={access.caps["support.kb.manage"] && access.flags.FF_KB_EDITOR}
    />
  );
}
