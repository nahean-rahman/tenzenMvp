// T3-35: the M3 slice of journey J1 (spec 08 Flow 1 steps 5-9; docs/WORKFLOWS.md J1) end to end through the real UI:
//   a signed-in buyer opens a product and sends an inquiry from the PDP modal (INQ-01, WF-006 / WF-007) → the
//   supplier opens it in /supplier/inquiries/:id and replies (WF-045, SINQ-04: Replied) → sends a quotation from the
//   inquiry through the composer (WF-047, SQT-02/05: inquiry Quoted) → the buyer sees the quotation card in
//   /buyer/inquiries/:id (WF-019) and accepts it (BQT-06) → "ORD-… · Pending Supplier Acceptance", the order id a link
//   to WF-026 since FF_RELEASE_M4_ORDERS shipped (T4-36, CTO D11; plain text under D2 before), the order checked in
//   the database. `@J1` stays with M5 (the full journey), so this spec carries only the
//   WF tags it walks.
// Every fixture is new and fictional (a Verified supplier with one approved Jute Bags product, a buyer company);
// pages are reached by URL, not by nav links (FF_RELEASE_M3_QUOTING only adds entry points, ADR-007 §8).
// Local only: remote runs skip with NEEDS_TRADE_FIXTURES (see ./m3-helpers.ts).
import { expect, test, type Page } from "@playwright/test";
import { createUser, db, isolateClient } from "../auth/helpers";
import {
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  isMobile,
} from "../design-system/helpers";
import { REMOTE } from "../remote";
import { rolePage } from "./harness";
import {
  NEEDS_TRADE_FIXTURES,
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
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function checkPage(page: Page) {
  await expectNoHorizontalOverflow(page);
  await expectNoAxeViolations(page);
}

/** The PDP Send Inquiry trigger at this width (buy box from 768 px, sticky action bar below). */
const inquiryTrigger = (page: Page) =>
  isMobile(page)
    ? page.getByTestId("sticky-action-bar").getByRole("button", { name: "Send Inquiry" })
    : page.getByTestId("pdp-send-inquiry");

test.describe("M3 inquiry → quotation journey", () => {
  test.skip(REMOTE, NEEDS_TRADE_FIXTURES);

  test("@WF-006 @WF-007 @WF-019 @WF-044 @WF-045 @WF-047 @WF-118 buyer sends an inquiry from the product → supplier replies → sends a quotation from the inquiry → buyer accepts → ORD- Pending Supplier Acceptance", async ({
    page,
    browser,
  }, info) => {
    test.skip(!WIDTHS.includes(info.project.name), "journey runs at 375 and 1280 px");
    test.setTimeout(240_000);
    const tok = token();
    const buyer = await createUser({
      tag: `j-inq-${tok.slice(0, 6)}`,
      name: "Sofia Romano (fictional)",
      buyerCompany: true,
    });
    const buyerCompany = await buyerCompanyOf(buyer.id);
    const supplier = await verifiedJuteSupplier(`j-inq-${tok.slice(0, 6)}`, true);
    const product = supplier.product!;
    await isolateClient(page);
    await signInOn(page, buyer.email);

    // ---- 1. Buyer: product → Send Inquiry (PDP modal, INQ-01) ----------------------------------------------------
    await page.goto(product.path);
    await expect(page.getByRole("heading", { level: 1, name: product.name })).toBeVisible();
    await inquiryTrigger(page).click();
    const modal = page.getByRole("dialog", { name: "Send inquiry" });
    await expect(modal).toBeVisible();
    await expect(modal.getByTestId("inquiry-product")).toContainText(product.name);
    const message = `Please quote 3,000 pieces of ${tok} jute totes with a one-colour print, delivery to Genoa (fictional).`;
    await modal.getByTestId("inquiry-quantity").fill("3000");
    await modal.getByTestId("inquiry-unit").fill("pcs");
    await modal.getByTestId("inquiry-message").fill(message);
    await expectNoAxeViolations(page);
    await modal.getByTestId("inquiry-submit").click();
    const done = page.getByRole("dialog", { name: "Inquiry sent" });
    const ok = done.getByTestId("inquiry-success-message");
    await expect(ok).toBeVisible({ timeout: 15_000 });
    await expect(ok).toContainText(/Inquiry INQ-\d+ sent to /);
    const inqId = (await ok.textContent())!.match(/INQ-\d+/)![0];
    await done.getByTestId("inquiry-success-close").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    const inquiry = await db.inquiry.findUniqueOrThrow({
      where: { publicId: inqId },
      select: { id: true, status: true, supplierId: true, productId: true, buyerCompanyId: true },
    });
    expect(inquiry).toMatchObject({
      status: "sent",
      supplierId: supplier.companyId,
      productId: product.id,
      buyerCompanyId: buyerCompany.id,
    });
    expect(await noticesFor(supplier.owner.id, "inquiry.received", inqId)).toHaveLength(1);

    // ---- 2. Supplier: /supplier/inquiries/:id → reply (SINQ-04 → Replied) ----------------------------------------
    const sup = await rolePage(browser);
    await signInOn(sup, supplier.owner.email);
    await sup.goto(`/supplier/inquiries/${inqId}`);
    await expect(sup.getByRole("heading", { level: 1, name: buyerCompany.name })).toBeVisible();
    await expect(sup.getByTestId("inquiry-thread")).toContainText(`${tok} jute totes`);
    await expect(sup.getByTestId("inquiry-request")).toContainText("3,000");
    await checkPage(sup);
    const composer = sup.getByTestId("inquiry-composer");
    const reply = `Thanks — ${tok} totes are USD 1.62 per piece FOB Chattogram, 28 days (fictional).`;
    await composer.getByRole("textbox", { name: `Reply to ${buyerCompany.name}` }).fill(reply);
    await composer.getByRole("button", { name: "Send Reply" }).click();
    await expect(sup.getByTestId("inquiry-status")).toContainText("Replied", { timeout: 15_000 });
    await expect(sup.getByTestId("inquiry-thread")).toContainText(reply);
    expect((await db.inquiry.findUniqueOrThrow({ where: { id: inquiry.id } })).status).toBe(
      "replied",
    );

    // ---- 3. Supplier: Send Quotation → composer prefilled from the inquiry → submit (SQT-02/05) ------------------
    await sup.getByTestId("inquiry-send-quotation").click();
    await expect(sup).toHaveURL(new RegExp(`/supplier/quotations/new\\?inquiry=${inqId}$`));
    await expect(sup.getByRole("heading", { level: 1, name: "Quotation Composer" })).toBeVisible();
    await expect(sup.getByTestId("quotation-source-line")).toContainText(inqId);
    await expect(sup.getByRole("textbox", { name: /^Quantity/ })).toHaveValue("3,000");
    await sup.getByRole("textbox", { name: /^Unit price/ }).fill("1.62");
    await sup.getByRole("textbox", { name: /^Lead time/ }).fill("28");
    await sup.getByRole("textbox", { name: /^Notes to buyer/ }).fill(`One-colour print ${tok}.`);
    await expect(sup.getByTestId("quotation-total")).toContainText("$4,860.00");
    await checkPage(sup);
    await sup.getByTestId("quotation-submit").click();
    await expect(sup.getByTestId("quotation-flash")).toContainText("was submitted.", {
      timeout: 15_000,
    });
    const qtId = quotationIdOf(sup)!;
    expect(qtId).toMatch(/^QT-\d+$/);
    await expect(sup.getByTestId("quotation-view").getByTestId("quotation-status")).toContainText(
      "Submitted",
    );
    const quotation = await db.quotation.findFirstOrThrow({
      where: { publicId: qtId, parentQuotationId: null },
      select: {
        id: true,
        status: true,
        inquiryId: true,
        supplierId: true,
        totalMinor: true,
        currency: true,
      },
    });
    expect(quotation).toMatchObject({
      status: "submitted",
      inquiryId: inquiry.id,
      supplierId: supplier.companyId,
      totalMinor: 486_000n,
      currency: "USD",
    });
    expect((await db.inquiry.findUniqueOrThrow({ where: { id: inquiry.id } })).status).toBe(
      "quoted",
    );
    // The inquiry lists the quotation (WF-045).
    await sup.goto(`/supplier/inquiries/${inqId}`);
    await expect(sup.getByTestId(`inquiry-quotation-${qtId}`)).toContainText("Submitted");
    await expect(sup.getByTestId("inquiry-status")).toContainText("Quoted");
    await sup.context().close();

    // ---- 4. Buyer: /buyer/inquiries/:id shows the quotation card → Accept (BQT-06) -------------------------------
    await page.goto(`/buyer/inquiries/${inqId}`);
    await expect(page.getByTestId("inquiry-detail")).toBeVisible();
    await expect(page.getByTestId("message-log")).toContainText(reply);
    await expect(page.getByTestId("inquiry-status").locator("[data-status]")).toHaveAttribute(
      "data-status",
      "quoted",
    );
    const card = page.getByTestId(`quotation-card-${qtId}`);
    await expect(card.getByTestId("quotation-status").locator("[data-status]")).toHaveAttribute(
      "data-status",
      "submitted",
    );
    await expect(card).toContainText("$4,860.00");
    await checkPage(page);
    await card.getByRole("button", { name: "Accept Quotation" }).click();
    const acc = page.getByRole("alertdialog", { name: new RegExp(`Accept quotation ${qtId}`) });
    await expect(acc).toContainText("Pending Supplier Acceptance");
    await expectNoAxeViolations(page);
    const before = Date.now();
    await acc.getByTestId("reason-dialog-confirm").click();
    await expect(acc).toBeHidden({ timeout: 15_000 });
    const after = Date.now();

    // ---- 5. The order: a link to WF-026 in the UI (T4-36; plain text under D2 before), the row in the database -----
    const order = await db.order.findFirstOrThrow({
      where: { quotationId: quotation.id },
      select: {
        id: true,
        publicId: true,
        status: true,
        buyerCompanyId: true,
        supplierId: true,
        totalMinor: true,
        subtotalMinor: true,
        currency: true,
        acceptanceDeadline: true,
        shipTo: true,
      },
    });
    expect(order).toMatchObject({
      status: "pending_supplier_acceptance",
      buyerCompanyId: buyerCompany.id,
      supplierId: supplier.companyId,
      totalMinor: quotation.totalMinor,
      subtotalMinor: quotation.totalMinor,
      currency: "USD",
    });
    expect(order.publicId).toMatch(/^ORD-\d+$/);
    expect(order.shipTo).toBeNull();
    const deadline = order.acceptanceDeadline!.getTime();
    expect(deadline).toBeGreaterThanOrEqual(before + 5 * DAY - 5_000);
    expect(deadline).toBeLessThanOrEqual(after + 5 * DAY + 5_000);
    expect(await db.order.count({ where: { quotationId: quotation.id } })).toBe(1);

    const text = `${order.publicId} · Pending Supplier Acceptance`;
    await expect(page.getByTestId("inquiry-notice")).toContainText(text);
    await expect(card.getByTestId("quotation-order")).toHaveText(`Order ${text}`);
    await expect(page.getByTestId("inquiry-order")).toHaveText(`Order ${text}`);
    // FF_RELEASE_M4_ORDERS shipped (T4-36, ADR-007 §8 M4 amendment): both mentions link to the order page (WF-026).
    for (const link of [
      card.getByTestId("quotation-order-link"),
      page.getByTestId("inquiry-order-link"),
    ])
      await expect(link).toHaveAttribute("href", `/buyer/orders/${order.publicId}`);
    await expect(card.getByTestId("quotation-status").locator("[data-status]")).toHaveAttribute(
      "data-status",
      "accepted",
    );
    await checkPage(page);
    await page.reload();
    await expect(page.getByTestId("inquiry-order")).toHaveText(
      new RegExp(`^Order ${escape(text)}$`),
    );
    await page.getByTestId("inquiry-order-link").click();
    await expect(page).toHaveURL(new RegExp(`/buyer/orders/${order.publicId}$`));
    await expect(page.getByRole("heading", { level: 1 })).toContainText(order.publicId);
    await expect(page.getByTestId("order-status")).toContainText("Pending Supplier Acceptance");

    // Audit rows for each quotation / order state change; both parties notified.
    expect(await auditActions(quotation.id)).toEqual(
      expect.arrayContaining(["quotation.submitted", "quotation.accepted"]),
    );
    expect(await auditActions(order.id)).toEqual(["order.created"]);
    expect(await noticesFor(buyer.id, "quotation.received", qtId)).toHaveLength(1);
    expect(await noticesFor(supplier.owner.id, "quotation.accepted", qtId)).toHaveLength(1);
    expect(
      await noticesFor(supplier.owner.id, "order.created_supplier", order.publicId),
    ).toHaveLength(1);
    expect(await noticesFor(buyer.id, "order.created_buyer", order.publicId)).toHaveLength(1);
  });
});
