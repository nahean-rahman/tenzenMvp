// ADR-009 item 1 (trade-access, inquiry part): the ONLY implementation of "may this caller see this inquiry / this
// inquiry message". INQ-02/03/04/06, SINQ-01/02/03/05, ATRD-01/02 and UPL-05 (`inquiry_attachment` on a Message) call
// these functions; a second copy of the party rules elsewhere is a blocking review finding.
//
// Readers of an inquiry (not soft-deleted):
// - Buyer: `buyer.inquiries.view` for `inquiry.buyer_company_id` (any status, also while the inquiry is held: the buyer
//   company sent it).
// - Supplier: `supplier.inquiries.view` for `inquiry.supplier_id`, except while the inquiry is held (`held_at` set by a
//   D-09 `hold` rule, FF_TRADE_HOLD, ADR-008 §8): held items fail the other party's read predicates until ATRD-13.
// - Staff: `admin.trade.view` (ADR-009; held or not).
// Readers of a message of the inquiry thread (`thread_type = inquiry`, not soft-deleted):
// - Internal note (`is_internal`, BR-INQ-09): only the supplier team (`supplier.inquiries.view` for the inquiry's
//   supplier). Never the buyer and never staff ("visible only to the supplier team").
// - Held message (`held_at` set, FF_TRADE_HOLD): the sender's company and staff only; the other party after release.
// - Otherwise: whoever may read the inquiry.
//
// Message side. `messages` has no side column: the side is derived from the sender (one SQL expression, `messageSideSql`,
// used by every list, count, read receipt and single-row check):
//   no sender → `system`; internal note → `supplier`; sender is a member of the inquiry's buyer company, or the user who
//   created the inquiry → `buyer`; sender is a member of the inquiry's supplier company → `supplier`; otherwise
//   `unknown` (a sender who has since left the company). An `unknown` message is "the other party" for display and read
//   receipts on both sides, and a held `unknown` message is visible to staff only (never leaked to the wrong party).
import { Prisma, type DbOrTx } from "@tenzen/db";
import { can, type Principal } from "@tenzen/shared";

export type InquiryParty = "buyer" | "supplier";
export type MessageSide = "buyer" | "supplier" | "system" | "unknown";

/** The inquiry columns the predicates read. */
export interface InquiryAccessRow {
  buyerCompanyId: string;
  supplierId: string;
  heldAt: Date | null;
  deletedAt: Date | null;
}

/** The message columns the predicates read (`side` from messageSideSql / messageSideOf). */
export interface InquiryMessageAccessRow {
  threadType: string;
  isInternal: boolean;
  heldAt: Date | null;
  deletedAt: Date | null;
  side: MessageSide;
}

type Caller = { principal: Principal };

export const inquiryAccessSelect = {
  id: true,
  publicId: true,
  buyerCompanyId: true,
  supplierId: true,
  createdById: true,
  status: true,
  heldAt: true,
  deletedAt: true,
} as const satisfies Prisma.InquirySelect;

/** Buyer path: `buyer.inquiries.view` for the inquiry's buyer company. */
export function buyerCanReadInquiry(ctx: Caller, row: InquiryAccessRow): boolean {
  return !row.deletedAt && can(ctx.principal, "buyer.inquiries.view", { buyerCompanyId: row.buyerCompanyId });
}

/** Supplier path: `supplier.inquiries.view` for the inquiry's supplier, never while the inquiry is held. */
export function supplierCanReadInquiry(ctx: Caller, row: InquiryAccessRow): boolean {
  return (
    !row.deletedAt &&
    !row.heldAt &&
    can(ctx.principal, "supplier.inquiries.view", { supplierCompanyId: row.supplierId })
  );
}

/** Staff path: `admin.trade.view` (2FA is part of `can` for staff keys). */
export function staffCanReadInquiry(ctx: Caller, row: InquiryAccessRow): boolean {
  return !row.deletedAt && can(ctx.principal, "admin.trade.view");
}

/** May the caller see this inquiry (any path)? */
export function canReadInquiry(ctx: Caller, row: InquiryAccessRow): boolean {
  return buyerCanReadInquiry(ctx, row) || supplierCanReadInquiry(ctx, row) || staffCanReadInquiry(ctx, row);
}

/** Is a message of this side visible to `party` (internal notes and holds)? Staff use `reader = "staff"`. */
export function messageVisibleTo(reader: InquiryParty | "staff", m: Omit<InquiryMessageAccessRow, "threadType" | "deletedAt">): boolean {
  if (m.isInternal) return reader === "supplier";
  if (m.heldAt) return reader === "staff" || m.side === reader;
  return true;
}

export type InquiryMessageReadVia = InquiryParty | "staff";

/**
 * How the caller may see this message of the inquiry thread (and so its attachments): through the buyer or supplier
 * party, as staff, or not at all (null; the caller answers 404).
 */
export function inquiryMessageReadVia(ctx: Caller, inquiry: InquiryAccessRow, m: InquiryMessageAccessRow): InquiryMessageReadVia | null {
  if (m.threadType !== "inquiry" || m.deletedAt || inquiry.deletedAt) return null;
  // The buyer company sent a held inquiry, so its buyer still reads it; the supplier does not (supplierCanReadInquiry).
  if (buyerCanReadInquiry(ctx, inquiry) && messageVisibleTo("buyer", m)) return "buyer";
  if (supplierCanReadInquiry(ctx, inquiry) && messageVisibleTo("supplier", m)) return "supplier";
  return staffCanReadInquiry(ctx, inquiry) && messageVisibleTo("staff", m) ? "staff" : null;
}

/** May the caller see this message of the inquiry thread (and so its attachments)? */
export function canReadInquiryMessage(ctx: Caller, inquiry: InquiryAccessRow, m: InquiryMessageAccessRow): boolean {
  return inquiryMessageReadVia(ctx, inquiry, m) !== null;
}

// ---- SQL builders ------------------------------------------------------------------------------------------------

const ident = (alias: string) => Prisma.raw(`"${alias.replace(/"/g, "")}"`);

/**
 * The side of message `m` in the thread of inquiry `i` (see the header). Both aliases must be in scope: `m` a row of
 * `messages`, `i` a row of `inquiries`.
 */
export function messageSideSql(m = "m", i = "i"): Prisma.Sql {
  const M = ident(m);
  const I = ident(i);
  return Prisma.sql`(CASE
    WHEN ${M}.sender_id IS NULL THEN 'system'
    WHEN ${M}.is_internal THEN 'supplier'
    WHEN ${M}.sender_id = ${I}.created_by_id OR EXISTS (
      SELECT 1 FROM memberships mb_side
       WHERE mb_side.user_id = ${M}.sender_id AND mb_side.company_kind = 'buyer'
         AND mb_side.buyer_company_id = ${I}.buyer_company_id) THEN 'buyer'
    WHEN EXISTS (
      SELECT 1 FROM memberships mb_side
       WHERE mb_side.user_id = ${M}.sender_id AND mb_side.company_kind = 'supplier'
         AND mb_side.supplier_company_id = ${I}.supplier_id) THEN 'supplier'
    ELSE 'unknown' END)`;
}

/** Buyer list scope (INQ-02): the company's inquiries, soft-deleted excluded. Alias `i`. */
export function buyerInquiryScopeSql(buyerCompanyId: string, i = "i"): Prisma.Sql {
  const I = ident(i);
  return Prisma.sql`${I}.buyer_company_id = ${buyerCompanyId}::uuid AND ${I}.deleted_at IS NULL`;
}

/** Supplier list scope (SINQ-01): the company's inquiries, soft-deleted and held ones excluded. Alias `i`. */
export function supplierInquiryScopeSql(supplierId: string, i = "i"): Prisma.Sql {
  const I = ident(i);
  return Prisma.sql`${I}.supplier_id = ${supplierId}::uuid AND ${I}.deleted_at IS NULL AND ${I}.held_at IS NULL`;
}

/** Prisma forms of the list scopes. */
export const buyerInquiryWhere = (buyerCompanyId: string): Prisma.InquiryWhereInput => ({ buyerCompanyId, deletedAt: null });
export const supplierInquiryWhere = (supplierId: string): Prisma.InquiryWhereInput => ({ supplierId, deletedAt: null, heldAt: null });

/**
 * Messages of inquiry `i` that `reader` may see (messageVisibleTo in SQL). Alias `m` for messages, `i` for the
 * inquiry. Internal notes are filtered here, in SQL, never in the UI (BR-INQ-09).
 */
export function visibleInquiryMessageSql(reader: InquiryParty | "staff", m = "m", i = "i"): Prisma.Sql {
  const M = ident(m);
  const I = ident(i);
  const base = Prisma.sql`${M}.thread_type = 'inquiry' AND ${M}.thread_id = ${I}.id AND ${M}.deleted_at IS NULL`;
  if (reader === "supplier") {
    return Prisma.sql`${base} AND (${M}.held_at IS NULL OR ${messageSideSql(m, i)} = 'supplier')`;
  }
  if (reader === "staff") return Prisma.sql`${base} AND ${M}.is_internal = false`;
  return Prisma.sql`${base} AND ${M}.is_internal = false AND (${M}.held_at IS NULL OR ${messageSideSql(m, i)} = 'buyer')`;
}

/**
 * Messages of inquiry `i` that `reader` sees as written by the OTHER party (unread counts, read receipts): visible to
 * the reader, not internal, not system and not the reader's own side.
 */
export function otherPartyMessageSql(reader: InquiryParty, m = "m", i = "i"): Prisma.Sql {
  const M = ident(m);
  return Prisma.sql`${visibleInquiryMessageSql(reader, m, i)} AND ${M}.is_internal = false
    AND ${messageSideSql(m, i)} NOT IN ('system', ${reader})`;
}

/** The side of one message (single-row checks, e.g. UPL-05): null when the message or its inquiry is missing. */
export async function messageSideOf(tx: DbOrTx, messageId: string): Promise<MessageSide | null> {
  const rows = await tx.$queryRaw<{ side: MessageSide }[]>`
    SELECT ${messageSideSql("m", "i")} AS side
      FROM messages m JOIN inquiries i ON i.id = m.thread_id
     WHERE m.id = ${messageId}::uuid AND m.thread_type = 'inquiry'`;
  return rows[0]?.side ?? null;
}
