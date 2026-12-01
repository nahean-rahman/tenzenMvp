// INQ-02…10: the buyer side of the inquiry thread (WF-019). Permission keys are checked by the routes
// (`buyer.inquiries.view` for INQ-02/03/04/06, `buyer.inquiries.write` for INQ-05/07/08/09/10); ownership (OWN_BUYER)
// and every "may this caller see it" decision go through `trade-access/inquiry.ts` (ADR-009): another company's or a
// soft-deleted inquiry is 404, internal notes are filtered in SQL and never counted (BR-INQ-09), and held supplier
// messages stay hidden (FF_TRADE_HOLD, B-70). Status changes go only through `trade-state.ts` (ADR-008): INQ-09 close
// (`move`), INQ-08 convert (`move`) and the INQ-05 buyer-message side effect (FF_INQUIRY_STATUS_AUTOMATION, B-05).
// Notifications go through `trade-notify.ts`: INQ-05 BR-NOT-21 (FF_NOTIFY_INQUIRY_MESSAGES), INQ-07 BR-INQ-05 and INQ-09
// BR-NOT-20 (FF_NOTIFY_TRADE_EVENTS); none while the item is held.
import { randomUUID } from "node:crypto";
import { Prisma, type DbOrTx } from "@tenzen/db";
import {
  INQUIRY_OPEN,
  can,
  effectiveQuotationStatus,
  effectiveRfqStatus,
  inquiryIdSchema,
  sanitizeRichText,
  type BUYER_INQUIRY_TABS,
  type InquiryMessageCreateInput,
  type InquiryStatus,
  type TRADE_FLAG_REASONS,
} from "@tenzen/shared";
import { actorOf, audit, type RequestMeta } from "../audit";
import { isProductPublic, loadVisibility } from "../catalog/visibility";
import { now } from "../clock";
import { db } from "../db";
import { getFlags } from "../flags";
import { conflict, forbidden, notFound, validationFailed } from "../http/errors";
import type { SessionContext } from "../session";
import { servedUrls, uploadIdOfPath } from "./catalog/cards";
import {
  assertInquiryUploads,
  attachInquiryUploads,
  inquiryMessageDto,
  messagePreview,
  recordMessageHits,
  shownSide,
  tradeAttachments,
  type ThreadMessageRow,
} from "./inquiry-threads";
import { offsetCursor, readOffset } from "./paging";
import { getBuyerRfq } from "./rfqs";
import {
  buyerCanReadInquiry,
  buyerInquiryScopeSql,
  inquiryAccessSelect,
  messageSideSql,
  otherPartyMessageSql,
  visibleInquiryMessageSql,
  type MessageSide,
} from "./trade-access";
import { notifyTrade } from "./trade-notify";
import { TRADE_SIDE_EFFECTS, applySideEffect, lockInquiry, move, runTradeTransaction, type TradeContext } from "./trade-state";

type Tab = (typeof BUYER_INQUIRY_TABS)[number];
type InquiryAccess = Prisma.InquiryGetPayload<{ select: typeof inquiryAccessSelect }>;

const OPEN: readonly InquiryStatus[] = INQUIRY_OPEN;
const CONVERTED: readonly InquiryStatus[] = ["converted_rfq", "converted_order"];

/** INQ-02 tab → status set (BuyerInquiryTab; `unread` and `all` filter otherwise). */
const TAB_STATUSES: Record<Exclude<Tab, "all" | "unread">, readonly InquiryStatus[]> = {
  awaiting_supplier: ["sent", "awaiting_supplier"],
  replied: ["replied", "quoted"],
  closed: ["closed", "converted_rfq", "converted_order"],
};

/** An inquiry public id in a path; anything malformed is 404 like an unknown inquiry. */
export function inquiryParam(value: string | undefined): string {
  if (!value || !inquiryIdSchema.safeParse(value).success) throw notFound("Inquiry");
  return value;
}

function buyerOf(ctx: SessionContext) {
  const m = ctx.memberships.find((x) => x.companyKind === "buyer");
  if (!m) throw forbidden("missing_permission");
  return m;
}

/** The inquiry if the caller reads it as its buyer (trade-access), else 404. */
async function readable(ctx: SessionContext, publicId: string): Promise<InquiryAccess> {
  const row = await db().inquiry.findUnique({ where: { publicId }, select: inquiryAccessSelect });
  if (!row || !buyerCanReadInquiry(ctx, row)) throw notFound("Inquiry");
  return row;
}

/** Write paths: readable as buyer AND `buyer.inquiries.write` for that company (else 404, OWN_BUYER). */
async function writable(ctx: SessionContext, publicId: string): Promise<InquiryAccess> {
  const row = await readable(ctx, publicId);
  if (!can(ctx.principal, "buyer.inquiries.write", { buyerCompanyId: row.buyerCompanyId })) throw notFound("Inquiry");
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
  createdById: true,
  quantity: true,
  unit: true,
  quoteRequested: true,
  shareBusinessCard: true,
  lastMessageAt: true,
  closedAt: true,
  heldAt: true,
  deletedAt: true,
  createdAt: true,
  updatedAt: true,
  supplier: {
    select: { publicId: true, slug: true, legalName: true, brandName: true, logoUrl: true, verificationLevel: true, country: true },
  },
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

/** Unread count and last visible message per inquiry, for the buyer (one query for a page). */
async function buyerThreadStats(tx: DbOrTx, ids: readonly string[]): Promise<Map<string, ThreadStats>> {
  const out = new Map<string, ThreadStats>();
  if (!ids.length) return out;
  const rows = await tx.$queryRaw<
    { id: string; unread: number; body: string | null; at: Date | null; side: MessageSide | null }[]
  >`
    SELECT i.id::text AS id,
      (SELECT count(*)::int FROM messages m WHERE ${otherPartyMessageSql("buyer", "m", "i")} AND m.read_at IS NULL) AS unread,
      lm.body, lm.created_at AS at, lm.side
    FROM inquiries i
    LEFT JOIN LATERAL (
      SELECT m.body, m.created_at, ${messageSideSql("m", "i")} AS side
        FROM messages m
       WHERE ${visibleInquiryMessageSql("buyer", "m", "i")} AND m.sender_id IS NOT NULL
       ORDER BY m.created_at DESC, m.id DESC LIMIT 1
    ) lm ON true
    WHERE i.id = ANY(${[...ids]}::uuid[])`;
  for (const r of rows) {
    out.set(r.id, { unread: r.unread, last: r.body !== null && r.at && r.side ? { body: r.body, at: r.at, side: r.side } : null });
  }
  return out;
}

async function summaries(tx: DbOrTx, rows: readonly SummaryRow[]) {
  const [stats, visibility] = await Promise.all([buyerThreadStats(tx, rows.map((r) => r.id)), loadVisibility()]);
  const urls = await servedUrls(tx, [
    ...rows.map((r) => uploadIdOfPath(r.supplier.logoUrl)),
    ...rows.map((r) => r.product?.images[0]?.fileObjectId ?? null),
  ]);
  return rows.map((r) => {
    const s = stats.get(r.id);
    const logoId = uploadIdOfPath(r.supplier.logoUrl);
    const imageId = r.product?.images[0]?.fileObjectId ?? null;
    return {
      id: r.publicId,
      status: r.status,
      supplier: {
        id: r.supplier.publicId,
        slug: r.supplier.slug,
        name: r.supplier.brandName?.trim() || r.supplier.legalName,
        logoUrl: logoId ? (urls.get(logoId) ?? null) : null,
        verificationLevel: r.supplier.verificationLevel,
        country: r.supplier.country,
      },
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
        ? { preview: messagePreview(s.last.body), at: s.last.at.toISOString(), side: shownSide(s.last.side, "buyer") as "buyer" | "supplier" }
        : null,
      unreadCount: s?.unread ?? 0,
      quoteRequested: r.quoteRequested,
      lastMessageAt: r.lastMessageAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  });
}

/** components/schemas/BuyerInquiry (INQ-03, and the INQ-07 / INQ-09 responses). */
async function buyerInquiryDto(ctx: SessionContext, inquiryId: string) {
  const tx = db();
  const at = now();
  const r = await tx.inquiry.findUniqueOrThrow({ where: { id: inquiryId }, select: summarySelect });
  const [summary] = await summaries(tx, [r]);
  const [firstBuyer, files, quotations, rfq, order] = await Promise.all([
    tx.$queryRaw<{ body: string }[]>`
      SELECT m.body FROM inquiries i JOIN messages m ON ${visibleInquiryMessageSql("buyer", "m", "i")}
       WHERE i.id = ${r.id}::uuid AND ${messageSideSql("m", "i")} = 'buyer'
       ORDER BY m.created_at ASC, m.id ASC LIMIT 1`,
    tx.$queryRaw<{ files: string[] }[]>`
      SELECT m.attachment_file_ids::text[] AS files FROM inquiries i JOIN messages m ON ${visibleInquiryMessageSql("buyer", "m", "i")}
       WHERE i.id = ${r.id}::uuid AND cardinality(m.attachment_file_ids) > 0
       ORDER BY m.created_at DESC, m.id DESC`,
    // Quotation cards: head rows only, never a draft (BR-QT-09), newest first.
    tx.quotation.findMany({
      where: { inquiryId: r.id, parentQuotationId: null, status: { not: "draft" } },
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
    tx.rfq.findFirst({
      where: { sourceInquiryId: r.id, buyerCompanyId: r.buyerCompanyId, deletedAt: null },
      orderBy: { createdAt: "desc" },
      select: { publicId: true, status: true, deadline: true },
    }),
    tx.order.findFirst({
      where: { quotation: { inquiryId: r.id } },
      orderBy: { createdAt: "desc" },
      select: { publicId: true, status: true },
    }),
  ]);
  const fileIds = files.flatMap((f) => f.files);
  const attachments = await tradeAttachments(tx, fileIds);
  const write = can(ctx.principal, "buyer.inquiries.write", { buyerCompanyId: r.buyerCompanyId });
  const open = OPEN.includes(r.status);
  const converted = CONVERTED.includes(r.status);
  const money = (minor: bigint | null, currency: string) => (minor === null ? null : { amountMinor: Number(minor), currency });
  return {
    ...summary!,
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
    rfq: rfq ? { id: rfq.publicId, status: effectiveRfqStatus(rfq.status, rfq.deadline, at) } : null,
    order: order ? { id: order.publicId, status: order.status } : null,
    shareBusinessCard: r.shareBusinessCard,
    closedAt: r.closedAt?.toISOString() ?? null,
    // BR-GEN-10: buttons the caller may use now. Request quotation follows INQ-07 (open only); see the T3-10 report.
    actions: {
      message: write && (open || converted),
      requestQuotation: write && open,
      convertToRfq: write && open && can(ctx.principal, "buyer.rfqs.write", { buyerCompanyId: r.buyerCompanyId }),
      close: write && open,
      report: write,
    },
  };
}

// ---- INQ-02 list --------------------------------------------------------------------------------------------------

const likePattern = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export async function listBuyerInquiries(
  ctx: SessionContext,
  query: { tab?: Tab; status?: InquiryStatus[]; q?: string; cursor?: string; limit: number },
) {
  const buyer = buyerOf(ctx);
  const offset = readOffset(query.cursor);
  const q = query.q?.trim();
  const qSql = q
    ? Prisma.sql`AND (i.public_id ILIKE ${likePattern(q)} OR p.name ILIKE ${likePattern(q)}
        OR s.legal_name ILIKE ${likePattern(q)} OR s.brand_name ILIKE ${likePattern(q)})`
    : Prisma.empty;
  const unreadSql = Prisma.sql`EXISTS (SELECT 1 FROM messages m WHERE ${otherPartyMessageSql("buyer", "m", "i")} AND m.read_at IS NULL)`;
  const from = Prisma.sql`FROM inquiries i
    JOIN supplier_companies s ON s.id = i.supplier_id
    LEFT JOIN products p ON p.id = i.product_id
    WHERE ${buyerInquiryScopeSql(buyer.companyId, "i")} ${qSql}`;
  const inList = (statuses: readonly string[]) => Prisma.sql`i.status::text IN (${Prisma.join([...statuses])})`;

  const tab = query.tab ?? "all";
  const filters: Prisma.Sql[] = [];
  if (tab === "unread") filters.push(unreadSql);
  else if (tab !== "all") filters.push(inList(TAB_STATUSES[tab]));
  if (query.status?.length) filters.push(inList(query.status));
  const filterSql = filters.length ? Prisma.sql`AND ${Prisma.join(filters, " AND ")}` : Prisma.empty;

  const tx = db();
  const [countRows, pageRows] = await Promise.all([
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
  };
}

// ---- INQ-03 detail ------------------------------------------------------------------------------------------------

export async function getBuyerInquiry(ctx: SessionContext, publicId: string) {
  const row = await readable(ctx, publicId);
  return buyerInquiryDto(ctx, row.id);
}

// ---- INQ-04 messages ----------------------------------------------------------------------------------------------

const MSG_CURSOR = /^m:(\d{13}):([0-9a-f-]{36})$/;

function readMessageCursor(cursor: string | undefined): { at: Date; id: string } | null {
  if (!cursor) return null;
  const m = MSG_CURSOR.exec(Buffer.from(cursor, "base64url").toString("utf8"));
  if (!m) throw validationFailed([{ path: "cursor", code: "invalid_cursor", message: "Invalid cursor." }]);
  return { at: new Date(Number(m[1])), id: m[2]! };
}
const messageCursor = (at: Date, id: string) =>
  Buffer.from(`m:${String(at.getTime()).padStart(13, "0")}:${id}`).toString("base64url");

type MessageQueryRow = {
  id: string;
  body: string;
  side: MessageSide;
  sender_id: string | null;
  sender_name: string | null;
  is_internal: boolean;
  files: string[];
  read_at: Date | null;
  created_at: Date;
};

const toThreadRow = (r: MessageQueryRow): ThreadMessageRow => ({
  id: r.id,
  body: r.body,
  side: r.side,
  senderId: r.sender_id,
  senderName: r.sender_name,
  isInternal: r.is_internal,
  attachmentFileIds: r.files,
  readAt: r.read_at,
  createdAt: r.created_at,
});

async function buyerMessages(tx: DbOrTx, inquiryId: string, where: Prisma.Sql, limit: number): Promise<MessageQueryRow[]> {
  return tx.$queryRaw<MessageQueryRow[]>`
    SELECT m.id::text AS id, m.body, ${messageSideSql("m", "i")} AS side, m.sender_id::text AS sender_id,
           u.name AS sender_name, m.is_internal, m.attachment_file_ids::text[] AS files, m.read_at, m.created_at
      FROM inquiries i
      JOIN messages m ON ${visibleInquiryMessageSql("buyer", "m", "i")}
      LEFT JOIN users u ON u.id = m.sender_id
     WHERE i.id = ${inquiryId}::uuid ${where}
     ORDER BY m.created_at DESC, m.id DESC
     LIMIT ${limit}`;
}

export async function listBuyerInquiryMessages(ctx: SessionContext, publicId: string, query: { cursor?: string; limit: number }) {
  const row = await readable(ctx, publicId);
  const cursor = readMessageCursor(query.cursor);
  const where = cursor ? Prisma.sql`AND (m.created_at, m.id) < (${cursor.at}, ${cursor.id}::uuid)` : Prisma.empty;
  const tx = db();
  const rows = await buyerMessages(tx, row.id, where, query.limit + 1);
  const page = rows.slice(0, query.limit);
  const files = await tradeAttachments(tx, page.flatMap((r) => r.files));
  const last = page[page.length - 1];
  return {
    items: [...page].reverse().map((r) => inquiryMessageDto(toThreadRow(r), "buyer", ctx.user.id, files)),
    nextCursor: rows.length > query.limit && last ? messageCursor(last.created_at, last.id) : null,
  };
}

// ---- INQ-05 send message ------------------------------------------------------------------------------------------

export async function postBuyerInquiryMessage(
  ctx: SessionContext,
  publicId: string,
  input: InquiryMessageCreateInput,
  meta: RequestMeta,
) {
  const buyer = buyerOf(ctx);
  const access = await writable(ctx, publicId);
  const uploadIds = input.attachmentUploadIds ?? [];
  await assertInquiryUploads(db(), ctx.user.id, uploadIds);
  const flags = await getFlags();
  const actor = actorOf(ctx, "buyer");

  const result = await runTradeTransaction(
    async (t: TradeContext) => {
      const inq = await lockInquiry(t, access.id);
      if (inq.deletedAt) throw notFound("Inquiry");
      if (!OPEN.includes(inq.status) && !CONVERTED.includes(inq.status)) {
        throw refused(inq.status, "message", "This inquiry is closed. Start a new inquiry to contact the supplier.");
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
          isInternal: false,
          createdAt: t.at,
        },
      });
      await attachInquiryUploads(t.tx, ctx.user.id, uploadIds, messageId);
      await t.tx.inquiry.update({ where: { id: inq.id }, data: { lastMessageAt: t.at } });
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
      // BR-INQ-13 (proposed, B-05): replied → awaiting_supplier only with FF_INQUIRY_STATUS_AUTOMATION; off unchanged.
      await applySideEffect(t, TRADE_SIDE_EFFECTS.inquiryOnBuyerMessage, inq, { actor, meta, metadata: { messageId } });
      // BR-NOT-21 (proposed, B-78): only with FF_NOTIFY_INQUIRY_MESSAGES; never for a held message or inquiry.
      await notifyTrade(
        t,
        "inquiry.buyer_message",
        { kind: "supplier", companyId: inq.supplierId, permission: "supplier.inquiries.view" },
        { inquiryPublicId: inq.publicId, companyName: buyer.companyName },
        { held: !!holdHitId || !!inq.heldAt, data: { inquiryId: inq.publicId } },
      );
      return { inquiryId: inq.id, messageId };
    },
    { flags },
  );

  const tx = db();
  const [msg] = await buyerMessages(tx, result.inquiryId, Prisma.sql`AND m.id = ${result.messageId}::uuid`, 1);
  const inquiry = await tx.inquiry.findUniqueOrThrow({
    where: { id: result.inquiryId },
    select: { publicId: true, status: true, lastMessageAt: true, firstRepliedAt: true },
  });
  const files = await tradeAttachments(tx, msg!.files);
  return {
    message: inquiryMessageDto(toThreadRow(msg!), "buyer", ctx.user.id, files),
    inquiry: {
      id: inquiry.publicId,
      status: inquiry.status,
      lastMessageAt: inquiry.lastMessageAt?.toISOString() ?? null,
      firstRepliedAt: inquiry.firstRepliedAt?.toISOString() ?? null,
    },
  };
}

// ---- INQ-06 read receipts -----------------------------------------------------------------------------------------

export async function markBuyerInquiryRead(ctx: SessionContext, publicId: string, meta: RequestMeta) {
  const row = await readable(ctx, publicId);
  const at = now();
  return db().$transaction(async (tx) => {
    // Supplier messages the buyer can see and has not read; internal notes and held messages are never touched.
    const marked = await tx.$executeRaw`
      UPDATE messages SET read_at = ${at}, updated_at = ${at}
       WHERE id IN (
         SELECT m.id FROM inquiries i JOIN messages m ON ${otherPartyMessageSql("buyer", "m", "i")}
          WHERE i.id = ${row.id}::uuid AND m.read_at IS NULL)`;
    // CTO D6 / B-76: BR-GEN-24 (no audit for read receipts) is proposed, so the row is written while markedCount > 0.
    if (marked > 0) {
      await audit(tx, {
        actor: actorOf(ctx, "buyer"),
        action: "inquiry.read",
        entityType: "Inquiry",
        entityId: row.id,
        entityPublicId: row.publicId,
        after: { markedCount: marked },
        meta,
      });
    }
    const current = await tx.inquiry.findUniqueOrThrow({ where: { id: row.id }, select: { status: true } });
    return { inquiryId: row.publicId, markedCount: marked, status: current.status };
  });
}

// ---- INQ-07 request quotation -------------------------------------------------------------------------------------

export async function requestInquiryQuotation(ctx: SessionContext, publicId: string, meta: RequestMeta) {
  const buyer = buyerOf(ctx);
  const access = await writable(ctx, publicId);
  const flags = await getFlags();
  await runTradeTransaction(
    async (t) => {
      const inq = await lockInquiry(t, access.id);
      if (inq.deletedAt) throw notFound("Inquiry");
      if (!OPEN.includes(inq.status)) {
        throw refused(inq.status, "request_quotation", "A quotation can only be requested on an open inquiry.");
      }
      // BR-INQ-05: status unchanged; the stored quote-request marker is set.
      await t.tx.inquiry.update({ where: { id: inq.id }, data: { quoteRequested: true } });
      await audit(t.tx, {
        actor: actorOf(ctx, "buyer"),
        action: "inquiry.quotation_requested",
        entityType: "Inquiry",
        entityId: inq.id,
        entityPublicId: inq.publicId,
        after: { status: inq.status, quoteRequested: true },
        meta,
      });
      await notifyTrade(
        t,
        "inquiry.quotation_requested",
        { kind: "supplier", companyId: inq.supplierId, permission: "supplier.inquiries.view" },
        { inquiryPublicId: inq.publicId, companyName: buyer.companyName },
        { held: !!inq.heldAt, data: { inquiryId: inq.publicId } },
      );
    },
    { flags },
  );
  return buyerInquiryDto(ctx, access.id);
}

// ---- INQ-08 convert to RFQ ---------------------------------------------------------------------------------------

const escapeHtml = (v: string) =>
  v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** The buyer's first message as plain paragraphs (blank line = new paragraph, line break kept), sanitised. */
export function plainToParagraphs(text: string): string | null {
  const html = text
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
  return sanitizeRichText(html) || null;
}

export async function convertInquiryToRfq(ctx: SessionContext, publicId: string, meta: RequestMeta) {
  const access = await writable(ctx, publicId);
  // RFQ-01 rights as well (held by the same roles; contract INQ-08).
  if (!can(ctx.principal, "buyer.rfqs.write", { buyerCompanyId: access.buyerCompanyId })) throw forbidden("missing_permission");
  const flags = await getFlags();
  const actor = actorOf(ctx, "buyer");
  const source = await db().inquiry.findUniqueOrThrow({
    where: { id: access.id },
    select: {
      quantity: true,
      unit: true,
      product: { select: { name: true, category: { select: { id: true, status: true, visibility: true } } } },
    },
  });
  const [first] = await db().$queryRaw<{ body: string }[]>`
    SELECT m.body FROM inquiries i JOIN messages m ON ${visibleInquiryMessageSql("buyer", "m", "i")}
     WHERE i.id = ${access.id}::uuid AND ${messageSideSql("m", "i")} = 'buyer'
     ORDER BY m.created_at ASC, m.id ASC LIMIT 1`;
  // `categoryId` = the product's category while it is still selectable for an RFQ (RFQ-01 rule: active; a Hidden
  // category only while FF_CATEGORY_HIDDEN_RULES is off, B-52), else null.
  const c = source.product?.category;
  const categoryId = c && c.status === "active" && !(flags.FF_CATEGORY_HIDDEN_RULES && c.visibility === "hidden") ? c.id : null;
  const productName = source.product?.name.trim();
  const title = (productName && productName.length >= 3 ? productName : `Inquiry ${access.publicId}`).slice(0, 200);

  const { rfqPublicId } = await runTradeTransaction(
    async (t) => {
      const inq = await lockInquiry(t, access.id);
      if (inq.deletedAt) throw notFound("Inquiry");
      const rfqId = randomUUID();
      // ADR-008: open → converted_rfq (BR-INQ-06); any other status, including a repeat, is 409 before anything is written.
      await move(t, "inquiry", inq, {
        to: "converted_rfq",
        action: "convert_to_rfq",
        actor,
        metadata: { rfqId },
        meta,
      });
      const rfq = await t.tx.rfq.create({
        data: {
          id: rfqId,
          buyerCompanyId: inq.buyerCompanyId,
          createdById: ctx.user.id,
          title,
          categoryId,
          description: first ? plainToParagraphs(first.body) : null,
          quantity: source.quantity,
          unit: source.unit,
          sourceInquiryId: inq.id,
          status: "draft",
          version: 1,
        },
        select: { publicId: true },
      });
      await audit(t.tx, {
        actor,
        action: "rfq.created",
        entityType: "Rfq",
        entityId: rfqId,
        entityPublicId: rfq.publicId,
        after: {
          status: "draft",
          title,
          categoryId,
          quantity: source.quantity,
          unit: source.unit,
          sourceInquiryId: inq.publicId,
        },
        meta,
      });
      return { rfqPublicId: rfq.publicId };
    },
    { flags },
  );
  return {
    inquiry: { id: access.publicId, status: "converted_rfq" as const },
    rfq: await getBuyerRfq(ctx, rfqPublicId),
  };
}

// ---- INQ-09 close -------------------------------------------------------------------------------------------------

export async function closeBuyerInquiry(ctx: SessionContext, publicId: string, meta: RequestMeta) {
  const buyer = buyerOf(ctx);
  const access = await writable(ctx, publicId);
  const flags = await getFlags();
  await runTradeTransaction(
    async (t) => {
      const inq = await lockInquiry(t, access.id);
      if (inq.deletedAt) throw notFound("Inquiry");
      // ADR-008: open → closed (BR-INQ-08); any other status (including a repeat) is 409 from the machine.
      await move(t, "inquiry", inq, {
        to: "closed",
        action: "close",
        actor: actorOf(ctx, "buyer"),
        data: { closedAt: t.at, closedById: ctx.user.id },
        after: { closedAt: t.at.toISOString() },
        meta,
      });
      // BR-NOT-20 (proposed, B-68): only with FF_NOTIFY_TRADE_EVENTS (trade-notify gate).
      await notifyTrade(
        t,
        "inquiry.closed_supplier",
        { kind: "supplier", companyId: inq.supplierId, permission: "supplier.inquiries.view" },
        { inquiryPublicId: inq.publicId, companyName: buyer.companyName },
        { held: !!inq.heldAt, data: { inquiryId: inq.publicId } },
      );
    },
    { flags },
  );
  return buyerInquiryDto(ctx, access.id);
}

// ---- INQ-10 report ------------------------------------------------------------------------------------------------

export async function reportInquiry(
  ctx: SessionContext,
  publicId: string,
  input: { reason: (typeof TRADE_FLAG_REASONS)[number]; note?: string },
  meta: RequestMeta,
) {
  const buyer = buyerOf(ctx);
  const access = await writable(ctx, publicId);
  const flags = await getFlags();
  const note = input.note?.trim() || null;
  return runTradeTransaction(
    async (t) => {
      // The inquiry lock serialises reports of one inquiry (one open report per buyer company, BR-INQ-14).
      const inq = await lockInquiry(t, access.id);
      if (inq.deletedAt) throw notFound("Inquiry");
      const open = await t.tx.flagHit.findFirst({
        where: {
          targetType: "inquiry",
          targetId: inq.id,
          ruleId: null,
          status: "open",
          details: { path: ["reportedByBuyerCompanyId"], equals: buyer.companyId },
        },
        select: { id: true },
      });
      if (open) throw conflict("already_exists", "You already reported this inquiry. Our team is reviewing it.");
      const hit = await t.tx.flagHit.create({
        data: {
          targetType: "inquiry",
          targetId: inq.id,
          ruleId: null,
          reasonCode: input.reason,
          createdById: ctx.user.id,
          action: "flag",
          status: "open",
          reason: note ?? `Reported by the buyer: ${input.reason.replace(/_/g, " ")}`,
          details: { source: "buyer_report", inquiryId: inq.publicId, reportedByBuyerCompanyId: buyer.companyId },
        },
        select: { id: true, reasonCode: true, status: true, createdAt: true },
      });
      await audit(t.tx, {
        actor: actorOf(ctx, "buyer"),
        action: "inquiry.reported",
        entityType: "Inquiry",
        entityId: inq.id,
        entityPublicId: inq.publicId,
        after: { flagHitId: hit.id, reason: input.reason, hasNote: note !== null },
        meta,
      });
      return { id: hit.id, reason: input.reason, status: "open" as const, createdAt: hit.createdAt.toISOString() };
    },
    { flags },
  );
}
