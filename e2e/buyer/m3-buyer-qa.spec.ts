// T3-32 QA gap-fill for the buyer M3 screens (WF-014..019, `/buyer/inquiries`, `/buyer/quotations`, `/rfq/new`).
// The builders' specs (wf-014-015-rfq-create, wf-016-017-rfqs, wf-018-compare, wf-019-inquiries) cover the main
// journeys; this file closes what they leave untested:
// - the loading state of every screen (spec 10 / WF-128: a status region announced as busy while the API is slow);
// - CTO D1 on the stepper itself: four numbered steps + a Preview stage (list from 768 px, "Step n of 4" below), with
//   completed steps leading back;
// - WF-016 "Post an RFQ" (header and empty state) → wizard, and the row link → detail; a buyer viewer is offered no
//   "Post an RFQ" that ends in the RFQ-create denial (the T3-30 rule: no button that leads to a denial);
// - WF-017 non-404 load failure and the quotations-panel failure, each with Try Again;
// - WF-018 Request Changes uses the RFQ revision copy (shortlist; T3-25 follow-up, the inquiry copy is in WF-019); a
//   viewer gets the comparison with no actions;
// - WF-019 Request Changes on an inquiry quotation submitted end to end (inquiry copy, Revision Requested); a viewer
//   reads the thread with the composer locked and no actions (UI and API 403); View Product / View Supplier links;
// - `/buyer/quotations`: RFQ + inquiry rows, the accepted one as plain order text without a link (D2), source filter,
//   sort by total, a supplier's unsent draft never listed, loading and error with Try Again.
// Every fixture is new and fictional (16-letter tokens); seed rows are only read. Local DB only (NEEDS_DB).
import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createUser, db, isolateClient } from "../auth/helpers";
import { apiSession, token, verifiedJuteSupplier } from "../journeys/m3-helpers";
import { NEEDS_DB, REMOTE } from "../remote";
import {
  createSupplier,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  jutebagsCategory,
  originHeader,
  pickOption,
  signInFresh,
} from "../supplier/helpers";

test.beforeEach(async ({ page }) => {
  test.skip(REMOTE, NEEDS_DB);
  await isolateClient(page);
});

const width = () => test.info().project.use.viewport?.width ?? 0;

async function checkPage(page: Page) {
  await expectNoHorizontalOverflow(page);
  await expectNoAxeViolations(page);
}

/** A fresh buyer owner with its own fictional company, signed in on the page. */
async function freshBuyer(page: Page, tag: string) {
  const u = await createUser({ tag, name: "Clara Rossi (fictional)", buyerCompany: true });
  await signInFresh(page, u.email);
  const m = await db.membership.findFirstOrThrow({ where: { userId: u.id, companyKind: "buyer" } });
  return { ...u, buyerCompanyId: m.buyerCompanyId! };
}

/** A viewer of an existing buyer company, signed in on the page (cookies of the previous user are cleared). */
async function signInViewer(page: Page, buyerCompanyId: string, tag: string) {
  const v = await createUser({ tag, name: "Paul Martin (fictional)" });
  await db.membership.create({
    data: { id: randomUUID(), userId: v.id, companyKind: "buyer", buyerCompanyId, role: "viewer" },
  });
  await page.context().clearCookies();
  await signInFresh(page, v.email);
  return v;
}

/**
 * Holds every request matching `pattern` until the returned `release()` is called, so the screen's loading state can
 * be observed; afterwards the requests continue to the real API.
 */
async function hold(page: Page, pattern: string) {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  await page.route(pattern, async (route) => {
    await gate;
    await route.continue().catch(() => undefined);
  });
  return async () => {
    release();
    await page.unroute(pattern);
  };
}

const fail500 = (requestId: string) => ({
  status: 500,
  contentType: "application/json",
  body: JSON.stringify({ error: { code: "INTERNAL_ERROR", message: "x", requestId } }),
});

/** RFQ-01 draft + RFQ-03 publish through the buyer API on the page's session. */
async function apiRfq(page: Page, title: string) {
  const cat = await db.category.findFirstOrThrow({
    where: { status: "active", visibility: "public", parentId: null },
    orderBy: { position: "asc" },
  });
  const res = await page.request.post("/api/v1/buyer/rfqs", {
    headers: { ...originHeader(page), "idempotency-key": randomUUID() },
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
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  const rfq = (await res.json()) as { id: string };
  const p = await page.request.post(`/api/v1/buyer/rfqs/${rfq.id}/publish`, {
    headers: originHeader(page),
    data: {},
  });
  expect(p.status(), await p.text()).toBe(200);
  return rfq.id;
}

/** SQT-02 (+ SQT-05 submit unless `draft`) by a supplier session, on an RFQ or an inquiry. */
async function quote(
  s: APIRequestContext,
  on: { rfqId: string } | { inquiryId: string },
  unitPriceMinor: number,
  opts: { draft?: boolean; quantity?: number } = {},
) {
  const quantity = opts.quantity ?? ("rfqId" in on ? 2000 : 750);
  const c = await s.post("/api/v1/supplier/quotations", {
    headers: { "idempotency-key": randomUUID() },
    data: {
      ...on,
      quantity,
      unit: "rfqId" in on ? "pcs" : "pc",
      unitPrice: { amountMinor: unitPriceMinor, currency: "USD" },
      moq: 500,
      leadTimeDays: 30,
      incoterm: "FOB",
      port: "Chattogram",
      paymentTerms: "30% deposit, 70% before shipment",
    },
  });
  expect(c.status(), await c.text()).toBe(201);
  const q = (await c.json()) as { id: string };
  if (!opts.draft) {
    const sub = await s.post(`/api/v1/supplier/quotations/${q.id}/submit`, { data: {} });
    expect(sub.status(), await sub.text()).toBe(200);
  }
  return q.id;
}

/** A Verified fictional supplier with an API session for its owner. */
async function supplierApi(tag: string) {
  const s = await createSupplier({ tag, level: "verified" });
  return { ...s, api: await apiSession(s.owner.email) };
}

/** INQ-01 through the buyer's page session. */
async function apiInquiry(page: Page, supplierPublicId: string, text: string, productId?: string) {
  const res = await page.request.post("/api/v1/buyer/inquiries", {
    headers: { ...originHeader(page), "idempotency-key": randomUUID() },
    data: {
      supplierId: supplierPublicId,
      ...(productId ? { productId } : {}),
      quantity: 750,
      unit: "pc",
      message: text,
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

const loading = (page: Page, label: string) => page.getByRole("status").filter({ hasText: label });

// ---------------------------------------------------------------------------------------------------------------------
test.describe("@WF-014 @WF-015 RFQ create (T3-32 gaps)", () => {
  test("@WF-014 @WF-015 D1: four numbered steps + Preview; completed steps lead back", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await freshBuyer(page, `t332d1-${token().slice(0, 6)}`);
    await page.goto("/buyer/rfqs/new");
    await expect(page.getByTestId("rfq-form")).toBeVisible();
    const progress = page.getByRole("region", { name: "Progress" });
    const compact = progress.getByTestId("stepper-compact");
    const items = progress.getByRole("listitem");
    const wide = width() >= 768;

    const expectStep = async (n: number, label: string) => {
      if (wide) {
        await expect(compact).toBeHidden();
        await expect(items).toHaveCount(5);
        await expect(items.nth(n - 1)).toHaveAttribute("aria-current", "step");
        await expect(items.nth(n - 1)).toContainText(label);
      } else {
        await expect(items.first()).toBeHidden();
        await expect(compact).toHaveText(`Step ${n} of 4 · ${label}`);
      }
    };

    if (wide) {
      // Four numbered steps, then the Preview stage (eye icon, not numbered).
      await expect(items).toHaveText([
        /^1\s*Product/,
        /^2\s*Quantity & price/,
        /^3\s*Delivery & shipping/,
        /^4\s*Payment & visibility/,
        /Preview/,
      ]);
      await expect(items.nth(4)).toHaveAttribute("data-preview", "true");
    }
    await expectStep(1, "Product");

    const { top, sub } = await jutebagsCategory();
    const name = page.getByRole("textbox", { name: /^Product name/ });
    await name.fill(`${token()} jute tote bags`);
    await name.press("Tab");
    await expect
      .poll(() => new URL(page.url()).searchParams.get("draft"), { timeout: 15_000 })
      .toMatch(/^RFQ-\d+$/);
    const box = page.getByRole("combobox", { name: /^Category/ });
    await box.fill(sub.name);
    await page.getByRole("option", { name: `${top.name} › ${sub.name}`, exact: true }).click();
    await page.getByRole("textbox", { name: /^Description and specifications/ }).click();
    await page.keyboard.type("Natural jute, 38 x 42 cm (fictional).");
    await page.keyboard.press("Tab");

    await page.getByRole("button", { name: "Continue to Quantity & price" }).click();
    await expect(page.getByTestId("rfq-step-2")).toBeVisible();
    await expectStep(2, "Quantity & price");
    if (wide) {
      // A completed step is a button back to it; upcoming steps are not actionable.
      await expect(progress.getByRole("button")).toHaveCount(1);
      await progress.getByRole("button", { name: "Go to step 1: Product (completed)" }).click();
      await expect(page.getByTestId("rfq-step-1")).toBeVisible();
      await expectStep(1, "Product");
      await page.getByRole("button", { name: "Continue to Quantity & price" }).click();
      await expect(page.getByTestId("rfq-step-2")).toBeVisible();
    }
    await page.getByRole("textbox", { name: /^Quantity/ }).fill("5,000");
    await pickOption(page, /^Unit/, "Pieces");
    await page.getByRole("button", { name: "Continue to Delivery & shipping" }).click();
    await expect(page.getByTestId("rfq-step-3")).toBeVisible();
    await expectStep(3, "Delivery & shipping");
    await page.getByRole("textbox", { name: /^Destination port or city/ }).fill("Rotterdam");
    await pickOption(page, /^Incoterm preference/, "FOB");
    await page.getByRole("button", { name: "Continue to Payment & visibility" }).click();
    await expect(page.getByTestId("rfq-step-4")).toBeVisible();
    await expectStep(4, "Payment & visibility");
    await page.getByRole("button", { name: "Review RFQ" }).click();
    await expect(page.getByTestId("rfq-preview")).toBeVisible();
    if (wide) {
      await expect(items.nth(4)).toHaveAttribute("aria-current", "step");
      await expect(progress.getByRole("button")).toHaveCount(4);
    } else {
      await expect(compact).toHaveText("Preview");
    }
    await checkPage(page);
  });

  test("@WF-014 loading state while the form's data loads", async ({ page }) => {
    await freshBuyer(page, `t332ld-${token().slice(0, 6)}`);
    const release = await hold(page, "**/api/v1/categories*");
    await page.goto("/buyer/rfqs/new");
    await expect(loading(page, "Loading the RFQ form")).toBeVisible();
    await expect(loading(page, "Loading the RFQ form")).toHaveAttribute("aria-busy", "true");
    await expect(page.getByTestId("rfq-form")).toHaveCount(0);
    await release();
    await expect(page.getByTestId("rfq-form")).toBeVisible();
    await expect(loading(page, "Loading the RFQ form")).toHaveCount(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe("@WF-016 my RFQs (T3-32 gaps)", () => {
  test("@WF-016 loading, Post an RFQ (header and empty state) → wizard, row → detail", async ({
    page,
  }) => {
    await freshBuyer(page, `t332l-${token().slice(0, 6)}`);
    const release = await hold(page, "**/api/v1/buyer/rfqs?*");
    await page.goto("/buyer/rfqs");
    await expect(loading(page, "Loading your RFQs")).toBeVisible();
    await release();
    await expect(page.getByTestId("rfq-empty")).toContainText("No RFQs yet");

    // Empty-state call to action → the wizard.
    await page.getByTestId("rfq-empty").getByRole("link", { name: "Post an RFQ" }).click();
    await expect(page).toHaveURL(/\/buyer\/rfqs\/new$/);
    await expect(page.getByRole("heading", { level: 1, name: "Create RFQ" })).toBeVisible();

    // Header call to action → the wizard.
    await page.goto("/buyer/rfqs");
    await page.getByTestId("rfq-new").click();
    await expect(page).toHaveURL(/\/buyer\/rfqs\/new$/);
    await expect(page.getByTestId("rfq-form")).toBeVisible();

    // A row opens the RFQ detail (WF-017).
    const id = await apiRfq(page, `Jute tote row ${token()} (fictional)`);
    await page.goto("/buyer/rfqs");
    await page.locator('[data-testid="rfq-link"]:visible').first().click();
    await expect(page).toHaveURL(new RegExp(`/buyer/rfqs/${id}$`));
    await expect(page.getByTestId("rfq-detail")).toBeVisible();
    await checkPage(page);
  });

  test("@WF-016 a buyer viewer is not offered Post an RFQ (the wizard denies viewers)", async ({
    page,
  }) => {
    const owner = await freshBuyer(page, `t332vo-${token().slice(0, 6)}`);
    await signInViewer(page, owner.buyerCompanyId, `t332vw-${token().slice(0, 6)}`);
    // The target really denies a viewer (WF-014 spec), so a link to it would end in a denial.
    await page.goto("/buyer/rfqs/new");
    await expect(page.getByTestId("permission-denied")).toBeVisible();

    await page.goto("/buyer/rfqs");
    await expect(page.getByTestId("rfq-empty")).toContainText("No RFQs yet");
    await expect(page.getByTestId("rfq-new")).toHaveCount(0);
    await expect(page.locator('a[href="/buyer/rfqs/new"]:visible')).toHaveCount(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe("@WF-017 RFQ detail (T3-32 gaps)", () => {
  test("@WF-017 loading state is announced while the RFQ loads", async ({ page }) => {
    await freshBuyer(page, `t332dl-${token().slice(0, 6)}`);
    const id = await apiRfq(page, `Jute tote loading ${token()} (fictional)`);
    const release = await hold(page, `**/api/v1/buyer/rfqs/${id}`);
    await page.goto(`/buyer/rfqs/${id}`);
    // The skeleton is shown while RFQ-05 is pending...
    await expect(page.locator(".tz-skeleton").first()).toBeVisible();
    // ...and, per spec 10 / WF-128, it sits in a status region announced as busy (as the WF-019 thread, the WF-016
    // list and the WF-018 comparison do), so screen-reader users hear that the page is loading.
    await expect(page.getByRole("status").and(page.locator('[aria-busy="true"]'))).toBeVisible();
    await expect(page.getByTestId("rfq-detail")).toHaveCount(0);
    await release();
    await expect(page.getByTestId("rfq-detail")).toBeVisible();
  });

  test("@WF-017 a server error shows the error state with Try Again; the quotations panel has its own", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await freshBuyer(page, `t332de-${token().slice(0, 6)}`);
    const id = await apiRfq(page, `Jute tote error ${token()} (fictional)`);
    const s = await supplierApi(`t332de-${token().slice(0, 6)}`);
    const qt = await quote(s.api, { rfqId: id }, 140);
    await s.api.dispose();

    let fail = true;
    await page.route(`**/api/v1/buyer/rfqs/${id}`, (route) =>
      fail ? route.fulfill(fail500("req_t332_rfq")) : route.continue(),
    );
    await page.goto(`/buyer/rfqs/${id}`);
    const err = page.getByTestId("load-error");
    await expect(err).toContainText("We couldn't load this RFQ");
    await expect(err).toContainText("req_t332_rfq");
    await expect(page.getByTestId("rfq-not-found")).toHaveCount(0);
    await checkPage(page);
    fail = false;
    await err.getByRole("button", { name: /Try Again/ }).click();
    await expect(page.getByTestId("rfq-detail")).toBeVisible();
    await page.unroute(`**/api/v1/buyer/rfqs/${id}`);

    let failRows = true;
    await page.route(`**/api/v1/buyer/rfqs/${id}/quotations*`, (route) =>
      failRows ? route.fulfill(fail500("req_t332_rows")) : route.continue(),
    );
    await page.goto(`/buyer/rfqs/${id}`);
    const responses = page.getByTestId("rfq-responses");
    await expect(responses).toContainText("We couldn't load the quotations");
    await expect(responses).toContainText("req_t332_rows");
    // The RFQ itself still renders around the failed panel.
    await expect(page.getByTestId("rfq-detail")).toBeVisible();
    await checkPage(page);
    failRows = false;
    await responses.getByRole("button", { name: /Try Again/ }).click();
    await expect(page.locator(`[data-testid="quotation-actions-${qt}"]:visible`)).toBeVisible();
    await expect(responses).not.toContainText("We couldn't load the quotations");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe("@WF-018 compare (T3-32 gaps)", () => {
  test("@WF-018 loading; Request Changes shows the RFQ revision copy; a viewer compares without actions", async ({
    page,
  }) => {
    test.setTimeout(150_000);
    const owner = await freshBuyer(page, `t332c-${token().slice(0, 6)}`);
    const id = await apiRfq(page, `Jute tote compare ${token()} (fictional)`);
    const s1 = await supplierApi(`t332c1-${token().slice(0, 6)}`);
    const s2 = await supplierApi(`t332c2-${token().slice(0, 6)}`);
    const a = await quote(s1.api, { rfqId: id }, 140);
    const b = await quote(s2.api, { rfqId: id }, 150);
    await s1.api.dispose();
    await s2.api.dispose();
    const url = `/buyer/rfqs/${id}/compare?quotationIds=${a}&quotationIds=${b}`;

    const release = await hold(page, "**/api/v1/buyer/rfqs/*/compare?*");
    await page.goto(url);
    await expect(loading(page, "Loading quotations")).toBeVisible();
    await release();
    const table = page.getByTestId("quotation-compare");
    await expect(table.locator("table")).toHaveAttribute("data-columns", "2");
    await expect(loading(page, "Loading quotations")).toHaveCount(0);

    // T3-25 follow-up: an RFQ quotation's revision keeps it on the shortlist (the inquiry copy is asserted in WF-019).
    await page
      .getByTestId(`compare-actions-${a}`)
      .getByRole("button", { name: /Request Changes/ })
      .click();
    const rev = page.getByRole("dialog", { name: new RegExp(`Request a revision of ${a}`) });
    await expect(rev).toContainText(
      "The supplier is notified and can send a revised quotation. The quotation stays on your shortlist.",
    );
    await rev.getByRole("button", { name: "Go Back" }).click();
    await expect(rev).toBeHidden();

    // A viewer (buyer.quotations.view only) gets the comparison without any decision.
    await signInViewer(page, owner.buyerCompanyId, `t332cv-${token().slice(0, 6)}`);
    await page.goto(url);
    await expect(table.locator("table")).toHaveAttribute("data-columns", "2");
    for (const q of [a, b]) {
      await expect(page.getByTestId(`compare-actions-${q}`)).toContainText("No actions available");
    }
    await expect(page.getByRole("button", { name: /Accept Quotation/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Request Changes/ })).toHaveCount(0);
    await checkPage(page);
    // And the server refuses the decision too.
    const res = await page.request.post(`/api/v1/buyer/quotations/${a}/accept`, {
      headers: { ...originHeader(page), "idempotency-key": randomUUID() },
      data: {},
    });
    expect(res.status()).toBe(403);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe("@WF-019 inquiries (T3-32 gaps)", () => {
  test("@WF-019 loading states of the inbox and the thread", async ({ page }) => {
    await freshBuyer(page, `t332il-${token().slice(0, 6)}`);
    const s = await createSupplier({ tag: `t332il-${token().slice(0, 6)}`, level: "verified" });
    const inq = await apiInquiry(
      page,
      s.publicId,
      `Please quote ${token()} jute mats (fictional).`,
    );

    let release = await hold(page, "**/api/v1/buyer/inquiries?*");
    await page.goto("/buyer/inquiries");
    await expect(loading(page, "Loading inquiries")).toBeVisible();
    await release();
    await expect(page.getByRole("list", { name: "Inquiries" }).getByRole("link")).toHaveCount(1);

    release = await hold(page, `**/api/v1/buyer/inquiries/${inq}`);
    await page.goto(`/buyer/inquiries/${inq}`);
    await expect(loading(page, "Loading the inquiry")).toBeVisible();
    await expect(page.getByTestId("inquiry-detail")).toHaveCount(0);
    await release();
    await expect(page.getByTestId("inquiry-detail")).toBeVisible();
    await expect(page.getByTestId("message-log")).toBeVisible();
    await expect(loading(page, "Loading the inquiry")).toHaveCount(0);

    // The thread waits for its messages too (INQ-03 and INQ-04 load together).
    release = await hold(page, `**/api/v1/buyer/inquiries/${inq}/messages*`);
    await page.goto(`/buyer/inquiries/${inq}`);
    await expect(loading(page, "Loading the inquiry")).toBeVisible();
    await release();
    await expect(page.getByTestId("message-log")).toContainText("jute mats");
  });

  test("@WF-019 Request Changes on an inquiry quotation: inquiry copy, sent, Revision Requested (BQT-04)", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await freshBuyer(page, `t332ir-${token().slice(0, 6)}`);
    const s = await supplierApi(`t332ir-${token().slice(0, 6)}`);
    const inq = await apiInquiry(
      page,
      s.publicId,
      `Please quote ${token()} jute yarn (fictional).`,
    );
    const qt = await quote(s.api, { inquiryId: inq }, 320);
    await s.api.dispose();

    await page.goto(`/buyer/inquiries/${inq}`);
    const card = page.getByTestId(`quotation-card-${qt}`);
    await card.getByRole("button", { name: "Request Changes" }).click();
    const rev = page.getByRole("dialog", { name: new RegExp(`Request a revision of ${qt}`) });
    await expect(rev).toContainText("The supplier is notified and can send a revised quotation.");
    await expect(rev).not.toContainText("shortlist");
    await rev.getByTestId("revision-confirm").click();
    await expect(rev.getByText("Tell the supplier what to change.")).toBeVisible();
    await rev.getByTestId("revision-note").fill("Please quote 600 pieces with a 20-day lead time.");
    await expectNoAxeViolations(page);
    await rev.getByTestId("revision-confirm").click();
    await expect(rev).toBeHidden();
    await expect(page.getByTestId("inquiry-notice")).toContainText(
      `Revision requested from ${s.companyName}`,
    );
    await expect(card.getByTestId("quotation-status").locator("[data-status]")).toHaveAttribute(
      "data-status",
      "revision_requested",
    );
    await expect(card.getByRole("button", { name: "Request Changes" })).toHaveCount(0);
    const row = await db.quotation.findUniqueOrThrow({
      where: { publicId: qt },
      select: { status: true },
    });
    expect(row.status).toBe("revision_requested");
    await checkPage(page);
  });

  test("@WF-019 a viewer reads the thread: composer locked, no actions (UI and API)", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const owner = await freshBuyer(page, `t332iv-${token().slice(0, 6)}`);
    const s = await supplierApi(`t332iv-${token().slice(0, 6)}`);
    const inq = await apiInquiry(
      page,
      s.publicId,
      `Please quote ${token()} jute rope (fictional).`,
    );
    const qt = await quote(s.api, { inquiryId: inq }, 320);
    await s.api.dispose();

    await signInViewer(page, owner.buyerCompanyId, `t332ivw-${token().slice(0, 6)}`);
    await page.goto("/buyer/inquiries");
    await expect(page.getByRole("list", { name: "Inquiries" }).getByRole("link")).toHaveCount(1);
    await page.goto(`/buyer/inquiries/${inq}`);
    await expect(page.getByTestId("inquiry-detail")).toBeVisible();
    await expect(page.getByTestId("message-log")).toContainText("jute rope");
    await expect(page.getByTestId("inquiry-composer")).toContainText(
      "Your role can read this inquiry but not reply.",
    );
    await expect(page.getByRole("button", { name: "Send Reply" })).toHaveCount(0);
    await expect(page.getByTestId("inquiry-actions")).toHaveCount(0);
    const card = page.getByTestId(`quotation-card-${qt}`);
    await expect(card.getByRole("button", { name: /^View quotation/ })).toBeVisible();
    await expect(card.getByRole("button", { name: "Request Changes" })).toHaveCount(0);
    await expect(card.getByRole("button", { name: "Accept Quotation" })).toHaveCount(0);
    await checkPage(page);

    const headers = { ...originHeader(page), "idempotency-key": randomUUID() };
    const msg = await page.request.post(`/api/v1/buyer/inquiries/${inq}/messages`, {
      headers,
      data: { body: "Viewer should not be able to send this (fictional)." },
    });
    expect(msg.status()).toBe(403);
    const close = await page.request.post(`/api/v1/buyer/inquiries/${inq}/close`, {
      headers: originHeader(page),
      data: {},
    });
    expect(close.status()).toBe(403);
  });

  test("@WF-019 a product inquiry's thread links to the product page and the supplier profile", async ({
    page,
  }) => {
    await freshBuyer(page, `t332ip-${token().slice(0, 6)}`);
    const s = await verifiedJuteSupplier(`t332ip-${token().slice(0, 6)}`, true);
    const product = s.product!;
    const inq = await apiInquiry(
      page,
      s.publicId,
      `Please quote ${token()} of this tote (fictional).`,
      product.publicId,
    );
    await page.goto(`/buyer/inquiries/${inq}`);
    const ctx = page.getByTestId("inquiry-context");
    await expect(ctx).toContainText(product.name);
    await ctx.getByRole("link", { name: "View Product" }).click();
    await expect(page).toHaveURL(new RegExp(`${product.path}$`));
    await expect(page.getByRole("heading", { level: 1, name: product.name })).toBeVisible();

    await page.goto(`/buyer/inquiries/${inq}`);
    await page.getByTestId("inquiry-context").getByRole("link", { name: "View Supplier" }).click();
    await expect(page).toHaveURL(new RegExp(`/s/[a-z0-9-]+-${s.publicId}$`));
    await expect(page.getByRole("heading", { level: 1 })).toContainText(s.companyName);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe("@WF-019 received quotations (T3-32 gaps)", () => {
  test("@WF-019 /buyer/quotations: RFQ + inquiry rows, order text without link, source, sort, draft hidden", async ({
    page,
  }) => {
    test.setTimeout(150_000);
    await freshBuyer(page, `t332q-${token().slice(0, 6)}`);
    // Inquiry quotation ($2,400), accepted → order; then an RFQ quotation ($2,800) sent last; plus another
    // supplier's unsent draft on the RFQ (BR-QT-09: never shown to the buyer).
    const si = await supplierApi(`t332qi-${token().slice(0, 6)}`);
    const inq = await apiInquiry(
      page,
      si.publicId,
      `Please quote ${token()} jute bags (fictional).`,
    );
    const qInq = await quote(si.api, { inquiryId: inq }, 320);
    await si.api.dispose();
    const acc = await page.request.post(`/api/v1/buyer/quotations/${qInq}/accept`, {
      headers: { ...originHeader(page), "idempotency-key": randomUUID() },
      data: {},
    });
    expect(acc.status(), await acc.text()).toBe(200);
    const order = await db.order.findFirstOrThrow({
      where: { quotation: { publicId: qInq } },
      select: { publicId: true },
    });
    const rfqId = await apiRfq(page, `Jute tote list ${token()} (fictional)`);
    const sd = await supplierApi(`t332qd-${token().slice(0, 6)}`);
    const draft = await quote(sd.api, { rfqId }, 100, { draft: true });
    await sd.api.dispose();
    const sr = await supplierApi(`t332qr-${token().slice(0, 6)}`);
    const qRfq = await quote(sr.api, { rfqId }, 140);
    await sr.api.dispose();

    const release = await hold(page, "**/api/v1/buyer/quotations?*");
    await page.goto("/buyer/quotations");
    await expect(loading(page, "Loading your quotations")).toBeVisible();
    await release();
    const links = page.locator('[data-testid="quotation-source-link"]:visible');
    // Recently updated first: the RFQ quotation, then the inquiry one; the draft is not listed.
    await expect(links).toHaveCount(2);
    await expect(links.nth(0)).toHaveAttribute("href", `/buyer/rfqs/${rfqId}`);
    await expect(links.nth(1)).toHaveAttribute("href", `/buyer/inquiries/${inq}`);
    const list = page.getByTestId("quotation-list");
    await expect(list).toContainText(qRfq);
    await expect(list).toContainText(qInq);
    await expect(list).not.toContainText(draft);
    // The accepted quotation names its order; the M4 switch shipped in T4-36 (ADR-007 §8 M4 amendment, CTO
    // D11), so the order id is now a link to its WF-026 page (plain text under D2 before) and that page renders.
    const orderText = page.locator('[data-testid="quotation-order"]:visible');
    await expect(orderText).toHaveCount(1);
    await expect(orderText).toHaveText(`Order ${order.publicId} · Pending Supplier Acceptance`);
    await expect(orderText.locator("a")).toHaveCount(1);
    await expect(orderText.getByRole("link", { name: order.publicId })).toHaveAttribute(
      "href",
      `/buyer/orders/${order.publicId}`,
    );
    await checkPage(page);
    await orderText.getByRole("link", { name: order.publicId }).click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText(order.publicId);
    await page.goto("/buyer/quotations");

    // The list's drawer is read-only, so a quotation the buyer can still decide on links to where they decide (its
    // RFQ); a decided one (the accepted inquiry quotation) has no footer.
    const drawer = page.getByTestId("quotation-drawer");
    await page.getByRole("button", { name: `View quotation ${qRfq}` }).click();
    await expect(drawer).toContainText(qRfq);
    await expect(
      page.getByTestId("quotation-drawer-respond").getByRole("link", { name: "Respond in RFQ" }),
    ).toHaveAttribute("href", `/buyer/rfqs/${rfqId}`);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: `View quotation ${qInq}` }).click();
    await expect(drawer).toContainText(qInq);
    await expect(page.getByTestId("quotation-drawer-respond")).toHaveCount(0);
    await page.keyboard.press("Escape");

    // Sort: total, lowest first ($2,400 inquiry before $2,800 RFQ).
    await page.goto("/buyer/quotations?sort=total_asc");
    await expect(links).toHaveCount(2);
    await expect(links.nth(0)).toHaveAttribute("href", `/buyer/inquiries/${inq}`);
    await expect(links.nth(1)).toHaveAttribute("href", `/buyer/rfqs/${rfqId}`);

    // Source filter through the control, then the RFQ row opens WF-017.
    await page.goto("/buyer/quotations");
    await pickOption(page, /^Source/, "RFQs");
    await expect(page).toHaveURL(/\/buyer\/quotations\?source=rfq$/);
    await expect(links).toHaveCount(1);
    await expect(links.first()).toHaveAttribute("href", `/buyer/rfqs/${rfqId}`);
    await links.first().click();
    await expect(page).toHaveURL(new RegExp(`/buyer/rfqs/${rfqId}$`));
    await expect(page.getByTestId("rfq-detail")).toBeVisible();
  });

  test("@WF-019 /buyer/quotations load failure shows the error state with Try Again", async ({
    page,
  }) => {
    await freshBuyer(page, `t332qe-${token().slice(0, 6)}`);
    let fail = true;
    await page.route("**/api/v1/buyer/quotations?*", (route) =>
      fail ? route.fulfill(fail500("req_t332_qt")) : route.continue(),
    );
    await page.goto("/buyer/quotations");
    const err = page.getByTestId("load-error");
    await expect(err).toContainText("We couldn't load your quotations");
    await expect(err).toContainText("req_t332_qt");
    await checkPage(page);
    fail = false;
    await err.getByRole("button", { name: /Try Again/ }).click();
    await expect(page.getByTestId("quotation-empty")).toContainText("No quotations yet");
    await expect(page.getByTestId("load-error")).toHaveCount(0);
  });
});
