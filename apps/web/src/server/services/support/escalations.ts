// TKT-15 / TKT-16: the linked cases of ticket escalations (BR-TKT-07, CTO D8; BR-TKT-19 / B-96 proposed, so with
// FF_ESCALATION_ROUTING off this list is how a team finds them). Ownership: `target_team` ∈ the caller's staff roles
// (operations, finance, verification, disputes); Super Admin and Support see every escalation; a moderator sees none.
// Closing: a member of the target team or a Super Admin, note required; Support sees but may not close (403).
import type { Prisma } from "@tenzen/db";
import type { TicketEscalationCloseInput, TicketEscalationStatus, TicketEscalationTarget } from "@tenzen/shared";
import { audit, type RequestMeta } from "../../audit";
import { db } from "../../db";
import { conflict, forbidden, notFound } from "../../http/errors";
import { assertWriteAllowed } from "../../http/write-gate";
import type { SessionContext } from "../../session";
import { offsetCursor, readOffset } from "../paging";
import { notifyEscalationClosed, writeTicketEvent } from "../ticket-state";
import { callerTeams, seesAllEscalations, staffCaller, supportTx } from "./common";
import { escalationDto, escalationSelect } from "./dto";

/** The escalation rows a caller may see (null = none). */
export function escalationScope(ctx: Pick<SessionContext, "principal">): Prisma.TicketEscalationWhereInput | null {
  if (seesAllEscalations(ctx.principal)) return {};
  const teams = callerTeams(ctx.principal);
  return teams.length ? { targetTeam: { in: teams } } : null;
}

export async function listEscalations(
  ctx: SessionContext,
  q: { status?: TicketEscalationStatus; targetTeam?: TicketEscalationTarget; ticketId?: string; cursor?: string; limit: number },
) {
  const offset = readOffset(q.cursor);
  const scope = escalationScope(ctx);
  if (scope === null) return { items: [], nextCursor: null };
  const where: Prisma.TicketEscalationWhereInput = {
    AND: [
      scope,
      { status: q.status ?? "open" },
      q.targetTeam ? { targetTeam: q.targetTeam } : {},
      q.ticketId ? { ticket: { publicId: q.ticketId } } : {},
    ],
  };
  const rows = await db().ticketEscalation.findMany({
    where,
    select: escalationSelect,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: offset,
    take: q.limit + 1,
  });
  return { items: rows.slice(0, q.limit).map((e) => escalationDto(ctx, e)), nextCursor: rows.length > q.limit ? offsetCursor(offset + q.limit) : null };
}

export async function closeEscalation(ctx: SessionContext, escalationId: string, input: TicketEscalationCloseInput, meta: RequestMeta) {
  const caller = staffCaller(ctx, "support.tickets.work", meta);
  assertWriteAllowed(caller);
  return supportTx(async (t) => {
    const scope = escalationScope(ctx);
    const e = scope === null ? null : await t.tx.ticketEscalation.findFirst({ where: { AND: [{ id: escalationId }, scope] }, select: { id: true, ticketId: true, targetTeam: true, status: true } });
    if (!e) throw notFound("Escalation");
    const member = ctx.principal.staffRoles.includes("super_admin") || callerTeams(ctx.principal).includes(e.targetTeam);
    if (!member) throw forbidden("missing_permission", "Only the target team or a Super Admin can close this escalation.");
    if (e.status !== "open")
      throw conflict("invalid_state_transition", "This escalation is already closed.", { entity: "ticket", currentStatus: e.status, attemptedAction: "close_escalation" });
    const { count } = await t.tx.ticketEscalation.updateMany({
      where: { id: e.id, status: "open" },
      data: { status: "closed", closedAt: t.at, closedById: ctx.user.id, closeNote: input.note, version: { increment: 1 } },
    });
    if (count !== 1)
      throw conflict("invalid_state_transition", "This escalation is already closed.", { entity: "ticket", currentStatus: "closed", attemptedAction: "close_escalation" });
    const ticket = await t.tx.ticket.findUniqueOrThrow({ where: { id: e.ticketId }, select: { id: true, publicId: true, subject: true, assigneeId: true } });
    await audit(t.tx, {
      actor: caller.audit,
      action: "ticket.escalation_closed",
      entityType: "Ticket",
      entityId: ticket.id,
      entityPublicId: ticket.publicId,
      before: { escalationId: e.id, status: "open" },
      after: { escalationId: e.id, status: "closed", note: input.note },
      metadata: { escalationId: e.id, targetTeam: e.targetTeam },
      meta,
    });
    await writeTicketEvent(t, { ticketId: ticket.id, kind: "escalation_closed", party: caller.party, note: input.note, metadata: { escalationId: e.id, target: e.targetTeam } });
    // B-96 (FF_ESCALATION_ROUTING, proposed): the ticket's assignee in-app; the batch drops it while the flag is off.
    notifyEscalationClosed(t, ticket, e.targetTeam, input.note, ctx.user.id);
    const row = await t.tx.ticketEscalation.findUniqueOrThrow({ where: { id: e.id }, select: escalationSelect });
    return escalationDto(ctx, row);
  });
}
