// WF-053 Finance & Settlements `/supplier/finance` (+ `/settlements`, `/settlements/:id`, `/invoices`) and WF-054
// Payment History `/supplier/finance/payouts` (T5-20; 05 §12; SFIN-01…04, INV-07, INV-08; BR-FIN-11, BR-FIN-14,
// BR-FIN-20; D-03: tracking only, no payout request; B-17 fee hidden; B-18 no ledger; FF_EXTRA_EXPORTS off → no
// export). Covers: the four tiles with their counts and per-currency totals, the clearance explainer, the bank account
// "•••• 4417", order payments with the status filter and search, recent settlements, the settlement record, the payment
// history page, the invoices page with the authorised PDF download; Owner, Manager and Finance see it, Sales, Logistics
// and Viewer get "Finance is restricted" on every page and 403 on the API; another company's settlement and invoice are
// not found (404); a supplier with no payments sees the empty states; spec 10 loading and error with Try Again. Every
// fixture is new and fictional (e2e/admin/finance-fixtures.ts).
import { expect, test, type Browser, type Page } from "@playwright/test";
import { NEEDS_STAFF_FIXTURE, REMOTE } from "../remote";
import { flagEnabled } from "../shell/helpers";
import {
  api,
  apiRecordInvoice,
  checkPage,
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
  type FinWorld,
} from "../admin/finance-fixtures";

test.beforeEach(() => {
  test.skip(REMOTE, NEEDS_STAFF_FIXTURE);
});

const FIN = "/supplier/finance";

/** The supplier world of WF-053: one payment per state, a paid and a failed settlement, an invoice with its PDF. */
async function supplierBooks(w: FinWorld, browser: Browser) {
  const pcO = await finOrder(w, "delivered", { totalMinor: 1_000_000n });
  const pc = await finPayment(pcO.id, "pending_clearance", { amount: 1_000_000n });
  const dhO = await finOrder(w, "delivered", { totalMinor: 200_000n, hasOpenDispute: true });
  const dh = await finPayment(dhO.id, "on_hold", {
    amount: 200_000n,
    hold: { source: "dispute", from: "pending_clearance" },
  });
  const clO = await finOrder(w, "completed", { totalMinor: 300_000n });
  const cl = await finPayment(clO.id, "cleared", { amount: 300_000n });
  const stO = await finOrder(w, "completed", { totalMinor: 500_000n });
  const st = await finPayment(stO.id, "cleared", { amount: 500_000n });
  const paid = await finSettlement(w, [{ id: st.id, orderId: stO.id, amountMinor: 500_000n }], {
    status: "paid",
  });
  const awO = await finOrder(w, "processing", { totalMinor: 100_000n });
  const aw = await finPayment(awO.id, "awaiting", { amount: 100_000n, eligibleAt: null });
  const staff = await newPage(browser);
  await staffPage(staff, ["finance"]);
  const number = `CI-${w.tok.slice(0, 8).toUpperCase()}`;
  const invoiceId = await apiRecordInvoice(staff, {
    orderId: clO.publicId,
    number,
    amountMinor: 300_000,
  });
  await staff.context().close();
  return { pcO, pc, dhO, dh, clO, cl, stO, st, paid, awO, aw, invoiceId, number };
}

/** A KPI tile by its label (a direct child of the "Finance summary" list, linked or not). */
const tile = (page: Page, label: string) =>
  page
    .getByRole("list", { name: "Finance summary" })
    .locator(":scope > *")
    .filter({ hasText: label });

async function asRole(browser: Browser, email: string) {
  const p = await newPage(browser);
  await userPage(p, email);
  return p;
}

test.describe("@WF-053 @WF-054 supplier finance", () => {
  test("@WF-053 Owner: tiles, explainer, bank last 4, payments (filter, search), recent settlements; no payout request or export", async ({
    page,
    browser,
  }) => {
    test.setTimeout(240_000);
    const w = await finWorld();
    const b = await supplierBooks(w, browser);
    await userPage(page, w.supplier.members.owner.email);
    await open(page, FIN);
    await expect(
      page.getByRole("heading", { level: 1, name: "Finance & Settlements" }),
    ).toBeVisible();
    await expect(page).toHaveTitle(/Finance & Settlements/);
    const nav = page.getByTestId("supplier-finance-nav");
    await expect(nav.getByRole("link", { name: "Overview" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    for (const [name, href] of [
      ["Settlements", "/supplier/finance/settlements"],
      ["Payment History", "/supplier/finance/payouts"],
      ["Invoices", "/supplier/finance/invoices"],
    ] as const)
      await expect(nav.getByRole("link", { name })).toHaveAttribute("href", href);
    const fin = page.getByTestId("supplier-finance");
    await expect(fin).toContainText(
      "Tenzen records clearance 3 days after the buyer confirms delivery",
    );
    await expect(fin).toContainText("an open dispute holds clearance");
    await expect(page.getByTestId("finance-masked")).toHaveCount(0);

    // Tiles (SFIN-01): Pending clearance includes the dispute-held one; per-currency totals, never "hidden".
    const tiles = page.getByRole("list", { name: "Finance summary" });
    await expect(tiles.getByRole("link", { name: /^Pending clearance/ })).toHaveAttribute(
      "href",
      "/supplier/finance?status=pending_clearance",
    );
    await expect(
      tiles.getByRole("link", { name: /^Pending clearance/ }).getByTestId("kpi-value"),
    ).toHaveText("2");
    await expect(tiles.getByRole("link", { name: /^Pending clearance/ })).toContainText(
      "$12,000.00",
    );
    await expect(tile(page, "Cleared (30 days)").getByTestId("kpi-value")).toHaveText("2");
    await expect(tile(page, "Cleared (30 days)")).toContainText("$8,000.00");
    await expect(
      tiles.getByRole("link", { name: /^Settled this year/ }).getByTestId("kpi-value"),
    ).toHaveText("1");
    await expect(tiles.getByRole("link", { name: /^Settled this year/ })).toContainText(
      "$5,000.00",
    );
    await expect(tile(page, "Exceptions").getByTestId("kpi-value")).toHaveText("1");
    await expect(tile(page, "Exceptions")).toContainText("$2,000.00");
    await expect(page.getByTestId("supplier-bank")).toContainText("•••• 4417");
    // D-03 / BR-FIN-17 rejected: nothing to request; SFIN-05 export only while FF_EXTRA_EXPORTS is on (the Owner holds
    // supplier.finance.manage); B-18: no ledger.
    await expect(page.getByRole("button", { name: /Request Payout|Withdraw/ })).toHaveCount(0);
    await expect(page.getByTestId("supplier-finance-export")).toHaveCount((await flagEnabled(page, "FF_EXTRA_EXPORTS")) ? 1 : 0);
    await expect(fin).not.toContainText(/Available balance|Running balance/);
    await checkPage(page, "supplier finance");

    // Order payments (SFIN-02): every order of this supplier, filter by status, search by ORD id.
    const payments = page.getByTestId("supplier-payments");
    for (const o of [b.pcO, b.dhO, b.clO, b.stO, b.awO])
      await expect(payments.getByRole("link", { name: o.publicId }).first()).toBeAttached();
    await expect(payments.getByRole("link", { name: b.paid.publicId }).first()).toHaveAttribute(
      "href",
      `/supplier/finance/settlements/${b.paid.publicId}`,
    );
    await pickOption(page, "Status", "Pending clearance");
    await loaded(page);
    await expect(payments.getByRole("link", { name: b.pcO.publicId }).first()).toBeAttached();
    await expect(payments.getByRole("link", { name: b.clO.publicId })).toHaveCount(0);
    await pickOption(page, "Status", "On hold");
    await expect(payments.getByRole("link", { name: b.dhO.publicId }).first()).toBeAttached();
    await expect(payments.getByRole("link", { name: b.pcO.publicId })).toHaveCount(0);
    await pickOption(page, "Status", "Refunded");
    await expect(payments).toContainText("No payments match");
    await pickOption(page, "Status", "Any status");
    await page.getByTestId("supplier-payment-search").fill(b.awO.publicId);
    await payments.getByRole("button", { name: "Search" }).click();
    await expect(payments.getByRole("link", { name: b.awO.publicId }).first()).toBeAttached();
    await expect(payments.getByRole("link", { name: b.pcO.publicId })).toHaveCount(0);

    // The Pending clearance tile opens the list filtered.
    await tiles.getByRole("link", { name: /^Pending clearance/ }).click();
    await expect(page).toHaveURL(/\/supplier\/finance\?status=pending_clearance$/);
    await loaded(page);
    await expect(page.getByRole("combobox", { name: "Status" })).toContainText("Pending clearance");

    // Recent settlements → the settlement record.
    const recent = page.getByTestId("supplier-recent-settlements");
    await expect(recent).toContainText(b.paid.publicId);
    await recent
      .getByRole("link", { name: `View ${b.paid.publicId}` })
      .first()
      .click();
    await expect(page).toHaveURL(new RegExp(`/supplier/finance/settlements/${b.paid.publicId}$`));
    await loaded(page);
    const d = page.getByTestId("supplier-settlement-detail");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(b.paid.publicId);
    await expect(d).toContainText("The payout was sent to your bank.");
    await expect(page.getByTestId("supplier-settlement-gross")).toContainText("$5,000.00");
    await expect(page.getByTestId("supplier-settlement-net")).toContainText("$5,000.00");
    await expect(d).toContainText("•••• 4417");
    await expect(d).toContainText(`BEFTN-${w.tok.slice(0, 8).toUpperCase()}`);
    await expect(d.getByRole("link", { name: b.stO.publicId }).first()).toHaveAttribute(
      "href",
      `/supplier/orders/${b.stO.publicId}`,
    );
    // FF_PLATFORM_FEE on (B-17 approved D-31, BR-FIN-07): the fee line shows, 0 % in V1, so gross equals net.
    const fees = d.locator("dl > div").filter({ has: page.locator("dt", { hasText: /^Fees$/ }) });
    await expect(fees.locator("dd")).toHaveText("$0.00");
    await checkPage(page, "supplier settlement");
  });

  test("@WF-054 @WF-053 Payment History (tracking only), settlements list with status filter, invoices with the PDF", async ({
    page,
    browser,
  }) => {
    test.setTimeout(240_000);
    const w = await finWorld();
    const b = await supplierBooks(w, browser);
    const c2O = await finOrder(w, "completed", { totalMinor: 250_000n });
    const c2 = await finPayment(c2O.id, "cleared", { amount: 250_000n });
    const failed = await finSettlement(w, [{ id: c2.id, orderId: c2O.id, amountMinor: 250_000n }], {
      status: "failed",
    });
    await userPage(page, w.supplier.members.finance.email);

    await open(page, `${FIN}/payouts`);
    await expect(page.getByRole("heading", { level: 1, name: "Payment History" })).toBeVisible();
    await expect(
      page.getByTestId("supplier-finance-nav").getByRole("link", { name: "Payment History" }),
    ).toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId("supplier-payouts")).toContainText("No payout requests needed");
    await expect(page.getByRole("button", { name: /Request Payout/ })).toHaveCount(0);
    await expect(page.getByTestId("supplier-payouts")).not.toContainText("Available balance");
    const history = page.getByTestId("supplier-payment-history");
    // Cleared and settled payments only (SFIN-02 cleared, settled, refunded).
    for (const o of [b.clO, b.stO, c2O])
      await expect(history.getByRole("link", { name: o.publicId }).first()).toBeAttached();
    for (const o of [b.pcO, b.awO, b.dhO])
      await expect(history.getByRole("link", { name: o.publicId })).toHaveCount(0);
    const settlements = page.getByTestId("supplier-settlements");
    await expect(
      settlements.getByTestId(`settlement-link-${b.paid.publicId}`).first(),
    ).toBeAttached();
    await expect(
      settlements.getByTestId(`settlement-link-${failed.publicId}`).first(),
    ).toBeAttached();
    await checkPage(page, "payment history");

    await open(page, `${FIN}/settlements`);
    await expect(page.getByRole("heading", { level: 1, name: "Settlements" })).toBeVisible();
    await pickOption(page, "Status", "Failed");
    await loaded(page);
    await expect(page.getByTestId(`settlement-link-${failed.publicId}`).first()).toBeAttached();
    await expect(page.getByTestId(`settlement-link-${b.paid.publicId}`)).toHaveCount(0);
    await pickOption(page, "Status", "Scheduled");
    await expect(page.getByTestId("supplier-settlements")).toContainText(
      "No settlements with this status",
    );
    await checkPage(page, "settlements empty filter");
    await open(page, `${FIN}/settlements/${failed.publicId}`);
    await expect(page.getByTestId("supplier-settlement-detail")).toContainText(
      "The payout didn't go through.",
    );
    await expect(page.getByTestId("supplier-settlement-detail")).toContainText("Failed on");

    // Invoices (INV-07) and the authorised PDF (INV-08).
    await open(page, `${FIN}/invoices`);
    await expect(page.getByRole("heading", { level: 1, name: "Invoices" })).toBeVisible();
    const list = page.getByTestId("supplier-invoices");
    await expect(list).toContainText(b.number);
    await expect(list).toContainText(b.invoiceId);
    await expect(list).toContainText("Commercial invoice");
    await expect(list).toContainText("$3,000.00");
    await expect(list.getByRole("link", { name: b.clO.publicId }).first()).toHaveAttribute(
      "href",
      `/supplier/orders/${b.clO.publicId}`,
    );
    await expect(shown(page.getByTestId(`pdf-${b.invoiceId}`))).toHaveAttribute(
      "href",
      `/api/v1/supplier/invoices/${b.invoiceId}/pdf`,
    );
    const pdf = await page.request.get(`/api/v1/supplier/invoices/${b.invoiceId}/pdf`);
    expect(pdf.status()).toBe(200);
    expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
    await page.getByTestId("invoice-search").fill("zzqqxxnomatch");
    await page.getByTestId("invoice-search-submit").click();
    await expect(list).toContainText("No invoices match");
    await shown(page.getByTestId("clear-filters")).click();
    await expect(list).toContainText(b.number);
    await checkPage(page, "supplier invoices");
  });

  test("@WF-053 @WF-054 Manager and Finance see Finance; Sales, Logistics and Viewer are restricted (UI and API 403)", async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    const w = await finWorld();
    const o = await finOrder(w, "completed");
    const p = await finPayment(o.id, "cleared");
    const s = await finSettlement(w, [{ id: p.id, orderId: o.id, amountMinor: p.amountMinor }], {
      status: "paid",
    });
    const inv = await finInvoice(o.id, { fileOwnerId: w.buyer.members.owner.id });
    const pages = [
      FIN,
      `${FIN}/payouts`,
      `${FIN}/settlements`,
      `${FIN}/settlements/${s.publicId}`,
      `${FIN}/invoices`,
    ];
    const failures: string[] = [];
    for (const role of ["manager", "finance"] as const) {
      const page = await asRole(browser, w.supplier.members[role].email);
      await open(page, FIN);
      if ((await page.getByTestId("supplier-finance").count()) !== 1)
        failures.push(`${role}: no finance screen`);
      if ((await page.getByTestId("permission-denied").count()) !== 0)
        failures.push(`${role}: denied`);
      if ((await api(page, "GET", "/api/v1/supplier/finance/summary")).status !== 200)
        failures.push(`${role}: SFIN-01`);
      await page.context().close();
    }
    for (const role of ["sales", "logistics", "viewer"] as const) {
      const page = await asRole(browser, w.supplier.members[role].email);
      for (const path of pages) {
        await page.goto(path);
        await ready(page);
        const denied = page.getByTestId("permission-denied");
        if ((await denied.count()) < 1) failures.push(`${role} ${path}: not restricted`);
        else if (
          !(await denied.first().innerText()).includes("Finance is restricted for your role")
        )
          failures.push(`${role} ${path}: wrong copy`);
        for (const t of [
          "supplier-finance",
          "supplier-payouts",
          "supplier-settlement-detail",
          "supplier-invoices",
        ])
          if ((await page.getByTestId(t).count()) > 0)
            failures.push(`${role} ${path}: ${t} rendered`);
      }
      if (role === "viewer") await checkPage(page, "restricted");
      for (const path of [
        "/api/v1/supplier/finance/summary",
        "/api/v1/supplier/finance/payments",
        "/api/v1/supplier/finance/settlements",
        `/api/v1/supplier/finance/settlements/${s.publicId}`,
        "/api/v1/supplier/invoices",
        `/api/v1/supplier/invoices/${inv.publicId}/pdf`,
      ]) {
        const r = await api(page, "GET", path);
        if (r.status !== 403) failures.push(`${role} GET ${path}: ${r.status}`);
      }
      await page.context().close();
    }
    expect(failures).toEqual([]);
  });

  test("@WF-053 another company's settlement and invoice are not found; buyers and staff are not suppliers", async ({
    page,
    browser,
  }) => {
    test.setTimeout(180_000);
    const mine = await finWorld();
    const other = await finWorld();
    const o = await finOrder(other, "completed");
    const p = await finPayment(o.id, "cleared");
    const s = await finSettlement(
      other,
      [{ id: p.id, orderId: o.id, amountMinor: p.amountMinor }],
      { status: "paid" },
    );
    const inv = await finInvoice(o.id, { fileOwnerId: other.buyer.members.owner.id });
    await userPage(page, mine.supplier.members.owner.email);
    await open(page, `${FIN}/settlements/${s.publicId}`);
    await expect(page.getByTestId("not-found")).toContainText("We couldn't find this settlement");
    await expect(
      page.getByTestId("not-found").getByRole("link", { name: "Back to Settlements" }),
    ).toHaveAttribute("href", "/supplier/finance/settlements");
    await expect(page.getByTestId("supplier-settlement-detail")).toHaveCount(0);
    await checkPage(page, "settlement not found");
    expect(
      (await api(page, "GET", `/api/v1/supplier/finance/settlements/${s.publicId}`)).status,
    ).toBe(404);
    expect((await api(page, "GET", `/api/v1/supplier/invoices/${inv.publicId}/pdf`)).status).toBe(
      404,
    );
    const list = await api(page, "GET", "/api/v1/supplier/invoices");
    expect((list.body as { items: { id: string }[] }).items.map((i) => i.id)).not.toContain(
      inv.publicId,
    );
    const pays = await api(page, "GET", "/api/v1/supplier/finance/payments");
    expect(
      (pays.body as { items: { order: { id: string } }[] }).items.map((i) => i.order.id),
    ).not.toContain(o.publicId);

    // A buyer Owner and a Finance staff member hit the supplier API: 403 (not a supplier member).
    for (const who of ["buyer", "staff"] as const) {
      const q = await newPage(browser);
      if (who === "buyer") await userPage(q, mine.buyer.members.owner.email);
      else await staffPage(q, ["finance"]);
      const r = await api(q, "GET", "/api/v1/supplier/finance/summary");
      expect(r.status, who).toBe(403);
      await q.context().close();
    }
  });

  test("@WF-053 @WF-054 empty states for a new supplier; spec 10 loading → error → Try Again", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const w = await finWorld({ bank: false });
    await userPage(page, w.supplier.members.owner.email);
    await open(page, FIN);
    await expect(page.getByTestId("supplier-payments")).toContainText("No order payments yet");
    await expect(page.getByTestId("supplier-recent-settlements")).toContainText(
      "No settlements yet",
    );
    await expect(page.getByTestId("supplier-bank")).toContainText("Not on file");
    await expect(
      page
        .getByTestId("supplier-bank")
        .getByRole("link", { name: "Add it in your company profile" }),
    ).toHaveAttribute("href", "/supplier/company");
    for (const label of [
      "Pending clearance",
      "Cleared (30 days)",
      "Settled this year",
      "Exceptions",
    ])
      await expect(tile(page, label).getByTestId("kpi-value")).toHaveText("0");
    await checkPage(page, "empty finance");
    await open(page, `${FIN}/payouts`);
    await expect(page.getByTestId("supplier-payment-history")).toContainText(
      "No cleared payments yet",
    );
    await expect(page.getByTestId("supplier-settlements")).toContainText("No settlements yet");
    await open(page, `${FIN}/invoices`);
    await expect(page.getByTestId("supplier-invoices")).toContainText("No invoices yet");
    await checkPage(page, "empty invoices");

    const release = await holdThenFail(
      page,
      /\/api\/v1\/supplier\/finance\/summary/,
      "req_t520_053",
    );
    await page.goto(FIN);
    await ready(page);
    await expect(page.getByTestId("page-loading").first()).toBeVisible();
    release();
    const err = page.getByTestId("load-error");
    await expect(err).toContainText("We couldn't load Finance");
    await expect(err).toContainText("req_t520_053");
    await checkPage(page, "finance error");
    await err.getByRole("button", { name: "Try Again" }).click();
    await loaded(page);
    await expect(page.getByTestId("supplier-payments")).toBeVisible();
    await page.unrouteAll({ behavior: "wait" });

    const releaseList = await holdThenFail(
      page,
      /\/api\/v1\/supplier\/finance\/settlements\?/,
      "req_t520_054",
    );
    await page.goto(`${FIN}/payouts`);
    await ready(page);
    releaseList();
    await expect(page.getByTestId("supplier-settlements").getByTestId("load-error")).toContainText(
      "req_t520_054",
    );
    await page
      .getByTestId("supplier-settlements")
      .getByRole("button", { name: "Try Again" })
      .click();
    await expect(page.getByTestId("supplier-settlements")).toContainText("No settlements yet");
  });
});
