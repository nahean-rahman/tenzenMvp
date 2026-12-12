// WF-100 Invoices list, WF-101 Invoice detail, WF-102 Settlements (list + record) and WF-103 Payment Methods & Currency
// Rates (T5-20; 06 §11; INV-01…04, PAY-03, PAY-09, STL-01…07, STL-10, FX-02, FX-03; BR-FIN-01…03, BR-FIN-08…10,
// BR-FIN-14, BR-FIN-15, BR-PAY-10; scope §1: invoice status B-98 off → the order's payment status, no generated PDF
// (B-19), no reconciliation (B-18), USD/BDT only (D-07), card gateway "Not in V1"). Every action end to end through the
// UI with its audit row: Record Invoice (validation, order lookup, PDF upload) → detail; Record Payment Receipt from the
// invoice; the authorised PDF download; filters, search, empty and no-match states; settlement filters, the record page
// and its actions; the FX rate editor (validation, save, history). Spec 10 loading / error / not-found states and the
// role matrix (only Super Admin and Finance; FX: Super Admin and Finance) in the UI and on the API. Every fixture is new
// and fictional (finance-fixtures.ts); the shared USD/BDT rate is only written by one viewport project.
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import type { StaffRole } from "@tenzen/shared";
import { NEEDS_DB, NEEDS_STAFF_FIXTURE, REMOTE, STAFF_FIXTURE_AVAILABLE } from "../remote";
import { releaseStaffFixtures } from "../auth/staff-api";
import {
  DAY,
  PDF_BYTES,
  api,
  apiRecordInvoice,
  apiSession,
  auditActions,
  checkPage,
  cleared,
  db,
  finInvoice,
  finOrder,
  finPayment,
  finSettlement,
  finWorld,
  holdThenFail,
  loaded,
  newPage,
  open,
  pickOption,
  ready,
  shown,
  staffPage,
  userPage,
} from "./finance-fixtures";

// T6-17: TSUP-04 removes this worker's staff fixture namespaces (no-op without the test-support API).
test.afterAll(async () => releaseStaffFixtures());

test.beforeEach(() => {
  test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);
});

const INVOICES = "/admin/finance/invoices";
const SETTLEMENTS = "/admin/finance/settlements";
const CURRENCY = "/admin/settings/currency";
const dialog = (page: Page) => page.getByRole("dialog");

async function invoiceSearch(page: Page, q: string) {
  await page.getByTestId("invoice-search").fill(q);
  await page.getByTestId("invoice-search-submit").click();
  await loaded(page);
}
async function settlementSearch(page: Page, q: string) {
  await page.getByTestId("settlement-search").fill(q);
  await page.getByTestId("settlement-search-submit").click();
  await loaded(page);
}

test.describe("@WF-100 @WF-101 invoices", () => {
  test("@WF-100 @WF-101 list, filters and search; Record Invoice (validated, PDF upload) → the invoice record (audit)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(240_000);
    const w = await finWorld();
    const o = await finOrder(w, "delivered");
    await finPayment(o.id, "pending_clearance");
    const pi = await finInvoice(o.id, {
      type: "proforma",
      number: `PI-${w.tok.slice(0, 6)}`,
      fileOwnerId: w.buyer.members.owner.id,
    });
    const me = await staffPage(page, ["finance"]);
    await open(page, INVOICES);
    await expect(page).toHaveTitle("Invoices | Finance | Admin Console | Tenzen.shop");
    await expect(page.getByRole("heading", { level: 1, name: "Invoices" })).toBeVisible();
    await expect(
      page.getByTestId("finance-nav").getByRole("link", { name: "Invoices" }),
    ).toHaveAttribute("aria-current", "page");
    await invoiceSearch(page, w.tok);
    await expect(page).toHaveURL(new RegExp(`\\?q=${w.tok}`));
    await expect(shown(page.getByTestId(`invoice-link-${pi.publicId}`))).toBeVisible();
    const list = page.getByTestId("admin-invoices");
    await expect(list).toContainText(`PI-${w.tok.slice(0, 6)}`);
    await expect(list).toContainText("Proforma invoice");
    await expect(list).toContainText("$10,500.00");
    // FF_INVOICE_STATUS on (B-98 approved D-31, BR-FIN-23): the invoice's own status, derived from the order payment
    // (nothing received yet, no due date passed → Unpaid), instead of the order's payment status.
    await expect(list).toContainText("Unpaid");
    await expect(list).not.toContainText(/Partially Paid|Overdue|Order payment/);
    await checkPage(page, "invoice list");

    // Type filter with no match → "No invoices match" → Clear Filters.
    await pickOption(page, "Type", "Commercial invoice");
    await page.getByTestId("apply-filters").click();
    await loaded(page);
    await expect(list).toContainText("No invoices match");
    await shown(page.getByTestId("clear-filters")).click();
    await loaded(page);
    await expect(list).not.toContainText("No invoices match");
    // Date range validation.
    await page.getByLabel("Issued from").fill("2026-12-31");
    await page.getByLabel("Issued to").fill("2026-01-01");
    await page.getByTestId("apply-filters").click();
    await expect(page.getByTestId("invoice-filters")).toContainText(
      "The start date must be on or before the end date.",
    );
    await page.getByLabel("Issued from").fill("");
    await page.getByLabel("Issued to").fill("");

    // Record Invoice: required fields, order lookup, PDF upload.
    await page.getByTestId("record-invoice").click();
    const rec = page.getByTestId("record-invoice-dialog");
    await expect(dialog(page)).toContainText("Record an invoice");
    await expect(page.getByTestId("record-invoice-order")).toBeFocused();
    await page.getByTestId("record-invoice-dialog-confirm").click();
    await expect(rec).toContainText("Find the order first.");
    await expect(rec).toContainText("Enter the invoice number.");
    await expect(rec).toContainText("Enter an amount greater than 0.");
    await expect(rec).toContainText("Upload the invoice PDF.");
    await page.getByTestId("record-invoice-order").fill("24018");
    await page.getByTestId("record-invoice-find").click();
    await expect(rec).toContainText("Enter an order ID such as ORD-24018.");
    await page.getByTestId("record-invoice-order").fill("ORD-99999999");
    await page.getByTestId("record-invoice-find").click();
    await expect(rec).toContainText("We couldn't find this order.");
    await page.getByTestId("record-invoice-order").fill(o.publicId);
    await page.getByTestId("record-invoice-find").click();
    await expect(rec).toContainText(`Order found: ${o.publicId}`);
    const number = `CI-${w.tok.slice(0, 8).toUpperCase()}`;
    await page.getByTestId("record-invoice-number").fill(number);
    await page.getByTestId("record-invoice-amount").fill("10500.00");
    await rec.locator('input[type="file"]').setInputFiles({
      name: `${number}.pdf`,
      mimeType: "application/pdf",
      buffer: PDF_BYTES,
    });
    await expect(rec.getByText(`${number}.pdf uploaded.`)).toBeAttached();
    await checkPage(page, "record invoice dialog");
    await page.getByTestId("record-invoice-dialog-confirm").click();
    await expect(page).toHaveURL(/\/admin\/finance\/invoices\/INV-\d+$/);
    await loaded(page);
    const inv = await db.invoice.findFirstOrThrow({ where: { orderId: o.id, number } });
    expect(inv.type).toBe("commercial");
    expect(inv.amountMinor).toBe(1_050_000n);
    expect(inv.issuedById).toBe(me.id);
    expect(inv.fileObjectId).not.toBeNull();
    expect(await auditActions({ entityPublicId: inv.publicId })).toContain("invoice.created");
    const detail = page.getByTestId("invoice-detail");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(inv.publicId);
    await expect(detail).toContainText(`Commercial invoice ${number} · ${o.publicId}`);
    await expect(page.getByTestId("invoice-amount")).toContainText("$10,500.00");
    await expect(detail).toContainText(`${number}.pdf`);
    await expect(page.getByTestId("invoice-download")).toHaveAttribute(
      "href",
      `/api/v1/admin/finance/invoices/${inv.publicId}/pdf`,
    );
    // INV-03: 302 to the authorised file, which is the uploaded PDF.
    const pdf = await page.request.get(`/api/v1/admin/finance/invoices/${inv.publicId}/pdf`);
    expect(pdf.status()).toBe(200);
    expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
    // No generated PDF and no reconciliation in V1 (B-19, B-18).
    await expect(page.getByRole("button", { name: /Reconcile|Generate/ })).toHaveCount(0);
    await checkPage(page, "invoice detail");

    // The same number, type and order again → refused (unique per order and type).
    await apiRecordInvoice(page, { orderId: o.publicId, number, amountMinor: 1_050_000 }, 409);
    expect(await db.invoice.count({ where: { orderId: o.id, number } })).toBe(1);
  });

  test("@WF-101 Record Payment Receipt from the invoice, payment details, history; not found; export", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(240_000);
    const w = await finWorld();
    const o = await finOrder(w, "in_transit");
    const p = await finPayment(o.id, "awaiting", { eligibleAt: null });
    await staffPage(page, ["finance"]);
    const invId = await apiRecordInvoice(page, {
      orderId: o.publicId,
      number: `CI-${w.tok.slice(0, 6)}`,
      amountMinor: 1_050_000,
    });
    await open(page, `${INVOICES}/${invId}`);
    await expect(page).toHaveTitle(`${invId} | Invoices | Admin Console | Tenzen.shop`);
    await expect(page.getByTestId("invoice-payment")).toContainText("Not recorded");
    // FF_INVOICE_STATUS on (B-98 approved D-31): nothing received yet → Unpaid.
    await expect(page.getByTestId("invoice-status")).toHaveText("StatusUnpaid");
    // The record as INV-04 left it: facts, the uploaded file and its authorised download (INV-03 302 → the PDF).
    const number = `CI-${w.tok.slice(0, 6)}`;
    await expect(page.getByRole("heading", { level: 1 })).toContainText(invId);
    await expect(page.getByTestId("invoice-detail")).toContainText(
      `Commercial invoice ${number} · ${o.publicId}`,
    );
    await expect(page.getByTestId("invoice-amount")).toContainText("$10,500.00");
    await expect(page.getByTestId("invoice-document")).toContainText(`${number}.pdf`);
    await expect(page.getByTestId("invoice-download")).toHaveAttribute(
      "href",
      `/api/v1/admin/finance/invoices/${invId}/pdf`,
    );
    const pdf = await page.request.get(`/api/v1/admin/finance/invoices/${invId}/pdf`);
    expect(pdf.status()).toBe(200);
    expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
    await expect(page.getByRole("button", { name: /Reconcile|Generate/ })).toHaveCount(0); // B-18, B-19
    await checkPage(page, "invoice detail");
    // The same number, type and order again → refused (unique per order and type), still one record.
    await apiRecordInvoice(page, { orderId: o.publicId, number, amountMinor: 1_050_000 }, 409);
    expect(await db.invoice.count({ where: { order: { publicId: o.publicId }, number } })).toBe(1);

    await page.getByTestId("invoice-record-receipt").click();
    await expect(dialog(page)).toContainText(`Record the payment receipt for ${o.publicId}`);
    await page
      .getByTestId("receipt-dialog-reference")
      .fill(`LC-${w.tok.slice(0, 8).toUpperCase()}`);
    await page.getByTestId("receipt-dialog-amount").fill("0");
    await page.getByTestId("receipt-dialog-confirm").click();
    await expect(dialog(page)).toContainText(/greater than 0/);
    await page.getByTestId("receipt-dialog-amount").fill("10500.00");
    await checkPage(page, "receipt dialog");
    await page.getByTestId("receipt-dialog-confirm").click();
    await expect(page.getByText("Payment receipt recorded", { exact: true }).first()).toBeVisible();
    await expect(page.getByTestId("invoice-payment")).toContainText(
      `LC-${w.tok.slice(0, 8).toUpperCase()}`,
    );
    await expect(page.getByTestId("invoice-record-receipt")).toHaveCount(0);
    // B-98: the received amount covers the invoice amount → Paid.
    await expect(page.getByTestId("invoice-status")).toHaveText("StatusPaid");
    const row = await db.payment.findUniqueOrThrow({ where: { id: p.id } });
    expect(row.status).toBe("received");
    expect(row.receivedAmountMinor).toBe(1_050_000n);
    expect(row.receivedReference).toBe(`LC-${w.tok.slice(0, 8).toUpperCase()}`);
    expect((await auditActions({ entityId: p.id })).length).toBeGreaterThanOrEqual(1);

    await page.getByTestId("invoice-payment-details").click();
    await expect(page.getByTestId("payment-drawer")).toContainText(
      `LC-${w.tok.slice(0, 8).toUpperCase()}`,
    );
    await checkPage(page, "payment drawer");
    await page.keyboard.press("Escape");

    // Not found and malformed ids.
    await open(page, `${INVOICES}/INV-99999999`);
    await expect(page.getByTestId("not-found")).toContainText("We couldn't find this record");
    await expect(page.getByTestId("not-found-exit")).toHaveAttribute("href", INVOICES);
    const bad = await page.goto(`${INVOICES}/not-an-id`);
    expect(bad?.status()).toBe(404);

    // Export (STL-10 invoices, XLSX).
    await open(page, INVOICES);
    await page.getByTestId("invoices-export").click();
    await page.getByRole("radio", { name: "XLSX" }).click();
    const download = page.waitForEvent("download");
    await page.getByTestId("invoices-export-dialog-confirm").click();
    expect((await download).suggestedFilename()).toMatch(
      /^tenzen-invoices-\d{4}-\d{2}-\d{2}-\d{4}-\d{2}-\d{2}\.xlsx$/,
    );
  });

  test("@WF-100 @WF-101 Record Invoice from the order's own PI document (no new upload) → the invoice record", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(180_000);
    const w = await finWorld();
    const o = await finOrder(w, "processing");
    // The supplier Owner attaches a real PI to the order (UPL-01 → local PUT → UPL-02 → SORD-08).
    const sup = await apiSession(w.supplier.members.owner.email);
    const write = (path: string, data: unknown) =>
      sup.post(path, { headers: { "idempotency-key": randomUUID() }, data });
    const intent = await write("/api/v1/uploads", {
      purpose: "order_document",
      fileName: `PI-${w.tok.slice(0, 6)}.pdf`,
      contentType: "application/pdf",
      sizeBytes: PDF_BYTES.byteLength,
    });
    expect(intent.status(), await intent.text()).toBe(201);
    const i = (await intent.json()) as { uploadId: string; clientToken: string; uploadUrl: string };
    const put = await sup.put(i.uploadUrl, {
      headers: { authorization: `Bearer ${i.clientToken}`, "content-type": "application/pdf" },
      data: PDF_BYTES,
    });
    expect(put.status()).toBe(200);
    expect((await write(`/api/v1/uploads/${i.uploadId}/complete`, {})).status()).toBe(200);
    const doc = await write(`/api/v1/supplier/orders/${o.publicId}/documents`, {
      uploadId: i.uploadId,
      kind: "pi",
    });
    expect(doc.status(), await doc.text()).toBe(201);
    await sup.dispose();

    const me = await staffPage(page, ["finance"]);
    await open(page, INVOICES);
    await page.getByTestId("record-invoice").click();
    const rec = page.getByTestId("record-invoice-dialog");
    await page.getByTestId("record-invoice-order").fill(o.publicId);
    await page.getByTestId("record-invoice-find").click();
    await expect(rec).toContainText(`Order found: ${o.publicId}`);
    await pickOption(page, "Type", "Proforma invoice");
    const number = `PI-${w.tok.slice(0, 8).toUpperCase()}`;
    await page.getByTestId("record-invoice-number").fill(number);
    await page.getByTestId("record-invoice-amount").fill("10500.00");
    await rec.getByRole("radio", { name: "Use an order document" }).click();
    // Choosing no document is refused in the dialog.
    await page.getByTestId("record-invoice-dialog-confirm").click();
    await expect(rec).toContainText("Choose the order's PI or CI document.");
    await pickOption(page, "Order document", /^PI · /);
    await checkPage(page, "record invoice from an order document");
    await page.getByTestId("record-invoice-dialog-confirm").click();
    await expect(page).toHaveURL(/\/admin\/finance\/invoices\/INV-\d+$/);
    await loaded(page);
    const inv = await db.invoice.findFirstOrThrow({ where: { orderId: o.id, number } });
    expect(inv.type).toBe("proforma");
    expect(inv.amountMinor).toBe(1_050_000n);
    expect(inv.issuedById).toBe(me.id);
    expect(inv.fileObjectId).not.toBeNull();
    expect(await auditActions({ entityPublicId: inv.publicId })).toContain("invoice.created");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(inv.publicId);
    await expect(page.getByTestId("invoice-detail")).toContainText(
      `Proforma invoice ${number} · ${o.publicId}`,
    );
    const pdf = await page.request.get(`/api/v1/admin/finance/invoices/${inv.publicId}/pdf`);
    expect(pdf.status()).toBe(200);
    expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
  });

  test("@WF-100 @WF-101 spec 10 states: list loading → error → Try Again; detail error", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await staffPage(page, ["super_admin"]);
    const release = await holdThenFail(
      page,
      /\/api\/v1\/admin\/finance\/invoices\?/,
      "req_t520_100",
    );
    await page.goto(INVOICES);
    await ready(page);
    await expect(page.getByTestId("page-loading").first()).toBeVisible();
    release();
    const err = page.getByTestId("load-error");
    await expect(err).toContainText("We couldn't load the invoices");
    await expect(err).toContainText("req_t520_100");
    await checkPage(page, "invoices error");
    await err.getByRole("button", { name: "Try Again" }).click();
    await loaded(page);
    await expect(page.getByTestId("load-error")).toHaveCount(0);
    await invoiceSearch(page, "zzqqxxnomatchzzqq");
    await expect(page.getByTestId("admin-invoices")).toContainText("No invoices match");
    await page.unrouteAll({ behavior: "wait" });

    const releaseDetail = await holdThenFail(
      page,
      /\/api\/v1\/admin\/finance\/invoices\/INV-77777777$/,
      "req_t520_101",
    );
    await page.goto(`${INVOICES}/INV-77777777`);
    await ready(page);
    await expect(page.getByTestId("page-loading").first()).toBeVisible();
    releaseDetail();
    await expect(page.getByTestId("load-error")).toContainText("We couldn't load this invoice");
    await expect(page.getByTestId("load-error")).toContainText("req_t520_101");
  });
});

test.describe("@WF-102 settlements", () => {
  test("@WF-102 list filters (status with counts, awaiting second approval, search) and the settlement record with its actions", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(240_000);
    const w = await finWorld();
    const c1 = await cleared(w, { amount: 700_000n });
    const c2 = await cleared(w, { amount: 300_000n });
    const c3 = await cleared(w, { amount: 200_000n });
    const sPaid = await finSettlement(
      w,
      [{ id: c1.payment.id, orderId: c1.order.id, amountMinor: 700_000n }],
      {
        status: "paid",
      },
    );
    const sProc = await finSettlement(
      w,
      [{ id: c2.payment.id, orderId: c2.order.id, amountMinor: 300_000n }],
      {
        status: "processing",
      },
    );
    const sFail = await finSettlement(
      w,
      [{ id: c3.payment.id, orderId: c3.order.id, amountMinor: 200_000n }],
      {
        status: "failed",
      },
    );
    await staffPage(page, ["finance"]);
    await open(page, SETTLEMENTS);
    await expect(page).toHaveTitle(/Settlements/);
    await expect(page.getByRole("heading", { level: 1, name: "Settlements" })).toBeVisible();
    await expect(
      page.getByTestId("finance-nav").getByRole("link", { name: "Settlements" }),
    ).toHaveAttribute("aria-current", "page");
    // FF_BANK_RECONCILIATION on (B-18 approved D-31): the bank reconciliation panel with Import Bank Statement (the
    // import and match journey is in wf-071-102-d31-finance.spec.ts).
    await expect(page.getByTestId("bank-reconciliation")).toBeVisible();
    await expect(page.getByTestId("import-statement")).toHaveText("Import Bank Statement");
    await settlementSearch(page, w.tok);
    for (const s of [sPaid, sProc, sFail])
      await expect(shown(page.getByTestId(`review-${s.publicId}`))).toBeVisible();
    await expect(shown(page.getByTestId(`mark-paid-${sProc.publicId}`))).toBeVisible();
    await expect(shown(page.getByTestId(`retry-${sFail.publicId}`))).toBeVisible();
    await expect(page.getByTestId(`mark-paid-${sPaid.publicId}`)).toHaveCount(0);
    await checkPage(page, "settlements list");

    // Status filter (with counts), awaiting second approval and clear.
    await page.getByRole("combobox", { name: "Status" }).click();
    await expect(page.getByRole("option", { name: /^Failed \(\d+\)$/ })).toBeVisible();
    await page.getByRole("option", { name: /^Failed/ }).click();
    await loaded(page);
    await expect(shown(page.getByTestId(`review-${sFail.publicId}`))).toBeVisible();
    await expect(page.getByTestId(`review-${sPaid.publicId}`)).toHaveCount(0);
    await page.getByTestId("filter-awaiting").getByRole("checkbox").click();
    await loaded(page);
    await expect(page.getByTestId("settlements-screen")).toContainText("No settlements match");
    await shown(page.getByTestId("clear-filters")).click();
    await loaded(page);
    await settlementSearch(page, sPaid.publicId);
    await expect(shown(page.getByTestId(`review-${sPaid.publicId}`))).toBeVisible();
    await expect(page.getByTestId(`review-${sProc.publicId}`)).toHaveCount(0);

    // The paid record: amounts, bank last 4, reference, items, history.
    await shown(page.getByTestId(`review-${sPaid.publicId}`)).click();
    await expect(page).toHaveURL(new RegExp(`${SETTLEMENTS}/${sPaid.publicId}$`));
    await loaded(page);
    const d = page.getByTestId("settlement-detail");
    await expect(page.getByTestId("settlement-gross")).toContainText("$7,000.00");
    await expect(page.getByTestId("settlement-net")).toContainText("$7,000.00");
    await expect(d).toContainText("•••• 4417");
    await expect(page.getByTestId("settlement-reference")).toContainText(
      `BEFTN-${w.tok.slice(0, 8).toUpperCase()}`,
    );
    await expect(d.getByRole("link", { name: c1.order.publicId }).first()).toHaveAttribute(
      "href",
      `/admin/orders/${c1.order.publicId}`,
    );
    // FF_PLATFORM_FEE on (B-17 approved D-31, BR-FIN-07): the fee line shows, 0 % in V1 (gross = net above).
    await expect(d).toContainText("Fees$0.00");
    // FF_BANK_RECONCILIATION on (B-18): a paid settlement offers Record Reconciliation (STL-08).
    await expect(page.getByTestId("settlement-reconcile")).toHaveText("Record Reconciliation");
    for (const a of ["approve", "mark-paid", "mark-failed", "retry"])
      await expect(page.getByTestId(`settlement-${a}`)).toHaveCount(0);
    await checkPage(page, "paid settlement");

    // The processing record: Mark Paid from the record (reference + date not in the future).
    await open(page, `${SETTLEMENTS}/${sProc.publicId}`);
    await page.getByTestId("settlement-mark-paid").click();
    await page
      .getByTestId("mark-paid-dialog-reference")
      .fill(`SWIFT-${w.tok.slice(0, 6).toUpperCase()}`);
    await page
      .getByTestId("mark-paid-dialog-date")
      .fill(new Date(Date.now() + 3 * DAY).toISOString().slice(0, 10));
    await page.getByTestId("mark-paid-dialog-confirm").click();
    await expect(dialog(page)).toContainText("The payout date can't be in the future.");
    await page.getByTestId("mark-paid-dialog-date").fill(new Date().toISOString().slice(0, 10));
    await page.getByTestId("mark-paid-dialog-confirm").click();
    await expect(
      page.getByText(`${sProc.publicId} marked paid`, { exact: true }).first(),
    ).toBeVisible();
    await expect(page.getByTestId("settlement-reference")).toContainText(
      `SWIFT-${w.tok.slice(0, 6).toUpperCase()}`,
    );
    expect((await db.settlement.findUniqueOrThrow({ where: { id: sProc.id } })).status).toBe(
      "paid",
    );
    expect((await db.payment.findUniqueOrThrow({ where: { id: c2.payment.id } })).status).toBe(
      "settled",
    );

    // The failed record: the failure alert and Retry Payout.
    await open(page, `${SETTLEMENTS}/${sFail.publicId}`);
    await expect(page.getByTestId("settlement-failed")).toContainText(
      "Beneficiary account closed (fictional)",
    );
    await page.getByTestId("settlement-retry").click();
    await page.getByTestId("retry-dialog-confirm").click();
    await expect(
      page.getByText(`${sFail.publicId} is Processing again`, { exact: true }).first(),
    ).toBeVisible();
    await expect(page.getByTestId("settlement-mark-paid")).toBeVisible();
    expect((await db.settlement.findUniqueOrThrow({ where: { id: sFail.id } })).status).toBe(
      "processing",
    );

    // Not found.
    await open(page, `${SETTLEMENTS}/STL-99999999`);
    await expect(page.getByTestId("not-found")).toContainText("We couldn't find this record");
    await expect(page.getByTestId("not-found-exit")).toHaveAttribute("href", SETTLEMENTS);
  });

  test("@WF-102 a supplier without a payout bank account: the record warns before the payout", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(120_000);
    const w = await finWorld({ bank: false });
    const c = await cleared(w, { amount: 400_000n });
    await staffPage(page, ["finance"]);
    const r = await api(page, "POST", "/api/v1/admin/finance/settlements", {
      supplierId: w.supplier.publicId,
      paymentIds: [c.payment.id],
    });
    // FF_SETTLEMENT_GUARDS on (B-99 approved D-31, BR-FIN-24): STL-02 refuses a batch for a supplier with no
    // active payout bank account (422 bank_account_missing) and creates nothing.
    expect(r.status, JSON.stringify(r.body)).toBe(422);
    expect(r.reason).toBe("bank_account_missing");
    expect(await db.settlement.count({ where: { supplierId: w.supplier.id } })).toBe(0);
    // A batch recorded before the account went away (bank snapshot empty) still warns before the payout.
    const legacy = await finSettlement(
      w,
      [{ id: c.payment.id, orderId: c.order.id, amountMinor: c.payment.amountMinor }],
      { status: "processing" },
    );
    await db.settlement.update({ where: { id: legacy.id }, data: { bankLast4: null } });
    const id = legacy.publicId;
    await open(page, `${SETTLEMENTS}/${id}`);
    await expect(page.getByText("No payout bank account on file")).toBeVisible();
    await expect(page.getByTestId("settlement-detail")).toContainText("Not on file");
    await checkPage(page, "no bank account");
  });
});

test.describe("@WF-103 payment methods and currency rates", () => {
  test("@WF-103 Finance: methods read-only (card Not in V1), USD/BDT only, rate validation, Cancel; save (one project)", async ({
    page,
  }, info) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(180_000);
    const me = await staffPage(page, ["finance"]);
    await open(page, CURRENCY);
    await expect(page).toHaveTitle("Payments & FX | Admin Console | Tenzen.shop");
    await expect(
      page.getByRole("heading", { level: 1, name: "Payment Methods & Currency Rates" }),
    ).toBeVisible();
    await expect(
      page.getByTestId("finance-nav").getByRole("link", { name: "Payments & FX" }),
    ).toHaveAttribute("aria-current", "page");
    const methods = page.getByTestId("payment-methods");
    await expect(methods).toContainText("Card / online gateway");
    await expect(methods).toContainText("Not in V1");
    await expect(methods).toContainText("Enabled");
    await expect(methods).toContainText("Payments happen outside Tenzen");
    const rates = page.getByTestId("currency-rates");
    await expect(rates).toContainText("USD/BDT");
    await expect(rates).not.toContainText(/EUR/);
    const before = (await page.getByTestId("rate-value").innerText()).trim();
    await checkPage(page, "currency");

    await page.getByTestId("rate-edit").click();
    await expect(page.getByTestId("rate-input")).toBeFocused();
    for (const [v, msg] of [
      ["", "Enter the rate."],
      ["abc", "Enter a number such as 121.40, with at most 8 decimal places."],
      ["121.123456789", "Enter a number such as 121.40, with at most 8 decimal places."],
      ["0", "The rate must be greater than 0."],
    ] as const) {
      await page.getByTestId("rate-input").fill(v);
      await page.getByTestId("rate-save").click();
      await expect(page.getByTestId("rate-USD-BDT")).toContainText(msg);
    }
    await expect(page.getByTestId("rate-unsaved")).toHaveText("You have an unsaved rate.");
    await checkPage(page, "rate editor");
    await page.getByTestId("rate-USD-BDT").getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByTestId("rate-value")).toHaveText(before);

    // The rate is one shared value: only one viewport project writes it.
    if (info.project.name !== "chromium-1280") return;
    const rate = `${120 + (Date.now() % 9)}.${String(Date.now() % 100).padStart(2, "0")}`;
    await page.getByTestId("rate-edit").click();
    await page.getByTestId("rate-input").fill(rate);
    await page.getByTestId("rate-save").click();
    await expect(page.getByText("Rate saved", { exact: true }).first()).toBeVisible();
    // FX-02 returns the stored decimal (8 places): the same number.
    await expect
      .poll(async () => Number(await page.getByTestId("rate-value").innerText()))
      .toBe(Number(rate));
    await expect(page.getByLabel("Rate history").first()).toContainText(Number(rate).toFixed(2));
    const audit = await db.auditLog.findFirst({
      where: { action: "fx_rate.updated", actorId: me.id },
    });
    expect(audit, "fx_rate.updated audit row").not.toBeNull();
  });

  test("@WF-103 Super Admin may edit; operations, disputes and support are denied (page and FX-03 403)", async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const sa = await newPage(browser);
    await staffPage(sa, ["super_admin"]);
    await open(sa, CURRENCY);
    await expect(sa.getByTestId("rate-edit")).toBeVisible();
    expect((await api(sa, "GET", "/api/v1/admin/settings/fx-rates")).status).toBe(200);
    await sa.context().close();
    const failures: string[] = [];
    for (const role of ["operations", "disputes", "support"] as StaffRole[]) {
      const p = await newPage(browser);
      await staffPage(p, [role]);
      await p.goto(CURRENCY);
      await ready(p);
      // B-46 (approved D-31, FF_SUPPORT_NO_ADMIN_CONSOLE): a support-only user holds no Admin console, so the
      // shell denies it (console-level Permission Denied) before the page checks its own key.
      const denial = role === "support" ? "permission-denied" : "page-permission-denied";
      if ((await p.getByTestId(denial).count()) !== 1) failures.push(`${role}: page not denied`);
      if ((await p.getByTestId("rate-edit").count()) !== 0) failures.push(`${role}: editor shown`);
      const put = await api(p, "PUT", "/api/v1/admin/settings/fx-rates/USD-BDT", { rate: "1.00" });
      if (put.status !== 403) failures.push(`${role}: FX-03 ${put.status}`);
      await p.context().close();
    }
    expect(failures).toEqual([]);
  });
});

test.describe("@WF-100 @WF-101 @WF-102 permission denied", () => {
  test("@WF-100 @WF-101 @WF-102 only Super Admin and Finance: other staff and party accounts are denied (UI and API)", async ({
    browser,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(300_000);
    const w = await finWorld();
    const c = await cleared(w);
    const s = await finSettlement(w, [
      { id: c.payment.id, orderId: c.order.id, amountMinor: c.payment.amountMinor },
    ]);
    const inv = await finInvoice(c.order.id, {
      number: `CI-${w.tok.slice(0, 6)}`,
      fileOwnerId: w.buyer.members.owner.id,
    });
    const pages = [
      INVOICES,
      `${INVOICES}/${inv.publicId}`,
      SETTLEMENTS,
      `${SETTLEMENTS}/${s.publicId}`,
    ];
    const failures: string[] = [];
    const check = async (who: string, p: Page) => {
      for (const path of pages) {
        await p.goto(path);
        await ready(p);
        const denied = await p
          .locator('[data-testid="page-permission-denied"], [data-testid="permission-denied"]')
          .count();
        if (denied < 1) failures.push(`${who} ${path}: no denial`);
        for (const t of [
          "admin-invoices",
          "invoice-detail",
          "settlements-screen",
          "settlement-detail",
        ])
          if ((await p.getByTestId(t).count()) > 0) failures.push(`${who} ${path}: ${t} rendered`);
      }
      for (const path of [
        "/api/v1/admin/finance/invoices",
        `/api/v1/admin/finance/invoices/${inv.publicId}`,
        `/api/v1/admin/finance/invoices/${inv.publicId}/pdf`,
        "/api/v1/admin/finance/settlements",
        `/api/v1/admin/finance/settlements/${s.publicId}`,
        "/api/v1/admin/finance/reports/export?report=invoices&from=2026-11-01&to=2026-11-30&format=csv",
      ]) {
        const r = await api(p, "GET", path);
        if (r.status !== 403) failures.push(`${who} GET ${path}: ${r.status}`);
      }
      for (const [path, body] of [
        [`/api/v1/admin/finance/settlements/${s.publicId}/approve`, {}],
        [
          "/api/v1/admin/finance/invoices",
          {
            orderId: c.order.publicId,
            type: "commercial",
            number: "X-1",
            amountMinor: 1,
            currency: "USD",
            issuedAt: new Date().toISOString(),
          },
        ],
      ] as const) {
        const r = await api(p, "POST", path, body);
        if (r.status !== 403) failures.push(`${who} POST ${path}: ${r.status}`);
      }
    };
    for (const role of [
      "operations",
      "disputes",
      "support",
      "verification",
      "moderator",
    ] as StaffRole[]) {
      const p = await newPage(browser);
      await staffPage(p, [role]);
      await check(role, p);
      await p.context().close();
    }
    for (const [who, email] of [
      ["buyer owner", w.buyer.members.owner.email],
      ["supplier finance", w.supplier.members.finance.email],
    ] as const) {
      const p = await newPage(browser);
      await userPage(p, email);
      await check(who, p);
      await p.context().close();
    }
    expect(failures).toEqual([]);
    expect((await db.settlement.findUniqueOrThrow({ where: { id: s.id } })).status).toBe(
      "scheduled",
    );
  });
});
