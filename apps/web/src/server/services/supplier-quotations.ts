// SQT-01…08: the supplier's quotations (WF-045 "Send quotation", WF-046 "Submit quotation", WF-047 composer, WF-048
// list; 05 §9). Contract: docs/api/openapi.yaml (T3-03). Binding decisions: ADR-008 (trade-state module, lock order,
// effective expiry, revision snapshots), ADR-009 (trade-access predicates, attach-time upload rules), CTO D5 (tabs).
//
// - Who: `supplier.quotations.view` reads (owner, manager, sales, finance, viewer), `supplier.quotations.write` writes
//   (owner, manager, sales); the route checks the key, the service checks ownership through trade-access (another
//   company's quotation or a revision snapshot id is 404). A member of a suspended company gets 403
//   `supplier_suspended` on every write (B-25 off-behaviour). Impersonation is refused by the route wrapper.
// - Sources: an RFQ needs RFQ_VISIBLE (404) and RFQ_QUOTABLE (BR-VER-13: 409 when the RFQ is not live / past its
//   deadline, 403 with the quote-lock reason otherwise), both from trade-access/rfq.ts. An inquiry must be the
//   company's own (404) and open (409); with FF_UNVERIFIED_SUPPLIER_LISTING off the company must be ≥ Verified (403).
// - Money: total = quantity × unit price (BR-QT-08), computed here, + freight only with FF_QUOTATION_TEMPLATES
//   (BR-QT-11; `freight` is 422 `not_available` while off). Minor units, no conversion (BR-GEN-03).
// - Drafts (SQT-02/04/08) change no status and are plain audited writes (`quotation.created|updated|deleted`); SQT-04
//   uses `edit_version` (ADR-005, ADR-008 item 5). Submit, withdraw and revise run in `runTradeTransaction` and change
//   status only through `move()` / `applySideEffect()` (ADR-008 items 1, 3); revise freezes version n with
//   `snapshotQuotationVersion` (item 7). Writes judge validity by the effective status (BR-QT-13, item 6).
import type { DbOrTx, Prisma } from "@tenzen/db";
import {
  InvalidTransitionError,
  can,
  effectiveQuotationStatus,
  effectiveRfqStatus,
  isQuotationPastValidity,
  MONEY_MINOR_MAX,
  QUOTATION_REJECT_REASONS,
  type FlagKey,
  type QuotationCreateInput,
  type QuotationReviseInput,
  type QuotationStatus,
  type QuotationUpdateInput,
  type RfqStatus,
  type SUPPLIER_QUOTATION_TABS,
  type VerificationLevel,
} from "@tenzen/shared";
import { actorOf, audit, type RequestMeta } from "../audit";
import { isProductPublic, loadVisibility } from "../catalog/visibility";
import { now } from "../clock";
import { staleVersion } from "../concurrency";
import { db } from "../db";
import { getFlags } from "../flags";
import { conflict, forbidden, notFound, validationFailed, type ApiError, type ValidationIssue } from "../http/errors";
import type { QuotationSource } from "../notify/registry";
import type { SessionContext } from "../session";
import { offsetCursor, readOffset } from "./paging";
import {
  canReadQuotation,
  inquiryAccessSelect,
  loadRfqSupplier,
  loadRfqSupplierFacts,
  rfqAccessSelect,
  rfqQuoteLock,
  rfqVisibleTo,
  supplierCanReadInquiry,
  supplierQuotationsWhere,
  type RfqAccessRow,
  type RfqQuoteLockReason,
  type RfqSupplier,
} from "./trade-access";
import { notifyTrade } from "./trade-notify";
import {
  TRADE_SIDE_EFFECTS,
  applySideEffect,
  effectiveStatusOf,
  lockQuotationGraph,
  move,
  runTradeTransaction,
  snapshotQuotationVersion,
  type TradeContext,
} from "./trade-state";
import { uploadContentPath } from "./uploads";
import { containsText } from "./like";

export const QUOTATION_ATTACH_TYPE = "Quotation";
const ATTACH_PURPOSE = "quotation_attachment";
/** BR-QT-02: validity default = submission + 14 days. */
export const QUOTATION_VALIDITY_DAYS = 14;
const DAY_MS = 86_400_000;
const OPEN: readonly QuotationStatus[] = ["submitted", "revision_requested", "revised"];
const NON_TERMINAL: readonly QuotationStatus[] = ["draft", ...OPEN];
const INQUIRY_OPEN = ["sent", "awaiting_supplier", "replied", "quoted"];
const LEVEL_ORDER: readonly VerificationLevel[] = ["unverified", "verified", "verified_exporter", "audited"];

type Flags = Record<FlagKey, boolean>;
type Tab = (typeof SUPPLIER_QUOTATION_TABS)[number];

// ---- Caller ---------------------------------------------------------------------------------------------------------
interface SupplierCaller {
  companyId: string;
  companyName: string;
  supplier: RfqSupplier;
}

/** The caller's supplier company holding `key` (the route already checked the key at collection level). */
async function supplierCaller(ctx: SessionContext, key: "supplier.quotations.view" | "supplier.quotations.write") {
  const m = ctx.memberships.find(
    (x) => x.companyKind === "supplier" && can(ctx.principal, key, { supplierCompanyId: x.companyId }),
  );
  if (!m) throw forbidden("missing_permission");
  const supplier = await loadRfqSupplier(db(), m.companyId);
  if (!supplier) throw forbidden("missing_permission");
  return { companyId: m.companyId, companyName: m.companyName, supplier } satisfies SupplierCaller;
}

/** Writes: the caller's company must not be suspended (ROLES "Suspended supplier company", B-25 off-behaviour). */
export async function supplierWriter(ctx: SessionContext): Promise<SupplierCaller> {
  const c = await supplierCaller(ctx, "supplier.quotations.write");
  if (c.supplier.status === "suspended") {
    throw forbidden("supplier_suspended", "Your company is suspended, so quotations can't be changed.");
  }
  return c;
}

/** Path parameter: anything but a head QT id (including a `QT-…-vN` snapshot id) names no quotation → 404. */
export function quotationParam(value: string | undefined): string {
  if (!value || !/^QT-[0-9]{4,8}$/.test(value)) throw notFound("Quotation");
  return value;
}

/** The caller company's head quotation by public id, else 404 (ADR-009: trade-access decides). */
async function ownHead(client: DbOrTx, ctx: SessionContext, publicId: string) {
  const row = await client.quotation.findFirst({
    where: { publicId, parentQuotationId: null },
    select: { id: true, publicId: true, supplierId: true, buyerCompanyId: true, status: true },
  });
  if (!row || canReadQuotation(ctx, row) !== "supplier") throw notFound("Quotation");
  return row;
}

// ---- Field handling -------------------------------------------------------------------------------------------------
interface Terms {
  productId: string | null;
  quantity: number | null;
  unit: string | null;
  unitPriceMinor: bigint | null;
  freightMinor: bigint;
  currency: string;
  moq: number | null;
  leadTimeDays: number | null;
  incoterm: string | null;
  port: string | null;
  paymentTerms: string | null;
  validUntil: Date | null;
  sampleTerms: string | null;
  notes: string | null;
  attachmentFileIds: string[];
}
type TermsInput = Partial<Omit<QuotationCreateInput, "rfqId" | "inquiryId">>;

const utcDay = (d: Date) => d.toISOString().slice(0, 10);
const dateOnly = (s: string) => new Date(`${s}T00:00:00.000Z`);
const addDays = (d: Date, n: number) => dateOnly(utcDay(new Date(d.getTime() + n * DAY_MS)));

/** BR-QT-08 (+ BR-QT-11 freight only with FF_QUOTATION_TEMPLATES; otherwise freight_minor stays 0). */
export function computeTotal(t: Pick<Terms, "quantity" | "unitPriceMinor" | "freightMinor">): bigint | null {
  if (t.quantity === null || t.unitPriceMinor === null) return null;
  return BigInt(t.quantity) * t.unitPriceMinor + t.freightMinor;
}

/** Applies a partial body onto the current terms (omitted = unchanged, null = cleared). Product ids are resolved. */
async function mergeTerms(
  client: DbOrTx,
  base: Terms,
  input: TermsInput,
  supplierId: string,
  flags: Flags,
  at: Date,
): Promise<Terms> {
  const issues: ValidationIssue[] = [];
  if (input.freight !== undefined && input.freight !== null && !flags.FF_QUOTATION_TEMPLATES) {
    issues.push({ path: "freight", code: "not_available", message: "Freight is not available." });
  }
  const out: Terms = { ...base, attachmentFileIds: [...base.attachmentFileIds] };
  if (input.productId !== undefined) {
    if (input.productId === null) out.productId = null;
    else {
      const p = await client.product.findFirst({
        where: { publicId: input.productId, supplierId, deletedAt: null },
        select: { id: true },
      });
      if (!p) issues.push({ path: "productId", code: "unknown_product", message: "Choose one of your own products." });
      else out.productId = p.id;
    }
  }
  if (input.quantity !== undefined) out.quantity = input.quantity;
  if (input.unit !== undefined) out.unit = input.unit;
  if (input.unitPrice !== undefined) {
    out.unitPriceMinor = input.unitPrice === null ? null : input.unitPrice.amountMinor;
    if (input.unitPrice) out.currency = input.unitPrice.currency;
  }
  if (input.freight !== undefined && flags.FF_QUOTATION_TEMPLATES) {
    out.freightMinor = input.freight === null ? 0n : input.freight.amountMinor;
    if (input.freight && input.freight.currency !== out.currency) {
      issues.push({ path: "freight.currency", code: "currency_mismatch", message: "Use the unit price currency." });
    }
  }
  for (const k of ["moq", "leadTimeDays", "incoterm", "port", "paymentTerms", "sampleTerms", "notes"] as const) {
    if (input[k] !== undefined) (out as unknown as Record<string, unknown>)[k] = input[k];
  }
  if (input.validUntil !== undefined) {
    out.validUntil = input.validUntil === null ? null : dateOnly(input.validUntil);
    if (input.validUntil !== null && input.validUntil < utcDay(at)) {
      issues.push({ path: "validUntil", code: "too_small", message: "Choose today or a later date." });
    }
  }
  if (input.unitPrice && input.unitPrice.amountMinor < 0n) {
    issues.push({ path: "unitPrice.amountMinor", code: "too_small", message: "Enter a price above zero." });
  }
  // Security review M3 L-2: freight is never negative (a total below the subtotal), and the computed total stays within
  // MONEY_MINOR_MAX so it never overflows int64 (500) or serialises as a different number than the one stored.
  if (input.freight && input.freight.amountMinor < 0n) {
    issues.push({ path: "freight.amountMinor", code: "too_small", message: "Enter a freight amount of 0 or more." });
  } else if (input.freight && input.freight.amountMinor > MONEY_MINOR_MAX) {
    issues.push({ path: "freight.amountMinor", code: "too_big", message: "Enter a smaller freight amount." });
  }
  if (input.unitPrice && input.unitPrice.amountMinor > MONEY_MINOR_MAX) {
    issues.push({ path: "unitPrice.amountMinor", code: "too_big", message: "Enter a smaller unit price." });
  }
  const total = issues.length ? null : computeTotal(out);
  if (total !== null && total > MONEY_MINOR_MAX) {
    issues.push({ path: "total", code: "too_big", message: "The total is too large. Lower the quantity or the unit price." });
  }
  if (input.attachmentUploadIds !== undefined) out.attachmentFileIds = [...input.attachmentUploadIds];
  if (issues.length) throw validationFailed(issues);
  return out;
}

/** SQT-05 / SQT-07 completeness (05 §9): quantity ≥ 1, unit, unit price > 0. */
function assertComplete(t: Terms): void {
  const issues: ValidationIssue[] = [];
  if (t.quantity === null || t.quantity < 1) issues.push({ path: "quantity", code: "required", message: "Enter the quantity." });
  if (!t.unit) issues.push({ path: "unit", code: "required", message: "Enter the unit." });
  if (t.unitPriceMinor === null || t.unitPriceMinor <= 0n) {
    issues.push({ path: "unitPrice", code: "required", message: "Enter a unit price above zero." });
  }
  if (issues.length) throw validationFailed(issues, "Complete the quotation before you send it.");
}

/**
 * ADR-009 item 4 attach-time rules for the ids newly added to a quotation: uploaded by the caller, purpose
 * `quotation_attachment`, status `ready`, not attached and not deleted (422 `invalid_upload`, 409 `upload_in_use`).
 * The attach itself is a conditional updateMany in the write transaction (`attachFiles`).
 */
async function assertAttachable(client: DbOrTx, ids: readonly string[], userId: string, allIds: readonly string[]) {
  if (!ids.length) return;
  const files = await client.fileObject.findMany({
    where: { id: { in: [...ids] } },
    select: { id: true, ownerId: true, purpose: true, status: true, deletedAt: true, attachedId: true },
  });
  const byId = new Map(files.map((f) => [f.id, f]));
  const invalid = (id: string) =>
    validationFailed([
      {
        path: `attachmentUploadIds.${allIds.indexOf(id)}`,
        code: "invalid_upload",
        message: "Attach your own completed PDF or image file.",
      },
    ]);
  for (const id of ids) {
    const f = byId.get(id);
    if (!f || f.deletedAt || f.ownerId !== userId || f.purpose !== ATTACH_PURPOSE) throw invalid(id);
  }
  for (const id of ids) {
    const f = byId.get(id)!;
    if (f.status === "attached" || f.attachedId) throw conflict("upload_in_use", "A file is already attached elsewhere.");
  }
  for (const id of ids) if (byId.get(id)!.status !== "ready") throw invalid(id);
}

async function attachFiles(tx: Prisma.TransactionClient, ids: readonly string[], userId: string, quotationId: string) {
  if (!ids.length) return;
  const r = await tx.fileObject.updateMany({
    where: { id: { in: [...ids] }, ownerId: userId, purpose: ATTACH_PURPOSE, status: "ready", attachedId: null, deletedAt: null },
    data: { attachedType: QUOTATION_ATTACH_TYPE, attachedId: quotationId, status: "attached" },
  });
  if (r.count !== ids.length) throw conflict("upload_in_use", "A file is already attached elsewhere.");
}

/** A draft never reached the buyer: its dropped files go back to `ready` (SQT-04 / SQT-08). */
async function releaseFiles(tx: Prisma.TransactionClient, ids: readonly string[], quotationId: string) {
  if (!ids.length) return;
  await tx.fileObject.updateMany({
    where: { id: { in: [...ids] }, attachedType: QUOTATION_ATTACH_TYPE, attachedId: quotationId },
    data: { attachedType: null, attachedId: null, status: "ready" },
  });
}

const termsSelect = {
  productId: true,
  quantity: true,
  unit: true,
  unitPriceMinor: true,
  freightMinor: true,
  currency: true,
  moq: true,
  leadTimeDays: true,
  incoterm: true,
  port: true,
  paymentTerms: true,
  validUntil: true,
  sampleTerms: true,
  notes: true,
  attachmentFileIds: true,
} as const satisfies Prisma.QuotationSelect;

const termsOf = (r: Prisma.QuotationGetPayload<{ select: typeof termsSelect }>): Terms => ({ ...r });

const termsData = (t: Terms) => ({
  productId: t.productId,
  quantity: t.quantity,
  unit: t.unit,
  unitPriceMinor: t.unitPriceMinor,
  freightMinor: t.freightMinor,
  totalMinor: computeTotal(t),
  currency: t.currency,
  moq: t.moq,
  leadTimeDays: t.leadTimeDays,
  incoterm: t.incoterm,
  port: t.port,
  paymentTerms: t.paymentTerms,
  validUntil: t.validUntil,
  sampleTerms: t.sampleTerms,
  notes: t.notes,
  attachmentFileIds: t.attachmentFileIds,
});

/** Audit / diff values in contract form (QuotationTerms field names, Money objects, ISO dates). */
function auditTerms(t: Terms, productPublicId: (id: string | null) => string | null) {
  const money = (m: bigint | null) => (m === null ? null : { amountMinor: Number(m), currency: t.currency });
  return {
    product: productPublicId(t.productId),
    quantity: t.quantity,
    unit: t.unit,
    unitPrice: money(t.unitPriceMinor),
    freight: t.freightMinor === 0n ? null : money(t.freightMinor),
    total: money(computeTotal(t)),
    moq: t.moq,
    leadTimeDays: t.leadTimeDays,
    incoterm: t.incoterm,
    port: t.port,
    paymentTerms: t.paymentTerms,
    validUntil: t.validUntil ? utcDay(t.validUntil) : null,
    sampleTerms: t.sampleTerms,
    notes: t.notes,
    attachments: t.attachmentFileIds,
  };
}

/** BR-QT-05 diff fields (components/schemas/QuotationDiffChange; `total` follows from quantity × unit price). */
const DIFF_FIELDS = [
  "product",
  "quantity",
  "unit",
  "unitPrice",
  "freight",
  "moq",
  "leadTimeDays",
  "incoterm",
  "port",
  "paymentTerms",
  "validUntil",
  "sampleTerms",
  "notes",
  "attachments",
] as const;

type AuditTerms = ReturnType<typeof auditTerms>;
export function diffTerms(before: AuditTerms, after: AuditTerms) {
  const changes: { field: string; before: unknown; after: unknown }[] = [];
  for (const f of DIFF_FIELDS) {
    if (JSON.stringify(before[f]) !== JSON.stringify(after[f])) changes.push({ field: f, before: before[f], after: after[f] });
  }
  return changes;
}

/** Changed keys only (SQT-04 audit: "changed fields only in before/after"). */
function changedOnly(before: AuditTerms, after: AuditTerms) {
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  for (const k of Object.keys(after) as (keyof AuditTerms)[]) {
    if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) {
      b[k] = before[k];
      a[k] = after[k];
    }
  }
  return { before: b, after: a };
}

async function productPublicIds(client: DbOrTx, ids: (string | null)[]) {
  const unique = [...new Set(ids.filter((x): x is string => !!x))];
  const rows = unique.length
    ? await client.product.findMany({ where: { id: { in: unique } }, select: { id: true, publicId: true } })
    : [];
  const map = new Map(rows.map((r) => [r.id, r.publicId]));
  return (id: string | null) => (id ? (map.get(id) ?? null) : null);
}

// ---- Source checks --------------------------------------------------------------------------------------------------
/** Locked-CTA copy per quote-lock reason (SQT errors and the SRFQ-01/02 `quoteLock.message`). */
export const lockMessages: Record<RfqQuoteLockReason, string> = {
  supplier_not_verified: "Get verified to send quotations on RFQs.",
  verified_exporter_required: "This RFQ is for Verified Exporters only.",
  supplier_suspended: "Your company is suspended, so you can't send quotations.",
  deadline_passed: "The deadline for this RFQ has passed.",
  rfq_not_open: "This RFQ is no longer open for quotations.",
};

/** 409 `invalid_state_transition` naming the RFQ (ADR-008 item 9), with its effective status when time ended it. */
function rfqNotOpen(rfq: { status: string; deadline: Date | null }, at: Date, attemptedAction: string): ApiError {
  const effective = effectiveRfqStatus(rfq.status as RfqStatus, rfq.deadline, at);
  return conflict("invalid_state_transition", lockMessages.rfq_not_open, {
    entity: "rfq",
    currentStatus: rfq.status,
    attemptedAction,
    ...(effective !== rfq.status ? { effectiveStatus: effective } : {}),
  });
}

function inquiryNotOpen(status: string, attemptedAction: string): ApiError {
  return conflict("invalid_state_transition", "This inquiry is closed.", { entity: "inquiry", currentStatus: status, attemptedAction });
}

/** RFQ_QUOTABLE as an error: 409 when the RFQ itself refuses (not live, past deadline), 403 with the lock reason. */
function assertRfqQuotable(rfq: RfqAccessRow, supplier: RfqSupplier, facts: { invited: boolean; quoted: boolean }, at: Date, action: string) {
  const lock = rfqQuoteLock(rfq, supplier, facts, at);
  if (lock === null) return;
  if (lock === "rfq_not_open" || lock === "deadline_passed") throw rfqNotOpen(rfq, at, action);
  throw forbidden(lock, lockMessages[lock]);
}

/** Inquiry quotes: ≥ Verified while FF_UNVERIFIED_SUPPLIER_LISTING is off (B-09 off-behaviour, BR-VER-13 spirit). */
export function inquiryQuoteLock(supplier: RfqSupplier, flags: Flags): RfqQuoteLockReason | null {
  if (supplier.status === "suspended") return "supplier_suspended";
  if (!flags.FF_UNVERIFIED_SUPPLIER_LISTING && LEVEL_ORDER.indexOf(supplier.verificationLevel) < LEVEL_ORDER.indexOf("verified")) {
    return "supplier_not_verified";
  }
  return null;
}

/** FF_RFQ_LIMITS on (BR-RFQ-11, B-06): one non-terminal quotation per company and RFQ. */
async function assertRfqLimit(client: DbOrTx, flags: Flags, rfqId: string, supplierId: string, exceptId?: string) {
  if (!flags.FF_RFQ_LIMITS) return;
  const other = await client.quotation.findFirst({
    where: {
      rfqId,
      supplierId,
      parentQuotationId: null,
      status: { in: [...NON_TERMINAL] },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { id: true },
  });
  if (other) throw conflict("already_exists", "Your company already has an open quotation on this RFQ.");
}

// ---- SQT-02 create ---------------------------------------------------------------------------------------------------
export async function createQuotation(ctx: SessionContext, input: QuotationCreateInput, meta: RequestMeta) {
  const caller = await supplierWriter(ctx);
  const flags = await getFlags();
  const at = now();
  const client = db();

  let rfqId: string | null = null;
  let inquiryId: string | null = null;
  let buyerCompanyId: string;
  const base: Terms = {
    productId: null,
    quantity: null,
    unit: null,
    unitPriceMinor: null,
    freightMinor: 0n,
    currency: "USD",
    moq: null,
    leadTimeDays: null,
    incoterm: null,
    port: null,
    paymentTerms: null,
    validUntil: null,
    sampleTerms: null,
    notes: null,
    attachmentFileIds: [],
  };

  if (input.rfqId) {
    const rfq = await client.rfq.findUnique({
      where: { publicId: input.rfqId },
      select: { ...rfqAccessSelect, quantity: true, unit: true, incoterm: true, currency: true },
    });
    if (!rfq) throw notFound("RFQ");
    const facts = await loadRfqSupplierFacts(client, rfq.id, caller.companyId);
    if (!rfqVisibleTo(rfq, caller.supplier, facts)) throw notFound("RFQ");
    assertRfqQuotable(rfq, caller.supplier, facts, at, "create_quotation");
    await assertRfqLimit(client, flags, rfq.id, caller.companyId);
    rfqId = rfq.id;
    buyerCompanyId = rfq.buyerCompanyId;
    Object.assign(base, { quantity: rfq.quantity, unit: rfq.unit, incoterm: rfq.incoterm, currency: rfq.currency });
  } else {
    // ADR-009 item 1 (security review M3 L-4): the supplier read predicate decides (own company, not deleted, not held).
    const inq = await client.inquiry.findUnique({
      where: { publicId: input.inquiryId! },
      select: { ...inquiryAccessSelect, productId: true, quantity: true, unit: true },
    });
    if (!inq || inq.supplierId !== caller.companyId || !supplierCanReadInquiry(ctx, inq)) throw notFound("Inquiry");
    if (!INQUIRY_OPEN.includes(inq.status)) throw inquiryNotOpen(inq.status, "create_quotation");
    const lock = inquiryQuoteLock(caller.supplier, flags);
    if (lock) throw forbidden(lock, lockMessages[lock]);
    inquiryId = inq.id;
    buyerCompanyId = inq.buyerCompanyId;
    Object.assign(base, { productId: inq.productId, quantity: inq.quantity, unit: inq.unit });
  }

  const { rfqId: _r, inquiryId: _i, ...termsInput } = input;
  void _r;
  void _i;
  const terms = await mergeTerms(client, base, termsInput, caller.companyId, flags, at);
  await assertAttachable(client, terms.attachmentFileIds, ctx.user.id, terms.attachmentFileIds);
  const toPublic = await productPublicIds(client, [terms.productId]);

  const created = await client.$transaction(async (tx) => {
    const q = await tx.quotation.create({
      data: {
        supplierId: caller.companyId,
        buyerCompanyId,
        rfqId,
        inquiryId,
        createdById: ctx.user.id,
        ...termsData(terms),
      },
      select: { id: true, publicId: true },
    });
    await attachFiles(tx, terms.attachmentFileIds, ctx.user.id, q.id);
    await audit(tx, {
      actor: actorOf(ctx, "supplier"),
      action: "quotation.created",
      entityType: "Quotation",
      entityId: q.id,
      entityPublicId: q.publicId,
      after: { status: "draft", source: input.rfqId ? { rfqId: input.rfqId } : { inquiryId: input.inquiryId }, ...auditTerms(terms, toPublic) },
      meta,
    });
    return q;
  });
  return getSupplierQuotation(ctx, created.publicId);
}

// ---- SQT-04 edit draft --------------------------------------------------------------------------------------------
export async function updateQuotationDraft(ctx: SessionContext, publicId: string, input: QuotationUpdateInput, meta: RequestMeta) {
  const caller = await supplierWriter(ctx);
  const flags = await getFlags();
  const at = now();
  const head = await ownHead(db(), ctx, publicId);
  const { editVersion, ...termsInput } = input;

  await db().$transaction(async (tx) => {
    const cur = await tx.quotation.findUniqueOrThrow({
      where: { id: head.id },
      select: { ...termsSelect, status: true, editVersion: true },
    });
    if (cur.status !== "draft") {
      throw conflict("invalid_state_transition", "Only a draft can be edited.", {
        entity: "quotation",
        currentStatus: cur.status,
        attemptedAction: "edit",
      });
    }
    if (cur.editVersion !== editVersion) throw staleVersion(cur.editVersion, "quotation");
    const before = termsOf(cur);
    const after = await mergeTerms(tx, before, termsInput, caller.companyId, flags, at);
    const added = after.attachmentFileIds.filter((id) => !before.attachmentFileIds.includes(id));
    const dropped = before.attachmentFileIds.filter((id) => !after.attachmentFileIds.includes(id));
    await assertAttachable(tx, added, ctx.user.id, after.attachmentFileIds);
    const r = await tx.quotation.updateMany({
      where: { id: head.id, status: "draft", editVersion },
      data: { ...termsData(after), editVersion: { increment: 1 } },
    });
    if (r.count !== 1) {
      const now2 = await tx.quotation.findUnique({ where: { id: head.id }, select: { editVersion: true } });
      if (!now2) throw notFound("Quotation");
      throw staleVersion(now2.editVersion, "quotation");
    }
    await attachFiles(tx, added, ctx.user.id, head.id);
    await releaseFiles(tx, dropped, head.id);
    const toPublic = await productPublicIds(tx, [before.productId, after.productId]);
    const diff = changedOnly(auditTerms(before, toPublic), auditTerms(after, toPublic));
    await audit(tx, {
      actor: actorOf(ctx, "supplier"),
      action: "quotation.updated",
      entityType: "Quotation",
      entityId: head.id,
      entityPublicId: head.publicId,
      before: { ...diff.before, editVersion },
      after: { ...diff.after, editVersion: editVersion + 1 },
      meta,
    });
  });
  return getSupplierQuotation(ctx, publicId);
}

// ---- SQT-08 delete draft ------------------------------------------------------------------------------------------
export async function deleteQuotationDraft(ctx: SessionContext, publicId: string, meta: RequestMeta) {
  await supplierWriter(ctx);
  const head = await ownHead(db(), ctx, publicId);
  await db().$transaction(async (tx) => {
    const cur = await tx.quotation.findUnique({ where: { id: head.id }, select: { ...termsSelect, status: true } });
    if (!cur) throw notFound("Quotation");
    if (cur.status !== "draft") {
      throw conflict("invalid_state_transition", "Only a draft can be deleted.", {
        entity: "quotation",
        currentStatus: cur.status,
        attemptedAction: "delete",
      });
    }
    const r = await tx.quotation.deleteMany({ where: { id: head.id, status: "draft" } });
    if (r.count !== 1) throw notFound("Quotation");
    await releaseFiles(tx, cur.attachmentFileIds, head.id);
    const toPublic = await productPublicIds(tx, [cur.productId]);
    await audit(tx, {
      actor: actorOf(ctx, "supplier"),
      action: "quotation.deleted",
      entityType: "Quotation",
      entityId: head.id,
      entityPublicId: head.publicId,
      before: { status: "draft", ...auditTerms(termsOf(cur), toPublic) },
      meta,
    });
  });
}

// ---- Shared pieces of the trade actions -----------------------------------------------------------------------------
/** Locks the quotation graph (RFQ → quotation → inquiry) and re-checks ownership under the lock. */
async function lockOwnGraph(t: TradeContext, headId: string) {
  const g = await lockQuotationGraph(t, headId);
  if (!g || g.quotation.parentQuotationId) throw notFound("Quotation");
  return g;
}

/** Source conditions of SQT-02 again, under the lock (SQT-05, SQT-07). */
async function assertSourceQuotable(
  t: TradeContext,
  g: NonNullable<Awaited<ReturnType<typeof lockQuotationGraph>>>,
  caller: SupplierCaller,
  flags: Flags,
  action: string,
) {
  if (g.rfq) {
    const rfq = await t.tx.rfq.findUniqueOrThrow({ where: { id: g.rfq.id }, select: rfqAccessSelect });
    const facts = await loadRfqSupplierFacts(t.tx, rfq.id, caller.companyId);
    assertRfqQuotable(rfq, caller.supplier, facts, t.at, action);
  } else if (g.inquiry) {
    // A held inquiry fails the supplier read predicate (FF_TRADE_HOLD, ADR-008 item 8; security review M3 L-4).
    if (g.inquiry.deletedAt || g.inquiry.heldAt || !INQUIRY_OPEN.includes(g.inquiry.status)) throw inquiryNotOpen(g.inquiry.status, action);
    const lock = inquiryQuoteLock(caller.supplier, flags);
    if (lock) throw forbidden(lock, lockMessages[lock]);
  }
}

function sourceOf(g: { rfq: { publicId: string } | null; inquiry: { publicId: string } | null }): QuotationSource {
  return g.rfq ? { kind: "rfq", publicId: g.rfq.publicId } : { kind: "inquiry", publicId: g.inquiry!.publicId };
}

/** Refuses an action on a quotation that is not in `from` (or that time already expired) before anything is written. */
function assertQuotationStatus(t: TradeContext, q: Parameters<typeof effectiveStatusOf<"quotation">>[2], from: readonly QuotationStatus[], to: QuotationStatus, action: string) {
  const effective = effectiveStatusOf(t, "quotation", q);
  if (effective !== q.status) throw new InvalidTransitionError("quotation", q.status, to, action, effective);
  if (!from.includes(q.status)) throw new InvalidTransitionError("quotation", q.status, to, action);
}

// ---- SQT-05 submit ------------------------------------------------------------------------------------------------
export async function submitQuotation(ctx: SessionContext, publicId: string, meta: RequestMeta) {
  const caller = await supplierWriter(ctx);
  const flags = await getFlags();
  const head = await ownHead(db(), ctx, publicId);
  const actor = actorOf(ctx, "supplier");

  await runTradeTransaction(
    async (t) => {
      const g = await lockOwnGraph(t, head.id);
      assertQuotationStatus(t, g.quotation, ["draft"], "submitted", "submit");
      const cur = await t.tx.quotation.findUniqueOrThrow({ where: { id: head.id }, select: { ...termsSelect, version: true } });
      const terms = termsOf(cur);
      assertComplete(terms);
      if (terms.validUntil && isQuotationPastValidity(terms.validUntil, t.at)) {
        throw validationFailed([{ path: "validUntil", code: "too_small", message: "Choose today or a later date." }]);
      }
      await assertSourceQuotable(t, g, caller, flags, "submit");
      if (g.rfq) await assertRfqLimit(t.tx, flags, g.rfq.id, caller.companyId, head.id);

      const validUntil = terms.validUntil ?? addDays(t.at, QUOTATION_VALIDITY_DAYS);
      const toPublic = await productPublicIds(t.tx, [terms.productId]);
      await move(t, "quotation", g.quotation, {
        to: "submitted",
        action: "submit",
        actor,
        data: { submittedAt: t.at, validUntil },
        after: { version: cur.version, ...auditTerms({ ...terms, validUntil }, toPublic) },
        meta,
      });
      if (g.rfq) {
        await applySideEffect(t, TRADE_SIDE_EFFECTS.rfqOnQuotationSubmitted, g.rfq, {
          actor,
          metadata: { quotationId: head.publicId },
          meta,
        });
        await t.tx.rfq.update({ where: { id: g.rfq.id }, data: { quoteCount: { increment: 1 } } });
      }
      if (g.inquiry) {
        await applySideEffect(t, TRADE_SIDE_EFFECTS.inquiryOnQuotationSubmitted, g.inquiry, {
          actor,
          metadata: { quotationId: head.publicId },
          meta,
        });
      }
      // BR-NOT-04: buyer members holding buyer.quotations.view; a held source is not notified (ADR-008 §8).
      await notifyTrade(
        t,
        "quotation.received",
        { kind: "buyer", companyId: g.quotation.buyerCompanyId, permission: "buyer.quotations.view" },
        { quotationPublicId: head.publicId, version: cur.version, supplierName: caller.companyName, source: sourceOf(g) },
        { held: !!(g.rfq?.heldAt ?? g.inquiry?.heldAt), data: { quotationId: head.publicId } },
      );
    },
    { flags },
  );
  return getSupplierQuotation(ctx, publicId);
}

// ---- SQT-06 withdraw ----------------------------------------------------------------------------------------------
export async function withdrawQuotation(ctx: SessionContext, publicId: string, reason: string, meta: RequestMeta) {
  const caller = await supplierWriter(ctx);
  const flags = await getFlags();
  const head = await ownHead(db(), ctx, publicId);
  const actor = actorOf(ctx, "supplier");
  await runTradeTransaction(
    async (t) => {
      const g = await lockOwnGraph(t, head.id);
      assertQuotationStatus(t, g.quotation, ["submitted", "revised"], "withdrawn", "withdraw");
      await move(t, "quotation", g.quotation, {
        to: "withdrawn",
        action: "withdraw",
        actor,
        data: { withdrawReason: reason, withdrawnAt: t.at },
        after: { withdrawReason: reason },
        meta,
      });
      // BR-NOT-20 (proposed, B-68): only with FF_NOTIFY_TRADE_EVENTS on (notifyTrade gates it).
      await notifyTrade(
        t,
        "quotation.withdrawn",
        { kind: "buyer", companyId: g.quotation.buyerCompanyId, permission: "buyer.quotations.view" },
        { quotationPublicId: head.publicId, supplierName: caller.companyName, reason, source: sourceOf(g) },
        { held: !!(g.rfq?.heldAt ?? g.inquiry?.heldAt), data: { quotationId: head.publicId } },
      );
    },
    { flags },
  );
  return getSupplierQuotation(ctx, publicId);
}

// ---- SQT-07 revise ------------------------------------------------------------------------------------------------
export async function reviseQuotation(ctx: SessionContext, publicId: string, input: QuotationReviseInput, meta: RequestMeta) {
  const caller = await supplierWriter(ctx);
  const flags = await getFlags();
  const head = await ownHead(db(), ctx, publicId);
  const actor = actorOf(ctx, "supplier");

  const diff = await runTradeTransaction(
    async (t) => {
      const g = await lockOwnGraph(t, head.id);
      assertQuotationStatus(t, g.quotation, ["revision_requested"], "revised", "submit_revision");
      if (g.rfq) {
        const live = g.rfq.status === "quotes_received" || g.rfq.status === "shortlisted";
        if (!live || effectiveStatusOf(t, "rfq", g.rfq) !== g.rfq.status) throw rfqNotOpen(g.rfq, t.at, "submit_revision");
      }
      await assertSourceQuotable(t, g, caller, flags, "submit_revision");

      const cur = await t.tx.quotation.findUniqueOrThrow({ where: { id: head.id }, select: { ...termsSelect, version: true } });
      const before = termsOf(cur);
      const after = await mergeTerms(t.tx, before, input, caller.companyId, flags, t.at);
      assertComplete(after);
      const added = after.attachmentFileIds.filter((id) => !before.attachmentFileIds.includes(id));
      await assertAttachable(t.tx, added, ctx.user.id, after.attachmentFileIds);

      // ADR-008 item 7: freeze version n, then the head becomes n + 1 and moves revision_requested → revised.
      const snap = await snapshotQuotationVersion(t, g.quotation);
      await t.tx.quotation.update({
        where: { id: head.id },
        data: {
          ...termsData(after),
          version: cur.version + 1,
          submittedAt: t.at,
          revisionRequestNote: null,
          revisionRequestFields: [],
          decidedAt: null,
          decidedById: null,
        },
      });
      await attachFiles(t.tx, added, ctx.user.id, head.id);
      const toPublic = await productPublicIds(t.tx, [before.productId, after.productId]);
      const b = auditTerms(before, toPublic);
      const a = auditTerms(after, toPublic);
      await move(t, "quotation", g.quotation, {
        to: "revised",
        action: "submit_revision",
        actor,
        before: { version: cur.version, ...b },
        after: { version: cur.version + 1, ...a },
        metadata: { snapshotId: snap.publicId },
        meta,
      });
      await notifyTrade(
        t,
        "quotation.received",
        { kind: "buyer", companyId: g.quotation.buyerCompanyId, permission: "buyer.quotations.view" },
        { quotationPublicId: head.publicId, version: cur.version + 1, supplierName: caller.companyName, source: sourceOf(g) },
        { held: !!(g.rfq?.heldAt ?? g.inquiry?.heldAt), data: { quotationId: head.publicId } },
      );
      return { fromVersion: cur.version, toVersion: cur.version + 1, changes: diffTerms(b, a) };
    },
    { flags },
  );
  return { quotation: await getSupplierQuotation(ctx, publicId), diff };
}

// ---- DTOs -----------------------------------------------------------------------------------------------------------
export const dtoSelect = {
  id: true,
  publicId: true,
  supplierId: true,
  buyerCompanyId: true,
  version: true,
  status: true,
  shortlisted: true,
  submittedAt: true,
  createdAt: true,
  updatedAt: true,
  editVersion: true,
  decidedAt: true,
  rejectReason: true,
  rejectNote: true,
  revisionRequestNote: true,
  revisionRequestFields: true,
  withdrawnAt: true,
  withdrawReason: true,
  ...termsSelect,
  totalMinor: true,
  product: {
    select: {
      publicId: true,
      name: true,
      slug: true,
      status: true,
      archivedAt: true,
      deletedAt: true,
      categoryId: true,
      supplier: { select: { status: true, verificationLevel: true, deletedAt: true } },
    },
  },
  rfq: {
    select: {
      ...rfqAccessSelect,
      publicId: true,
      title: true,
      buyerCompany: { select: { country: true, businessType: true, createdAt: true } },
    },
  },
  inquiry: {
    select: { publicId: true, status: true, buyerCompany: { select: { publicId: true, name: true, country: true } } },
  },
  createdBy: { select: { id: true, name: true } },
  decidedBy: { select: { id: true, name: true } },
  orders: { select: { publicId: true, status: true }, orderBy: { createdAt: "asc" }, take: 1 },
} as const satisfies Prisma.QuotationSelect;
export type DtoRow = Prisma.QuotationGetPayload<{ select: typeof dtoSelect }>;

const moneyJ = (m: bigint | null, currency: string) => (m === null ? null : { amountMinor: Number(m), currency });

function summaryOf(r: DtoRow, at: Date, visibility: Awaited<ReturnType<typeof loadVisibility>>, detail: boolean) {
  const status = effectiveQuotationStatus(r.status as QuotationStatus, r.validUntil, at);
  return {
    id: r.publicId,
    version: r.version,
    status,
    shortlisted: r.shortlisted,
    source: {
      kind: r.rfq ? ("rfq" as const) : ("inquiry" as const),
      rfq: r.rfq
        ? {
            id: r.rfq.publicId,
            title: r.rfq.title,
            status: effectiveRfqStatus(r.rfq.status as RfqStatus, r.rfq.deadline, at),
            deadline: r.rfq.deadline?.toISOString() ?? null,
          }
        : null,
      inquiry: r.inquiry ? { id: r.inquiry.publicId, status: r.inquiry.status } : null,
    },
    // BR-RFQ-13: RFQ quotations show the buyer summary without contact; inquiry quotations the buyer company.
    buyer: r.rfq
      ? {
          kind: "rfq_summary" as const,
          rfqBuyer: {
            country: r.rfq.buyerCompany.country,
            businessType: r.rfq.buyerCompany.businessType,
            ...(detail ? { memberSince: r.rfq.buyerCompany.createdAt.getUTCFullYear() } : {}),
            emailVerified: null,
          },
          inquiryBuyer: null,
        }
      : {
          kind: "inquiry_buyer" as const,
          rfqBuyer: null,
          inquiryBuyer: r.inquiry
            ? { id: r.inquiry.buyerCompany.publicId, companyName: r.inquiry.buyerCompany.name, country: r.inquiry.buyerCompany.country }
            : null,
        },
    product: r.product
      ? {
          id: r.product.publicId,
          name: r.product.name,
          slug: r.product.slug,
          public: isProductPublic(r.product, r.product.supplier, visibility),
        }
      : null,
    quantity: r.quantity,
    unit: r.unit,
    unitPrice: moneyJ(r.unitPriceMinor, r.currency),
    total: moneyJ(r.totalMinor, r.currency),
    validUntil: r.validUntil ? utcDay(r.validUntil) : null,
    submittedAt: r.submittedAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    // The order created on accept; the UI links it to the supplier order page (CTO D2 / D11).
    order: r.orders[0] ? { id: r.orders[0].publicId, status: r.orders[0].status } : null,
  };
}

async function attachmentsOf(client: DbOrTx, ids: readonly string[]) {
  if (!ids.length) return new Map<string, { uploadId: string; fileName: string; contentType: string | null; sizeBytes: number | null; contentUrl: string }>();
  const rows = await client.fileObject.findMany({
    where: { id: { in: [...ids] } },
    select: { id: true, originalName: true, mime: true, sizeBytes: true },
  });
  return new Map(
    rows.map((f) => [
      f.id,
      { uploadId: f.id, fileName: f.originalName ?? "file", contentType: f.mime, sizeBytes: f.sizeBytes, contentUrl: uploadContentPath(f.id) },
    ]),
  );
}

type Version = Pick<DtoRow, keyof typeof termsSelect | "totalMinor"> & {
  product: { publicId: string; name: string; slug: string } | null;
};

function termsDto(
  v: Version,
  files: Map<string, { uploadId: string; fileName: string; contentType: string | null; sizeBytes: number | null; contentUrl: string }>,
  flags: Flags,
  productPublic: boolean,
) {
  return {
    product: v.product ? { id: v.product.publicId, name: v.product.name, slug: v.product.slug, public: productPublic } : null,
    quantity: v.quantity,
    unit: v.unit,
    unitPrice: moneyJ(v.unitPriceMinor, v.currency),
    freight: flags.FF_QUOTATION_TEMPLATES ? moneyJ(v.freightMinor, v.currency) : null,
    total: moneyJ(v.totalMinor, v.currency),
    moq: v.moq,
    leadTimeDays: v.leadTimeDays,
    incoterm: v.incoterm,
    port: v.port,
    paymentTerms: v.paymentTerms,
    validUntil: v.validUntil ? utcDay(v.validUntil) : null,
    sampleTerms: v.sampleTerms,
    notes: v.notes,
    attachments: v.attachmentFileIds.flatMap((id) => (files.has(id) ? [files.get(id)!] : [])),
  };
}

type ActorRefDto = { id: string | null; name: string; kind: "user"; role: null };
const actorRef = (u: { id: string; name: string } | null): ActorRefDto | null =>
  u ? { id: u.id, name: u.name, kind: "user", role: null } : null;
/**
 * BR-RFQ-13 / SQT-03 contract (security review M3 M-1): the supplier never sees the buyer's user names on an RFQ
 * quotation. `decided_by_id` is always a buyer user (BQT-04/05/06), so the supplier view shows a neutral "Buyer" actor
 * (the same label the quotation thread uses for buyer senders). Inquiry quotations keep the name: the inquiry buyer
 * is known to the supplier.
 */
export const ANONYMOUS_BUYER_ACTOR: ActorRefDto = { id: null, name: "Buyer", kind: "user", role: null };

export interface QuotationViewOptions {
  /** Supplier view of an RFQ quotation: buyer actors are replaced by ANONYMOUS_BUYER_ACTOR. */
  anonymiseBuyer?: boolean;
}

/**
 * The parts of a quotation detail both parties see (SQT-03 and BQT-02): the current version's terms, the revision
 * request, the decision, every version (frozen snapshots oldest first, then the current one; ADR-008 item 7) and the
 * BR-QT-05 diff from the previous version (null for version 1). `status` is the head's effective status.
 */
export async function quotationVersionView(
  client: DbOrTx,
  r: DtoRow,
  status: QuotationStatus,
  flags: Flags,
  productPublic: boolean,
  opts: QuotationViewOptions = {},
) {
  const buyerActor = (u: { id: string; name: string } | null) => (u && opts.anonymiseBuyer ? ANONYMOUS_BUYER_ACTOR : actorRef(u));
  const snapshots = await client.quotation.findMany({
    where: { parentQuotationId: r.id },
    orderBy: { version: "asc" },
    select: {
      ...termsSelect,
      totalMinor: true,
      publicId: true,
      version: true,
      status: true,
      submittedAt: true,
      createdAt: true,
      decidedAt: true,
      revisionRequestNote: true,
      revisionRequestFields: true,
      product: { select: { publicId: true, name: true, slug: true } },
      decidedBy: { select: { id: true, name: true } },
    },
  });
  const files = await attachmentsOf(client, [...r.attachmentFileIds, ...snapshots.flatMap((s) => s.attachmentFileIds)]);
  // BQT-04 stores the request with decided_at / decided_by_id (requestedAt / requestedBy).
  const revisionRequest = (q: { revisionRequestNote: string | null; revisionRequestFields: string[]; decidedAt: Date | null; decidedBy: { id: string; name: string } | null }) =>
    q.revisionRequestNote
      ? { note: q.revisionRequestNote, fields: q.revisionRequestFields, requestedAt: (q.decidedAt ?? r.updatedAt).toISOString(), requestedBy: buyerActor(q.decidedBy) }
      : null;

  const versions = [
    ...snapshots.map((s) => ({
      ...termsDto(s, files, flags, productPublic),
      version: s.version,
      versionId: s.publicId,
      status: s.status,
      isCurrent: false,
      submittedAt: s.submittedAt?.toISOString() ?? null,
      supersededAt: s.createdAt.toISOString(),
      revisionRequest: revisionRequest(s),
    })),
    {
      ...termsDto(r, files, flags, productPublic),
      version: r.version,
      versionId: r.publicId,
      status,
      isCurrent: true,
      submittedAt: r.submittedAt?.toISOString() ?? null,
      supersededAt: null,
      revisionRequest: status === "revision_requested" ? revisionRequest(r) : null,
    },
  ];
  const prev = snapshots.at(-1);
  let diff: { fromVersion: number; toVersion: number; changes: ReturnType<typeof diffTerms> } | null = null;
  if (prev) {
    const toPublic = await productPublicIds(client, [prev.productId, r.productId]);
    diff = { fromVersion: prev.version, toVersion: r.version, changes: diffTerms(auditTerms(termsOf(prev), toPublic), auditTerms(termsOf(r), toPublic)) };
  }
  const reasonCode = (QUOTATION_REJECT_REASONS as readonly string[]).includes(r.rejectReason ?? "")
    ? (r.rejectReason as (typeof QUOTATION_REJECT_REASONS)[number])
    : null;
  return {
    terms: termsDto(r, files, flags, productPublic),
    revisionRequest: status === "revision_requested" ? revisionRequest(r) : null,
    decision: {
      decidedAt: r.decidedAt?.toISOString() ?? null,
      decidedBy: buyerActor(r.decidedBy),
      rejectReason: reasonCode ? null : r.rejectReason,
      rejectReasonCode: reasonCode,
      rejectNote: r.rejectNote,
      withdrawReason: r.withdrawReason,
      withdrawnAt: r.withdrawnAt?.toISOString() ?? null,
    },
    versions,
    diff,
  };
}

// ---- SQT-03 detail ------------------------------------------------------------------------------------------------
export async function getSupplierQuotation(ctx: SessionContext, publicId: string) {
  const client = db();
  const caller = await supplierCaller(ctx, "supplier.quotations.view");
  const head = await ownHead(client, ctx, publicId);
  const flags = await getFlags();
  const at = now();
  const visibility = await loadVisibility();
  const r = await client.quotation.findUniqueOrThrow({ where: { id: head.id }, select: dtoSelect });
  const summary = summaryOf(r, at, visibility, true);
  const productPublic = summary.product?.public ?? false;
  const status = summary.status;
  const view = await quotationVersionView(client, r, status, flags, productPublic, { anonymiseBuyer: r.rfq !== null });

  // Quote lock (BR-VER-13) and actions (BR-GEN-10).
  const writer = can(ctx.principal, "supplier.quotations.write", { supplierCompanyId: r.supplierId }) && caller.supplier.status !== "suspended";
  let quoteLock: RfqQuoteLockReason | null = null;
  if (status === "draft" || status === "revision_requested") {
    if (r.rfq) {
      const facts = await loadRfqSupplierFacts(client, r.rfq.id, caller.companyId);
      quoteLock = rfqQuoteLock(r.rfq, caller.supplier, facts, at);
      if (quoteLock === null && status === "revision_requested" && r.rfq.status === "published") quoteLock = "rfq_not_open";
    } else if (r.inquiry) {
      quoteLock = INQUIRY_OPEN.includes(r.inquiry.status) ? inquiryQuoteLock(caller.supplier, flags) : null;
    }
  }
  const sourceOpen = r.inquiry ? INQUIRY_OPEN.includes(r.inquiry.status) : true;

  return {
    ...summary,
    ...view.terms,
    editVersion: r.editVersion,
    revisionRequest: view.revisionRequest,
    decision: view.decision,
    versions: view.versions,
    diff: view.diff,
    quoteLock: quoteLock ? { reason: quoteLock, message: lockMessages[quoteLock] } : null,
    createdBy: r.createdBy ? { id: r.createdBy.id, name: r.createdBy.name } : null,
    actions: {
      edit: writer && status === "draft",
      delete: writer && status === "draft",
      submit: writer && status === "draft" && quoteLock === null && sourceOpen,
      withdraw: writer && (status === "submitted" || status === "revised"),
      revise: writer && status === "revision_requested" && quoteLock === null && sourceOpen,
      // B-71: RFQ quotations only (an inquiry quotation uses the inquiry thread; SQT-13/14 answer 404 for it).
      message: writer && flags.FF_RFQ_MESSAGES && status !== "draft" && r.rfq !== null,
    },
  };
}

// ---- SQT-01 list --------------------------------------------------------------------------------------------------
export interface SupplierQuotationsQuery {
  tab?: Tab;
  source?: "rfq" | "inquiry";
  rfqId?: string;
  inquiryId?: string;
  sort: "updated_desc" | "valid_until_asc" | "created_desc";
  q?: string;
  cursor?: string;
  limit: number;
}

/**
 * CTO D5 tabs on the EFFECTIVE status (ADR-008 item 6): an open quotation whose `valid_until` date is before today
 * (UTC) is in `expired`, not in its stored tab.
 */
export function tabWhere(tab: Tab, at: Date): Prisma.QuotationWhereInput {
  const today = dateOnly(utcDay(at));
  const stillValid: Prisma.QuotationWhereInput = { OR: [{ validUntil: null }, { validUntil: { gte: today } }] };
  switch (tab) {
    case "draft":
      return { status: "draft" };
    case "submitted":
      return { status: { in: ["submitted", "revised"] }, AND: [stillValid] };
    case "revision_requested":
      return { status: "revision_requested", AND: [stillValid] };
    case "accepted":
      return { status: "accepted" };
    case "rejected":
      return { status: { in: ["rejected", "not_selected"] } };
    case "expired":
      return { OR: [{ status: "expired" }, { status: { in: [...OPEN] }, validUntil: { lt: today } }] };
    case "withdrawn":
      return { status: "withdrawn" };
  }
}

const TABS: readonly Tab[] = ["draft", "submitted", "revision_requested", "accepted", "rejected", "expired", "withdrawn"];

export async function listSupplierQuotations(ctx: SessionContext, q: SupplierQuotationsQuery) {
  const client = db();
  const caller = await supplierCaller(ctx, "supplier.quotations.view");
  const at = now();
  const filters: Prisma.QuotationWhereInput[] = [supplierQuotationsWhere(caller.companyId)];
  if (q.source === "rfq") filters.push({ rfqId: { not: null } });
  if (q.source === "inquiry") filters.push({ inquiryId: { not: null } });
  if (q.rfqId) filters.push({ rfq: { publicId: q.rfqId } });
  if (q.inquiryId) filters.push({ inquiry: { publicId: q.inquiryId } });
  if (q.q) {
    const contains = containsText(q.q);
    filters.push({
      OR: [
        { publicId: contains },
        { rfq: { title: contains } },
        { product: { name: contains } },
        { inquiryId: { not: null }, buyerCompany: { name: contains } },
      ],
    });
  }
  const base: Prisma.QuotationWhereInput = { AND: filters };
  const where: Prisma.QuotationWhereInput = q.tab ? { AND: [base, tabWhere(q.tab, at)] } : base;
  const orderBy: Prisma.QuotationOrderByWithRelationInput[] =
    q.sort === "valid_until_asc"
      ? [{ validUntil: { sort: "asc", nulls: "last" } }, { id: "asc" }]
      : q.sort === "created_desc"
        ? [{ createdAt: "desc" }, { id: "desc" }]
        : [{ updatedAt: "desc" }, { id: "desc" }];
  const offset = readOffset(q.cursor);
  const [rows, counts, visibility] = await Promise.all([
    client.quotation.findMany({ where, orderBy, skip: offset, take: q.limit + 1, select: dtoSelect }),
    Promise.all(TABS.map((tab) => client.quotation.count({ where: { AND: [base, tabWhere(tab, at)] } }))),
    loadVisibility(),
  ]);
  return {
    items: rows.slice(0, q.limit).map((r) => summaryOf(r, at, visibility, false)),
    nextCursor: rows.length > q.limit ? offsetCursor(offset + q.limit) : null,
    counts: Object.fromEntries(TABS.map((t, i) => [t, counts[i]!])) as Record<Tab, number>,
  };
}

