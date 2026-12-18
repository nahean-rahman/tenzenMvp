// T5-09 INV-01…10 (WF-028 / WF-053 / WF-100 / WF-101; CTO D6, ADR-011 item 6, BR-FIN-08/09/20), SFIN-01…05 (WF-053 /
// WF-054, D-03), CRON-06 (FF_AUTO_CLEAR), BR-FIN-22 bank-change alerts (FF_BANK_CHANGE_ALERTS, CTO D16), the D13 masking
// rule for supplier finance while impersonating, and the impersonation write refusal on every T5-09 write route.
// Cross-tenant reads answer 404 (OWN_BUYER / OWN_SUPPLIER). Responses parsed with the strict shared schemas.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  adminInvoiceSchema,
  invoicePageSchema,
  paymentReceiptPageSchema,
  supplierFinanceSummarySchema,
  supplierPaymentPageSchema,
  supplierSettlementPageSchema,
  supplierSettlementSchema,
} from "@tenzen/shared";
import { GET as adminInvoices, POST as issueRoute } from "../../apps/web/src/app/api/v1/admin/finance/invoices/route";
import { GET as adminInvoice } from "../../apps/web/src/app/api/v1/admin/finance/invoices/[invoiceId]/route";
import { GET as adminPdf } from "../../apps/web/src/app/api/v1/admin/finance/invoices/[invoiceId]/pdf/route";
import { GET as buyerInvoices } from "../../apps/web/src/app/api/v1/buyer/invoices/route";
import { GET as buyerPdf } from "../../apps/web/src/app/api/v1/buyer/invoices/[invoiceId]/pdf/route";
import { GET as receiptsList, POST as receiptsCreate } from "../../apps/web/src/app/api/v1/buyer/payment-receipts/route";
import { GET as supplierInvoices } from "../../apps/web/src/app/api/v1/supplier/invoices/route";
import { GET as supplierPdf } from "../../apps/web/src/app/api/v1/supplier/invoices/[invoiceId]/pdf/route";
import { GET as summaryRoute } from "../../apps/web/src/app/api/v1/supplier/finance/summary/route";
import { GET as sPaymentsRoute } from "../../apps/web/src/app/api/v1/supplier/finance/payments/route";
import { GET as sSettlementsRoute } from "../../apps/web/src/app/api/v1/supplier/finance/settlements/route";
import { GET as sSettlementRoute } from "../../apps/web/src/app/api/v1/supplier/finance/settlements/[settlementId]/route";
import { GET as sExportRoute } from "../../apps/web/src/app/api/v1/supplier/finance/export/route";
import { POST as createSettlementRoute } from "../../apps/web/src/app/api/v1/admin/finance/settlements/route";
import { POST as approveRoute } from "../../apps/web/src/app/api/v1/admin/finance/settlements/[settlementId]/approve/route";
import { POST as paidRoute } from "../../apps/web/src/app/api/v1/admin/finance/settlements/[settlementId]/mark-paid/route";
import { POST as failedRoute } from "../../apps/web/src/app/api/v1/admin/finance/settlements/[settlementId]/mark-failed/route";
import { POST as retryRoute } from "../../apps/web/src/app/api/v1/admin/finance/settlements/[settlementId]/retry/route";
import { POST as clearRoute } from "../../apps/web/src/app/api/v1/admin/finance/payments/[paymentId]/clear/route";
import { POST as holdRoute } from "../../apps/web/src/app/api/v1/admin/finance/payments/[paymentId]/hold/route";
import { POST as releaseRoute } from "../../apps/web/src/app/api/v1/admin/finance/payments/[paymentId]/release/route";
import { POST as receiptRoute } from "../../apps/web/src/app/api/v1/admin/finance/payments/[paymentId]/record-received/route";
import { POST as refundRoute } from "../../apps/web/src/app/api/v1/admin/finance/payments/[paymentId]/record-refund/route";
import { PUT as fxSetRoute } from "../../apps/web/src/app/api/v1/admin/settings/fx-rates/[pair]/route";
import { PUT as putBank } from "../../apps/web/src/app/api/v1/supplier/company/bank-account/route";
import { POST as startImp } from "../../apps/web/src/app/api/v1/admin/impersonation/route";
import { GET as cronRoute } from "../../apps/web/src/app/api/cron/clearance-eligibility/route";
import { DEV_ONLY_CRON_SECRET } from "../../apps/web/src/env";
import { resetFlagCache } from "../../apps/web/src/server/flags";
import { TEST_PASSWORD, call, db, json, type Jar } from "./_helpers";
import { staffWith2fa } from "./_staff";
import { withFlag } from "./_verification";
import {
  DAY,
  bankAccount,
  clearedPayment,
  eligiblePayment,
  get,
  invoiceUpload,
  makeOrder,
  makePayment,
  makeWorld,
  send,
  supplierMember,
  type World,
} from "./_finance";

let w: World;
beforeAll(async () => {
  w = await makeWorld();
});
afterEach(() => resetFlagCache());
afterAll(async () => db.$disconnect());

const issue = (jar: Jar, body: unknown, key?: string | null) => send(issueRoute, jar, "/api/v1/admin/finance/invoices", {}, body, { key });
const ip = (id: string) => ({ invoiceId: id });

async function invoiceFor(order: { publicId: string }, number = `PI-${randomUUID().slice(0, 6)}`) {
  const up = await invoiceUpload(w.staff.finance.id);
  const r = await issue(w.staff.finance.jar, {
    orderId: order.publicId,
    type: "proforma",
    number,
    amountMinor: 1_050_000,
    currency: "USD",
    issuedAt: new Date(Date.now() - DAY).toISOString(),
    uploadId: up.id,
  });
  expect(r.status).toBe(201);
  return { invoice: adminInvoiceSchema.parse(await json(r)), upload: up };
}

describe("INV-04 issue invoice record (CTO D6)", () => {
  it("a new invoice_document PDF: 201, file attached as Invoice, audit invoice.created; duplicate number 409; Idempotency-Key required", async () => {
    const order = await makeOrder(w, "delivered");
    await makePayment(order.id, "pending_clearance");
    const up = await invoiceUpload(w.staff.finance.id);
    const body = { orderId: order.publicId, type: "proforma", number: "PI-2026-0042", amountMinor: 1_050_000, currency: "USD", issuedAt: new Date(Date.now() - DAY).toISOString(), uploadId: up.id };
    expect((await issue(w.staff.finance.jar, body, null)).status).toBe(422);
    const r = await issue(w.staff.finance.jar, body);
    expect(r.status).toBe(201);
    const inv = adminInvoiceSchema.parse(await json(r));
    expect(inv).toMatchObject({
      type: "proforma",
      number: "PI-2026-0042",
      order: { id: order.publicId },
      amount: { amountMinor: 1_050_000, currency: "USD" },
      masked: false,
      paymentStatus: "pending_clearance",
      // BR-FIN-23 (FF_INVOICE_STATUS on outside production, B-98 / D-31): nothing received yet, no due date → Unpaid.
      status: "unpaid",
      dueAt: null,
      issuedBy: { id: w.staff.finance.id },
      file: { uploadId: up.id, contentUrl: `/api/v1/uploads/${up.id}/content` },
      payment: { status: "pending_clearance" },
    });
    expect(inv.history.map((h) => h.action)).toEqual(["invoice.created"]);
    // Production keeps FF_INVOICE_STATUS off until launch: no invoice status, the order payment status is shown beside it.
    await withFlag("FF_INVOICE_STATUS", false, async () => {
      const off = adminInvoiceSchema.parse(await json(await get(adminInvoice, w.staff.finance.jar, `/api/v1/admin/finance/invoices/${inv.id}`, ip(inv.id))));
      expect(off).toMatchObject({ status: null, dueAt: null, paymentStatus: "pending_clearance" });
    });
    expect(await db.fileObject.findUniqueOrThrow({ where: { id: up.id } })).toMatchObject({ status: "attached", attachedType: "Invoice" });
    const up2 = await invoiceUpload(w.staff.finance.id);
    const dup = await issue(w.staff.finance.jar, { ...body, uploadId: up2.id });
    expect(dup.status).toBe(409);
    expect((await json(dup)).error.details.reason).toBe("already_exists");
    // The attached upload can't be reused.
    const reuse = await issue(w.staff.finance.jar, { ...body, number: "PI-2026-0043" });
    expect(reuse.status).toBe(409);
    expect((await json(reuse)).error.details.reason).toBe("upload_in_use");
  });

  it("an existing PI / CI document of the same order; other order's document, neither / both files, platform_fee, dueAt, foreign or non-PDF uploads 422; Draft order 409; roles", async () => {
    const order = await makeOrder(w, "processing");
    const file = await invoiceUpload(w.sup.owner.id, { purpose: "order_document" });
    const doc = await db.document.create({ data: { ownerType: "order", ownerId: order.id, kind: "ci", fileObjectId: file.id, fileName: "CI.pdf", status: "approved" } });
    const base = { orderId: order.publicId, type: "commercial", number: "CI-77", amountMinor: 500_000, currency: "USD", issuedAt: new Date().toISOString() };
    const r = await issue(w.staff.super_admin.jar, { ...base, documentId: doc.id });
    expect(r.status).toBe(201);
    expect(adminInvoiceSchema.parse(await json(r)).file?.uploadId).toBe(file.id);
    const other = await makeOrder(w, "processing");
    const otherDoc = await db.document.create({ data: { ownerType: "order", ownerId: other.id, kind: "pi", fileObjectId: file.id, fileName: "PI.pdf", status: "approved" } });
    expect((await issue(w.staff.finance.jar, { ...base, number: "CI-78", documentId: otherDoc.id })).status).toBe(422);
    const up = await invoiceUpload(w.staff.finance.id);
    expect((await issue(w.staff.finance.jar, { ...base, number: "CI-79" })).status).toBe(422);
    expect((await issue(w.staff.finance.jar, { ...base, number: "CI-79", uploadId: up.id, documentId: doc.id })).status).toBe(422);
    // platform_fee: issued with FF_PLATFORM_FEE on (B-17 approved, D-31); 422 not_available with it off (production).
    await withFlag("FF_PLATFORM_FEE", false, async () => {
      const off = await issue(w.staff.finance.jar, { ...base, number: "CI-79", type: "platform_fee", uploadId: up.id });
      expect(off.status).toBe(422);
      expect((await json(off)).error.details.issues[0]).toMatchObject({ path: "type", code: "not_available" });
    });
    const feeUp = await invoiceUpload(w.staff.finance.id);
    const fee = await issue(w.staff.finance.jar, { ...base, number: "PF-77", type: "platform_fee", uploadId: feeUp.id });
    expect(fee.status).toBe(201);
    expect(adminInvoiceSchema.parse(await json(fee))).toMatchObject({ type: "platform_fee", number: "PF-77" });
    // dueAt: accepted with FF_INVOICE_STATUS on (BR-FIN-23, B-98 / D-31; Overdue when unpaid after it); before the issue
    // date 422; refused (422 not_available) with the flag off, as production keeps it until launch.
    const dueAt = new Date(Date.now() + 30 * DAY).toISOString();
    const early = await issue(w.staff.finance.jar, { ...base, number: "CI-79", uploadId: up.id, dueAt: new Date(Date.now() - 30 * DAY).toISOString() });
    expect(early.status).toBe(422);
    expect((await json(early)).error.details.issues[0]).toMatchObject({ path: "dueAt", code: "before_issue" });
    await withFlag("FF_INVOICE_STATUS", false, async () => {
      const off = await issue(w.staff.finance.jar, { ...base, number: "CI-79", uploadId: up.id, dueAt });
      expect(off.status).toBe(422);
      expect((await json(off)).error.details.issues[0]).toMatchObject({ path: "dueAt", code: "not_available" });
    });
    const dueUp = await invoiceUpload(w.staff.finance.id);
    const due = await issue(w.staff.finance.jar, { ...base, number: "CI-82", uploadId: dueUp.id, dueAt });
    expect(due.status).toBe(201);
    expect(adminInvoiceSchema.parse(await json(due))).toMatchObject({ dueAt, status: "unpaid" });
    const foreign = await invoiceUpload(w.finance2.id);
    expect((await issue(w.staff.finance.jar, { ...base, number: "CI-79", uploadId: foreign.id })).status).toBe(422);
    const png = await invoiceUpload(w.staff.finance.id, { mime: "image/png" });
    expect((await issue(w.staff.finance.jar, { ...base, number: "CI-79", uploadId: png.id })).status).toBe(422);
    const draft = await makeOrder(w, "draft");
    const d = await issue(w.staff.finance.jar, { ...base, orderId: draft.publicId, number: "CI-79", uploadId: up.id });
    expect(d.status).toBe(409);
    expect((await json(d)).error.details).toMatchObject({ entity: "order", reason: "invalid_state_transition" });
    for (const role of ["operations", "disputes", "support"] as const) expect((await issue(w.staff[role].jar, { ...base, number: "CI-80", uploadId: up.id })).status).toBe(403);
    // T5-28 (security S6): the invoice currency must be the order's currency.
    const bdt = await issue(w.staff.finance.jar, { ...base, number: "CI-79", currency: "BDT", uploadId: up.id });
    expect(bdt.status).toBe(422);
    expect((await json(bdt)).error.details.issues).toEqual([expect.objectContaining({ path: "currency", code: "currency_mismatch" })]);
    expect((await issue(w.staff.finance.jar, { ...base, number: "CI-79", uploadId: up.id })).status).toBe(201);
    const bdtOrder = await makeOrder(w, "processing", { currency: "BDT", total: 12_250_000n, fxRateToUsd: "0.00816327" });
    const bdtUp = await invoiceUpload(w.staff.finance.id);
    const usdOnBdt = { ...base, orderId: bdtOrder.publicId, number: "CI-81", uploadId: bdtUp.id };
    expect((await issue(w.staff.finance.jar, usdOnBdt)).status).toBe(422);
    expect((await issue(w.staff.finance.jar, { ...usdOnBdt, currency: "BDT" })).status).toBe(201);
  });
});

describe("INV-01…03 staff, INV-05/06 buyer, INV-07/08 supplier reads (cross-tenant 404)", () => {
  it("staff list / detail / file redirect; Disputes 403", async () => {
    const order = await makeOrder(w, "delivered");
    const { invoice, upload } = await invoiceFor(order);
    const list = invoicePageSchema.parse(await json(await get(adminInvoices, w.staff.finance.jar, `/api/v1/admin/finance/invoices?orderId=${order.publicId}`)));
    expect(list.items.map((i) => i.id)).toEqual([invoice.id]);
    expect(list.items[0]).toMatchObject({ buyer: { id: w.buyerA.publicId }, supplier: { id: w.s1.publicId }, paymentStatus: null });
    expect(invoicePageSchema.parse(await json(await get(adminInvoices, w.staff.finance.jar, `/api/v1/admin/finance/invoices?q=${invoice.number}`))).items.map((i) => i.id)).toEqual([invoice.id]);
    const d = await get(adminInvoice, w.staff.super_admin.jar, `/api/v1/admin/finance/invoices/${invoice.id}`, ip(invoice.id));
    expect(adminInvoiceSchema.parse(await json(d)).id).toBe(invoice.id);
    const pdf = await get(adminPdf, w.staff.finance.jar, `/api/v1/admin/finance/invoices/${invoice.id}/pdf`, ip(invoice.id));
    expect(pdf.status).toBe(302);
    expect(pdf.headers.get("location")).toBe(`/api/v1/uploads/${upload.id}/content`);
    expect(pdf.headers.get("cache-control")).toBe("private, no-store");
    expect((await get(adminInvoice, w.staff.finance.jar, "/api/v1/admin/finance/invoices/INV-99999999", ip("INV-99999999"))).status).toBe(404);
    for (const role of ["disputes", "operations", "support"] as const) {
      expect((await get(adminInvoices, w.staff[role].jar, "/api/v1/admin/finance/invoices")).status).toBe(403);
      expect((await get(adminPdf, w.staff[role].jar, `/api/v1/admin/finance/invoices/${invoice.id}/pdf`, ip(invoice.id))).status).toBe(403);
    }
  });

  it("buyer: owner and viewer list their company's invoices; another buyer company → empty list and 404 on the file", async () => {
    const order = await makeOrder(w, "delivered");
    await makePayment(order.id, "pending_clearance");
    const { invoice, upload } = await invoiceFor(order);
    for (const m of [w.aOwner, w.aViewer]) {
      const r = await get(buyerInvoices, m.jar, `/api/v1/buyer/invoices?orderId=${order.publicId}`);
      expect(r.status).toBe(200);
      const page = invoicePageSchema.parse(await json(r));
      expect(page.items).toHaveLength(1);
      expect(page.items[0]).toMatchObject({ id: invoice.id, masked: false, amount: { amountMinor: 1_050_000 }, paymentStatus: "pending_clearance", supplier: { id: w.s1.publicId } });
      expect(page.items[0]!.buyer).toBeUndefined();
      const pdf = await get(buyerPdf, m.jar, `/api/v1/buyer/invoices/${invoice.id}/pdf`, ip(invoice.id));
      expect(pdf.status).toBe(302);
      expect(pdf.headers.get("location")).toBe(`/api/v1/uploads/${upload.id}/content`);
    }
    const other = invoicePageSchema.parse(await json(await get(buyerInvoices, w.bOwner.jar, "/api/v1/buyer/invoices")));
    expect(other.items.map((i) => i.id)).not.toContain(invoice.id);
    expect((await get(buyerPdf, w.bOwner.jar, `/api/v1/buyer/invoices/${invoice.id}/pdf`, ip(invoice.id))).status).toBe(404);
    expect((await get(buyerPdf, w.sup.finance.jar, `/api/v1/buyer/invoices/${invoice.id}/pdf`, ip(invoice.id))).status).toBe(403);
    expect((await get(buyerInvoices, w.staff.finance.jar, "/api/v1/buyer/invoices")).status).toBe(403);
  });

  it("supplier: owner / manager / finance list and download; sales / logistics / viewer 403 (BR-FIN-20); another supplier 404", async () => {
    const order = await makeOrder(w, "delivered");
    const { invoice } = await invoiceFor(order);
    for (const role of ["owner", "manager", "finance"] as const) {
      const page = invoicePageSchema.parse(await json(await get(supplierInvoices, w.sup[role].jar, `/api/v1/supplier/invoices?orderId=${order.publicId}`)));
      expect(page.items.map((i) => i.id)).toEqual([invoice.id]);
      expect(page.items[0]!.supplier).toBeUndefined();
      expect(page.items[0]!.buyer?.id).toBe(w.buyerA.publicId);
      expect((await get(supplierPdf, w.sup[role].jar, `/api/v1/supplier/invoices/${invoice.id}/pdf`, ip(invoice.id))).status).toBe(302);
    }
    for (const role of ["sales", "logistics", "viewer"] as const) {
      expect((await get(supplierInvoices, w.sup[role].jar, "/api/v1/supplier/invoices")).status).toBe(403);
      expect((await get(supplierPdf, w.sup[role].jar, `/api/v1/supplier/invoices/${invoice.id}/pdf`, ip(invoice.id))).status).toBe(403);
    }
    expect(invoicePageSchema.parse(await json(await get(supplierInvoices, w.s2Finance.jar, "/api/v1/supplier/invoices"))).items.map((i) => i.id)).not.toContain(invoice.id);
    expect((await get(supplierPdf, w.s2Owner.jar, `/api/v1/supplier/invoices/${invoice.id}/pdf`, ip(invoice.id))).status).toBe(404);
  });

  it("INV-09 / INV-10 receipts are 404 with FF_PAYMENT_RECEIPTS off (production; B-19 approved D-31 turns them on)", async () => {
    // Off branch (production keeps FF_PAYMENT_RECEIPTS off). The ON branch (receipt upload, list) is covered by the
    // payment-receipts tests.
    await withFlag("FF_PAYMENT_RECEIPTS", false, async () => {
      expect((await get(receiptsList, w.aOwner.jar, "/api/v1/buyer/payment-receipts")).status).toBe(404);
      expect((await send(receiptsCreate, w.aOwner.jar, "/api/v1/buyer/payment-receipts", {}, { orderId: "ORD-1001", number: "R-1", amountMinor: 1, issuedAt: new Date().toISOString(), uploadId: randomUUID() })).status).toBe(404);
    });
    // On (default outside production): the list answers.
    expect((await get(receiptsList, w.aOwner.jar, "/api/v1/buyer/payment-receipts")).status).toBe(200);
  });
});

describe("SFIN-01…05 supplier finance (WF-053 / WF-054)", () => {
  it("summary tiles, payment rows (clearance predicate), settlement history and detail; roles; cross-supplier 404", async () => {
    await bankAccount(w.s1.id, "9921");
    const e = await eligiblePayment(w);
    const held = await makePayment((await makeOrder(w, "delivered")).id, "on_hold", { hold: { source: "dispute", from: "pending_clearance" } });
    const { payment: cp } = await clearedPayment(w, { amount: 800_000n });
    const created = await send(createSettlementRoute, w.staff.finance.jar, "/api/v1/admin/finance/settlements", {}, { supplierId: w.s1.publicId, paymentIds: [cp.id] });
    const stlId = (await json(created)).id as string;
    await send(approveRoute, w.staff.finance.jar, `/api/v1/admin/finance/settlements/${stlId}/approve`, { settlementId: stlId }, {});
    await send(paidRoute, w.staff.finance.jar, `/api/v1/admin/finance/settlements/${stlId}/mark-paid`, { settlementId: stlId }, { reference: "BEFTN-SUP-1" });

    for (const role of ["owner", "manager", "finance"] as const) {
      const s = supplierFinanceSummarySchema.parse(await json(await get(summaryRoute, w.sup[role].jar, "/api/v1/supplier/finance/summary")));
      expect(s).toMatchObject({ clearanceDays: 3, bankLast4: "9921" });
      expect(s.pendingClearance.count).toBeGreaterThanOrEqual(2);
      expect(s.settledYtd.count).toBeGreaterThanOrEqual(1);
      expect(s.exceptions.count).toBeGreaterThanOrEqual(1);
    }
    for (const role of ["sales", "logistics", "viewer"] as const) {
      expect((await get(summaryRoute, w.sup[role].jar, "/api/v1/supplier/finance/summary")).status).toBe(403);
      expect((await get(sPaymentsRoute, w.sup[role].jar, "/api/v1/supplier/finance/payments")).status).toBe(403);
      expect((await get(sSettlementsRoute, w.sup[role].jar, "/api/v1/supplier/finance/settlements")).status).toBe(403);
    }
    expect((await get(summaryRoute, w.aOwner.jar, "/api/v1/supplier/finance/summary")).status).toBe(403);
    expect((await get(summaryRoute, w.staff.finance.jar, "/api/v1/supplier/finance/summary")).status).toBe(403);

    const page = supplierPaymentPageSchema.parse(await json(await get(sPaymentsRoute, w.sup.finance.jar, "/api/v1/supplier/finance/payments?limit=100")));
    const byId = new Map(page.items.map((i) => [i.id, i]));
    expect(byId.get(e.payment.id)).toMatchObject({ status: "pending_clearance", masked: false, amount: { currency: "USD" }, clearance: { eligible: true }, buyer: { name: expect.any(String) } });
    expect(byId.get(held.id)!.clearance.blockedBy).toBe("dispute");
    expect(byId.get(cp.id)).toMatchObject({ status: "settled", settlement: { id: stlId, status: "paid" } });
    const s2Page = supplierPaymentPageSchema.parse(await json(await get(sPaymentsRoute, w.s2Owner.jar, "/api/v1/supplier/finance/payments")));
    expect(s2Page.items.map((i) => i.id)).not.toContain(e.payment.id);

    const hist = supplierSettlementPageSchema.parse(await json(await get(sSettlementsRoute, w.sup.owner.jar, "/api/v1/supplier/finance/settlements?status=paid")));
    expect(hist.items.map((i) => i.id)).toContain(stlId);
    // FF_PLATFORM_FEE on (B-17 approved, D-31): the fee line is shown, 0 % in V1, so net = gross.
    expect(hist.items.find((i) => i.id === stlId)).toMatchObject({ fees: { amountMinor: 0, currency: "USD" }, gross: { amountMinor: 800_000 }, net: { amountMinor: 800_000 }, masked: false });
    const det = await get(sSettlementRoute, w.sup.finance.jar, `/api/v1/supplier/finance/settlements/${stlId}`, { settlementId: stlId });
    expect(det.status).toBe(200);
    expect(supplierSettlementSchema.parse(await json(det))).toMatchObject({ id: stlId, bankLast4: "9921", payoutReference: "BEFTN-SUP-1", items: [{ net: { amountMinor: 800_000 } }] });
    expect((await get(sSettlementRoute, w.s2Owner.jar, `/api/v1/supplier/finance/settlements/${stlId}`, { settlementId: stlId })).status).toBe(404);
    expect((await get(sSettlementRoute, w.sup.finance.jar, "/api/v1/supplier/finance/settlements/STL-99999999", { settlementId: "STL-99999999" })).status).toBe(404);
  });

  it("SFIN-05 export is 404 with FF_EXTRA_EXPORTS off (production); on (approved D-31): CSV for owner / finance (supplier.finance.manage), manager 403, audited", async () => {
    const today = new Date().toISOString().slice(0, 10);
    const path = `/api/v1/supplier/finance/export?report=payments&from=${today}&to=${today}`;
    // Off branch (production keeps FF_EXTRA_EXPORTS off).
    await withFlag("FF_EXTRA_EXPORTS", false, async () => {
      expect((await get(sExportRoute, w.sup.finance.jar, path)).status).toBe(404);
    });
    // Approved default (on outside production).
    const r = await get(sExportRoute, w.sup.finance.jar, path);
    expect(r.status).toBe(200);
    expect((await r.text()).split("\r\n")[0]).toContain("payment_id,order_id");
    expect((await get(sExportRoute, w.sup.owner.jar, `/api/v1/supplier/finance/export?report=settlements&from=${today}&to=${today}`)).status).toBe(200);
    expect((await get(sExportRoute, w.sup.manager.jar, path)).status).toBe(403);
    expect(await db.auditLog.count({ where: { action: "supplier_finance.exported", entityId: w.s1.id } })).toBe(2);
  });

  it("D13: Support viewing as a supplier Finance user reads SFIN-01…04 with amounts null + masked: true; Super Admin sees them", async () => {
    const support = await staffWith2fa(["support"], "fin-imp-support");
    const sa = await staffWith2fa(["super_admin"], "fin-imp-sa2");
    const target = await supplierMember(w.s1.id, "finance");
    for (const v of [support, sa]) {
      const s = await send(startImp, v.jar, "/api/v1/admin/impersonation", {}, { targetUserId: target.id, reason: "Fictional finance view" }, { key: null });
      expect(s.status).toBe(201);
    }
    // A settled payment so every SFIN read has a row to mask.
    const { payment: cp } = await clearedPayment(w, { amount: 610_000n });
    const created = await send(createSettlementRoute, w.staff.finance.jar, "/api/v1/admin/finance/settlements", {}, { supplierId: w.s1.publicId, paymentIds: [cp.id] });
    expect(created.status).toBe(201);
    const stlId = (await json(created)).id as string;

    const mp = await get(sPaymentsRoute, support.jar, "/api/v1/supplier/finance/payments?limit=100");
    expect(mp.status).toBe(200);
    const maskedRows = supplierPaymentPageSchema.parse(await json(mp)).items;
    expect(maskedRows.length).toBeGreaterThan(0);
    for (const r of maskedRows) expect(r).toMatchObject({ amount: null, masked: true });
    const ms = supplierFinanceSummarySchema.parse(await json(await get(summaryRoute, support.jar, "/api/v1/supplier/finance/summary")));
    for (const tile of [ms.pendingClearance, ms.cleared30d, ms.settledYtd, ms.exceptions]) expect(tile).toMatchObject({ totals: null, masked: true });
    expect(ms.pendingClearance.count).toBeGreaterThan(0);
    const mList = supplierSettlementPageSchema.parse(await json(await get(sSettlementsRoute, support.jar, "/api/v1/supplier/finance/settlements")));
    expect(mList.items.find((i) => i.id === stlId)).toMatchObject({ gross: null, net: null, fees: null, masked: true });
    const mDet = supplierSettlementSchema.parse(await json(await get(sSettlementRoute, support.jar, `/api/v1/supplier/finance/settlements/${stlId}`, { settlementId: stlId })));
    expect(mDet).toMatchObject({ id: stlId, gross: null, net: null, masked: true, items: [{ gross: null, net: null }] });

    const sp = supplierPaymentPageSchema.parse(await json(await get(sPaymentsRoute, sa.jar, "/api/v1/supplier/finance/payments?limit=100")));
    expect(sp.items.find((i) => i.id === cp.id)).toMatchObject({ amount: { amountMinor: 610_000 }, masked: false });
    const ss = supplierFinanceSummarySchema.parse(await json(await get(summaryRoute, sa.jar, "/api/v1/supplier/finance/summary")));
    expect(ss.pendingClearance.masked).toBe(false);
    expect(Array.isArray(ss.cleared30d.totals)).toBe(true);
    const sDet = supplierSettlementSchema.parse(await json(await get(sSettlementRoute, sa.jar, `/api/v1/supplier/finance/settlements/${stlId}`, { settlementId: stlId })));
    expect(sDet).toMatchObject({ masked: false, net: { amountMinor: 610_000 } });
    // Invoices carry `masked`: Support sees them with amounts null.
    const order = await makeOrder(w, "delivered");
    await invoiceFor(order);
    const page = invoicePageSchema.parse(await json(await get(supplierInvoices, support.jar, `/api/v1/supplier/invoices?orderId=${order.publicId}`)));
    expect(page.items[0]).toMatchObject({ amount: null, masked: true });
  });

  it("S-11: INV-09 payment receipt amounts are null while Support views as a buyer Owner; Super Admin and the Owner see them", async () => {
    const support = await staffWith2fa(["support"], "fin-imp-rcpt-sup");
    const sa = await staffWith2fa(["super_admin"], "fin-imp-rcpt-sa");
    const order = await makeOrder(w, "delivered");
    const payment = await makePayment(order.id, "received", { receivedAt: new Date() });
    const number = `RCPT-${randomUUID().slice(0, 8)}`;
    await db.paymentReceipt.create({ data: { paymentId: payment.id, number, amountMinor: 1_050_000n, currency: "USD", issuedAt: new Date(), issuedById: w.aOwner.id } });
    const path = `/api/v1/buyer/payment-receipts?orderId=${order.publicId}`;
    const own = paymentReceiptPageSchema.parse(await json(await get(receiptsList, w.aOwner.jar, path)));
    expect(own.items.find((i) => i.number === number)?.amount).toEqual({ amountMinor: 1_050_000, currency: "USD" });
    for (const v of [support, sa]) {
      const s = await send(startImp, v.jar, "/api/v1/admin/impersonation", {}, { targetUserId: w.aOwner.id, reason: "Fictional receipts view" }, { key: null });
      expect(s.status).toBe(201);
    }
    const masked = await get(receiptsList, support.jar, path);
    expect(masked.status).toBe(200);
    const mRow = paymentReceiptPageSchema.parse(await json(masked)).items.find((i) => i.number === number);
    expect(mRow).toBeDefined();
    expect(mRow!.amount).toBeNull();
    const shown = paymentReceiptPageSchema.parse(await json(await get(receiptsList, sa.jar, path))).items.find((i) => i.number === number);
    expect(shown?.amount).toEqual({ amountMinor: 1_050_000, currency: "USD" });
  });
});

describe("impersonation, CRON-06, BR-FIN-22", () => {
  it("every T5-09 write route refuses a view-as session: 403 impersonation_read_only, nothing changes", async () => {
    const sa = await staffWith2fa(["super_admin"], "fin-imp-writes");
    expect((await send(startImp, sa.jar, "/api/v1/admin/impersonation", {}, { targetUserId: w.aOwner.id, reason: "Fictional write sweep" }, { key: null })).status).toBe(201);
    const { payment } = await eligiblePayment(w);
    const pid = payment.id;
    const P = (a: string) => `/api/v1/admin/finance/payments/${pid}/${a}`;
    const S = (a: string) => `/api/v1/admin/finance/settlements/STL-1001/${a}`;
    const calls: [Parameters<typeof send>[0], string, Record<string, string>, unknown, string?][] = [
      [receiptRoute, P("record-received"), { paymentId: pid }, { receivedAt: new Date().toISOString(), reference: "TT-1" }],
      [clearRoute, P("clear"), { paymentId: pid }, {}],
      [holdRoute, P("hold"), { paymentId: pid }, { reason: "x" }],
      [releaseRoute, P("release"), { paymentId: pid }, {}],
      [refundRoute, P("record-refund"), { paymentId: pid }, { disputeId: "DSP-1001", amountMinor: 1, reference: "RF-1" }],
      [createSettlementRoute, "/api/v1/admin/finance/settlements", {}, { supplierId: w.s1.publicId, paymentIds: [pid] }],
      [approveRoute, S("approve"), { settlementId: "STL-1001" }, {}],
      [paidRoute, S("mark-paid"), { settlementId: "STL-1001" }, { reference: "BEFTN-1" }],
      [failedRoute, S("mark-failed"), { settlementId: "STL-1001" }, { reason: "x" }],
      [retryRoute, S("retry"), { settlementId: "STL-1001" }, {}],
      [issueRoute, "/api/v1/admin/finance/invoices", {}, { orderId: "ORD-1001", type: "proforma", number: "X", amountMinor: 1, currency: "USD", issuedAt: new Date().toISOString(), uploadId: randomUUID() }],
      [fxSetRoute, "/api/v1/admin/settings/fx-rates/USD-BDT", { pair: "USD-BDT" }, { rate: "1" }, "PUT"],
    ];
    for (const [route, path, params, body, method] of calls) {
      const r = await send(route, sa.jar, path, params, body, { method });
      expect(r.status, path).toBe(403);
      expect((await json(r)).error.details.reason, path).toBe("impersonation_read_only");
    }
    const imp = await db.impersonationSession.findFirstOrThrow({ where: { staffId: sa.id, endedAt: null } });
    expect(await db.auditLog.count({ where: { entityId: imp.id, action: "impersonation.write_refused" } })).toBe(calls.length);
    expect((await db.payment.findUniqueOrThrow({ where: { id: pid } })).status).toBe("pending_clearance");
  });

  it("CRON-06 is 404 while FF_AUTO_CLEAR is off (even with the secret); on: 401 without the secret, and it clears eligible payments as system", async () => {
    const auth = { authorization: `Bearer ${DEV_ONLY_CRON_SECRET}` };
    const e = await eligiblePayment(w);
    expect((await call(cronRoute, "/api/cron/clearance-eligibility", { headers: auth, origin: null })).status).toBe(404);
    expect((await db.payment.findUniqueOrThrow({ where: { id: e.payment.id } })).status).toBe("pending_clearance");
    // FF_AUTO_CLEAR (B-14) is not in the D-31 approved list: still off by default.
    await withFlag("FF_AUTO_CLEAR", true, async () => {
      expect((await call(cronRoute, "/api/cron/clearance-eligibility", { origin: null })).status).toBe(401);
      expect((await call(cronRoute, "/api/cron/clearance-eligibility", { headers: { authorization: "Bearer wrong" }, origin: null })).status).toBe(401);
      // T5-13: the payment `clear` and order `clear_payment` rows accept `system` with the flag on.
      const r = await call(cronRoute, "/api/cron/clearance-eligibility", { headers: auth, origin: null });
      expect(r.status).toBe(200);
      const body = await json(r);
      expect(body.affectedIds).toContain(e.order.publicId);
      expect(await db.payment.findUniqueOrThrow({ where: { id: e.payment.id } })).toMatchObject({ status: "cleared", clearedById: null });
      // FF_COMPLETE_ON_SETTLEMENT on (B-12, D-31): the order stops at Payment Cleared until its settlement is Paid.
      expect((await db.order.findUniqueOrThrow({ where: { id: e.order.id } })).status).toBe("payment_cleared");
      const audit = await db.auditLog.findFirstOrThrow({ where: { entityId: e.payment.id, action: "payment.cleared" } });
      expect(audit.actorId).toBeNull();
      // Idempotent: a second run clears nothing twice.
      const again = await json(await call(cronRoute, "/api/cron/clearance-eligibility", { headers: auth, origin: null }));
      expect(again.affectedIds).not.toContain(e.order.publicId);
    });
  });

  it("BR-FIN-22 (FF_BANK_CHANGE_ALERTS, B-58 / D-31): on → replacing the payout account alerts Owner and Finance only (last 4); off → no alert", async () => {
    const s = await (await import("./_finance")).supplierCo();
    const owner = await supplierMember(s.id, "owner");
    const finance = await supplierMember(s.id, "finance");
    const sales = await supplierMember(s.id, "sales");
    const put = (acct: string) =>
      send(putBank, owner.jar, "/api/v1/supplier/company/bank-account", {}, { accountName: "Fictional Ltd", accountNumber: acct, bankName: "Fictional Bank", branchName: "Motijheel", currentPassword: TEST_PASSWORD }, { method: "PUT", key: null });
    // Production keeps the flag off until launch: changes are audit-logged only, nobody is alerted.
    await withFlag("FF_BANK_CHANGE_ALERTS", false, async () => {
      expect((await put("1111222233")).status).toBe(200);
      expect((await put("1111224444")).status).toBe(200);
      expect(await db.notification.count({ where: { type: "supplier.bank_changed", userId: { in: [owner.id, finance.id, sales.id] } } })).toBe(0);
    });
    // Approved default (on outside production).
    expect((await put("1111225555")).status).toBe(200);
    const notes = await db.notification.findMany({ where: { type: "supplier.bank_changed", userId: { in: [owner.id, finance.id, sales.id] } } });
    expect(notes.map((n) => n.userId).sort()).toEqual([owner.id, finance.id].sort());
    // BR-FIN-22: the old and the new account, last 4 digits only (BR-FIN-14).
    expect(notes[0]!.body).toContain("Account ending 4444 was replaced by account ending 5555.");
    expect(notes[0]!.body).not.toContain("1111225555");
    expect(notes[0]!.body).not.toContain("1111224444");
  });
});
