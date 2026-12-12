// T3-35: journey J2 (spec 08 §A Flow 2; docs/WORKFLOWS.md J2 steps 1-8) end to end through the real UI, plus
// CRON-02/03 with a controllable clock:
//   the buyer creates an RFQ in the wizard (/buyer/rfqs/new, WF-014/WF-015) and submits it → two Verified suppliers in
//   the RFQ's category find it in /supplier/rfqs (WF-046) and quote through the composer (WF-047) → the buyer
//   shortlists one and compares both (/buyer/rfqs/:id/compare, WF-017/WF-018) → requests a revision from supplier A →
//   A revises (Revise Quotation, WF-047/WF-048) → the buyer accepts A's revised quotation (WF-118 confirm) → B is Not
//   Selected → the RFQ is Awarded and an order is created in Pending Supplier Acceptance. As CTO D2 asks, the order is
//   asserted in the database (status, buyer and supplier company, quotation link, totals in minor units equal to the
//   accepted revision, acceptance deadline accept + 5 days, ship_to empty with FF_ACCEPT_SHIP_TO off), with an audit
//   row for every state change and the in-app notifications; the UI shows "ORD-… · Pending Supplier Acceptance" as
//   plain text (no order link until M4).
// Every fixture is new and fictional (a buyer company, two Verified Jute Bags suppliers, the RFQ); seed RFQs
// (RFQ-8821, RFQ-8822) are never touched. Pages are reached by URL, not by nav links (the M3 switch only adds
// entry points, ADR-007 §8).
// Local and remote (T6-16, ./trade.ts): the buyer company and suppliers come from the test-support API (TSUP-03
// trade_buyer / trade_supplier) when TEST_SUPPORT_SECRET is set, the run's database otherwise. The RFQ, quotations and
// order are created through the real UI / API and checked through the product API (RFQ-05, BQT-02, SQT-03, ORD-05/06),
// the order's creator through its AUD-01 `order.created` row, audit rows through AUD-01, notices through NTF-01.
import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { db, isolateClient } from "../auth/helpers";
import { releaseStaffFixtures } from "../auth/staff-api";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "../design-system/helpers";
import { pickOption } from "../supplier/helpers";
import { rolePage } from "./harness";
import { quotationIdOf, signInOn, token } from "./m3-helpers";
import {
  DAY,
  JUTE_BAGS,
  NEEDS_TRADE_HARNESS,
  TRADE_RUNNABLE,
  VIA_TSUP,
  age,
  apiAs,
  auditActions,
  auditRows,
  cron,
  cronDenied,
  getJson,
  notices,
  releaseTrade,
  staffApi,
  tradeWorld,
} from "./trade";

const WIDTHS = ["chromium-375", "chromium-1280"];

test.beforeEach(() => test.skip(!TRADE_RUNNABLE, NEEDS_TRADE_HARNESS));
// Trade namespaces first (their rows reference the staff fixtures), then the staff namespaces.
test.afterEach(releaseTrade);
test.afterAll(releaseStaffFixtures);

/** CAT-02: the seeded Jute Bags category and its parent (public). */
async function jutebags(api: APIRequestContext) {
  const c = await getJson<{ id: string; name: string; path: { id: string; name: string }[] }>(
    api,
    `/api/v1/categories/${JUTE_BAGS}`,
  );
  return { top: c.path[0]!, sub: { id: c.id, name: c.name } };
}

/** RFQ-05 (buyer). */
type Rfq = {
  id: string;
  status: string;
  category: { id: string };
  deadline: string | null;
  publishedAt: string | null;
  awardedQuotationId: string | null;
};
/** BQT-02 (buyer). */
type BuyerQuotation = {
  id: string;
  status: string;
  version: number;
  quantity: number | null;
  unitPrice: { amountMinor: number; currency: string } | null;
  total: { amountMinor: number; currency: string } | null;
  supplier: { id: string };
};

async function checkPage(page: Page) {
  await expectNoHorizontalOverflow(page);
  await expectNoAxeViolations(page);
}

const continueTo = (page: Page, label: string) =>
  page.getByRole("button", { name: `Continue to ${label}` }).click();

/** The compare table helpers (WF-018). */
const table = (page: Page) => page.getByTestId("quotation-compare");
const statusOf = (page: Page, qt: string) =>
  table(page).locator("thead th").filter({ hasText: qt }).locator("[data-status]");
const actionsOf = (page: Page, qt: string) => page.getByTestId(`compare-actions-${qt}`);

/** A supplier quotes on the RFQ: WF-046 feed (Matching) → Quote Now → WF-047 composer → Submit Quotation. */
async function quoteFromFeed(
  sup: Page,
  rfqId: string,
  tok: string,
  price: { unit: string; total: string },
  leadDays: string,
) {
  await sup.goto(`/supplier/rfqs?q=${tok}`);
  await expect(sup.getByRole("heading", { level: 1, name: "RFQ Marketplace" })).toBeVisible();
  const item = sup.locator(`li[data-rfq-id="${rfqId}"]`);
  await expect(item).toBeVisible();
  await expect(item).toContainText("Matches your categories");
  await expect(item).toContainText("Not responded");
  await checkPage(sup);
  await item.getByRole("link", { name: `Quote Now on ${rfqId}` }).click();
  await expect(sup).toHaveURL(new RegExp(`/supplier/quotations/new\\?rfq=${rfqId}$`));
  await expect(sup.getByRole("heading", { level: 1, name: "Quotation Composer" })).toBeVisible();
  await expect(sup.getByTestId("quotation-source-line")).toContainText(rfqId);
  await expect(sup.getByRole("textbox", { name: /^Quantity/ })).toHaveValue("2,000");
  await sup.getByRole("textbox", { name: /^Unit price/ }).fill(price.unit);
  await sup.getByRole("textbox", { name: /^Lead time/ }).fill(leadDays);
  await sup.getByRole("textbox", { name: /^Lead time/ }).press("Tab");
  await expect(sup.getByTestId("quotation-total")).toContainText(price.total);
  await checkPage(sup);
  await sup.getByTestId("quotation-submit").click();
  await expect(sup.getByTestId("quotation-flash")).toContainText("was submitted.", {
    timeout: 15_000,
  });
  const id = quotationIdOf(sup)!;
  expect(id).toMatch(/^QT-\d+$/);
  await expect(sup.getByTestId("quotation-view").getByTestId("quotation-status")).toContainText(
    "Submitted",
  );
  return id;
}

test.describe("@J2 M3 RFQ → quotations → revision → award → order", () => {
  test("@J2 @WF-014 @WF-015 @WF-046 @WF-047 @WF-016 @WF-017 @WF-018 @WF-048 @WF-118 buyer creates and publishes an RFQ → two Verified suppliers quote → compare → revision → revised → accept → other Not Selected → order Pending Supplier Acceptance (D2)", async ({
    page,
    browser,
  }, info) => {
    test.skip(!WIDTHS.includes(info.project.name), "journey runs at 375 and 1280 px");
    test.setTimeout(300_000);
    const tok = token();
    const w = await tradeWorld("j2", { suppliers: 2, withProduct: false, bankAccount: false });
    const buyer = w.b.owner;
    const [a, b] = w.suppliers as [(typeof w.suppliers)[0], (typeof w.suppliers)[0]];
    const buyerApi = await apiAs(buyer.email);
    const aApi = await apiAs(a.owner.email);
    const bApi = await apiAs(b.owner.email);
    // AUD-01 reads as a Super Admin.
    const reader = (await staffApi("super_admin", "j2-reader")).api;
    const rfqOf = (id: string) => getJson<Rfq>(buyerApi, `/api/v1/buyer/rfqs/${id}`);
    await isolateClient(page);
    await signInOn(page, buyer.email);

    // ---- 1. Buyer: RFQ wizard → Preview → Submit (WF-014 / WF-015, RFQ-01/02/03) -----------------------------------
    await page.goto("/buyer/rfqs/new");
    await expect(page.getByRole("heading", { level: 1, name: "Create RFQ" })).toBeVisible();
    await expect(page.getByTestId("rfq-form")).toBeVisible();
    const title = page.getByRole("textbox", { name: /^Product name/ });
    await title.fill(`${tok} laminated jute totes`);
    await title.press("Tab");
    await expect
      .poll(() => new URL(page.url()).searchParams.get("draft"), { timeout: 15_000 })
      .toMatch(/^RFQ-\d+$/);
    const rfqId = new URL(page.url()).searchParams.get("draft")!;
    const { top, sub } = await jutebags(buyerApi);
    const cat = page.getByRole("combobox", { name: /^Category/ });
    await cat.fill(sub.name);
    await page.getByRole("option", { name: `${top.name} › ${sub.name}`, exact: true }).click();
    const editor = page.getByRole("textbox", { name: /^Description and specifications/ });
    await editor.click();
    await page.keyboard.type(
      "Laminated jute totes, 40 x 35 x 15 cm, two-colour print (fictional).",
    );
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("rfq-save-state")).toContainText(/Saved ·/);
    await checkPage(page);

    await continueTo(page, "Quantity & price");
    await expect(page.getByTestId("rfq-step-2")).toBeVisible();
    await page.getByRole("textbox", { name: /^Quantity/ }).fill("2,000");
    await pickOption(page, /^Unit/, "Pieces");
    await page.getByRole("textbox", { name: /^Target unit price/ }).fill("1.50");
    await page.getByRole("textbox", { name: /^Target unit price/ }).press("Tab");
    await expect(page.getByTestId("rfq-estimate")).toContainText("$3,000.00");
    await continueTo(page, "Delivery & shipping");
    await expect(page.getByTestId("rfq-step-3")).toBeVisible();
    await page.getByRole("textbox", { name: /^Destination port or city/ }).fill("Rotterdam");
    await pickOption(page, /^Incoterm preference/, "FOB");
    await continueTo(page, "Payment & visibility");
    await expect(page.getByTestId("rfq-step-4")).toBeVisible();
    await expect(page.getByRole("radio", { name: /All verified suppliers/ })).toBeChecked();
    await page.getByRole("button", { name: "Review RFQ" }).click();
    const preview = page.getByTestId("rfq-preview");
    await expect(preview).toContainText("2,000 Pieces");
    await expect(preview).toContainText("Rotterdam");
    await expect(preview).toContainText("30 days after you submit");
    await checkPage(page);
    await page.getByRole("button", { name: "Submit RFQ" }).click();
    await expect(page.getByTestId("rfq-confirmation")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("heading", { level: 1, name: `${rfqId} is live.` })).toBeVisible();
    await expect(page.getByTestId("rfq-notified")).toHaveText(
      /^We've notified \d+ matching suppliers?\.$/,
    );
    await checkPage(page);

    const rfq = await rfqOf(rfqId);
    expect(rfq.status).toBe("published");
    expect(rfq.category.id).toBe(sub.id);
    expect(
      Math.round((new Date(rfq.deadline!).getTime() - new Date(rfq.publishedAt!).getTime()) / DAY),
    ).toBe(30);
    // Matching suppliers are notified (BR-NOT-15 / RFQ-03): both fixture suppliers' owners.
    for (const [s, api] of [
      [a, aApi],
      [b, bApi],
    ] as const) {
      expect(await notices(api, "rfq.matching", rfqId), `rfq.matching for ${s.companyId}`).toHaveLength(
        1,
      );
    }

    // ---- 2-3. Two Verified suppliers find it in /supplier/rfqs and quote through the composer (WF-046 / WF-047) ---
    const supA = await rolePage(browser);
    await signInOn(supA, a.owner.email);
    const qa = await quoteFromFeed(supA, rfqId, tok, { unit: "1.45", total: "$2,900.00" }, "30");
    const supB = await rolePage(browser);
    await signInOn(supB, b.owner.email);
    const qb = await quoteFromFeed(supB, rfqId, tok, { unit: "1.40", total: "$2,800.00" }, "35");
    await supB.context().close();
    expect((await rfqOf(rfqId)).status).toBe("quotes_received");

    // ---- 4. Buyer: the RFQ detail lists both; shortlist A (BQT-03 → RFQ Shortlisted) -------------------------------
    await page.goto(`/buyer/rfqs/${rfqId}`);
    await expect(page.getByTestId("rfq-detail")).toBeVisible();
    await expect(
      page.getByTestId("rfq-responses").getByRole("heading", { level: 2 }),
    ).toContainText("Supplier Responses (2)");
    const rowOf = (qt: string) => page.locator(`[data-testid="quotation-actions-${qt}"]:visible`);
    await rowOf(qa).getByTestId("quotation-menu").click();
    await page.getByRole("menuitem", { name: "Shortlist" }).click();
    await expect(page.getByTestId("rfq-notice")).toContainText(`Quotation ${qa} shortlisted`);
    await expect(page.getByTestId("rfq-status").locator("[data-status]")).toHaveAttribute(
      "data-status",
      "shortlisted",
    );
    await checkPage(page);

    // ---- 5. Compare both (WF-018) ----------------------------------------------------------------------------------
    for (const id of [qa, qb]) {
      await page
        .getByRole("checkbox", { name: new RegExp(`^Select ${id}\\b`) })
        .filter({ visible: true })
        .check();
    }
    await page.getByTestId("rfq-compare").click();
    await expect(page).toHaveURL(new RegExp(`/buyer/rfqs/${rfqId}/compare\\?`));
    await expect(page.getByRole("heading", { level: 1, name: "Compare Quotations" })).toBeVisible();
    await expect(table(page).locator("table")).toHaveAttribute("data-columns", "2");
    await expect(table(page).locator("thead th").filter({ hasText: qa })).toContainText("Verified");
    // B is cheaper (Lowest), A is faster.
    await expect(table(page).locator('[data-row="unit-price"] [data-best="Lowest"]')).toHaveCount(
      1,
    );
    await checkPage(page);

    // ---- 6. Request a revision from A (BQT-04 → Revision Requested) ------------------------------------------------
    await actionsOf(page, qa)
      .getByRole("button", { name: /Request Changes/ })
      .click();
    const rev = page.getByRole("dialog", { name: new RegExp(`Request a revision of ${qa}`) });
    await rev.getByTestId("revision-note").fill("Please match USD 1.35 per piece and 25 days.");
    await rev.getByTestId("revision-confirm").click();
    await expect(rev).toBeHidden();
    await expect(statusOf(page, qa)).toHaveAttribute("data-status", "revision_requested");

    // ---- 7. Supplier A revises (WF-048 → Revise → Submit Revision: v2 Revised) -------------------------------------
    await supA.goto("/supplier/quotations?tab=revision_requested");
    await supA
      .locator(`[data-testid="quotation-actions-${qa}"]:visible`)
      .getByRole("link", { name: "Revise" })
      .click();
    await expect(supA.getByTestId("quotation-revision-request")).toContainText("USD 1.35");
    await supA.getByTestId("quotation-revise").click();
    await expect(supA.getByRole("heading", { level: 1, name: "Revise Quotation" })).toBeVisible();
    await supA.getByRole("textbox", { name: /^Unit price/ }).fill("1.35");
    await supA.getByRole("textbox", { name: /^Lead time/ }).fill("25");
    await supA.getByRole("textbox", { name: /^Lead time/ }).press("Tab");
    await expect(supA.getByTestId("quotation-total")).toContainText("$2,700.00");
    await checkPage(supA);
    await supA.getByRole("button", { name: "Submit Revision" }).click();
    await expect(supA.getByTestId("quotation-flash")).toContainText(
      `Version 2 of ${qa} was sent.`,
      {
        timeout: 15_000,
      },
    );
    const view = supA.getByTestId("quotation-view");
    await expect(view.getByTestId("quotation-status")).toContainText("Revised");
    await expect(supA.getByTestId("quotation-version-diff")).toContainText(
      "Changes from version 1 to version 2",
    );
    await supA.context().close();

    // ---- 8. Buyer accepts A's revised quotation (BQT-06): B Not Selected, RFQ Awarded, order created ---------------
    await page.reload();
    await expect(statusOf(page, qa)).toHaveAttribute("data-status", "revised");
    await expect(table(page).locator('[data-row="unit-price"]')).toContainText("$1.35");
    await actionsOf(page, qa)
      .getByRole("button", { name: /Accept Quotation/ })
      .click();
    const acc = page.getByRole("alertdialog", { name: new RegExp(`Accept quotation ${qa}`) });
    await expect(acc).toContainText(a.name);
    await expect(acc).toContainText("Pending Supplier Acceptance");
    await expectNoAxeViolations(page);
    const before = Date.now();
    await acc.getByTestId("reason-dialog-confirm").click();
    await expect(acc).toBeHidden({ timeout: 15_000 });
    const after = Date.now();
    await expect(statusOf(page, qa)).toHaveAttribute("data-status", "accepted");
    await expect(statusOf(page, qb)).toHaveAttribute("data-status", "not_selected");
    for (const q of [qa, qb])
      await expect(actionsOf(page, q)).toContainText("No actions available");

    // ---- The order, asserted through the product API (CTO D2): BQT-02, ORD-05/06 as the buyer, AUD-01 ---------------
    const quotationOf = (id: string) =>
      getJson<BuyerQuotation>(buyerApi, `/api/v1/buyer/quotations/${id}`);
    const qA = await quotationOf(qa);
    const qB = await quotationOf(qb);
    expect(qA).toMatchObject({
      status: "accepted",
      version: 2,
      unitPrice: { amountMinor: 135, currency: "USD" },
      total: { amountMinor: 270_000, currency: "USD" },
      supplier: { id: a.companyId },
    });
    expect(qB).toMatchObject({ status: "not_selected", supplier: { id: b.companyId } });
    // ORD-05: the buyer company's orders from either quotation — exactly one, from A's.
    const orders = (
      await getJson<{ items: { id: string; source: { kind: string; quotationId?: string | null } }[] }>(
        buyerApi,
        "/api/v1/buyer/orders?limit=100",
      )
    ).items.filter((o) => o.source.kind === "quotation" && [qa, qb].includes(o.source.quotationId ?? ""));
    expect(orders).toHaveLength(1);
    expect(orders[0]!.source.quotationId).toBe(qa);
    // ORD-06 (served only for the caller's own buyer company).
    const order = await getJson<{
      id: string;
      status: string;
      supplier: { id: string };
      source: { kind: string; quotationId?: string | null };
      subtotal: { amountMinor: number; currency: string };
      shippingCost: { amountMinor: number; currency: string } | null;
      total: { amountMinor: number; currency: string };
      currency: string;
      incoterm: string | null;
      shipTo: unknown;
      acceptanceDeadline: string | null;
      lines: {
        quantity: number;
        unitPrice: { amountMinor: number };
        lineTotal: { amountMinor: number };
        specs: Record<string, unknown> | null;
      }[];
    }>(buyerApi, `/api/v1/buyer/orders/${orders[0]!.id}`);
    const orderId = order.id;
    expect(order).toMatchObject({
      status: "pending_supplier_acceptance",
      supplier: { id: a.companyId },
      source: { kind: "quotation", quotationId: qa },
      subtotal: { amountMinor: 270_000 },
      shippingCost: { amountMinor: 0 },
      total: qA.total,
      currency: "USD",
      incoterm: "FOB",
    });
    expect(orderId).toMatch(/^ORD-\d+$/);
    // FF_ACCEPT_SHIP_TO on (B-69 approved D-31, BR-ORD-32): the buyer company has no default ship-to address, so the
    // order snapshots the RFQ destination (the RFQ named a port and no country).
    expect(order.shipTo).toEqual({ source: "rfq_destination", country: null, port: "Rotterdam" });
    const deadline = new Date(order.acceptanceDeadline!).getTime();
    expect(deadline).toBeGreaterThanOrEqual(before + 5 * DAY - 5_000);
    expect(deadline).toBeLessThanOrEqual(after + 5 * DAY + 5_000);
    expect(order.lines).toHaveLength(1);
    expect(order.lines[0]).toMatchObject({
      quantity: 2000,
      unitPrice: { amountMinor: 135 },
      lineTotal: { amountMinor: 270_000 },
    });
    expect(order.lines[0]!.specs).toMatchObject({ quotationId: qa, quotationVersion: 2 });
    // The buyer created it (AUD-01: the `order.created` row's actor).
    const created = await auditRows(reader, { entityType: "Order", entityId: orderId, action: "order.created" });
    expect(created.map((r) => r.actorId)).toEqual([buyer.id]);
    const rfqAfter = await rfqOf(rfqId);
    expect(rfqAfter).toMatchObject({ status: "awarded", awardedQuotationId: qa });

    // The UI: the M4 switch shipped in T4-36 (ADR-007 §8 M4 amendment, CTO D11), so the order is a link to
    // its WF-026 page (it was plain text under D2), and it survives a reload.
    const text = `${orderId} · Pending Supplier Acceptance`;
    const orderHref = `/buyer/orders/${orderId}`;
    await expect(page.getByTestId("compare-notice")).toContainText(`Quotation ${qa} accepted.`);
    await expect(page.getByTestId("compare-order")).toHaveText(`Order ${text}`);
    await expect(page.getByTestId("compare-order-link")).toHaveAttribute("href", orderHref);
    await checkPage(page);
    await page.reload();
    await expect(page.getByTestId("compare-order")).toHaveText(`Order ${text}`);
    await page.goto(`/buyer/rfqs/${rfqId}`);
    await expect(page.getByTestId("rfq-status").locator("[data-status]")).toHaveAttribute(
      "data-status",
      "awarded",
    );
    await checkPage(page);

    // J2 step 9 (M4, WORKFLOWS J2): the order link on WF-017 opens the order (WF-026) in Pending Supplier Acceptance.
    await expect(page.getByTestId("rfq-order-link")).toHaveAttribute("href", orderHref);
    await page.getByTestId("rfq-order-link").click();
    await expect(page).toHaveURL(new RegExp(`${orderHref}$`));
    await expect(page.getByRole("heading", { level: 1 })).toContainText(orderId);
    await expect(page.getByTestId("order-status")).toContainText("Pending Supplier Acceptance");
    await checkPage(page);

    // ---- Audit rows: one per state change -----------------------------------------------------------------------
    const rfqAudit = await auditActions(reader, "Rfq", rfqId);
    for (const act of ["rfq.published", "rfq.quotes_received", "rfq.shortlisted", "rfq.awarded"])
      expect(rfqAudit, `RFQ audit ${act}`).toContain(act);
    expect(rfqAudit.indexOf("rfq.published")).toBeLessThan(rfqAudit.indexOf("rfq.quotes_received"));
    expect(rfqAudit.indexOf("rfq.quotes_received")).toBeLessThan(rfqAudit.indexOf("rfq.awarded"));
    const aAudit = await auditActions(reader, "Quotation", qa);
    for (const act of [
      "quotation.submitted",
      "quotation.revision_requested",
      "quotation.revised",
      "quotation.accepted",
    ])
      expect(aAudit, `QT-A audit ${act}`).toContain(act);
    expect(aAudit.indexOf("quotation.submitted")).toBeLessThan(
      aAudit.indexOf("quotation.revision_requested"),
    );
    expect(aAudit.indexOf("quotation.revised")).toBeLessThan(aAudit.indexOf("quotation.accepted"));
    const bAudit = await auditActions(reader, "Quotation", qb);
    expect(bAudit).toContain("quotation.submitted");
    expect(bAudit).toContain("quotation.not_selected");
    expect(await auditActions(reader, "Order", orderId)).toEqual(["order.created"]);

    // ---- In-app notifications -------------------------------------------------------------------------------------
    // quotation.received: one per submission, and A's revision notifies the buyer again (version 2).
    const titles = async (q: string) =>
      (await notices(buyerApi, "quotation.received", q)).map((n) => n.title).sort();
    expect(await titles(qb)).toEqual([`New quotation ${qb} on ${rfqId}`]);
    expect(await titles(qa)).toEqual([
      `New quotation ${qa} on ${rfqId}`,
      `Quotation ${qa} revised (version 2) on ${rfqId}`,
    ]);
    expect(await notices(aApi, "quotation.revision_requested", qa)).toHaveLength(1);
    expect(await notices(aApi, "quotation.accepted", qa)).toHaveLength(1);
    expect(await notices(aApi, "order.created_supplier", orderId)).toHaveLength(1);
    expect(await notices(buyerApi, "order.created_buyer", orderId)).toHaveLength(1);
    // B gets no order notice.
    expect(await notices(bApi, "order.created_supplier", orderId)).toHaveLength(0);
  });
});

// CRON-02 / CRON-03 (T3-17) driven through the real cron routes. The jobs are global. DB mode (local, no test-support
// secret): the fixtures are moved into their own 1990s window and the job runs at a `now` clock inside it, so every
// other RFQ and quotation in the run's database (seed and concurrent specs) has later dates and is left alone. TSUP mode
// (remote / staging, ADR-012): no clock can move, so the journey ages its OWN namespaced RFQ and quotation (TSUP-07)
// past their deadline / validity and calls the jobs at real time.
test.describe("@J2 M3 expiry jobs (CRON-02, CRON-03)", () => {
  test("@J2 an RFQ past its deadline expires (CRON-03) and a quotation past its validity expires (CRON-02)", async ({
    page,
  }, info) => {
    test.skip(info.project.name !== "chromium-1280", "API-level step: one width is enough");
    test.setTimeout(120_000);
    const tok = token();
    const w = await tradeWorld("j2c", { withProduct: false, bankAccount: false });
    const buyerApi = await apiAs(w.b.owner.email);
    const supApi = await apiAs(w.s.owner.email);
    const reader = (await staffApi("super_admin", "j2c-reader")).api;
    const { sub } = await jutebags(buyerApi);
    const rfqStatus = async (id: string) => (await getJson<Rfq>(buyerApi, `/api/v1/buyer/rfqs/${id}`)).status;

    const publish = async (name: string) => {
      const res = await buyerApi.post("/api/v1/buyer/rfqs", {
        headers: { "idempotency-key": randomUUID() },
        data: {
          title: `${name} ${tok} (fictional)`,
          categoryId: sub.id,
          description: "<p>Natural jute totes, 40 x 35 cm (fictional).</p>",
          quantity: 1000,
          unit: "pcs",
          targetUnitPrice: { amountMinor: 150, currency: "USD" },
          destinationCountry: "NL",
          destinationPort: "Rotterdam",
          incoterm: "FOB",
        },
      });
      expect(res.status(), await res.text()).toBe(201);
      const id = ((await res.json()) as { id: string }).id;
      const p = await buyerApi.post(`/api/v1/buyer/rfqs/${id}/publish`, { data: {} });
      expect(p.status(), await p.text()).toBe(200);
      return id;
    };
    const rfqDeadline = await publish("Deadline RFQ");
    const rfqValidity = await publish("Validity RFQ");
    const c = await supApi.post("/api/v1/supplier/quotations", {
      headers: { "idempotency-key": randomUUID() },
      data: {
        rfqId: rfqValidity,
        unitPrice: { amountMinor: 145, currency: "USD" },
        moq: 500,
        leadTimeDays: 30,
        port: "Chattogram",
      },
    });
    expect(c.status(), await c.text()).toBe(201);
    const qt = ((await c.json()) as { id: string }).id;
    const sq = await supApi.post(`/api/v1/supplier/quotations/${qt}/submit`, { data: {} });
    expect(sq.status(), await sq.text()).toBe(200);

    expect(await rfqStatus(rfqDeadline)).toBe("published");
    // RFQ-05 derives Expired from a passed deadline at read time; whether the JOB ran shows in the audit trail.
    const expiredByJob = async (id: string) => (await auditActions(reader, "Rfq", id)).includes("rfq.expired");

    // DB mode: move the fixtures into this test's own window (the clock the cron runs at below).
    const NOW = "1996-03-11T06:00:00.000Z";
    const clock = (at: string) => (VIA_TSUP ? undefined : new Date(at));
    if (!VIA_TSUP) {
      await db.rfq.update({
        where: { publicId: rfqDeadline },
        data: { deadline: new Date("1996-03-10T12:00:00.000Z") },
      });
      await db.quotation.update({
        where: { publicId: qt },
        data: { validUntil: new Date("1996-03-01T00:00:00.000Z") },
      });
    }

    // Without the secret: 401, nothing changes.
    await cronDenied(page.request, "rfqs-expire");
    expect(await expiredByJob(rfqDeadline)).toBe(false);

    // Before the deadline (DB mode: clock a day earlier; TSUP mode: real time, nothing aged yet) nothing of ours
    // expires.
    const early = await cron(page.request, "rfqs-expire", clock("1996-03-09T06:00:00.000Z"));
    expect(early.affectedIds).not.toContain(rfqDeadline);
    expect(await expiredByJob(rfqDeadline)).toBe(false);

    // TSUP mode: the deadline RFQ 30 days (+ an hour) older, so its deadline (publish + 30 d) has passed.
    if (VIA_TSUP) await age(w, "rfqs", rfqDeadline, 30 * 24 + 1);
    // CRON-03: the RFQ past its deadline expires; the other RFQ (deadline + 30 d) stays.
    const ranFrom = Date.now();
    const rBody = await cron(page.request, "rfqs-expire", clock(NOW));
    if (VIA_TSUP) {
      expect(new Date(rBody.ranAt).getTime()).toBeGreaterThanOrEqual(ranFrom - 5_000);
      expect(new Date(rBody.ranAt).getTime()).toBeLessThanOrEqual(Date.now() + 5_000);
    } else expect(rBody.ranAt).toBe(NOW);
    expect(rBody.affectedIds).toContain(rfqDeadline);
    expect(rBody.affectedIds).not.toContain(rfqValidity);
    expect(await rfqStatus(rfqDeadline)).toBe("expired");
    expect(await expiredByJob(rfqDeadline)).toBe(true);
    const buyerView = await buyerApi.get(`/api/v1/buyer/rfqs/${rfqDeadline}`);
    expect(buyerView.status()).toBe(200);
    expect(JSON.stringify(await buyerView.json())).toContain('"status":"expired"');

    // TSUP mode: the quotation 15 days older, so its validity (submission + 14 days, BR-QT-02) ended yesterday.
    if (VIA_TSUP) await age(w, "quotations", qt, 15 * 24);
    // CRON-02: the quotation past its validity expires.
    const qBody = await cron(page.request, "quotations-expire", clock(NOW));
    expect(qBody.affectedIds).toContain(qt);
    const supView = await supApi.get(`/api/v1/supplier/quotations/${qt}`);
    expect(supView.status()).toBe(200);
    const supQt = (await supView.json()) as { status: string };
    expect(supQt.status).toBe("expired");
    expect(JSON.stringify(supQt)).toContain('"status":"expired"');
    expect(await auditActions(reader, "Quotation", qt)).toContain("quotation.expired");
    expect(await rfqStatus(rfqValidity)).toBe("quotes_received");

    // Idempotent: a second run at the same clock changes nothing of ours.
    const again = await cron(page.request, "quotations-expire", clock(NOW));
    expect(again.affectedIds).not.toContain(qt);
    const againR = await cron(page.request, "rfqs-expire", clock(NOW));
    expect(againR.affectedIds).not.toContain(rfqDeadline);
  });
});
