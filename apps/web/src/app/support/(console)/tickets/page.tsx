import type { Metadata } from "next";
import { SupportDenied } from "@/components/support/common";
import { param, supportPageAccess } from "@/components/support/access";
import { parseView } from "@/components/support/labels";
import { TicketsScreen } from "@/components/support/tickets-screen";

export const metadata: Metadata = { title: "Tickets | Support Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-078 Tickets List and WF-080 Queue Management `/support/tickets?view=` (spec 07; TKT-02, TKT-06, TKT-13, TKT-15/16).
 * Needs `support.tickets.view` (verification and moderator staff see their own category only; the API scopes the rows).
 */
export default async function SupportTicketsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await supportPageAccess("support.tickets.view", ["support.tickets.manage", "support.tickets.work"] as const);
  if (!access.ok) return access.layout ? null : <SupportDenied resource="the ticket queue" exit={{ href: "/help", label: "Go to the Help Center" }} />;
  const sp = await searchParams;
  return (
    <TicketsScreen
      view={parseView(param(sp.view))}
      initialQ={param(sp.q)}
      initialCategory={param(sp.category)}
      canManage={access.caps["support.tickets.manage"]}
      canWork={access.caps["support.tickets.work"]}
    />
  );
}
