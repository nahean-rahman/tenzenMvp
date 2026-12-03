// Support console (backend package C, T5-11): helpers shared by the TKT / SLA / KB / SSET services.
// - Read scope: `ticketReadVia` (ticket-state/access.ts, the one rule) plus the contract's escalation extension: "a staff
//   member also reads a ticket that has an escalation to their team (TKT-15)". Out of scope → 404.
// - Work / manage: `canWorkTicket` / `canManageTicket` on a readable ticket; a ticket the caller reads but may not work
//   (Verification reading an escalated Order ticket) answers 403 `missing_permission`.
// - Every write builds its caller with `orderCaller(ctx, "staff", key, null, meta)` (ADR-011 amendment) and runs in
//   `runTradeTransaction`; `moveTicket` (ticket-state) is the only status writer.
import type { DbOrTx, Prisma } from "@tenzen/db";
import {
  can,
  TICKET_ESCALATION_TARGET_VALUES,
  ticketIdSchema,
  type Principal,
  type StaffRole,
  type TicketEscalationTarget,
  type TicketStatus,
} from "@tenzen/shared";
import type { RequestMeta } from "../../audit";
import { getFlags } from "../../flags";
import { forbidden, notFound, validationFailed } from "../../http/errors";
import type { SessionContext } from "../../session";
import { orderCaller } from "../order-state/gates";
import type { OrderCaller } from "../order-state/events";
import { canManageTicket, canWorkTicket, ticketReadVia, type TicketReadVia } from "../ticket-state";
import { addBusinessHours, SLA_TARGETS, slaDueDates, type TicketPriorityValue } from "../ticket-sla";
import { businessMsBetween } from "../ticket-state";
import { runTradeTransaction, type TradeContext } from "../trade-state";

export const OPEN_STATUSES: readonly TicketStatus[] = ["open", "assigned", "pending"];
export const ACTIVE_STATUSES: readonly TicketStatus[] = ["open", "assigned"];
const HOUR = 3_600_000;

export type TicketRow = Prisma.TicketGetPayload<object>;

/** The order-state caller of a staff session acting with permission key `by`. */
export const staffCaller = (ctx: SessionContext, by: string, meta?: RequestMeta): OrderCaller =>
  orderCaller(ctx, "staff", by, null, meta);

/** Runs a support write in one trade transaction with the request's flags. */
export async function supportTx<T>(fn: (t: TradeContext) => Promise<T>, at?: Date): Promise<T> {
  const flags = await getFlags();
  return runTradeTransaction(fn, { flags, ...(at ? { at } : {}) });
}

/** Escalation target teams the caller belongs to (staff role of the same name). */
export function callerTeams(p: Pick<Principal, "staffRoles">): TicketEscalationTarget[] {
  return TICKET_ESCALATION_TARGET_VALUES.filter((t) => p.staffRoles.includes(t as StaffRole));
}

/** Super Admin and Support see every escalation (TKT-15). */
export const seesAllEscalations = (p: Pick<Principal, "staffRoles">) =>
  p.staffRoles.includes("super_admin") || p.staffRoles.includes("support");

/**
 * Read access of a staff caller to a ticket: the scoped rule, or an escalation of the ticket to one of the caller's
 * teams (contract TKT-02/04/07–10). Null → 404.
 */
export async function supportReadVia(
  tx: DbOrTx,
  ctx: Pick<SessionContext, "principal"> & { user?: { id: string } },
  tk: { id: string; requesterId: string; category: string },
): Promise<TicketReadVia | "escalation" | null> {
  const via = ticketReadVia(ctx, tk);
  if (via === "staff") return via;
  const teams = callerTeams(ctx.principal);
  if (teams.length && can(ctx.principal, "support.tickets.view")) {
    const n = await tx.ticketEscalation.count({ where: { ticketId: tk.id, targetTeam: { in: teams } } });
    if (n > 0) return "escalation";
  }
  return null;
}

/** Loads a ticket by public id the staff caller may read (404 otherwise). */
export async function readableTicket(tx: DbOrTx, ctx: SessionContext, publicId: string): Promise<TicketRow> {
  const tk = await tx.ticket.findUnique({ where: { publicId } });
  if (!tk) throw notFound("Ticket");
  const via = await supportReadVia(tx, ctx, tk);
  if (via !== "staff" && via !== "escalation") throw notFound("Ticket");
  return tk;
}

/** 403 unless the caller may work (`support.tickets.work` in scope) the readable ticket. */
export function assertWork(ctx: SessionContext, tk: { requesterId: string; category: string }): void {
  if (!canWorkTicket(ctx, tk)) throw forbidden("missing_permission");
}

/** 403 unless the caller holds `support.tickets.manage`. */
export function assertManage(ctx: SessionContext, tk: { requesterId: string; category: string }): void {
  if (!canManageTicket(ctx, tk)) throw forbidden("missing_permission");
}

// ---- Assignees -----------------------------------------------------------------------------------------------------

/**
 * TKT-06 rule: the assignee must be an active staff user holding `support.tickets.work` whose scope covers the ticket
 * category (else 422 `not_assignable`). Custom roles count (ADR-011 item 11).
 */
export async function assertAssignable(tx: DbOrTx, userId: string, category: string, path = "assigneeId"): Promise<{ id: string; name: string }> {
  const u = await tx.user.findFirst({
    where: { id: userId, status: "active", deletedAt: null },
    select: {
      id: true,
      name: true,
      staffRoles: { select: { role: true } },
      customRoles: { select: { customRole: { select: { permissions: { select: { permissionKey: true } } } } } },
    },
  });
  const principal: Principal | null = u
    ? {
        userId: u.id,
        staffRoles: u.staffRoles.map((r) => r.role as StaffRole),
        memberships: [],
        twoFactorVerified: true,
        customPermissions: u.customRoles.flatMap((c) => c.customRole.permissions.map((p) => p.permissionKey)) as Principal["customPermissions"],
      }
    : null;
  if (!u || !principal || principal.staffRoles.length === 0 || !can(principal, "support.tickets.work", { ticketCategory: category })) {
    throw validationFailed([{ path, code: "not_assignable", message: "Choose an active support agent who can work this ticket." }]);
  }
  return { id: u.id, name: u.name };
}

// ---- SLA re-derivation (TKT-05 priority change, rule `raisePriority`) -----------------------------------------------

/**
 * BR-TKT-02 due times for `priority` counted from `createdAt`, plus the pause already recorded (B-30 calendar):
 * hour targets add the wall-clock pause (`sla_paused_ms`); business-day targets add the working time the old
 * resolution due time had been pushed by (or the wall-clock pause when the old target was in hours). An already-made
 * first response stays; the first-response due time is never paused (ticket-state/sla.ts).
 */
export function rederivedDueDates(
  tk: { priority: TicketPriorityValue; createdAt: Date; resolutionDue: Date | null; slaPausedMs: bigint },
  priority: TicketPriorityValue,
): { firstResponseDue: Date; resolutionDue: Date } {
  const base = slaDueDates(priority, tk.createdAt);
  const oldBase = slaDueDates(tk.priority, tk.createdAt).resolutionDue;
  const wallPause = Number(tk.slaPausedMs);
  const oldIsBusiness = "businessDays" in SLA_TARGETS[tk.priority].resolution;
  const newIsBusiness = "businessDays" in SLA_TARGETS[priority].resolution;
  if (!newIsBusiness) return { ...base, resolutionDue: new Date(base.resolutionDue.getTime() + wallPause) };
  const workPushed = oldIsBusiness && tk.resolutionDue ? businessMsBetween(oldBase, tk.resolutionDue) : wallPause;
  return { ...base, resolutionDue: workPushed > 0 ? addBusinessHours(base.resolutionDue, workPushed / HOUR) : base.resolutionDue };
}

// ---- Related records ----------------------------------------------------------------------------------------------

export type RelatedType = "order" | "shipment" | "rfq" | "inquiry";

/**
 * Resolves a related record by public id (422 when unknown). With a requester company, the record must belong to it
 * (TKT-03): order / inquiry (buyer or supplier side), shipment (through its order), RFQ (buyer side).
 */
export async function resolveRelated(
  tx: DbOrTx,
  r: { type: RelatedType; id: string },
  company: { buyerCompanyId: string | null; supplierCompanyId: string | null } | null,
  path = "related.id",
): Promise<string> {
  const id = r.id.trim().toUpperCase();
  const owns = (buyer: string | null, supplier: string | null) =>
    !company ||
    (company.buyerCompanyId !== null && company.buyerCompanyId === buyer) ||
    (company.supplierCompanyId !== null && company.supplierCompanyId === supplier);
  let found: string | null = null;
  if (r.type === "order") {
    const o = await tx.order.findFirst({ where: { publicId: id, deletedAt: null }, select: { id: true, buyerCompanyId: true, supplierId: true } });
    if (o && owns(o.buyerCompanyId, o.supplierId)) found = o.id;
  } else if (r.type === "shipment") {
    const s = await tx.shipment.findFirst({ where: { publicId: id }, select: { id: true, order: { select: { buyerCompanyId: true, supplierId: true } } } });
    if (s && owns(s.order.buyerCompanyId, s.order.supplierId)) found = s.id;
  } else if (r.type === "rfq") {
    const q = await tx.rfq.findFirst({ where: { publicId: id, deletedAt: null }, select: { id: true, buyerCompanyId: true } });
    if (q && owns(q.buyerCompanyId, null)) found = q.id;
  } else {
    const i = await tx.inquiry.findFirst({ where: { publicId: id, deletedAt: null }, select: { id: true, buyerCompanyId: true, supplierId: true } });
    if (i && owns(i.buyerCompanyId, i.supplierId)) found = i.id;
  }
  if (!found) throw validationFailed([{ path, code: "unavailable", message: "Choose an existing record of the requester's company." }]);
  return found;
}

// ---- Attachments ----------------------------------------------------------------------------------------------------

/** Attachment owner type on file_objects (UPL-05 `ticket_attachment` resolver reads it). */
export const TICKET_ATTACH_TYPE = "Ticket";

/** ADR-009 item 4: the caller's own, completed (`ready`), unattached `ticket_attachment` uploads; anything else is 422. */
export async function claimTicketAttachments(tx: DbOrTx, ownerId: string, ids: readonly string[] | undefined, ticketId: string): Promise<string[]> {
  const unique = [...new Set(ids ?? [])];
  if (unique.length === 0) return [];
  const r = await tx.fileObject.updateMany({
    where: { id: { in: unique }, ownerId, purpose: "ticket_attachment", status: "ready", attachedId: null, deletedAt: null },
    data: { attachedType: TICKET_ATTACH_TYPE, attachedId: ticketId, status: "attached" },
  });
  if (r.count !== unique.length) {
    throw validationFailed([{ path: "attachmentUploadIds", code: "invalid_upload", message: "Upload the file again and attach the new upload." }]);
  }
  return unique;
}

/** Offset of `at` into its Asia/Dhaka day: the UTC instant of 00:00 Dhaka on the day of `at`. */
export function dhakaDayStart(at: Date): Date {
  const off = 6 * HOUR;
  const local = new Date(at.getTime() + off);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - off);
}

/** A TKT- path id; anything malformed is 404 like an unknown ticket. */
export function ticketIdParam(value: string | undefined): string {
  const r = ticketIdSchema.safeParse(value);
  if (!r.success) throw notFound("Ticket");
  return r.data;
}
