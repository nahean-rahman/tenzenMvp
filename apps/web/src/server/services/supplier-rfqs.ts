// SRFQ-01…06: the supplier RFQ marketplace (WF-046 `/supplier/rfqs`, spec-only `/supplier/rfqs/:id` and
// `/supplier/rfqs/saved`; 05 §8). Contract: docs/api/openapi.yaml (T3-02). Binding: ADR-009 (trade-access), B-72, B-76.
//
// - Visibility is RFQ_VISIBLE from trade-access/rfq.ts only (ADR-009 item 1): `rfqVisibleWhere` for the lists,
//   `canReadRfq` for the detail, `isRfqVisibleToSupplier` for the writes, `rfqQuoteLock` for `quotable` / `quoteLock`
//   (BR-VER-13). An RFQ that fails it is 404. Unverified suppliers see open RFQs but cannot quote.
// - Matching (`view=matching`, the card's `matching`) is BR-RFQ-02 from services/rfq-matching.ts, the same rule the
//   RFQ-03 `rfq.matching` notice uses.
// - FF_RFQ_FEED_RULES (BR-RFQ-19 proposed, B-72) off: exact category match; Not interested hides the RFQ for the
//   marking user only, with no undo (`dismissed=true` 422, SRFQ-06 404); `buyer.emailVerified` null. On: ancestor
//   match; Not interested hides it for the whole company, `dismissed=true` lists them and SRFQ-06 undoes it;
//   `buyer.emailVerified` is the RFQ author's email verification. Saved RFQs are per user either way.
// - Buyer summary without contact (BR-RFQ-13): country, business type, member-since year (detail), emailVerified.
//   No buyer company name, people, email, phone, address or website ever leaves this module.
// - Writes (SRFQ-03…06): owner / manager / sales (`supplier.rfqs.write`, route); a suspended company is 403
//   `supplier_suspended` (B-25 off-behaviour); impersonation is refused by the route wrapper. A real change writes one
//   audit row on the RFQ (`rfq.saved|unsaved|dismissed|dismissal_undone`; BR-GEN-07, B-76 default, CTO D6); a no-op
//   writes none. Nothing here changes an RFQ or quotation status.
import { Prisma } from "@tenzen/db";
import {
  effectiveQuotationStatus,
  effectiveRfqStatus,
  roleGrants,
  tradeAuditEntityType,
  type FlagKey,
  type PermissionKey,
  type QuotationStatus,
  type RfqStatus,
  type RoleCode,
  type SUPPLIER_RFQ_RESPONSE_STATUSES,
  type SUPPLIER_RFQ_SORTS,
  type SUPPLIER_RFQ_VIEWS,
} from "@tenzen/shared";
import { actorOf, audit, type RequestMeta } from "../audit";
import { loadVisibility } from "../catalog/visibility";
import { now } from "../clock";
import { db } from "../db";
import { getFlags } from "../flags";
import { forbidden, notFound, validationFailed } from "../http/errors";
import type { SessionContext } from "../session";
import { loadPublicCategoryTreeWithoutCounts, resolveCategoryFilter, subtreeIds } from "./catalog/categories";
import { offsetCursor, readOffset } from "./paging";
import { supplierMatchCategoryIds } from "./rfq-matching";
import { attachmentsOf } from "./rfqs";
import { lockMessages } from "./supplier-quotations";
import {
  RFQ_OPEN_STATUSES,
  canReadRfq,
  isRfqVisibleToSupplier,
  rfqAccessSelect,
  rfqQuoteLock,
  rfqSupplierOf,
  rfqVisibleWhere,
  type RfqAccessRow,
  type RfqSupplier,
} from "./trade-access";
import { containsText } from "./like";

type Flags = Record<FlagKey, boolean>;
type ResponseStatus = (typeof SUPPLIER_RFQ_RESPONSE_STATUSES)[number];
const DAY_MS = 86_400_000;

// ---- Caller ---------------------------------------------------------------------------------------------------------

interface Caller {
  userId: string;
  companyId: string;
  supplier: RfqSupplier;
  mainCategories: string[];
}

/** The caller's supplier company whose role holds `key` (the route already checked the key at collection level). */
async function supplierCaller(ctx: SessionContext, key: PermissionKey, companyId?: string): Promise<Caller> {
  const m = ctx.memberships.find(
    (x) => x.companyKind === "supplier" && (companyId === undefined || x.companyId === companyId) && roleGrants(`supplier.${x.role}` as RoleCode, key),
  );
  if (!m) throw forbidden("missing_permission");
  const s = await db().supplierCompany.findFirst({
    where: { id: m.companyId, deletedAt: null },
    select: { id: true, status: true, verificationLevel: true, mainCategories: true, onboardingCompletedAt: true },
  });
  if (!s) throw forbidden("missing_permission");
  return {
    userId: ctx.user.id,
    companyId: s.id,
    supplier: rfqSupplierOf(s),
    mainCategories: s.mainCategories,
  };
}

/** Writes: the company must not be suspended (ROLES "Suspended supplier company", B-25 off-behaviour). */
async function supplierWriter(ctx: SessionContext): Promise<Caller> {
  const c = await supplierCaller(ctx, "supplier.rfqs.write");
  if (c.supplier.status === "suspended") {
    throw forbidden("supplier_suspended", "Your company is suspended, so RFQs can't be saved or hidden.");
  }
  return c;
}

/** "Not interested" rows that hide an RFQ for this caller: the user's own (flag off) or the company's (flag on). */
function dismissalScope(c: Caller, flags: Flags): Prisma.RfqDismissalWhereInput {
  return flags.FF_RFQ_FEED_RULES ? { supplierId: c.companyId } : { userId: c.userId };
}

// ---- Response status (05 §8) ------------------------------------------------------------------------------------

interface HeadQuote {
  id: string;
  publicId: string;
  rfqId: string | null;
  status: string;
  version: number;
  shortlisted: boolean;
  validUntil: Date | null;
}

const headQuoteSelect = {
  id: true,
  publicId: true,
  rfqId: true,
  status: true,
  version: true,
  shortlisted: true,
  validUntil: true,
} as const satisfies Prisma.QuotationSelect;

/**
 * The company's latest head quotation per RFQ (revision snapshots are never quotations, ADR-008 item 7). With
 * FF_RFQ_LIMITS off a company may have several on one RFQ; the response status follows the newest.
 */
async function latestQuotes(supplierId: string, rfqIds?: readonly string[]): Promise<Map<string, HeadQuote>> {
  const rows = await db().quotation.findMany({
    where: { supplierId, parentQuotationId: null, rfqId: rfqIds ? { in: [...rfqIds] } : { not: null } },
    select: headQuoteSelect,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  const out = new Map<string, HeadQuote>();
  for (const r of rows) if (r.rfqId && !out.has(r.rfqId)) out.set(r.rfqId, r);
  return out;
}

/** SupplierRfqResponseStatus from the latest quotation's effective status (BR-QT-13, ADR-008 item 6). */
function responseStatusOf(q: HeadQuote | undefined, at: Date): ResponseStatus {
  if (!q) return "not_responded";
  const s = effectiveQuotationStatus(q.status as QuotationStatus, q.validUntil, at);
  switch (s) {
    case "draft":
      return "draft_quote";
    case "submitted":
    case "revised":
      return q.shortlisted ? "shortlisted" : "quoted";
    default:
      return s;
  }
}

// ---- Card ----------------------------------------------------------------------------------------------------------

const quoteCountSelect = {
  _count: { select: { quotations: { where: { parentQuotationId: null, status: { not: "draft" } } } } },
} as const satisfies Prisma.RfqSelect;

const cardSelect = {
  ...rfqAccessSelect,
  publicId: true,
  title: true,
  categoryId: true,
  category: { select: { id: true, slug: true, name: true } },
  quantity: true,
  unit: true,
  destinationCountry: true,
  destinationPort: true,
  targetPriceMinor: true,
  currency: true,
  publishedAt: true,
  createdAt: true,
  certificationsRequired: true,
  // BR-RFQ-13: only these buyer fields are ever read.
  buyerCompany: { select: { country: true, businessType: true, createdAt: true } },
  createdBy: { select: { emailVerified: true } },
  ...quoteCountSelect,
} as const satisfies Prisma.RfqSelect;
type CardRow = Prisma.RfqGetPayload<{ select: typeof cardSelect }>;

const detailSelect = {
  ...cardSelect,
  description: true,
  attachmentFileIds: true,
  sampleRequired: true,
  frequency: true,
  incoterm: true,
  requiredBy: true,
  shippingMethod: true,
  packaging: true,
  paymentPreference: true,
} as const satisfies Prisma.RfqSelect;
type DetailRow = Prisma.RfqGetPayload<{ select: typeof detailSelect }>;

interface CardFacts {
  invited: Set<string>;
  saved: Set<string>;
  dismissed: Set<string>;
  quotes: Map<string, HeadQuote>;
  quoted: Set<string>;
  matchIds: Set<string>;
}

/** The per-caller facts for a page of RFQs, in a fixed number of queries. */
async function loadFacts(c: Caller, rfqIds: string[], flags: Flags): Promise<CardFacts> {
  const ids = [...rfqIds];
  const [invites, saved, dismissed, quotes, quoted, matchIds] = await Promise.all([
    db().rfqInvite.findMany({ where: { rfqId: { in: ids }, supplierId: c.companyId }, select: { rfqId: true } }),
    db().savedItem.findMany({ where: { userId: c.userId, itemType: "rfq", itemId: { in: ids } }, select: { itemId: true } }),
    db().rfqDismissal.findMany({ where: { rfqId: { in: ids }, ...dismissalScope(c, flags) }, select: { rfqId: true } }),
    latestQuotes(c.companyId, ids),
    db().quotation.findMany({
      where: { rfqId: { in: ids }, supplierId: c.companyId, parentQuotationId: null, status: { not: "draft" } },
      select: { rfqId: true },
    }),
    supplierMatchCategoryIds(db(), c.mainCategories, flags.FF_RFQ_FEED_RULES === true),
  ]);
  return {
    invited: new Set(invites.map((x) => x.rfqId)),
    saved: new Set(saved.map((x) => x.itemId)),
    dismissed: new Set(dismissed.map((x) => x.rfqId)),
    quotes,
    quoted: new Set(quoted.map((x) => x.rfqId!)),
    matchIds: new Set(matchIds),
  };
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

function cardDto(r: CardRow, c: Caller, f: CardFacts, flags: Flags, at: Date, detail: boolean) {
  const facts = { invited: f.invited.has(r.id), quoted: f.quoted.has(r.id) };
  const lock = rfqQuoteLock(r as RfqAccessRow, c.supplier, facts, at);
  const q = f.quotes.get(r.id);
  return {
    id: r.publicId,
    status: effectiveRfqStatus(r.status as RfqStatus, r.deadline, at),
    title: r.title,
    category: r.category,
    quantity: r.quantity,
    unit: r.unit,
    destinationCountry: r.destinationCountry,
    destinationPort: r.destinationPort,
    targetUnitPrice: r.targetPriceMinor === null ? null : { amountMinor: Number(r.targetPriceMinor), currency: r.currency },
    deadline: iso(r.deadline),
    postedAt: (r.publishedAt ?? r.createdAt).toISOString(),
    quoteCount: r._count.quotations,
    buyer: {
      country: r.buyerCompany.country,
      businessType: r.buyerCompany.businessType,
      ...(detail ? { memberSince: r.buyerCompany.createdAt.getUTCFullYear() } : {}),
      emailVerified: flags.FF_RFQ_FEED_RULES ? r.createdBy.emailVerified : null,
    },
    visibility: r.visibility,
    invited: facts.invited,
    matching: r.categoryId !== null && f.matchIds.has(r.categoryId),
    saved: f.saved.has(r.id),
    dismissed: f.dismissed.has(r.id),
    certificationsRequired: r.certificationsRequired,
    responseStatus: responseStatusOf(q, at),
    myQuotation: q
      ? {
          id: q.publicId,
          status: effectiveQuotationStatus(q.status as QuotationStatus, q.validUntil, at),
          version: q.version,
          shortlisted: q.shortlisted,
        }
      : null,
    quotable: lock === null,
    quoteLock: lock ? { reason: lock, message: lockMessages[lock] } : null,
  };
}

// ---- SRFQ-01 feed ------------------------------------------------------------------------------------------------

export interface SupplierRfqsQuery {
  view: (typeof SUPPLIER_RFQ_VIEWS)[number];
  saved: boolean;
  dismissed: boolean;
  category?: string;
  destinationCountry?: string[];
  buyerCountry?: string[];
  quantityMin?: number;
  quantityMax?: number;
  deadlineBefore?: string;
  postedAfter?: string;
  certifications?: string[];
  responseStatus?: ResponseStatus[];
  q?: string;
  sort: (typeof SUPPLIER_RFQ_SORTS)[number];
  cursor?: string;
  limit: number;
}

const ORDER: Record<SupplierRfqsQuery["sort"], Prisma.RfqOrderByWithRelationInput[]> = {
  posted_desc: [{ publishedAt: { sort: "desc", nulls: "last" } }, { id: "desc" }],
  deadline_asc: [{ deadline: { sort: "asc", nulls: "last" } }, { id: "asc" }],
};

const utcDayStart = (d: string) => new Date(`${d}T00:00:00.000Z`);

/** `responseStatus` filter: the RFQs whose per-company response status is one of `wanted`. */
async function responseStatusWhere(c: Caller, wanted: readonly ResponseStatus[], at: Date): Promise<Prisma.RfqWhereInput> {
  const quotes = await latestQuotes(c.companyId);
  const ids = [...quotes.entries()].filter(([, q]) => wanted.includes(responseStatusOf(q, at))).map(([id]) => id);
  const or: Prisma.RfqWhereInput[] = [{ id: { in: ids } }];
  if (wanted.includes("not_responded")) {
    or.push({ quotations: { none: { supplierId: c.companyId, parentQuotationId: null } } });
  }
  return { OR: or };
}

/**
 * The feed's own clauses (SRFQ-01): RFQ_VISIBLE, open before the deadline (or the saved list), not hidden by Not
 * interested, and BR-RFQ-02 matching for `view=matching`. Shared by the list and the WF-035 dashboard KPI, so the KPI
 * counts exactly what "Matched to My Categories" lists (UX-4, M3 UX review).
 */
async function feedWhere(
  c: Caller,
  flags: Flags,
  at: Date,
  q: Pick<SupplierRfqsQuery, "saved" | "dismissed" | "view">,
): Promise<Prisma.RfqWhereInput[]> {
  const and: Prisma.RfqWhereInput[] = [rfqVisibleWhere(c.supplier)];

  if (q.saved) {
    // Saved RFQs (per user), in any status the company may still see; `view` does not narrow the saved list.
    const saved = await db().savedItem.findMany({ where: { userId: c.userId, itemType: "rfq" }, select: { itemId: true } });
    and.push({ id: { in: saved.map((s) => s.itemId) } });
  } else {
    // The feed: open RFQs before their deadline (a live RFQ past it is effectively expired, ADR-008 item 6).
    and.push({ status: { in: [...RFQ_OPEN_STATUSES] } }, { OR: [{ deadline: null }, { deadline: { gt: at } }] });
  }

  const dismissed: Prisma.RfqWhereInput = { dismissals: { some: dismissalScope(c, flags) } };
  and.push(q.dismissed ? dismissed : { dismissals: { none: dismissalScope(c, flags) } });

  if (q.view === "matching" && !q.saved && !q.dismissed) {
    const ids = await supplierMatchCategoryIds(db(), c.mainCategories, flags.FF_RFQ_FEED_RULES === true);
    and.push({ categoryId: { in: ids } });
  }
  return and;
}

/**
 * WF-035 KPI "Open RFQs matching you" (05 §3): the number of RFQs the caller's feed lists under `view=matching` with no
 * other filter. 0 when the member's role has no `supplier.rfqs.view` for this company (it has no feed).
 */
/**
 * B-81 (approved D-31) for the WF-046 pages: why the caller's `pending` supplier company sees a limited marketplace.
 * `verification` = registration finished (open `all_verified` RFQs show read-only, quote lock `supplier_not_verified`);
 * `registration` = still registering (invited RFQs only); false = active, suspended or no supplier company.
 */
export async function supplierRfqStanding(ctx: SessionContext): Promise<"registration" | "verification" | false> {
  const m = ctx.memberships.find((x) => x.companyKind === "supplier");
  if (!m || m.companyStatus !== "pending") return false;
  const s = await db().supplierCompany.findFirst({
    where: { id: m.companyId, deletedAt: null },
    select: { status: true, onboardingCompletedAt: true },
  });
  if (!s || s.status !== "pending") return false;
  return s.onboardingCompletedAt ? "verification" : "registration";
}

export async function countMatchingFeedRfqs(ctx: SessionContext, companyId: string): Promise<number> {
  const key: PermissionKey = "supplier.rfqs.view";
  const member = ctx.memberships.some(
    (x) => x.companyKind === "supplier" && x.companyId === companyId && roleGrants(`supplier.${x.role}` as RoleCode, key),
  );
  if (!member) return 0;
  const c = await supplierCaller(ctx, key, companyId);
  const flags = await getFlags();
  const where = await feedWhere(c, flags, now(), { view: "matching", saved: false, dismissed: false });
  return db().rfq.count({ where: { AND: where } });
}

export async function listSupplierRfqs(ctx: SessionContext, q: SupplierRfqsQuery) {
  const c = await supplierCaller(ctx, "supplier.rfqs.view");
  const flags = await getFlags();
  const at = now();
  if (q.dismissed && !flags.FF_RFQ_FEED_RULES) {
    throw validationFailed([{ path: "dismissed", code: "not_available", message: "Hidden RFQs are not available." }]);
  }
  const offset = readOffset(q.cursor);
  const and = await feedWhere(c, flags, at, q);

  if (q.category !== undefined) {
    const cat = resolveCategoryFilter(await loadPublicCategoryTreeWithoutCounts(await loadVisibility()), q.category);
    and.push({ categoryId: { in: subtreeIds(cat!) } });
  }
  if (q.destinationCountry?.length) and.push({ destinationCountry: { in: q.destinationCountry } });
  if (q.buyerCountry?.length) and.push({ buyerCompany: { country: { in: q.buyerCountry } } });
  if (q.quantityMin !== undefined) and.push({ quantity: { gte: q.quantityMin } });
  if (q.quantityMax !== undefined) and.push({ quantity: { lte: q.quantityMax } });
  // Dates are whole UTC days, inclusive (same day logic as B-77 / CRON-01).
  if (q.deadlineBefore) and.push({ deadline: { lt: new Date(utcDayStart(q.deadlineBefore).getTime() + DAY_MS) } });
  if (q.postedAfter) and.push({ publishedAt: { gte: utcDayStart(q.postedAfter) } });
  if (q.certifications?.length) and.push({ certificationsRequired: { hasEvery: q.certifications } });
  if (q.responseStatus?.length) and.push(await responseStatusWhere(c, q.responseStatus, at));
  const text = q.q?.trim();
  if (text) {
    and.push({ OR: [{ publicId: { equals: text.toUpperCase() } }, { title: containsText(text) }] });
  }

  const rows = await db().rfq.findMany({
    where: { AND: and },
    select: cardSelect,
    orderBy: ORDER[q.sort],
    skip: offset,
    take: q.limit + 1,
  });
  const page = rows.slice(0, q.limit);
  const facts = await loadFacts(c, page.map((r) => r.id), flags);
  return {
    items: page.map((r) => cardDto(r, c, facts, flags, at, false)),
    nextCursor: rows.length > q.limit ? offsetCursor(offset + q.limit) : null,
  };
}

// ---- SRFQ-02 detail ------------------------------------------------------------------------------------------------

export async function getSupplierRfq(ctx: SessionContext, publicId: string) {
  const c = await supplierCaller(ctx, "supplier.rfqs.view");
  const r: DetailRow | null = await db().rfq.findUnique({ where: { publicId }, select: detailSelect });
  // RFQ_VISIBLE through the one predicate (ADR-009); only the supplier grant serves this endpoint.
  if (!r || (await canReadRfq(db(), ctx, r)) !== "supplier") throw notFound("RFQ");
  const flags = await getFlags();
  const at = now();
  const [facts, attachments] = await Promise.all([loadFacts(c, [r.id], flags), attachmentsOf(r.attachmentFileIds)]);
  return {
    ...cardDto(r, c, facts, flags, at, true),
    description: r.description ?? "",
    attachments,
    sampleRequired: r.sampleRequired,
    frequency: r.frequency,
    incoterm: r.incoterm,
    requiredBy: r.requiredBy ? r.requiredBy.toISOString().slice(0, 10) : null,
    shippingMethod: r.shippingMethod,
    packaging: r.packaging,
    paymentPreference: r.paymentPreference,
  };
}

// ---- SRFQ-03…06 writes -------------------------------------------------------------------------------------------

/** The RFQ for a write: RFQ_VISIBLE for the caller's company (trade-access), else 404. */
async function visibleRfq(c: Caller, publicId: string) {
  const r = await db().rfq.findUnique({ where: { publicId }, select: { ...rfqAccessSelect, publicId: true } });
  if (!r || !(await isRfqVisibleToSupplier(db(), r, c.supplier))) throw notFound("RFQ");
  return r;
}

const isUniqueViolation = (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";

/** SRFQ-03: save for the calling user (`saved_items`, unique per user). */
export async function saveSupplierRfq(ctx: SessionContext, publicId: string, meta: RequestMeta) {
  const c = await supplierWriter(ctx);
  const rfq = await visibleRfq(c, publicId);
  const key = { userId: c.userId, itemType: "rfq" as const, itemId: rfq.id };
  const existing = await db().savedItem.findUnique({ where: { userId_itemType_itemId: key } });
  if (!existing) {
    try {
      await db().$transaction(async (tx) => {
        const row = await tx.savedItem.create({ data: key });
        await audit(tx, {
          actor: actorOf(ctx, "supplier"),
          action: "rfq.saved",
          entityType: tradeAuditEntityType("rfq.saved"),
          entityId: rfq.id,
          entityPublicId: rfq.publicId,
          after: { saved: true },
          metadata: { savedItemId: row.id, supplierId: c.companyId },
          meta,
        });
      });
    } catch (err) {
      // A concurrent save of the same RFQ by the same user won the unique race: already saved, no second audit row.
      if (!isUniqueViolation(err)) throw err;
    }
  }
  return { rfqId: rfq.publicId, saved: true };
}

/** SRFQ-04: remove the calling user's saved row. */
export async function unsaveSupplierRfq(ctx: SessionContext, publicId: string, meta: RequestMeta) {
  const c = await supplierWriter(ctx);
  const rfq = await visibleRfq(c, publicId);
  await db().$transaction(async (tx) => {
    const rows = await tx.savedItem.findMany({ where: { userId: c.userId, itemType: "rfq", itemId: rfq.id }, select: { id: true } });
    const { count } = await tx.savedItem.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
    if (count === 0) return;
    await audit(tx, {
      actor: actorOf(ctx, "supplier"),
      action: "rfq.unsaved",
      entityType: tradeAuditEntityType("rfq.unsaved"),
      entityId: rfq.id,
      entityPublicId: rfq.publicId,
      before: { saved: true },
      after: { saved: false },
      metadata: { savedItemId: rows[0]!.id, supplierId: c.companyId },
      meta,
    });
  });
  return { rfqId: rfq.publicId, saved: false };
}

/** SRFQ-05: Not interested (per user while FF_RFQ_FEED_RULES is off, per company when on; B-72). */
export async function dismissSupplierRfq(ctx: SessionContext, publicId: string, meta: RequestMeta) {
  const c = await supplierWriter(ctx);
  const flags = await getFlags();
  const scope = flags.FF_RFQ_FEED_RULES ? ("company" as const) : ("user" as const);
  const rfq = await visibleRfq(c, publicId);
  const already = await db().rfqDismissal.findFirst({ where: { rfqId: rfq.id, ...dismissalScope(c, flags) }, select: { id: true } });
  if (!already) {
    try {
      await db().$transaction(async (tx) => {
        const row = await tx.rfqDismissal.create({ data: { rfqId: rfq.id, supplierId: c.companyId, userId: c.userId } });
        await audit(tx, {
          actor: actorOf(ctx, "supplier"),
          action: "rfq.dismissed",
          entityType: tradeAuditEntityType("rfq.dismissed"),
          entityId: rfq.id,
          entityPublicId: rfq.publicId,
          after: { dismissed: true, scope },
          metadata: { rfqDismissalId: row.id, supplierId: c.companyId },
          meta,
        });
      });
    } catch (err) {
      // Same user, same RFQ, concurrent request (unique rfq + user): already dismissed, no second audit row.
      if (!isUniqueViolation(err)) throw err;
    }
  }
  return { rfqId: rfq.publicId, dismissed: true, scope };
}

/** SRFQ-06 (FF_RFQ_FEED_RULES on; the route answers 404 while off): undo the company's dismissal. */
export async function undoDismissSupplierRfq(ctx: SessionContext, publicId: string, meta: RequestMeta) {
  const c = await supplierWriter(ctx);
  const rfq = await visibleRfq(c, publicId);
  await db().$transaction(async (tx) => {
    const rows = await tx.rfqDismissal.findMany({ where: { rfqId: rfq.id, supplierId: c.companyId }, select: { id: true } });
    const { count } = await tx.rfqDismissal.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
    if (count === 0) return;
    await audit(tx, {
      actor: actorOf(ctx, "supplier"),
      action: "rfq.dismissal_undone",
      entityType: tradeAuditEntityType("rfq.dismissal_undone"),
      entityId: rfq.id,
      entityPublicId: rfq.publicId,
      before: { dismissed: true },
      after: { dismissed: false, scope: "company" },
      metadata: { rfqDismissalIds: rows.map((r) => r.id), supplierId: c.companyId },
      meta,
    });
  });
  return { rfqId: rfq.publicId, dismissed: false, scope: "company" as const };
}
