// ADR-011 item 1 (ticket-state access helpers; ADR-009 item 3 as amended by T5-06): the ONLY implementation of "may this
// caller see this ticket, its messages and its files" for the support console and UPL-05 `ticket_attachment`.
// - Requester: the ticket's own requester (BR-TKT-13 default B-30: own tickets only), with `support.tickets.own`; never
//   internal notes (BR-TKT-08).
// - Staff: `support.tickets.view` within scope — every staff role, but Verification only `verification` tickets and
//   Moderator only `product_listing` tickets (spec 12 `Y*` cells) — or any ticket with an escalation to one of the
//   caller's teams (TKT-15 "a staff member also reads a ticket escalated to their team"; T5-13). Out of scope → 404.
// A second copy (page, DTO builder, uploads.ts) is a blocking review finding.
import type { DbOrTx, Prisma } from "@tenzen/db";
import { can, TICKET_ESCALATION_TARGET_VALUES, type Principal, type StaffRole, type TicketEscalationTarget } from "@tenzen/shared";

type Caller = { principal: Principal; user?: { id: string } };
export type TicketReadVia = "requester" | "staff";

export interface TicketAccessRow {
  id: string;
  requesterId: string;
  category: string;
}

export const ticketAccessSelect = { id: true, publicId: true, requesterId: true, category: true, status: true } as const satisfies Prisma.TicketSelect;

/** Escalation target teams the caller belongs to (the staff role of the same name; TKT-10/15). */
export function callerTeams(p: Pick<Principal, "staffRoles">): TicketEscalationTarget[] {
  return TICKET_ESCALATION_TARGET_VALUES.filter((t) => p.staffRoles.includes(t as StaffRole));
}

/**
 * ticketReadVia: `staff` (scoped `support.tickets.view`, or an escalation of this ticket to one of the caller's teams),
 * `requester`, or null (404). An escalation reader reads as staff (internal notes included) but works the ticket only
 * if `canWorkTicket` holds (else the endpoint answers 403).
 */
export async function ticketReadVia(client: DbOrTx, ctx: Caller, tk: TicketAccessRow): Promise<TicketReadVia | null> {
  if (can(ctx.principal, "support.tickets.view", { ticketCategory: tk.category })) return "staff";
  const teams = callerTeams(ctx.principal);
  if (teams.length && can(ctx.principal, "support.tickets.view")) {
    const n = await client.ticketEscalation.count({ where: { ticketId: tk.id, targetTeam: { in: teams } } });
    if (n > 0) return "staff";
  }
  if (tk.requesterId === ctx.principal.userId && can(ctx.principal, "support.tickets.own", { userId: tk.requesterId })) return "requester";
  return null;
}

/** May a staff caller work this ticket (reply, note, pending, resolve, escalate; `support.tickets.work` in scope)? */
export function canWorkTicket(ctx: Caller, tk: Pick<TicketAccessRow, "category">): boolean {
  return can(ctx.principal, "support.tickets.work", { ticketCategory: tk.category });
}

/** May a staff caller manage this ticket (assign, merge, reopen, close, priority; `support.tickets.manage`)? */
export function canManageTicket(ctx: Caller, _tk: Pick<TicketAccessRow, "category">): boolean {
  return can(ctx.principal, "support.tickets.manage");
}

/** Category scope of a staff caller's ticket lists (TKT-02/13/15): null = every category. */
export function staffTicketCategoryScope(p: Pick<Principal, "staffRoles" | "customPermissions">): string[] | null {
  if (p.customPermissions?.includes("support.tickets.view")) return null;
  const SCOPED: Partial<Record<StaffRole, string>> = { verification: "verification", moderator: "product_listing" };
  const cats: string[] = [];
  for (const role of p.staffRoles) {
    const c = SCOPED[role];
    if (c === undefined) return null; // an unscoped role holds every category
    cats.push(c);
  }
  return [...new Set(cats)];
}

/** TKT-02 list scope (Prisma) for a staff caller. */
export function staffTicketsWhere(p: Pick<Principal, "staffRoles" | "customPermissions">): Prisma.TicketWhereInput {
  const scope = staffTicketCategoryScope(p);
  return scope === null ? {} : { category: { in: scope } };
}

/** Message rows a reader may see: requesters never get internal notes (BR-TKT-08). */
export function ticketMessagesWhere(ticketId: string, via: TicketReadVia): Prisma.TicketMessageWhereInput {
  return { ticketId, ...(via === "staff" ? {} : { isInternal: false }) };
}

/** Timeline rows a reader may see: requesters get `visibility = parties` only. */
export function ticketEventsWhere(ticketId: string, via: TicketReadVia): Prisma.TicketEventWhereInput {
  return { ticketId, ...(via === "staff" ? {} : { visibility: "parties" }) };
}

// ---- UPL-05 (`ticket_attachment`; closes T2-16) ----------------------------------------------------------------------

export interface TicketFileRow {
  id: string;
  purpose: string | null;
  attachedType: string | null;
  attachedId: string | null;
}

/**
 * UPL-05 attached-entity path for `ticket_attachment`: `attached_type` `Ticket` (attachedId = the ticket) or
 * `TicketMessage` (attachedId = the message), and the file must be listed on a message of that ticket. A file listed
 * only on internal notes is staff-only. Readers: `ticketReadVia`. Anything else → null (404).
 */
export async function ticketFileReadVia(db: DbOrTx, ctx: Caller, f: TicketFileRow): Promise<"entity" | "staff" | null> {
  if (f.purpose !== "ticket_attachment" || !f.attachedId) return null;
  let ticketId: string | null = null;
  if (f.attachedType === "Ticket") ticketId = f.attachedId;
  else if (f.attachedType === "TicketMessage") {
    const m = await db.ticketMessage.findFirst({ where: { id: f.attachedId }, select: { ticketId: true } });
    ticketId = m?.ticketId ?? null;
  } else return null;
  if (!ticketId) return null;
  const listedOn = await db.ticketMessage.findMany({
    where: { ticketId, attachmentFileIds: { has: f.id } },
    select: { isInternal: true },
  });
  if (!listedOn.length) return null;
  const tk = await db.ticket.findFirst({ where: { id: ticketId }, select: ticketAccessSelect });
  if (!tk) return null;
  const via = await ticketReadVia(db, ctx, tk);
  if (via === null) return null;
  if (via !== "staff" && listedOn.every((m) => m.isInternal)) return null;
  return via === "staff" ? "staff" : "entity";
}
