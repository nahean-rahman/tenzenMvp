// T4-17: the order thread (BR-ORD-22; `messages.thread_type = order`, `thread_id` = the order's id), one service for
// both sides: ORD-09 / ORD-10 (buyer) and SORD-11 / SORD-12 (supplier). Who may read a message is decided only by
// order-access (`orderReadVia`, `orderThreadMessagesWhere`, `orderMessageSideSql`); the write gates are order-access
// `assertOrderWriteAllowed` (BR-IMP-02) and `assertSupplierOrderWriteAllowed` (BR-SUP-04 with B-25 / B-90).
//
// - Readers: buyer `buyer.orders.view` (owner, manager, viewer), supplier `supplier.orders.view` (all six roles). A
//   buyer's own Draft (D6) has no counterpart: the buyer sees an empty thread and cannot post (409), the supplier gets
//   404 (it cannot read that order at all).
// - Writers: buyer `buyer.orders.place`, supplier `supplier.orders.update` (owner, manager, sales; scope §3).
//   Terminal orders keep their thread open. Attachments: the caller's own `order_message_attachment` uploads
//   (BR-FILE-03), attached in the same transaction. Audit `order.message_sent`; no notification (08 §L has no
//   order-message event).
// - SORD-05 change requests are thread messages too; their kind comes from the `order.changes_requested` audit row
//   (`metadata.messageId`), written by the supplier order service.
import { InvalidTransitionError, can, type OrderMessageCreateInput, type PermissionKey } from "@tenzen/shared";
import { actorOf, audit, type RequestMeta } from "../audit";
import { db } from "../db";
import { getFlags } from "../flags";
import { notFound } from "../http/errors";
import type { SessionContext } from "../session";
import {
  assertOrderWriteAllowed,
  assertSupplierOrderWriteAllowed,
  buyerCanReadOrder,
  isBuyerCartDraft,
  orderAccessSelect,
  orderMessageSideSql,
  orderThreadMessagesWhere,
  supplierCanReadOrder,
  type OrderAccessRow,
} from "./order-access";
import { lockOrders, type OrderCaller } from "./order-state";
import { assertOrderUploads, attachOrderUploads } from "./order-uploads";
import { tradeAttachments } from "./inquiry-threads";
import { offsetCursor, readOffset } from "./paging";
import { runTradeTransaction } from "./trade-state";

export type OrderSide = "buyer" | "supplier";

const WRITE_KEY: Record<OrderSide, PermissionKey> = { buyer: "buyer.orders.place", supplier: "supplier.orders.update" };
export const CHANGE_REQUEST_AUDIT_ACTION = "order.changes_requested";

type Row = OrderAccessRow & { id: string; publicId: string };

/** The order as `side` reads it (order-access), else 404; with `write`, the side's write key on the order too. */
async function sideOrder(ctx: SessionContext, side: OrderSide, publicId: string, write = false): Promise<Row> {
  const row = await db().order.findUnique({ where: { publicId }, select: orderAccessSelect });
  const readable = row && (side === "buyer" ? buyerCanReadOrder(ctx, row) : supplierCanReadOrder(ctx, row));
  if (!row || !readable) throw notFound("Order");
  if (write) {
    const scope = side === "buyer" ? { buyerCompanyId: row.buyerCompanyId } : { supplierCompanyId: row.supplierId };
    if (!can(ctx.principal, WRITE_KEY[side], scope)) throw notFound("Order");
  }
  return row;
}

interface ThreadRow {
  id: string;
  body: string;
  side: "buyer" | "supplier" | "system" | "unknown";
  sender_id: string | null;
  attachment_file_ids: string[];
  created_at: Date;
}

/** components/schemas/OrderMessage for rows already filtered by order-access (one batch). */
async function messageDtos(ctx: SessionContext, order: Row, rows: readonly ThreadRow[]) {
  const client = db();
  const senderIds = [...new Set(rows.map((r) => r.sender_id).filter((x): x is string => !!x))];
  const users = senderIds.length ? await client.user.findMany({ where: { id: { in: senderIds } }, select: { id: true, name: true } }) : [];
  const names = new Map(users.map((u) => [u.id, u.name]));
  const [buyer, supplier] = await Promise.all([
    client.buyerCompany.findUnique({ where: { id: order.buyerCompanyId }, select: { name: true } }),
    client.supplierCompany.findUnique({ where: { id: order.supplierId }, select: { legalName: true, brandName: true } }),
  ]);
  const companyOf = { buyer: buyer?.name ?? null, supplier: supplier ? supplier.brandName?.trim() || supplier.legalName : null };
  const changeRequests = rows.length
    ? await client.auditLog.findMany({ where: { action: CHANGE_REQUEST_AUDIT_ACTION, entityType: "Order", entityId: order.id }, select: { metadata: true } })
    : [];
  const crIds = new Set(changeRequests.map((a) => (a.metadata as { messageId?: unknown } | null)?.messageId).filter((x): x is string => typeof x === "string"));
  const files = await tradeAttachments(client, rows.flatMap((r) => r.attachment_file_ids));
  return rows.map((r) => {
    // A sender who has since left the company (or staff) keeps their name; their side is unknown, shown as system.
    const side = r.side === "unknown" ? "system" : r.side;
    const companyName = side === "buyer" || side === "supplier" ? companyOf[side] : null;
    return {
      id: r.id,
      body: r.body,
      side,
      kind: crIds.has(r.id) ? ("change_request" as const) : ("message" as const),
      sender: r.sender_id ? { id: r.sender_id, name: names.get(r.sender_id) ?? companyName ?? "Former member", companyName } : null,
      isMine: r.sender_id === ctx.user.id,
      attachments: r.attachment_file_ids.map((id) => files.get(id)).filter((a): a is NonNullable<typeof a> => !!a),
      createdAt: r.created_at.toISOString(),
    };
  });
}

// ---- ORD-09 / SORD-11 list ------------------------------------------------------------------------------------------
/** Newest page first, items oldest first within the page; `cursor` pages to older messages. */
export async function listOrderMessages(ctx: SessionContext, side: OrderSide, publicId: string, q: { cursor?: string; limit: number }) {
  const order = await sideOrder(ctx, side, publicId);
  const offset = readOffset(q.cursor);
  // D6: a buyer's own Draft has no thread yet.
  if (isBuyerCartDraft(order)) return { items: [], nextCursor: null };
  const where = orderThreadMessagesWhere(order.id);
  const ids = await db().message.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: offset,
    take: q.limit + 1,
    select: { id: true },
  });
  const page = ids.slice(0, q.limit).map((m) => m.id);
  const rows = page.length
    ? await db().$queryRaw<ThreadRow[]>`
        SELECT m.id::text AS id, m.body, ${orderMessageSideSql("m", "o")} AS side, m.sender_id::text AS sender_id,
               COALESCE(m.attachment_file_ids, '{}')::text[] AS attachment_file_ids, m.created_at
          FROM messages m JOIN orders o ON o.id = m.thread_id
         WHERE m.id = ANY(${page}::uuid[])
         ORDER BY m.created_at ASC, m.id ASC`
    : [];
  return { items: await messageDtos(ctx, order, rows), nextCursor: ids.length > q.limit ? offsetCursor(offset + q.limit) : null };
}

// ---- ORD-10 / SORD-12 post ------------------------------------------------------------------------------------------
export async function postOrderMessage(ctx: SessionContext, side: OrderSide, publicId: string, input: OrderMessageCreateInput, meta: RequestMeta) {
  assertOrderWriteAllowed(ctx);
  const order = await sideOrder(ctx, side, publicId, true);
  const membership = ctx.memberships.find((m) => m.companyKind === side);
  const caller: OrderCaller = {
    by: WRITE_KEY[side],
    audit: actorOf(ctx, side),
    party: { kind: side, userId: ctx.user.id, companyId: membership?.companyId ?? null },
    meta,
    impersonation: ctx.impersonation ?? undefined,
  };
  const uploads = input.attachmentUploadIds ?? [];
  await assertOrderUploads(db(), ctx.user.id, "order_message_attachment", uploads, "attachmentUploadIds", true);
  const flags = await getFlags();
  const id = await runTradeTransaction(
    async (t) => {
      const locked = (await lockOrders(t, [order.id]))[0];
      if (!locked || locked.deletedAt) throw notFound("Order");
      // A buyer's own Draft has no counterpart yet (D6): 409, attemptedAction `message`.
      if (isBuyerCartDraft(locked)) throw new InvalidTransitionError("order", locked.status, locked.status, "message");
      if (side === "supplier") {
        const s = await t.tx.supplierCompany.findUnique({ where: { id: locked.supplierId }, select: { status: true } });
        assertSupplierOrderWriteAllowed(ctx, { status: locked.status, onHoldFromStatus: locked.onHoldFromStatus, supplierStatus: s?.status ?? "suspended" }, t.flags);
      }
      const m = await t.tx.message.create({
        data: { threadType: "order", threadId: locked.id, senderId: ctx.user.id, body: input.body, attachmentFileIds: [...uploads], createdAt: t.at },
        select: { id: true },
      });
      await attachOrderUploads(t.tx, ctx.user.id, "order_message_attachment", uploads, m.id);
      await audit(t.tx, {
        actor: caller.audit,
        action: "order.message_sent",
        entityType: "Order",
        entityId: locked.id,
        entityPublicId: locked.publicId,
        metadata: { messageId: m.id, side, attachments: uploads.length },
        meta,
      });
      return m.id;
    },
    { flags },
  );
  const rows = await db().$queryRaw<ThreadRow[]>`
    SELECT m.id::text AS id, m.body, ${orderMessageSideSql("m", "o")} AS side, m.sender_id::text AS sender_id,
           COALESCE(m.attachment_file_ids, '{}')::text[] AS attachment_file_ids, m.created_at
      FROM messages m JOIN orders o ON o.id = m.thread_id
     WHERE m.id = ${id}::uuid`;
  const [message] = await messageDtos(ctx, order, rows);
  return { message: message! };
}
