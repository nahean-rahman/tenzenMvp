// WF-019 buyer inquiries (`/buyer/inquiries`, `/buyer/inquiries/:id`; INQ-02..10, BQT-02/04/06, UPL-01/02) and the
// spec-only received-quotations list (`/buyer/quotations`, BQT-01, F-QT-02) (T3-25). Covers: the inbox with tabs, the
// server's counts, unread state, search and the empty state; the thread with read state, a message with an
// `inquiry_attachment`, the supplier's internal note never shown (created through SINQ-04 and asserted absent,
// BR-INQ-09); Request Quotation; a quotation the supplier sends (SQT-02/05) → card → Accept → the order
// "ORD-… · Pending Supplier Acceptance" linking to WF-026 (the M4 switch shipped in T4-36; plain text under D2);
// Convert to RFQ opening the WF-014 wizard prefilled; Close and Report; another company's inquiry → not found;
// supplier-only users denied; the error state; the split view at every width (list ↔ thread below 1200 px); axe and no
// horizontal overflow. C9: the M2 InquiryModal success state links to the thread only when INQ-01 returns
// `threadPath` (the M3 switch on); the switch is code-only (ADR-007 §8), so the real "off" response is tested
// and the "on" rendering is tested by giving the modal the response shape INQ-01 has with the switch on.
// Every fixture is new and fictional (16-letter tokens) and created through the API; seed rows are only read.
import { randomInt, randomUUID } from "node:crypto";
import { expect, request, test, type APIRequestContext, type Page } from "@playwright/test";
import { TEST_PASSWORD, createUser, db, isolateClient } from "../auth/helpers";
import { NEEDS_DB, REMOTE, authPost } from "../remote";
import {
  PDF_BYTES,
  SUPPLIER_OWNER,
  createSupplier,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  originHeader,
  signIn,
  signInFresh,
} from "../supplier/helpers";

const token = () =>
  Array.from({ length: 16 }, () => String.fromCharCode(97 + randomInt(26))).join("");
const ip = () => `10.${randomInt(1, 255)}.${randomInt(0, 256)}.${randomInt(1, 255)}`;
/** The split view shows the inbox beside the thread from the lg breakpoint (1200 px). */
const wide = () => (test.info().project.use.viewport?.width ?? 0) >= 1200;

test.beforeEach(async ({ page }) => {
  test.skip(REMOTE, NEEDS_DB);
  await isolateClient(page);
});

/** A fresh, e-mail-verified buyer owner with its own fictional company, signed in on the page. */
async function freshBuyer(page: Page, tag: string) {
  const u = await createUser({ tag, name: "Lena Fischer (fictional)", buyerCompany: true });
  await signInFresh(page, u.email);
  await page.goto("/buyer");
  return u;
}

/** A signed-in API session for a fictional account (own client IP: the auth rate limit is per IP). */
async function apiSession(page: Page, email: string): Promise<APIRequestContext> {
  const use = test.info().project.use;
  const ctx = await request.newContext({
    baseURL: use.baseURL,
    extraHTTPHeaders: {
      ...(use.extraHTTPHeaders ?? {}),
      "x-forwarded-for": ip(),
      ...originHeader(page),
    },
  });
  const res = await authPost(ctx, "/api/auth/sign-in/email", {
    data: { email, password: TEST_PASSWORD },
  });
  expect(res.status(), `sign-in for ${email}`).toBe(200);
  return ctx;
}

/** A Verified fictional supplier with an API session for its owner. */
async function supplierFixture(page: Page, tok: string) {
  const s = await createSupplier({ tag: `inq-${tok.slice(0, 6)}`, level: "verified" });
  return { ...s, api: await apiSession(page, s.owner.email) };
}

/** INQ-01 through the buyer's page session. */
async function apiInquiry(page: Page, supplierPublicId: string, text: string) {
  const res = await page.request.post("/api/v1/buyer/inquiries", {
    headers: { ...originHeader(page), "idempotency-key": randomUUID() },
    data: { supplierId: supplierPublicId, quantity: 750, unit: "pc", message: text },
  });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

/** SINQ-04 reply or internal note by the supplier. */
async function supplierMessage(
  s: APIRequestContext,
  inquiryId: string,
  body: string,
  internal = false,
) {
  const res = await s.post(`/api/v1/supplier/inquiries/${inquiryId}/messages`, {
    headers: { "idempotency-key": randomUUID() },
    data: { body, ...(internal ? { internal: true } : {}) },
  });
  expect(res.status(), await res.text()).toBe(201);
}

/** SQT-02 + SQT-05: the supplier sends a quotation on the inquiry. */
async function supplierQuote(s: APIRequestContext, inquiryId: string) {
  const c = await s.post("/api/v1/supplier/quotations", {
    headers: { "idempotency-key": randomUUID() },
    data: {
      inquiryId,
      quantity: 750,
      unit: "pc",
      unitPrice: { amountMinor: 320, currency: "USD" },
      moq: 500,
      leadTimeDays: 25,
      incoterm: "FOB",
      port: "Chattogram",
      paymentTerms: "30% deposit, 70% before shipment",
    },
  });
  expect(c.status(), await c.text()).toBe(201);
  const q = (await c.json()) as { id: string };
  const sub = await s.post(`/api/v1/supplier/quotations/${q.id}/submit`, { data: {} });
  expect(sub.status(), await sub.text()).toBe(200);
  return q.id;
}

const inboxRows = (page: Page) => page.getByRole("list", { name: "Inquiries" }).getByRole("link");

async function openThread(page: Page, inquiryId: string) {
  await page.goto(`/buyer/inquiries/${inquiryId}`);
  await expect(page.getByTestId("inquiry-detail")).toBeVisible();
  await expect(page.getByTestId("message-log")).toBeVisible();
}

async function checkPage(page: Page) {
  await expectNoHorizontalOverflow(page);
  await expectNoAxeViolations(page);
}

test.describe("@WF-019 inquiries inbox", () => {
  test("@WF-019 empty state, tabs with server counts, unread and search (INQ-02)", async ({
    page,
  }) => {
    const tok = token();
    await freshBuyer(page, `wf019l-${tok.slice(0, 6)}`);
    await page.goto("/buyer/inquiries");
    await expect(
      page.getByTestId("inquiry-list").getByRole("heading", { level: 1, name: "Inquiries" }),
    ).toBeVisible();
    await expect(page.getByTestId("inquiry-empty")).toContainText("No inquiries yet");
    await expect(page.getByTestId("inquiry-empty")).toContainText(
      "Find a product and ask the supplier directly.",
    );
    await expect(page.getByTestId("inquiry-tab-count-all")).toContainText("0");
    await checkPage(page);

    const s = await supplierFixture(page, tok);
    const a = await apiInquiry(
      page,
      s.publicId,
      `Please quote ${tok} jute sacks, 50 kg (fictional).`,
    );
    const b = await apiInquiry(
      page,
      s.publicId,
      `Please quote ${tok} jute yarn, 2-ply (fictional).`,
    );
    await supplierMessage(s.api, a, `Thank you. ${tok} sacks ship in 25 days (fictional).`);

    await page.reload();
    await expect(page.getByTestId("inquiry-tab-count-all")).toContainText("2");
    await expect(page.getByTestId("inquiry-tab-count-unread")).toContainText("1");
    await expect(page.getByTestId("inquiry-tab-count-replied")).toContainText("1");
    await expect(page.getByTestId("inquiry-tab-count-awaiting_supplier")).toContainText("1");
    // A11Y-09: tab names read "All 2 inquiries" / "Unread 1 inquiry" (no stray bracket, singular for 1).
    await expect(page.getByTestId("inquiry-tab-all")).toHaveAccessibleName(/^All\s*2 inquiries$/);
    await expect(page.getByTestId("inquiry-tab-unread")).toHaveAccessibleName(
      /^Unread\s*1 inquiry$/,
    );
    await expect(inboxRows(page)).toHaveCount(2);
    const rowA = inboxRows(page).filter({ hasText: a });
    await expect(rowA.getByTestId("unread-count")).toHaveText("1 unread");
    await expect(rowA).toHaveAttribute("href", `/buyer/inquiries/${a}`);
    await checkPage(page);

    await page.getByTestId("inquiry-tab-unread").click();
    await expect(page).toHaveURL(/\/buyer\/inquiries\?tab=unread$/);
    await expect(page.getByTestId("inquiry-tab-unread")).toHaveAttribute("aria-current", "page");
    await expect(inboxRows(page)).toHaveCount(1);
    await expect(inboxRows(page).first()).toHaveAttribute(
      "href",
      `/buyer/inquiries/${a}?tab=unread`,
    );

    await page.getByTestId("inquiry-tab-closed").click();
    await expect(page.getByTestId("inquiry-empty")).toContainText("No closed inquiries");

    await page.goto(`/buyer/inquiries?q=${b}`);
    await expect(page.getByTestId("inquiry-search")).toHaveValue(b);
    await expect(inboxRows(page)).toHaveCount(1);
    await page.goto("/buyer/inquiries?q=zzqqxxnothing");
    await expect(page.getByTestId("inquiry-empty")).toContainText("No inquiries match your search");
  });

  test("@WF-019 split view: list ↔ thread at this width", async ({ page }) => {
    const tok = token();
    await freshBuyer(page, `wf019s-${tok.slice(0, 6)}`);
    const s = await supplierFixture(page, tok);
    const a = await apiInquiry(page, s.publicId, `Please quote ${tok} jute mats (fictional).`);
    const b = await apiInquiry(page, s.publicId, `Please quote ${tok} jute rugs (fictional).`);
    const threadHeading = page.getByTestId("inquiry-detail").getByRole("heading", { level: 1 });
    await page.goto("/buyer/inquiries");
    // A11Y-03: the keyboard opens a thread; focus lands on its heading and the tab title names it.
    await inboxRows(page).filter({ hasText: a }).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`/buyer/inquiries/${a}$`));
    await expect(page.getByTestId("inquiry-detail")).toBeVisible();
    await expect(page).toHaveTitle(new RegExp(`^${a} · .*Inquiry \\| Tenzen\\.shop$`));
    await expect(threadHeading).toBeFocused();
    if (wide()) {
      // Split view: the inbox stays beside the thread with this inquiry marked current.
      await expect(page.getByTestId("inquiry-inbox")).toBeVisible();
      await expect(inboxRows(page).filter({ hasText: a })).toHaveAttribute("aria-current", "true");
      // Row names are short (counterparty, ID, status), the preview is the description (A11Y-09).
      const rowA = inboxRows(page).filter({ hasText: a });
      await expect(rowA).toHaveAccessibleName(new RegExp(a));
      await expect(rowA).not.toHaveAccessibleName(/jute mats/);
      await expect(rowA).toHaveAccessibleDescription(/jute mats/);
      // Another thread from the list: the URL, the title and the focus follow it.
      await inboxRows(page).filter({ hasText: b }).focus();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(new RegExp(`/buyer/inquiries/${b}$`));
      await expect(page).toHaveTitle(new RegExp(`^${b} · `));
      await expect(threadHeading).toBeFocused();
    } else {
      // Phones and tablets: the thread alone; the breadcrumb leads back to the list, focus on its heading.
      await expect(page.getByTestId("inquiry-inbox")).toBeHidden();
      await page
        .getByRole("navigation", { name: /breadcrumb/i })
        .getByRole("link", { name: "Inquiries" })
        .click();
      await expect(page).toHaveURL(/\/buyer\/inquiries$/);
      await expect(inboxRows(page).filter({ hasText: a })).toBeVisible();
      await expect(page.getByRole("heading", { level: 1, name: "Inquiries" })).toBeFocused();
    }
    await checkPage(page);
  });

  test("@WF-019 load failure shows the error state with Try Again", async ({ page }) => {
    const tok = token();
    await freshBuyer(page, `wf019e-${tok.slice(0, 6)}`);
    let fail = true;
    await page.route("**/api/v1/buyer/inquiries?*", (route) =>
      fail
        ? route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({
              error: { code: "INTERNAL_ERROR", message: "x", requestId: "req_wf019" },
            }),
          })
        : route.continue(),
    );
    await page.goto("/buyer/inquiries");
    const err = page.getByTestId("load-error");
    await expect(err).toContainText("Inquiries couldn't load");
    await expect(err).toContainText("req_wf019");
    await expectNoAxeViolations(page);
    fail = false;
    await err.getByRole("button", { name: /Try Again/ }).click();
    await expect(page.getByTestId("inquiry-empty")).toBeVisible();

    // The thread's own load failure (INQ-03).
    const s = await supplierFixture(page, tok);
    const a = await apiInquiry(page, s.publicId, `Please quote ${tok} jute rugs (fictional).`);
    let failDetail = true;
    await page.route(`**/api/v1/buyer/inquiries/${a}`, (route) =>
      failDetail
        ? route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({
              error: { code: "INTERNAL_ERROR", message: "x", requestId: "req_wf019d" },
            }),
          })
        : route.continue(),
    );
    await page.goto(`/buyer/inquiries/${a}`);
    const derr = page
      .getByTestId("load-error")
      .filter({ hasText: "We couldn't load this inquiry" });
    await expect(derr).toContainText("req_wf019d");
    failDetail = false;
    await derr.getByRole("button", { name: /Try Again/ }).click();
    await expect(page.getByTestId("inquiry-detail")).toBeVisible();
  });

  test("@WF-019 another company's inquiry is not found; supplier-only users are denied", async ({
    page,
  }) => {
    const tok = token();
    await freshBuyer(page, `wf019o-${tok.slice(0, 6)}`);
    const s = await supplierFixture(page, tok);
    const theirs = await apiInquiry(
      page,
      s.publicId,
      `Please quote ${tok} jute twine (fictional).`,
    );
    // Another buyer company.
    await page.context().clearCookies();
    await freshBuyer(page, `wf019x-${tok.slice(0, 6)}`);
    await page.goto(`/buyer/inquiries/${theirs}`);
    await expect(page.getByTestId("inquiry-not-found")).toContainText("Inquiry not found");
    await expect(page.getByTestId("inquiry-detail")).toHaveCount(0);
    const res = await page.goto("/buyer/inquiries/not-an-inquiry");
    expect(res?.status()).toBe(404);

    await page.context().clearCookies();
    await signIn(page, SUPPLIER_OWNER);
    for (const path of ["/buyer/inquiries", `/buyer/inquiries/${theirs}`, "/buyer/quotations"]) {
      await page.goto(path);
      await expect(page.getByTestId("permission-denied")).toBeVisible();
      await expect(page.getByTestId("inquiry-inbox")).toHaveCount(0);
      await expect(page.getByTestId("inquiry-detail")).toHaveCount(0);
    }
    await expectNoAxeViolations(page);
  });
});

test.describe("@WF-019 inquiry thread", () => {
  test("@WF-019 read state, message with attachment, internal note never shown, request quotation (INQ-04..07)", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const tok = token();
    await freshBuyer(page, `wf019t-${tok.slice(0, 6)}`);
    const s = await supplierFixture(page, tok);
    const a = await apiInquiry(
      page,
      s.publicId,
      `Please quote ${tok} jute shopping bags (fictional).`,
    );
    await supplierMessage(s.api, a, `Reply ${tok}: 1.45 USD per piece FOB (fictional).`);
    // BR-INQ-09: a supplier-team internal note (SINQ-04 internal) must never reach the buyer.
    const secret = `internalnote${token()}`;
    await supplierMessage(s.api, a, `Note ${secret}: margin is thin (fictional).`, true);

    await openThread(page, a);
    const log = page.getByTestId("message-log");
    await expect(log).toContainText(`Please quote ${tok} jute shopping bags`);
    await expect(log).toContainText(`Reply ${tok}`);
    await expect(log.getByText("New messages")).toBeVisible();
    await expect(page.locator("body")).not.toContainText(secret);
    await expect(page.locator('[data-kind="note"]')).toHaveCount(0);
    const api = await page.request.get(`/api/v1/buyer/inquiries/${a}/messages`);
    expect(await api.text()).not.toContain(secret);
    await expect(page.getByTestId("inquiry-context")).toContainText("750 pc");
    await expect(page.getByText("Request order")).toHaveCount(0);
    await checkPage(page);

    // INQ-06: opening the thread marked the supplier's reply read.
    await expect
      .poll(
        async () =>
          (
            (await (await page.request.get(`/api/v1/buyer/inquiries/${a}`)).json()) as {
              unreadCount: number;
            }
          ).unreadCount,
      )
      .toBe(0);

    // The supplier's reply moved the inquiry to Replied.
    expect(
      (await db.inquiry.findUniqueOrThrow({ where: { publicId: a }, select: { status: true } })).status,
    ).toBe("replied");

    // INQ-05 with an inquiry_attachment (UPL-01/02).
    const composer = page.getByTestId("inquiry-composer");
    await composer.getByRole("button", { name: /Attach Files/ }).click();
    await composer.locator('input[type="file"]').setInputFiles({
      name: "print-guide.pdf",
      mimeType: "application/pdf",
      buffer: PDF_BYTES,
    });
    await expect(composer.getByText("print-guide.pdf")).toBeVisible();
    await expect(
      composer.getByRole("button", { name: /Attach Files \(1\)|Hide Attachments \(1\)/ }),
    ).toBeVisible();
    const text = `Follow-up ${tok}: can you print one colour (fictional)?`;
    await composer.getByRole("textbox", { name: new RegExp(`Reply to`) }).fill(text);
    await composer.getByRole("button", { name: "Send Reply" }).click();
    const mine = log.locator('[data-kind="mine"]').filter({ hasText: text });
    await expect(mine).toBeVisible();
    await expect(mine.getByRole("link", { name: /print-guide\.pdf/ })).toBeVisible();
    await expect(mine.locator("[data-read-state]")).toHaveAttribute("data-read-state", "sent");
    const row = await db.inquiry.findUniqueOrThrow({
      where: { publicId: a },
      select: { id: true },
    });
    const msg = await db.message.findFirstOrThrow({ where: { threadId: row.id, body: text } });
    expect(msg.attachmentFileIds).toHaveLength(1);
    await expect(page.getByTestId("inquiry-attachments")).toContainText("print-guide.pdf");

    // The supplier reads it (SINQ-05) → "Read" after a reload.
    const read = await s.api.post(`/api/v1/supplier/inquiries/${a}/read`, { data: {} });
    expect(read.status(), await read.text()).toBe(200);
    await openThread(page, a);
    await expect(
      page
        .getByTestId("message-log")
        .locator('[data-kind="mine"]')
        .filter({ hasText: text })
        .locator("[data-read-state]"),
    ).toHaveAttribute("data-read-state", "read");

    // INQ-07 request quotation: status unchanged, marker set, supplier notified. The buyer's follow-up after Replied
    // moved the inquiry back to Awaiting Supplier (FF_INQUIRY_STATUS_AUTOMATION, B-05 approved).
    await page.getByTestId("inquiry-request-quotation").click();
    await expect(page.getByTestId("inquiry-notice")).toContainText(
      `Quotation requested from ${s.companyName}`,
    );
    await expect(page.getByTestId("inquiry-quote-requested")).toBeVisible();
    const after = await db.inquiry.findUniqueOrThrow({
      where: { publicId: a },
      select: { quoteRequested: true, status: true },
    });
    expect(after).toEqual({ quoteRequested: true, status: "awaiting_supplier" });
    await checkPage(page);
  });

  test("@WF-019 a failed send keeps the text and offers Retry inline; Retry sends it once (BR-INQ-15)", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const tok = token();
    await freshBuyer(page, `wf019r-${tok.slice(0, 6)}`);
    const s = await supplierFixture(page, tok);
    const a = await apiInquiry(page, s.publicId, `Please quote ${tok} jute sacks (fictional).`);
    await openThread(page, a);

    // The first INQ-05 POST never reaches the server (a dropped connection); later ones go through.
    let fail = true;
    await page.route(`**/api/v1/buyer/inquiries/${a}/messages`, (route) =>
      route.request().method() === "POST" && fail ? route.abort("failed") : route.continue(),
    );
    const composer = page.getByTestId("inquiry-composer");
    const box = composer.getByRole("textbox", { name: /^Reply to/ });
    const text = `Retry ${tok}: can you ship in March (fictional)?`;
    await box.fill(text);
    await composer.getByRole("button", { name: "Send Reply" }).click();

    const failure = composer.getByTestId("composer-send-error");
    await expect(failure.getByRole("alert")).toHaveText(
      "We couldn't reach Tenzen. Check your connection and try again.",
    );
    const retry = failure.getByRole("button", { name: "Retry" });
    await expect(retry).toBeFocused();
    await expect(box).toHaveValue(text);
    await expect(page.getByTestId("message-log").locator('[data-kind="mine"]')).not.toContainText(
      text,
    );
    await checkPage(page);

    fail = false;
    await retry.click();
    const mine = page
      .getByTestId("message-log")
      .locator('[data-kind="mine"]')
      .filter({ hasText: text });
    await expect(mine).toBeVisible();
    await expect(failure).toHaveCount(0);
    // Focus is restored to the message box, emptied for the next message.
    await expect(box).toBeFocused();
    await expect(box).toHaveValue("");
    const row = await db.inquiry.findUniqueOrThrow({
      where: { publicId: a },
      select: { id: true },
    });
    expect(await db.message.count({ where: { threadId: row.id, body: text } })).toBe(1);
    await s.api.dispose();
  });

  test("@WF-019 the supplier's quotation appears as a card → accept → order link (BQT-02/06, D2, D11)", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const tok = token();
    await freshBuyer(page, `wf019q-${tok.slice(0, 6)}`);
    const s = await supplierFixture(page, tok);
    const a = await apiInquiry(page, s.publicId, `Please quote ${tok} jute yarn (fictional).`);
    const qt = await supplierQuote(s.api, a);

    await openThread(page, a);
    await expect(page.getByTestId("inquiry-status").locator("[data-status]")).toHaveAttribute(
      "data-status",
      "quoted",
    );
    const card = page.getByTestId(`quotation-card-${qt}`);
    await expect(card.getByTestId("quotation-status").locator("[data-status]")).toHaveAttribute(
      "data-status",
      "submitted",
    );
    await expect(card).toContainText("$2,400.00");
    await expect(card.getByRole("button", { name: "Request Changes" })).toBeVisible();
    await checkPage(page);

    // Request Changes: an inquiry quotation has no shortlist, so the dialog doesn't promise one (T3-30).
    await card.getByRole("button", { name: "Request Changes" }).click();
    const rev = page.getByRole("dialog", { name: new RegExp(`Request a revision of ${qt}`) });
    await expect(rev).toContainText("The supplier is notified and can send a revised quotation.");
    await expect(rev).not.toContainText("shortlist");
    await rev.getByRole("button", { name: "Go Back" }).click();
    await expect(rev).toBeHidden();

    // View: the T3-23 drawer, read-only here.
    await card.getByRole("button", { name: `View quotation ${qt} from ${s.companyName}` }).click();
    await expect(page.getByTestId("quotation-drawer")).toContainText(qt);
    await expect(page.getByTestId("quotation-drawer-actions")).toHaveCount(0);
    await page.keyboard.press("Escape");

    await card.getByRole("button", { name: "Accept Quotation" }).click();
    const acc = page.getByRole("alertdialog", { name: new RegExp(`Accept quotation ${qt}`) });
    await expect(acc).toContainText("An order is created for the supplier to accept.");
    await expect(acc).not.toContainText("Not Selected");
    await expect(acc).toContainText("Pending Supplier Acceptance");
    await expectNoAxeViolations(page);
    await acc.getByTestId("reason-dialog-confirm").click();
    await expect(acc).toBeHidden();

    const order = await db.order.findFirstOrThrow({
      where: { quotation: { publicId: qt } },
      select: { publicId: true, status: true },
    });
    expect(order.status).toBe("pending_supplier_acceptance");
    const text = `${order.publicId} · Pending Supplier Acceptance`;
    await expect(page.getByTestId("inquiry-notice")).toContainText(text);
    await expect(card.getByTestId("quotation-order")).toHaveText(`Order ${text}`);
    await expect(page.getByTestId("inquiry-order")).toHaveText(`Order ${text}`);
    // the M4 switch shipped in T4-36 (ADR-007 §8 M4 amendment, CTO D11): both order mentions link to WF-026
    // (plain text under D2 before), and "Request order" (D-01, ORD-01) shows for the inquiry's product.
    for (const id of ["quotation-order-link", "inquiry-order-link"])
      await expect(page.getByTestId(id).filter({ visible: true }).first()).toHaveAttribute(
        "href",
        `/buyer/orders/${order.publicId}`,
      );
    // This inquiry names no product, so there is nothing to request an order for (ORD-01 takes product lines).
    await expect(page.getByText("Request order")).toHaveCount(0);
    await expect(card.getByTestId("quotation-status").locator("[data-status]")).toHaveAttribute(
      "data-status",
      "accepted",
    );
    await expect(card.getByRole("button", { name: "Accept Quotation" })).toHaveCount(0);
    await checkPage(page);
  });

  test("@WF-019 convert to RFQ opens the RFQ wizard prefilled (INQ-08)", async ({ page }) => {
    const tok = token();
    await freshBuyer(page, `wf019c-${tok.slice(0, 6)}`);
    const s = await supplierFixture(page, tok);
    const a = await apiInquiry(
      page,
      s.publicId,
      `Please quote ${tok} jute sacks, laminated (fictional).`,
    );
    await openThread(page, a);
    await page.getByTestId("inquiry-convert").click();
    const dlg = page.getByRole("dialog", { name: `Convert ${a} to an RFQ?` });
    await expect(dlg).toBeVisible();
    await expectNoAxeViolations(page);
    await dlg.getByTestId("convert-confirm").click();
    await expect(page).toHaveURL(/\/buyer\/rfqs\/new\?draft=RFQ-\d+$/);
    await expect(page.getByTestId("rfq-prefill-note")).toContainText(`Prefilled from inquiry ${a}`);
    await expect(
      page.getByRole("textbox", { name: /^Description and specifications/ }),
    ).toContainText(`${tok} jute sacks`);
    const row = await db.inquiry.findUniqueOrThrow({
      where: { publicId: a },
      select: { status: true },
    });
    expect(row.status).toBe("converted_rfq");

    // Back on the thread: converted, with the RFQ named; convert and close are no longer offered.
    await openThread(page, a);
    await expect(page.getByTestId("inquiry-rfq")).toContainText(/RFQ-\d+/);
    await expect(page.getByTestId("inquiry-convert")).toHaveCount(0);
    await expect(page.getByTestId("inquiry-request-quotation")).toHaveCount(0);
  });

  test("@WF-019 close (confirm) and report (INQ-09, INQ-10)", async ({ page }) => {
    const tok = token();
    await freshBuyer(page, `wf019r-${tok.slice(0, 6)}`);
    const s = await supplierFixture(page, tok);
    const a = await apiInquiry(page, s.publicId, `Please quote ${tok} jute carpets (fictional).`);
    await openThread(page, a);

    // INQ-10: reason required, then sent; a second report is refused while the first is open.
    await page.getByTestId("inquiry-more").click();
    await page.getByRole("menuitem", { name: "Report" }).click();
    const rep = page.getByRole("dialog", { name: new RegExp(`Report ${a}`) });
    await rep.getByTestId("report-confirm").click();
    await expect(rep.getByText("Choose what's wrong with this inquiry.")).toBeVisible();
    await rep.getByRole("radio", { name: "Off-platform payment attempt" }).click();
    await rep.getByTestId("report-note").fill(`Asked to pay outside Tenzen ${tok} (fictional).`);
    await expectNoAxeViolations(page);
    await rep.getByTestId("report-confirm").click();
    await expect(rep).toBeHidden();
    await expect(page.getByTestId("inquiry-notice")).toContainText(`Inquiry ${a} reported`);
    const row = await db.inquiry.findUniqueOrThrow({
      where: { publicId: a },
      select: { id: true },
    });
    const hit = await db.flagHit.findFirstOrThrow({
      where: { targetType: "inquiry", targetId: row.id },
    });
    expect(hit.reasonCode).toBe("off_platform_payment");
    await page.getByTestId("inquiry-more").click();
    await page.getByRole("menuitem", { name: "Report" }).click();
    const again = page.getByRole("dialog", { name: new RegExp(`Report ${a}`) });
    await again.getByRole("radio", { name: "Spam" }).click();
    await again.getByTestId("report-confirm").click();
    await expect(again.getByRole("alert")).toContainText("already reported this inquiry");
    await again.getByRole("button", { name: "Go Back" }).click();

    // INQ-09: confirm names the inquiry → Closed; the composer says why it's locked.
    await page.getByTestId("inquiry-more").click();
    await page.getByRole("menuitem", { name: "Close Inquiry" }).click();
    const close = page.getByRole("alertdialog", { name: new RegExp(`Close inquiry ${a}`) });
    await expect(close).toContainText("Quotations already sent are not changed.");
    await close.getByTestId("reason-dialog-confirm").click();
    await expect(close).toBeHidden();
    await expect(page.getByTestId("inquiry-status").locator("[data-status]")).toHaveAttribute(
      "data-status",
      "closed",
    );
    await expect(page.getByTestId("inquiry-composer")).toContainText("This inquiry is closed.");
    await expect(page.getByTestId("inquiry-request-quotation")).toHaveCount(0);
    await checkPage(page);
  });
});

test.describe("@WF-019 received quotations", () => {
  test("@WF-019 /buyer/quotations lists RFQ and inquiry quotations with source filter (BQT-01, F-QT-02)", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const tok = token();
    await freshBuyer(page, `wf019l2-${tok.slice(0, 6)}`);
    await page.goto("/buyer/quotations");
    await expect(
      page.getByTestId("quotation-list").getByRole("heading", { level: 1, name: "Quotations" }),
    ).toBeVisible();
    await expect(page.getByTestId("quotation-empty")).toContainText("No quotations yet");
    await checkPage(page);

    const s = await supplierFixture(page, tok);
    const a = await apiInquiry(page, s.publicId, `Please quote ${tok} jute bags (fictional).`);
    const qInq = await supplierQuote(s.api, a);
    // A draft is never listed (BR-QT-09).
    const draft = await s.api.post("/api/v1/supplier/quotations", {
      headers: { "idempotency-key": randomUUID() },
      data: { inquiryId: a, unitPrice: { amountMinor: 300, currency: "USD" } },
    });
    expect([201, 409]).toContain(draft.status());

    await page.reload();
    const rows = page.locator('[data-testid="quotation-source-link"]:visible');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toHaveAttribute("href", `/buyer/inquiries/${a}`);
    await expect(page.getByTestId("quotation-list")).toContainText(qInq);
    await checkPage(page);

    await page.locator('[data-testid="quotation-view"]:visible').first().click();
    await expect(page.getByTestId("quotation-drawer")).toContainText(qInq);
    await expect(page.getByTestId("quotation-drawer-actions")).toHaveCount(0);
    await page.keyboard.press("Escape");

    await page.goto("/buyer/quotations?source=rfq");
    await expect(page.getByTestId("quotation-empty")).toContainText(
      "No quotations from this source",
    );
    await page.goto(`/buyer/quotations?source=inquiry&q=${qInq}`);
    await expect(page.locator('[data-testid="quotation-source-link"]:visible')).toHaveCount(1);
    await page.goto("/buyer/quotations?q=zzqqxxnothing");
    await expect(page.getByTestId("quotation-empty")).toContainText(
      "No quotations match your search",
    );
  });
});

test.describe("@WF-019 C9 inquiry modal link", () => {
  test("@WF-019 the M2 InquiryModal success links to the thread only when INQ-01 returns threadPath", async ({
    page,
  }) => {
    const tok = token();
    await freshBuyer(page, `wf019m-${tok.slice(0, 6)}`);
    const s = await createSupplier({ tag: `inqm-${tok.slice(0, 6)}`, level: "verified" });
    const company = await db.supplierCompany.findUniqueOrThrow({
      where: { id: s.companyId },
      select: { slug: true },
    });
    const profile = `/s/${company.slug}-${s.publicId}`;

    const send = async (message: string) => {
      await page.goto(profile);
      await page.getByTestId("profile-send-inquiry").click();
      const modal = page.getByRole("dialog", { name: "Send inquiry" });
      await modal.getByTestId("inquiry-message").fill(message);
      await modal.getByTestId("inquiry-submit").click();
      return page.getByRole("dialog", { name: "Inquiry sent" });
    };

    // Switch off: the M3 switch is a code-only release switch (ADR-007 §8) that tests cannot turn off, so the
    // real INQ-01 response is given the `threadPath: null` it carries with the switch off (services/inquiries.ts).
    await page.route("**/api/v1/buyer/inquiries", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const res = await route.fetch();
      const json = (await res.json()) as { id: string };
      await route.fulfill({ response: res, json: { ...json, threadPath: null } });
    });
    let done = await send(`Please share your MOQ for ${tok} jute totes (fictional).`);
    await expect(done.getByTestId("inquiry-success-supplier")).toHaveAttribute("href", profile);
    await expect(done.getByTestId("inquiry-success-thread")).toHaveCount(0);
    await expect(done.locator('a[href^="/buyer/inquiries"]')).toHaveCount(0);
    await done.getByTestId("inquiry-success-close").click();
    await page.unroute("**/api/v1/buyer/inquiries");

    // Switch on (the shipped state since T3-30, ADR-007 §8 amendment): the real INQ-01 answers the thread path and
    // the modal links to the thread instead of the supplier.
    const created = page.waitForResponse(
      (r) => r.url().endsWith("/api/v1/buyer/inquiries") && r.request().method() === "POST",
    );
    done = await send(`Please share your lead time for ${tok} jute totes (fictional).`);
    const body = (await (await created).json()) as { id: string; threadPath: string | null };
    expect(body.threadPath).toBe(`/buyer/inquiries/${body.id}`);
    await expect(done.getByTestId("inquiry-success-thread")).toHaveAttribute(
      "href",
      `/buyer/inquiries/${body.id}`,
    );
    await expect(done.getByTestId("inquiry-success-supplier")).toHaveCount(0);
    await done.getByTestId("inquiry-success-thread").click();
    await expect(page).toHaveURL(new RegExp(`/buyer/inquiries/${body.id}$`));
    await expect(page.getByTestId("inquiry-detail")).toBeVisible();
  });
});
