// QA T3-33 gap-fill for the supplier M3 screens WF-044..WF-048 (spec 05 §7–9, spec 10, CTO D5, ROLES_AND_PERMISSIONS
// supplier.inquiries/rfqs/quotations keys). The T3-26..T3-28 specs cover the main journeys; this file adds what they
// left untested:
//   1. CTO D5 tabs end to end: Not Selected and Rejected rows both under Rejected with their exact badges, Accepted with
//      "View Order" to the created order (the M4 switch, T4-36; plain text under D2 before), an open quotation
//      whose validity passed listed under Expired (effective status, ADR-008 item 6) and not under Submitted, the
//      server's tab counts, search by quotation id, and the Draft row's Edit link and Delete Draft (SQT-08).
//   2. Per-role buttons (T3-27 follow-up, fixed in 2db627a: no button that ends in a denial): Owner, Manager and Sales
//      get Quote Now (feed and detail), Send Quotation, Withdraw / Edit / Delete Draft and the composer; Logistics and
//      Viewer get no Quote Now and no Send Quotation; Viewer and Finance read the quotation list and detail without any
//      write action (and SQT-06 answers 403); the link to an existing quotation follows supplier.quotations.view
//      (Viewer: a link; Logistics: plain text).
//   3. The quote lock for a suspended company: the server's reason, Quote Now disabled, and no "Go to Verification"
//      (verification cannot lift a suspension).
//   4. The loading state (spec 10 skeleton) of every WF-044..048 page while its API is pending.
// Every fixture (buyers, suppliers, members, RFQs, inquiries, quotations) is new and fictional (16-letter tokens) in
// the run's throwaway database; seed rows are only read. Pages are reached directly (ADR-007 §8).
import { randomInt, randomUUID } from "node:crypto";
import { expect, request, test, type APIRequestContext, type Page } from "@playwright/test";
import { TEST_PASSWORD, createUser, db, isolateClient } from "../auth/helpers";
import { NEEDS_DB, REMOTE, authPost } from "../remote";
import {
  createSupplier,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  originHeader,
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
const isoDay = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

/** A signed-in API session for a fictional account (own client IP: the auth rate limit is per IP). */
async function apiSession(email: string): Promise<APIRequestContext> {
  const use = test.info().project.use;
  const ctx = await request.newContext({
    baseURL: use.baseURL,
    extraHTTPHeaders: {
      ...(use.extraHTTPHeaders ?? {}),
      "x-forwarded-for": ip(),
      origin: new URL(use.baseURL!).origin,
    },
  });
  const res = await authPost(ctx, "/api/auth/sign-in/email", {
    data: { email, password: TEST_PASSWORD },
  });
  expect(res.status(), `sign-in for ${email}`).toBe(200);
  return ctx;
}

async function fixtureBuyer(tok: string) {
  const tag = `qa33b-${tok}`;
  const u = await createUser({ tag, name: "Lena Fischer (fictional)", buyerCompany: true });
  return { ...u, companyName: `${tag} GmbH (fictional)`, api: await apiSession(u.email) };
}

/** RFQ-01 + RFQ-03 through the buyer API (the title carries the token, so `?q=<token>` finds it). */
async function publishedRfq(
  buyer: APIRequestContext,
  title: string,
  extra: { visibility?: "invited"; invitedSupplierIds?: string[] } = {},
) {
  const cat = await db.category.findFirstOrThrow({
    where: { status: "active", visibility: "public", parentId: null },
    orderBy: { position: "asc" },
  });
  const res = await buyer.post("/api/v1/buyer/rfqs", {
    headers: { "idempotency-key": randomUUID() },
    data: {
      title,
      categoryId: cat.id,
      description: "<p>Natural jute tote bags, 40 x 35 cm, two-colour logo print (fictional).</p>",
      quantity: 2000,
      unit: "pcs",
      targetUnitPrice: { amountMinor: 150, currency: "USD" },
      destinationCountry: "DE",
      destinationPort: "Hamburg",
      incoterm: "FOB",
      deadline: `${isoDay(20)}T12:00:00.000Z`,
      ...extra,
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  const rfq = (await res.json()) as { id: string; title: string };
  const p = await buyer.post(`/api/v1/buyer/rfqs/${rfq.id}/publish`, { data: {} });
  expect(p.status(), await p.text()).toBe(200);
  return rfq;
}

/** SQT-02 (+ SQT-05) through the supplier API, on an RFQ or an inquiry. */
async function apiQuotation(
  supplier: APIRequestContext,
  source: { rfqId: string } | { inquiryId: string },
  submit: boolean,
) {
  const c = await supplier.post("/api/v1/supplier/quotations", {
    headers: { "idempotency-key": randomUUID() },
    data: {
      ...source,
      unitPrice: { amountMinor: 145, currency: "USD" },
      moq: 500,
      leadTimeDays: 30,
      port: "Chattogram",
      notes: "Natural jute, laminated inside (fictional).",
    },
  });
  expect(c.status(), await c.text()).toBe(201);
  const q = (await c.json()) as { id: string };
  if (submit) {
    const s = await supplier.post(`/api/v1/supplier/quotations/${q.id}/submit`, { data: {} });
    expect(s.status(), await s.text()).toBe(200);
  }
  return q.id;
}

async function sendInquiry(buyer: APIRequestContext, supplierId: string, message: string) {
  const res = await buyer.post("/api/v1/buyer/inquiries", {
    data: { supplierId, message, quantity: 750, unit: "kg" },
  });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

const headRow = (publicId: string) =>
  db.quotation.findFirstOrThrow({
    where: { publicId, parentQuotationId: null },
    select: { id: true, status: true },
  });

async function checkPage(page: Page) {
  await expectNoHorizontalOverflow(page);
  await expectNoAxeViolations(page);
}

async function switchTo(page: Page, email: string) {
  await page.context().clearCookies();
  await signInFresh(page, email);
}

/** The visible row-actions cell of one quotation (table or card layout). */
const rowActions = (page: Page, id: string) =>
  page.locator(`[data-testid="quotation-actions-${id}"]:visible`);
/** The visible row / card that holds one quotation. */
const rowOf = (page: Page, id: string) =>
  page
    .locator("tr:visible, li:visible, [role=listitem]:visible")
    .filter({ has: page.locator(`[data-testid="quotation-actions-${id}"]`) });
const rowStatus = (page: Page, id: string) => rowOf(page, id).getByTestId("quotation-row-status");
const feedItem = (page: Page, id: string) => page.locator(`li[data-rfq-id="${id}"]`);

test.describe("@WF-048 supplier quotation tabs (CTO D5) and row actions (T3-33)", () => {
  test("@WF-048 Not Selected and Rejected under Rejected, Accepted with View Order, effective Expired, search, delete draft", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const tok = token();
    const buyer = await fixtureBuyer(tok);
    const s = await createSupplier({ tag: `qa33-t-${tok.slice(0, 6)}`, level: "verified" });
    const rival = await createSupplier({ tag: `qa33-r-${tok.slice(0, 6)}`, level: "verified" });
    const sApi = await apiSession(s.owner.email);
    const rApi = await apiSession(rival.owner.email);

    // Not Selected: the buyer accepts the rival's quotation on the same RFQ (BR-RFQ-08 → the others Not Selected).
    const rfqNs = await publishedRfq(buyer.api, `Jute rugs ${tok} not selected (fictional)`);
    const qNs = await apiQuotation(sApi, { rfqId: rfqNs.id }, true);
    const qRival = await apiQuotation(rApi, { rfqId: rfqNs.id }, true);
    const accRival = await buyer.api.post(`/api/v1/buyer/quotations/${qRival}/accept`, {
      headers: { "idempotency-key": randomUUID() },
      data: {},
    });
    expect(accRival.status(), await accRival.text()).toBe(200);
    // Rejected (BQT-05).
    const rfqRej = await publishedRfq(buyer.api, `Jute twine ${tok} rejected (fictional)`);
    const qRej = await apiQuotation(sApi, { rfqId: rfqRej.id }, true);
    const rej = await buyer.api.post(`/api/v1/buyer/quotations/${qRej}/reject`, {
      // FF_QUOTATION_REASON_CODES (B-74 approved): a reason code is required, the text travels as the note.
      data: { reasonCode: "price_too_high", reason: "Price is above our budget." },
    });
    expect(rej.status(), await rej.text()).toBe(200);
    // Accepted (BQT-06) → an order in Pending Supplier Acceptance (D2).
    const rfqAcc = await publishedRfq(buyer.api, `Jute totes ${tok} accepted (fictional)`);
    const qAcc = await apiQuotation(sApi, { rfqId: rfqAcc.id }, true);
    const acc = await buyer.api.post(`/api/v1/buyer/quotations/${qAcc}/accept`, {
      headers: { "idempotency-key": randomUUID() },
      data: {},
    });
    expect(acc.status(), await acc.text()).toBe(200);
    // Submitted, but its validity ended yesterday: effectively Expired (ADR-008 item 6), no job has run.
    const rfqExp = await publishedRfq(buyer.api, `Jute sacks ${tok} expired (fictional)`);
    const qExp = await apiQuotation(sApi, { rfqId: rfqExp.id }, true);
    await db.quotation.update({
      where: { id: (await headRow(qExp)).id },
      data: { validUntil: new Date(`${isoDay(-1)}T00:00:00.000Z`) },
    });
    // Draft.
    const rfqDraft = await publishedRfq(buyer.api, `Jute pouches ${tok} draft (fictional)`);
    const qDraft = await apiQuotation(sApi, { rfqId: rfqDraft.id }, false);

    expect((await headRow(qNs)).status).toBe("not_selected");
    expect((await headRow(qRej)).status).toBe("rejected");
    expect((await headRow(qAcc)).status).toBe("accepted");
    expect((await headRow(qExp)).status).toBe("submitted");
    const order = await db.order.findFirstOrThrow({
      where: { quotationId: (await headRow(qAcc)).id },
      select: { publicId: true, status: true },
    });
    expect(order.status).toBe("pending_supplier_acceptance");

    await signInFresh(page, s.owner.email);
    await page.goto("/supplier/quotations");
    // The server's badge counts per D5 tab (a fresh company: exactly these five).
    const counts: Record<string, string> = {
      all: "5",
      draft: "1",
      submitted: "0",
      revision_requested: "0",
      accepted: "1",
      rejected: "2",
      expired: "1",
      withdrawn: "0",
    };
    for (const [tab, n] of Object.entries(counts)) {
      await expect(page.getByTestId(`quotation-tab-count-${tab}`), tab).toHaveText(
        // The pill reads "5" with screen-reader text around it: "(5 quotations)".
        new RegExp(`^\\(?${n}( quotations?)?\\)?$`),
      );
    }
    await checkPage(page);

    // Rejected tab: Not Selected and Rejected, each with its exact badge; read-only rows.
    await page.getByTestId("quotation-tab-rejected").click();
    await expect(page).toHaveURL(/tab=rejected/);
    await expect(rowStatus(page, qNs)).toHaveText("Not Selected");
    await expect(rowStatus(page, qRej)).toHaveText("Rejected");
    await expect(page.locator('[data-testid^="quotation-actions-"]:visible')).toHaveCount(2);
    for (const id of [qNs, qRej]) {
      await expect(rowActions(page, id).getByRole("link", { name: "View" })).toHaveAttribute(
        "href",
        `/supplier/quotations/${id}`,
      );
      await expect(rowActions(page, id).getByTestId("quotation-withdraw")).toHaveCount(0);
    }
    await checkPage(page);

    // Accepted tab: the M4 switch shipped in T4-36 (ADR-007 §8 M4 amendment, CTO D11), so the row offers
    // "View Order" to the order page (WF-050) instead of the D2 plain text "ORD-… · Pending Supplier Acceptance".
    await page.getByTestId("quotation-tab-accepted").click();
    await expect(rowStatus(page, qAcc)).toHaveText("Accepted");
    await expect(rowOf(page, qAcc).getByTestId("quotation-order-text")).toHaveCount(0);
    await expect(rowActions(page, qAcc).getByRole("link", { name: "View Order" })).toHaveAttribute(
      "href",
      `/supplier/orders/${order.publicId}`,
    );

    // Expired tab: the open quotation whose validity passed; it is no longer under Submitted.
    await page.getByTestId("quotation-tab-expired").click();
    await expect(rowStatus(page, qExp)).toHaveText("Expired");
    await expect(rowActions(page, qExp).getByTestId("quotation-withdraw")).toHaveCount(0);
    await page.getByTestId("quotation-tab-submitted").click();
    await expect(page.getByTestId("quotation-empty")).toBeVisible();
    await expect(rowOf(page, qExp)).toHaveCount(0);

    // Search by quotation id (`?q=`).
    await page.getByTestId("quotation-tab-all").click();
    await expect(page.getByTestId("quotation-tab-all")).toHaveAttribute("aria-current", "page");
    await expect(rowActions(page, qNs)).toBeVisible();
    await page.getByTestId("quotation-search").fill(qRej);
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/supplier/quotations\\?q=${qRej}$`));
    await expect(page.getByTestId("quotation-tab-count-all")).toHaveText(
      /^\(?1( quotations?)?\)?$/,
    );
    await expect(page.locator('[data-testid^="quotation-actions-"]:visible')).toHaveCount(1);
    await expect(rowStatus(page, qRej)).toHaveText("Rejected");

    // Draft tab: Edit opens the composer on the draft; Delete Draft (SQT-08) after the confirm dialog.
    await page.goto("/supplier/quotations?tab=draft");
    await expect(rowStatus(page, qDraft)).toHaveText("Draft");
    await expect(rowActions(page, qDraft).getByRole("link", { name: "Edit" })).toHaveAttribute(
      "href",
      `/supplier/quotations/${qDraft}`,
    );
    await rowActions(page, qDraft).getByTestId("quotation-delete-draft").click();
    const dialog = page.getByRole("alertdialog", { name: `Delete draft ${qDraft}?` });
    await expect(dialog).toBeVisible();
    await expectNoAxeViolations(page);
    await dialog.getByRole("button", { name: "Delete Draft" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId("quotation-list-flash")).toContainText(
      `Draft ${qDraft} was deleted.`,
    );
    await expect(page.getByTestId("quotation-empty")).toBeVisible();
    await expect(page.getByTestId("quotation-tab-count-draft")).toHaveText(
      /^\(?0( quotations?)?\)?$/,
    );
    expect(await db.quotation.count({ where: { publicId: qDraft } })).toBe(0);
    await page.goto(`/supplier/quotations/${qDraft}`);
    await expect(page.getByTestId("quotation-not-found")).toBeVisible();
    await checkPage(page);
    await sApi.dispose();
    await rApi.dispose();
    await buyer.api.dispose();
  });
});

/** Shared fixtures for the role tests: an open RFQ, an RFQ with a submitted quotation, a draft, an inquiry with a quotation. */
async function roleFixtures(members: ("manager" | "sales" | "logistics" | "viewer" | "finance")[]) {
  const tok = token();
  const buyer = await fixtureBuyer(tok);
  const s = await createSupplier({ tag: `qa33-p-${tok.slice(0, 6)}`, level: "verified", members });
  const sApi = await apiSession(s.owner.email);
  const open = await publishedRfq(buyer.api, `Open jute rugs ${tok} (fictional)`);
  const quoted = await publishedRfq(buyer.api, `Quoted jute twine ${tok} (fictional)`);
  const drafted = await publishedRfq(buyer.api, `Drafted jute sacks ${tok} (fictional)`);
  const qSub = await apiQuotation(sApi, { rfqId: quoted.id }, true);
  const qDraft = await apiQuotation(sApi, { rfqId: drafted.id }, false);
  const inquiry = await sendInquiry(
    buyer.api,
    s.publicId,
    `Please quote ${tok} jute yarn, 2-ply, natural colour (fictional).`,
  );
  const qInq = await apiQuotation(sApi, { inquiryId: inquiry }, true);
  await sApi.dispose();
  await buyer.api.dispose();
  return { tok, s, open, quoted, qSub, qDraft, inquiry, qInq };
}

test.describe("@WF-044 @WF-045 @WF-046 @WF-047 @WF-048 supplier roles on the quoting screens (T3-33)", () => {
  test("@WF-045 @WF-046 @WF-047 @WF-048 Owner, Manager and Sales: Quote Now, Send Quotation, quotation actions", async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const f = await roleFixtures(["manager", "sales"]);
    const writers = [
      ["owner", f.s.owner.email],
      ["manager", f.s.members.manager!.email],
      ["sales", f.s.members.sales!.email],
    ] as const;
    for (const [role, email] of writers) {
      await switchTo(page, email);
      // WF-046 feed: Quote Now on the open RFQ, View Quotation on the quoted one.
      await page.goto(`/supplier/rfqs?view=all&q=${f.tok}`);
      await expect(
        feedItem(page, f.open.id).getByRole("link", { name: `Quote Now on ${f.open.id}` }),
        role,
      ).toHaveAttribute("href", `/supplier/quotations/new?rfq=${f.open.id}`);
      await expect(
        feedItem(page, f.quoted.id).getByRole("link", { name: "View Quotation" }),
        role,
      ).toHaveAttribute("href", `/supplier/quotations/${f.qSub}`);
      // WF-046 detail.
      await page.goto(`/supplier/rfqs/${f.open.id}`);
      await expect(page.getByTestId("rfq-detail-quote"), role).toHaveAttribute(
        "href",
        `/supplier/quotations/new?rfq=${f.open.id}`,
      );
      // WF-045: Send Quotation, and the inquiry's quotation links to it.
      await page.goto(`/supplier/inquiries/${f.inquiry}`);
      await expect(page.getByTestId("inquiry-send-quotation"), role).toBeVisible();
      await expect(
        page
          .getByTestId(`inquiry-quotation-${f.qInq}`)
          .getByRole("link", { name: new RegExp(f.qInq) }),
        role,
      ).toHaveAttribute("href", `/supplier/quotations/${f.qInq}`);
      // WF-048 row actions.
      await page.goto(`/supplier/quotations?q=${f.tok}`);
      await expect(rowActions(page, f.qSub).getByTestId("quotation-withdraw"), role).toBeVisible();
      await expect(
        rowActions(page, f.qDraft).getByRole("link", { name: "Edit" }),
        role,
      ).toBeVisible();
      await expect(
        rowActions(page, f.qDraft).getByTestId("quotation-delete-draft"),
        role,
      ).toBeVisible();
      // WF-047: the quotation view offers Withdraw; the composer opens.
      await page.goto(`/supplier/quotations/${f.qSub}`);
      await expect(page.getByTestId("quotation-withdraw"), role).toBeVisible();
      await page.goto(`/supplier/quotations/new?rfq=${f.open.id}`);
      await expect(
        page.getByRole("heading", { level: 1, name: "Quotation Composer" }),
        role,
      ).toBeVisible();
      await expect(page.getByTestId("permission-denied")).toHaveCount(0);
    }
    await checkPage(page);
  });

  test("@WF-044 @WF-045 @WF-046 @WF-047 @WF-048 Viewer, Finance and Logistics: no Quote Now / Send Quotation, read-only quotations, links follow supplier.quotations.view", async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const f = await roleFixtures(["viewer", "finance", "logistics"]);

    // ---- Viewer: supplier.inquiries.view, supplier.rfqs.view, supplier.quotations.view; no write key.
    await switchTo(page, f.s.members.viewer!.email);
    await page.goto(`/supplier/rfqs?view=all&q=${f.tok}`);
    await expect(feedItem(page, f.open.id)).toBeVisible();
    await expect(feedItem(page, f.open.id).getByText("Quote Now")).toHaveCount(0);
    await expect(feedItem(page, f.open.id).getByRole("button", { name: /^Save / })).toHaveCount(0);
    await expect(
      feedItem(page, f.quoted.id).getByRole("link", { name: "View Quotation" }),
    ).toHaveAttribute("href", `/supplier/quotations/${f.qSub}`);
    await checkPage(page);
    await page.goto(`/supplier/rfqs/${f.open.id}`);
    await expect(page.getByTestId("rfq-detail")).toBeVisible();
    await expect(page.getByTestId("rfq-detail-quote")).toHaveCount(0);
    await expect(page.getByTestId("rfq-quote-lock")).toHaveCount(0);
    await expect(page.getByText("Quote Now")).toHaveCount(0);
    await page.goto(`/supplier/rfqs/${f.quoted.id}`);
    await expect(page.getByTestId("rfq-detail-quotation")).toHaveAttribute(
      "href",
      `/supplier/quotations/${f.qSub}`,
    );
    await page.goto("/supplier/inquiries");
    await expect(page.getByRole("heading", { level: 1, name: "Inquiries" })).toBeVisible();
    await page.goto(`/supplier/inquiries/${f.inquiry}`);
    await expect(page.getByTestId("inquiry-thread")).toContainText(`Please quote ${f.tok}`);
    await expect(page.getByTestId("inquiry-send-quotation")).toHaveCount(0);
    await expect(page.getByText("Send Quotation")).toHaveCount(0);
    await expect(page.getByTestId("inquiry-actions")).toHaveCount(0);
    await expect(
      page
        .getByTestId(`inquiry-quotation-${f.qInq}`)
        .getByRole("link", { name: new RegExp(f.qInq) }),
    ).toHaveAttribute("href", `/supplier/quotations/${f.qInq}`);
    await checkPage(page);

    // Viewer and Finance: the WF-048 list and the quotation pages read-only; the composer denied; SQT-06 403.
    for (const role of ["viewer", "finance"] as const) {
      await switchTo(page, f.s.members[role]!.email);
      await page.goto(`/supplier/quotations?q=${f.tok}`);
      await expect(page.getByRole("heading", { level: 1, name: "Quotations" }), role).toBeVisible();
      await expect(rowStatus(page, f.qSub), role).toHaveText("Submitted");
      await expect(rowStatus(page, f.qDraft), role).toHaveText("Draft");
      for (const id of [f.qSub, f.qDraft, f.qInq]) {
        await expect(
          rowActions(page, id).getByRole("link", { name: "View" }),
          `${role} ${id}`,
        ).toHaveAttribute("href", `/supplier/quotations/${id}`);
      }
      const list = page.getByTestId("quotation-list");
      await expect(list.getByTestId("quotation-withdraw"), role).toHaveCount(0);
      await expect(list.getByTestId("quotation-delete-draft"), role).toHaveCount(0);
      await expect(list.getByRole("link", { name: /^(Edit|Revise)$/ }), role).toHaveCount(0);
      await checkPage(page);
      // A draft opens as a read-only view, never the composer form.
      await page.goto(`/supplier/quotations/${f.qDraft}`);
      await expect(
        page.getByTestId("quotation-view").getByTestId("quotation-status"),
        role,
      ).toContainText("Draft");
      await expect(page.getByTestId("quotation-form"), role).toHaveCount(0);
      await expect(page.getByTestId("quotation-submit"), role).toHaveCount(0);
      await page.goto(`/supplier/quotations/${f.qSub}`);
      await expect(
        page.getByTestId("quotation-view").getByTestId("quotation-status"),
        role,
      ).toContainText("Submitted");
      await expect(page.getByTestId("quotation-withdraw"), role).toHaveCount(0);
      await expect(page.getByTestId("quotation-revise"), role).toHaveCount(0);
      await checkPage(page);
      await page.goto(`/supplier/quotations/new?rfq=${f.open.id}`);
      await expect(page.getByTestId("permission-denied"), role).toBeVisible();
      await expect(page.getByTestId("quotation-form"), role).toHaveCount(0);
      const w = await page.request.post(`/api/v1/supplier/quotations/${f.qSub}/withdraw`, {
        headers: originHeader(page),
        data: { reason: "Not allowed for this role (fictional)." },
      });
      expect(w.status(), role).toBe(403);
    }
    expect((await headRow(f.qSub)).status).toBe("submitted");

    // ---- Logistics: views RFQs and inquiries, holds no quotation key: no Quote Now, and the company's quotations
    // are plain text (no link that would end in the quotations page's denial).
    await switchTo(page, f.s.members.logistics!.email);
    await page.goto(`/supplier/rfqs?view=all&q=${f.tok}`);
    await expect(feedItem(page, f.quoted.id)).toBeVisible();
    await expect(
      feedItem(page, f.quoted.id).getByRole("link", { name: "View Quotation" }),
    ).toHaveCount(0);
    await expect(feedItem(page, f.open.id).getByText("Quote Now")).toHaveCount(0);
    await page.goto(`/supplier/rfqs/${f.quoted.id}`);
    await expect(page.getByTestId("rfq-detail")).toBeVisible();
    await expect(page.getByTestId("rfq-detail-quotation")).toHaveCount(0);
    await expect(page.getByTestId("rfq-detail-quote")).toHaveCount(0);
    await page.goto(`/supplier/inquiries/${f.inquiry}`);
    const card = page.getByTestId(`inquiry-quotation-${f.qInq}`);
    await expect(card).toContainText(f.qInq);
    await expect(card.getByRole("link")).toHaveCount(0);
    await expect(page.getByTestId("inquiry-send-quotation")).toHaveCount(0);
    await checkPage(page);
  });
});

test.describe("@WF-046 @WF-047 quote lock for a suspended company (T3-33)", () => {
  test("@WF-046 @WF-047 a suspended company sees the suspended reason, Quote Now disabled, no verification link", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const tok = token();
    const buyer = await fixtureBuyer(tok);
    const s = await createSupplier({ tag: `qa33-s-${tok.slice(0, 6)}`, level: "verified" });
    // Invited before the suspension: an invited RFQ stays visible to a suspended company (RFQ_VISIBLE).
    const rfq = await publishedRfq(buyer.api, `Invited jute bags ${tok} (fictional)`, {
      visibility: "invited",
      invitedSupplierIds: [s.publicId],
    });
    await db.supplierCompany.update({ where: { id: s.companyId }, data: { status: "suspended" } });
    await signInFresh(page, s.owner.email);

    const api = await page.request.get(`/api/v1/supplier/rfqs/${rfq.id}`);
    expect(api.status(), await api.text()).toBe(200);
    const body = (await api.json()) as {
      quotable: boolean;
      quoteLock: { reason: string; message: string };
    };
    expect(body).toMatchObject({ quotable: false, quoteLock: { reason: "supplier_suspended" } });

    await page.goto(`/supplier/rfqs/${rfq.id}`);
    const lock = page.getByTestId("rfq-quote-lock");
    expect(body.quoteLock.message).toMatch(/suspended/i);
    await expect(lock).toContainText(body.quoteLock.message);
    await expect(lock.getByRole("link", { name: "Go to Verification" })).toHaveCount(0);
    const quote = page.getByTestId("rfq-detail-quote");
    await expect(quote).toHaveAttribute("aria-disabled", "true");
    await expect(quote).toHaveAttribute("data-locked", "supplier_suspended");
    await quote.click({ force: true });
    await expect(page).toHaveURL(new RegExp(`/supplier/rfqs/${rfq.id}$`));
    await checkPage(page);

    await page.goto(`/supplier/quotations/new?rfq=${rfq.id}`);
    const alert = page.getByTestId("quote-lock");
    await expect(alert).toContainText(body.quoteLock.message);
    await expect(alert.getByRole("link", { name: "Go to Verification" })).toHaveCount(0);
    await expect(page.getByTestId("quotation-submit")).toBeDisabled();
    await expect(page.getByTestId("quotation-save-draft")).toBeDisabled();
    await checkPage(page);
    const create = await page.request.post("/api/v1/supplier/quotations", {
      headers: { ...originHeader(page), "idempotency-key": randomUUID() },
      data: { rfqId: rfq.id },
    });
    expect(create.status()).toBe(403);
    expect(await db.quotation.count({ where: { supplierId: s.companyId } })).toBe(0);
    await buyer.api.dispose();
  });
});

test.describe("@WF-044 @WF-045 @WF-046 @WF-047 @WF-048 loading state (spec 10, T3-33)", () => {
  test("@WF-044 @WF-045 @WF-046 @WF-047 @WF-048 every page shows its busy skeleton while the API is pending, then its content", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const f = await roleFixtures([]);
    await signInFresh(page, f.s.owner.email);
    const busy = page.locator('#main [role="status"][aria-busy="true"]');
    const pages: {
      path: string;
      api: RegExp;
      ready: () => ReturnType<Page["getByTestId"]>;
      skeleton?: ReturnType<Page["getByTestId"]>;
    }[] = [
      {
        path: "/supplier/inquiries",
        api: /\/api\/v1\/supplier\/inquiries\?/,
        ready: () =>
          page.getByTestId("inquiry-inbox").getByRole("link").filter({ hasText: f.inquiry }),
      },
      {
        path: `/supplier/inquiries/${f.inquiry}`,
        api: new RegExp(`/api/v1/supplier/inquiries/${f.inquiry}$`),
        ready: () => page.getByTestId("inquiry-thread"),
      },
      {
        path: `/supplier/rfqs?view=all&q=${f.tok}`,
        api: /\/api\/v1\/supplier\/rfqs\?/,
        ready: () => feedItem(page, f.open.id),
      },
      {
        path: `/supplier/rfqs/${f.open.id}`,
        api: new RegExp(`/api/v1/supplier/rfqs/${f.open.id}$`),
        ready: () => page.getByTestId("rfq-detail"),
        // Its own status region (no aria-busy, unlike the DS LoadingRegion the other pages use: reported as a nit).
        skeleton: page.getByTestId("rfq-detail-loading"),
      },
      {
        path: `/supplier/quotations?q=${f.tok}`,
        api: /\/api\/v1\/supplier\/quotations\?/,
        ready: () => rowActions(page, f.qSub),
      },
      {
        path: `/supplier/quotations/${f.qSub}`,
        api: new RegExp(`/api/v1/supplier/quotations/${f.qSub}$`),
        ready: () => page.getByTestId("quotation-view"),
      },
      {
        path: `/supplier/quotations/new?rfq=${f.open.id}`,
        api: new RegExp(`/api/v1/supplier/rfqs/${f.open.id}$`),
        ready: () => page.getByTestId("quotation-source-line"),
      },
    ];
    for (const p of pages) {
      let release: () => void = () => {};
      const held = new Promise<void>((r) => (release = r));
      await page.route(p.api, async (route) => {
        if (route.request().method() !== "GET") return route.fallback();
        await held;
        await route.fallback();
      });
      await page.goto(p.path);
      const skeleton = p.skeleton ?? busy.first();
      await expect(skeleton, `${p.path} skeleton`).toBeVisible();
      await expect(skeleton).toHaveAttribute("role", "status");
      await expect(p.ready(), `${p.path} not shown while loading`).toHaveCount(0);
      release();
      await expect(p.ready().first(), `${p.path} content`).toBeVisible({ timeout: 15_000 });
      await expect(p.skeleton ?? busy, `${p.path} skeleton gone`).toHaveCount(0);
      await page.unrouteAll({ behavior: "wait" });
    }
  });
});
