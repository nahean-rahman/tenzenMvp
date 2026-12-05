// T3-35: the M3 slice of journey J1 (spec 08 Flow 1 steps 5-9; docs/WORKFLOWS.md J1) end to end through the real UI:
//   a signed-in buyer opens a product and sends an inquiry from the PDP modal (INQ-01, WF-006 / WF-007) → the
//   supplier opens it in /supplier/inquiries/:id and replies (WF-045, SINQ-04: Replied) → sends a quotation from the
//   inquiry through the composer (WF-047, SQT-02/05: inquiry Quoted) → the buyer sees the quotation card in
//   /buyer/inquiries/:id (WF-019) and accepts it (BQT-06) → "ORD-… · Pending Supplier Acceptance", the order id a link
//   to WF-026 since the M4 switch shipped (T4-36, CTO D11; plain text under D2 before), the order checked in
//   the database. `@J1` stays with M5 (the full journey), so this spec carries only the
//   WF tags it walks.
// Every fixture is new and fictional (a Verified supplier with one approved Jute Bags product, a buyer company);
// pages are reached by URL, not by nav links (the M3 switch only adds entry points, ADR-007 §8).
// Local and remote (T6-16, ./trade.ts): the fixtures come from the test-support API (TSUP-03 trade_world) when
// TEST_SUPPORT_SECRET is set, the run's database otherwise; the inquiry, quotation and order are created through the
// real UI and checked through the product API (INQ-03, BQT-02, ORD-05/06), audit rows through AUD-01 and notices
// through NTF-01 as each fixture user.
import { expect, test, type Page } from "@playwright/test";
import { isolateClient } from "../auth/helpers";
import { releaseStaffFixtures } from "../auth/staff-api";
import {
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  isMobile,
} from "../design-system/helpers";
import { rolePage } from "./harness";
import { quotationIdOf, signInOn, token } from "./m3-helpers";
import {
  NEEDS_TRADE_HARNESS,
  TRADE_RUNNABLE,
  apiAs,
  auditActions,
  getJson,
  notices,
  releaseTrade,
  staffApi,
  tradeWorld,
} from "./trade";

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

/** INQ-03 (buyer). */
type Inquiry = { status: string; supplier: { id: string }; product: { id: string } | null };
/** BQT-02 (buyer). */
type Quotation = {
  status: string;
  source: { kind: string; inquiry: { id: string } | null; rfq: { id: string } | null };
  supplier: { id: string };
  total: { amountMinor: number; currency: string };
  order: { id: string; status: string } | null;
};

test.describe("M3 inquiry → quotation journey", () => {
  test.skip(!TRADE_RUNNABLE, NEEDS_TRADE_HARNESS);
  // Trade namespaces first (their rows reference the staff fixtures), then the staff namespaces.
  test.afterEach(releaseTrade);
  test.afterAll(releaseStaffFixtures);

  test("@WF-006 @WF-007 @WF-019 @WF-044 @WF-045 @WF-047 @WF-118 buyer sends an inquiry from the product → supplier replies → sends a quotation from the inquiry → buyer accepts → ORD- Pending Supplier Acceptance", async ({
    page,
    browser,
  }, info) => {
    test.skip(!WIDTHS.includes(info.project.name), "journey runs at 375 and 1280 px");
    test.setTimeout(240_000);
    const tok = token();
    const w = await tradeWorld("j-inq");
    const buyer = w.b.owner;
    const buyerCompany = { id: w.b.companyId, name: w.b.name };
    const supplier = w.s;
    const product = supplier.product!;
    const buyerApi = await apiAs(buyer.email);
    const supApi = await apiAs(supplier.owner.email);
    // AUD-01 reads as a Super Admin.
    const reader = (await staffApi("super_admin", "j-inq-reader")).api;
    const inquiryOf = (id: string) => getJson<Inquiry>(buyerApi, `/api/v1/buyer/inquiries/${id}`);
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

    // INQ-03 as the buyer (served only for the caller's own buyer company): Sent, to this supplier, for this product.
    expect(await inquiryOf(inqId)).toMatchObject({
      status: "sent",
      supplier: { id: supplier.companyId },
      product: { id: product.publicId },
    });
    expect(await notices(supApi, "inquiry.received", inqId)).toHaveLength(1);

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
    expect((await inquiryOf(inqId)).status).toBe("replied");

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
    const quotationOf = () => getJson<Quotation>(buyerApi, `/api/v1/buyer/quotations/${qtId}`);
    const quotation = await quotationOf();
    expect(quotation).toMatchObject({
      status: "submitted",
      source: { kind: "inquiry", inquiry: { id: inqId } },
      supplier: { id: supplier.companyId },
      total: { amountMinor: 486_000, currency: "USD" },
    });
    expect((await inquiryOf(inqId)).status).toBe("quoted");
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

    // ---- 5. The order: a link to WF-026 in the UI (T4-36; plain text under D2 before), ORD-05/06 as the buyer -------
    // ORD-05: exactly one order of the buyer's company comes from this quotation.
    const fromQuote = (
      await getJson<{ items: { id: string; source: { kind: string; quotationId?: string | null } }[] }>(
        buyerApi,
        "/api/v1/buyer/orders?limit=100",
      )
    ).items.filter((o) => o.source.kind === "quotation" && o.source.quotationId === qtId);
    expect(fromQuote).toHaveLength(1);
    expect((await quotationOf()).order?.id).toBe(fromQuote[0]!.id);
    // ORD-06 (served only for the caller's own buyer company).
    const view = await getJson<{
      id: string;
      status: string;
      supplier: { id: string };
      total: { amountMinor: number; currency: string };
      subtotal: { amountMinor: number; currency: string };
      currency: string;
      acceptanceDeadline: string | null;
      shipTo: unknown;
    }>(buyerApi, `/api/v1/buyer/orders/${fromQuote[0]!.id}`);
    const order = { publicId: view.id, ...view };
    expect(order).toMatchObject({
      status: "pending_supplier_acceptance",
      supplier: { id: supplier.companyId },
      total: quotation.total,
      subtotal: quotation.total,
      currency: "USD",
    });
    expect(order.publicId).toMatch(/^ORD-\d+$/);
    expect(order.shipTo).toBeNull();
    const deadline = new Date(order.acceptanceDeadline!).getTime();
    expect(deadline).toBeGreaterThanOrEqual(before + 5 * DAY - 5_000);
    expect(deadline).toBeLessThanOrEqual(after + 5 * DAY + 5_000);

    const text = `${order.publicId} · Pending Supplier Acceptance`;
    await expect(page.getByTestId("inquiry-notice")).toContainText(text);
    await expect(card.getByTestId("quotation-order")).toHaveText(`Order ${text}`);
    await expect(page.getByTestId("inquiry-order")).toHaveText(`Order ${text}`);
    // the M4 switch shipped (T4-36, ADR-007 §8 M4 amendment): both mentions link to the order page (WF-026).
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
    expect(await auditActions(reader, "Quotation", qtId)).toEqual(
      expect.arrayContaining(["quotation.submitted", "quotation.accepted"]),
    );
    expect(await auditActions(reader, "Order", order.publicId)).toEqual(["order.created"]);
    expect(await notices(buyerApi, "quotation.received", qtId)).toHaveLength(1);
    expect(await notices(supApi, "quotation.accepted", qtId)).toHaveLength(1);
    expect(await notices(supApi, "order.created_supplier", order.publicId)).toHaveLength(1);
    expect(await notices(buyerApi, "order.created_buyer", order.publicId)).toHaveLength(1);
  });
});
