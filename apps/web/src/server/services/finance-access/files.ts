// ADR-009 item 3 (as amended by T5-06) and ADR-011 item 1: the UPL-05 attached-entity path for `invoice_document`.
// A file passes only when its purpose is `invoice_document`, its `attached_type` is `Invoice`, and the invoice row's
// `file_object_id` is the file; readers are `invoiceReadVia` (buyer / supplier of the order with the finance view key,
// staff `admin.finance.view`). Anything else → null (UPL-05 answers 404). Invoices that reuse an existing order PI / CI
// document (INV-04 `documentId`) point at an `order_document` file, which order-access decides.
import type { DbOrTx } from "@tenzen/db";
import type { Principal } from "@tenzen/shared";
import { financeOrderAccessSelect, invoiceReadVia } from "./read";

type Caller = { principal: Principal };
export interface FinanceFileRow {
  id: string;
  purpose: string | null;
  attachedType: string | null;
  attachedId: string | null;
}

export async function invoiceFileReadVia(db: DbOrTx, ctx: Caller, f: FinanceFileRow): Promise<"entity" | "staff" | null> {
  if (f.purpose !== "invoice_document" || f.attachedType !== "Invoice" || !f.attachedId) return null;
  const inv = await db.invoice.findFirst({
    where: { id: f.attachedId, fileObjectId: f.id },
    select: { order: { select: financeOrderAccessSelect } },
  });
  if (!inv) return null;
  const via = invoiceReadVia(ctx, inv.order);
  return via === null ? null : via === "staff" ? "staff" : "entity";
}

/**
 * D-31 B-19 (BR-FIN-09): the UPL-05 attached-entity path for `payment_receipt`. A file passes only when its purpose is
 * `payment_receipt`, its `attached_type` is `PaymentReceipt` and that receipt row's `file_object_id` is the file. Readers:
 * the buyer company of the order with `buyer.finance.view` (entity) and `admin.finance.view` staff; never the supplier.
 */
export async function paymentReceiptFileReadVia(db: DbOrTx, ctx: Caller, f: FinanceFileRow): Promise<"entity" | "staff" | null> {
  if (f.purpose !== "payment_receipt" || f.attachedType !== "PaymentReceipt" || !f.attachedId) return null;
  const r = await db.paymentReceipt.findFirst({
    where: { id: f.attachedId, fileObjectId: f.id },
    select: { payment: { select: { order: { select: financeOrderAccessSelect } } } },
  });
  if (!r) return null;
  const via = invoiceReadVia(ctx, r.payment.order);
  return via === "buyer" ? "entity" : via === "staff" ? "staff" : null;
}
