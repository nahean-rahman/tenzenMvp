// Backend package A (T5-09; CTO D6, ADR-011 item 6, BR-FIN-08): invoice records. INV-01 / INV-02 / INV-03 staff list,
// detail and file; INV-04 Finance records an immutable invoice (supplier PI / CI number, amount, issue date, one PDF:
// a new `invoice_document` upload or an existing order PI / CI document); INV-05 / INV-06 buyer and INV-07 / INV-08
// supplier read their own company's invoices (another company → 404). No status, due date, generated PDF or receipts
// while FF_INVOICE_STATUS (B-98), FF_INVOICE_PDF / FF_PAYMENT_RECEIPTS (B-19) are off; the order payment status is shown.
// INV-09 / INV-10 (receipts) are served only with FF_PAYMENT_RECEIPTS on (route flag gate).
// Read rules come only from finance-access (`invoiceReadVia`, list scopes); amounts from `mayViewFinanceAmounts`.
import { randomUUID } from "node:crypto";
import { Prisma, type DbOrTx } from "@tenzen/db";
import type { FlagKey, InvoiceType } from "@tenzen/shared";
import { audit, actorOf, type RequestMeta } from "../../audit";
import { now } from "../../clock";
import { db } from "../../db";
import { getFlags } from "../../flags";
import { conflict, forbidden, notFound, validationFailed } from "../../http/errors";
import { assertWriteAllowed } from "../../http/write-gate";
import {
  buyerInvoicesWhere,
  financeOrderAccessSelect,
  invoiceReadVia,
  mayViewFinanceAmounts,
  moneyDto,
  paymentReadVia,
  staffInvoicesWhere,
  supplierInvoicesWhere,
} from "../finance-access";
import { offsetCursor, readOffset } from "../paging";
import { buyerMembership } from "../team";
import { uploadContentPath } from "../uploads";
import {
  adminPaymentsByIds,
  auditHistory,
  buyerRef,
  buyerRefSelect,
  dayRange,
  staffRef,
  supplierRef,
  supplierRefSelect,
  type Ctx,
} from "./common";
import { containsText } from "../like";

type Flags = Record<FlagKey, boolean>;

const invoiceSelect = {
  id: true,
  publicId: true,
  type: true,
  number: true,
  amountMinor: true,
  currency: true,
  issuedAt: true,
  dueAt: true,
  createdAt: true,
  issuedBy: { select: { id: true, name: true } },
  fileObject: { select: { id: true, originalName: true, sizeBytes: true, deletedAt: true } },
  order: {
    select: {
      id: true,
      publicId: true,
      status: true,
      ...financeOrderAccessSelect,
      buyerCompany: { select: buyerRefSelect },
      supplier: { select: supplierRefSelect },
      payments: {
        select: { id: true, status: true, receivedAmountMinor: true, createdReason: true },
        orderBy: { createdAt: "asc" as const },
        take: 5,
      },
    },
  },
} as const satisfies Prisma.InvoiceSelect;
type InvoiceRow = Prisma.InvoiceGetPayload<{ select: typeof invoiceSelect }>;

/** The order's tracking payment (the `order_accepted` row, else the first). */
const orderPayment = (r: InvoiceRow) => r.order.payments.find((p) => p.createdReason === "order_accepted") ?? r.order.payments[0] ?? null;

/** BR-FIN-23 (proposed, B-98): only with FF_INVOICE_STATUS on; null otherwise. */
function invoiceStatus(r: InvoiceRow, flags: Flags, at: Date): "unpaid" | "partially_paid" | "paid" | "overdue" | null {
  if (!flags.FF_INVOICE_STATUS) return null;
  const received = orderPayment(r)?.receivedAmountMinor ?? 0n;
  if (received >= r.amountMinor) return "paid";
  if (received > 0n) return "partially_paid";
  if (r.dueAt && r.dueAt.getTime() < at.getTime()) return "overdue";
  return "unpaid";
}

export type InvoiceView = "staff" | "buyer" | "supplier";

function invoiceSummaryDto(ctx: Ctx, r: InvoiceRow, view: InvoiceView, flags: Flags, at: Date) {
  const visible = mayViewFinanceAmounts(ctx, r.order);
  const file = r.fileObject && !r.fileObject.deletedAt ? r.fileObject : null;
  return {
    id: r.publicId,
    type: r.type,
    number: r.number,
    order: { id: r.order.publicId, status: r.order.status },
    ...(view !== "buyer" ? { buyer: buyerRef(r.order.buyerCompany) } : {}),
    ...(view !== "supplier" ? { supplier: supplierRef(r.order.supplier) } : {}),
    amount: visible ? moneyDto(r.amountMinor, r.currency) : null,
    masked: !visible,
    issuedAt: r.issuedAt.toISOString(),
    file: file
      ? { uploadId: file.id, fileName: file.originalName ?? `${r.publicId}.pdf`, sizeBytes: file.sizeBytes ?? null, contentUrl: uploadContentPath(file.id) }
      : null,
    paymentStatus: orderPayment(r)?.status ?? null,
    status: invoiceStatus(r, flags, at),
    dueAt: flags.FF_INVOICE_STATUS && r.dueAt ? r.dueAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
  };
}

/** Invoice summaries for a where clause (PAY-09 linked invoices, lists). */
export async function invoiceSummaries(
  client: DbOrTx,
  ctx: Ctx,
  where: Prisma.InvoiceWhereInput,
  o: { take: number; skip?: number; view?: InvoiceView },
) {
  const flags = await getFlags();
  const at = now();
  const rows = await client.invoice.findMany({
    where: { AND: [staffInvoicesWhere(), where] },
    orderBy: [{ issuedAt: "desc" }, { id: "desc" }],
    skip: o.skip ?? 0,
    take: o.take,
    select: invoiceSelect,
  });
  return rows.map((r) => invoiceSummaryDto(ctx, r, o.view ?? "staff", flags, at));
}

// ---- Lists (INV-01 / INV-05 / INV-07) ---------------------------------------------------------------------------------
export interface InvoiceListQuery {
  type?: InvoiceType;
  orderId?: string;
  supplierId?: string;
  buyerId?: string;
  issuedFrom?: string;
  issuedTo?: string;
  q?: string;
  cursor?: string;
  limit: number;
}

function listWhere(q: InvoiceListQuery, view: InvoiceView): Prisma.InvoiceWhereInput {
  const and: Prisma.InvoiceWhereInput[] = [];
  if (q.type) and.push({ type: q.type });
  if (q.orderId) and.push({ order: { publicId: q.orderId } });
  if (q.supplierId) and.push({ order: { supplier: { publicId: q.supplierId } } });
  if (q.buyerId) and.push({ order: { buyerCompany: { publicId: q.buyerId } } });
  const issued = dayRange(q.issuedFrom, q.issuedTo, ["issuedFrom", "issuedTo"]);
  if (issued) and.push({ issuedAt: issued });
  if (q.q) {
    const s = containsText(q.q.trim());
    and.push({
      OR: [
        { publicId: s },
        { number: s },
        { order: { publicId: s } },
        ...(view !== "buyer" ? [{ order: { buyerCompany: { name: s } } }] : []),
        ...(view !== "supplier" ? [{ order: { supplier: { legalName: s } } }, { order: { supplier: { brandName: s } } }] : []),
      ],
    });
  }
  return { AND: and };
}

async function invoicePage(ctx: Ctx, scope: Prisma.InvoiceWhereInput, q: InvoiceListQuery, view: InvoiceView) {
  const offset = readOffset(q.cursor);
  const items = await invoiceSummaries(db(), ctx, { AND: [scope, listWhere(q, view)] }, { take: q.limit + 1, skip: offset, view });
  return { items: items.slice(0, q.limit), nextCursor: items.length > q.limit ? offsetCursor(offset + q.limit) : null };
}

/** INV-01 staff (cross-tenant console). */
export const listAdminInvoices = (ctx: Ctx, q: InvoiceListQuery) => invoicePage(ctx, {}, q, "staff");

/** INV-05: the caller's active buyer company's invoices. */
export function listBuyerInvoices(ctx: Ctx, q: InvoiceListQuery) {
  const m = buyerMembership(ctx);
  return invoicePage(ctx, buyerInvoicesWhere(m.companyId), { ...q, supplierId: undefined, buyerId: undefined }, "buyer");
}

/** INV-07: the caller's active supplier company's invoices. */
export function listSupplierInvoices(ctx: Ctx, q: InvoiceListQuery) {
  const m = ctx.memberships.find((x) => x.companyKind === "supplier");
  if (!m) throw forbidden("missing_permission");
  return invoicePage(ctx, supplierInvoicesWhere(m.companyId), { ...q, supplierId: undefined, buyerId: undefined }, "supplier");
}

// ---- Detail and file (INV-02 / 03 / 06 / 08) -------------------------------------------------------------------------
/** The invoice if the caller may read it through `view` (else 404, the same body for unknown and cross-company). */
async function readableInvoice(ctx: Ctx, publicId: string, view: InvoiceView): Promise<InvoiceRow> {
  const r = await db().invoice.findUnique({ where: { publicId }, select: invoiceSelect });
  if (!r) throw notFound("Invoice");
  const via = invoiceReadVia(ctx, r.order);
  if (via !== view) throw notFound("Invoice");
  return r;
}

/** INV-02 (WF-101). */
export async function getAdminInvoice(ctx: Ctx, publicId: string) {
  const r = await readableInvoice(ctx, publicId, "staff");
  const flags = await getFlags();
  const at = now();
  const pay = orderPayment(r);
  const [payment] = pay && paymentReadVia(ctx, r.order) === "staff" ? await adminPaymentsByIds(db(), ctx, [pay.id], at) : [];
  return {
    ...invoiceSummaryDto(ctx, r, "staff", flags, at),
    issuedBy: staffRef(r.issuedBy),
    payment: payment ?? null,
    history: await auditHistory(db(), ctx, { entityType: "Invoice", entityId: r.id }),
  };
}

/** INV-03 / INV-06 / INV-08: the UPL-05 path of the invoice file (UPL-05 re-checks the entity rule and audits the read). */
export async function invoiceFileLocation(ctx: Ctx, publicId: string, view: InvoiceView): Promise<string> {
  const r = await readableInvoice(ctx, publicId, view);
  if (!r.fileObject || r.fileObject.deletedAt) throw notFound("Invoice file");
  return uploadContentPath(r.fileObject.id);
}

// ---- INV-04 ------------------------------------------------------------------------------------------------------------
export interface InvoiceCreateInput {
  orderId: string;
  type: InvoiceType;
  number: string;
  amountMinor: number;
  currency: string;
  issuedAt: string;
  uploadId?: string;
  documentId?: string;
  dueAt?: string;
}

const invalid = (path: string, code: string, message: string) => validationFailed([{ path, code, message }]);

export async function issueInvoice(ctx: Ctx, input: InvoiceCreateInput, meta: RequestMeta) {
  assertWriteAllowed(ctx);
  const flags = await getFlags();
  if (input.type === "platform_fee" && !flags.FF_PLATFORM_FEE)
    throw invalid("type", "not_available", "Platform fee invoices are not available.");
  if (input.dueAt !== undefined && !flags.FF_INVOICE_STATUS) throw invalid("dueAt", "not_available", "Due dates are not available.");
  if ((input.uploadId === undefined) === (input.documentId === undefined))
    throw invalid(input.uploadId ? "documentId" : "uploadId", "file_required", "Attach exactly one file: a new PDF upload or an existing PI / CI document.");
  const issuedAt = new Date(input.issuedAt);
  const dueAt = input.dueAt ? new Date(input.dueAt) : null;
  if (dueAt && dueAt.getTime() < issuedAt.getTime()) throw invalid("dueAt", "before_issue", "The due date can't be before the issue date.");

  const id = randomUUID();
  const created = await db()
    .$transaction(async (tx) => {
      const order = await tx.order.findUnique({
        where: { publicId: input.orderId },
        select: { id: true, publicId: true, status: true, deletedAt: true, currency: true },
      });
      if (!order) throw invalid("orderId", "not_found", "Order not found.");
      if (order.status === "draft" || order.deletedAt)
        throw conflict("invalid_state_transition", "Invoices can't be recorded for this order.", {
          entity: "order",
          currentStatus: order.deletedAt ? "deleted" : order.status,
          attemptedAction: "issue_invoice",
        });
      // T5-28 (security S6): an invoice is recorded in its order's currency.
      if (input.currency !== order.currency)
        throw invalid("currency", "currency_mismatch", `The invoice currency must be the order's currency (${order.currency}).`);
      const dup = await tx.invoice.count({ where: { orderId: order.id, type: input.type, number: input.number } });
      if (dup) throw conflict("already_exists", "This order already has an invoice of this type with this number.");

      let fileObjectId: string;
      if (input.uploadId) {
        const f = await tx.fileObject.findUnique({
          where: { id: input.uploadId },
          select: { id: true, ownerId: true, purpose: true, status: true, deletedAt: true, attachedId: true, mime: true },
        });
        if (!f || f.deletedAt || f.ownerId !== ctx.user.id || f.purpose !== "invoice_document")
          throw invalid("uploadId", "invalid_upload", "Upload the invoice PDF again (up to 20 MB) and use the new upload.");
        if (f.status === "attached" || f.attachedId) throw conflict("upload_in_use", "A file is already attached elsewhere.");
        if (f.status !== "ready" || f.mime !== "application/pdf")
          throw invalid("uploadId", "invalid_upload", "Upload the invoice PDF again (up to 20 MB) and use the new upload.");
        fileObjectId = f.id;
      } else {
        const d = await tx.document.findFirst({
          where: { id: input.documentId, ownerType: "order", ownerId: order.id, kind: { in: ["pi", "ci"] }, deletedAt: null, fileObjectId: { not: null } },
          select: { fileObjectId: true },
        });
        if (!d?.fileObjectId) throw invalid("documentId", "invalid_document", "Choose a PI or CI document of this order.");
        fileObjectId = d.fileObjectId;
      }

      const inv = await tx.invoice.create({
        data: {
          id,
          orderId: order.id,
          type: input.type,
          number: input.number,
          amountMinor: BigInt(input.amountMinor),
          currency: input.currency,
          issuedAt,
          dueAt,
          fileObjectId,
          issuedById: ctx.user.id,
        },
        select: { id: true, publicId: true },
      });
      if (input.uploadId) {
        const r = await tx.fileObject.updateMany({
          where: { id: input.uploadId, ownerId: ctx.user.id, purpose: "invoice_document", status: "ready", attachedId: null, deletedAt: null },
          data: { status: "attached", attachedType: "Invoice", attachedId: inv.id },
        });
        if (r.count !== 1) throw conflict("upload_in_use", "A file is already attached elsewhere.");
      }
      await audit(tx, {
        actor: actorOf(ctx),
        action: "invoice.created",
        entityType: "Invoice",
        entityId: inv.id,
        entityPublicId: inv.publicId,
        after: {
          orderId: order.publicId,
          type: input.type,
          number: input.number,
          amountMinor: input.amountMinor,
          currency: input.currency,
          issuedAt: issuedAt.toISOString(),
          source: input.uploadId ? "upload" : "order_document",
        },
        meta,
      });
      return inv;
    })
    .catch((e: unknown) => {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")
        throw conflict("already_exists", "This order already has an invoice of this type with this number.");
      throw e;
    });
  return getAdminInvoice(ctx, created.publicId);
}

// ---- INV-09 / INV-10 (FF_PAYMENT_RECEIPTS, B-19; the route serves them only with the flag on) ---------------------------
export async function listBuyerPaymentReceipts(ctx: Ctx, q: { orderId?: string; cursor?: string; limit: number }) {
  const m = buyerMembership(ctx);
  const offset = readOffset(q.cursor);
  const rows = await db().paymentReceipt.findMany({
    where: { payment: { order: { buyerCompanyId: m.companyId, deletedAt: null, ...(q.orderId ? { publicId: q.orderId } : {}) } } },
    orderBy: [{ issuedAt: "desc" }, { id: "desc" }],
    skip: offset,
    take: q.limit + 1,
    select: {
      id: true,
      number: true,
      amountMinor: true,
      currency: true,
      issuedAt: true,
      createdAt: true,
      fileObjectId: true,
      fileObject: { select: { originalName: true, sizeBytes: true } },
      payment: { select: { order: { select: { buyerCompanyId: true, supplierId: true } } } },
    },
  });
  return {
    items: rows.slice(0, q.limit).map((r) => ({
      id: r.id,
      number: r.number,
      // Security S-11 (ADR-011 item 9): `null` (masked, as in PAY-09) during a "view as" session unless the impersonating
      // staff member holds `admin.finance.amounts.view`.
      amount: mayViewFinanceAmounts(ctx, r.payment.order) ? moneyDto(r.amountMinor, r.currency) : null,
      issuedAt: r.issuedAt.toISOString(),
      file: r.fileObjectId
        ? { uploadId: r.fileObjectId, fileName: r.fileObject?.originalName ?? r.number, sizeBytes: r.fileObject?.sizeBytes ?? null, contentUrl: uploadContentPath(r.fileObjectId) }
        : null,
      createdAt: r.createdAt.toISOString(),
    })),
    nextCursor: rows.length > q.limit ? offsetCursor(offset + q.limit) : null,
  };
}

/**
 * INV-10 (BR-FIN-09 approved D-31, B-19): the buyer records a receipt against a payment row of one of the company's
 * orders (tracking only, D-24; never changes the payment). The file is the caller's own `ready`, unattached private
 * `payment_receipt` upload; once attached, the company's `buyer.finance.view` members and `admin.finance.view` staff read
 * it through the receipt (finance-access `paymentReceiptFileReadVia`). `paymentId` picks an instalment row (B-13).
 */
export async function createBuyerPaymentReceipt(
  ctx: Ctx,
  input: { orderId: string; paymentId?: string; number: string; amountMinor: number; issuedAt: string; uploadId: string },
  meta: RequestMeta,
) {
  assertWriteAllowed(ctx);
  const m = buyerMembership(ctx);
  const row = await db()
    .$transaction(async (tx) => {
      const order = await tx.order.findFirst({
        where: { publicId: input.orderId, buyerCompanyId: m.companyId, deletedAt: null },
        select: { id: true, publicId: true, status: true, buyerCompanyId: true, supplierId: true },
      });
      if (!order) throw notFound("Order");
      const payment = await tx.payment.findFirst({
        where: { orderId: order.id, ...(input.paymentId ? { id: input.paymentId } : {}) },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, currency: true, status: true },
      });
      if (!payment || (payment.status === "awaiting" && ["cancelled", "rejected"].includes(order.status))) throw notFound("Payment");
      const f = await tx.fileObject.findUnique({
        where: { id: input.uploadId },
        select: { ownerId: true, status: true, attachedId: true, deletedAt: true, visibility: true, purpose: true, originalName: true, sizeBytes: true },
      });
      if (!f || f.deletedAt || f.ownerId !== ctx.user.id || f.status !== "ready" || f.attachedId || f.visibility !== "private" || f.purpose !== "payment_receipt")
        throw invalid("uploadId", "invalid_upload", "Upload the receipt again and use the new upload.");
      const r = await tx.paymentReceipt.create({
        data: {
          paymentId: payment.id,
          number: input.number,
          amountMinor: BigInt(input.amountMinor),
          currency: payment.currency,
          issuedAt: new Date(input.issuedAt),
          fileObjectId: input.uploadId,
          issuedById: ctx.user.id,
        },
      });
      const att = await tx.fileObject.updateMany({
        where: { id: input.uploadId, status: "ready", attachedId: null },
        data: { status: "attached", attachedType: "PaymentReceipt", attachedId: r.id },
      });
      if (att.count !== 1) throw conflict("upload_in_use", "A file is already attached elsewhere.");
      await audit(tx, {
        actor: actorOf(ctx, "buyer"),
        action: "payment_receipt.created",
        entityType: "PaymentReceipt",
        entityId: r.id,
        after: { orderId: order.publicId, number: r.number, amountMinor: input.amountMinor, currency: r.currency },
        metadata: { paymentId: payment.id, uploadId: input.uploadId },
        meta,
      });
      return { ...r, fileName: f.originalName ?? r.number, sizeBytes: f.sizeBytes ?? null, order: { buyerCompanyId: order.buyerCompanyId, supplierId: order.supplierId } };
    })
    .catch((e: unknown) => {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw conflict("already_exists", "A receipt with this number already exists.");
      throw e;
    });
  return {
    id: row.id,
    number: row.number,
    amount: mayViewFinanceAmounts(ctx, row.order) ? moneyDto(row.amountMinor, row.currency) : null,
    issuedAt: row.issuedAt.toISOString(),
    file: { uploadId: input.uploadId, fileName: row.fileName, sizeBytes: row.sizeBytes, contentUrl: uploadContentPath(input.uploadId) },
    createdAt: row.createdAt.toISOString(),
  };
}
