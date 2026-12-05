// Requester tickets RTKT-01..04 (WF-030 `/buyer/support`, WF-055 `/supplier/support`) and the Contact Us form CONT-01
// (proposed, FF_CONTACT_FORM_TICKETS; the route answers 404 while it is off).
// - Ownership SELF: ticket.requester_id = caller; another user's ticket is 404 (BR-TKT-13 default B-30: the requester
//   sees only their own tickets). Staff-only accounts are not requesters (no `support.tickets.own`, 403 in the route).
// - Creation (BR-TKT-01): `Open`, channel `web` (CTO decision D6, BR-TKT-17 proposed), priority Medium (B-30 default),
//   SLA due times from BR-TKT-02 on the B-30 calendar. The description is also the first requester message, which
//   carries the attachments (BR-FILE-03 ticket attachments).
// - Replies (WORKFLOWS §Support ticket): pending → assigned (resume, B-30), resolved → assigned (BR-TKT-05), closed is
//   read-only while FF_TICKET_CUSTOMER_REOPEN is off (409); with it on, BR-TKT-18 / BR-TKT-06 apply. Since M5 (T5-11,
//   ADR-011 item 1) every status change goes through the ticket state service (`moveTicket`: machine row and actor,
//   status-guarded update, audit row and `ticket_events` row in one transaction; the SLA pause is pushed on the B-30
//   calendar); the assignee and Support are notified (BR-NOT-13). Internal notes are never returned (BR-TKT-08).
// - Timeline (CTO D9): creation writes `status_changed` (null → open), a reply writes `replied`.
// - WF-084 auto-reply (D-10, FF_SUPPORT_SETTINGS; settings SSET-04): sent after commit through the sandboxed adapter.
import { Prisma, type DbOrTx } from "@tenzen/db";
import {
  can,
  type TICKET_CATEGORIES,
  type ContactRequestCreateInput,
  type MyTicketCreateInput,
  type MyTicketReplyInput,
  type TicketStatus,
} from "@tenzen/shared";
import { actorOf, audit, type RequestMeta } from "../audit";
import { primaryBaseUrl } from "../base-url";
import { now } from "../clock";
import { db } from "../db";
import { notificationEmail, sendEmail } from "../email";
import { getFlags } from "../flags";
import { conflict, notFound, validationFailed } from "../http/errors";
import { assertWriteAllowed } from "../http/write-gate";
import { dispatchNotification, type PendingNotificationEmail } from "../notify/registry";
import type { SessionContext } from "../session";
import type { OrderCaller, OrderParty } from "./order-state/events";
import { offsetCursor, readOffset } from "./paging";
import { lockTickets, moveTicket, writeTicketEvent } from "./ticket-state";
import { slaDueDates } from "./ticket-sla";
import { runTradeTransaction } from "./trade-state";
import { uploadContentPath } from "./uploads";

/** Attachment owner type on file_objects (UPL-05 reads it). */
export const TICKET_ATTACH_TYPE = "Ticket";
/** BR-TKT-06 / BR-TKT-18 reopen window after closing. */
export const REOPEN_WINDOW_DAYS = 30;
const DAY_MS = 86_400_000;

type TicketRow = Prisma.TicketGetPayload<object>;
type MessageRow = Prisma.TicketMessageGetPayload<{ include: { sender: { select: { id: true; name: true } } } }>;
type TicketCategoryValue = (typeof TICKET_CATEGORIES)[number];

// ---- Category labels → TicketCategory ------------------------------------------------------------------------------

const CATEGORY_ALIASES: Record<string, TicketCategoryValue> = {
  account: "account_login",
  account_login: "account_login",
  account_and_login: "account_login",
  verification: "verification",
  product_listing: "product_listing",
  product: "product_listing",
  inquiry_rfq: "inquiry_rfq",
  inquiry: "inquiry_rfq",
  rfq: "inquiry_rfq",
  quotation: "quotation",
  order: "order",
  shipment: "shipment",
  payment: "payment_settlement",
  payment_settlement: "payment_settlement",
  payment_and_settlement: "payment_settlement",
  dispute: "dispute_related",
  dispute_related: "dispute_related",
  technical_issue: "technical_issue",
  technical: "technical_issue",
  feedback: "feedback",
  other: "other",
};

/** Stored categories are TicketCategory values; older rows hold the spec 07 labels ("Payment & settlement"). */
export function ticketCategoryOf(stored: string): TicketCategoryValue {
  const key = stored
    .trim()
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return CATEGORY_ALIASES[key] ?? "other";
}

/** SQL mirror of the `ticketCategoryOf` alias key (trim + lower case, `&` → `and`, non-alphanumeric runs → `_`). */
const CATEGORY_KEY_SQL = Prisma.raw(
  String.raw`regexp_replace(regexp_replace(replace(lower(category), '&', 'and'), '[^a-z0-9]+', '_', 'g'), '^_+|_+$', '', 'g')`,
);

/**
 * `ticketCategoryOf(category)` is one of `values` (TKT-02 `category=` filter, escalation rules): display-case and
 * spec 07 label rows match their TicketCategory value; `other` also matches every unknown label (the DTO's fallback).
 */
export function ticketCategoryInSql(values: readonly string[]): Prisma.Sql {
  const wanted = new Set(values);
  const keys = Object.entries(CATEGORY_ALIASES)
    .filter(([, v]) => wanted.has(v))
    .map(([k]) => k);
  const parts: Prisma.Sql[] = [];
  if (keys.length) parts.push(Prisma.sql`${CATEGORY_KEY_SQL} = ANY(${keys}::text[])`);
  if (wanted.has("other")) parts.push(Prisma.sql`NOT (${CATEGORY_KEY_SQL} = ANY(${Object.keys(CATEGORY_ALIASES)}::text[]))`);
  return parts.length ? Prisma.sql`(${Prisma.join(parts, " OR ")})` : Prisma.sql`FALSE`;
}

// ---- DTOs -------------------------------------------------------------------------------------------------------------

/** BR-TKT-06 link: `linked_ticket_id` (M5 S4); M2 rows stored it as related type `ticket`. */
const linkedIdOf = (t: TicketRow): string | null => t.linkedTicketId ?? (t.relatedType === "ticket" ? t.relatedId : null);

interface Lookups {
  orders: Map<string, string>;
  tickets: Map<string, string>;
  lastMessageAt: Map<string, Date>;
}

async function lookups(tx: DbOrTx, rows: TicketRow[]): Promise<Lookups> {
  const orderIds = rows.filter((t) => t.relatedType === "order" && t.relatedId).map((t) => t.relatedId!);
  const ticketIds = rows.map(linkedIdOf).filter((x): x is string => !!x);
  const [orders, tickets, last] = await Promise.all([
    orderIds.length ? tx.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, publicId: true } }) : [],
    ticketIds.length ? tx.ticket.findMany({ where: { id: { in: ticketIds } }, select: { id: true, publicId: true } }) : [],
    rows.length
      ? tx.ticketMessage.groupBy({
          by: ["ticketId"],
          where: { ticketId: { in: rows.map((r) => r.id) }, isInternal: false },
          _max: { createdAt: true },
        })
      : [],
  ]);
  return {
    orders: new Map(orders.map((o) => [o.id, o.publicId])),
    tickets: new Map(tickets.map((o) => [o.id, o.publicId])),
    lastMessageAt: new Map(last.filter((l) => l._max.createdAt).map((l) => [l.ticketId, l._max.createdAt!])),
  };
}

function summaryDto(t: TicketRow, l: Lookups) {
  return {
    id: t.publicId,
    subject: t.subject,
    category: ticketCategoryOf(t.category),
    status: t.status,
    workspace: t.companyKind,
    relatedOrderId: t.relatedType === "order" && t.relatedId ? (l.orders.get(t.relatedId) ?? null) : null,
    lastMessageAt: l.lastMessageAt.get(t.id)?.toISOString() ?? null,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  };
}

async function messageDtos(tx: DbOrTx, t: TicketRow, messages: MessageRow[]) {
  const fileIds = [...new Set(messages.flatMap((m) => m.attachmentFileIds))];
  const files = fileIds.length
    ? await tx.fileObject.findMany({
        where: { id: { in: fileIds }, deletedAt: null },
        select: { id: true, originalName: true, sizeBytes: true },
      })
    : [];
  const byId = new Map(files.map((f) => [f.id, f]));
  return messages.map((m) => ({
    id: m.id,
    body: m.body,
    author:
      m.senderId === t.requesterId
        ? { kind: "requester" as const, name: m.sender?.name ?? "You" }
        : m.senderId
          ? { kind: "agent" as const, name: m.sender?.name ?? "Tenzen Support" }
          : { kind: "system" as const, name: "Tenzen.shop" },
    attachments: m.attachmentFileIds
      .map((id) => byId.get(id))
      .filter((f): f is NonNullable<typeof f> => !!f)
      .map((f) => ({ uploadId: f.id, fileName: f.originalName ?? "file", sizeBytes: f.sizeBytes, contentUrl: uploadContentPath(f.id) })),
    createdAt: m.createdAt.toISOString(),
  }));
}

async function ticketDto(tx: DbOrTx, t: TicketRow, reopenFlag: boolean) {
  const messages = await tx.ticketMessage.findMany({
    // BR-TKT-08: internal notes never leave the server on the requester side.
    where: { ticketId: t.id, isInternal: false },
    include: { sender: { select: { id: true, name: true } } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const l = await lookups(tx, [t]);
  return {
    ...summaryDto(t, l),
    description: t.description,
    messages: await messageDtos(tx, t, messages),
    // B-64: Closed is read-only to the customer while FF_TICKET_CUSTOMER_REOPEN is off ("Create a new ticket").
    canReply: t.status !== "closed" || reopenFlag,
    linkedTicketId: linkedIdOf(t) ? (l.tickets.get(linkedIdOf(t)!) ?? null) : null,
    resolvedAt: t.resolvedAt?.toISOString() ?? null,
    closedAt: t.closedAt?.toISOString() ?? null,
  };
}

// ---- RTKT-01 ----------------------------------------------------------------------------------------------------------

export async function listMyTickets(
  ctx: SessionContext,
  q: { workspace?: "buyer" | "supplier"; status?: TicketStatus[]; cursor?: string; limit: number },
) {
  const offset = readOffset(q.cursor);
  const rows = await db().ticket.findMany({
    where: {
      requesterId: ctx.user.id,
      ...(q.workspace ? { companyKind: q.workspace } : {}),
      ...(q.status?.length ? { status: { in: q.status } } : {}),
    },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    skip: offset,
    take: q.limit + 1,
  });
  const page = rows.slice(0, q.limit);
  const l = await lookups(db(), page);
  return {
    items: page.map((t) => summaryDto(t, l)),
    nextCursor: rows.length > q.limit ? offsetCursor(offset + q.limit) : null,
  };
}

// ---- RTKT-02 ----------------------------------------------------------------------------------------------------------

/** The company the ticket is raised from: the active buyer/supplier workspace, else the caller's first membership. */
function requesterCompany(ctx: SessionContext) {
  const ws = ctx.activeWorkspace;
  const active =
    ws && (ws.kind === "buyer" || ws.kind === "supplier")
      ? ctx.memberships.find((m) => m.companyKind === ws.kind && m.companyPublicId === ws.companyId)
      : undefined;
  const m = active ?? ctx.memberships[0];
  if (!m) return { companyKind: null, buyerCompanyId: null, supplierCompanyId: null };
  return {
    companyKind: m.companyKind,
    buyerCompanyId: m.companyKind === "buyer" ? m.companyId : null,
    supplierCompanyId: m.companyKind === "supplier" ? m.companyId : null,
  };
}

/** BR-FILE-03: the caller's own, completed (`ready`), unattached `ticket_attachment` uploads; anything else is 422. */
async function claimAttachments(tx: DbOrTx, ctx: SessionContext, ids: string[] | undefined, ticketId: string): Promise<string[]> {
  const unique = [...new Set(ids ?? [])];
  if (unique.length === 0) return [];
  const r = await tx.fileObject.updateMany({
    where: {
      id: { in: unique },
      ownerId: ctx.user.id,
      purpose: "ticket_attachment",
      status: "ready",
      attachedId: null,
      deletedAt: null,
    },
    data: { attachedType: TICKET_ATTACH_TYPE, attachedId: ticketId, status: "attached" },
  });
  if (r.count !== unique.length) {
    throw validationFailed([
      { path: "attachmentUploadIds", code: "invalid_upload", message: "Upload the file again and attach the new upload." },
    ]);
  }
  return unique;
}

/** `relatedOrderId` must name an order the caller may read on its company (buyer or supplier side). */
async function readableOrderId(ctx: SessionContext, publicId: string | undefined): Promise<string | null> {
  if (!publicId) return null;
  const o = await db().order.findUnique({ where: { publicId }, select: { id: true, buyerCompanyId: true, supplierId: true } });
  const readable =
    !!o &&
    (can(ctx.principal, "buyer.orders.view", { buyerCompanyId: o.buyerCompanyId }) ||
      can(ctx.principal, "supplier.orders.view", { supplierCompanyId: o.supplierId }));
  if (!readable) {
    throw validationFailed([{ path: "relatedOrderId", code: "unavailable", message: "Choose one of your orders." }]);
  }
  return o.id;
}

/** The requester's timeline party: the buyer or supplier side of the ticket (a requester without a company is shown on the buyer side, as RTKT links do). */
function requesterParty(ctx: SessionContext, t: { companyKind: "buyer" | "supplier" | null; buyerCompanyId: string | null; supplierCompanyId: string | null }): OrderParty {
  if (t.companyKind === "buyer" && t.buyerCompanyId) return { kind: "buyer", userId: ctx.user.id, companyId: t.buyerCompanyId };
  if (t.companyKind === "supplier" && t.supplierCompanyId) return { kind: "supplier", userId: ctx.user.id, companyId: t.supplierCompanyId };
  return { kind: "buyer", userId: ctx.user.id, companyId: null };
}

/**
 * The state-service caller for a requester-driven move. `by` is the machine actor: `system` for the B-30 resume and the
 * BR-TKT-05 customer reply (scope §5 M8, the machine lists those rows for `system`), `support.tickets.own` for the
 * BR-TKT-18 reopen. The audit row names the requester (with `metadata.trigger`, reviewer R-11).
 */
function requesterCaller(ctx: SessionContext, t: Parameters<typeof requesterParty>[1], by: string, meta: RequestMeta): OrderCaller {
  return {
    by,
    audit: actorOf(ctx, t.companyKind ?? undefined),
    party: requesterParty(ctx, t),
    meta,
    impersonation: ctx.impersonation ?? undefined,
  };
}

/** WF-084 auto-reply (D-10, FF_SUPPORT_SETTINGS) to the requester of a new self-service ticket; failures are logged. */
async function sendAutoReply(ctx: SessionContext, ticket: { publicId: string; companyKind: "buyer" | "supplier" | null }): Promise<void> {
  try {
    const { loadSupportSettings } = await import("./support/settings");
    const s = await loadSupportSettings();
    if (!s.autoReply.enabled || !s.autoReply.subject || !s.autoReply.body) return;
    const base = primaryBaseUrl();
    const path = ticket.companyKind === "supplier" ? "/supplier/support" : "/buyer/support";
    await sendEmail({
      to: ctx.user.email,
      ...notificationEmail({ title: `${s.autoReply.subject} (${ticket.publicId})`, body: s.autoReply.body, url: `${base}${path}/${ticket.publicId}` }),
    });
  } catch (err) {
    console.error("[tickets] auto-reply not sent", err instanceof Error ? err.message : err);
  }
}

export async function createMyTicket(ctx: SessionContext, input: MyTicketCreateInput, meta: RequestMeta) {
  assertWriteAllowed(ctx); // ADR-011 item 10 layer 3 (T5-28 security S4)
  const relatedOrder = await readableOrderId(ctx, input.relatedOrderId);
  const flags = await getFlags();
  const company = requesterCompany(ctx);
  const dto = await runTradeTransaction(
    async (tt) => {
      const tx = tt.tx;
      const at = tt.at;
      const t = await tx.ticket.create({
        data: {
          requesterId: ctx.user.id,
          ...company,
          channel: "web",
          category: input.category,
          priority: "medium",
          status: "open",
          subject: input.subject,
          description: input.description,
          ...(relatedOrder ? { relatedType: "order", relatedId: relatedOrder } : {}),
          ...slaDueDates("medium", at),
          createdAt: at,
        },
      });
      const files = await claimAttachments(tx, ctx, input.attachmentUploadIds, t.id);
      await tx.ticketMessage.create({
        data: { ticketId: t.id, senderId: ctx.user.id, body: input.description, isInternal: false, attachmentFileIds: files, createdAt: at },
      });
      await audit(tx, {
        actor: actorOf(ctx, company.companyKind ?? undefined),
        action: "ticket.created",
        entityType: "Ticket",
        entityId: t.id,
        entityPublicId: t.publicId,
        after: {
          status: "open",
          category: input.category,
          priority: "medium",
          channel: "web",
          companyKind: company.companyKind,
          relatedOrderId: input.relatedOrderId ?? null,
          attachments: files.length,
          firstResponseDue: t.firstResponseDue?.toISOString() ?? null,
          resolutionDue: t.resolutionDue?.toISOString() ?? null,
        },
        meta,
      });
      await writeTicketEvent(tt, { ticketId: t.id, kind: "status_changed", fromStatus: null, toStatus: "open", party: requesterCaller(ctx, company, "system", meta).party, metadata: { channel: "web" } });
      // No notification on creation (BR-NOT-13 covers replies and status changes); the M5 queue lists new tickets.
      return ticketDto(tx, t, flags.FF_TICKET_CUSTOMER_REOPEN);
    },
    { flags },
  );
  if (flags.FF_SUPPORT_SETTINGS) await sendAutoReply(ctx, { publicId: dto.id, companyKind: dto.workspace });
  return dto;
}

// ---- RTKT-03 ----------------------------------------------------------------------------------------------------------

export async function getMyTicket(ctx: SessionContext, publicId: string) {
  const t = await db().ticket.findFirst({ where: { publicId, requesterId: ctx.user.id } });
  if (!t) throw notFound("Ticket");
  const flags = await getFlags();
  return ticketDto(db(), t, flags.FF_TICKET_CUSTOMER_REOPEN);
}

// ---- RTKT-04 ----------------------------------------------------------------------------------------------------------

/**
 * BR-NOT-13: the assignee (if any) and Support hear about a requester reply or status change, through the T2-09
 * registry template `ticket.requester_replied` (event `ticket.status`; each recipient's in-app and email switches apply,
 * BR-NOT-17). In-app rows are written in the transaction; e-mails go out after commit (sandboxed on staging, BR-NOT-18).
 */
async function notifySupport(tx: DbOrTx, t: TicketRow): Promise<PendingNotificationEmail[]> {
  const users = await tx.user.findMany({
    where: {
      deletedAt: null,
      status: "active",
      id: { not: t.requesterId },
      OR: [{ staffRoles: { some: { role: "support" } } }, ...(t.assigneeId ? [{ id: t.assigneeId }] : [])],
    },
    select: { id: true, email: true },
  });
  return dispatchNotification(
    tx,
    "ticket.requester_replied",
    users.map((u) => ({ userId: u.id, email: u.email })),
    { ticketPublicId: t.publicId, subject: t.subject, audience: "support" },
    { entity: { type: "Ticket", id: t.publicId } },
  );
}

export async function replyMyTicket(ctx: SessionContext, publicId: string, input: MyTicketReplyInput, meta: RequestMeta) {
  assertWriteAllowed(ctx); // ADR-011 item 10 layer 3 (T5-28 security S4)
  const flags = await getFlags();
  const reopenFlag = flags.FF_TICKET_CUSTOMER_REOPEN;
  return runTradeTransaction(
    async (tt) => {
      const tx = tt.tx;
      const own = await tx.ticket.findFirst({ where: { publicId, requesterId: ctx.user.id }, select: { id: true } });
      if (!own) throw notFound("Ticket");
      const [locked] = await lockTickets(tt, [own.id]);
      if (!locked) throw notFound("Ticket");
      let t = await tx.ticket.findUniqueOrThrow({ where: { id: own.id } });
      const at = tt.at;
      const actor = actorOf(ctx, t.companyKind ?? undefined);
      const from = t.status;
      let target = t;
      const trigger = { trigger: "customer_reply" };

      if (from === "pending") {
        // B-30 default (BR-TKT-13, scope §5 M8): a customer reply resumes the ticket and the SLA timer.
        await moveTicket(tt, locked, { to: "assigned", action: "resume", caller: requesterCaller(ctx, t, "system", meta), metadata: trigger, eventMetadata: trigger });
        target = await tx.ticket.findUniqueOrThrow({ where: { id: t.id } });
      } else if (from === "resolved") {
        // BR-TKT-05: a customer reply on Resolved reopens to Assigned. The machine lists this transition for the system
        // actor; the audit row names the requester, so `metadata.trigger` records why (reviewer R-11).
        await moveTicket(tt, locked, { to: "assigned", action: "customer_reply", caller: requesterCaller(ctx, t, "system", meta), after: { reopenedCount: t.reopenedCount + 1 }, metadata: trigger, eventMetadata: trigger });
        target = await tx.ticket.findUniqueOrThrow({ where: { id: t.id } });
      } else if (from === "closed") {
        if (!reopenFlag) {
          // B-64: read-only to the customer; the UI offers "Create a new ticket" (RTKT-02).
          throw conflict("invalid_state_transition", "This ticket is closed. Create a new ticket instead.", { entity: "ticket", currentStatus: "closed", attemptedAction: "reply" });
        }
        const withinWindow = !!t.closedAt && at.getTime() - t.closedAt.getTime() <= REOPEN_WINDOW_DAYS * DAY_MS;
        if (withinWindow && !t.mergedIntoId) {
          // BR-TKT-18 (proposed, FF_TICKET_CUSTOMER_REOPEN) with BR-TKT-06: reopen within 30 days of closing.
          await moveTicket(tt, locked, { to: "assigned", action: "reopen", caller: requesterCaller(ctx, t, "support.tickets.own", meta), after: { reopenedCount: t.reopenedCount + 1 }, metadata: trigger, eventMetadata: trigger });
          target = await tx.ticket.findUniqueOrThrow({ where: { id: t.id } });
        } else {
          // BR-TKT-06: later replies start a new ticket linked to the old one.
          target = await tx.ticket.create({
            data: {
              requesterId: t.requesterId,
              companyKind: t.companyKind,
              buyerCompanyId: t.buyerCompanyId,
              supplierCompanyId: t.supplierCompanyId,
              channel: "web",
              category: ticketCategoryOf(t.category),
              priority: "medium",
              status: "open",
              subject: t.subject,
              description: input.body,
              linkedTicketId: t.id,
              ...slaDueDates("medium", at),
              createdAt: at,
            },
          });
          await audit(tx, {
            actor,
            action: "ticket.created",
            entityType: "Ticket",
            entityId: target.id,
            entityPublicId: target.publicId,
            after: { status: "open", category: target.category, priority: "medium", channel: "web", linkedTicketId: t.publicId },
            metadata: { linkedFrom: t.publicId, ...trigger },
            meta,
          });
          const party = requesterCaller(ctx, t, "system", meta).party;
          await writeTicketEvent(tt, { ticketId: target.id, kind: "status_changed", fromStatus: null, toStatus: "open", party, metadata: { linkedFrom: t.publicId } });
          await writeTicketEvent(tt, { ticketId: target.id, kind: "linked", party, metadata: { linkedId: t.publicId } });
          await writeTicketEvent(tt, { ticketId: t.id, kind: "linked", party, metadata: { linkedId: target.publicId } });
        }
      }

      const files = await claimAttachments(tx, ctx, input.attachmentUploadIds, target.id);
      const msg = await tx.ticketMessage.create({
        data: { ticketId: target.id, senderId: ctx.user.id, body: input.body, isInternal: false, attachmentFileIds: files, createdAt: at },
        include: { sender: { select: { id: true, name: true } } },
      });
      await audit(tx, {
        actor,
        action: "ticket_message.created",
        entityType: "TicketMessage",
        entityId: msg.id,
        entityPublicId: target.publicId,
        after: { ticketId: target.publicId, author: "requester", attachments: files.length, statusBefore: from, statusAfter: target.status },
        meta,
      });
      await writeTicketEvent(tt, { ticketId: target.id, kind: "replied", party: requesterCaller(ctx, target, "system", meta).party, metadata: { messageId: msg.id, author: "requester" } });
      // Newest activity first in RTKT-01 (updatedAt), also when the status did not change.
      t = await tx.ticket.update({ where: { id: target.id }, data: { updatedAt: at } });
      tt.queueEmails(await notifySupport(tx, t));
      const [message] = await messageDtos(tx, t, [msg]);
      return { message: message!, ticket: await ticketDto(tx, t, reopenFlag) };
    },
    { flags },
  );
}

// ---- CONT-01 (FF_CONTACT_FORM_TICKETS) ----------------------------------------------------------------------------------

/**
 * B-35 default (proposed): stores a ContactMessage; a signed-in buyer or supplier also gets a Ticket (Open, channel
 * `email`, category Other, Medium, SLA) with the message as its description. Guest tickets need a nullable requester
 * on Ticket (schema note, waits for the flag), so a guest's message is stored without a ticket (`ticketId: null`).
 * A filled honeypot answers the same and stores nothing. The acknowledgement e-mail is sandboxed on staging.
 */
export async function createContactRequest(ctx: SessionContext | null, input: ContactRequestCreateInput, ip: string | null, meta: RequestMeta) {
  if (input.website && input.website.trim() !== "") return { received: true as const, ticketId: null };
  const requester = ctx && !ctx.isStaff ? ctx : null;
  const company = requester ? requesterCompany(requester) : null;
  const ticket = await db().$transaction(async (tx) => {
    const at = now();
    const actor = requester ? actorOf(requester, company?.companyKind ?? undefined) : { id: null, role: "guest" };
    const cm = await tx.contactMessage.create({
      data: { name: input.name, email: input.email.toLowerCase(), subject: input.subject || null, message: input.message, ip },
    });
    await audit(tx, {
      actor,
      action: "contact_message.created",
      entityType: "ContactMessage",
      entityId: cm.id,
      after: { signedIn: !!requester, hasSubject: !!input.subject },
      meta,
    });
    if (!requester || !company) return null;
    const t = await tx.ticket.create({
      data: {
        requesterId: requester.user.id,
        ...company,
        channel: "email",
        category: "other",
        priority: "medium",
        status: "open",
        subject: input.subject || "Contact form message",
        description: input.message,
        ...slaDueDates("medium", at),
        createdAt: at,
      },
    });
    await tx.ticketMessage.create({
      data: { ticketId: t.id, senderId: requester.user.id, body: input.message, isInternal: false, attachmentFileIds: [], createdAt: at },
    });
    await audit(tx, {
      actor,
      action: "ticket.created",
      entityType: "Ticket",
      entityId: t.id,
      entityPublicId: t.publicId,
      after: { status: "open", category: "other", priority: "medium", channel: "email", contactMessageId: cm.id },
      meta,
    });
    return t;
  });
  try {
    const base = primaryBaseUrl();
    const supportPath = ticket?.companyKind === "supplier" ? "/supplier/support" : "/buyer/support";
    await sendEmail({
      to: input.email,
      ...notificationEmail({
        title: ticket ? `We received your message (${ticket.publicId})` : "We received your message",
        body: "Thank you for contacting Tenzen.shop. Our support team will get back to you.",
        url: ticket ? `${base}${supportPath}/${ticket.publicId}` : null,
      }),
    });
  } catch (err) {
    console.error("[contact] acknowledgement not sent", err instanceof Error ? err.message : err);
  }
  return { received: true as const, ticketId: ticket?.publicId ?? null };
}
