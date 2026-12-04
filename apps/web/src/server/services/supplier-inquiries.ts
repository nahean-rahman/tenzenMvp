// SINQ-01…07: the supplier side of the inquiry thread (WF-044 list, WF-045 detail; 05 §7). Contract:
// docs/api/openapi.yaml (T3-02). Binding decisions: ADR-008 (trade-state module), ADR-009 (trade-access predicates).
//
// - Who: the routes check `supplier.inquiries.view` (SINQ-01/02/03/05: owner, manager, sales, logistics, viewer) or
//   `supplier.inquiries.write` (SINQ-04/06/07: owner, manager, sales); Finance has neither (403). Ownership and every
//   "may this caller see it" decision go through `trade-access/inquiry.ts`: another company's, a soft-deleted or a
//   held inquiry is 404. A member of a suspended company gets 403 `supplier_suspended` on every write (B-25
//   off-behaviour); impersonation is refused by the route wrapper (403 `impersonation_read_only`).
// - Internal notes (BR-INQ-09): SINQ-04 `internal: true` stores a Message with `is_internal = true`. Notes are returned
//   only by SINQ-03 (the supplier team's thread); the buyer endpoints filter them in SQL (trade-access), they never
//   notify, never change status or `last_message_at`, never set `first_replied_at` and skip D-09 rules.
// - Status changes only through `trade-state.ts`: the reply side effect `inquiryOnSupplierReply` (sent /
//   awaiting_supplier → replied, BR-INQ-03), `inquiryOnSupplierOpened` on SINQ-05 (FF_INQUIRY_STATUS_AUTOMATION, B-05)
//   and SINQ-07 close (`move`, BR-INQ-08). Notifications only through `trade-notify.ts`: `inquiry.replied` to the
//   buyer (BR-NOT-02) and `inquiry.closed_buyer` (BR-NOT-20, FF_NOTIFY_TRADE_EVENTS).
// - Held reply (FF_TRADE_HOLD on, a D-09 `hold` rule matched, B-70): the reply is stored but stays invisible to the
//   buyer until staff release it, so it is not yet "delivered": no status change, no `first_replied_at`, no
//   `last_message_at` and no notification (B-70 default: "invisible to the other party and sends no notification until
//   staff Release it (delivered + notified)"). ATRD-13 applies those on release.
import { randomUUID } from "node:crypto";
import { Prisma, type DbOrTx } from "@tenzen/db";
import {
  INQUIRY_OPEN,
  can,
  effectiveQuotationStatus,
  type BUYER_INQUIRY_TABS,
  type InquiryStatus,
  type SupplierInquiryMessageCreateInput,
} from "@tenzen/shared";
import { SYSTEM_ACTOR, actorOf, audit, type RequestMeta } from "../audit";
import { isProductPublic, loadVisibility } from "../catalog/visibility";
import { now } from "../clock";
import { db } from "../db";
import { getFlags } from "../flags";
import { conflict, forbidden, notFound, validationFailed } from "../http/errors";
import type { SessionContext } from "../session";
import { servedUrls } from "./catalog/cards";
import {
  assertInquiryUploads,
  attachInquiryUploads,
  inquiryMessageDto,
  messagePreview,
  recordMessageHits,
  shownSide,
  threadMessage,
  threadPage,
  toThreadRow,
  tradeAttachments,
} from "./inquiry-threads";
import { supplierOrdersWhere } from "./order-access";
import { offsetCursor, readOffset } from "./paging";
import { inquiryQuoteLock } from "./supplier-quotations";
import {
  inquiryAccessSelect,
  loadRfqSupplier,
  messageSideSql,
  otherPartyMessageSql,
  supplierCanReadInquiry,
  supplierInquiryScopeSql,
  visibleInquiryMessageSql,
  type MessageSide,
  type RfqSupplier,
} from "./trade-access";
import { notifyTrade } from "./trade-notify";
import { TRADE_SIDE_EFFECTS, applySideEffect, lockInquiry, move, runTradeTransaction } from "./trade-state";
import { likePattern } from "./like";

type Tab = (typeof BUYER_INQUIRY_TABS)[number];
type InquiryAccess = Prisma.InquiryGetPayload<{ select: typeof inquiryAccessSelect }>;

const OPEN: readonly InquiryStatus[] = INQUIRY_OPEN;
const CONVERTED: readonly InquiryStatus[] = ["converted_rfq", "converted_order"];
/** BR-INQ-11: the supplier should reply within 24 hours of receiving the inquiry. */
export const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;

/** SINQ-01 tab → status set (same tabs as INQ-02). */
const TAB_STATUSES: Record<Exclude<Tab, "all" | "unread">, readonly InquiryStatus[]> = {
  awaiting_supplier: ["sent", "awaiting_supplier"],
  replied: ["replied", "quoted"],
  closed: ["closed", "converted_rfq", "converted_order"],
};

/** components/schemas/InquiryResponseTiming (BR-INQ-11): `replyDueAt` = received + 24 h while unanswered. */
export function responseTiming(receivedAt: Date, firstRepliedAt: Date | null) {
  return {
    receivedAt: receivedAt.toISOString(),
    firstRepliedAt: firstRepliedAt?.toISOString() ?? null,
    replyDueAt: firstRepliedAt ? null : new Date(receivedAt.getTime() + REPLY_WINDOW_MS).toISOString(),
  };
}

// ---- Caller -------------------------------------------------------------------------------------------------------

interface SupplierCaller {
  companyId: string;
  companyName: string;
  supplier: RfqSupplier;
}

/** The caller's supplier membership (the route checked the key); 403 without one. */
async function supplierCaller(ctx: SessionContext): Promise<SupplierCaller> {
  const m = ctx.memberships.find((x) => x.companyKind === "supplier");
  if (!m) throw forbidden("missing_permission");
  const supplier = await loadRfqSupplier(db(), m.companyId);
  if (!supplier) throw forbidden("missing_permission");
  return { companyId: m.companyId, companyName: m.companyName, supplier };
}

/** Writes: not a member of a suspended company (ROLES "Suspended supplier company", B-25 off-behaviour). */
async function supplierWriter(ctx: SessionContext): Promise<SupplierCaller> {
  const c = await supplierCaller(ctx);
  if (c.supplier.status === "suspended") {
    throw forbidden("supplier_suspended", "Your company is suspended, so inquiries can't be changed.");
  }
  return c;
}

/** The supplier's display name in notices (the session's company name: brand name, else legal name). */
const supplierName = (caller: SupplierCaller): string => caller.companyName;

/** The inquiry if the caller reads it as its supplier (trade-access), else 404. */
async function readable(ctx: SessionContext, publicId: string): Promise<InquiryAccess> {
  const row = await db().inquiry.findUnique({ where: { publicId }, select: inquiryAccessSelect });
  if (!row || !supplierCanReadInquiry(ctx, row)) throw notFound("Inquiry");
  return row;
}

/** Write paths: readable as supplier AND `supplier.inquiries.write` for that company (else 404). */
async function writable(ctx: SessionContext, publicId: string): Promise<InquiryAccess> {
  const row = await readable(ctx, publicId);
  if (!can(ctx.principal, "supplier.inquiries.write", { supplierCompanyId: row.supplierId })) throw notFound("Inquiry");
  return row;
}

const refused = (status: InquiryStatus, attemptedAction: string, message: string) =>
  conflict("invalid_state_transition", message, { currentStatus: status, attemptedAction, entity: "inquiry" });

// ---- Summary / detail DTOs ----------------------------------------------------------------------------------------

const summarySelect = {
  id: true,
  publicId: true,
  status: true,
  buyerCompanyId: true,
  supplierId: true,
  quantity: true,
  unit: true,
  quoteRequested: true,
  shareBusinessCard: true,
  lastMessageAt: true,
  firstRepliedAt: true,
  closedAt: true,
  createdAt: true,
  updatedAt: true,
  assignedTo: { select: { id: true, name: true } },
  buyerCompany: { select: { publicId: true, name: true, country: true } },
  product: {
    select: {
      publicId: true,
      slug: true,
      name: true,
      status: true,
      archivedAt: true,
      deletedAt: true,
      categoryId: true,
      supplier: { select: { status: true, verificationLevel: true, deletedAt: true } },
      images: { select: { fileObjectId: true }, orderBy: [{ position: "asc" }, { id: "asc" }], take: 1 },
    },
  },
} as const satisfies Prisma.InquirySelect;
type SummaryRow = Prisma.InquiryGetPayload<{ select: typeof summarySelect }>;

interface ThreadStats {
  unread: number;
  last: { body: string; at: Date; side: MessageSide } | null;
}

/**
 * Unread buyer messages and the last non-internal message per inquiry, for the supplier (one query for a page).
 * Internal notes are never "the last message" (InquiryLastMessage) and never unread (they are the supplier's own side).
 */
async function supplierThreadStats(tx: DbOrTx, ids: readonly string[]): Promise<Map<string, ThreadStats>> {
  const out = new Map<string, ThreadStats>();
  if (!ids.length) return out;
  const rows = await tx.$queryRaw<
    { id: string; unread: number; body: string | null; at: Date | null; side: MessageSide | null }[]
  >`
    SELECT i.id::text AS id,
      (SELECT count(*)::int FROM messages m WHERE ${otherPartyMessageSql("supplier", "m", "i")} AND m.read_at IS NULL) AS unread,
      lm.body, lm.created_at AS at, lm.side
    FROM inquiries i
    LEFT JOIN LATERAL (
      SELECT m.body, m.created_at, ${messageSideSql("m", "i")} AS side
        FROM messages m
       WHERE ${visibleInquiryMessageSql("supplier", "m", "i")} AND m.is_internal = false AND m.sender_id IS NOT NULL
       ORDER BY m.created_at DESC, m.id DESC LIMIT 1
    ) lm ON true
    WHERE i.id = ANY(${[...ids]}::uuid[])`;
  for (const r of rows) {
    out.set(r.id, { unread: r.unread, last: r.body !== null && r.at && r.side ? { body: r.body, at: r.at, side: r.side } : null });
  }
  return out;
}

async function summaries(tx: DbOrTx, rows: readonly SummaryRow[]) {
  const [stats, visibility] = await Promise.all([supplierThreadStats(tx, rows.map((r) => r.id)), loadVisibility()]);
  const urls = await servedUrls(tx, rows.map((r) => r.product?.images[0]?.fileObjectId ?? null));
  return rows.map((r) => {
    const s = stats.get(r.id);
    const imageId = r.product?.images[0]?.fileObjectId ?? null;
    return {
      id: r.publicId,
      status: r.status,
      buyer: { id: r.buyerCompany.publicId, companyName: r.buyerCompany.name, country: r.buyerCompany.country },
      product: r.product
        ? {
            id: r.product.publicId,
            name: r.product.name,
            slug: r.product.slug,
            imageUrl: imageId ? (urls.get(imageId) ?? null) : null,
            public: isProductPublic(r.product, r.product.supplier, visibility),
          }
        : null,
      quantity: r.quantity,
      unit: r.unit,
      lastMessage: s?.last
        ? {
            preview: messagePreview(s.last.body),
            at: s.last.at.toISOString(),
            side: shownSide(s.last.side, "supplier") as "buyer" | "supplier",
          }
        : null,
      unreadCount: s?.unread ?? 0,
      assignedTo: r.assignedTo ? { id: r.assignedTo.id, name: r.assignedTo.name } : null,
      quoteRequested: r.quoteRequested,
      timing: responseTiming(r.createdAt, r.firstRepliedAt),
      lastMessageAt: r.lastMessageAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  });
}

/** FF_SUPPLIER_METRICS only (BR-ADM-08 proposed, B-23): the stored company metric; null while off. */
async function responseRateOf(supplierId: string, metrics: boolean): Promise<number | null> {
  if (!metrics) return null;
  const s = await db().supplierCompany.findUnique({ where: { id: supplierId }, select: { responseRate: true } });
  return s?.responseRate == null ? null : Number(s.responseRate);
}

/** components/schemas/SupplierInquiry (SINQ-02, and the SINQ-06 / SINQ-07 responses). */
async function supplierInquiryDto(ctx: SessionContext, inquiryId: string) {
  const tx = db();
  const flags = await getFlags();
  const caller = await supplierCaller(ctx);
  const r = await tx.inquiry.findUniqueOrThrow({ where: { id: inquiryId }, select: summarySelect });
  const [summary] = await summaries(tx, [r]);
  const [extra, firstBuyer, files, quotations, pastOrders, responseRate] = await Promise.all([
    tx.inquiry.findUniqueOrThrow({
      where: { id: inquiryId },
      select: {
        buyerCompany: { select: { businessType: true, createdAt: true } },
        createdBy: { select: { name: true, email: true, phone: true, emailVerified: true } },
      },
    }),
    tx.$queryRaw<{ body: string }[]>`
      SELECT m.body FROM inquiries i JOIN messages m ON ${visibleInquiryMessageSql("supplier", "m", "i")}
       WHERE i.id = ${r.id}::uuid AND ${messageSideSql("m", "i")} = 'buyer'
       ORDER BY m.created_at ASC, m.id ASC LIMIT 1`,
    // Files of every message the supplier team sees (internal notes included: the team may read them).
    tx.$queryRaw<{ files: string[] }[]>`
      SELECT m.attachment_file_ids::text[] AS files FROM inquiries i JOIN messages m ON ${visibleInquiryMessageSql("supplier", "m", "i")}
       WHERE i.id = ${r.id}::uuid AND cardinality(m.attachment_file_ids) > 0
       ORDER BY m.created_at DESC, m.id DESC`,
    // The company's own quotations on the inquiry, drafts included (head rows only), newest first.
    tx.quotation.findMany({
      where: { inquiryId: r.id, supplierId: r.supplierId, parentQuotationId: null },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        publicId: true,
        status: true,
        version: true,
        unitPriceMinor: true,
        totalMinor: true,
        currency: true,
        validUntil: true,
        createdAt: true,
        orders: { select: { publicId: true, status: true }, orderBy: { createdAt: "desc" }, take: 1 },
      },
    }),
    // Review M4 R-1: the supplier's own order scope (order-access), so a buyer's private cart Draft (D6) and soft-deleted
    // Drafts are never counted.
    tx.order.count({ where: { AND: [supplierOrdersWhere(r.supplierId), { buyerCompanyId: r.buyerCompanyId }] } }),
    responseRateOf(r.supplierId, flags.FF_SUPPLIER_METRICS),
  ]);
  const fileIds = files.flatMap((f) => f.files);
  const attachments = await tradeAttachments(tx, fileIds);
  const at = now();
  const write =
    can(ctx.principal, "supplier.inquiries.write", { supplierCompanyId: r.supplierId }) && caller.supplier.status !== "suspended";
  const open = OPEN.includes(r.status);
  const converted = CONVERTED.includes(r.status);
  const quote =
    caller.supplier.status !== "suspended" &&
    open &&
    can(ctx.principal, "supplier.quotations.write", { supplierCompanyId: r.supplierId }) &&
    inquiryQuoteLock(caller.supplier, flags) === null;
  const money = (minor: bigint | null, currency: string) => (minor === null ? null : { amountMinor: Number(minor), currency });
  const sender = extra.createdBy;
  return {
    ...summary!,
    buyerInfo: {
      id: r.buyerCompany.publicId,
      companyName: r.buyerCompany.name,
      country: r.buyerCompany.country,
      businessType: extra.buyerCompany.businessType,
      memberSince: extra.buyerCompany.createdAt.toISOString().slice(0, 10),
      emailVerified: sender.emailVerified,
      phoneVerified: null,
      pastOrdersWithYou: pastOrders,
      contact: r.shareBusinessCard ? { name: sender.name, email: sender.email, phone: sender.phone ?? null } : null,
    },
    requirements: firstBuyer[0]?.body ?? null,
    attachments: [...new Set(fileIds)].flatMap((id) => {
      const f = attachments.get(id);
      return f ? [f] : [];
    }),
    quotations: quotations.map((q) => ({
      id: q.publicId,
      status: effectiveQuotationStatus(q.status, q.validUntil, at),
      version: q.version,
      unitPrice: money(q.unitPriceMinor, q.currency),
      total: money(q.totalMinor ?? 0n, q.currency)!,
      validUntil: q.validUntil ? q.validUntil.toISOString().slice(0, 10) : null,
      createdAt: q.createdAt.toISOString(),
      order: q.orders[0] ? { id: q.orders[0].publicId, status: q.orders[0].status } : null,
    })),
    closedAt: r.closedAt?.toISOString() ?? null,
    responseRate,
    // BR-GEN-10: buttons the caller may use now (a suspended company gets every action false).
    actions: {
      reply: write && (open || converted),
      note: write && (open || converted),
      sendQuotation: quote,
      assign: write,
      close: write && open,
      convertToOrder: write && open, // SINQ-08 (M4, T4-19): open inquiry + `supplier.inquiries.write`
    },
  };
}

// ---- SINQ-01 list -------------------------------------------------------------------------------------------------

export async function listSupplierInquiries(
  ctx: SessionContext,
  query: { tab?: Tab; status?: InquiryStatus[]; assignee?: string; q?: string; cursor?: string; limit: number },
) {
  const caller = await supplierCaller(ctx);
  const flags = await getFlags();
  const offset = readOffset(query.cursor);
  const q = query.q?.trim();
  const qSql = q
    ? Prisma.sql`AND (i.public_id ILIKE ${likePattern(q)} OR p.name ILIKE ${likePattern(q)} OR b.name ILIKE ${likePattern(q)})`
    : Prisma.empty;
  const unreadSql = Prisma.sql`EXISTS (SELECT 1 FROM messages m WHERE ${otherPartyMessageSql("supplier", "m", "i")} AND m.read_at IS NULL)`;
  const from = Prisma.sql`FROM inquiries i
    JOIN buyer_companies b ON b.id = i.buyer_company_id
    LEFT JOIN products p ON p.id = i.product_id
    WHERE ${supplierInquiryScopeSql(caller.companyId, "i")} ${qSql}`;
  const inList = (statuses: readonly string[]) => Prisma.sql`i.status::text IN (${Prisma.join([...statuses])})`;

  const tab = query.tab ?? "all";
  const filters: Prisma.Sql[] = [];
  if (tab === "unread") filters.push(unreadSql);
  else if (tab !== "all") filters.push(inList(TAB_STATUSES[tab]));
  if (query.status?.length) filters.push(inList(query.status));
  // BR-INQ-10 assignee filter: me, unassigned or a member user id (an id outside the company simply matches nothing).
  if (query.assignee === "me") filters.push(Prisma.sql`i.assigned_to_id = ${ctx.user.id}::uuid`);
  else if (query.assignee === "unassigned") filters.push(Prisma.sql`i.assigned_to_id IS NULL`);
  else if (query.assignee) filters.push(Prisma.sql`i.assigned_to_id = ${query.assignee}::uuid`);
  const filterSql = filters.length ? Prisma.sql`AND ${Prisma.join(filters, " AND ")}` : Prisma.empty;

  const tx = db();
  const [countRows, pageRows, responseRate] = await Promise.all([
    tx.$queryRaw<{ all: number; unread: number; awaiting_supplier: number; replied: number; closed: number }[]>`
      SELECT count(*)::int AS "all",
        count(*) FILTER (WHERE ${unreadSql})::int AS unread,
        count(*) FILTER (WHERE ${inList(TAB_STATUSES.awaiting_supplier)})::int AS awaiting_supplier,
        count(*) FILTER (WHERE ${inList(TAB_STATUSES.replied)})::int AS replied,
        count(*) FILTER (WHERE ${inList(TAB_STATUSES.closed)})::int AS closed
      ${from}`,
    tx.$queryRaw<{ id: string }[]>`
      SELECT i.id::text AS id ${from} ${filterSql}
      ORDER BY i.last_message_at DESC NULLS LAST, i.created_at DESC, i.id DESC
      OFFSET ${offset} LIMIT ${query.limit + 1}`,
    responseRateOf(caller.companyId, flags.FF_SUPPLIER_METRICS),
  ]);
  const ids = pageRows.slice(0, query.limit).map((r) => r.id);
  const rows = await tx.inquiry.findMany({ where: { id: { in: ids } }, select: summarySelect });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const items = await summaries(tx, ids.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : [])));
  const c = countRows[0]!;
  return {
    items,
    nextCursor: pageRows.length > query.limit ? offsetCursor(offset + query.limit) : null,
    counts: { all: c.all, unread: c.unread, awaiting_supplier: c.awaiting_supplier, replied: c.replied, closed: c.closed },
    responseRate,
  };
}

// ---- SINQ-02 detail -----------------------------------------------------------------------------------------------

export async function getSupplierInquiry(ctx: SessionContext, publicId: string) {
  const row = await readable(ctx, publicId);
  return supplierInquiryDto(ctx, row.id);
}

// ---- SINQ-03 messages ---------------------------------------------------------------------------------------------

/** The name the supplier sees for buyer senders: the person only with "Share my business card", else the company. */
async function buyerSenderName(inquiryId: string): Promise<string | null> {
  const r = await db().inquiry.findUniqueOrThrow({
    where: { id: inquiryId },
    select: { shareBusinessCard: true, buyerCompany: { select: { name: true } } },
  });
  return r.shareBusinessCard ? null : r.buyerCompany.name;
}

export async function listSupplierInquiryMessages(ctx: SessionContext, publicId: string, query: { cursor?: string; limit: number }) {
  const row = await readable(ctx, publicId);
  const [page, otherName] = await Promise.all([threadPage(db(), "supplier", row.id, query), buyerSenderName(row.id)]);
  return {
    items: page.rows.map((r) => inquiryMessageDto(toThreadRow(r), "supplier", ctx.user.id, page.files, otherName)),
    nextCursor: page.nextCursor,
  };
}

// ---- SINQ-04 reply / internal note --------------------------------------------------------------------------------

export async function postSupplierInquiryMessage(
  ctx: SessionContext,
  publicId: string,
  input: SupplierInquiryMessageCreateInput,
  meta: RequestMeta,
) {
  const caller = await supplierWriter(ctx);
  const access = await writable(ctx, publicId);
  const uploadIds = input.attachmentUploadIds ?? [];
  await assertInquiryUploads(db(), ctx.user.id, uploadIds);
  const flags = await getFlags();
  const actor = actorOf(ctx, "supplier");
  const internal = input.internal === true;

  const result = await runTradeTransaction(
    async (t) => {
      const inq = await lockInquiry(t, access.id);
      if (inq.deletedAt || inq.heldAt) throw notFound("Inquiry");
      if (!OPEN.includes(inq.status) && !CONVERTED.includes(inq.status)) {
        throw refused(inq.status, "message", "This inquiry is closed, so no more messages can be added.");
      }
      const messageId = randomUUID();
      await t.tx.message.create({
        data: {
          id: messageId,
          threadType: "inquiry",
          threadId: inq.id,
          senderId: ctx.user.id,
          body: input.body,
          attachmentFileIds: uploadIds,
          isInternal: internal,
          createdAt: t.at,
        },
      });
      await attachInquiryUploads(t.tx, ctx.user.id, uploadIds, messageId);

      if (internal) {
        // BR-INQ-09: no status, no last_message_at, no D-09 evaluation, no notification.
        await audit(t.tx, {
          actor,
          action: "inquiry.internal_note_added",
          entityType: "Inquiry",
          entityId: inq.id,
          entityPublicId: inq.publicId,
          after: { messageId, attachmentCount: uploadIds.length },
          metadata: { messageId },
          meta,
        });
        return { inquiryId: inq.id, messageId };
      }

      const { hits, holdHitId } = await recordMessageHits(
        t.tx,
        { id: messageId, inquiryPublicId: inq.publicId, body: input.body, attachments: uploadIds.length, at: t.at },
        { tradeHold: flags.FF_TRADE_HOLD },
      );
      await audit(t.tx, {
        actor,
        action: "inquiry.message_sent",
        entityType: "Inquiry",
        entityId: inq.id,
        entityPublicId: inq.publicId,
        after: { messageId, attachmentCount: uploadIds.length, ...(holdHitId ? { held: true } : {}) },
        metadata: { messageId, flagHits: hits.map((h) => h.ruleId) },
        meta,
      });
      if (holdHitId) return { inquiryId: inq.id, messageId }; // held: not delivered yet (B-70, see the header)

      // S5 / BR-INQ-11: the first supplier reply sets first_replied_at once.
      await t.tx.inquiry.update({ where: { id: inq.id }, data: { lastMessageAt: t.at } });
      await t.tx.inquiry.updateMany({ where: { id: inq.id, firstRepliedAt: null }, data: { firstRepliedAt: t.at } });
      // BR-INQ-03 / ADR-008 item 3: sent / awaiting_supplier → replied; replied, quoted, converted unchanged.
      await applySideEffect(t, TRADE_SIDE_EFFECTS.inquiryOnSupplierReply, inq, { actor, meta, metadata: { messageId } });
      // BR-NOT-02: buyer members with buyer.inquiries.view (in-app + e-mail per preferences, BR-NOT-17).
      await notifyTrade(
        t,
        "inquiry.replied",
        { kind: "buyer", companyId: inq.buyerCompanyId, permission: "buyer.inquiries.view" },
        { inquiryPublicId: inq.publicId, companyName: supplierName(caller) },
        { data: { inquiryId: inq.publicId } },
      );
      return { inquiryId: inq.id, messageId };
    },
    { flags },
  );

  const tx = db();
  const [msg, otherName] = await Promise.all([
    threadMessage(tx, "supplier", result.inquiryId, result.messageId),
    buyerSenderName(result.inquiryId),
  ]);
  const inquiry = await tx.inquiry.findUniqueOrThrow({
    where: { id: result.inquiryId },
    select: { publicId: true, status: true, lastMessageAt: true, firstRepliedAt: true },
  });
  return {
    message: inquiryMessageDto(toThreadRow(msg.row), "supplier", ctx.user.id, msg.files, otherName),
    inquiry: {
      id: inquiry.publicId,
      status: inquiry.status,
      lastMessageAt: inquiry.lastMessageAt?.toISOString() ?? null,
      firstRepliedAt: inquiry.firstRepliedAt?.toISOString() ?? null,
    },
  };
}

// ---- SINQ-05 read receipts ----------------------------------------------------------------------------------------

export async function markSupplierInquiryRead(ctx: SessionContext, publicId: string, meta: RequestMeta) {
  const row = await readable(ctx, publicId);
  const flags = await getFlags();
  return runTradeTransaction(
    async (t) => {
      const inq = await lockInquiry(t, row.id);
      if (inq.deletedAt || inq.heldAt) throw notFound("Inquiry");
      // Buyer messages the supplier can see and has not read; internal notes are the supplier's own side.
      const marked = await t.tx.$executeRaw`
        UPDATE messages SET read_at = ${t.at}, updated_at = ${t.at}
         WHERE id IN (
           SELECT m.id FROM inquiries i JOIN messages m ON ${otherPartyMessageSql("supplier", "m", "i")}
            WHERE i.id = ${inq.id}::uuid AND m.read_at IS NULL)`;
      // CTO D6 / B-76: BR-GEN-24 (no audit for read receipts) is proposed, so the row is written while markedCount > 0.
      if (marked > 0) {
        await audit(t.tx, {
          actor: actorOf(ctx, "supplier"),
          action: "inquiry.read",
          entityType: "Inquiry",
          entityId: inq.id,
          entityPublicId: inq.publicId,
          after: { markedCount: marked },
          meta,
        });
      }
      // BR-INQ-13 (proposed, B-05): sent → awaiting_supplier only with FF_INQUIRY_STATUS_AUTOMATION (system move).
      await applySideEffect(t, TRADE_SIDE_EFFECTS.inquiryOnSupplierOpened, inq, {
        actor: SYSTEM_ACTOR,
        meta,
        metadata: { trigger: "supplier_read", userId: ctx.user.id },
      });
      return { inquiryId: inq.publicId, markedCount: marked, status: inq.status };
    },
    { flags },
  );
}

// ---- SINQ-06 assign -----------------------------------------------------------------------------------------------

export async function assignSupplierInquiry(
  ctx: SessionContext,
  publicId: string,
  input: { assigneeUserId: string | null },
  meta: RequestMeta,
) {
  await supplierWriter(ctx);
  const access = await writable(ctx, publicId);
  const target = input.assigneeUserId;
  if (target) {
    // BR-INQ-10: an active member of the same supplier company (any role); anyone else is 422 `unavailable`.
    const member = await db().membership.findFirst({
      where: {
        userId: target,
        companyKind: "supplier",
        supplierCompanyId: access.supplierId,
        user: { status: "active", deletedAt: null },
      },
      select: { id: true },
    });
    if (!member) {
      throw validationFailed([
        { path: "assigneeUserId", code: "unavailable", message: "Choose an active member of your team." },
      ]);
    }
  }
  await db().$transaction(async (tx) => {
    const [cur] = await tx.$queryRaw<{ assigned_to_id: string | null }[]>`
      SELECT assigned_to_id::text AS assigned_to_id FROM inquiries WHERE id = ${access.id}::uuid FOR UPDATE`;
    const before = cur?.assigned_to_id ?? null;
    if (before === target) return; // no-op without an audit row
    await tx.inquiry.update({ where: { id: access.id }, data: { assignedToId: target } });
    await audit(tx, {
      actor: actorOf(ctx, "supplier"),
      action: target ? "inquiry.assigned" : "inquiry.unassigned",
      entityType: "Inquiry",
      entityId: access.id,
      entityPublicId: access.publicId,
      before: { assignedToId: before },
      after: { assignedToId: target },
      meta,
    });
  });
  return supplierInquiryDto(ctx, access.id);
}

// ---- SINQ-07 close ------------------------------------------------------------------------------------------------

export async function closeSupplierInquiry(ctx: SessionContext, publicId: string, meta: RequestMeta) {
  const caller = await supplierWriter(ctx);
  const access = await writable(ctx, publicId);
  const flags = await getFlags();
  await runTradeTransaction(
    async (t) => {
      const inq = await lockInquiry(t, access.id);
      if (inq.deletedAt || inq.heldAt) throw notFound("Inquiry");
      // ADR-008: open → closed (BR-INQ-08); any other status (including a repeat) is 409 from the machine.
      await move(t, "inquiry", inq, {
        to: "closed",
        action: "close",
        actor: actorOf(ctx, "supplier"),
        data: { closedAt: t.at, closedById: ctx.user.id },
        after: { closedAt: t.at.toISOString() },
        meta,
      });
      // BR-NOT-20 (proposed, B-68): only with FF_NOTIFY_TRADE_EVENTS (trade-notify gate).
      await notifyTrade(
        t,
        "inquiry.closed_buyer",
        { kind: "buyer", companyId: inq.buyerCompanyId, permission: "buyer.inquiries.view" },
        { inquiryPublicId: inq.publicId, companyName: supplierName(caller) },
        { data: { inquiryId: inq.publicId } },
      );
    },
    { flags },
  );
  return supplierInquiryDto(ctx, access.id);
}
