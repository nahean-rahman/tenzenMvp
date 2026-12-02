// ADR-010 item 9 (order-access, message part): the order thread (`messages.thread_type = order`, `thread_id` = the
// order's id; ORD-09/10, SORD-05/11/12). Readers are both parties and staff with `admin.orders.view`, i.e. the readers
// of the order. Order threads have no internal notes (staff notes are `trade_notes`, staff-only): a message flagged
// internal on an order thread is shown to nobody, so a crafted row can never leak. A buyer's cart Draft (D6) has no
// supplier reader, so its thread is buyer-only.
import { Prisma } from "@tenzen/db";
import type { Principal } from "@tenzen/shared";
import { orderReadVia, type OrderAccessRow, type OrderReadVia } from "./order";

type Caller = { principal: Principal };

/** The message columns the predicate reads. */
export interface OrderMessageAccessRow {
  threadType: string;
  threadId: string;
  isInternal: boolean;
  deletedAt: Date | null;
}

/** How the caller may read this message of the order's thread (and so its attachments), or null (404). */
export function orderMessageReadVia(ctx: Caller, order: OrderAccessRow & { id: string }, m: OrderMessageAccessRow): OrderReadVia | null {
  if (m.threadType !== "order" || m.threadId !== order.id || m.deletedAt || m.isInternal) return null;
  return orderReadVia(ctx, order);
}

/** ORD-09 / SORD-11: the messages of the order's thread any reader of the order sees. */
export function orderThreadMessagesWhere(orderId: string): Prisma.MessageWhereInput {
  return { threadType: "order", threadId: orderId, deletedAt: null, isInternal: false };
}

const ident = (alias: string) => Prisma.raw(`"${alias.replace(/"/g, "")}"`);

/**
 * The side of message `m` of the thread of order `o` (aliases: `m` a row of `messages`, `o` a row of `orders`): no
 * sender → `system`; a member of the order's buyer company → `buyer`; a member of its supplier → `supplier`;
 * otherwise `unknown` (a sender who has since left, or staff).
 */
export function orderMessageSideSql(m = "m", o = "o"): Prisma.Sql {
  const M = ident(m);
  const O = ident(o);
  return Prisma.sql`(CASE
    WHEN ${M}.sender_id IS NULL THEN 'system'
    WHEN EXISTS (SELECT 1 FROM memberships mb_side
                  WHERE mb_side.user_id = ${M}.sender_id AND mb_side.company_kind = 'buyer'
                    AND mb_side.buyer_company_id = ${O}.buyer_company_id) THEN 'buyer'
    WHEN EXISTS (SELECT 1 FROM memberships mb_side
                  WHERE mb_side.user_id = ${M}.sender_id AND mb_side.company_kind = 'supplier'
                    AND mb_side.supplier_company_id = ${O}.supplier_id) THEN 'supplier'
    ELSE 'unknown' END)`;
}
