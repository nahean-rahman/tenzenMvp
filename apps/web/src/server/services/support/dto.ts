// Support console DTOs (components/schemas SupportTicketSummary, SupportTicket, SupportTicketMessage, TicketEscalation,
// TicketEvent). Batch loaders keep list pages at a fixed number of queries. BR-TKT-11 / CTO D13: no payment,
// settlement or invoice amount ever appears here; a related order shows only its total (order commercial value, B-28),
// as the contract states for TKT-04.
import type { DbOrTx, Prisma } from "@tenzen/db";
import {
  can,
  type SupportTicket,
  type SupportTicketActions,
  type SupportTicketMessage,
  type SupportTicketSummary,
  type TicketEscalation,
  type TicketEvent,
  type TicketStatus,
} from "@tenzen/shared";
import type { SessionContext } from "../../session";
import { ticketCategoryOf } from "../tickets";
import { callerTeams, canManageTicket, canWorkTicket, staffTicketCategoryScope, ticketCategoryScopeWhere, ticketSlaDto } from "../ticket-state";
import { uploadContentPath } from "../uploads";
import { OPEN_STATUSES, type TicketRow } from "./common";

type Related = SupportTicketSummary["related"];

interface Lookups {
  users: Map<string, { id: string; name: string; email: string; status: string; isStaff: boolean }>;
  buyers: Map<string, { publicId: string; name: string; country: string }>;
  suppliers: Map<string, { publicId: string; name: string; country: string; verificationLevel: string; status: string }>;
  related: Map<string, Related>;
  openEscalations: Map<string, number>;
}

const RELATED_TYPES = new Set(["order", "shipment", "rfq", "inquiry"]);

export async function loadLookups(tx: DbOrTx, rows: readonly TicketRow[]): Promise<Lookups> {
  const userIds = [...new Set(rows.flatMap((r) => [r.requesterId, r.assigneeId]).filter((x): x is string => !!x))];
  const buyerIds = [...new Set(rows.map((r) => r.buyerCompanyId).filter((x): x is string => !!x))];
  const supplierIds = [...new Set(rows.map((r) => r.supplierCompanyId).filter((x): x is string => !!x))];
  const rel = (type: string) => [...new Set(rows.filter((r) => r.relatedType === type && r.relatedId).map((r) => r.relatedId!))];
  const [users, buyers, suppliers, orders, shipments, rfqs, inquiries, esc] = await Promise.all([
    userIds.length
      ? tx.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, email: true, status: true, staffRoles: { select: { role: true }, take: 1 } } })
      : [],
    buyerIds.length ? tx.buyerCompany.findMany({ where: { id: { in: buyerIds } }, select: { id: true, publicId: true, name: true, country: true } }) : [],
    supplierIds.length
      ? tx.supplierCompany.findMany({
          where: { id: { in: supplierIds } },
          select: { id: true, publicId: true, legalName: true, brandName: true, country: true, verificationLevel: true, status: true },
        })
      : [],
    rel("order").length ? tx.order.findMany({ where: { id: { in: rel("order") } }, select: { id: true, publicId: true, status: true, totalMinor: true, currency: true } }) : [],
    rel("shipment").length ? tx.shipment.findMany({ where: { id: { in: rel("shipment") } }, select: { id: true, publicId: true, status: true, trackingNumber: true } }) : [],
    rel("rfq").length ? tx.rfq.findMany({ where: { id: { in: rel("rfq") } }, select: { id: true, publicId: true, status: true, title: true } }) : [],
    rel("inquiry").length ? tx.inquiry.findMany({ where: { id: { in: rel("inquiry") } }, select: { id: true, publicId: true, status: true } }) : [],
    rows.length
      ? tx.ticketEscalation.groupBy({ by: ["ticketId"], where: { ticketId: { in: rows.map((r) => r.id) }, status: "open" }, _count: { _all: true } })
      : [],
  ]);
  const related = new Map<string, Related>();
  for (const o of orders)
    related.set(`order:${o.id}`, { type: "order", id: o.publicId, label: `Order ${o.publicId}`, status: o.status, amount: { amountMinor: Number(o.totalMinor), currency: o.currency as "USD" | "BDT" } });
  for (const s of shipments)
    related.set(`shipment:${s.id}`, { type: "shipment", id: s.publicId, label: s.trackingNumber ? `Shipment ${s.publicId} (${s.trackingNumber})` : `Shipment ${s.publicId}`, status: s.status });
  for (const q of rfqs) related.set(`rfq:${q.id}`, { type: "rfq", id: q.publicId, label: q.title, status: q.status });
  for (const i of inquiries) related.set(`inquiry:${i.id}`, { type: "inquiry", id: i.publicId, label: `Inquiry ${i.publicId}`, status: i.status });
  return {
    users: new Map(users.map((u) => [u.id, { id: u.id, name: u.name, email: u.email, status: u.status, isStaff: u.staffRoles.length > 0 }])),
    buyers: new Map(buyers.map((b) => [b.id, { publicId: b.publicId, name: b.name, country: b.country }])),
    suppliers: new Map(
      suppliers.map((s) => [s.id, { publicId: s.publicId, name: s.brandName || s.legalName, country: s.country, verificationLevel: s.verificationLevel, status: s.status }]),
    ),
    related,
    openEscalations: new Map(esc.map((e) => [e.ticketId, e._count._all])),
  };
}

function requesterKind(t: TicketRow, l: Lookups): "buyer" | "supplier" | "staff" | "user" {
  if (t.companyKind) return t.companyKind;
  return l.users.get(t.requesterId)?.isStaff ? "staff" : "user";
}

function companyOf(t: TicketRow, l: Lookups) {
  if (t.companyKind === "buyer" && t.buyerCompanyId) return l.buyers.get(t.buyerCompanyId) ?? null;
  if (t.companyKind === "supplier" && t.supplierCompanyId) return l.suppliers.get(t.supplierCompanyId) ?? null;
  return null;
}

export function staffRef(u: { id: string; name: string } | null | undefined) {
  return u ? { id: u.id, name: u.name, kind: "staff" as const } : null;
}

export function summaryDto(t: TicketRow, l: Lookups, at: Date): SupportTicketSummary {
  const assignee = t.assigneeId ? l.users.get(t.assigneeId) : undefined;
  return {
    id: t.publicId,
    subject: t.subject,
    requester: { name: l.users.get(t.requesterId)?.name ?? "Unknown user", kind: requesterKind(t, l), companyName: companyOf(t, l)?.name ?? null },
    category: ticketCategoryOf(t.category),
    priority: t.priority,
    status: t.status,
    channel: t.channel,
    assignee: assignee ? staffRef(assignee) : null,
    sla: ticketSlaDto(t, at),
    related: t.relatedType && t.relatedId && RELATED_TYPES.has(t.relatedType) ? (l.related.get(`${t.relatedType}:${t.relatedId}`) ?? null) : null,
    openEscalations: l.openEscalations.get(t.id) ?? 0,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  };
}

export async function summaryDtos(tx: DbOrTx, rows: readonly TicketRow[], at: Date): Promise<SupportTicketSummary[]> {
  const l = await loadLookups(tx, rows);
  return rows.map((r) => summaryDto(r, l, at));
}

// ---- Escalations ----------------------------------------------------------------------------------------------------

type EscalationRow = {
  id: string;
  targetTeam: TicketEscalation["targetTeam"];
  reason: string;
  status: "open" | "closed";
  createdAt: Date;
  closedAt: Date | null;
  closeNote: string | null;
  createdBy: { id: string; name: string } | null;
  closedBy: { id: string; name: string } | null;
  ticket: { publicId: string; subject: string; status: TicketStatus; priority: TicketEscalation["ticket"]["priority"]; category: string };
};

export const escalationSelect = {
  id: true,
  targetTeam: true,
  reason: true,
  status: true,
  createdAt: true,
  closedAt: true,
  closeNote: true,
  createdBy: { select: { id: true, name: true } },
  closedBy: { select: { id: true, name: true } },
  ticket: { select: { publicId: true, subject: true, status: true, priority: true, category: true } },
} as const;

/**
 * `canClose`: TKT-16 closes an open escalation for a caller with `support.tickets.work` who is on the target team or is
 * a Super Admin (the same rule `closeEscalation` enforces), so the UI offers Close only when the call would succeed.
 */
export function escalationDto(ctx: SessionContext, e: EscalationRow): TicketEscalation {
  const p = ctx.principal;
  const canClose =
    e.status === "open" && can(p, "support.tickets.work") && (p.staffRoles.includes("super_admin") || callerTeams(p).includes(e.targetTeam));
  return {
    id: e.id,
    ticket: { id: e.ticket.publicId, subject: e.ticket.subject, status: e.ticket.status, priority: e.ticket.priority, category: ticketCategoryOf(e.ticket.category) },
    targetTeam: e.targetTeam,
    reason: e.reason,
    status: e.status,
    createdBy: staffRef(e.createdBy),
    createdAt: e.createdAt.toISOString(),
    closedAt: e.closedAt?.toISOString() ?? null,
    closedBy: staffRef(e.closedBy),
    closeNote: e.closeNote,
    canClose,
  };
}

// ---- Detail ---------------------------------------------------------------------------------------------------------

export function ticketActions(ctx: SessionContext, t: TicketRow): SupportTicketActions {
  const work = canWorkTicket(ctx, t);
  const manage = canManageTicket(ctx, t);
  const live = (OPEN_STATUSES as string[]).includes(t.status);
  return {
    assign: manage && live,
    unassign: manage && t.status === "assigned",
    setPending: work && t.status === "assigned",
    resume: work && t.status === "pending",
    resolve: work && (t.status === "assigned" || t.status === "pending"),
    close: manage && live,
    reopen: manage && (t.status === "resolved" || t.status === "closed") && t.mergedIntoId === null,
    merge: manage && live,
    escalate: work && live,
    reply: work && t.status !== "closed",
    changePriority: manage && t.status !== "closed",
    changeCategory: work && t.status !== "closed",
  };
}

function eventActor(e: { actorKind: string; actor: { id: string; name: string } | null }) {
  if (e.actorKind === "system" || !e.actor) return { id: null, name: "Tenzen.shop", kind: "system" as const };
  return { id: e.actor.id, name: e.actor.name, kind: e.actorKind === "staff" ? ("staff" as const) : ("user" as const), role: e.actorKind };
}

/**
 * Security S-12: the requester's previous tickets are limited to what the caller could list (TKT-02 scope,
 * `supportScopeSql`): their category scope, widened by escalations to their teams. Unscoped readers see all.
 */
async function previousTicketsScope(tx: DbOrTx, ctx: SessionContext): Promise<Prisma.TicketWhereInput> {
  const scope = staffTicketCategoryScope(ctx.principal);
  if (scope === null) return {};
  const byCategory = await ticketCategoryScopeWhere(tx, scope);
  const teams = callerTeams(ctx.principal);
  if (!teams.length) return byCategory;
  return { OR: [byCategory, { escalations: { some: { targetTeam: { in: teams } } } }] };
}

export async function ticketDetailDto(tx: DbOrTx, ctx: SessionContext, t: TicketRow, at: Date): Promise<SupportTicket> {
  const l = await loadLookups(tx, [t]);
  const previousScope = await previousTicketsScope(tx, ctx);
  const [requester, merged, linked, previous, escalations, events] = await Promise.all([
    tx.user.findUniqueOrThrow({ where: { id: t.requesterId }, select: { id: true, name: true, email: true, status: true } }),
    tx.ticket.findMany({ where: { mergedIntoId: t.id }, select: { publicId: true }, orderBy: { createdAt: "asc" } }),
    t.linkedTicketId ? tx.ticket.findUnique({ where: { id: t.linkedTicketId }, select: { publicId: true } }) : null,
    tx.ticket.findMany({
      where: { AND: [{ requesterId: t.requesterId, id: { not: t.id } }, previousScope] },
      select: { publicId: true, subject: true, status: true, createdAt: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 10,
    }),
    tx.ticketEscalation.findMany({ where: { ticketId: t.id }, select: escalationSelect, orderBy: [{ createdAt: "desc" }, { id: "desc" }] }),
    tx.ticketEvent.findMany({
      where: { ticketId: t.id },
      include: { actor: { select: { id: true, name: true } } },
      orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
    }),
  ]);
  const mergedInto = t.mergedIntoId ? await tx.ticket.findUnique({ where: { id: t.mergedIntoId }, select: { publicId: true } }) : null;
  const company = companyOf(t, l);
  const timeline: TicketEvent[] = events.map((e) => ({
    id: e.id,
    kind: e.kind,
    fromStatus: e.fromStatus,
    toStatus: e.toStatus,
    actor: eventActor(e),
    note: e.note,
    metadata: (e.metadata ?? {}) as Record<string, unknown>,
    visibility: e.visibility,
    occurredAt: e.occurredAt.toISOString(),
  }));
  return {
    ...summaryDto(t, l, at),
    description: t.description,
    requesterDetail: {
      userId: requester.id,
      name: requester.name,
      email: requester.email,
      kind: requesterKind(t, l),
      accountStatus: requester.status,
      company: company
        ? {
            id: company.publicId,
            name: company.name,
            country: company.country,
            verificationLevel: "verificationLevel" in company ? (company.verificationLevel as never) : null,
            status: "status" in company ? String(company.status) : null,
          }
        : null,
    },
    resolution:
      t.resolutionType && t.resolutionSummary && t.resolvedAt
        ? { type: t.resolutionType, summary: t.resolutionSummary, at: t.resolvedAt.toISOString() }
        : t.resolutionType && t.resolutionSummary && t.closedAt
          ? { type: t.resolutionType, summary: t.resolutionSummary, at: t.closedAt.toISOString() }
          : null,
    mergedInto: mergedInto?.publicId ?? null,
    mergedTicketIds: merged.map((m) => m.publicId),
    linkedTicket: linked?.publicId ?? null,
    previousTickets: previous.map((p) => ({ id: p.publicId, subject: p.subject, status: p.status, createdAt: p.createdAt.toISOString() })),
    escalations: escalations.map((e) => escalationDto(ctx, e as EscalationRow)),
    timeline,
    actions: ticketActions(ctx, t),
    version: t.version,
  };
}

// ---- Messages -------------------------------------------------------------------------------------------------------

type MessageRow = {
  id: string;
  ticketId: string;
  senderId: string | null;
  body: string;
  isInternal: boolean;
  attachmentFileIds: string[];
  createdAt: Date;
  sender: { id: string; name: string } | null;
};

/**
 * `requesters`: ticket id → requester id (a merged ticket's messages name its own requester). `sources`: merged ticket
 * id → its public id, for `sourceTicketId` (TKT-08); the ticket's own messages are absent and answer null.
 */
export async function messageDtos(
  tx: DbOrTx,
  messages: readonly MessageRow[],
  requesters: Map<string, string>,
  sources: ReadonlyMap<string, string> = new Map(),
): Promise<SupportTicketMessage[]> {
  const fileIds = [...new Set(messages.flatMap((m) => m.attachmentFileIds))];
  const files = fileIds.length
    ? await tx.fileObject.findMany({ where: { id: { in: fileIds }, deletedAt: null }, select: { id: true, originalName: true, sizeBytes: true } })
    : [];
  const byId = new Map(files.map((f) => [f.id, f]));
  return messages.map((m) => ({
    id: m.id,
    body: m.body,
    author:
      m.senderId === null
        ? { kind: "system" as const, name: "Tenzen.shop", userId: null }
        : m.senderId === requesters.get(m.ticketId)
          ? { kind: "requester" as const, name: m.sender?.name ?? "Requester", userId: m.senderId }
          : { kind: "agent" as const, name: m.sender?.name ?? "Tenzen Support", userId: m.senderId },
    internal: m.isInternal,
    attachments: m.attachmentFileIds
      .map((id) => byId.get(id))
      .filter((f): f is NonNullable<typeof f> => !!f)
      .map((f) => ({ uploadId: f.id, fileName: f.originalName ?? "file", sizeBytes: f.sizeBytes, contentUrl: uploadContentPath(f.id) })),
    sourceTicketId: sources.get(m.ticketId) ?? null,
    createdAt: m.createdAt.toISOString(),
  }));
}
