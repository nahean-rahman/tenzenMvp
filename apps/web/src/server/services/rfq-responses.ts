// RFQ-06 supplier responses table and RFQ-07 side-by-side comparison (T3-12; WF-017, WF-018). Buyer-side reads of the
// quotations on the caller's own RFQ: ownership is the RFQ's buyer company (404 otherwise), `buyer.rfqs.view` is
// checked by the route. Never `draft` quotations and never revision snapshots (BR-QT-09, ADR-008 item 7); statuses are
// effective (an open quotation past its validity reads `expired`, ADR-008 item 6 / BR-QT-13).
import type { Prisma } from "@tenzen/db";
import {
  QUOTATION_OPEN,
  RFQ_LIVE,
  can,
  effectiveQuotationStatus,
  type FlagKey,
  effectiveRfqStatus,
  type InquiryStatus,
  type QuotationStatus,
  type RFQ_QUOTATION_SORTS,
  type RfqStatus,
} from "@tenzen/shared";
import { now } from "../clock";
import { db } from "../db";
import { getFlags } from "../flags";
import { validationFailed } from "../http/errors";
import type { SessionContext } from "../session";
import { servedUrls, uploadIdOfPath, yearsInBusiness } from "./catalog/cards";
import { offsetCursor, readOffset } from "./paging";
import { ownedRfqId } from "./rfqs";
import { buyerQuotationsWhere } from "./trade-access";
import { uploadContentPath } from "./uploads";

type Sort = (typeof RFQ_QUOTATION_SORTS)[number];
const OPEN = QUOTATION_OPEN as readonly string[];
const LIVE = RFQ_LIVE as readonly string[];

/** 00:00 UTC of `at`'s date: a quotation is expired once `valid_until` < this (BR-QT-13). */
const utcToday = (at: Date) => new Date(`${at.toISOString().slice(0, 10)}T00:00:00Z`);

/** `where` for one effective quotation status (RFQ-06 and BQT-01 filters). */
export function effectiveQuotationWhere(status: QuotationStatus, at: Date): Prisma.QuotationWhereInput {
  const today = utcToday(at);
  if (OPEN.includes(status)) return { status, OR: [{ validUntil: null }, { validUntil: { gte: today } }] };
  if (status === "expired") {
    return { OR: [{ status: "expired" }, { status: { in: [...QUOTATION_OPEN] }, validUntil: { lt: today } }] };
  }
  return { status };
}

export const supplierSelect = {
  id: true,
  publicId: true,
  slug: true,
  legalName: true,
  brandName: true,
  logoUrl: true,
  verificationLevel: true,
  country: true,
  establishedYear: true,
  certifications: true,
  responseRate: true,
  onTimeRate: true,
} as const satisfies Prisma.SupplierCompanySelect;

const quotationSelect = {
  id: true,
  publicId: true,
  version: true,
  status: true,
  shortlisted: true,
  quantity: true,
  unit: true,
  unitPriceMinor: true,
  totalMinor: true,
  currency: true,
  moq: true,
  leadTimeDays: true,
  validUntil: true,
  incoterm: true,
  port: true,
  paymentTerms: true,
  sampleTerms: true,
  notes: true,
  attachmentFileIds: true,
  submittedAt: true,
  createdAt: true,
  updatedAt: true,
  supplier: { select: supplierSelect },
} as const satisfies Prisma.QuotationSelect;
type QuotationRow = Prisma.QuotationGetPayload<{ select: typeof quotationSelect }>;

const money = (amount: bigint | null, currency: string) => ({ amountMinor: Number(amount ?? 0n), currency });

export function supplierRef(s: QuotationRow["supplier"], logos: ReadonlyMap<string, string>) {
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

// ---- Buyer quotation actions: ONE source for RFQ-06/07 row actions, BQT-02 `actions` and the BQT-03…07 checks ----

/** The buyer actions on a quotation (BQT-03 shortlist, BQT-07 unshortlist, BQT-04, BQT-05, BQT-06). */
export type BuyerQuotationAction = "shortlist" | "unshortlist" | "requestRevision" | "reject" | "accept";

/** What the preconditions read. Statuses are EFFECTIVE (ADR-008 item 6: past validity / deadline = `expired`). */
export interface QuotationActionState {
  status: QuotationStatus;
  shortlisted: boolean;
  /** The RFQ's effective status; null for an inquiry quotation. */
  rfqStatus: RfqStatus | null;
  /** The quoting supplier company is suspended (BR-QT-14 reads it for inquiry quotations). */
  supplierSuspended: boolean;
  /** The inquiry's status for an inquiry quotation; null for an RFQ quotation. */
  inquiryStatus: InquiryStatus | null;
}

/**
 * Which record refuses `action` in state `s` (null = allowed). The order of the checks is the order of the 409s:
 * - shortlist (BR-RFQ-07): RFQ quotations only; the quotation open and not yet shortlisted; the RFQ live.
 * - unshortlist (BQT-07, BR-QT-12 proposed): RFQ quotations only; shortlisted; the RFQ live.
 * - requestRevision (BR-QT-05): `submitted` / `revised`; an RFQ quotation also needs a live RFQ; an inquiry quotation
 *   needs its inquiry not `closed` (the supplier cannot revise there, SQT-07; T3-18).
 * - reject (BR-QT-06): any open quotation; the RFQ need not be live.
 * - accept (BR-QT-07, BR-RFQ-08): `submitted` / `revised`; an RFQ quotation needs a live RFQ; an inquiry quotation of
 *   a suspended supplier is refused only with FF_SUSPENDED_SUPPLIER_QUOTES on (BR-QT-14 proposed, B-79).
 */
export function quotationActionRefusal(
  action: BuyerQuotationAction,
  s: QuotationActionState,
  flags: Partial<Record<FlagKey, boolean>>,
): "quotation" | "rfq" | "inquiry" | "supplier_suspended" | null {
  const open = OPEN.includes(s.status);
  const decidable = s.status === "submitted" || s.status === "revised";
  const rfqLive = s.rfqStatus !== null && LIVE.includes(s.rfqStatus);
  switch (action) {
    case "shortlist":
      if (s.rfqStatus === null || !open || s.shortlisted) return "quotation";
      return rfqLive ? null : "rfq";
    case "unshortlist":
      if (s.rfqStatus === null || !s.shortlisted) return "quotation";
      return rfqLive ? null : "rfq";
    case "requestRevision":
      if (!decidable) return "quotation";
      if (s.rfqStatus === null) return s.inquiryStatus === "closed" ? "inquiry" : null;
      return rfqLive ? null : "rfq";
    case "reject":
      return open ? null : "quotation";
    case "accept":
      if (!decidable) return "quotation";
      if (s.rfqStatus !== null && !rfqLive) return "rfq";
      if (s.rfqStatus === null && s.supplierSuspended && flags.FF_SUSPENDED_SUPPLIER_QUOTES) return "supplier_suspended";
      return null;
  }
}

/**
 * Buttons the caller may use (BR-GEN-10, BQT-02 `actions`): the permission for the quotation's buyer company plus
 * quotationActionRefusal; `unshortlist` only with FF_QUOTATION_REASON_CODES, `message` only with FF_RFQ_MESSAGES
 * (RFQ quotations; BQT-08/09).
 */
export function buyerQuotationActions(
  ctx: SessionContext,
  buyerCompanyId: string,
  s: QuotationActionState,
  flags: Partial<Record<FlagKey, boolean>>,
) {
  const respond = can(ctx.principal, "buyer.quotations.respond", { buyerCompanyId });
  const accept = can(ctx.principal, "buyer.quotations.accept", { buyerCompanyId });
  const ok = (a: BuyerQuotationAction) => quotationActionRefusal(a, s, flags) === null;
  return {
    shortlist: respond && ok("shortlist"),
    unshortlist: respond && !!flags.FF_QUOTATION_REASON_CODES && ok("unshortlist"),
    requestRevision: respond && ok("requestRevision"),
    reject: respond && ok("reject"),
    accept: accept && ok("accept"),
    message: respond && !!flags.FF_RFQ_MESSAGES && s.rfqStatus !== null && s.status !== "draft",
  };
}

/** RFQ-06 / RFQ-07 row actions (RFQ quotations): the same rules as BQT-03…06. */
export function quotationRowActions(
  ctx: SessionContext,
  buyerCompanyId: string,
  rfqStatus: RfqStatus,
  q: { status: QuotationStatus; shortlisted: boolean },
) {
  const a = buyerQuotationActions(ctx, buyerCompanyId, { ...q, rfqStatus, supplierSuspended: false, inquiryStatus: null }, {});
  return { view: true, shortlist: a.shortlist, requestRevision: a.requestRevision, reject: a.reject, accept: a.accept };
}

async function rfqHead(ctx: SessionContext, publicId: string) {
  const id = await ownedRfqId(ctx, publicId);
  return db().rfq.findUniqueOrThrow({
    where: { id },
    select: { id: true, publicId: true, title: true, status: true, deadline: true, quantity: true, unit: true, buyerCompanyId: true },
  });
}

const ORDER: Record<Sort, Prisma.QuotationOrderByWithRelationInput[]> = {
  submitted_desc: [{ submittedAt: { sort: "desc", nulls: "last" } }, { id: "desc" }],
  unit_price_asc: [{ currency: "asc" }, { unitPriceMinor: { sort: "asc", nulls: "last" } }, { id: "asc" }],
  total_asc: [{ currency: "asc" }, { totalMinor: { sort: "asc", nulls: "last" } }, { id: "asc" }],
  lead_time_asc: [{ leadTimeDays: { sort: "asc", nulls: "last" } }, { id: "asc" }],
};

// ---- RFQ-06 ------------------------------------------------------------------------------------------------------

export async function listRfqQuotations(
  ctx: SessionContext,
  publicId: string,
  q: { status?: QuotationStatus[]; shortlisted?: boolean; sort: Sort; cursor?: string; limit: number },
) {
  const rfq = await rfqHead(ctx, publicId);
  const at = now();
  const offset = readOffset(q.cursor);
  const rfqStatus = effectiveRfqStatus(rfq.status as RfqStatus, rfq.deadline, at);
  // Head rows only, never a draft (BR-QT-09): the buyer list filter from trade-access (ADR-009, reviewer M3 R-1).
  const filters: Prisma.QuotationWhereInput[] = [buyerQuotationsWhere(rfq.buyerCompanyId), { rfqId: rfq.id }];
  if (q.status?.length) filters.push({ OR: q.status.map((s) => effectiveQuotationWhere(s, at)) });
  if (q.shortlisted !== undefined) filters.push({ shortlisted: q.shortlisted });
  const rows = await db().quotation.findMany({
    where: { AND: filters },
    select: quotationSelect,
    orderBy: ORDER[q.sort],
    skip: offset,
    take: q.limit + 1,
  });
  const page = rows.slice(0, q.limit);
  const logos = await servedUrls(db(), page.map((r) => uploadIdOfPath(r.supplier.logoUrl)));
  return {
    items: page.map((r) => {
      const status = effectiveQuotationStatus(r.status as QuotationStatus, r.validUntil, at);
      return {
        id: r.publicId,
        version: r.version,
        status,
        shortlisted: r.shortlisted,
        supplier: supplierRef(r.supplier, logos),
        unitPrice: money(r.unitPriceMinor, r.currency),
        total: money(r.totalMinor, r.currency),
        quantity: r.quantity ?? 0,
        unit: r.unit ?? "",
        moq: r.moq,
        leadTimeDays: r.leadTimeDays,
        validUntil: r.validUntil ? r.validUntil.toISOString().slice(0, 10) : null,
        incoterm: r.incoterm,
        port: r.port,
        submittedAt: (r.submittedAt ?? r.createdAt).toISOString(),
        updatedAt: r.updatedAt.toISOString(),
        actions: quotationRowActions(ctx, rfq.buyerCompanyId, rfqStatus, { status, shortlisted: r.shortlisted }),
      };
    }),
    nextCursor: rows.length > q.limit ? offsetCursor(offset + q.limit) : null,
  };
}

// ---- RFQ-07 ------------------------------------------------------------------------------------------------------

/** BR-QT-10: the column ids holding the lowest (or, for lead time, shortest) value; ties list every column. */
function lowest(cols: { id: string; value: bigint | number | null }[]): string[] {
  const present = cols.filter((c): c is { id: string; value: bigint | number } => c.value !== null);
  if (!present.length) return [];
  const min = present.reduce((m, c) => (c.value < m ? c.value : m), present[0]!.value);
  return present.filter((c) => c.value === min).map((c) => c.id);
}

export async function compareRfqQuotations(ctx: SessionContext, publicId: string, quotationIds: string[]) {
  const rfq = await rfqHead(ctx, publicId);
  const at = now();
  const flags = await getFlags();
  const rows = await db().quotation.findMany({
    where: { AND: [buyerQuotationsWhere(rfq.buyerCompanyId), { publicId: { in: quotationIds }, rfqId: rfq.id }] },
    select: quotationSelect,
  });
  const byId = new Map(rows.map((r) => [r.publicId, r]));
  const issues = quotationIds.flatMap((id, i) =>
    byId.has(id) ? [] : [{ path: `quotationIds.${i}`, code: "unavailable", message: "This quotation can't be compared." }],
  );
  if (issues.length) throw validationFailed(issues);
  const ordered = quotationIds.map((id) => byId.get(id)!);
  const rfqStatus = effectiveRfqStatus(rfq.status as RfqStatus, rfq.deadline, at);
  const fileIds = [...new Set(ordered.flatMap((r) => r.attachmentFileIds))];
  const [logos, files] = await Promise.all([
    servedUrls(db(), ordered.map((r) => uploadIdOfPath(r.supplier.logoUrl))),
    fileIds.length
      ? db().fileObject.findMany({
          where: { id: { in: fileIds }, deletedAt: null },
          select: { id: true, originalName: true, mime: true, sizeBytes: true },
        })
      : Promise.resolve([]),
  ]);
  const fileById = new Map(files.map((f) => [f.id, f]));
  const metric = (d: Prisma.Decimal | null) => (flags.FF_SUPPLIER_METRICS && d !== null ? Number(d) : null);
  const columns = ordered.map((r) => {
    const status = effectiveQuotationStatus(r.status as QuotationStatus, r.validUntil, at);
    const a = quotationRowActions(ctx, rfq.buyerCompanyId, rfqStatus, { status, shortlisted: r.shortlisted });
    return {
      quotation: { id: r.publicId, version: r.version, status, shortlisted: r.shortlisted },
      supplier: {
        ...supplierRef(r.supplier, logos),
        yearsInBusiness: yearsInBusiness(r.supplier.establishedYear),
        certifications: r.supplier.certifications,
        metrics: { responseRate: metric(r.supplier.responseRate), onTimeRate: metric(r.supplier.onTimeRate) },
      },
      unitPrice: money(r.unitPriceMinor, r.currency),
      total: money(r.totalMinor, r.currency),
      quantity: r.quantity ?? 0,
      unit: r.unit ?? "",
      moq: r.moq,
      leadTimeDays: r.leadTimeDays,
      incoterm: r.incoterm,
      port: r.port,
      paymentTerms: r.paymentTerms,
      validUntil: r.validUntil ? r.validUntil.toISOString().slice(0, 10) : null,
      sampleTerms: r.sampleTerms,
      notes: r.notes,
      attachments: r.attachmentFileIds
        .map((id) => fileById.get(id))
        .filter((f): f is NonNullable<typeof f> => !!f)
        .map((f) => ({
          uploadId: f.id,
          fileName: f.originalName ?? "file",
          contentType: f.mime,
          sizeBytes: f.sizeBytes,
          contentUrl: uploadContentPath(f.id),
        })),
      actions: { accept: a.accept, requestRevision: a.requestRevision, reject: a.reject },
    };
  });
  // Money is compared only when every column has the same currency (no FX conversion of quotation money).
  const oneCurrency = new Set(ordered.map((r) => r.currency)).size === 1;
  return {
    rfq: { id: rfq.publicId, title: rfq.title, status: rfqStatus, quantity: rfq.quantity, unit: rfq.unit },
    columns,
    highlights: {
      unitPrice: oneCurrency ? lowest(ordered.map((r) => ({ id: r.publicId, value: r.unitPriceMinor }))) : [],
      total: oneCurrency ? lowest(ordered.map((r) => ({ id: r.publicId, value: r.totalMinor }))) : [],
      leadTime: lowest(ordered.map((r) => ({ id: r.publicId, value: r.leadTimeDays }))),
    },
  };
}
