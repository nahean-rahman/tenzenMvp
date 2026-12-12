// WF-016 "My RFQs" (`/buyer/rfqs`, RFQ-04, RFQ-10) and WF-017 RFQ detail (`/buyer/rfqs/:id`, RFQ-05/06, RFQ-02/08/09,
// BQT-02..06) (T3-23). The list is the buyer's own (BR-RFQ-20 rejected: no public feed): tabs with the server's counts,
// search, empty and error states. The detail shows only what the server's `actions` allow: shortlist → request
// revision → reject → accept on a fixture RFQ whose quotations are created through the supplier API (SQT-02/05), then
// siblings Not Selected and the order "ORD-… · Pending Supplier Acceptance" whose id links to WF-026 (CTO D11; the
// M3 / M4 release switches were removed in T5-00, M5 D1). Stale data → 409 → a clear message and a reload. Supplier-only users are denied, another
// company's RFQ is not found, a viewer sees no actions. Every fixture is new and fictional (16-letter tokens); seed
// rows are only read. Pages are reached directly, so no entry link is used.
import { randomInt, randomUUID } from "node:crypto";
import { expect, request, test, type APIRequestContext, type Page } from "@playwright/test";
import { TEST_PASSWORD, createUser, db, isolateClient } from "../auth/helpers";
import { FLAG_OFF, flagOn } from "../flags";
import { NEEDS_DB, REMOTE, authPost } from "../remote";
import {
  BUYER_OWNER,
  SUPPLIER_OWNER,
  createSupplier,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  originHeader,
  signIn,
  signInFresh,
} from "../supplier/helpers";

const token = () => Array.from({ length: 16 }, () => String.fromCharCode(97 + randomInt(26))).join("");
const ip = () => `10.${randomInt(1, 255)}.${randomInt(0, 256)}.${randomInt(1, 255)}`;

test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

/** A fresh, e-mail-verified buyer owner with its own fictional company, signed in on the page. */
async function freshBuyer(page: Page, tag: string) {
  const u = await createUser({ tag, name: "Lena Fischer (fictional)", buyerCompany: true });
  await signInFresh(page, u.email);
  const m = await db.membership.findFirstOrThrow({ where: { userId: u.id, companyKind: "buyer" } });
  return { ...u, buyerCompanyId: m.buyerCompanyId! };
}

async function category() {
  return db.category.findFirstOrThrow({
    where: { status: "active", visibility: "public", parentId: null },
    orderBy: { position: "asc" },
  });
}

/** RFQ-01 draft (+ RFQ-03 publish) through the buyer API on the page's session. */
async function apiRfq(page: Page, title: string, publish: boolean) {
  const cat = await category();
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
  if (publish) {
    const p = await page.request.post(`/api/v1/buyer/rfqs/${rfq.id}/publish`, {
      headers: originHeader(page),
      data: {},
    });
    expect(p.status(), await p.text()).toBe(200);
  }
  return rfq.id;
}

/** A signed-in API session for a fictional account (own client IP: the auth rate limit is per IP). */
async function apiSession(page: Page, email: string): Promise<APIRequestContext> {
  const use = test.info().project.use;
  const ctx = await request.newContext({
    baseURL: use.baseURL,
    extraHTTPHeaders: { ...(use.extraHTTPHeaders ?? {}), "x-forwarded-for": ip(), ...originHeader(page) },
  });
  const res = await authPost(ctx, "/api/auth/sign-in/email", { data: { email, password: TEST_PASSWORD } });
  expect(res.status(), `sign-in for ${email}`).toBe(200);
  return ctx;
}

/** A Verified fictional supplier submits a quotation on the RFQ (SQT-02 create + SQT-05 submit). */
async function apiQuote(page: Page, rfqId: string, unitPriceMinor: number, leadTimeDays: number) {
  const { id, supplier } = await apiQuoteWith(page, rfqId, unitPriceMinor, leadTimeDays);
  return { id, supplier };
}

/** apiQuote that also returns the supplier owner's e-mail (for SQT-13/14 as the supplier). */
async function apiQuoteWith(page: Page, rfqId: string, unitPriceMinor: number, leadTimeDays: number) {
  const s = await createSupplier({ tag: `rfq-${token().slice(0, 6)}`, level: "verified" });
  const ctx = await apiSession(page, s.owner.email);
  try {
    const c = await ctx.post("/api/v1/supplier/quotations", {
      headers: { "idempotency-key": randomUUID() },
      data: {
        rfqId,
        quantity: 2000,
        unit: "pcs",
        unitPrice: { amountMinor: unitPriceMinor, currency: "USD" },
        moq: 500,
        leadTimeDays,
        incoterm: "FOB",
        port: "Chattogram",
        paymentTerms: "30% deposit, 70% before shipment",
      },
    });
    expect(c.status(), await c.text()).toBe(201);
    const q = (await c.json()) as { id: string };
    const sub = await ctx.post(`/api/v1/supplier/quotations/${q.id}/submit`, { data: {} });
    expect(sub.status(), await sub.text()).toBe(200);
    return { id: q.id, supplier: s.companyName, supplierEmail: s.owner.email };
  } finally {
    await ctx.dispose();
  }
}

/** The visible actions cell of one quotation row (table or card layout). */
const rowOf = (page: Page, qt: string) => page.locator(`[data-testid="quotation-actions-${qt}"]:visible`);
const statusOf = (page: Page, qt: string) =>
  page
    .locator("tr:visible, li:visible, [role=listitem]:visible")
    .filter({ has: page.locator(`[data-testid="quotation-actions-${qt}"]`) })
    .getByTestId("quotation-status");

async function rowAction(page: Page, qt: string, action: string) {
  await rowOf(page, qt).getByTestId("quotation-menu").click();
  await page.getByRole("menuitem", { name: action }).click();
}

async function openDetail(page: Page, rfqId: string) {
  await page.goto(`/buyer/rfqs/${rfqId}`);
  await expect(page.getByTestId("rfq-detail")).toBeVisible();
  await expect(page.getByTestId("rfq-responses").getByRole("heading", { level: 2 })).toContainText(
    /Supplier Responses \(\d+\)/,
  );
}

test.describe("@WF-016 my RFQs", () => {
  test("@WF-016 empty state, tabs with server counts, search and delete draft (RFQ-04, RFQ-10)", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    await freshBuyer(page, `wf016-${token().slice(0, 6)}`);
    await page.goto("/buyer/rfqs");
    const list = page.getByTestId("rfq-list");
    await expect(list.getByRole("heading", { level: 1, name: "My RFQs" })).toBeVisible();
    // BR-RFQ-20: the buyer's own list, not the wireframe's public "RFQ Marketplace" feed.
    await expect(page.getByText("Open buying requests from verified buyers")).toHaveCount(0);
    await expect(page.getByTestId("rfq-empty")).toContainText("No RFQs yet");
    await expect(page.getByTestId("rfq-tab-count-all")).toContainText("0");
    await expectNoAxeViolations(page);

    const tag = token();
    const draft = await apiRfq(page, `Jute tote draft ${tag} (fictional)`, false);
    const open = await apiRfq(page, `Jute tote open ${tag} (fictional)`, true);
    await page.reload();
    await expect(page.getByTestId("rfq-tab-count-all")).toContainText("2");
    await expect(page.getByTestId("rfq-tab-count-draft")).toContainText("1");
    await expect(page.getByTestId("rfq-tab-count-open")).toContainText("1");
    await expect(page.getByTestId("rfq-tab-count-quoting")).toContainText("0");
    await expect(page.locator('[data-testid="rfq-link"]:visible')).toHaveCount(2);
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    await page.getByTestId("rfq-tab-open").click();
    await expect(page).toHaveURL(/\/buyer\/rfqs\?tab=open$/);
    await expect(page.getByTestId("rfq-tab-open")).toHaveAttribute("aria-current", "page");
    const openLink = page.locator('[data-testid="rfq-link"]:visible');
    await expect(openLink).toHaveCount(1);
    await expect(openLink).toHaveAttribute("href", `/buyer/rfqs/${open}`);

    await page.getByTestId("rfq-tab-expired").click();
    await expect(page.getByTestId("rfq-empty")).toContainText("No expired RFQs");

    await page.goto(`/buyer/rfqs?q=${encodeURIComponent(draft)}`);
    await expect(page.getByTestId("rfq-search")).toHaveValue(draft);
    await expect(page.locator('[data-testid="rfq-link"]:visible')).toHaveCount(1);
    await page.goto("/buyer/rfqs?q=zzqqxxnothing");
    await expect(page.getByTestId("rfq-empty")).toContainText("No RFQs match your search");

    // RFQ-10 draft row action after a confirm naming the RFQ (BR-GEN-14).
    await page.goto("/buyer/rfqs?tab=draft");
    await page.locator('[data-testid="rfq-delete-draft"]:visible').click();
    const dialog = page.getByRole("alertdialog", { name: new RegExp(`Delete draft ${draft}`) });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Delete Draft" }).click();
    await expect(page.getByTestId("rfq-empty")).toContainText("No draft RFQs");
    await expect(page.getByTestId("rfq-tab-count-draft")).toContainText("0");
  });

  test("@WF-016 load failure shows the error state with Try Again", async ({ page }) => {
    await signIn(page, BUYER_OWNER);
    let fail = true;
    await page.route("**/api/v1/buyer/rfqs?*", (route) =>
      fail
        ? route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({ error: { code: "INTERNAL_ERROR", message: "x", requestId: "req_wf016" } }),
          })
        : route.continue(),
    );
    await page.goto("/buyer/rfqs");
    const err = page.getByTestId("load-error");
    await expect(err).toContainText("We couldn't load your RFQs");
    await expect(err).toContainText("req_wf016");
    await expectNoAxeViolations(page);
    fail = false;
    await err.getByRole("button", { name: /Try Again/ }).click();
    await expect(page.getByTestId("rfq-tabs")).toBeVisible();
    await expect(page.getByTestId("load-error")).toHaveCount(0);
  });

  test("@WF-016 @WF-017 supplier-only users are denied; guests sign in", async ({ page }) => {
    await page.goto("/buyer/rfqs");
    await expect(page).toHaveURL(/\/auth\/sign-in\?next=%2Fbuyer%2Frfqs/);
    await signIn(page, SUPPLIER_OWNER);
    await page.goto("/buyer/rfqs");
    await expect(page.getByTestId("permission-denied")).toBeVisible();
    await expect(page.getByTestId("rfq-list")).toHaveCount(0);
    await page.goto("/buyer/rfqs/RFQ-8821");
    await expect(page.getByTestId("permission-denied")).toBeVisible();
    await expect(page.getByTestId("rfq-detail")).toHaveCount(0);
    await expectNoAxeViolations(page);
  });
});

test.describe("@WF-017 RFQ detail", () => {
  test("@WF-017 seeded RFQ-8821: summary, timeline and supplier responses (read only)", async ({ page }) => {
    await signIn(page, BUYER_OWNER);
    const api = await page.request.get("/api/v1/buyer/rfqs/RFQ-8821");
    expect(api.status()).toBe(200);
    const rfq = (await api.json()) as { title: string; status: string; timeline: unknown[] };
    const rows = (await (await page.request.get("/api/v1/buyer/rfqs/RFQ-8821/quotations?limit=50")).json()) as {
      items: { id: string }[];
    };
    await page.goto("/buyer/rfqs/RFQ-8821");
    // A11Y-10: the tab title names the record.
    await expect(page).toHaveTitle("RFQ-8821 · RFQ | Tenzen.shop");
    const detail = page.getByTestId("rfq-detail");
    await expect(detail.getByRole("heading", { level: 1, name: rfq.title })).toBeVisible();
    await expect(page.getByTestId("rfq-status").locator("[data-status]")).toHaveAttribute("data-status", rfq.status);
    await expect(page.getByRole("list", { name: "RFQ status history" }).getByRole("listitem")).toHaveCount(
      rfq.timeline.length,
    );
    await expect(page.getByRole("complementary", { name: "RFQ Summary" })).toBeVisible();
    for (const q of rows.items) await expect(rowOf(page, q.id)).toBeVisible();
    // UX-1 (M3 UX review): from 1280 px the responses are a table with every spec 04 §9 column, incl. MOQ and Valid
    // Until, and it does not scroll sideways; narrower they are cards.
    const responses = page.getByTestId("rfq-responses");
    if ((page.viewportSize()?.width ?? 0) >= 1280) {
      const table = responses.getByTestId("table-view");
      await expect(table).toBeVisible();
      await expect(responses.getByTestId("card-view")).toBeHidden();
      for (const h of ["Supplier", "Unit / Total", "MOQ", "Lead Time", "Valid Until", "Status"]) {
        await expect(table.getByRole("columnheader", { name: h, exact: true })).toBeVisible();
      }
      expect(await table.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    } else {
      await expect(responses.getByTestId("card-view")).toBeVisible();
    }
    // The Messages panel follows FF_RFQ_MESSAGES (B-71): absent while it is off; Compare (WF-018) is covered by T3-24.
    if (REMOTE || !(await flagOn("FF_RFQ_MESSAGES"))) {
      await expect(page.getByTestId("quotation-messages")).toHaveCount(0);
    } else {
      await expect(page.getByTestId("quotation-messages")).toBeVisible();
    }
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    // View (BQT-02) in the drawer.
    const first = rows.items[0]!.id;
    await rowOf(page, first).getByRole("button", { name: `View quotation ${first}` }).click();
    const drawer = page.getByTestId("quotation-drawer");
    await expect(drawer).toContainText(first);
    await expect(drawer.getByRole("heading", { name: "Terms" })).toBeVisible();
    await expectNoAxeViolations(page);
  });

  test("@WF-017 another company's RFQ is not found; a malformed id is 404", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    await freshBuyer(page, `wf017nf-${token().slice(0, 6)}`);
    await page.goto("/buyer/rfqs/RFQ-8821");
    await expect(page.getByTestId("rfq-not-found")).toContainText("RFQ not found");
    await expect(page.getByTestId("rfq-detail")).toHaveCount(0);
    const res = await page.goto("/buyer/rfqs/not-an-rfq");
    expect(res?.status()).toBe(404);
  });

  test("@WF-017 shortlist → request revision → reject → accept: siblings Not Selected, order as plain text (BQT-03..06, D2)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(120_000);
    await freshBuyer(page, `wf017-${token().slice(0, 6)}`);
    const rfqId = await apiRfq(page, `Jute tote award ${token()} (fictional)`, true);
    const a = await apiQuote(page, rfqId, 140, 30);
    const b = await apiQuote(page, rfqId, 155, 25);
    const c = await apiQuote(page, rfqId, 170, 40);

    await openDetail(page, rfqId);
    await expect(page.getByTestId("rfq-status").locator("[data-status]")).toHaveAttribute(
      "data-status",
      "quotes_received",
    );
    for (const q of [a, b, c]) await expect(statusOf(page, q.id)).toContainText("Submitted");
    // "Compare Quotes" (WF-018, T3-24) is offered with 2+ quotations; it opens the selection, never a bare link.
    await expect(page.getByTestId("rfq-compare")).toBeVisible();
    await expect(page.locator('a[href*="/compare"]')).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    // A11Y-01 (M3 accessibility review): a dialog opened from the row's "More actions" menu returns focus to that
    // menu's trigger when it closes without acting (Esc, Go Back), not to <body>.
    const trigger = rowOf(page, c.id).getByTestId("quotation-menu");
    await trigger.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "Reject" }).focus();
    await page.keyboard.press("Enter");
    const rejectDialog = page.getByRole("alertdialog").or(page.getByRole("dialog"));
    await expect(rejectDialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(rejectDialog).toBeHidden();
    await expect(trigger).toBeFocused();
    await trigger.click();
    await page.getByRole("menuitem", { name: "Accept Quotation" }).click();
    await expect(rejectDialog).toBeVisible();
    await rejectDialog.getByRole("button", { name: "Go Back" }).click();
    await expect(rejectDialog).toBeHidden();
    await expect(trigger).toBeFocused();

    // BQT-03 shortlist A → RFQ Shortlisted.
    await rowAction(page, a.id, "Shortlist");
    await expect(page.getByTestId("rfq-notice")).toContainText(`Quotation ${a.id} shortlisted`);
    await expect(statusOf(page, a.id)).toContainText("Shortlisted");
    await expect(page.getByTestId("rfq-status").locator("[data-status]")).toHaveAttribute("data-status", "shortlisted");

    // BQT-04 request revision on B (note required).
    await rowAction(page, b.id, "Request Revision");
    const rev = page.getByRole("dialog", { name: new RegExp(`Request a revision of ${b.id}`) });
    // RFQ quotation: the consequence names the shortlist (the inquiry variant does not, WF-019).
    await expect(rev).toContainText("The quotation stays on your shortlist.");
    await rev.getByTestId("revision-confirm").click();
    await expect(rev.getByText("Tell the supplier what to change.")).toBeVisible();
    await rev.getByTestId("revision-note").fill("Please quote a 20-day lead time.");
    await rev.getByTestId("revision-confirm").click();
    await expect(rev).toBeHidden();
    await expect(statusOf(page, b.id)).toContainText("Revision Requested");

    // BQT-05 reject C with a reason code (FF_QUOTATION_REASON_CODES, B-74 approved): the code is required, the
    // details are optional and travel as the note.
    await rowAction(page, c.id, "Reject");
    const rej = page.getByRole("alertdialog", { name: new RegExp(`Reject quotation ${c.id}`) });
    await rej.getByTestId("reason-dialog-confirm").click();
    await expect(rej.getByText("Choose a reason.")).toBeVisible();
    await rej.getByRole("combobox", { name: "Reason" }).click();
    await page.getByRole("option", { name: "Price too high" }).click();
    await rej.getByRole("textbox", { name: /Details/ }).fill("Price above our target.");
    await rej.getByTestId("reason-dialog-confirm").click();
    await expect(rej).toBeHidden();
    await expect(statusOf(page, c.id)).toContainText("Rejected");
    expect(
      await db.quotation.findFirstOrThrow({
        where: { publicId: c.id },
        select: { rejectReason: true, rejectNote: true },
      }),
    ).toEqual({ rejectReason: "price_too_high", rejectNote: "Price above our target." });
    await expectNoAxeViolations(page);

    // BQT-06 accept A from the View drawer (ReasonDialog with the summary).
    await rowOf(page, a.id).getByRole("button", { name: `View quotation ${a.id}` }).click();
    await page.getByTestId("quotation-drawer-actions").getByRole("button", { name: "Accept Quotation" }).click();
    const acc = page.getByRole("alertdialog", { name: new RegExp(`Accept quotation ${a.id}`) });
    await expect(acc).toContainText(a.supplier);
    await expect(acc).toContainText("Pending Supplier Acceptance");
    await expectNoAxeViolations(page);
    await acc.getByTestId("reason-dialog-confirm").click();
    await expect(acc).toBeHidden();

    const order = await db.order.findFirstOrThrow({
      where: { quotation: { publicId: a.id } },
      select: { publicId: true, status: true },
    });
    expect(order.status).toBe("pending_supplier_acceptance");
    const text = `${order.publicId} · Pending Supplier Acceptance`;
    await expect(page.getByTestId("rfq-notice")).toContainText(text);
    await expect(page.getByTestId("rfq-order")).toHaveText(`Order ${text}`);
    // the M4 switch shipped in T4-36 (ADR-007 §8 M4 amendment, CTO D11): the order id is the one link in the
    // order line and opens WF-026 (plain text under D2 before); the target is checked at the end of this test.
    await expect(page.getByTestId("rfq-order").locator("a")).toHaveCount(1);
    await expect(page.getByTestId("rfq-order-link")).toHaveAttribute("href", `/buyer/orders/${order.publicId}`);
    await expect(page.getByTestId("rfq-status").locator("[data-status]")).toHaveAttribute("data-status", "awarded");
    await expect(statusOf(page, a.id)).toContainText("Accepted");
    await expect(statusOf(page, b.id)).toContainText("Not Selected");
    await expect(statusOf(page, c.id)).toContainText("Rejected");
    await expect(page.getByRole("list", { name: "RFQ status history" })).toContainText("Order Created");
    // Nothing left to decide: no row menus.
    await expect(page.locator('[data-testid="quotation-menu"]:visible')).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    // RFQ-08 close is offered once awarded (actions.close) → Closed.
    await page.getByTestId("rfq-close").click();
    const close = page.getByRole("alertdialog", { name: new RegExp(`Close RFQ ${rfqId}`) });
    await close.getByTestId("reason-dialog-confirm").click();
    await expect(close).toBeHidden();
    await expect(page.getByTestId("rfq-status").locator("[data-status]")).toHaveAttribute("data-status", "closed");
    await expect(page.getByTestId("rfq-order")).toHaveText(`Order ${text}`);
    await expect(page.getByTestId("rfq-actions")).toHaveCount(0);
    // The order link opens WF-026 (the M4 switch, T4-36).
    await page.getByTestId("rfq-order-link").click();
    await expect(page).toHaveURL(new RegExp(`/buyer/orders/${order.publicId}$`));
    await expect(page.getByRole("heading", { level: 1 })).toContainText(order.publicId);
  });

  test("@WF-017 stale data: a 409 says what changed and reloads (BQT-03)", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    await freshBuyer(page, `wf017st-${token().slice(0, 6)}`);
    const rfqId = await apiRfq(page, `Jute tote stale ${token()} (fictional)`, true);
    const a = await apiQuote(page, rfqId, 140, 30);
    await openDetail(page, rfqId);
    await expect(statusOf(page, a.id)).toContainText("Submitted");
    // Another teammate rejects it meanwhile (same company, through the API).
    const r = await page.request.post(`/api/v1/buyer/quotations/${a.id}/reject`, {
      headers: originHeader(page),
      data: { reasonCode: "chose_another_supplier", reason: "Decided elsewhere (fictional)." },
    });
    expect(r.status()).toBe(200);
    await rowAction(page, a.id, "Shortlist");
    const notice = page.getByTestId("rfq-notice");
    await expect(notice).toContainText("We couldn't shortlist this quotation");
    await expect(notice).toContainText("it is now Rejected");
    await expect(statusOf(page, a.id)).toContainText("Rejected");
    await expectNoAxeViolations(page);
  });

  test("@WF-017 edit, extend deadline and cancel follow the RFQ actions (RFQ-02, RFQ-09)", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    await freshBuyer(page, `wf017ed-${token().slice(0, 6)}`);
    const rfqId = await apiRfq(page, `Jute tote edit ${token()} (fictional)`, true);
    await openDetail(page, rfqId);
    await expect(page.getByTestId("rfq-responses-empty")).toContainText("No quotations yet");
    // Published: edit, extend, cancel and close (FF_RFQ_CLOSE_RULES, B-07 approved: close before award = Cancelled);
    // no delete.
    await expect(page.getByTestId("rfq-edit")).toBeVisible();
    await expect(page.getByTestId("rfq-extend")).toBeVisible();
    await expect(page.getByTestId("rfq-cancel")).toBeVisible();
    await expect(page.getByTestId("rfq-close")).toBeVisible();
    await expect(page.getByTestId("rfq-delete-draft")).toHaveCount(0);

    await page.getByTestId("rfq-edit").click();
    const form = page.getByTestId("rfq-edit-form");
    await form.getByRole("textbox", { name: "Packaging requirements" }).fill("50 pcs per carton (fictional)");
    await page.getByTestId("rfq-edit-save").click();
    await expect(form).toBeHidden();
    await expect(page.getByTestId("rfq-notice")).toContainText(`${rfqId} updated`);
    await expect(page.getByTestId("rfq-detail")).toContainText("50 pcs per carton (fictional)");

    const before = (await (await page.request.get(`/api/v1/buyer/rfqs/${rfqId}`)).json()) as { deadline: string };
    const later = new Date(Date.parse(before.deadline) + 7 * 86_400_000).toISOString().slice(0, 10);
    await page.getByTestId("rfq-extend").click();
    await page.getByTestId("rfq-extend-date").fill(later);
    await page.getByTestId("rfq-extend-save").click();
    await expect(page.getByTestId("rfq-notice")).toContainText("Deadline extended");
    const after = (await (await page.request.get(`/api/v1/buyer/rfqs/${rfqId}`)).json()) as { deadline: string };
    expect(after.deadline.slice(0, 10)).toBe(later);

    await page.getByTestId("rfq-cancel").click();
    const cancel = page.getByRole("alertdialog", { name: new RegExp(`Cancel RFQ ${rfqId}`) });
    await cancel.getByRole("textbox", { name: /Reason/ }).fill("Sourcing plan changed (fictional).");
    await cancel.getByTestId("reason-dialog-confirm").click();
    await expect(cancel).toBeHidden();
    await expect(page.getByTestId("rfq-status").locator("[data-status]")).toHaveAttribute("data-status", "cancelled");
    await expect(page.getByTestId("rfq-detail")).toContainText("Sourcing plan changed (fictional).");
    await expect(page.getByTestId("rfq-actions")).toHaveCount(0);
    await expectNoAxeViolations(page);
  });

  test("@WF-017 a viewer sees the RFQ and quotations without any action", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const owner = await freshBuyer(page, `wf017vo-${token().slice(0, 6)}`);
    const rfqId = await apiRfq(page, `Jute tote viewer ${token()} (fictional)`, true);
    const a = await apiQuote(page, rfqId, 140, 30);
    const viewer = await createUser({ tag: `wf017vw-${token().slice(0, 6)}`, name: "Jonas Weber (fictional)" });
    await db.membership.create({
      data: {
        id: randomUUID(),
        userId: viewer.id,
        companyKind: "buyer",
        buyerCompanyId: owner.buyerCompanyId,
        role: "viewer",
      },
    });
    await page.context().clearCookies();
    await signInFresh(page, viewer.email);
    await openDetail(page, rfqId);
    await expect(rowOf(page, a.id)).toBeVisible();
    await expect(page.getByTestId("rfq-actions")).toHaveCount(0);
    await expect(page.locator('[data-testid="quotation-menu"]:visible')).toHaveCount(0);
    await rowOf(page, a.id).getByRole("button", { name: `View quotation ${a.id}` }).click();
    await expect(page.getByTestId("quotation-drawer")).toContainText(a.id);
    await expect(page.getByTestId("quotation-drawer-actions")).toHaveCount(0);
    await expectNoAxeViolations(page);
  });
});

// ---- D-31 approved trade extras (flag-gated; each test runs on the side of its flag the environment runs) ----------

test.describe("@WF-017 approved trade extras (D-31)", () => {
  test("@WF-017 Messages (B-71, FF_RFQ_MESSAGES): one thread per quotation; the buyer writes, the supplier answers as the other side", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.skip(!(await flagOn("FF_RFQ_MESSAGES")), FLAG_OFF("FF_RFQ_MESSAGES"));
    test.setTimeout(120_000);
    const tag = token();
    await freshBuyer(page, `wf017m-${tag.slice(0, 6)}`);
    const rfqId = await apiRfq(page, `Jute tote thread ${tag} (fictional)`, true);
    const a = await apiQuoteWith(page, rfqId, 140, 30);
    const b = await apiQuoteWith(page, rfqId, 150, 20);

    await openDetail(page, rfqId);
    const panel = page.getByTestId("quotation-messages");
    await expect(panel.getByRole("heading", { name: "Messages", exact: true })).toBeVisible();
    await expect(panel).toContainText("No messages yet");
    // Two quotations: the buyer picks whose thread to read.
    await expect(panel.getByTestId("quotation-messages-picker")).toBeVisible();
    await expectNoAxeViolations(page);

    const pick = async (qt: string) => {
      await page.getByTestId("quotation-messages-picker").getByRole("combobox").click();
      await page.getByRole("option", { name: new RegExp(qt) }).click();
      await expect(page.getByTestId("quotation-messages").getByText(`about quotation ${qt}`).first()).toBeVisible();
    };
    await pick(a.id);
    const question = `Is the print water-based ink? ${tag}`;
    await panel.getByRole("textbox", { name: /Reply to/ }).fill(question);
    await panel.getByRole("button", { name: /Send/ }).click();
    await expect(panel.getByText(question)).toBeVisible();

    // A's supplier reads it (the sender is "Buyer", BR-RFQ-13) and answers through SQT-14.
    const sup = await apiSession(page, a.supplierEmail);
    const reply = `Confirmed: water-based, 2 colours. ${tag}`;
    try {
      const list = (await (await sup.get(`/api/v1/supplier/quotations/${a.id}/messages`)).json()) as {
        items: { body: string; sender: { name: string } | null; side: string }[];
      };
      expect(list.items.find((m) => m.body === question)).toMatchObject({ side: "buyer", sender: { name: "Buyer" } });
      const r = await sup.post(`/api/v1/supplier/quotations/${a.id}/messages`, {
        headers: { "idempotency-key": randomUUID() },
        data: { body: reply },
      });
      expect(r.status(), await r.text()).toBe(201);
    } finally {
      await sup.dispose();
    }
    await page.reload();
    await pick(a.id);
    await expect(page.getByTestId("quotation-messages").getByText(reply)).toBeVisible();
    // B's thread is separate: it holds neither message.
    await pick(b.id);
    await expect(page.getByTestId("quotation-messages")).toContainText("No messages yet");
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });

  test("@WF-017 accept modal shows the ship-to (B-69, FF_ACCEPT_SHIP_TO): RFQ destination, then the default address with a change link", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.skip(!(await flagOn("FF_ACCEPT_SHIP_TO")), FLAG_OFF("FF_ACCEPT_SHIP_TO"));
    test.setTimeout(120_000);
    const tag = token();
    const buyer = await freshBuyer(page, `wf017s-${tag.slice(0, 6)}`);
    const rfqId = await apiRfq(page, `Jute tote ship ${tag} (fictional)`, true);
    const a = await apiQuote(page, rfqId, 140, 30);

    await openDetail(page, rfqId);
    await rowOf(page, a.id).getByRole("button", { name: `View quotation ${a.id}` }).click();
    await page.getByTestId("quotation-drawer-actions").getByRole("button", { name: "Accept Quotation" }).click();
    let acc = page.getByRole("alertdialog", { name: new RegExp(`Accept quotation ${a.id}`) });
    let shipTo = acc.getByTestId("accept-ship-to");
    // No default ship-to address yet: the RFQ destination (Hamburg, Germany).
    await expect(shipTo).toHaveAttribute("data-state", "ready");
    await expect(shipTo).toContainText("Port: Hamburg");
    await expect(shipTo).toContainText("Germany");
    await expect(acc.getByTestId("accept-ship-to-change")).toHaveAttribute("href", "/buyer/settings/addresses");
    await expectNoAxeViolations(page);
    await acc.getByRole("button", { name: "Go Back" }).click();
    await expect(acc).toBeHidden();

    // A default ship-to address (BR-ACC-15) wins; the order snapshots exactly what the modal showed.
    await db.address.create({
      data: {
        buyerCompanyId: buyer.buyerCompanyId,
        type: "ship_to",
        label: `Warehouse ${tag}`,
        line1: "Am Sandtorkai 1",
        city: "Hamburg",
        postcode: "20457",
        country: "DE",
        isDefault: true,
      },
    });
    await page.keyboard.press("Escape");
    await openDetail(page, rfqId);
    await rowOf(page, a.id).getByRole("button", { name: `View quotation ${a.id}` }).click();
    await page.getByTestId("quotation-drawer-actions").getByRole("button", { name: "Accept Quotation" }).click();
    acc = page.getByRole("alertdialog", { name: new RegExp(`Accept quotation ${a.id}`) });
    shipTo = acc.getByTestId("accept-ship-to");
    await expect(shipTo).toContainText(`Warehouse ${tag}`);
    await expect(shipTo).toContainText("Am Sandtorkai 1");
    await expect(shipTo).toContainText("20457 Hamburg");
    await expect(shipTo).toContainText("Your company's default ship-to address.");
    await expect(acc.getByTestId("accept-ship-to-change")).toHaveText("Change default address");
    await acc.getByTestId("reason-dialog-confirm").click();
    // BQT-06 runs one locked transaction (order, siblings, notices): allow a loaded test server time to answer.
    await expect(acc).toBeHidden({ timeout: 20_000 });
    const order = await db.order.findFirstOrThrow({ where: { quotation: { publicId: a.id } }, select: { shipTo: true } });
    expect(order.shipTo).toMatchObject({ source: "default_address", label: `Warehouse ${tag}`, line1: "Am Sandtorkai 1", country: "DE" });
  });
});
