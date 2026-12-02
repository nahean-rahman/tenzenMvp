// BQT-08/09 and SQT-13/14: the B-71 quotation thread (BR-RFQ-18 proposed). Served only while FF_RFQ_MESSAGES is on
// (the routes are wrapped in flagGate: off → 404 for every caller). Contract: docs/api/openapi.yaml (T3-03).
//
// - One thread per non-draft RFQ head quotation between the addressed buyer company and the quoting supplier
//   (`messages.thread_type = quotation`, `thread_id` = the head row; trade-access `quotationHasThread`). An inquiry
//   quotation, a draft, a revision snapshot id, another company's quotation and an unknown id are all 404.
// - Who: the reader arms of trade-access `canReadQuotation` (supplier: `supplier.quotations.view` for the quoting
//   supplier; buyer: `buyerCanReadQuotation`, never a draft). Writes need `supplier.quotations.write` for the quoting
//   supplier (403 `supplier_suspended` for a suspended company, B-25 off-behaviour) or `buyer.quotations.respond` for
//   the buyer company. The routes check the keys; impersonation is refused by the route wrapper before any write.
// - Paging as INQ-04 (newest page first, items oldest first, `nextCursor` = older). No internal notes; messages held by
//   a D-09 rule (FF_TRADE_HOLD, B-70) are returned to neither party until released; read receipts are not tracked
//   (`readAt` null, B-71 default).
// - Attachments: the caller's own ready `inquiry_attachment` uploads (BR-FILE-03, inquiry-threads.ts helpers). Their
//   files are NOT served by UPL-05 to the other party until ADR-009 is amended for quotation threads (uploads.ts only
//   resolves inquiry-thread messages), the documented condition before FF_RFQ_MESSAGES may go on.
// - D-09 `message` rules flag (and with FF_TRADE_HOLD hold) a message; it is never blocked (BR-PRD-12). No
//   notification (08 §L has no such event; B-71 adds none). Audit `quotation.message_sent` on the quotation.
// - BR-RFQ-13: the supplier never sees who on the buyer side wrote a message (the RFQ buyer stays anonymous).
import { randomUUID } from "node:crypto";
import { Prisma, type DbOrTx } from "@tenzen/db";
import { can, type InquiryMessageCreateInput } from "@tenzen/shared";
import { actorOf, audit, type RequestMeta } from "../audit";
import { now } from "../clock";
import { db } from "../db";
import { getFlags } from "../flags";
import { notFound } from "../http/errors";
import type { SessionContext } from "../session";
import {
  assertInquiryUploads,
  attachInquiryUploads,
  inquiryMessageDto,
  messageCursor,
  readMessageCursor,
  recordMessageHits,
  toThreadRow,
  tradeAttachments,
  type MessageQueryRow,
} from "./inquiry-threads";
import { supplierWriter } from "./supplier-quotations";
import {
  buyerCanReadQuotation,
  canReadQuotation,
  quotationHasThread,
  quotationMessageSideSql,
  visibleQuotationMessageSql,
  type InquiryParty,
} from "./trade-access";

/** The name the supplier sees for buyer-side senders (BR-RFQ-13: the RFQ buyer's identity stays hidden). */
const RFQ_BUYER_SENDER = "Buyer";

interface ThreadHead {
  id: string;
  publicId: string;
  supplierId: string;
  buyerCompanyId: string;
}

/**
 * The head quotation whose thread `party` may use, else 404: it must have a thread (RFQ, non-draft) and the caller must
 * read it through that party's arm of canReadQuotation; `write` also needs the party's write key for that company.
 */
async function threadHead(ctx: SessionContext, publicId: string, party: InquiryParty, write: boolean): Promise<ThreadHead> {
  const q = await db().quotation.findFirst({
    where: { publicId, parentQuotationId: null },
    select: { id: true, publicId: true, supplierId: true, buyerCompanyId: true, status: true, rfqId: true, parentQuotationId: true },
  });
  if (!q || !quotationHasThread(q)) throw notFound("Quotation");
  const readable = party === "supplier" ? canReadQuotation(ctx, q) === "supplier" : buyerCanReadQuotation(ctx, q);
  if (!readable) throw notFound("Quotation");
  if (write) {
    const ok =
      party === "supplier"
        ? can(ctx.principal, "supplier.quotations.write", { supplierCompanyId: q.supplierId })
        : can(ctx.principal, "buyer.quotations.respond", { buyerCompanyId: q.buyerCompanyId });
    if (!ok) throw notFound("Quotation");
  }
  return q;
}

/** The thread's messages either party may see, newest first; `where` narrows further (cursor, one id). */
function threadRows(tx: DbOrTx, quotationId: string, where: Prisma.Sql, limit: number): Promise<MessageQueryRow[]> {
  return tx.$queryRaw<MessageQueryRow[]>`
    SELECT m.id::text AS id, m.body, ${quotationMessageSideSql("m", "q")} AS side, m.sender_id::text AS sender_id,
           u.name AS sender_name, m.is_internal, m.attachment_file_ids::text[] AS files,
           NULL::timestamptz AS read_at, m.created_at
      FROM quotations q
      JOIN messages m ON ${visibleQuotationMessageSql("m", "q")}
      LEFT JOIN users u ON u.id = m.sender_id
     WHERE q.id = ${quotationId}::uuid ${where}
     ORDER BY m.created_at DESC, m.id DESC
     LIMIT ${limit}`;
}

const otherNameFor = (party: InquiryParty) => (party === "supplier" ? RFQ_BUYER_SENDER : null);

// ---- BQT-08 / SQT-13 list ---------------------------------------------------------------------------------------------

export async function listQuotationMessages(
  ctx: SessionContext,
  party: InquiryParty,
  publicId: string,
  query: { cursor?: string; limit: number },
) {
  const head = await threadHead(ctx, publicId, party, false);
  const cursor = readMessageCursor(query.cursor);
  const where = cursor ? Prisma.sql`AND (m.created_at, m.id) < (${cursor.at}, ${cursor.id}::uuid)` : Prisma.empty;
  const rows = await threadRows(db(), head.id, where, query.limit + 1);
  const page = rows.slice(0, query.limit);
  const files = await tradeAttachments(db(), page.flatMap((r) => r.files));
  const last = page[page.length - 1];
  return {
    items: [...page].reverse().map((r) => inquiryMessageDto(toThreadRow(r), party, ctx.user.id, files, otherNameFor(party))),
    nextCursor: rows.length > query.limit && last ? messageCursor(last.created_at, last.id) : null,
  };
}

// ---- BQT-09 / SQT-14 post ---------------------------------------------------------------------------------------------

export async function postQuotationMessage(
  ctx: SessionContext,
  party: InquiryParty,
  publicId: string,
  input: InquiryMessageCreateInput,
  meta: RequestMeta,
) {
  // Supplier: the caller's company must not be suspended (403 before the ownership lookup, as SQT-04…07).
  const supplier = party === "supplier" ? await supplierWriter(ctx) : null;
  const head = await threadHead(ctx, publicId, party, true);
  if (supplier && supplier.companyId !== head.supplierId) throw notFound("Quotation");
  const uploadIds = input.attachmentUploadIds ?? [];
  await assertInquiryUploads(db(), ctx.user.id, uploadIds);
  const flags = await getFlags();
  const at = now();
  const messageId = randomUUID();

  await db().$transaction(async (tx) => {
    await tx.message.create({
      data: {
        id: messageId,
        threadType: "quotation",
        threadId: head.id,
        senderId: ctx.user.id,
        body: input.body,
        attachmentFileIds: uploadIds,
        createdAt: at,
      },
    });
    await attachInquiryUploads(tx, ctx.user.id, uploadIds, messageId);
    const { hits, holdHitId } = await recordMessageHits(
      tx,
      { id: messageId, quotationPublicId: head.publicId, body: input.body, attachments: uploadIds.length, at },
      { tradeHold: flags.FF_TRADE_HOLD },
    );
    await audit(tx, {
      actor: actorOf(ctx, party),
      action: "quotation.message_sent",
      entityType: "Quotation",
      entityId: head.id,
      entityPublicId: head.publicId,
      after: { messageId, attachmentCount: uploadIds.length, ...(holdHitId ? { held: true } : {}) },
      metadata: { messageId, flagHits: hits.map((h) => h.ruleId) },
      meta,
    });
  });

  // The sender's own write result (also when a D-09 hold kept it from the thread: lists omit it until released, B-70).
  const files = await tradeAttachments(db(), uploadIds);
  const message = inquiryMessageDto(
    {
      id: messageId,
      body: input.body,
      side: party,
      senderId: ctx.user.id,
      senderName: ctx.user.name,
      isInternal: false,
      attachmentFileIds: uploadIds,
      readAt: null,
      createdAt: at,
    },
    party,
    ctx.user.id,
    files,
  );
  return { message, quotationId: head.publicId };
}
