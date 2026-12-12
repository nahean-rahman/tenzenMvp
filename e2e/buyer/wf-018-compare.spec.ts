// WF-018 quotation comparison (`/buyer/rfqs/:id/compare`, RFQ-07, BQT-04..06) (T3-24). The buyer selects 2–4
// supplier responses on the WF-017 RFQ detail ("Compare Quotes", BR-RFQ-15) and the URL carries the selected QT ids.
// The DS table marks "Lowest" only within one currency (a note explains mixed currencies) and "Fastest" (BR-QT-10);
// supplier metrics read "—" (FF_SUPPLIER_METRICS off) and there is no rating (B-23) and no Export (FF_EXTRA_EXPORTS
// off, B-38). Accept Quotation / Request Changes / Reject follow each column's server `actions`; accept sends an
// Idempotency-Key and shows the order as plain text "ORD-… · Pending Supplier Acceptance" (CTO D2). Stale data → 409
// → a clear message and a reload. Another company's RFQ is not found, supplier-only users are denied. Every fixture is
// new and fictional (16-letter tokens); seed rows are only read. Pages are reached directly; only the WF-017 → WF-018
// entry is used.
import { randomInt, randomUUID } from "node:crypto";
import { expect, request, test, type APIRequestContext, type Page } from "@playwright/test";
import { TEST_PASSWORD, createUser, db, isolateClient } from "../auth/helpers";
import { NEEDS_DB, REMOTE, authPost } from "../remote";
import {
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

test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

/** A fresh, e-mail-verified buyer owner with its own fictional company, signed in on the page. */
async function freshBuyer(page: Page, tag: string) {
  const u = await createUser({ tag, name: "Lena Fischer (fictional)", buyerCompany: true });
  await signInFresh(page, u.email);
  return u;
}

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

/** A Verified fictional supplier submits a quotation on the RFQ (SQT-02 create + SQT-05 submit). */
async function apiQuote(
  page: Page,
  rfqId: string,
  unitPriceMinor: number,
  leadTimeDays: number,
  currency: "USD" | "BDT" = "USD",
) {
  const s = await createSupplier({ tag: `cmp-${token().slice(0, 6)}`, level: "verified" });
  const ctx = await apiSession(page, s.owner.email);
  try {
    const c = await ctx.post("/api/v1/supplier/quotations", {
      headers: { "idempotency-key": randomUUID() },
      data: {
        rfqId,
        quantity: 2000,
        unit: "pcs",
        unitPrice: { amountMinor: unitPriceMinor, currency },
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
    return { id: q.id, supplier: s.companyName };
  } finally {
    await ctx.dispose();
  }
}

const compareUrl = (rfqId: string, ids: string[]) =>
  `/buyer/rfqs/${rfqId}/compare?${ids.map((id) => `quotationIds=${id}`).join("&")}`;

const table = (page: Page) => page.getByTestId("quotation-compare");
/** The column header cell of one quotation. */
const headOf = (page: Page, qt: string) => table(page).locator("thead th").filter({ hasText: qt });
const statusOf = (page: Page, qt: string) => headOf(page, qt).locator("[data-status]");
const actionsOf = (page: Page, qt: string) => page.getByTestId(`compare-actions-${qt}`);

/** The quotation ids of the compare columns, in order. */
async function columnIds(page: Page) {
  return (await table(page).locator("thead th .t-mono-id").allTextContents()).map((t) => t.trim());
}

/**
 * Ticks the WF-017 row checkboxes of these quotations (table or card layout) and opens the comparison. Returns the
 * ids in the responses table's order (RFQ-06), which is the column order the compare URL carries.
 */
async function selectAndCompare(page: Page, rfqId: string, ids: string[]) {
  const rows = (await (
    await page.request.get(`/api/v1/buyer/rfqs/${rfqId}/quotations?limit=50`)
  ).json()) as { items: { id: string }[] };
  const ordered = rows.items.map((q) => q.id).filter((id) => ids.includes(id));
  expect(ordered).toHaveLength(ids.length);
  await page.goto(`/buyer/rfqs/${rfqId}`);
  await expect(page.getByTestId("rfq-detail")).toBeVisible();
  for (const id of ids) {
    await page
      .getByRole("checkbox", { name: new RegExp(`^Select ${id}\\b`) })
      .filter({ visible: true })
      .check();
  }
  await page.getByTestId("rfq-compare").click();
  return ordered;
}

test.describe("@WF-018 quotation comparison", () => {
  test("@WF-018 select 2, 3 and 4 on the RFQ detail → compare shows them; Lowest / Fastest; out-of-range selections", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(180_000);
    await freshBuyer(page, `wf018-${token().slice(0, 6)}`);
    const rfqId = await apiRfq(page, `Jute tote compare ${token()} (fictional)`);
    // A: lowest price; B: fastest; the others neither.
    const a = await apiQuote(page, rfqId, 140, 30);
    const b = await apiQuote(page, rfqId, 155, 21);
    const c = await apiQuote(page, rfqId, 170, 40);
    const d = await apiQuote(page, rfqId, 165, 35);
    const e = await apiQuote(page, rfqId, 180, 45);

    // Compare Quotes with nothing or five selected explains the 2–4 rule and stays on the RFQ.
    await page.goto(`/buyer/rfqs/${rfqId}`);
    await expect(page.getByTestId("rfq-compare-hint")).toContainText("Select 2 to 4 quotations");
    await page.getByTestId("rfq-compare").click();
    await expect(
      page.getByRole("alert").filter({ hasText: "Select 2 to 4 quotations to compare" }),
    ).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/buyer/rfqs/${rfqId}$`));
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
    for (const q of [a, b, c, d, e]) {
      await page
        .getByRole("checkbox", { name: new RegExp(`^Select ${q.id}\\b`) })
        .filter({ visible: true })
        .check();
    }
    await page.getByTestId("rfq-compare").click();
    await expect(page.getByRole("alert").filter({ hasText: "5 selected" })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/buyer/rfqs/${rfqId}$`));

    for (const ids of [
      [a.id, b.id],
      [a.id, b.id, c.id],
      [a.id, b.id, c.id, d.id],
    ]) {
      const ordered = await selectAndCompare(page, rfqId, ids);
      await expect(page).toHaveURL(compareUrl(rfqId, ordered));
      await expect(
        page.getByRole("heading", { level: 1, name: "Compare Quotations" }),
      ).toBeVisible();
      await expect(table(page).locator("table")).toHaveAttribute(
        "data-columns",
        String(ids.length),
      );
      expect(await columnIds(page)).toEqual(ordered);
      await expect(table(page).locator('[data-row="unit-price"] [data-best="Lowest"]')).toHaveCount(
        1,
      );
      await expect(table(page).locator('[data-row="lead-time"] [data-best="Fastest"]')).toHaveCount(
        1,
      );
      await expectNoHorizontalOverflow(page);
    }

    // The 4-column comparison against RFQ-07's own highlights (BR-QT-10).
    const api = (await (
      await page.request.get(
        `/api/v1/buyer/rfqs/${rfqId}/compare?${[a, b, c, d].map((q) => `quotationIds=${q.id}`).join("&")}`,
      )
    ).json()) as { highlights: { unitPrice: string[]; total: string[]; leadTime: string[] } };
    expect(api.highlights).toEqual({ unitPrice: [a.id], total: [a.id], leadTime: [b.id] });
    const cols = await columnIds(page);
    const bestCol = async (row: string, label: string) =>
      table(page)
        .locator(`[data-row="${row}"] td`)
        .evaluateAll((tds, l) => tds.findIndex((td) => td.getAttribute("data-best") === l), label);
    expect(cols[await bestCol("unit-price", "Lowest")]).toBe(a.id);
    expect(cols[await bestCol("total", "Lowest")]).toBe(a.id);
    expect(cols[await bestCol("lead-time", "Fastest")]).toBe(b.id);
    // Supplier, verification badge, QT number and status per column.
    await expect(headOf(page, a.id)).toContainText(a.supplier);
    await expect(headOf(page, a.id)).toContainText("Verified");
    await expect(statusOf(page, a.id)).toHaveAttribute("data-status", "submitted");
    // Metrics are "—" (FF_SUPPLIER_METRICS off); no rating (B-23); no Export (FF_EXTRA_EXPORTS off).
    await expect(table(page).locator('[data-row="response-rate"] td').first()).toContainText("—");
    await expect(table(page).locator('[data-row="on-time"] td').first()).toContainText("—");
    await expect(page.getByText(/Rating|Best rated/)).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Export/ })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /Export/ })).toHaveCount(0);
    // Award & Place Order is not the label (spec 04 §10): Accept Quotation.
    await expect(page.getByRole("button", { name: /Award/ })).toHaveCount(0);
    await expect(
      actionsOf(page, a.id).getByRole("button", { name: `Accept Quotation ${a.id}` }),
    ).toBeVisible();
    await expect(
      actionsOf(page, a.id).getByRole("button", { name: `Request Changes to ${a.id}` }),
    ).toBeVisible();
    await expect(
      actionsOf(page, a.id).getByRole("button", { name: `Reject ${a.id}` }),
    ).toBeVisible();
    await expectNoAxeViolations(page);

    // Back to RFQ.
    await page.getByTestId("compare-back").click();
    await expect(page).toHaveURL(new RegExp(`/buyer/rfqs/${rfqId}$`));

    // Typed URLs outside 2–4 never call RFQ-07: fewer → select more, more → choose up to four.
    await page.goto(compareUrl(rfqId, []));
    await expect(page.getByTestId("compare-too-few")).toContainText("Select quotations to compare");
    await page.goto(compareUrl(rfqId, [a.id]));
    await expect(page.getByTestId("compare-too-few")).toContainText(
      "Select one more quotation to compare",
    );
    await expectNoAxeViolations(page);
    await page.goto(compareUrl(rfqId, [a.id, b.id, c.id, d.id, e.id]));
    await expect(page.getByTestId("compare-too-many")).toContainText("Compare up to 4 quotations");
    await expect(page.getByTestId("quotation-compare")).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
    // A quotation of another RFQ → RFQ-07 422 `unavailable` → named in the state.
    const other = await db.quotation.findFirstOrThrow({
      where: {
        rfqId: { not: null },
        parentQuotationId: null,
        status: { not: "draft" },
        rfq: { publicId: { not: rfqId } },
      },
      select: { publicId: true },
    });
    await page.goto(compareUrl(rfqId, [a.id, other.publicId]));
    const un = page.getByTestId("compare-unavailable");
    await expect(un).toContainText("These quotations can't be compared");
    await expect(un).toContainText(other.publicId);
    await expectNoAxeViolations(page);
  });

  test("@WF-018 mixed currencies: no Lowest price, a note says why; Fastest still marked", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(120_000);
    await freshBuyer(page, `wf018fx-${token().slice(0, 6)}`);
    const rfqId = await apiRfq(page, `Jute tote currencies ${token()} (fictional)`);
    const usd = await apiQuote(page, rfqId, 140, 30, "USD");
    const bdt = await apiQuote(page, rfqId, 16500, 20, "BDT");
    await page.goto(compareUrl(rfqId, [usd.id, bdt.id]));
    await expect(table(page).locator("table")).toHaveAttribute("data-columns", "2");
    await expect(page.getByRole("note")).toContainText("different currencies (USD, BDT)");
    await expect(table(page).locator('[data-best="Lowest"]')).toHaveCount(0);
    await expect(table(page).locator('[data-row="lead-time"] [data-best="Fastest"]')).toHaveCount(
      1,
    );
    expect((await columnIds(page))[1]).toBe(bdt.id);
    const api = (await (
      await page.request.get(
        `/api/v1/buyer/rfqs/${rfqId}/compare?quotationIds=${usd.id}&quotationIds=${bdt.id}`,
      )
    ).json()) as { highlights: { unitPrice: string[]; total: string[]; leadTime: string[] } };
    expect(api.highlights).toEqual({ unitPrice: [], total: [], leadTime: [bdt.id] });
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });

  test("@WF-018 request changes, reject, then Accept Quotation: siblings Not Selected, order as plain text (BQT-04..06, D2)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(150_000);
    await freshBuyer(page, `wf018ac-${token().slice(0, 6)}`);
    const rfqId = await apiRfq(page, `Jute tote award ${token()} (fictional)`);
    const a = await apiQuote(page, rfqId, 140, 30);
    const b = await apiQuote(page, rfqId, 155, 25);
    const c = await apiQuote(page, rfqId, 170, 40);
    await page.goto(compareUrl(rfqId, [a.id, b.id, c.id]));
    await expect(table(page).locator("table")).toHaveAttribute("data-columns", "3");

    // BQT-04 Request Changes on B (the WF-017 revision dialog; note required).
    await actionsOf(page, b.id)
      .getByRole("button", { name: /Request Changes/ })
      .click();
    const rev = page.getByRole("dialog", { name: new RegExp(`Request a revision of ${b.id}`) });
    await rev.getByTestId("revision-confirm").click();
    await expect(rev.getByText("Tell the supplier what to change.")).toBeVisible();
    await rev.getByTestId("revision-note").fill("Please quote a 20-day lead time.");
    await expectNoAxeViolations(page);
    await rev.getByTestId("revision-confirm").click();
    await expect(rev).toBeHidden();
    await expect(page.getByTestId("compare-notice")).toContainText(
      `Revision requested from ${b.supplier}`,
    );
    await expect(statusOf(page, b.id)).toHaveAttribute("data-status", "revision_requested");

    // BQT-05 Reject C with a reason code (FF_QUOTATION_REASON_CODES, B-74 approved): the code is required, the
    // details are optional and travel as the note.
    await actionsOf(page, c.id)
      .getByRole("button", { name: /Reject/ })
      .click();
    const rej = page.getByRole("alertdialog", { name: new RegExp(`Reject quotation ${c.id}`) });
    await rej.getByTestId("reason-dialog-confirm").click();
    await expect(rej.getByText("Choose a reason.")).toBeVisible();
    await rej.getByRole("combobox", { name: "Reason" }).click();
    await page.getByRole("option", { name: "Price too high" }).click();
    await rej.getByRole("textbox", { name: /Details/ }).fill("Price above our target.");
    await rej.getByTestId("reason-dialog-confirm").click();
    await expect(rej).toBeHidden();
    await expect(statusOf(page, c.id)).toHaveAttribute("data-status", "rejected");
    expect(
      await db.quotation.findFirstOrThrow({
        where: { publicId: c.id },
        select: { rejectReason: true, rejectNote: true },
      }),
    ).toEqual({ rejectReason: "price_too_high", rejectNote: "Price above our target." });
    await expect(actionsOf(page, c.id)).toContainText("No actions available");

    // BQT-06 Accept Quotation on A: confirm dialog with the summary, one Idempotency-Key.
    const keys: string[] = [];
    page.on("request", (r) => {
      if (r.url().endsWith(`/api/v1/buyer/quotations/${a.id}/accept`))
        keys.push(r.headers()["idempotency-key"] ?? "");
    });
    await actionsOf(page, a.id)
      .getByRole("button", { name: /Accept Quotation/ })
      .click();
    const acc = page.getByRole("alertdialog", { name: new RegExp(`Accept quotation ${a.id}`) });
    await expect(acc).toContainText(a.supplier);
    await expect(acc).toContainText("Pending Supplier Acceptance");
    await expect(acc.getByTestId("reason-dialog-confirm")).toHaveText("Accept Quotation");
    await expectNoAxeViolations(page);
    await acc.getByTestId("reason-dialog-confirm").click();
    await expect(acc).toBeHidden();
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);

    const order = await db.order.findFirstOrThrow({
      where: { quotation: { publicId: a.id } },
      select: { publicId: true, status: true },
    });
    expect(order.status).toBe("pending_supplier_acceptance");
    const text = `${order.publicId} · Pending Supplier Acceptance`;
    await expect(page.getByTestId("compare-notice")).toContainText(`Quotation ${a.id} accepted.`);
    await expect(page.getByTestId("compare-notice")).toContainText(text);
    await expect(page.getByTestId("compare-order")).toHaveText(`Order ${text}`);
    // the M4 switch shipped in T4-36 (ADR-007 §8 M4 amendment, CTO D11): the order id links to its WF-026
    // page (plain text under D2 before); the target is checked below.
    await expect(page.getByTestId("compare-order-link")).toHaveAttribute(
      "href",
      `/buyer/orders/${order.publicId}`,
    );
    await expect(statusOf(page, a.id)).toHaveAttribute("data-status", "accepted");
    await expect(statusOf(page, b.id)).toHaveAttribute("data-status", "not_selected");
    await expect(statusOf(page, c.id)).toHaveAttribute("data-status", "rejected");
    for (const q of [a, b, c])
      await expect(actionsOf(page, q.id)).toContainText("No actions available");
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    // The order text survives a reload (RFQ-05 `order`), and its link opens the order (WF-026).
    await page.reload();
    await expect(page.getByTestId("compare-order")).toHaveText(`Order ${text}`);
    await page.getByTestId("compare-order-link").click();
    await expect(page).toHaveURL(new RegExp(`/buyer/orders/${order.publicId}$`));
    await expect(page.getByRole("heading", { level: 1 })).toContainText(order.publicId);
  });

  test("@WF-018 stale data: a 409 says what changed and reloads the column (BQT-05)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(120_000);
    await freshBuyer(page, `wf018st-${token().slice(0, 6)}`);
    const rfqId = await apiRfq(page, `Jute tote stale ${token()} (fictional)`);
    const a = await apiQuote(page, rfqId, 140, 30);
    const b = await apiQuote(page, rfqId, 150, 28);
    await page.goto(compareUrl(rfqId, [a.id, b.id]));
    await expect(statusOf(page, a.id)).toHaveAttribute("data-status", "submitted");
    // Another teammate rejects A meanwhile (same company, through the API).
    const r = await page.request.post(`/api/v1/buyer/quotations/${a.id}/reject`, {
      headers: originHeader(page),
      data: { reasonCode: "chose_another_supplier", reason: "Decided elsewhere (fictional)." },
    });
    expect(r.status()).toBe(200);
    await actionsOf(page, a.id)
      .getByRole("button", { name: /Reject/ })
      .click();
    const rej = page.getByRole("alertdialog", { name: new RegExp(`Reject quotation ${a.id}`) });
    await rej.getByRole("combobox", { name: "Reason" }).click();
    await page.getByRole("option", { name: "Price too high" }).click();
    await rej.getByRole("textbox", { name: /Details/ }).fill("Price above our target.");
    await rej.getByTestId("reason-dialog-confirm").click();
    await expect(rej.getByRole("alert")).toContainText("it is now Rejected");
    await expectNoAxeViolations(page);
    await rej.getByRole("button", { name: /Go Back|Cancel/ }).click();
    await expect(rej).toBeHidden();
    await expect(statusOf(page, a.id)).toHaveAttribute("data-status", "rejected");
    await expect(actionsOf(page, a.id)).toContainText("No actions available");
  });

  test("@WF-018 load failure shows the error state with Try Again", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(120_000);
    await freshBuyer(page, `wf018er-${token().slice(0, 6)}`);
    const rfqId = await apiRfq(page, `Jute tote error ${token()} (fictional)`);
    const a = await apiQuote(page, rfqId, 140, 30);
    const b = await apiQuote(page, rfqId, 150, 28);
    let fail = true;
    await page.route("**/api/v1/buyer/rfqs/*/compare?*", (route) =>
      fail
        ? route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({
              error: { code: "INTERNAL_ERROR", message: "x", requestId: "req_wf018" },
            }),
          })
        : route.continue(),
    );
    await page.goto(compareUrl(rfqId, [a.id, b.id]));
    const err = page.getByTestId("compare-error");
    await expect(err).toContainText("We couldn't load the comparison");
    await expect(err).toContainText("req_wf018");
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
    fail = false;
    await err.getByRole("button", { name: /Try Again/ }).click();
    await expect(table(page).locator("table")).toHaveAttribute("data-columns", "2");
    await expect(page.getByTestId("compare-error")).toHaveCount(0);
  });

  test("@WF-018 another company's RFQ is not found; supplier-only users are denied; guests sign in", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const seeded = await db.quotation.findMany({
      where: { rfq: { publicId: "RFQ-8821" }, parentQuotationId: null, status: { not: "draft" } },
      select: { publicId: true },
      take: 2,
    });
    const ids = seeded.map((q) => q.publicId);
    const url = compareUrl("RFQ-8821", ids.length ? ids : ["QT-55102", "QT-55108"]);

    await page.goto(url);
    await expect(page).toHaveURL(/\/auth\/sign-in\?next=/);

    await freshBuyer(page, `wf018nf-${token().slice(0, 6)}`);
    await page.goto(url);
    await expect(page.getByTestId("rfq-not-found")).toContainText("RFQ not found");
    await expect(page.getByTestId("compare-page")).toHaveCount(0);
    await expect(page.getByTestId("quotation-compare")).toHaveCount(0);
    await expectNoAxeViolations(page);
    const res = await page.goto("/buyer/rfqs/not-an-rfq/compare");
    expect(res?.status()).toBe(404);

    await page.context().clearCookies();
    await signIn(page, SUPPLIER_OWNER);
    await page.goto(url);
    await expect(page.getByTestId("permission-denied")).toBeVisible();
    await expect(page.getByTestId("compare-page")).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });
});
