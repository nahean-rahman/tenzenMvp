// WF-044 supplier inquiries list (`/supplier/inquiries`; spec 05 §7; T3-26) and WF-045 inquiry detail
// (`/supplier/inquiries/:id`, served by the INQ-… public id). Covers: tabs with the server's counts, unread state and
// the 24 h reply chip (BR-INQ-11), the assignee filter (me / unassigned / a teammate, BR-INQ-10) and search; the
// thread: reply → status Replied and the buyer sees it (INQ-04), internal note → shown labelled, visible to a teammate
// (SINQ-03) and never to the buyer (INQ-04, BR-INQ-09), an `inquiry_attachment` upload sent with a reply; assign to a
// teammate (SINQ-06); Send Quotation opens the T3-28 composer prefilled; existing quotations link to
// `/supplier/quotations/:id`; close with the confirm dialog (SINQ-07); "Email verified" and the business card only
// when shared; Finance denied (no inquiry access), Logistics read-only, buyer-only user denied, another supplier's
// inquiry → not found (pages and API); the error and empty states; list ↔ detail on phones; axe and no horizontal
// overflow. Every fixture (buyer, supplier, teammates, inquiry, quotation) is new and fictional (16-letter tokens) in
// the run's throwaway database; seed rows are only read. Reached directly: the M3 switch only hides entry
// points (ADR-007 §8), so no switch is turned on here.
import { randomInt, randomUUID } from "node:crypto";
import { expect, request, test, type APIRequestContext, type Page } from "@playwright/test";
import { TEST_PASSWORD, createUser, db, isolateClient } from "../auth/helpers";
import { FLAG_OFF, flagOn } from "../flags";
import { NEEDS_DB, REMOTE, authPost } from "../remote";
import {
  BUYER_OWNER,
  createSupplier,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  originHeader,
  pdfFile,
  pickOption,
  signIn,
  signInFresh,
} from "./helpers";

test.beforeEach(async ({ page }) => {
  test.skip(REMOTE, NEEDS_DB);
  await isolateClient(page);
});

/** 16 random lower-case letters: a word no seed row contains. */
const token = () =>
  Array.from({ length: 16 }, () => String.fromCharCode(97 + randomInt(26))).join("");
const ip = () => `10.${randomInt(1, 255)}.${randomInt(0, 256)}.${randomInt(1, 255)}`;

/** A signed-in API session for a fictional account (own client IP: the auth rate limit is per IP). */
async function apiSession(email: string): Promise<APIRequestContext> {
  const use = test.info().project.use;
  const ctx = await request.newContext({
    baseURL: use.baseURL,
    extraHTTPHeaders: {
      ...(use.extraHTTPHeaders ?? {}),
      "x-forwarded-for": ip(),
      origin: new URL(use.baseURL ?? "http://localhost:3100").origin,
    },
  });
  const res = await authPost(ctx, "/api/auth/sign-in/email", {
    data: { email, password: TEST_PASSWORD },
  });
  expect(res.status(), `sign-in for ${email}`).toBe(200);
  return ctx;
}

/** A fictional buyer company owner (API session only). Company name: `<tag> GmbH (fictional)`. */
async function fixtureBuyer(tok: string) {
  const tag = `inq-buyer-${tok.slice(0, 6)}`;
  const u = await createUser({ tag, name: "Lena Fischer (fictional)", buyerCompany: true });
  return { ...u, companyName: `${tag} GmbH (fictional)`, api: await apiSession(u.email) };
}

/** INQ-01 through the buyer API. */
async function sendInquiry(
  buyer: APIRequestContext,
  supplierId: string,
  message: string,
  extra: { quantity?: number; unit?: string; shareBusinessCard?: boolean } = {},
) {
  const res = await buyer.post("/api/v1/buyer/inquiries", {
    data: { supplierId, message, ...extra },
  });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

type Msg = { body: string; isInternal: boolean; attachments: { fileName: string }[] };
const buyerThread = async (buyer: APIRequestContext, id: string) => {
  const res = await buyer.get(`/api/v1/buyer/inquiries/${id}/messages?limit=100`);
  expect(res.status()).toBe(200);
  return ((await res.json()) as { items: Msg[] }).items;
};
const supplierThread = async (api: APIRequestContext, id: string) => {
  const res = await api.get(`/api/v1/supplier/inquiries/${id}/messages?limit=100`);
  expect(res.status()).toBe(200);
  return ((await res.json()) as { items: Msg[] }).items;
};
const inquiryRow = (publicId: string) =>
  db.inquiry.findFirstOrThrow({
    where: { publicId },
    select: { status: true, assignedToId: true, closedAt: true, firstRepliedAt: true },
  });

/** Signs another fictional account in on this page (the previous session's cookies are dropped first). */
async function switchTo(page: Page, email: string) {
  await page.context().clearCookies();
  await signInFresh(page, email);
}

async function checkPage(page: Page) {
  await expectNoHorizontalOverflow(page);
  await expectNoAxeViolations(page);
}

const wide = (page: Page) => (page.viewportSize()?.width ?? 0) >= 1200;
/** The row link of one inquiry in the inbox. */
const row = (page: Page, id: string) =>
  page.getByTestId("inquiry-inbox").getByRole("link").filter({ hasText: id });

test.describe("@WF-044 @WF-045 supplier inquiries (T3-26)", () => {
  test("@WF-044 list: tabs with counts, unread, 24 h reply chip, assignee filter, search; list ↔ detail", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const tok = token();
    const buyer = await fixtureBuyer(tok);
    const s = await createSupplier({
      tag: `inq-${tok.slice(0, 6)}`,
      level: "verified",
      members: ["sales"],
    });
    const first = await sendInquiry(
      buyer.api,
      s.publicId,
      `Please quote ${tok} jute shopping bags with a one-colour logo (fictional).`,
      { quantity: 5000, unit: "pcs" },
    );
    const second = await sendInquiry(
      buyer.api,
      s.publicId,
      `Sample request for laminated jute totes, reference ${tok} (fictional).`,
    );
    // The second inquiry goes to the sales teammate (SINQ-06 through the owner's API session).
    const owner = await apiSession(s.owner.email);
    const assign = await owner.post(`/api/v1/supplier/inquiries/${second}/assign`, {
      data: { assigneeUserId: s.members.sales!.id },
    });
    expect(assign.status(), await assign.text()).toBe(200);

    await signInFresh(page, s.owner.email);
    await page.goto("/supplier/inquiries");
    await expect(page.getByRole("heading", { level: 1, name: "Inquiries" })).toBeVisible();
    await expect(page.getByTestId("inquiry-tab-count-all")).toContainText("2");
    await expect(page.getByTestId("inquiry-tab-count-unread")).toContainText("2");
    await expect(page.getByTestId("inquiry-tab-count-awaiting_supplier")).toContainText("2");
    await expect(page.getByTestId("inquiry-tab-count-replied")).toContainText("0");
    await expect(page.getByTestId("inquiry-tab-count-closed")).toContainText("0");
    const firstRow = row(page, first);
    await expect(firstRow).toContainText(buyer.companyName);
    await expect(firstRow.getByTestId("unread-count")).toHaveText("1 unread");
    // BR-INQ-11: unanswered, received just now → "Reply within 24 h".
    await expect(firstRow.locator("[data-reply-due]")).toHaveText(/^Reply within \d+ h$/);
    await expect(row(page, second)).toContainText("sales member (fictional)");
    // FF_SUPPLIER_METRICS is off: no response-rate percentage.
    await expect(page.getByTestId("inquiry-response-rate")).toHaveCount(0);
    await checkPage(page);

    // Assignee filter (BR-INQ-10): unassigned, a teammate, me.
    await pickOption(page, "Assignee", "Unassigned");
    await expect(page).toHaveURL(/assignee=unassigned/);
    await expect(row(page, first)).toBeVisible();
    await expect(row(page, second)).toHaveCount(0);
    await pickOption(page, "Assignee", "sales member (fictional)");
    await expect(page).toHaveURL(new RegExp(`assignee=${s.members.sales!.id}`));
    await expect(row(page, second)).toBeVisible();
    await expect(row(page, first)).toHaveCount(0);
    await pickOption(page, "Assignee", "Assigned to me");
    await expect(page.getByTestId("inquiry-empty")).toContainText("No inquiries for this assignee");
    await checkPage(page);
    await page.getByRole("link", { name: "Show All Inquiries" }).click();
    await expect(page).toHaveURL(/\/supplier\/inquiries$/);

    // Tabs: Replied is empty; search by the inquiry id narrows to one row.
    await page.getByTestId("inquiry-tab-replied").click();
    await expect(page.getByTestId("inquiry-empty")).toContainText("No replied inquiries");
    await page.getByTestId("inquiry-tab-all").click();
    await expect(page.getByTestId("inquiry-tab-all")).toHaveAttribute("aria-current", "page");
    await expect(row(page, second)).toBeVisible();
    await page.getByTestId("inquiry-search").fill(first);
    await page.getByRole("button", { name: "Search inquiries" }).click();
    await expect(page).toHaveURL(new RegExp(`q=${first}`));
    await expect(row(page, first)).toBeVisible();
    await expect(row(page, second)).toHaveCount(0);

    // List ↔ detail: the thread opens; phones show only the thread and go back by the breadcrumb.
    await row(page, first).click();
    await expect(page).toHaveURL(new RegExp(`/supplier/inquiries/${first}\\?q=${first}$`));
    await expect(page.getByRole("heading", { level: 1, name: buyer.companyName })).toBeVisible();
    if (wide(page)) {
      await expect(page.getByTestId("inquiry-inbox")).toBeVisible();
      await expect(row(page, first)).toHaveAttribute("aria-current", "true");
    } else {
      await expect(page.getByTestId("inquiry-inbox")).toBeHidden();
    }
    await checkPage(page);
    // Opening the thread marks the buyer's message read (SINQ-05).
    await expect
      .poll(async () => {
        const res = await page.request.get(`/api/v1/supplier/inquiries/${first}`);
        return ((await res.json()) as { unreadCount: number }).unreadCount;
      })
      .toBe(0);
    await page
      .getByRole("navigation", { name: "Breadcrumb" })
      .getByRole("link", { name: "Inquiries" })
      .click();
    await expect(page).toHaveURL(new RegExp(`/supplier/inquiries\\?q=${first}$`));
    await expect(row(page, first).getByTestId("unread-count")).toHaveCount(0);
    await owner.dispose();
    await buyer.api.dispose();
  });

  test("@WF-045 reply → Replied and the buyer sees it; internal note for the team only; attachment", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const tok = token();
    const buyer = await fixtureBuyer(tok);
    const s = await createSupplier({
      tag: `inq-r-${tok.slice(0, 6)}`,
      level: "verified",
      members: ["sales"],
    });
    const id = await sendInquiry(
      buyer.api,
      s.publicId,
      `We need 5,000 bags ${tok}. Can you share price and sample lead time? (fictional)`,
      { quantity: 5000, unit: "pcs", shareBusinessCard: true },
    );
    await signInFresh(page, s.owner.email);
    await page.goto(`/supplier/inquiries/${id}`);
    await expect(page.getByRole("heading", { level: 1, name: buyer.companyName })).toBeVisible();
    // A11Y-03: the tab title names the record, and the thread heading takes focus on arrival.
    await expect(page).toHaveTitle(new RegExp(`^${id} · .*Inquiry \\| Tenzen\\.shop$`));
    await expect(page.getByRole("heading", { level: 1, name: buyer.companyName })).toBeFocused();
    await expect(page.getByTestId("inquiry-status")).toContainText("Sent");
    await expect(page.getByTestId("inquiry-reply-due")).toContainText("reply within 24 h");
    await expect(page.getByTestId("inquiry-reply-due")).not.toContainText("%");
    await expect(page.getByTestId("inquiry-thread")).toContainText(`We need 5,000 bags ${tok}`);
    // Buyer information: "Email verified" and the shared business card.
    await expect(page.getByTestId("inquiry-email-verified")).toHaveText("Email verified");
    await expect(page.getByTestId("inquiry-contact")).toContainText("Lena Fischer (fictional)");
    await expect(page.getByTestId("inquiry-contact")).toContainText(buyer.email);
    await expect(page.getByTestId("inquiry-request")).toContainText("5,000 pcs");
    // Saved replies follow FF_SAVED_REPLIES (B-73; the panel itself is tested below). Convert to order (SINQ-08, D7)
    // is offered on this open inquiry since the M4 switch shipped (T4-36, ADR-007 §8 M4 amendment, CTO D11; hidden
    // before); its drawer and the Draft it creates are covered in e2e/supplier/wf-045-convert-to-order.spec.ts.
    await expect(page.getByTestId("saved-replies")).toHaveCount((await flagOn("FF_SAVED_REPLIES")) ? 1 : 0);
    await expect(page.getByRole("button", { name: /Convert to order/i })).toHaveCount(1);
    await checkPage(page);

    // Reply with an attachment → status Replied; the buyer's thread has it.
    const composer = page.getByTestId("inquiry-composer");
    await composer.getByRole("button", { name: "Attach Files" }).click();
    await composer.locator('input[type="file"]').setInputFiles(pdfFile(`price-list-${tok}.pdf`));
    await expect(composer.locator('[data-status="done"]')).toContainText(`price-list-${tok}.pdf`, {
      timeout: 15_000,
    });
    const reply = `Price is USD 1.45 per bag for ${tok}; samples in 7 days (fictional).`;
    await composer.getByRole("textbox", { name: `Reply to ${buyer.companyName}` }).fill(reply);
    await composer.getByRole("button", { name: "Send Reply" }).click();
    await expect(page.getByTestId("inquiry-status")).toContainText("Replied", { timeout: 15_000 });
    // A11Y-02: after sending, focus is back in the message box for the next message.
    await expect(
      composer.getByRole("textbox", { name: `Reply to ${buyer.companyName}` }),
    ).toBeFocused();
    await expect(page.getByTestId("inquiry-thread")).toContainText(reply);
    await expect(
      page
        .getByTestId("inquiry-thread")
        .getByRole("link", { name: new RegExp(`price-list-${tok}`) }),
    ).toBeVisible();
    await expect(page.getByTestId("inquiry-reply-due")).toHaveCount(0);
    expect((await inquiryRow(id)).status).toBe("replied");
    const seen = await buyerThread(buyer.api, id);
    const sent = seen.find((m) => m.body === reply);
    expect(sent, "the buyer sees the reply").toBeTruthy();
    expect(sent!.attachments.map((a) => a.fileName)).toEqual([`price-list-${tok}.pdf`]);

    // Internal note: composer mode switch, clearly labelled in the thread.
    await composer.getByRole("radio", { name: "Internal Note" }).click();
    await expect(composer.locator("form")).toHaveAttribute("data-mode", "note");
    const note = `Check ${tok} logo colours with the print team before quoting.`;
    const noteBox = composer.getByRole("textbox", {
      name: "Internal note — only your team can see this",
    });
    await noteBox.fill(note);
    // A11Y-02: Ctrl+Enter sends from the keyboard and focus stays in the box.
    await noteBox.press("Control+Enter");
    const noteCard = page
      .getByTestId("inquiry-thread")
      .locator('li[data-kind="note"]')
      .filter({ hasText: note });
    await expect(noteCard).toContainText("Internal note — only your team can see this");
    await expect(noteBox).toBeFocused();
    await expect(noteBox).toHaveValue("");
    // A note never changes the status.
    await expect(page.getByTestId("inquiry-status")).toContainText("Replied");
    await checkPage(page);

    // Visible to a teammate (SINQ-03), never to the buyer (INQ-04).
    const sales = await apiSession(s.members.sales!.email);
    const team = await supplierThread(sales, id);
    expect(team.find((m) => m.body === note)?.isInternal).toBe(true);
    const buyerView = await buyerThread(buyer.api, id);
    expect(buyerView.some((m) => m.body.includes(note) || m.isInternal)).toBe(false);
    expect(buyerView).toHaveLength(2);
    // The teammate's screen shows the note too.
    await switchTo(page, s.members.sales!.email);
    await page.goto(`/supplier/inquiries/${id}`);
    await expect(
      page.getByTestId("inquiry-thread").locator('li[data-kind="note"]').filter({ hasText: note }),
    ).toBeVisible();
    await sales.dispose();
    await buyer.api.dispose();
  });

  test("@WF-045 a failed reply keeps the text and offers Retry inline; Retry sends it once (BR-INQ-15)", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const tok = token();
    const buyer = await fixtureBuyer(tok);
    const s = await createSupplier({ tag: `inq-f-${tok.slice(0, 6)}`, level: "verified" });
    const id = await sendInquiry(buyer.api, s.publicId, `We need 2,000 sacks ${tok} (fictional).`);
    await signInFresh(page, s.owner.email);
    await page.goto(`/supplier/inquiries/${id}`);
    await expect(page.getByRole("heading", { level: 1, name: buyer.companyName })).toBeVisible();

    // The first SINQ-04 POST never reaches the server (a dropped connection); later ones go through.
    let fail = true;
    await page.route(`**/api/v1/supplier/inquiries/${id}/messages`, (route) =>
      route.request().method() === "POST" && fail ? route.abort("failed") : route.continue(),
    );
    const composer = page.getByTestId("inquiry-composer");
    const box = composer.getByRole("textbox", { name: `Reply to ${buyer.companyName}` });
    const reply = `Retry ${tok}: USD 1.30 per sack FOB (fictional).`;
    await box.fill(reply);
    await composer.getByRole("button", { name: "Send Reply" }).click();

    const failure = composer.getByTestId("composer-send-error");
    await expect(failure.getByRole("alert")).toHaveText(
      "We couldn't reach Tenzen. Check your connection and try again.",
    );
    const retry = failure.getByRole("button", { name: "Retry" });
    await expect(retry).toBeFocused();
    await expect(box).toHaveValue(reply);
    await expect(page.getByTestId("inquiry-status")).toContainText("Sent");
    expect((await inquiryRow(id)).firstRepliedAt).toBeNull();
    await checkPage(page);

    fail = false;
    await retry.click();
    await expect(page.getByTestId("inquiry-status")).toContainText("Replied", { timeout: 15_000 });
    await expect(page.getByTestId("inquiry-thread")).toContainText(reply);
    await expect(failure).toHaveCount(0);
    // Focus is restored to the message box, emptied for the next message.
    await expect(box).toBeFocused();
    await expect(box).toHaveValue("");
    const seen = await buyerThread(buyer.api, id);
    expect(seen.filter((m) => m.body === reply)).toHaveLength(1);
    await buyer.api.dispose();
  });

  test("@WF-045 assign to a teammate, Send Quotation opens the composer, quotations listed, close", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const tok = token();
    const buyer = await fixtureBuyer(tok);
    const s = await createSupplier({
      tag: `inq-a-${tok.slice(0, 6)}`,
      level: "verified",
      members: ["sales"],
    });
    const id = await sendInquiry(
      buyer.api,
      s.publicId,
      `Please quote ${tok} jute yarn, 2-ply, natural colour (fictional).`,
      { quantity: 750, unit: "kg" },
    );
    await signInFresh(page, s.owner.email);
    await page.goto(`/supplier/inquiries/${id}`);
    await expect(page.getByRole("heading", { level: 1, name: buyer.companyName })).toBeVisible();
    // Not shared: no business card.
    await expect(page.getByTestId("inquiry-contact")).toHaveCount(0);
    await expect(page.getByTestId("inquiry-contact-hidden")).toBeVisible();

    // Assign (SINQ-06).
    await pickOption(page, "Assigned to", "sales member (fictional)");
    await expect(page.getByTestId("inquiry-notice")).toContainText(
      "Assigned to sales member (fictional)",
    );
    await expect.poll(async () => (await inquiryRow(id)).assignedToId).toBe(s.members.sales!.id);
    await checkPage(page);

    // Send Quotation → the T3-28 composer prefilled from the inquiry.
    await page.getByTestId("inquiry-send-quotation").click();
    await expect(page).toHaveURL(new RegExp(`/supplier/quotations/new\\?inquiry=${id}$`));
    await expect(page.getByTestId("quotation-source-line")).toContainText(id);
    await expect(page.getByRole("textbox", { name: /^Quantity/ })).toHaveValue("750");
    await expect(page.getByTestId("quotation-unit")).toHaveValue("kg");

    // A quotation on the inquiry (SQT-02 draft) is listed with a link to it.
    const created = await page.request.post("/api/v1/supplier/quotations", {
      headers: { ...originHeader(page), "idempotency-key": randomUUID() },
      data: { inquiryId: id, unitPrice: { amountMinor: 320, currency: "USD" } },
    });
    expect(created.status(), await created.text()).toBe(201);
    const qt = ((await created.json()) as { id: string }).id;
    await page.goto(`/supplier/inquiries/${id}`);
    const card = page.getByTestId(`inquiry-quotation-${qt}`);
    await expect(card).toContainText("Draft");
    await expect(card).toContainText("$2,400.00");
    await card.getByRole("link", { name: new RegExp(qt) }).click();
    await expect(page).toHaveURL(new RegExp(`/supplier/quotations/${qt}$`));
    await page.goBack();

    // Close inquiry (SINQ-07) after the confirm dialog.
    await page.getByTestId("inquiry-close").click();
    const dialog = page.getByRole("alertdialog", { name: new RegExp(`Close inquiry ${id}`) });
    await expect(dialog).toBeVisible();
    await expectNoAxeViolations(page);
    await dialog.getByTestId("reason-dialog-confirm").click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("inquiry-status")).toContainText("Closed");
    await expect(page.getByTestId("inquiry-notice")).toContainText(`Inquiry ${id} is closed`);
    await expect(page.getByTestId("inquiry-composer")).toContainText(
      "This inquiry is closed, so replies and internal notes are turned off.",
    );
    await expect(page.getByTestId("inquiry-close")).toHaveCount(0);
    await expect(page.getByTestId("inquiry-send-quotation")).toHaveCount(0);
    const closed = await inquiryRow(id);
    expect(closed.status).toBe("closed");
    expect(closed.closedAt).not.toBeNull();
    await checkPage(page);
    await buyer.api.dispose();
  });

  test("@WF-044 @WF-045 permissions: Finance denied, Logistics read-only, buyer-only denied, another supplier's inquiry not found", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const tok = token();
    const buyer = await fixtureBuyer(tok);
    const s = await createSupplier({
      tag: `inq-p-${tok.slice(0, 6)}`,
      level: "verified",
      members: ["finance", "logistics"],
    });
    const id = await sendInquiry(
      buyer.api,
      s.publicId,
      `Permission check inquiry ${tok} about jute rugs (fictional).`,
    );

    // Finance: no inquiry access (ROLES).
    await signInFresh(page, s.members.finance!.email);
    for (const path of ["/supplier/inquiries", `/supplier/inquiries/${id}`]) {
      await page.goto(path);
      await expect(page.getByTestId("permission-denied")).toBeVisible();
      await expect(page.getByTestId("inquiry-inbox")).toHaveCount(0);
      await expect(page.getByTestId("inquiry-detail")).toHaveCount(0);
    }
    await checkPage(page);
    expect((await page.request.get("/api/v1/supplier/inquiries")).status()).toBe(403);
    expect((await page.request.get(`/api/v1/supplier/inquiries/${id}`)).status()).toBe(403);

    // Logistics: reads, but cannot reply, note, assign, close or quote.
    await switchTo(page, s.members.logistics!.email);
    await page.goto(`/supplier/inquiries/${id}`);
    await expect(page.getByTestId("inquiry-thread")).toContainText(
      `Permission check inquiry ${tok}`,
    );
    await expect(page.getByTestId("inquiry-composer")).toContainText(
      "Your role can read this inquiry but not reply.",
    );
    await expect(page.getByTestId("inquiry-actions")).toHaveCount(0);
    // No supplier.quotations.write: no Send Quotation (no button that ends in a denial, T3-30).
    await expect(page.getByTestId("inquiry-send-quotation")).toHaveCount(0);
    await expect(page.getByText("Send Quotation")).toHaveCount(0);
    await expect(page.getByTestId("inquiry-assignee")).toHaveText("Unassigned");
    await checkPage(page);
    const post = await page.request.post(`/api/v1/supplier/inquiries/${id}/messages`, {
      headers: originHeader(page),
      data: { body: "Not allowed (fictional)." },
    });
    expect(post.status()).toBe(403);
    const close = await page.request.post(`/api/v1/supplier/inquiries/${id}/close`, {
      headers: originHeader(page),
      data: {},
    });
    expect(close.status()).toBe(403);

    // Another supplier's owner: not found (page and API).
    const other = await createSupplier({ tag: `inq-o-${tok.slice(0, 6)}`, level: "verified" });
    await switchTo(page, other.owner.email);
    await page.goto(`/supplier/inquiries/${id}`);
    await expect(page.getByTestId("inquiry-not-found")).toContainText("Inquiry not found");
    await expect(page.getByTestId("inquiry-thread")).toHaveCount(0);
    await checkPage(page);
    expect((await page.request.get(`/api/v1/supplier/inquiries/${id}`)).status()).toBe(404);
    expect((await page.request.get(`/api/v1/supplier/inquiries/${id}/messages`)).status()).toBe(
      404,
    );

    // Buyer-only user: the supplier portal denies.
    await page.context().clearCookies();
    await signIn(page, BUYER_OWNER);
    await page.goto("/supplier/inquiries");
    await expect(page.getByTestId("permission-denied")).toBeVisible();
    await expect(page.getByTestId("inquiry-inbox")).toHaveCount(0);
    expect((await page.request.get("/api/v1/supplier/inquiries")).status()).toBe(403);
    await buyer.api.dispose();
  });

  test("@WF-044 @WF-045 error state with Try Again, empty state, unknown inquiry", async ({
    page,
  }) => {
    const tok = token();
    const s = await createSupplier({ tag: `inq-e-${tok.slice(0, 6)}`, level: "verified" });
    await signInFresh(page, s.owner.email);
    let fail = true;
    const body = JSON.stringify({
      error: { code: "INTERNAL_ERROR", message: "x", requestId: "req_wf044" },
    });
    await page.route("**/api/v1/supplier/inquiries?*", (route) =>
      fail
        ? route.fulfill({ status: 500, contentType: "application/json", body })
        : route.continue(),
    );
    await page.goto("/supplier/inquiries");
    const err = page.getByTestId("load-error");
    await expect(err).toContainText("Inquiries couldn't load");
    await expect(err).toContainText("req_wf044");
    await checkPage(page);
    fail = false;
    await err.getByRole("button", { name: /Try Again/ }).click();
    await expect(page.getByTestId("inquiry-empty")).toContainText("No inquiries yet");
    await checkPage(page);

    await page.route("**/api/v1/supplier/inquiries/INQ-*", (route) =>
      route.fulfill({ status: 500, contentType: "application/json", body }),
    );
    await page.goto("/supplier/inquiries/INQ-1001");
    await expect(page.getByTestId("load-error")).toContainText("We couldn't load this inquiry");
    await checkPage(page);
    await page.unroute("**/api/v1/supplier/inquiries/INQ-*");
    await page.goto("/supplier/inquiries/INQ-99999999");
    await expect(page.getByTestId("inquiry-not-found")).toContainText("Inquiry not found");
    await page.goto("/supplier/inquiries/not-an-id");
    await expect(page.getByTestId("inquiry-not-found")).toContainText("Inquiry not found");
    await checkPage(page);
  });
});

test.describe("@WF-045 saved replies (B-73, FF_SAVED_REPLIES; approved D-31)", () => {
  test("@WF-045 add a saved reply, insert it into the reply, edit it and delete it; viewers get no panel", async ({ page }) => {
    test.skip(!(await flagOn("FF_SAVED_REPLIES")), FLAG_OFF("FF_SAVED_REPLIES"));
    test.setTimeout(120_000);
    const tok = token();
    const buyer = await fixtureBuyer(tok);
    const s = await createSupplier({ tag: `inq-sr-${tok.slice(0, 6)}`, level: "verified", members: ["viewer"] });
    const id = await sendInquiry(buyer.api, s.publicId, `Price for 2,000 bags ${tok}? (fictional)`);
    await signInFresh(page, s.owner.email);
    await page.goto(`/supplier/inquiries/${id}`);
    const panel = page.getByTestId("saved-replies");
    await expect(panel.getByRole("heading", { name: "Saved Replies" })).toBeVisible();
    await expect(panel.getByTestId("saved-replies-empty")).toBeVisible();

    // Manage → add (SINQ-10).
    await panel.getByTestId("saved-replies-manage").click();
    const dlg = page.getByRole("dialog", { name: "Saved replies" });
    const text = `Sample lead time is 7 days ${tok}.`;
    await dlg.getByTestId("saved-reply-body").fill(text);
    await dlg.getByTestId("saved-reply-save").click();
    await expect(dlg.getByTestId("saved-reply-row")).toContainText(text);
    await expectNoAxeViolations(page);
    await dlg.getByRole("button", { name: "Done" }).first().click();
    await expect(dlg).toBeHidden();
    await expect(panel.getByTestId("saved-reply")).toContainText(text);

    // Insert puts it into the reply box, editable; sending posts it (SINQ-04).
    const box = page.getByTestId("inquiry-composer").getByRole("textbox");
    await box.fill("Hello,");
    await panel.getByRole("button", { name: new RegExp(`Insert saved reply`) }).click();
    await expect(box).toHaveValue(`Hello,\n\n${text}`);
    await page.getByTestId("inquiry-composer").getByRole("button", { name: /Send/ }).click();
    await expect(page.getByTestId("inquiry-thread")).toContainText(text);
    expect((await buyerThread(buyer.api, id)).map((m) => m.body)).toContain(`Hello,\n\n${text}`);
    await checkPage(page);

    // Edit (SINQ-11, version) and delete (SINQ-12).
    await panel.getByTestId("saved-replies-manage").click();
    await dlg.getByTestId("saved-reply-edit").click();
    await dlg.getByTestId("saved-reply-body").fill(`${text} Courier extra.`);
    await dlg.getByTestId("saved-reply-save").click();
    await expect(dlg.getByTestId("saved-reply-row")).toContainText("Courier extra.");
    await dlg.getByTestId("saved-reply-delete").click();
    const del = page.getByRole("alertdialog", { name: "Delete this saved reply?" });
    await del.getByRole("button", { name: "Delete" }).click();
    await expect(del).toBeHidden();
    await expect(dlg.getByTestId("saved-reply-row")).toHaveCount(0);
    await dlg.getByRole("button", { name: "Done" }).first().click();
    await expect(panel.getByTestId("saved-replies-empty")).toBeVisible();
    expect(await db.savedReply.count({ where: { supplierId: s.companyId } })).toBe(0);

    // A viewer (no supplier.inquiries.write) reads the inquiry without the panel.
    await switchTo(page, s.members.viewer!.email);
    await page.goto(`/supplier/inquiries/${id}`);
    await expect(page.getByTestId("inquiry-thread")).toBeVisible();
    await expect(page.getByTestId("saved-replies")).toHaveCount(0);
    await buyer.api.dispose();
  });
});
