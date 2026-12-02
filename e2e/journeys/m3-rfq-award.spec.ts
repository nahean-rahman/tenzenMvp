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
// (RFQ-8821, RFQ-8822) are never touched. Pages are reached by URL, not by nav links (FF_RELEASE_M3_QUOTING only adds
// entry points, ADR-007 §8). Local only: remote runs skip with a stated reason (./m3-helpers.ts).
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { DEV_ONLY_CRON_SECRET } from "../../apps/web/src/env";
import { createUser, db, isolateClient } from "../auth/helpers";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "../design-system/helpers";
import { REMOTE } from "../remote";
import { jutebagsCategory, pickOption } from "../supplier/helpers";
import { rolePage } from "./harness";
import {
  NEEDS_TEST_CLOCK,
  NEEDS_TRADE_FIXTURES,
  apiSession,
  auditActions,
  buyerCompanyOf,
  noticesFor,
  quotationIdOf,
  signInOn,
  token,
  verifiedJuteSupplier,
} from "./m3-helpers";

const WIDTHS = ["chromium-375", "chromium-1280"];
const DAY = 86_400_000;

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
  test.skip(REMOTE, NEEDS_TRADE_FIXTURES);

  test("@J2 @WF-014 @WF-015 @WF-046 @WF-047 @WF-016 @WF-017 @WF-018 @WF-048 @WF-118 buyer creates and publishes an RFQ → two Verified suppliers quote → compare → revision → revised → accept → other Not Selected → order Pending Supplier Acceptance (D2)", async ({
    page,
    browser,
  }, info) => {
    test.skip(!WIDTHS.includes(info.project.name), "journey runs at 375 and 1280 px");
    test.setTimeout(300_000);
    const tok = token();
    const buyer = await createUser({
      tag: `j2-${tok.slice(0, 6)}`,
      name: "Johanna Berg (fictional)",
      buyerCompany: true,
    });
    const buyerCompany = await buyerCompanyOf(buyer.id);
    const a = await verifiedJuteSupplier(`j2a-${tok.slice(0, 6)}`);
    const b = await verifiedJuteSupplier(`j2b-${tok.slice(0, 6)}`);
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
    const { top, sub } = await jutebagsCategory();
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

    const rfq = await db.rfq.findFirstOrThrow({
      where: { publicId: rfqId },
      select: { id: true, status: true, deadline: true, publishedAt: true, categoryId: true },
    });
    expect(rfq.status).toBe("published");
    expect(rfq.categoryId).toBe(sub.id);
    expect(Math.round((rfq.deadline!.getTime() - rfq.publishedAt!.getTime()) / DAY)).toBe(30);
    // Matching suppliers are notified (BR-NOT-15 / RFQ-03): both fixture suppliers' owners.
    for (const s of [a, b]) {
      expect(
        await noticesFor(s.owner.id, "rfq.matching", rfqId),
        `rfq.matching for ${s.publicId}`,
      ).toHaveLength(1);
    }

    // ---- 2-3. Two Verified suppliers find it in /supplier/rfqs and quote through the composer (WF-046 / WF-047) ---
    const supA = await rolePage(browser);
    await signInOn(supA, a.owner.email);
    const qa = await quoteFromFeed(supA, rfqId, tok, { unit: "1.45", total: "$2,900.00" }, "30");
    const supB = await rolePage(browser);
    await signInOn(supB, b.owner.email);
    const qb = await quoteFromFeed(supB, rfqId, tok, { unit: "1.40", total: "$2,800.00" }, "35");
    await supB.context().close();
    expect((await db.rfq.findUniqueOrThrow({ where: { id: rfq.id } })).status).toBe(
      "quotes_received",
    );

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
    await expect(acc).toContainText(a.companyName);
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

    // ---- The order, asserted in the database (CTO D2) ---------------------------------------------------------------
    const quotations = await db.quotation.findMany({
      where: { publicId: { in: [qa, qb] }, parentQuotationId: null },
      select: {
        id: true,
        publicId: true,
        status: true,
        version: true,
        quantity: true,
        unitPriceMinor: true,
        totalMinor: true,
        currency: true,
        supplierId: true,
      },
    });
    const qA = quotations.find((q) => q.publicId === qa)!;
    const qB = quotations.find((q) => q.publicId === qb)!;
    expect(qA).toMatchObject({
      status: "accepted",
      version: 2,
      unitPriceMinor: 135n,
      totalMinor: 270_000n,
      currency: "USD",
      supplierId: a.companyId,
    });
    expect(qB).toMatchObject({ status: "not_selected", supplierId: b.companyId });
    const orders = await db.order.findMany({
      where: { quotationId: { in: [qA.id, qB.id] } },
      include: { items: true },
    });
    expect(orders).toHaveLength(1);
    const order = orders[0]!;
    expect(order).toMatchObject({
      status: "pending_supplier_acceptance",
      buyerCompanyId: buyerCompany.id,
      supplierId: a.companyId,
      quotationId: qA.id,
      createdById: buyer.id,
      subtotalMinor: 270_000n,
      shippingCostMinor: 0n,
      totalMinor: qA.totalMinor,
      currency: "USD",
      incoterm: "FOB",
    });
    expect(order.publicId).toMatch(/^ORD-\d+$/);
    expect(order.shipTo).toBeNull(); // FF_ACCEPT_SHIP_TO off
    const deadline = order.acceptanceDeadline!.getTime();
    expect(deadline).toBeGreaterThanOrEqual(before + 5 * DAY - 5_000);
    expect(deadline).toBeLessThanOrEqual(after + 5 * DAY + 5_000);
    expect(order.items).toHaveLength(1);
    expect(order.items[0]).toMatchObject({
      quantity: 2000,
      unitPriceMinor: 135n,
      lineTotalMinor: 270_000n,
    });
    expect(order.items[0]!.specs).toMatchObject({ quotationId: qa, quotationVersion: 2 });
    const rfqAfter = await db.rfq.findUniqueOrThrow({ where: { id: rfq.id } });
    expect(rfqAfter).toMatchObject({ status: "awarded", awardedQuotationId: qA.id });

    // The UI: FF_RELEASE_M4_ORDERS shipped in T4-36 (ADR-007 §8 M4 amendment, CTO D11), so the order is a link to
    // its WF-026 page (it was plain text under D2), and it survives a reload.
    const text = `${order.publicId} · Pending Supplier Acceptance`;
    const orderHref = `/buyer/orders/${order.publicId}`;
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
    await expect(page.getByRole("heading", { level: 1 })).toContainText(order.publicId);
    await expect(page.getByTestId("order-status")).toContainText("Pending Supplier Acceptance");
    await checkPage(page);

    // ---- Audit rows: one per state change -----------------------------------------------------------------------
    const rfqAudit = await auditActions(rfq.id);
    for (const act of ["rfq.published", "rfq.quotes_received", "rfq.shortlisted", "rfq.awarded"])
      expect(rfqAudit, `RFQ audit ${act}`).toContain(act);
    expect(rfqAudit.indexOf("rfq.published")).toBeLessThan(rfqAudit.indexOf("rfq.quotes_received"));
    expect(rfqAudit.indexOf("rfq.quotes_received")).toBeLessThan(rfqAudit.indexOf("rfq.awarded"));
    const aAudit = await auditActions(qA.id);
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
    const bAudit = await auditActions(qB.id);
    expect(bAudit).toContain("quotation.submitted");
    expect(bAudit).toContain("quotation.not_selected");
    expect(await auditActions(order.id)).toEqual(["order.created"]);

    // ---- In-app notifications -------------------------------------------------------------------------------------
    // quotation.received: one per submission, and A's revision notifies the buyer again (version 2).
    const titles = async (q: string) =>
      (await noticesFor(buyer.id, "quotation.received", q)).map((n) => n.title).sort();
    expect(await titles(qb)).toEqual([`New quotation ${qb} on ${rfqId}`]);
    expect(await titles(qa)).toEqual([
      `New quotation ${qa} on ${rfqId}`,
      `Quotation ${qa} revised (version 2) on ${rfqId}`,
    ]);
    expect(await noticesFor(a.owner.id, "quotation.revision_requested", qa)).toHaveLength(1);
    expect(await noticesFor(a.owner.id, "quotation.accepted", qa)).toHaveLength(1);
    expect(await noticesFor(a.owner.id, "order.created_supplier", order.publicId)).toHaveLength(1);
    expect(await noticesFor(buyer.id, "order.created_buyer", order.publicId)).toHaveLength(1);
    // B gets no order notice.
    expect(await noticesFor(b.owner.id, "order.created_supplier", order.publicId)).toHaveLength(0);
  });
});

// CRON-02 / CRON-03 (T3-17) driven through the real cron routes with the `now` test clock. The jobs are global, so the
// fixtures here are moved into their own 1990s window and the job runs at a clock inside it: every other RFQ and
// quotation in the run's database (seed and concurrent specs) has later dates and is left alone.
test.describe("@J2 M3 expiry jobs with a controllable clock (CRON-02, CRON-03)", () => {
  test.skip(REMOTE, NEEDS_TEST_CLOCK);

  test("@J2 an RFQ past its deadline expires (CRON-03) and a quotation past its validity expires (CRON-02)", async ({
    page,
  }, info) => {
    test.skip(info.project.name !== "chromium-1280", "API-level step: one width is enough");
    test.setTimeout(120_000);
    const tok = token();
    const buyer = await createUser({
      tag: `j2c-${tok.slice(0, 6)}`,
      name: "Johanna Berg (fictional)",
      buyerCompany: true,
    });
    const s = await verifiedJuteSupplier(`j2c-${tok.slice(0, 6)}`);
    const { sub } = await jutebagsCategory();
    const buyerApi = await apiSession(buyer.email);
    const supApi = await apiSession(s.owner.email);
    // Locally the app runs with APP_ENV=test and the runner's CRON_SECRET, or the dev-only default when none is set.
    // The secret is never logged.
    const cronAuth = { authorization: `Bearer ${process.env.CRON_SECRET || DEV_ONLY_CRON_SECRET}` };

    try {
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

      // Move the fixtures into this test's own window (the clock the cron runs at below).
      await db.rfq.update({
        where: { publicId: rfqDeadline },
        data: { deadline: new Date("1996-03-10T12:00:00.000Z") },
      });
      await db.quotation.update({
        where: { publicId: qt },
        data: { validUntil: new Date("1996-03-01T00:00:00.000Z") },
      });
      const NOW = "1996-03-11T06:00:00.000Z";

      // Without the secret: 401, nothing changes.
      const denied = await page.request.get(`/api/cron/rfqs-expire?now=${NOW}`);
      expect(denied.status()).toBe(401);
      expect((await db.rfq.findFirstOrThrow({ where: { publicId: rfqDeadline } })).status).toBe(
        "published",
      );

      // Before the deadline (clock a day earlier) nothing of ours expires.
      const early = await page.request.get(`/api/cron/rfqs-expire?now=1996-03-09T06:00:00.000Z`, {
        headers: cronAuth,
      });
      expect(early.status(), await early.text()).toBe(200);
      expect(((await early.json()) as { affectedIds: string[] }).affectedIds).not.toContain(
        rfqDeadline,
      );

      // CRON-03 at the test clock: the RFQ past its deadline expires; the other RFQ (deadline + 30 d) stays.
      const r = await page.request.get(`/api/cron/rfqs-expire?now=${NOW}`, { headers: cronAuth });
      expect(r.status(), await r.text()).toBe(200);
      const rBody = (await r.json()) as { job: string; ranAt: string; affectedIds: string[] };
      expect(rBody.ranAt).toBe(NOW);
      expect(rBody.affectedIds).toContain(rfqDeadline);
      expect(rBody.affectedIds).not.toContain(rfqValidity);
      const expiredRfq = await db.rfq.findFirstOrThrow({ where: { publicId: rfqDeadline } });
      expect(expiredRfq.status).toBe("expired");
      expect(await auditActions(expiredRfq.id)).toContain("rfq.expired");
      const buyerView = await buyerApi.get(`/api/v1/buyer/rfqs/${rfqDeadline}`);
      expect(buyerView.status()).toBe(200);
      expect(JSON.stringify(await buyerView.json())).toContain('"status":"expired"');

      // CRON-02 at the test clock: the quotation past its validity expires.
      const q = await page.request.get(`/api/cron/quotations-expire?now=${NOW}`, {
        headers: cronAuth,
      });
      expect(q.status(), await q.text()).toBe(200);
      const qBody = (await q.json()) as { affectedIds: string[] };
      expect(qBody.affectedIds).toContain(qt);
      const expiredQt = await db.quotation.findFirstOrThrow({
        where: { publicId: qt, parentQuotationId: null },
      });
      expect(expiredQt.status).toBe("expired");
      expect(await auditActions(expiredQt.id)).toContain("quotation.expired");
      const supView = await supApi.get(`/api/v1/supplier/quotations/${qt}`);
      expect(supView.status()).toBe(200);
      expect(JSON.stringify(await supView.json())).toContain('"status":"expired"');
      expect((await db.rfq.findFirstOrThrow({ where: { publicId: rfqValidity } })).status).toBe(
        "quotes_received",
      );

      // Idempotent: a second run at the same clock changes nothing of ours.
      const again = await page.request.get(`/api/cron/quotations-expire?now=${NOW}`, {
        headers: cronAuth,
      });
      expect(((await again.json()) as { affectedIds: string[] }).affectedIds).not.toContain(qt);
      const againR = await page.request.get(`/api/cron/rfqs-expire?now=${NOW}`, {
        headers: cronAuth,
      });
      expect(((await againR.json()) as { affectedIds: string[] }).affectedIds).not.toContain(
        rfqDeadline,
      );
    } finally {
      await buyerApi.dispose();
      await supApi.dispose();
    }
  });
});
