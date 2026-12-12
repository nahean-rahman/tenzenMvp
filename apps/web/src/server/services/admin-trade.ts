// ATRD-01…06: WF-067 trade monitoring reads for staff (06 §8, F-ADM-15). Cross-tenant console: the routes check
// `admin.trade.view` (Super Admin, Verification, Moderator, Operations, Disputes, Support; Finance none) and the staff
// 2FA + 30-minute idle window (route wrapper, BR-AUTH). Who may see a record is decided by `trade-access/*` (ADR-009):
// the staff arm of staffCanReadInquiry / canReadRfq / canReadQuotation; a soft-deleted inquiry or RFQ, an RFQ draft and
// a quotation revision snapshot are 404 like an unknown id. Supplier-team internal notes (`is_internal`) never reach
// staff (BR-INQ-09, `visibleInquiryMessageSql("staff")`).
//
// Signals (06 §8, TradeSignal):
// - `unanswered_48h` (BR-INQ-12): inquiry `sent` / `awaiting_supplier` with `first_replied_at` null, created > 48 h ago.
// - `zero_quotes_72h` (BR-RFQ-14): RFQ effectively `published` (stored `published`, deadline not passed) with
//   `quote_count = 0`, published > 72 h ago.
// - `flagged`: at least one open flag_hits row on the record or, for an inquiry, on one of its messages (rule hits,
//   staff flags ATRD-07, buyer reports INQ-10).
// - `held` (FF_TRADE_HOLD only): the inquiry / RFQ carries a hold mark, or one message of its thread (inquiry thread, or
//   the B-71 quotation thread of an RFQ quotation) is held and not hidden. Held items sort first in all three lists
//   while the flag is on (B-70). A quotation itself is never held; only its thread's messages can be.
// - `escalated` (FF_TRADE_ESCALATION only): the trade case has `escalated_at`.
// Asking for `held` / `escalated` (filter or signal) while its flag is off is 422 `not_available`.
//
// Shared helpers for the write side (admin-trade-actions.ts): record lookup, TradeFlag / TradeCase / InternalNote DTOs.
import { Prisma, type DbOrTx } from "@tenzen/db";
import {
  QUOTATION_OPEN,
  RFQ_LIVE,
  can,
  effectiveQuotationStatus,
  effectiveRfqStatus,
  type FlagKey,
  type InquiryStatus,
  type QuotationStatus,
  type RfqStatus,
  type TRADE_SIGNALS,
  type adminInquiriesQuerySchema,
  type adminQuotationsQuerySchema,
  type adminRfqsQuerySchema,
  tradeEntityParamsSchema,
  tradeFlagParamsSchema,
  tradeHoldParamsSchema,
} from "@tenzen/shared";
import type { z } from "zod";
import { isProductPublic, loadVisibility } from "../catalog/visibility";
import { now } from "../clock";
import { db } from "../db";
import { getFlags } from "../flags";
import { notFound, validationFailed } from "../http/errors";
import type { SessionContext } from "../session";
import { servedUrls, uploadIdOfPath } from "./catalog/cards";
import { tradeAttachments } from "./inquiry-threads";
import { offsetCursor, readOffset } from "./paging";
import { loadRfqDto } from "./rfqs";
import { dtoSelect as quotationDtoSelect, quotationVersionView } from "./supplier-quotations";
import {
  canReadQuotation,
  canReadRfq,
  inquiryAccessSelect,
  messageSideSql,
  quotationMessageSideSql,
  rfqAccessSelect,
  staffCanReadInquiry,
  visibleInquiryMessageSql,
  type MessageSide,
} from "./trade-access";
import { likePattern } from "./like";

type Flags = Record<FlagKey, boolean>;
export type TradeSignal = (typeof TRADE_SIGNALS)[number];
export type TradeKind = "inquiry" | "rfq" | "quotation";

const HOUR_MS = 3_600_000;
/** BR-INQ-12 and BR-RFQ-14 thresholds (06 §8). */
export const UNANSWERED_HOURS = 48;
export const ZERO_QUOTES_HOURS = 72;

// ---- Record lookup (paths) ---------------------------------------------------------------------------------------

/** ATRD-07…12 `entityType` path value → record kind. */
export const TRADE_PATH_KIND = { inquiries: "inquiry", rfqs: "rfq", quotations: "quotation" } as const;

/** ATRD-07…11 path (`entityType`, `entityId`); anything malformed is 404 like an unknown record. */
export function tradeEntityParam(params: Record<string, string>): { kind: TradeKind; entityId: string } {
  const r = tradeEntityParamsSchema.safeParse(params);
  if (!r.success) throw notFound("Resource");
  return { kind: TRADE_PATH_KIND[r.data.entityType], entityId: r.data.entityId };
}

/** ATRD-12 path. */
export function tradeFlagParam(params: Record<string, string>): { kind: TradeKind; entityId: string; flagId: string } {
  const r = tradeFlagParamsSchema.safeParse(params);
  if (!r.success) throw notFound("Flag");
  return { kind: TRADE_PATH_KIND[r.data.entityType], entityId: r.data.entityId, flagId: r.data.flagId.toLowerCase() };
}

/** ATRD-13/14 path: INQ- / RFQ- public id or a message UUID. */
export function tradeHoldParam(params: Record<string, string>): { kind: "inquiry" | "rfq" | "message"; entityId: string } {
  const r = tradeHoldParamsSchema.safeParse(params);
  if (!r.success) throw notFound("Resource");
  const kind = ({ inquiries: "inquiry", rfqs: "rfq", messages: "message" } as const)[r.data.entityType];
  return { kind, entityId: kind === "message" ? r.data.entityId.toLowerCase() : r.data.entityId };
}

export interface TradeRecord {
  kind: TradeKind;
  id: string;
  publicId: string;
}

/**
 * The record a staff caller may act on, by public id, through trade-access (ADR-009). Unknown, soft-deleted, an RFQ
 * draft or a quotation revision snapshot → 404.
 */
export async function findTradeRecord(ctx: SessionContext, kind: TradeKind, publicId: string): Promise<TradeRecord> {
  const client = db();
  if (kind === "inquiry") {
    const row = await client.inquiry.findUnique({ where: { publicId }, select: inquiryAccessSelect });
    if (!row || !staffCanReadInquiry(ctx, row)) throw notFound("Inquiry");
    return { kind, id: row.id, publicId: row.publicId };
  }
  if (kind === "rfq") {
    const row = await client.rfq.findUnique({ where: { publicId }, select: { ...rfqAccessSelect, publicId: true } });
    if (!row || row.status === "draft" || (await canReadRfq(client, ctx, row)) === null) throw notFound("RFQ");
    return { kind, id: row.id, publicId: row.publicId };
  }
  const row = await client.quotation.findUnique({
    where: { publicId },
    select: { id: true, publicId: true, supplierId: true, buyerCompanyId: true, status: true, parentQuotationId: true },
  });
  if (!row || row.parentQuotationId || canReadQuotation(ctx, row) === null) throw notFound("Quotation");
  return { kind, id: row.id, publicId: row.publicId };
}

// ---- Signals ------------------------------------------------------------------------------------------------------

export interface SignalFacts {
  unanswered?: boolean;
  zeroQuotes?: boolean;
  openFlagCount: number;
  held: boolean;
  escalated: boolean;
}

/** The TradeSignal list of one row (held / escalated only with their flags). */
export function tradeSignals(f: SignalFacts, flags: Partial<Flags>): TradeSignal[] {
  const out: TradeSignal[] = [];
  if (f.unanswered) out.push("unanswered_48h");
  if (f.zeroQuotes) out.push("zero_quotes_72h");
  if (f.openFlagCount > 0) out.push("flagged");
  if (flags.FF_TRADE_HOLD && f.held) out.push("held");
  if (flags.FF_TRADE_ESCALATION && f.escalated) out.push("escalated");
  return out;
}

const notAvailable = (path: string, what: string) =>
  validationFailed([{ path, code: "not_available", message: `${what} is not available.` }]);

/** `held` / `escalated` filters and signals need their flags (422 `not_available` while off). */
function assertFlagFilters(q: { held?: boolean; signal?: TradeSignal }, flags: Flags): void {
  if (q.held !== undefined && !flags.FF_TRADE_HOLD) throw notAvailable("held", "Held filtering");
  if (q.signal === "held" && !flags.FF_TRADE_HOLD) throw notAvailable("signal", "The held signal");
  if (q.signal === "escalated" && !flags.FF_TRADE_ESCALATION) throw notAvailable("signal", "The escalated signal");
}

// ---- SQL fragments ------------------------------------------------------------------------------------------------

const INQ_OPEN_FLAGS = Prisma.sql`(SELECT count(*)::int FROM flag_hits fh
  WHERE fh.status = 'open' AND ((fh.target_type = 'inquiry' AND fh.target_id = i.id)
    OR (fh.target_type = 'message' AND EXISTS (
      SELECT 1 FROM messages fm WHERE fm.id = fh.target_id AND fm.thread_type = 'inquiry' AND fm.thread_id = i.id))))`;
const INQ_HELD = Prisma.sql`(i.held_at IS NOT NULL OR EXISTS (
  SELECT 1 FROM messages hm WHERE hm.thread_type = 'inquiry' AND hm.thread_id = i.id
     AND hm.held_at IS NOT NULL AND hm.deleted_at IS NULL))`;
const inqUnanswered = (at: Date) =>
  Prisma.sql`(i.status IN ('sent', 'awaiting_supplier') AND i.first_replied_at IS NULL
    AND i.created_at < ${new Date(at.getTime() - UNANSWERED_HOURS * HOUR_MS)})`;

const RFQ_OPEN_FLAGS = Prisma.sql`(SELECT count(*)::int FROM flag_hits fh
  WHERE fh.status = 'open' AND fh.target_type = 'rfq' AND fh.target_id = r.id)`;
const RFQ_HELD = Prisma.sql`(r.held_at IS NOT NULL)`;
const rfqZeroQuotes = (at: Date) =>
  Prisma.sql`(r.status = 'published' AND r.quote_count = 0 AND (r.deadline IS NULL OR r.deadline > ${at})
    AND r.published_at < ${new Date(at.getTime() - ZERO_QUOTES_HOURS * HOUR_MS)})`;

const QT_OPEN_FLAGS = Prisma.sql`(SELECT count(*)::int FROM flag_hits fh
  WHERE fh.status = 'open' AND ((fh.target_type = 'quotation' AND fh.target_id = q.id)
    OR (fh.target_type = 'message' AND EXISTS (
      SELECT 1 FROM messages fm WHERE fm.id = fh.target_id AND fm.thread_type = 'quotation' AND fm.thread_id = q.id))))`;
/** A held, not hidden message in the quotation's B-71 thread (FF_TRADE_HOLD with FF_RFQ_MESSAGES). */
const QT_HELD = Prisma.sql`(EXISTS (
  SELECT 1 FROM messages hm WHERE hm.thread_type = 'quotation' AND hm.thread_id = q.id
     AND hm.held_at IS NOT NULL AND hm.deleted_at IS NULL))`;

const CASE_ESCALATED = Prisma.sql`(tc.escalated_at IS NOT NULL)`;

function assignedSql(ctx: SessionContext, v: string | undefined): Prisma.Sql | null {
  if (v === undefined) return null;
  if (v === "none") return Prisma.sql`tc.assigned_to_id IS NULL`;
  return Prisma.sql`tc.assigned_to_id = ${v === "me" ? ctx.user.id : v}::uuid`;
}

const flaggedSql = (openFlags: Prisma.Sql, v: boolean | undefined) =>
  v === undefined ? null : v ? Prisma.sql`${openFlags} > 0` : Prisma.sql`${openFlags} = 0`;

/** Category UUID or slug → the ids of it and every descendant (staff see every category); unknown → 422. */
async function categorySubtree(key: string | undefined): Promise<string[] | null> {
  if (key === undefined) return null;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key);
  const root = await db().category.findFirst({ where: uuid ? { id: key.toLowerCase() } : { slug: key }, select: { id: true } });
  if (!root) throw validationFailed([{ path: "category", code: "unknown_category", message: "This category does not exist." }]);
  const rows = await db().$queryRaw<{ id: string }[]>`
    WITH RECURSIVE sub AS (
      SELECT id FROM categories WHERE id = ${root.id}::uuid
      UNION SELECT c.id FROM categories c JOIN sub ON c.parent_id = sub.id)
    SELECT id::text AS id FROM sub`;
  return rows.map((r) => r.id);
}

const and = (conds: (Prisma.Sql | null)[]) => Prisma.join(conds.filter((c): c is Prisma.Sql => c !== null), " AND ");
const ageCutoff = (at: Date, hours: number) => new Date(at.getTime() - hours * HOUR_MS);

/** 00:00 UTC of `at`'s date: an open quotation is effectively expired once `valid_until` < this (BR-QT-13). */
const utcToday = (at: Date) => at.toISOString().slice(0, 10);

function rfqStatusSql(statuses: readonly RfqStatus[], at: Date): Prisma.Sql {
  const live = RFQ_LIVE as readonly string[];
  const parts = statuses.map((s) => {
    if (live.includes(s)) return Prisma.sql`(r.status::text = ${s} AND (r.deadline IS NULL OR r.deadline > ${at}))`;
    if (s === "expired") {
      return Prisma.sql`(r.status::text = 'expired' OR (r.status::text = ANY(${[...live]}::text[]) AND r.deadline <= ${at}))`;
    }
    return Prisma.sql`r.status::text = ${s}`;
  });
  return Prisma.sql`(${Prisma.join(parts, " OR ")})`;
}

function quotationStatusSql(statuses: readonly QuotationStatus[], at: Date): Prisma.Sql {
  const open = QUOTATION_OPEN as readonly string[];
  const today = utcToday(at);
  const parts = statuses.map((s) => {
    if (open.includes(s)) return Prisma.sql`(q.status::text = ${s} AND (q.valid_until IS NULL OR q.valid_until >= ${today}::date))`;
    if (s === "expired") {
      return Prisma.sql`(q.status::text = 'expired' OR (q.status::text = ANY(${[...open]}::text[]) AND q.valid_until < ${today}::date))`;
    }
    return Prisma.sql`q.status::text = ${s}`;
  });
  return Prisma.sql`(${Prisma.join(parts, " OR ")})`;
}

// ---- Shared DTO pieces --------------------------------------------------------------------------------------------

type UserRef = { id: string; name: string } | null;
export const staffRef = (u: UserRef) => (u ? { id: u.id, name: u.name, kind: "staff" as const, role: null } : null);
export const userRef = (u: UserRef) => (u ? { id: u.id, name: u.name, kind: "user" as const, role: null } : null);
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const money = (minor: bigint | null, currency: string) => (minor === null ? null : { amountMinor: Number(minor), currency });

export const tradeCaseSelect = {
  id: true,
  assignedAt: true,
  escalatedAt: true,
  escalationReason: true,
  assignedTo: { select: { id: true, name: true } },
  escalatedBy: { select: { id: true, name: true } },
} as const satisfies Prisma.TradeCaseSelect;
type CaseRow = Prisma.TradeCaseGetPayload<{ select: typeof tradeCaseSelect }> | null;

/** components/schemas/TradeCase (escalation fields only with FF_TRADE_ESCALATION; all null until first used). */
export function tradeCaseDto(kind: TradeKind, publicId: string, c: CaseRow, flags: Partial<Flags>) {
  const esc = flags.FF_TRADE_ESCALATION === true;
  return {
    entityType: kind,
    entityId: publicId,
    assignee: staffRef(c?.assignedTo ?? null),
    assignedAt: iso(c?.assignedAt),
    escalatedAt: esc ? iso(c?.escalatedAt) : null,
    escalatedBy: esc ? staffRef(c?.escalatedBy ?? null) : null,
    escalationReason: esc ? (c?.escalationReason ?? null) : null,
  };
}

export const flagHitSelect = {
  id: true,
  ruleId: true,
  targetType: true,
  targetId: true,
  reason: true,
  matched: true,
  details: true,
  status: true,
  reasonCode: true,
  createdAt: true,
  resolvedAt: true,
  resolutionNote: true,
  createdBy: { select: { id: true, name: true } },
  resolvedBy: { select: { id: true, name: true } },
} as const satisfies Prisma.FlagHitSelect;
export type FlagHitRow = Prisma.FlagHitGetPayload<{ select: typeof flagHitSelect }>;

/** Who raised a hit: a D-09 rule, a buyer report (INQ-10, `details.source`) or staff (ATRD-07). */
export function flagSource(h: Pick<FlagHitRow, "ruleId" | "details">): "rule" | "staff" | "buyer_report" {
  if (h.ruleId) return "rule";
  const d = h.details as { source?: unknown } | null;
  return d && typeof d === "object" && d.source === "buyer_report" ? "buyer_report" : "staff";
}

/**
 * components/schemas/TradeFlag. `entityId` is the record's public id, or the message UUID for a message hit (then
 * `inquiryId` names its inquiry). `holding` only with FF_TRADE_HOLD on.
 */
export function tradeFlagDto(
  h: FlagHitRow,
  target: { publicId: string; inquiryPublicId?: string | null },
  holding: boolean,
  flags: Partial<Flags>,
) {
  const source = flagSource(h);
  const type = h.targetType as "inquiry" | "rfq" | "quotation" | "message";
  return {
    id: h.id,
    entityType: type,
    entityId: type === "message" ? h.targetId : target.publicId,
    inquiryId: type === "message" || type === "inquiry" ? (target.inquiryPublicId ?? (type === "inquiry" ? target.publicId : null)) : null,
    source,
    reason: h.reasonCode ?? null,
    ruleLabel: source === "rule" ? h.reason : null,
    text: source === "rule" ? null : h.reason,
    matchedText: h.matched ? h.matched.slice(0, 300) : null,
    status: h.status,
    holding: flags.FF_TRADE_HOLD === true && holding && h.status === "open",
    createdBy: source === "staff" ? staffRef(h.createdBy) : source === "buyer_report" ? userRef(h.createdBy) : null,
    createdAt: h.createdAt.toISOString(),
    resolvedAt: iso(h.resolvedAt),
    resolvedBy: staffRef(h.resolvedBy),
    resolutionNote: h.resolutionNote,
  };
}

/** Hit ids that currently hold an item (`hold_flag_hit_id` of a held inquiry, RFQ or not-hidden message). */
export async function holdingHitIds(client: DbOrTx, hitIds: readonly string[]): Promise<Set<string>> {
  if (!hitIds.length) return new Set();
  const ids = [...hitIds];
  const [inq, rfq, msg] = await Promise.all([
    client.inquiry.findMany({ where: { holdFlagHitId: { in: ids }, heldAt: { not: null } }, select: { holdFlagHitId: true } }),
    client.rfq.findMany({ where: { holdFlagHitId: { in: ids }, heldAt: { not: null } }, select: { holdFlagHitId: true } }),
    client.message.findMany({
      where: { holdFlagHitId: { in: ids }, heldAt: { not: null }, deletedAt: null },
      select: { holdFlagHitId: true },
    }),
  ]);
  return new Set([...inq, ...rfq, ...msg].map((r) => r.holdFlagHitId!).filter(Boolean));
}

/** Every flag hit on a record (and, for an inquiry, on its messages), newest first. */
export async function recordFlags(client: DbOrTx, rec: TradeRecord, flags: Partial<Flags>) {
  // An inquiry's and a quotation's thread messages (inquiry thread; B-71 quotation thread) carry their own hits.
  const where: Prisma.FlagHitWhereInput =
    rec.kind === "rfq"
      ? { targetType: rec.kind, targetId: rec.id }
      : {
          OR: [
            { targetType: rec.kind, targetId: rec.id },
            {
              targetType: "message",
              targetId: {
                in: (
                  await client.message.findMany({ where: { threadType: rec.kind, threadId: rec.id }, select: { id: true } })
                ).map((m) => m.id),
              },
            },
          ],
        };
  const hits = await client.flagHit.findMany({ where, select: flagHitSelect, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
  const holding = await holdingHitIds(client, hits.map((h) => h.id));
  const inquiryPublicId = rec.kind === "inquiry" ? rec.publicId : null;
  return hits.map((h) => tradeFlagDto(h, { publicId: rec.publicId, inquiryPublicId }, holding.has(h.id), flags));
}

/** components/schemas/InternalNote rows of the record's trade_notes (S7), oldest first. */
export async function recordNotes(client: DbOrTx, rec: TradeRecord) {
  const key = rec.kind === "inquiry" ? "inquiryId" : rec.kind === "rfq" ? "rfqId" : "quotationId";
  const notes = await client.tradeNote.findMany({
    where: { [key]: rec.id },
    select: { id: true, body: true, authorRole: true, createdAt: true, author: { select: { id: true, name: true } } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return notes.map(tradeNoteDto);
}

export function tradeNoteDto(n: { id: string; body: string; authorRole: string | null; createdAt: Date; author: UserRef }) {
  return {
    id: n.id,
    body: n.body,
    author: n.author
      ? { id: n.author.id, name: n.author.name, kind: "staff" as const, role: n.authorRole }
      : { id: null, name: "Former staff member", kind: "staff" as const, role: n.authorRole },
    createdAt: n.createdAt.toISOString(),
  };
}

/** components/schemas/TradeAdminActions for the caller (BR-GEN-10). */
export function tradeActions(
  ctx: SessionContext,
  flags: Partial<Flags>,
  s: { clearable: boolean; escalated: boolean; held: boolean; removable?: boolean; heldMessages?: boolean },
) {
  const flag = can(ctx.principal, "admin.trade.flag");
  const manage = can(ctx.principal, "admin.trade.manage");
  const holdOn = flags.FF_TRADE_HOLD === true && manage;
  const hold = holdOn && s.held;
  return {
    flag,
    clearFlag: flag && s.clearable,
    assign: manage,
    note: manage,
    escalate: flags.FF_TRADE_ESCALATION === true && manage && !s.escalated,
    remove: manage && s.removable === true,
    release: hold,
    closeHeld: hold,
    // ATRD-13/14 on the record's held thread messages (the inquiry thread or the B-71 quotation thread).
    releaseMessages: holdOn && s.heldMessages === true,
  };
}

const supplierRefSelect = {
  publicId: true,
  slug: true,
  legalName: true,
  brandName: true,
  logoUrl: true,
  verificationLevel: true,
  country: true,
} as const satisfies Prisma.SupplierCompanySelect;
type SupplierRefRow = Prisma.SupplierCompanyGetPayload<{ select: typeof supplierRefSelect }>;

function supplierDto(s: SupplierRefRow, logos: ReadonlyMap<string, string>) {
  const logoId = uploadIdOfPath(s.logoUrl);
  return {
    id: s.publicId,
    slug: s.slug,
    name: s.brandName?.trim() || s.legalName,
    logoUrl: logoId ? (logos.get(logoId) ?? null) : null,
    verificationLevel: s.verificationLevel,
    country: s.country,
  };
}
const buyerDto = (b: { publicId: string; name: string; country: string | null }) => ({
  id: b.publicId,
  companyName: b.name,
  country: b.country,
});

function pageOf<T>(items: T[], limit: number, offset: number) {
  return { items: items.slice(0, limit), nextCursor: items.length > limit ? offsetCursor(offset + limit) : null };
}

// ---- ATRD-01 / ATRD-02 inquiries ----------------------------------------------------------------------------------

type InquiriesQuery = z.infer<typeof adminInquiriesQuerySchema>;

const inquirySummarySelect = {
  id: true,
  publicId: true,
  status: true,
  quantity: true,
  unit: true,
  createdAt: true,
  lastMessageAt: true,
  firstRepliedAt: true,
  closedAt: true,
  heldAt: true,
  buyerCompany: { select: { publicId: true, name: true, country: true } },
  supplier: { select: supplierRefSelect },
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
  createdBy: { select: { id: true, name: true } },
  tradeCase: { select: tradeCaseSelect },
} as const satisfies Prisma.InquirySelect;

/** AdminInquirySummary rows for `ids`, in that order. */
async function inquirySummaries(ids: readonly string[], flags: Flags, at: Date) {
  if (!ids.length) return [];
  const client = db();
  const [rows, facts, counts, visibility] = await Promise.all([
    client.inquiry.findMany({ where: { id: { in: [...ids] } }, select: inquirySummarySelect }),
    client.$queryRaw<{ id: string; open_flags: number; held: boolean; unanswered: boolean }[]>`
      SELECT i.id::text AS id, ${INQ_OPEN_FLAGS} AS open_flags, ${INQ_HELD} AS held, ${inqUnanswered(at)} AS unanswered
        FROM inquiries i WHERE i.id = ANY(${[...ids]}::uuid[])`,
    client.$queryRaw<{ id: string; n: number }[]>`
      SELECT m.thread_id::text AS id, count(*)::int AS n FROM messages m
       WHERE m.thread_type = 'inquiry' AND m.thread_id = ANY(${[...ids]}::uuid[]) AND m.is_internal = false
         AND m.deleted_at IS NULL
       GROUP BY m.thread_id`,
    loadVisibility(),
  ]);
  const urls = await servedUrls(client, [
    ...rows.map((r) => uploadIdOfPath(r.supplier.logoUrl)),
    ...rows.map((r) => r.product?.images[0]?.fileObjectId ?? null),
  ]);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const factBy = new Map(facts.map((f) => [f.id, f]));
  const countBy = new Map(counts.map((c) => [c.id, c.n]));
  return ids.flatMap((id) => {
    const r = byId.get(id);
    if (!r) return [];
    const f = factBy.get(id)!;
    const imageId = r.product?.images[0]?.fileObjectId ?? null;
    const signals = tradeSignals(
      { unanswered: f.unanswered, openFlagCount: f.open_flags, held: f.held, escalated: !!r.tradeCase?.escalatedAt },
      flags,
    );
    return [
      {
        row: r,
        held: f.held,
        dto: {
          id: r.publicId,
          status: r.status,
          buyer: buyerDto(r.buyerCompany),
          supplier: supplierDto(r.supplier, urls),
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
          createdAt: r.createdAt.toISOString(),
          lastMessageAt: iso(r.lastMessageAt),
          firstRepliedAt: iso(r.firstRepliedAt),
          messageCount: countBy.get(id) ?? 0,
          signals,
          openFlagCount: f.open_flags,
          case: tradeCaseDto("inquiry", r.publicId, r.tradeCase, flags),
          heldAt: flags.FF_TRADE_HOLD ? iso(r.heldAt) : null,
        },
      },
    ];
  });
}

/** ATRD-01 */
export async function listAdminInquiries(ctx: SessionContext, q: InquiriesQuery) {
  const flags = await getFlags();
  assertFlagFilters(q, flags);
  const at = now();
  const offset = readOffset(q.cursor);
  const cats = await categorySubtree(q.category);
  const text = q.q?.trim();
  const pat = text ? likePattern(text) : null;
  const signal: Record<TradeSignal, Prisma.Sql> = {
    unanswered_48h: inqUnanswered(at),
    zero_quotes_72h: Prisma.sql`false`,
    flagged: Prisma.sql`${INQ_OPEN_FLAGS} > 0`,
    held: INQ_HELD,
    escalated: CASE_ESCALATED,
  };
  const where = and([
    Prisma.sql`i.deleted_at IS NULL`,
    q.status?.length ? Prisma.sql`i.status::text = ANY(${[...q.status]}::text[])` : null,
    cats ? Prisma.sql`p.category_id = ANY(${cats}::uuid[])` : null,
    q.buyerCountry ? Prisma.sql`b.country = ${q.buyerCountry}` : null,
    q.supplierCountry ? Prisma.sql`s.country = ${q.supplierCountry}` : null,
    q.minAgeHours ? Prisma.sql`i.created_at <= ${ageCutoff(at, q.minAgeHours)}` : null,
    flaggedSql(INQ_OPEN_FLAGS, q.flagged),
    q.signal ? signal[q.signal] : null,
    assignedSql(ctx, q.assignedTo),
    q.held === undefined ? null : q.held ? INQ_HELD : Prisma.sql`NOT ${INQ_HELD}`,
    pat
      ? Prisma.sql`(i.public_id ILIKE ${pat} OR p.name ILIKE ${pat} OR b.name ILIKE ${pat}
          OR s.legal_name ILIKE ${pat} OR s.brand_name ILIKE ${pat})`
      : null,
  ]);
  const sort = {
    created_desc: Prisma.sql`i.created_at DESC, i.id DESC`,
    created_asc: Prisma.sql`i.created_at ASC, i.id ASC`,
    last_message_desc: Prisma.sql`i.last_message_at DESC NULLS LAST, i.id DESC`,
  }[q.sort];
  const order = flags.FF_TRADE_HOLD ? Prisma.sql`${INQ_HELD} DESC, ${sort}` : sort;
  const rows = await db().$queryRaw<{ id: string }[]>`
    SELECT i.id::text AS id
      FROM inquiries i
      JOIN buyer_companies b ON b.id = i.buyer_company_id
      JOIN supplier_companies s ON s.id = i.supplier_id
      LEFT JOIN products p ON p.id = i.product_id
      LEFT JOIN trade_cases tc ON tc.inquiry_id = i.id
     WHERE ${where}
     ORDER BY ${order}
     LIMIT ${q.limit + 1} OFFSET ${offset}`;
  const items = await inquirySummaries(rows.map((r) => r.id), flags, at);
  return pageOf(items.map((i) => i.dto), q.limit, offset);
}

type StaffMessageRow = {
  id: string;
  body: string;
  side: MessageSide;
  sender_id: string | null;
  sender_name: string | null;
  files: string[];
  read_at: Date | null;
  held_at: Date | null;
  created_at: Date;
};

/** components/schemas/AdminTradeMessage rows (read-only thread, oldest first). */
function staffMessageDtos(rows: StaffMessageRow[], files: Awaited<ReturnType<typeof tradeAttachments>>, flags: Partial<Flags>) {
  return rows.map((m) => ({
    id: m.id,
    body: m.body,
    // AdminTradeMessage.side has no `unknown`: a sender who has since left both companies shows as `system` with the
    // sender's name kept (contract gap reported in T3-16).
    side: (m.side === "unknown" ? "system" : m.side) as "buyer" | "supplier" | "system",
    sender: m.sender_id ? { id: m.sender_id, name: m.sender_name ?? "Former user", kind: "user" as const, role: null } : null,
    attachments: m.files.flatMap((id) => {
      const f = files.get(id);
      return f ? [f] : [];
    }),
    createdAt: m.created_at.toISOString(),
    readAt: iso(m.read_at),
    heldAt: flags.FF_TRADE_HOLD ? iso(m.held_at) : null,
  }));
}

/** ATRD-02 */
export async function getAdminInquiry(ctx: SessionContext, publicId: string) {
  const rec = await findTradeRecord(ctx, "inquiry", publicId);
  const flags = await getFlags();
  const at = now();
  const client = db();
  const [[summary], messages, quotations, rfq, orders, flagDtos, notes] = await Promise.all([
    inquirySummaries([rec.id], flags, at),
    client.$queryRaw<StaffMessageRow[]>`
      SELECT m.id::text AS id, m.body, ${messageSideSql("m", "i")} AS side, m.sender_id::text AS sender_id,
             u.name AS sender_name, m.attachment_file_ids::text[] AS files, m.read_at, m.held_at, m.created_at
        FROM inquiries i
        JOIN messages m ON ${visibleInquiryMessageSql("staff", "m", "i")}
        LEFT JOIN users u ON u.id = m.sender_id
       WHERE i.id = ${rec.id}::uuid
       ORDER BY m.created_at ASC, m.id ASC`,
    client.quotation.findMany({
      where: { inquiryId: rec.id, parentQuotationId: null, status: { not: "draft" } },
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
    client.rfq.findFirst({
      where: { sourceInquiryId: rec.id, deletedAt: null },
      orderBy: { createdAt: "desc" },
      select: { publicId: true, status: true, deadline: true },
    }),
    client.order.findMany({
      where: { quotation: { inquiryId: rec.id } },
      orderBy: { createdAt: "asc" },
      select: { publicId: true, status: true },
    }),
    recordFlags(client, rec, flags),
    recordNotes(client, rec),
  ]);
  const s = summary!;
  const files = await tradeAttachments(client, messages.flatMap((m) => m.files));
  return {
    ...s.dto,
    postedBy: userRef(s.row.createdBy),
    messages: staffMessageDtos(messages, files, flags),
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
    orders: orders.map((o) => ({ id: o.publicId, status: o.status })),
    closedAt: iso(s.row.closedAt),
    flags: flagDtos,
    notes,
    actions: tradeActions(ctx, flags, {
      // ATRD-12 on a holding hit releases the item (B-70 edge c, D-31), so every open hit is clearable.
      clearable: flagDtos.some((f) => f.status === "open"),
      escalated: !!s.row.tradeCase?.escalatedAt,
      held: !!s.row.heldAt,
      heldMessages: messages.some((m) => m.held_at !== null),
    }),
  };
}

// ---- ATRD-03 / ATRD-04 RFQs ---------------------------------------------------------------------------------------

type RfqsQuery = z.infer<typeof adminRfqsQuerySchema>;

const rfqSummarySelect = {
  id: true,
  publicId: true,
  status: true,
  title: true,
  category: { select: { id: true, slug: true, name: true } },
  quantity: true,
  unit: true,
  destinationCountry: true,
  visibility: true,
  deadline: true,
  publishedAt: true,
  createdAt: true,
  heldAt: true,
  buyerCompany: { select: { publicId: true, name: true, country: true } },
  createdBy: { select: { id: true, name: true } },
  tradeCase: { select: tradeCaseSelect },
  _count: { select: { quotations: { where: { parentQuotationId: null, status: { not: "draft" } } } } },
} as const satisfies Prisma.RfqSelect;

async function rfqSummaries(ids: readonly string[], flags: Flags, at: Date) {
  if (!ids.length) return [];
  const client = db();
  const [rows, facts] = await Promise.all([
    client.rfq.findMany({ where: { id: { in: [...ids] } }, select: rfqSummarySelect }),
    client.$queryRaw<{ id: string; open_flags: number; zero: boolean }[]>`
      SELECT r.id::text AS id, ${RFQ_OPEN_FLAGS} AS open_flags, ${rfqZeroQuotes(at)} AS zero
        FROM rfqs r WHERE r.id = ANY(${[...ids]}::uuid[])`,
  ]);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const factBy = new Map(facts.map((f) => [f.id, f]));
  return ids.flatMap((id) => {
    const r = byId.get(id);
    if (!r) return [];
    const f = factBy.get(id)!;
    return [
      {
        row: r,
        dto: {
          id: r.publicId,
          status: effectiveRfqStatus(r.status as RfqStatus, r.deadline, at),
          title: r.title,
          buyer: buyerDto(r.buyerCompany),
          category: r.category,
          quantity: r.quantity,
          unit: r.unit,
          destinationCountry: r.destinationCountry,
          visibility: r.visibility,
          deadline: iso(r.deadline),
          publishedAt: iso(r.publishedAt),
          quoteCount: r._count.quotations,
          createdAt: r.createdAt.toISOString(),
          signals: tradeSignals(
            { zeroQuotes: f.zero, openFlagCount: f.open_flags, held: !!r.heldAt, escalated: !!r.tradeCase?.escalatedAt },
            flags,
          ),
          openFlagCount: f.open_flags,
          case: tradeCaseDto("rfq", r.publicId, r.tradeCase, flags),
          heldAt: flags.FF_TRADE_HOLD ? iso(r.heldAt) : null,
        },
      },
    ];
  });
}

/** ATRD-03 */
export async function listAdminRfqs(ctx: SessionContext, q: RfqsQuery) {
  const flags = await getFlags();
  assertFlagFilters(q, flags);
  const at = now();
  const offset = readOffset(q.cursor);
  const cats = await categorySubtree(q.category);
  const text = q.q?.trim();
  const pat = text ? likePattern(text) : null;
  const signal: Record<TradeSignal, Prisma.Sql> = {
    unanswered_48h: Prisma.sql`false`,
    zero_quotes_72h: rfqZeroQuotes(at),
    flagged: Prisma.sql`${RFQ_OPEN_FLAGS} > 0`,
    held: RFQ_HELD,
    escalated: CASE_ESCALATED,
  };
  const where = and([
    Prisma.sql`r.deleted_at IS NULL AND r.status <> 'draft'`,
    q.status?.length ? rfqStatusSql(q.status, at) : null,
    cats ? Prisma.sql`r.category_id = ANY(${cats}::uuid[])` : null,
    q.buyerCountry ? Prisma.sql`b.country = ${q.buyerCountry}` : null,
    q.destinationCountry ? Prisma.sql`r.destination_country = ${q.destinationCountry}` : null,
    q.visibility ? Prisma.sql`r.visibility::text = ${q.visibility}` : null,
    q.minAgeHours ? Prisma.sql`r.published_at <= ${ageCutoff(at, q.minAgeHours)}` : null,
    flaggedSql(RFQ_OPEN_FLAGS, q.flagged),
    q.signal ? signal[q.signal] : null,
    assignedSql(ctx, q.assignedTo),
    q.held === undefined ? null : q.held ? RFQ_HELD : Prisma.sql`NOT ${RFQ_HELD}`,
    pat ? Prisma.sql`(r.public_id ILIKE ${pat} OR r.title ILIKE ${pat} OR b.name ILIKE ${pat})` : null,
  ]);
  const sort = {
    published_desc: Prisma.sql`r.published_at DESC NULLS LAST, r.id DESC`,
    published_asc: Prisma.sql`r.published_at ASC NULLS LAST, r.id ASC`,
    deadline_asc: Prisma.sql`r.deadline ASC NULLS LAST, r.id ASC`,
  }[q.sort];
  const order = flags.FF_TRADE_HOLD ? Prisma.sql`${RFQ_HELD} DESC, ${sort}` : sort;
  const rows = await db().$queryRaw<{ id: string }[]>`
    SELECT r.id::text AS id
      FROM rfqs r
      JOIN buyer_companies b ON b.id = r.buyer_company_id
      LEFT JOIN trade_cases tc ON tc.rfq_id = r.id
     WHERE ${where}
     ORDER BY ${order}
     LIMIT ${q.limit + 1} OFFSET ${offset}`;
  const items = await rfqSummaries(rows.map((r) => r.id), flags, at);
  return pageOf(items.map((i) => i.dto), q.limit, offset);
}

/** ATRD-04 (also the ATRD-11 response). */
export async function getAdminRfq(ctx: SessionContext, publicId: string) {
  const rec = await findTradeRecord(ctx, "rfq", publicId);
  return adminRfqDto(ctx, rec);
}

export async function adminRfqDto(ctx: SessionContext, rec: TradeRecord) {
  const flags = await getFlags();
  const at = now();
  const client = db();
  const quotationIds = (
    await client.quotation.findMany({
      where: { rfqId: rec.id, parentQuotationId: null, status: { not: "draft" } },
      orderBy: [{ submittedAt: "asc" }, { id: "asc" }],
      select: { id: true },
    })
  ).map((x) => x.id);
  const [base, [summary], quotations, flagDtos, notes] = await Promise.all([
    loadRfqDto(ctx, rec.id, flags, at),
    rfqSummaries([rec.id], flags, at),
    quotationSummaries(quotationIds, flags, at),
    recordFlags(client, rec, flags),
    recordNotes(client, rec),
  ]);
  // Buyer-only parts of the RFQ-05 shape are not part of AdminRfq.
  const fields: Partial<typeof base> = { ...base };
  for (const k of ["actions", "lockedFields", "version", "createdBy"] as const) delete fields[k];
  const s = summary!;
  const stored = s.row.status as string;
  return {
    ...fields,
    ...s.dto,
    postedBy: userRef(s.row.createdBy),
    quotations: quotations.map((x) => x.dto),
    flags: flagDtos,
    notes,
    actions: tradeActions(ctx, flags, {
      // ATRD-12 on a holding hit releases the item (B-70 edge c, D-31), so every open hit is clearable.
      clearable: flagDtos.some((f) => f.status === "open"),
      escalated: !!s.row.tradeCase?.escalatedAt,
      held: !!s.row.heldAt,
      // ATRD-11: stored published / quotes_received / shortlisted (a passed deadline does not stop a remove).
      removable: (RFQ_LIVE as readonly string[]).includes(stored),
    }),
  };
}

// ---- ATRD-05 / ATRD-06 quotations ---------------------------------------------------------------------------------

type QuotationsQuery = z.infer<typeof adminQuotationsQuerySchema>;

const quotationSummarySelect = {
  id: true,
  publicId: true,
  version: true,
  status: true,
  shortlisted: true,
  validUntil: true,
  totalMinor: true,
  currency: true,
  submittedAt: true,
  createdAt: true,
  updatedAt: true,
  rfq: { select: { publicId: true, title: true, status: true, deadline: true } },
  inquiry: { select: { publicId: true, status: true } },
  supplier: { select: supplierRefSelect },
  buyerCompany: { select: { publicId: true, name: true, country: true } },
  orders: { select: { publicId: true, status: true }, orderBy: { createdAt: "asc" }, take: 1 },
  tradeCase: { select: tradeCaseSelect },
} as const satisfies Prisma.QuotationSelect;

async function quotationSummaries(ids: readonly string[], flags: Flags, at: Date) {
  if (!ids.length) return [];
  const client = db();
  const [rows, facts] = await Promise.all([
    client.quotation.findMany({ where: { id: { in: [...ids] } }, select: quotationSummarySelect }),
    client.$queryRaw<{ id: string; open_flags: number; held: boolean }[]>`
      SELECT q.id::text AS id, ${QT_OPEN_FLAGS} AS open_flags, ${QT_HELD} AS held
        FROM quotations q WHERE q.id = ANY(${[...ids]}::uuid[])`,
  ]);
  const logos = await servedUrls(client, rows.map((r) => uploadIdOfPath(r.supplier.logoUrl)));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const factBy = new Map(facts.map((f) => [f.id, f]));
  return ids.flatMap((id) => {
    const r = byId.get(id);
    if (!r) return [];
    const open = factBy.get(id)!.open_flags;
    const held = factBy.get(id)!.held;
    return [
      {
        row: r,
        held,
        dto: {
          id: r.publicId,
          version: r.version,
          status: effectiveQuotationStatus(r.status as QuotationStatus, r.validUntil, at),
          shortlisted: r.shortlisted,
          source: {
            kind: r.rfq ? ("rfq" as const) : ("inquiry" as const),
            rfq: r.rfq
              ? {
                  id: r.rfq.publicId,
                  title: r.rfq.title,
                  status: effectiveRfqStatus(r.rfq.status as RfqStatus, r.rfq.deadline, at),
                  deadline: iso(r.rfq.deadline),
                }
              : null,
            inquiry: r.inquiry ? { id: r.inquiry.publicId, status: r.inquiry.status as InquiryStatus } : null,
          },
          supplier: supplierDto(r.supplier, logos),
          buyer: buyerDto(r.buyerCompany),
          total: money(r.totalMinor, r.currency),
          validUntil: r.validUntil ? r.validUntil.toISOString().slice(0, 10) : null,
          submittedAt: iso(r.submittedAt),
          createdAt: r.createdAt.toISOString(),
          updatedAt: r.updatedAt.toISOString(),
          order: r.orders[0] ? { id: r.orders[0].publicId, status: r.orders[0].status } : null,
          signals: tradeSignals({ openFlagCount: open, held, escalated: !!r.tradeCase?.escalatedAt }, flags),
          openFlagCount: open,
          case: tradeCaseDto("quotation", r.publicId, r.tradeCase, flags),
          heldAt: null,
        },
      },
    ];
  });
}

/** ATRD-05 */
export async function listAdminQuotations(ctx: SessionContext, q: QuotationsQuery) {
  const flags = await getFlags();
  assertFlagFilters(q, flags);
  const at = now();
  const offset = readOffset(q.cursor);
  const cats = await categorySubtree(q.category);
  const text = q.q?.trim();
  const pat = text ? likePattern(text) : null;
  const signal: Record<TradeSignal, Prisma.Sql> = {
    unanswered_48h: Prisma.sql`false`,
    zero_quotes_72h: Prisma.sql`false`,
    flagged: Prisma.sql`${QT_OPEN_FLAGS} > 0`,
    // Quotations are never held (ADR-008 item 8); a held message of the B-71 thread is (B-70).
    held: QT_HELD,
    escalated: CASE_ESCALATED,
  };
  const where = and([
    Prisma.sql`q.parent_quotation_id IS NULL`,
    q.status?.length ? quotationStatusSql(q.status, at) : null,
    cats ? Prisma.sql`COALESCE(r.category_id, p.category_id) = ANY(${cats}::uuid[])` : null,
    q.supplierCountry ? Prisma.sql`s.country = ${q.supplierCountry}` : null,
    q.buyerCountry ? Prisma.sql`b.country = ${q.buyerCountry}` : null,
    q.minAgeHours ? Prisma.sql`q.created_at <= ${ageCutoff(at, q.minAgeHours)}` : null,
    flaggedSql(QT_OPEN_FLAGS, q.flagged),
    q.source === "rfq" ? Prisma.sql`q.rfq_id IS NOT NULL` : q.source === "inquiry" ? Prisma.sql`q.inquiry_id IS NOT NULL` : null,
    q.supplierId ? Prisma.sql`s.public_id = ${q.supplierId}` : null,
    q.rfqId ? Prisma.sql`r.public_id = ${q.rfqId}` : null,
    q.inquiryId ? Prisma.sql`iq.public_id = ${q.inquiryId}` : null,
    q.signal ? signal[q.signal] : null,
    assignedSql(ctx, q.assignedTo),
    pat
      ? Prisma.sql`(q.public_id ILIKE ${pat} OR s.legal_name ILIKE ${pat} OR s.brand_name ILIKE ${pat}
          OR b.name ILIKE ${pat} OR r.title ILIKE ${pat})`
      : null,
  ]);
  const sort = {
    created_desc: Prisma.sql`q.created_at DESC, q.id DESC`,
    updated_desc: Prisma.sql`q.updated_at DESC, q.id DESC`,
    valid_until_asc: Prisma.sql`q.valid_until ASC NULLS LAST, q.id ASC`,
  }[q.sort];
  const order = flags.FF_TRADE_HOLD ? Prisma.sql`${QT_HELD} DESC, ${sort}` : sort;
  const rows = await db().$queryRaw<{ id: string }[]>`
    SELECT q.id::text AS id
      FROM quotations q
      JOIN supplier_companies s ON s.id = q.supplier_id
      JOIN buyer_companies b ON b.id = q.buyer_company_id
      LEFT JOIN rfqs r ON r.id = q.rfq_id
      LEFT JOIN inquiries iq ON iq.id = q.inquiry_id
      LEFT JOIN products p ON p.id = q.product_id
      LEFT JOIN trade_cases tc ON tc.quotation_id = q.id
     WHERE ${where}
     ORDER BY ${order}
     LIMIT ${q.limit + 1} OFFSET ${offset}`;
  const items = await quotationSummaries(rows.map((r) => r.id), flags, at);
  return pageOf(items.map((i) => i.dto), q.limit, offset);
}

/** B-71 quotation thread for staff (FF_RFQ_MESSAGES on), oldest first; null while off. */
async function quotationThread(client: DbOrTx, q: { id: string }, flags: Flags) {
  if (!flags.FF_RFQ_MESSAGES) return null;
  const rows = await client.$queryRaw<StaffMessageRow[]>`
    SELECT m.id::text AS id, m.body, ${quotationMessageSideSql("m", "q")} AS side,
           m.sender_id::text AS sender_id, u.name AS sender_name, m.attachment_file_ids::text[] AS files, m.read_at,
           m.held_at, m.created_at
      FROM messages m
      JOIN quotations q ON q.id = m.thread_id
      LEFT JOIN users u ON u.id = m.sender_id
     WHERE m.thread_type = 'quotation' AND m.thread_id = ${q.id}::uuid AND m.deleted_at IS NULL AND m.is_internal = false
     ORDER BY m.created_at ASC, m.id ASC`;
  const files = await tradeAttachments(client, rows.flatMap((m) => m.files));
  return staffMessageDtos(rows, files, flags);
}

/** ATRD-06 */
export async function getAdminQuotation(ctx: SessionContext, publicId: string) {
  const rec = await findTradeRecord(ctx, "quotation", publicId);
  const flags = await getFlags();
  const at = now();
  const client = db();
  const [r, [summary], visibility, flagDtos, notes] = await Promise.all([
    client.quotation.findUniqueOrThrow({ where: { id: rec.id }, select: quotationDtoSelect }),
    quotationSummaries([rec.id], flags, at),
    loadVisibility(),
    recordFlags(client, rec, flags),
    recordNotes(client, rec),
  ]);
  const s = summary!;
  const productPublic = r.product ? isProductPublic(r.product, r.product.supplier, visibility) : false;
  const view = await quotationVersionView(client, r, s.dto.status, flags, productPublic);
  return {
    ...s.dto,
    ...view.terms,
    revisionRequest: view.revisionRequest,
    decision: view.decision,
    versions: view.versions,
    diff: view.diff,
    createdBy: userRef(r.createdBy),
    messages: await quotationThread(client, r, flags),
    flags: flagDtos,
    // T4-F2: staff notes are `staffNotes`; `notes` stays the current version's notes to the buyer (QuotationTerms).
    staffNotes: notes,
    actions: tradeActions(ctx, flags, {
      clearable: flagDtos.some((f) => f.status === "open"),
      escalated: !!s.row.tradeCase?.escalatedAt,
      held: false,
      heldMessages: flags.FF_RFQ_MESSAGES === true && s.held,
    }),
  };
}
