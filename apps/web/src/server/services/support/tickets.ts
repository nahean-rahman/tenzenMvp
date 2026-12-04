// Support console tickets TKT-02…13 (WF-077…080; 07 "Ticket list", "Ticket detail", "Create ticket"; ADR-011 items 1
// and 8; T5-11). Rules:
// - Scope (spec 12, scope §7): `staffTicketsWhere` / `ticketReadVia` — Verification only `verification`, Moderator only
//   `product_listing`, plus tickets escalated to the caller's team; out of scope → 404.
// - Every status change goes through `moveTicket` (ticket-state; 409 outside WORKFLOWS, 403 for an actor not on the
//   machine row) with its audit row and `ticket_events` row in the same transaction (BR-GEN-06, CTO D9). Non-status
//   writes (reassign, priority, category, related, replies, escalations) are guarded updates with their own audit row.
// - BR-TKT-04 resolve needs type + summary; BR-TKT-06 reopen within 30 days else a new linked ticket; BR-TKT-08
//   internal notes never reach the requester and notify nobody; BR-TKT-10 assigning an Open ticket moves it to
//   Assigned; BR-TKT-15 bulk; BR-NOT-13 notices through the transaction's NoticeBatch.
import type { Prisma } from "@tenzen/db";
import {
  InvalidTransitionError,
  TICKET_VIEW_VALUES,
  type SupportTicketCreateInput,
  type SupportTicketMessageCreateInput,
  type SupportTicketUpdateInput,
  type TicketBulkRequestInput,
  type TicketBulkResult,
  type TicketEscalateRequestInput,
  type TicketMergeRequestInput,
  type TicketPriority,
  type TicketReopenRequestInput,
  type TicketStatus,
  type TicketStatusChangeInput,
  type TicketView,
} from "@tenzen/shared";
import { audit, type RequestMeta } from "../../audit";
import { now } from "../../clock";
import { db } from "../../db";
import { ApiError, conflict, notFound, toApiError, validationFailed } from "../../http/errors";
import { assertWriteAllowed } from "../../http/write-gate";
import type { SessionContext } from "../../session";
import { offsetCursor, readOffset } from "../paging";
import {
  lockTickets,
  mergeTicket,
  moveTicket,
  notifyTicketAssignee,
  notifyTicketEscalated,
  notifyTicketRequester,
  staffTicketCategoryScope,
  ticketReadVia,
  writeTicketEvent,
  type LockedTicket,
} from "../ticket-state";
import { slaDueDates } from "../ticket-sla";
import { ticketCategoryOf } from "../tickets";
import { concurrentUpdate, type TradeContext } from "../trade-state";
import {
  assertAssignable,
  assertManage,
  assertWork,
  callerTeams,
  claimTicketAttachments,
  OPEN_STATUSES,
  readableTicket,
  rederivedDueDates,
  resolveRelated,
  staffCaller,
  supportTx,
  type TicketRow,
} from "./common";
import { escalationDto, escalationSelect, messageDtos, summaryDtos, ticketDetailDto } from "./dto";
import { slaBucketIds, slaSortKey } from "./sla-sql";

const DAY_MS = 86_400_000;
/** BR-TKT-06: reopen window after closing. */
export const SUPPORT_REOPEN_WINDOW_DAYS = 30;
/** `sla_asc` sorts in memory over at most this many matching tickets. */
const SLA_SORT_CAP = 5000;

// ---- Scope ----------------------------------------------------------------------------------------------------------

/** TKT-02 list scope: the category scope, widened by escalations to the caller's teams. */
export function supportScopeWhere(ctx: SessionContext): Prisma.TicketWhereInput {
  const scope = staffTicketCategoryScope(ctx.principal);
  if (scope === null) return {};
  const teams = callerTeams(ctx.principal);
  const byCategory: Prisma.TicketWhereInput = { category: { in: scope } };
  return teams.length ? { OR: [byCategory, { escalations: { some: { targetTeam: { in: teams } } } }] } : byCategory;
}

const LIVE: Prisma.EnumTicketStatusFilter = { in: [...OPEN_STATUSES] };

async function viewWhere(ctx: SessionContext, view: TicketView, at: Date): Promise<Prisma.TicketWhereInput> {
  switch (view) {
    case "my_open":
      return { assigneeId: ctx.user.id, status: LIVE };
    case "unassigned":
    case "queue":
      return { status: "open", assigneeId: null };
    case "urgent":
      return { priority: "urgent", status: LIVE };
    case "sla_at_risk":
      return { id: { in: await slaBucketIds(db(), "at_risk_or_breached", at) } };
    case "pending_customer":
      return { status: "pending" };
    case "resolved_7d":
      return { status: { in: ["resolved", "closed"] }, resolvedAt: { gte: new Date(at.getTime() - 7 * DAY_MS) } };
    default:
      return {};
  }
}

const and = (...w: Prisma.TicketWhereInput[]): Prisma.TicketWhereInput => ({ AND: w.filter((x) => Object.keys(x).length > 0) });

// ---- TKT-02 ---------------------------------------------------------------------------------------------------------

export interface SupportListQuery {
  view?: TicketView;
  status?: TicketStatus[];
  priority?: TicketPriority[];
  category?: string[];
  assigneeId?: string;
  channel?: string;
  sort?: "sla_asc" | "updated_desc" | "created_desc" | "priority_desc";
  q?: string;
  cursor?: string;
  limit: number;
}

function searchWhere(q: string): Prisma.TicketWhereInput {
  const text = q.trim();
  const ci = { contains: text, mode: "insensitive" as const };
  return {
    OR: [
      { publicId: text.toUpperCase() },
      { subject: ci },
      { requester: { OR: [{ name: ci }, { email: ci }] } },
      { buyerCompany: { name: ci } },
      { supplierCompany: { OR: [{ legalName: ci }, { brandName: ci }] } },
    ],
  };
}

export async function listSupportTickets(ctx: SessionContext, q: SupportListQuery) {
  const at = now();
  const view = q.view ?? "all";
  const scope = supportScopeWhere(ctx);
  const filters: Prisma.TicketWhereInput = {
    ...(q.status?.length ? { status: { in: q.status } } : {}),
    ...(q.priority?.length ? { priority: { in: q.priority } } : {}),
    ...(q.category?.length ? { category: { in: q.category } } : {}),
    ...(q.assigneeId ? { assigneeId: q.assigneeId } : {}),
    ...(q.channel ? { channel: q.channel as never } : {}),
  };
  const where = and(scope, await viewWhere(ctx, view, at), filters, q.q ? searchWhere(q.q) : {});
  const sort = q.sort ?? (view === "sla_at_risk" || view === "queue" ? "sla_asc" : "updated_desc");
  const offset = readOffset(q.cursor);

  let page: TicketRow[];
  let hasMore: boolean;
  if (sort === "sla_asc") {
    const keys = await db().ticket.findMany({
      where,
      select: { id: true, status: true, firstResponseDue: true, firstRespondedAt: true, resolutionDue: true, slaPausedAt: true },
      take: SLA_SORT_CAP,
    });
    keys.sort((a, b) => {
      const [ga, ka] = slaSortKey(a);
      const [gb, kb] = slaSortKey(b);
      return ga - gb || ka - kb || (a.id < b.id ? -1 : 1);
    });
    const ids = keys.slice(offset, offset + q.limit).map((k) => k.id);
    hasMore = keys.length > offset + q.limit;
    const rows = ids.length ? await db().ticket.findMany({ where: { id: { in: ids } } }) : [];
    const byId = new Map(rows.map((r) => [r.id, r]));
    page = ids.map((id) => byId.get(id)).filter((r): r is TicketRow => !!r);
  } else {
    const orderBy: Prisma.TicketOrderByWithRelationInput[] =
      sort === "created_desc"
        ? [{ createdAt: "desc" }, { id: "desc" }]
        : sort === "priority_desc"
          ? [{ priority: "desc" }, { updatedAt: "desc" }, { id: "desc" }]
          : [{ updatedAt: "desc" }, { id: "desc" }];
    const rows = await db().ticket.findMany({ where, orderBy, skip: offset, take: q.limit + 1 });
    hasMore = rows.length > q.limit;
    page = rows.slice(0, q.limit);
  }

  const viewCounts: Record<string, number> = {};
  for (const v of TICKET_VIEW_VALUES) viewCounts[v] = await db().ticket.count({ where: and(scope, await viewWhere(ctx, v, at)) });

  let queue = null;
  if (view === "queue") queue = await queueSummary(ctx);
  return {
    items: await summaryDtos(db(), page, at),
    nextCursor: hasMore ? offsetCursor(offset + q.limit) : null,
    viewCounts,
    queue,
  };
}

/** WF-080 with FF_TICKET_AUTO_ROUTING off (B-30): unassigned per category and the Assigned + Pending load per agent. */
async function queueSummary(ctx: SessionContext) {
  const scope = supportScopeWhere(ctx);
  const [groups, agents, loads] = await Promise.all([
    db().ticket.groupBy({ by: ["category"], where: and(scope, { status: "open", assigneeId: null }), _count: { _all: true } }),
    db().user.findMany({
      where: { status: "active", deletedAt: null, staffRoles: { some: {} } },
      select: { id: true, name: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    }),
    db().ticket.groupBy({ by: ["assigneeId"], where: { status: { in: ["assigned", "pending"] }, assigneeId: { not: null } }, _count: { _all: true } }),
  ]);
  const byCategory = new Map<string, number>();
  for (const g of groups) {
    const c = ticketCategoryOf(g.category);
    byCategory.set(c, (byCategory.get(c) ?? 0) + g._count._all);
  }
  const load = new Map(loads.map((l) => [l.assigneeId!, l._count._all]));
  return {
    byCategory: [...byCategory].map(([category, unassigned]) => ({ category: category as never, unassigned })),
    agentLoad: agents
      .map((a) => ({ agent: { id: a.id, name: a.name, kind: "staff" as const }, open: load.get(a.id) ?? 0 }))
      .sort((a, b) => b.open - a.open || a.agent.name.localeCompare(b.agent.name)),
  };
}

// ---- TKT-04 ---------------------------------------------------------------------------------------------------------

export async function getSupportTicket(ctx: SessionContext, publicId: string) {
  const tk = await readableTicket(db(), ctx, publicId);
  return ticketDetailDto(db(), ctx, tk, now());
}

async function detailIn(t: TradeContext, ctx: SessionContext, id: string) {
  const row = await t.tx.ticket.findUniqueOrThrow({ where: { id } });
  return ticketDetailDto(t.tx, ctx, row, t.at);
}

/** Readable + locked ticket inside the transaction. */
async function lockReadable(t: TradeContext, ctx: SessionContext, publicId: string): Promise<{ row: TicketRow; locked: LockedTicket }> {
  const row = await readableTicket(t.tx, ctx, publicId);
  const [locked] = await lockTickets(t, [row.id]);
  if (!locked) throw notFound("Ticket");
  return { row, locked };
}

const noticeTarget = (tk: LockedTicket) => ({
  publicId: tk.publicId,
  subject: tk.subject,
  status: tk.status,
  requesterId: tk.requesterId,
  companyKind: tk.companyKind,
  assigneeId: tk.assigneeId,
});

// ---- TKT-03 ---------------------------------------------------------------------------------------------------------

export async function createSupportTicket(ctx: SessionContext, input: SupportTicketCreateInput, meta: RequestMeta) {
  const caller = staffCaller(ctx, "support.tickets.manage", meta);
  assertWriteAllowed(caller);
  return supportTx(async (t) => {
    const requester = await t.tx.user.findFirst({
      where: { id: input.requesterUserId, status: "active", deletedAt: null },
      select: { id: true, memberships: { select: { companyKind: true, buyerCompanyId: true, supplierCompanyId: true }, orderBy: { createdAt: "asc" } } },
    });
    if (!requester) throw validationFailed([{ path: "requesterUserId", code: "unavailable", message: "Choose an active user." }]);
    let company = { companyKind: null as "buyer" | "supplier" | null, buyerCompanyId: null as string | null, supplierCompanyId: null as string | null };
    if (input.workspace) {
      const m = requester.memberships.find((x) => x.companyKind === input.workspace);
      if (!m) throw validationFailed([{ path: "workspace", code: "no_membership", message: "The requester has no company of this kind." }]);
      company = { companyKind: m.companyKind, buyerCompanyId: m.buyerCompanyId, supplierCompanyId: m.supplierCompanyId };
    }
    const relatedId = input.related ? await resolveRelated(t.tx, input.related, input.workspace ? company : null) : null;
    const assignee = input.assigneeId ? await assertAssignable(t.tx, input.assigneeId, input.category) : null;
    const priority = input.priority ?? "medium";
    const created = await t.tx.ticket.create({
      data: {
        requesterId: requester.id,
        ...company,
        channel: input.channel,
        category: input.category,
        priority,
        status: "open",
        subject: input.subject,
        description: input.description,
        ...(relatedId ? { relatedType: input.related!.type, relatedId } : {}),
        ...slaDueDates(priority, t.at),
        createdAt: t.at,
      },
    });
    const files = await claimTicketAttachments(t.tx, ctx.user.id, input.attachmentUploadIds, created.id);
    // The logged description is the opening message (as RTKT-02), written by the agent who took the call / e-mail.
    await t.tx.ticketMessage.create({
      data: { ticketId: created.id, senderId: ctx.user.id, body: input.description, isInternal: false, attachmentFileIds: files, createdAt: t.at },
    });
    await audit(t.tx, {
      actor: caller.audit,
      action: "ticket.created",
      entityType: "Ticket",
      entityId: created.id,
      entityPublicId: created.publicId,
      after: {
        status: "open",
        category: input.category,
        priority,
        channel: input.channel,
        companyKind: company.companyKind,
        requesterId: requester.id,
        related: input.related ?? null,
        attachments: files.length,
        firstResponseDue: created.firstResponseDue?.toISOString() ?? null,
        resolutionDue: created.resolutionDue?.toISOString() ?? null,
      },
      metadata: { onBehalfOf: requester.id },
      meta,
    });
    await writeTicketEvent(t, { ticketId: created.id, kind: "status_changed", fromStatus: null, toStatus: "open", party: caller.party, metadata: { channel: input.channel } });
    const [locked] = await lockTickets(t, [created.id]);
    if (assignee) {
      await moveTicket(t, locked!, { to: "assigned", action: "assign", caller, data: { assigneeId: assignee.id }, before: { assigneeId: null }, after: { assigneeId: assignee.id } });
      await writeTicketEvent(t, { ticketId: created.id, kind: "assigned", party: caller.party, metadata: { assigneeName: assignee.name } });
      notifyTicketAssignee(t, noticeTarget(locked!), "assigned", ctx.user.id);
    }
    notifyTicketRequester(t, noticeTarget(locked!), "status");
    return detailIn(t, ctx, created.id);
  });
}

// ---- TKT-05 ---------------------------------------------------------------------------------------------------------

export async function updateSupportTicket(ctx: SessionContext, publicId: string, input: SupportTicketUpdateInput, meta: RequestMeta) {
  const caller = staffCaller(ctx, "support.tickets.work", meta);
  assertWriteAllowed(caller);
  return supportTx(async (t) => {
    const { row, locked } = await lockReadable(t, ctx, publicId);
    const denied: string[] = [];
    if (input.priority !== undefined) {
      try {
        assertManage(ctx, row);
      } catch {
        denied.push("priority");
      }
    }
    if (input.category !== undefined || input.related !== undefined) {
      try {
        assertWork(ctx, row);
      } catch {
        if (input.category !== undefined) denied.push("category");
        if (input.related !== undefined) denied.push("related");
      }
    }
    if (denied.length) throw new ApiError("FORBIDDEN", "You don't have permission to change these fields.", { reason: "missing_permission", fields: denied });
    if (locked.version !== input.version) throw conflict("stale_version", "This ticket changed since you opened it. Reload and try again.", { currentVersion: locked.version });
    if (locked.status === "closed") throw conflict("invalid_state_transition", "A closed ticket can't be edited.", { entity: "ticket", currentStatus: "closed", attemptedAction: "update" });

    const fresh = await t.tx.ticket.findUniqueOrThrow({ where: { id: row.id } });
    const data: Prisma.TicketUpdateManyMutationInput & Record<string, unknown> = {};
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    if (input.priority !== undefined && input.priority !== fresh.priority) {
      const dues = rederivedDueDates(fresh, input.priority);
      Object.assign(data, { priority: input.priority, ...dues, slaAtRiskAt: null, slaBreachedAt: null });
      Object.assign(before, { priority: fresh.priority, firstResponseDue: fresh.firstResponseDue?.toISOString() ?? null, resolutionDue: fresh.resolutionDue?.toISOString() ?? null });
      Object.assign(after, { priority: input.priority, firstResponseDue: dues.firstResponseDue.toISOString(), resolutionDue: dues.resolutionDue.toISOString() });
    }
    if (input.category !== undefined && input.category !== ticketCategoryOf(fresh.category)) {
      data.category = input.category;
      before.category = fresh.category;
      after.category = input.category;
    }
    let linkedLabel: string | null | undefined;
    if (input.related !== undefined) {
      // T5-28 (review R7): as TKT-03, a ticket of a company links only that company's records (else 422 unavailable).
      const company = fresh.companyKind ? { buyerCompanyId: fresh.buyerCompanyId, supplierCompanyId: fresh.supplierCompanyId } : null;
      const relatedId = input.related ? await resolveRelated(t.tx, input.related, company) : null;
      const type = input.related?.type ?? null;
      if (relatedId !== fresh.relatedId || type !== fresh.relatedType) {
        Object.assign(data, { relatedType: type, relatedId });
        before.related = fresh.relatedType ? { type: fresh.relatedType, id: fresh.relatedId } : null;
        after.related = input.related ? { type, id: input.related.id.trim().toUpperCase() } : null;
        linkedLabel = input.related ? input.related.id.trim().toUpperCase() : null;
      }
    }
    if (Object.keys(after).length === 0) return detailIn(t, ctx, row.id);
    const { count } = await t.tx.ticket.updateMany({ where: { id: row.id, version: locked.version }, data: { ...data, version: { increment: 1 } } as never });
    if (count !== 1) throw concurrentUpdate();
    locked.version += 1;
    await audit(t.tx, { actor: caller.audit, action: "ticket.updated", entityType: "Ticket", entityId: row.id, entityPublicId: row.publicId, before, after, meta });
    if ("priority" in after)
      await writeTicketEvent(t, { ticketId: row.id, kind: "priority_changed", party: caller.party, visibility: "staff", metadata: { priority: after.priority, from: before.priority } });
    if (linkedLabel !== undefined) await writeTicketEvent(t, { ticketId: row.id, kind: "linked", party: caller.party, visibility: "staff", metadata: { linkedId: linkedLabel } });
    return detailIn(t, ctx, row.id);
  });
}

// ---- TKT-06 ---------------------------------------------------------------------------------------------------------

/** One ticket assignment inside a transaction (TKT-06, TKT-13). Returns false for the same-assignee no-op. */
async function assignLocked(t: TradeContext, ctx: SessionContext, row: TicketRow, locked: LockedTicket, assigneeId: string, meta: RequestMeta): Promise<boolean> {
  const caller = staffCaller(ctx, "support.tickets.manage", meta);
  if (locked.status === "resolved" || locked.status === "closed") throw new InvalidTransitionError("ticket", locked.status, "assigned", "assign");
  const assignee = await assertAssignable(t.tx, assigneeId, locked.category);
  if (locked.assigneeId === assignee.id) return false;
  const previous = locked.assigneeId;
  if (locked.status === "open") {
    await moveTicket(t, locked, { to: "assigned", action: "assign", caller, data: { assigneeId: assignee.id }, before: { assigneeId: previous }, after: { assigneeId: assignee.id } });
  } else {
    assertWriteAllowed(caller);
    const { count } = await t.tx.ticket.updateMany({
      where: { id: row.id, status: locked.status, version: locked.version },
      data: { assigneeId: assignee.id, version: { increment: 1 } },
    });
    if (count !== 1) throw concurrentUpdate();
    locked.version += 1;
    locked.assigneeId = assignee.id;
    await audit(t.tx, {
      actor: caller.audit,
      action: "ticket.assigned",
      entityType: "Ticket",
      entityId: row.id,
      entityPublicId: row.publicId,
      before: { status: locked.status, assigneeId: previous },
      after: { status: locked.status, assigneeId: assignee.id },
      metadata: { reassignment: true },
      meta,
    });
  }
  await writeTicketEvent(t, { ticketId: row.id, kind: "assigned", party: caller.party, metadata: { assigneeName: assignee.name } });
  notifyTicketAssignee(t, noticeTarget(locked), "assigned", ctx.user.id);
  return true;
}

export async function assignSupportTicket(ctx: SessionContext, publicId: string, input: { assigneeId: string }, meta: RequestMeta) {
  assertWriteAllowed(ctx);
  return supportTx(async (t) => {
    const { row, locked } = await lockReadable(t, ctx, publicId);
    assertManage(ctx, row);
    await assignLocked(t, ctx, row, locked, input.assigneeId, meta);
    return detailIn(t, ctx, row.id);
  });
}

// ---- TKT-07 ---------------------------------------------------------------------------------------------------------

const STATUS_ACTION: Record<TicketStatusChangeInput["to"], string> = {
  pending: "set_pending",
  assigned: "resume",
  resolved: "resolve",
  closed: "close",
};

async function changeStatusLocked(t: TradeContext, ctx: SessionContext, row: TicketRow, locked: LockedTicket, input: TicketStatusChangeInput, meta: RequestMeta) {
  const key = input.to === "closed" ? "support.tickets.manage" : "support.tickets.work";
  if (input.to === "closed") assertManage(ctx, row);
  else assertWork(ctx, row);
  const data: Record<string, unknown> = {};
  if (input.to === "resolved") {
    const issues = [];
    if (!input.resolutionType) issues.push({ path: "resolutionType", code: "required", message: "Choose a resolution type." });
    if (!input.resolutionSummary) issues.push({ path: "resolutionSummary", code: "required", message: "Write a resolution summary." });
    if (issues.length) throw validationFailed(issues);
    Object.assign(data, { resolutionType: input.resolutionType, resolutionSummary: input.resolutionSummary });
  }
  const caller = staffCaller(ctx, key, meta);
  await moveTicket(t, locked, {
    to: input.to,
    action: STATUS_ACTION[input.to],
    caller,
    data,
    after: input.to === "resolved" ? { resolutionType: input.resolutionType, resolutionSummary: input.resolutionSummary } : undefined,
    metadata: input.note ? { note: input.note } : undefined,
    note: input.note ?? null,
  });
  notifyTicketRequester(t, noticeTarget(locked), "status");
  notifyTicketAssignee(t, noticeTarget(locked), "status", ctx.user.id);
}

export async function changeSupportTicketStatus(ctx: SessionContext, publicId: string, input: TicketStatusChangeInput, meta: RequestMeta) {
  assertWriteAllowed(ctx);
  return supportTx(async (t) => {
    const { row, locked } = await lockReadable(t, ctx, publicId);
    await changeStatusLocked(t, ctx, row, locked, input, meta);
    return detailIn(t, ctx, row.id);
  });
}

// ---- TKT-08 / TKT-09 ------------------------------------------------------------------------------------------------

const messageInclude = { sender: { select: { id: true, name: true } } } as const;

export async function listSupportTicketMessages(ctx: SessionContext, publicId: string, q: { cursor?: string; limit: number }) {
  const tk = await readableTicket(db(), ctx, publicId);
  // Scope §5 M9: a ticket merged into this one contributes its messages, but only the merged tickets the caller may
  // read itself (T5-28 security S5: a scoped staff member never reads another category's thread through a merge).
  const mergedRows = await db().ticket.findMany({ where: { mergedIntoId: tk.id }, select: { id: true, publicId: true, requesterId: true, category: true } });
  const merged = [];
  for (const m of mergedRows) if ((await ticketReadVia(db(), ctx, m)) === "staff") merged.push(m);
  const sources = new Map(merged.map((m) => [m.id, m.publicId] as [string, string]));
  const requesters = new Map<string, string>([[tk.id, tk.requesterId], ...merged.map((m) => [m.id, m.requesterId] as [string, string])]);
  const offset = readOffset(q.cursor);
  const rows = await db().ticketMessage.findMany({
    where: { ticketId: { in: [...requesters.keys()] } },
    include: messageInclude,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    skip: offset,
    take: q.limit + 1,
  });
  const page = rows.slice(0, q.limit);
  return { items: await messageDtos(db(), page, requesters, sources), nextCursor: rows.length > q.limit ? offsetCursor(offset + q.limit) : null };
}

export async function postSupportTicketMessage(ctx: SessionContext, publicId: string, input: SupportTicketMessageCreateInput, meta: RequestMeta) {
  const caller = staffCaller(ctx, "support.tickets.work", meta);
  assertWriteAllowed(caller);
  return supportTx(async (t) => {
    const { row, locked } = await lockReadable(t, ctx, publicId);
    assertWork(ctx, row);
    if (locked.status === "closed")
      throw conflict("invalid_state_transition", "This ticket is closed. Reopen it to reply.", { entity: "ticket", currentStatus: "closed", attemptedAction: "reply" });
    const internal = input.internal === true;
    const files = await claimTicketAttachments(t.tx, ctx.user.id, input.attachmentUploadIds, row.id);
    const msg = await t.tx.ticketMessage.create({
      data: { ticketId: row.id, senderId: ctx.user.id, body: input.body, isInternal: internal, attachmentFileIds: files, createdAt: t.at },
      include: messageInclude,
    });
    const firstResponse = !internal && locked.firstRespondedAt === null && ctx.user.id !== row.requesterId;
    await t.tx.ticket.update({ where: { id: row.id }, data: { updatedAt: t.at, ...(firstResponse ? { firstRespondedAt: t.at } : {}) } });
    await audit(t.tx, {
      actor: caller.audit,
      action: "ticket_message.created",
      entityType: "TicketMessage",
      entityId: msg.id,
      entityPublicId: row.publicId,
      after: { ticketId: row.publicId, author: "agent", internal, attachments: files.length, ...(firstResponse ? { firstResponse: true } : {}) },
      metadata: { internal },
      meta,
    });
    if (internal) await writeTicketEvent(t, { ticketId: row.id, kind: "internal_note", party: caller.party, note: input.body, metadata: { messageId: msg.id } });
    else {
      await writeTicketEvent(t, { ticketId: row.id, kind: "replied", party: caller.party, metadata: { messageId: msg.id, ...(firstResponse ? { firstResponse: true } : {}) } });
      // BR-NOT-13: the requester hears about a reply; internal notes notify nobody (BR-TKT-08).
      notifyTicketRequester(t, noticeTarget(locked), "reply");
    }
    const [dto] = await messageDtos(t.tx, [msg], new Map([[row.id, row.requesterId]]));
    return dto!;
  });
}

// ---- TKT-10 ---------------------------------------------------------------------------------------------------------

export async function escalateSupportTicket(ctx: SessionContext, publicId: string, input: TicketEscalateRequestInput, meta: RequestMeta) {
  const caller = staffCaller(ctx, "support.tickets.work", meta);
  assertWriteAllowed(caller);
  return supportTx(async (t) => {
    const { row, locked } = await lockReadable(t, ctx, publicId);
    assertWork(ctx, row);
    if (!(OPEN_STATUSES as string[]).includes(locked.status))
      throw conflict("invalid_state_transition", "Only an open ticket can be escalated.", { entity: "ticket", currentStatus: locked.status, attemptedAction: "escalate" });
    const dup = await t.tx.ticketEscalation.count({ where: { ticketId: row.id, targetTeam: input.targetTeam, status: "open" } });
    if (dup > 0) throw conflict("already_exists", "This ticket already has an open escalation to that team.");
    const e = await t.tx.ticketEscalation.create({
      data: { ticketId: row.id, targetTeam: input.targetTeam, reason: input.reason, createdById: ctx.user.id, createdAt: t.at },
      select: escalationSelect,
    });
    await audit(t.tx, {
      actor: caller.audit,
      action: "ticket.escalated",
      entityType: "Ticket",
      entityId: row.id,
      entityPublicId: row.publicId,
      after: { escalationId: e.id, targetTeam: input.targetTeam, reason: input.reason, status: "open" },
      metadata: { escalationId: e.id, targetTeam: input.targetTeam },
      meta,
    });
    await writeTicketEvent(t, { ticketId: row.id, kind: "escalated", party: caller.party, note: input.reason, metadata: { target: input.targetTeam, escalationId: e.id } });
    // B-96 (BR-TKT-19 proposed): dropped at flush while FF_ESCALATION_ROUTING is off.
    notifyTicketEscalated(t, { publicId: row.publicId }, [input.targetTeam], input.reason, input.targetTeam);
    return escalationDto(ctx, e);
  });
}

// ---- TKT-11 ---------------------------------------------------------------------------------------------------------

async function mergeIn(t: TradeContext, ctx: SessionContext, sourceId: string, targetPublicId: string, note: string | undefined, meta: RequestMeta) {
  const caller = staffCaller(ctx, "support.tickets.manage", meta);
  const target = await t.tx.ticket.findUnique({ where: { publicId: targetPublicId }, select: { id: true, requesterId: true, category: true } });
  // T5-28 (security S5): the merge target must be a ticket the caller may read (out of scope → 404, as TKT-03).
  if (!target || (await ticketReadVia(t.tx, ctx, target)) !== "staff") throw notFound("Ticket");
  const locked = await lockTickets(t, [sourceId, target.id]);
  const source = locked.find((x) => x.id === sourceId);
  const into = locked.find((x) => x.id === target.id) ?? source;
  if (!source || !into) throw notFound("Ticket");
  await mergeTicket(t, source, into, caller, { note: note ?? null });
  notifyTicketRequester(t, noticeTarget(source), "status");
}

export async function mergeSupportTicket(ctx: SessionContext, publicId: string, input: TicketMergeRequestInput, meta: RequestMeta) {
  assertWriteAllowed(ctx);
  return supportTx(async (t) => {
    const row = await readableTicket(t.tx, ctx, publicId);
    assertManage(ctx, row);
    await mergeIn(t, ctx, row.id, input.targetTicketId, input.note, meta);
    return detailIn(t, ctx, row.id);
  });
}

// ---- TKT-12 ---------------------------------------------------------------------------------------------------------

export async function reopenSupportTicket(ctx: SessionContext, publicId: string, input: TicketReopenRequestInput, meta: RequestMeta) {
  const caller = staffCaller(ctx, "support.tickets.manage", meta);
  assertWriteAllowed(caller);
  return supportTx(async (t) => {
    const { row, locked } = await lockReadable(t, ctx, publicId);
    assertManage(ctx, row);
    if (locked.mergedIntoId !== null)
      throw conflict("invalid_state_transition", "A merged ticket can't be reopened.", { entity: "ticket", currentStatus: locked.status, attemptedAction: "reopen" });
    const fresh = await t.tx.ticket.findUniqueOrThrow({ where: { id: row.id } });
    const expired = locked.status === "closed" && (!fresh.closedAt || t.at.getTime() - fresh.closedAt.getTime() > SUPPORT_REOPEN_WINDOW_DAYS * DAY_MS);
    if (!expired) {
      const assigneeId = locked.assigneeId ?? ctx.user.id;
      await moveTicket(t, locked, {
        to: "assigned",
        action: "reopen",
        caller,
        data: { assigneeId },
        before: { assigneeId: locked.assigneeId },
        after: { assigneeId, reopenedCount: fresh.reopenedCount + 1 },
        metadata: input.reason ? { reason: input.reason } : undefined,
        note: input.reason ?? null,
      });
      notifyTicketRequester(t, noticeTarget(locked), "status");
      notifyTicketAssignee(t, noticeTarget(locked), "status", ctx.user.id);
      return { status: 200, body: await detailIn(t, ctx, row.id) };
    }
    // BR-TKT-06: closed more than 30 days ago → a new linked ticket (Open, same requester, category, related; SLA from now).
    const linked = await t.tx.ticket.create({
      data: {
        requesterId: fresh.requesterId,
        companyKind: fresh.companyKind,
        buyerCompanyId: fresh.buyerCompanyId,
        supplierCompanyId: fresh.supplierCompanyId,
        channel: fresh.channel,
        category: ticketCategoryOf(fresh.category),
        priority: fresh.priority,
        status: "open",
        subject: fresh.subject,
        description: fresh.description,
        relatedType: fresh.relatedType,
        relatedId: fresh.relatedId,
        linkedTicketId: fresh.id,
        ...slaDueDates(fresh.priority, t.at),
        createdAt: t.at,
      },
    });
    await audit(t.tx, {
      actor: caller.audit,
      action: "ticket.created",
      entityType: "Ticket",
      entityId: linked.id,
      entityPublicId: linked.publicId,
      after: { status: "open", category: linked.category, priority: linked.priority, channel: linked.channel, linkedTicketId: fresh.publicId },
      metadata: { linkedFrom: fresh.publicId, ...(input.reason ? { reason: input.reason } : {}) },
      meta,
    });
    await writeTicketEvent(t, { ticketId: linked.id, kind: "status_changed", fromStatus: null, toStatus: "open", party: caller.party, metadata: { linkedFrom: fresh.publicId } });
    await writeTicketEvent(t, { ticketId: linked.id, kind: "linked", party: caller.party, metadata: { linkedId: fresh.publicId } });
    await writeTicketEvent(t, { ticketId: fresh.id, kind: "linked", party: caller.party, note: input.reason ?? null, metadata: { linkedId: linked.publicId } });
    notifyTicketRequester(t, { publicId: linked.publicId, subject: linked.subject, status: "open", requesterId: linked.requesterId, companyKind: linked.companyKind, assigneeId: null }, "status");
    return { status: 201, body: await detailIn(t, ctx, linked.id) };
  });
}

// ---- TKT-13 ---------------------------------------------------------------------------------------------------------

export async function bulkSupportTickets(ctx: SessionContext, input: TicketBulkRequestInput, meta: RequestMeta): Promise<TicketBulkResult> {
  const missing =
    input.action === "assign" && !input.assigneeId
      ? "assigneeId"
      : input.action === "set_priority" && !input.priority
        ? "priority"
        : input.action === "merge" && !input.targetTicketId
          ? "targetTicketId"
          : null;
  if (missing) throw validationFailed([{ path: missing, code: "required", message: `${missing} is required for ${input.action}.` }]);
  assertWriteAllowed(ctx);
  const results: TicketBulkResult["results"] = [];
  for (const ticketId of input.ticketIds) {
    try {
      await supportTx(async (t) => {
        if (input.action === "merge") {
          // Merge locks source and target together, in ascending id (ADR-011 item 1).
          const src = await readableTicket(t.tx, ctx, ticketId);
          assertManage(ctx, src);
          await mergeIn(t, ctx, src.id, input.targetTicketId!, input.note, meta);
          return;
        }
        const { row, locked } = await lockReadable(t, ctx, ticketId);
        assertManage(ctx, row);
        if (input.action === "assign") {
          await assignLocked(t, ctx, row, locked, input.assigneeId!, meta);
        } else if (input.action === "close") {
          await changeStatusLocked(t, ctx, row, locked, { to: "closed", ...(input.note ? { note: input.note } : {}) }, meta);
        } else {
          await setPriorityLocked(t, ctx, row, locked, input.priority!, meta);
        }
      });
      results.push({ ticketId, ok: true, error: null });
    } catch (err) {
      const e = toApiError(err);
      if (e.code === "INTERNAL_ERROR") console.error("[support bulk]", ticketId, err);
      results.push({ ticketId, ok: false, error: { code: e.code, reason: (e.details?.reason as string | undefined) ?? null } });
    }
  }
  return { results };
}

/** TKT-13 `set_priority`: the TKT-05 priority rule on the current version. */
async function setPriorityLocked(t: TradeContext, ctx: SessionContext, row: TicketRow, locked: LockedTicket, priority: TicketPriority, meta: RequestMeta) {
  const caller = staffCaller(ctx, "support.tickets.manage", meta);
  assertWriteAllowed(caller);
  if (locked.status === "closed") throw conflict("invalid_state_transition", "A closed ticket can't be edited.", { entity: "ticket", currentStatus: "closed", attemptedAction: "update" });
  const fresh = await t.tx.ticket.findUniqueOrThrow({ where: { id: row.id } });
  if (fresh.priority === priority) return;
  const dues = rederivedDueDates(fresh, priority);
  const { count } = await t.tx.ticket.updateMany({
    where: { id: row.id, version: locked.version },
    data: { priority, ...dues, slaAtRiskAt: null, slaBreachedAt: null, version: { increment: 1 } },
  });
  if (count !== 1) throw concurrentUpdate();
  locked.version += 1;
  await audit(t.tx, {
    actor: caller.audit,
    action: "ticket.updated",
    entityType: "Ticket",
    entityId: row.id,
    entityPublicId: row.publicId,
    before: { priority: fresh.priority, resolutionDue: fresh.resolutionDue?.toISOString() ?? null },
    after: { priority, resolutionDue: dues.resolutionDue.toISOString() },
    metadata: { bulk: true },
    meta,
  });
  await writeTicketEvent(t, { ticketId: row.id, kind: "priority_changed", party: caller.party, visibility: "staff", metadata: { priority, from: fresh.priority } });
}
