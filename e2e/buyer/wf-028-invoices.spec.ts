// WF-028 Invoices & Payment Receipts `/buyer/invoices` (T5-20; F-FIN-01; INV-05, INV-06; BR-FIN-08/09/11; scope §1:
// invoice status B-98 approved (FF_INVOICE_STATUS on: Unpaid / Partially Paid / Paid / Overdue from the order payment);
// payment receipts B-19 approved (FF_PAYMENT_RECEIPTS on: the receipts panel, empty for a new company), title
// "Invoices"). Covers: the supplier invoices of the buyer company's orders (number, INV id, type, order link, supplier,
// issue date, amount, invoice status), the type filter and search with the no-match state and Clear Filters,
// the authorised PDF download (INV-06 302 → the uploaded file); Owner, Manager and Viewer (`buyer.finance.view`) see
// it; another company's invoices are never listed and their PDF is 404; supplier and staff accounts are not buyers
// (403); a buyer with no invoices sees the empty state; spec 10 loading and error with Try Again. Every fixture is new
// and fictional (e2e/admin/finance-fixtures.ts); the invoices are recorded through the real INV-04 with a real upload.
import { expect, test, type Browser } from "@playwright/test";
import { NEEDS_STAFF_FIXTURE, REMOTE } from "../remote";
import {
  api,
  apiRecordInvoice,
  checkPage,
  finOrder,
  finPayment,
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
  type FinWorld,
} from "../admin/finance-fixtures";

test.beforeEach(() => {
  test.skip(REMOTE, NEEDS_STAFF_FIXTURE);
});

const PATH = "/buyer/invoices";

/** Two orders of the world with a proforma and a commercial invoice (real PDFs, recorded by Finance). */
async function books(w: FinWorld, browser: Browser) {
  const o1 = await finOrder(w, "in_transit", { totalMinor: 640_000n });
  await finPayment(o1.id, "received", { amount: 640_000n, receivedAt: new Date() });
  const o2 = await finOrder(w, "completed", { totalMinor: 1_250_000n });
  await finPayment(o2.id, "cleared", { amount: 1_250_000n, receivedAt: new Date() });
  const staff = await newPage(browser);
  await staffPage(staff, ["finance"]);
  const pi = `PI-${w.tok.slice(0, 8).toUpperCase()}`;
  const ci = `CI-${w.tok.slice(0, 8).toUpperCase()}`;
  const piId = await apiRecordInvoice(staff, {
    orderId: o1.publicId,
    number: pi,
    amountMinor: 640_000,
    type: "proforma",
  });
  const ciId = await apiRecordInvoice(staff, {
    orderId: o2.publicId,
    number: ci,
    amountMinor: 1_250_000,
  });
  await staff.context().close();
  return { o1, o2, pi, ci, piId, ciId };
}

test.describe("@WF-028 buyer invoices", () => {
  test("@WF-028 Owner: invoices of the company's orders, filter and search, PDF download; receipts panel empty (B-19 approved, FF_PAYMENT_RECEIPTS)", async ({
    page,
    browser,
  }) => {
    test.setTimeout(240_000);
    const w = await finWorld();
    const b = await books(w, browser);
    await userPage(page, w.buyer.members.owner.email);
    await open(page, PATH);
    await expect(page).toHaveTitle("Invoices | Tenzen.shop");
    await expect(page.getByRole("heading", { level: 1, name: "Invoices" })).toBeVisible();
    // FF_PAYMENT_RECEIPTS on (B-19 approved D-31, BR-FIN-09): the receipts panel (INV-09); this new company has none yet
    // (the upload and Download Receipt journey is in wf-026-028-d31-finance.spec.ts).
    const receipts = page.getByTestId("buyer-receipts");
    await expect(receipts.getByRole("heading", { level: 2, name: "Payment receipts", exact: true })).toBeVisible();
    await expect(receipts).toContainText("No payment receipts yet");
    const list = page.getByTestId("buyer-invoices");
    for (const t of [
      b.pi,
      b.ci,
      b.piId,
      b.ciId,
      "Proforma invoice",
      "Commercial invoice",
      "$6,400.00",
      "$12,500.00",
    ])
      await expect(list).toContainText(t);
    await expect(list).toContainText(w.supplier.name);
    // FF_INVOICE_STATUS (B-98 approved): each invoice carries its BR-FIN-23 status, derived from the order payment
    // (both orders' payments were received in full → Paid), instead of the "Order payment" status.
    await expect(list).toContainText("Paid");
    await expect(list).not.toContainText("Order payment");
    await expect(list).not.toContainText(/Unpaid|Partially Paid|Overdue/);
    const listed = await api(page, "GET", "/api/v1/buyer/invoices?limit=100");
    expect(listed.status).toBe(200);
    const statuses = Object.fromEntries(
      (listed.body as { items: { id: string; status: string | null }[] }).items.map((i) => [i.id, i.status]),
    );
    expect(statuses).toEqual({ [b.piId]: "paid", [b.ciId]: "paid" });
    await expect(list.getByRole("link", { name: b.o2.publicId }).first()).toHaveAttribute(
      "href",
      `/buyer/orders/${b.o2.publicId}`,
    );
    await expect(shown(page.getByTestId(`pdf-${b.ciId}`))).toHaveAttribute(
      "href",
      `/api/v1/buyer/invoices/${b.ciId}/pdf`,
    );
    await checkPage(page, "buyer invoices");

    // INV-06: 302 → the uploaded PDF.
    const head = await page.request.get(`/api/v1/buyer/invoices/${b.ciId}/pdf`, {
      maxRedirects: 0,
    });
    expect(head.status()).toBe(302);
    const pdf = await page.request.get(`/api/v1/buyer/invoices/${b.ciId}/pdf`);
    expect(pdf.status()).toBe(200);
    expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");

    // Type filter, search, no match → Clear Filters.
    await pickOption(page, "Type", "Proforma invoice");
    await loaded(page);
    await expect(list).toContainText(b.pi);
    await expect(list).not.toContainText(b.ci);
    await pickOption(page, "Type", "Any type");
    await page.getByTestId("invoice-search").fill(b.o2.publicId);
    await page.getByTestId("invoice-search-submit").click();
    await loaded(page);
    await expect(list).toContainText(b.ci);
    await expect(list).not.toContainText(b.pi);
    await page.getByTestId("invoice-search").fill("zzqqxxnomatch");
    await page.getByTestId("invoice-search-submit").click();
    await expect(list).toContainText("No invoices match");
    await checkPage(page, "no match");
    await shown(page.getByTestId("clear-filters")).click();
    await expect(list).toContainText(b.pi);
    await expect(list).toContainText(b.ci);
  });

  test("@WF-028 Manager and Viewer see the invoices; another company's invoices are never listed (PDF 404)", async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const w = await finWorld();
    const other = await finWorld();
    const b = await books(w, browser);
    const ob = await books(other, browser);
    for (const role of ["manager", "viewer"] as const) {
      const page = await newPage(browser);
      await userPage(page, w.buyer.members[role].email);
      await open(page, PATH);
      const list = page.getByTestId("buyer-invoices");
      await expect(list, role).toContainText(b.ci);
      await expect(list, role).not.toContainText(ob.ci);
      await expect(page.getByTestId("permission-denied")).toHaveCount(0);
      const r = await api(page, "GET", "/api/v1/buyer/invoices?limit=100");
      expect(r.status).toBe(200);
      const ids = (r.body as { items: { id: string }[] }).items.map((i) => i.id);
      expect(ids).toEqual(expect.arrayContaining([b.piId, b.ciId]));
      expect(ids).not.toContain(ob.ciId);
      expect((await api(page, "GET", `/api/v1/buyer/invoices/${ob.ciId}/pdf`)).status).toBe(404);
      expect(
        (await api(page, "GET", `/api/v1/buyer/invoices?orderId=${ob.o2.publicId}`)).body,
      ).toMatchObject({ items: [] });
      if (role === "viewer") await checkPage(page, "viewer");
      await page.context().close();
    }
  });

  test("@WF-028 supplier and staff accounts are not buyers: the page shows no invoices and INV-05 is 403", async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const w = await finWorld();
    const b = await books(w, browser);
    for (const who of ["supplier owner", "finance staff"] as const) {
      const page = await newPage(browser);
      if (who === "supplier owner") await userPage(page, w.supplier.members.owner.email);
      else await staffPage(page, ["finance"]);
      await page.goto(PATH);
      await ready(page);
      await expect(page.getByTestId("buyer-invoices"), who).toHaveCount(0);
      await expect(page.getByText(b.ci), who).toHaveCount(0);
      expect((await api(page, "GET", "/api/v1/buyer/invoices")).status, who).toBe(403);
      expect((await api(page, "GET", `/api/v1/buyer/invoices/${b.ciId}/pdf`)).status, who).toBe(
        403,
      );
      await page.context().close();
    }
  });

  test("@WF-028 empty state for a buyer without invoices; spec 10 loading → error → Try Again", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const w = await finWorld();
    await userPage(page, w.buyer.members.owner.email);
    await open(page, PATH);
    await expect(page.getByTestId("buyer-invoices")).toContainText("No invoices yet");
    await expect(page.getByTestId("buyer-invoices")).toContainText(
      "Supplier invoices for your orders appear here once Tenzen Finance records them.",
    );
    await checkPage(page, "empty");
    const release = await holdThenFail(page, /\/api\/v1\/buyer\/invoices\?/, "req_t520_028");
    await page.goto(PATH);
    await ready(page);
    await expect(page.getByTestId("page-loading").first()).toBeVisible();
    release();
    const err = page.getByTestId("load-error");
    await expect(err).toContainText("We couldn't load Invoices");
    await expect(err).toContainText("req_t520_028");
    await checkPage(page, "error");
    await err.getByRole("button", { name: "Try Again" }).click();
    await loaded(page);
    await expect(page.getByTestId("buyer-invoices")).toContainText("No invoices yet");
  });
});
