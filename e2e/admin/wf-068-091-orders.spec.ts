// WF-068 Order Operations Monitor (`/admin/orders`) and WF-091 Order Lifecycle Map (`/admin/orders/lifecycle`)
// (T4-33; spec 06 §9, 08 §B; AORD-01, AORD-03, AORD-10, AORD-13; CTO D3; B-16, B-28, B-84). Covers: exceptions first
// with the approved signal chips only (delay, on hold, flagged, disputed; no B-84 derived ones while
// FF_ORDER_EXCEPTION_RULES is off), the views, search, status filter and its filtered-empty state, totals shown to
// every staff role (B-28); Flag and Clear Flag from the row with their audit rows; the lifecycle map with live counts,
// spec 08 §B captions (not the wireframe captions the rulings rejected) and the fixed 5 / 7 / 3-day rules; the spec 10
// states (loading skeleton, error with Try Again, session expired); roles (Finance reads without flag actions, a buyer
// is denied, a visitor is sent to the staff sign-in). Every fixture is new and fictional in the run's throwaway
// database. Reached directly: the sidebar entry arrives with T4-36 (the M4 switch).
import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeViolations, expectNoHorizontalOverflow, expectTableFitsBox } from "../design-system/helpers";
import { NEEDS_DB, NEEDS_STAFF_FIXTURE, REMOTE, STAFF_FIXTURE_AVAILABLE } from "../remote";
import { releaseStaffFixtures } from "../auth/staff-api";
import { BUYER_OWNER, signIn } from "../shell/helpers";
import { apiPost, auditRows, loaded, ready, shown, staffPage } from "./fixtures";
import { makeOrder, makeShipment, parties, token } from "./order-fixtures";

// T6-17: TSUP-04 removes this worker's staff fixture namespaces (no-op without the test-support API).
test.afterAll(async () => releaseStaffFixtures());

test.beforeEach(() => {
  test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);
});

async function open(page: Page, path: string) {
  await page.goto(path);
  await ready(page);
  await loaded(page);
}

async function checkPage(page: Page) {
  await expectNoHorizontalOverflow(page);
  await expectNoAxeViolations(page);
}

/** Visible order ids in list order (table or cards, whichever the width shows). */
async function listedIds(page: Page): Promise<string[]> {
  const links = page.locator('[data-testid^="order-link-"]:visible');
  const ids = await links.evaluateAll((els) =>
    els.map((e) => e.getAttribute("data-testid")!.replace("order-link-", "")),
  );
  return [...new Set(ids)];
}

async function choose(page: Page, label: string, option: string) {
  const opt = page.getByRole("option", { name: option, exact: true });
  // The list may re-render once after a client navigation: reopen until the listbox shows the option.
  await expect(async () => {
    if (!(await opt.isVisible())) await page.getByRole("combobox", { name: label }).click();
    await expect(opt).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
  await opt.click();
}

/** A pending order (no signal), an In Transit order with a supplier-reported delay, and an order on hold. */
async function monitorFixture() {
  const p = await parties();
  const plain = await makeOrder(p, "pending_supplier_acceptance");
  const late = await makeOrder(p, "in_transit");
  await makeShipment(late.id, "in_transit", { delayed: true, delayReason: "port_congestion" });
  const held = await makeOrder(p, "on_hold", { onHoldFromStatus: "processing" });
  const disputed = await makeOrder(p, "delivered", { hasOpenDispute: true });
  return {
    p,
    plain: plain.publicId,
    late: late.publicId,
    held: held.publicId,
    disputed: disputed.publicId,
  };
}

test.describe("@WF-068 order operations monitor", () => {
  test("@WF-068 exceptions first with approved signals only, views, search, filters and filtered empty", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(180_000);
    const f = await monitorFixture();
    await staffPage(page, ["operations"]);
    await open(page, `/admin/orders?q=${f.p.tok}`);
    await expect(page).toHaveTitle(/Order Operations/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Order Operations Monitor" }),
    ).toBeVisible();

    // Attention sort (CTO D3): every order with a signal comes before the pending one without.
    const ids = await listedIds(page);
    expect(new Set(ids)).toEqual(new Set([f.plain, f.late, f.held, f.disputed]));
    expect(ids[ids.length - 1]).toBe(f.plain);

    const row = (id: string) =>
      shown(page.locator("tr, li").filter({ has: page.getByTestId(`order-link-${id}`) }));
    await expect(row(f.late).locator('[data-signal="shipment_delayed"]')).toBeVisible();
    await expect(row(f.held).locator('[data-signal="on_hold"]')).toBeVisible();
    await expect(row(f.disputed).locator('[data-signal="disputed"]')).toBeVisible();
    await expect(row(f.plain).locator("[data-signal]")).toHaveCount(0);
    // No B-84 derived signal while FF_ORDER_EXCEPTION_RULES is off ("Auto-cancel in 4d" of the wireframe).
    await expect(page.locator('[data-signal="late_acceptance"]')).toHaveCount(0);
    // Order totals are visible to every staff role (B-28).
    await expect(row(f.plain).getByTestId("order-amount")).toHaveText("$2,500.00");
    await checkPage(page);

    // Views keep the search.
    await page.getByTestId("order-views").getByRole("link", { name: "Exceptions" }).click();
    await expect(page).toHaveURL(/tab=exceptions/);
    await loaded(page);
    await expect
      .poll(() => listedIds(page).then((x) => new Set(x)))
      .toEqual(new Set([f.late, f.held, f.disputed]));
    await expect(
      page.getByTestId("order-views").getByRole("link", { name: "Exceptions" }),
    ).toHaveAttribute("aria-current", "page");

    await page.getByTestId("order-views").getByRole("link", { name: "On Hold" }).click();
    await expect(page).toHaveURL(/tab=on_hold/);
    await loaded(page);
    await expect.poll(() => listedIds(page)).toEqual([f.held]);

    await page
      .getByTestId("order-views")
      .getByRole("link", { name: "Awaiting Acceptance" })
      .click();
    await loaded(page);
    await expect.poll(() => listedIds(page)).toEqual([f.plain]);

    // Exception filter on All: only the delayed order.
    await page.getByTestId("order-views").getByRole("link", { name: "All Orders" }).click();
    await expect(page).not.toHaveURL(/tab=/);
    await expect(
      page.getByTestId("order-views").getByRole("link", { name: "All Orders" }),
    ).toHaveAttribute("aria-current", "page");
    await loaded(page);
    await choose(page, "Exception", "Delayed");
    await page.getByTestId("apply-filters").click();
    await loaded(page);
    await expect.poll(() => listedIds(page)).toEqual([f.late]);

    // Status filter with no match: filtered empty, Clear Filters resets search and filters.
    await choose(page, "Exception", "Any exception");
    await choose(page, "Status", "Completed");
    await page.getByTestId("apply-filters").click();
    await loaded(page);
    await expect(shown(page.getByText("No orders match this view"))).toBeVisible();
    await checkPage(page);
    await shown(page.getByTestId("clear-filters")).click();
    await loaded(page);
    await expect(page.getByTestId("order-search")).toHaveValue("");
    await expect(page.getByText("No orders match this view")).toHaveCount(0);

    // Search by order id.
    await page.getByTestId("order-search").fill(f.late);
    await page.getByTestId("order-search-submit").click();
    await loaded(page);
    await expect.poll(() => listedIds(page)).toEqual([f.late]);

    await page.getByTestId("lifecycle-link").click();
    await expect(page).toHaveURL(/\/admin\/orders\/lifecycle$/);
  });

  test("@WF-068 an order past its acceptance deadline filters as cancelled (D12, UX-5); cards keep the title (UX-4); the table fits at 1440 (UX-2)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(120_000);
    const p = await parties();
    const live = await makeOrder(p, "pending_supplier_acceptance");
    const overdue = await makeOrder(p, "pending_supplier_acceptance", {
      acceptanceDeadline: new Date(Date.now() - 3_600_000),
    });
    await staffPage(page, ["operations"]);
    await open(page, `/admin/orders?q=${p.tok}&status=pending_supplier_acceptance`);
    await expect.poll(() => listedIds(page)).toEqual([live.publicId]);
    await open(page, `/admin/orders?q=${p.tok}&status=cancelled`);
    await expect.poll(() => listedIds(page)).toEqual([overdue.publicId]);

    await open(page, `/admin/orders?q=${p.tok}`);
    await expect.poll(() => listedIds(page).then((x) => new Set(x))).toEqual(new Set([live.publicId, overdue.publicId]));
    if (page.viewportSize()!.width >= 1280) {
      // UX-2 (T4-43; M5 UX-2): from 1280 beside the sidebar the monitor is a table (not cards), with Open and Flag
      // inside the table box and no sideways scroll.
      await expectTableFitsBox(page.getByTestId("table-view"));
    } else {
      // UX-4 (T4-43): the long status badge sits under the title on cards.
      const card = shown(page.locator("li").filter({ has: page.getByTestId(`order-link-${overdue.publicId}`) }));
      const title = (await card.getByTestId(`order-link-${overdue.publicId}`).boundingBox())!;
      const badge = (await card.locator('[data-effective]').first().boundingBox())!;
      expect(badge.y).toBeGreaterThanOrEqual(title.y + title.height - 1);
      expect(title.width).toBeGreaterThan(60);
    }
    await checkPage(page);
  });

  test("@WF-068 Flag and Clear Flag from the row (Operations), with audit rows", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(120_000);
    const p = await parties();
    const o = await makeOrder(p, "processing");
    await staffPage(page, ["operations"]);
    await open(page, `/admin/orders?q=${p.tok}`);
    await expect(shown(page.getByTestId(`clear-flag-${o.publicId}`))).toHaveCount(0);

    await shown(page.getByTestId(`flag-${o.publicId}`)).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText(`Flag order ${o.publicId}?`);
    // Required fields: no type and no note → stays open with the errors.
    await page.getByTestId("flag-dialog-confirm").click();
    await expect(page.getByTestId("flag-dialog")).toContainText("at least 3 characters");
    await dialog.getByRole("combobox", { name: "Flag type" }).click();
    await page.getByRole("option", { name: "Production delay" }).click();
    await page
      .getByTestId("flag-dialog-reason")
      .fill("Fabric delivery to the mill is two weeks late (fictional)");
    await page.getByTestId("flag-dialog-confirm").click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText(`${o.publicId} flagged`)).toBeVisible();
    const row = shown(
      page.locator("tr, li").filter({ has: page.getByTestId(`order-link-${o.publicId}`) }),
    );
    await expect(row.locator('[data-signal="flagged"]')).toBeVisible();
    expect((await auditRows("order.flagged", { entityPublicId: o.publicId })).length).toBe(1);

    await shown(page.getByTestId(`clear-flag-${o.publicId}`)).click();
    const clear = page.getByRole("dialog");
    await expect(clear).toContainText(`Clear a flag on ${o.publicId}?`);
    await expect(clear).toContainText("Production delay");
    await checkPage(page);
    await page.getByTestId("clear-dialog-confirm").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(row.locator('[data-signal="flagged"]')).toHaveCount(0);
    expect((await auditRows("order.flag_cleared", { entityPublicId: o.publicId })).length).toBe(1);
  });

  test("@WF-068 spec 10 states: loading skeleton, error with Try Again, session expired, empty view", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(120_000);
    const p = await parties();
    const o = await makeOrder(p, "accepted");
    // B-46 (approved D-31): a support-only user holds no Admin console; Finance reads the order monitor.
    await staffPage(page, ["finance"], "ord-states");
    let release: () => void = () => {};
    const held = new Promise<void>((r) => (release = r));
    let mode: "hold" | "fail" | "pass" = "hold";
    await page.route(/\/api\/v1\/admin\/orders\?/, async (route) => {
      if (mode === "hold") {
        await held;
        mode = "fail";
      }
      if (mode === "fail") {
        return route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({
            error: { code: "INTERNAL_ERROR", message: "x", requestId: "req_t433_068" },
          }),
        });
      }
      return route.fallback();
    });
    await page.goto(`/admin/orders?q=${p.tok}`);
    await ready(page);
    await expect(page.getByTestId("page-loading").first()).toBeVisible();
    release();
    const err = page.getByTestId("load-error");
    await expect(err).toContainText("We couldn't load the order monitor");
    await expect(err).toContainText("req_t433_068");
    await checkPage(page);
    mode = "pass";
    await err.getByRole("button", { name: "Try Again" }).click();
    await loaded(page);
    await expect(shown(page.getByTestId(`open-${o.publicId}`))).toBeVisible();
    await page.unrouteAll({ behavior: "wait" });

    // Empty view: a search that matches nothing.
    await open(page, `/admin/orders?tab=on_hold&q=${token()}`);
    await expect(shown(page.getByText("No orders match this view"))).toBeVisible();

    // Session expired: the API answers 401 → the console sends the staff member to sign in again, back to this page.
    await page.route(/\/api\/v1\/admin\/orders\?/, (route) =>
      route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "UNAUTHENTICATED", message: "x" } }),
      }),
    );
    await page.goto("/admin/orders");
    await expect(page).toHaveURL(/\/admin\/sign-in\?next=%2Fadmin%2Forders&reason=timeout/);
  });

  test("@WF-068 roles: Finance reads totals without flag actions; buyers are denied; visitors go to staff sign-in", async ({
    page,
    browser,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(120_000);
    const p = await parties();
    const o = await makeOrder(p, "processing");
    await staffPage(page, ["finance"]);
    await open(page, `/admin/orders?q=${p.tok}`);
    await expect(shown(page.getByTestId(`open-${o.publicId}`))).toBeVisible();
    await expect(shown(page.getByTestId("order-amount"))).toHaveText("$2,500.00");
    await expect(page.locator('[data-testid^="flag-ORD-"]')).toHaveCount(0);
    // The server refuses the write too (admin.orders.intervene).
    expect(
      await apiPost(page, `/api/v1/admin/orders/${o.publicId}/flags`, {
        type: "production_delay",
        note: "Finance tries (fictional)",
      }),
    ).toMatchObject({ status: 403 });
    await checkPage(page);

    const use = test.info().project.use;
    const buyerCtx = await browser.newContext({
      baseURL: use.baseURL,
      viewport: use.viewport ?? null,
      extraHTTPHeaders: use.extraHTTPHeaders ?? {},
    });
    const buyer = await buyerCtx.newPage();
    await signIn(buyer, BUYER_OWNER);
    for (const path of ["/admin/orders", "/admin/orders/lifecycle"]) {
      await buyer.goto(path);
      await expect(buyer.getByTestId("permission-denied"), path).toBeVisible();
      await expect(buyer.getByTestId("order-monitor")).toHaveCount(0);
    }
    expect((await buyer.request.get("/api/v1/admin/orders")).status()).toBe(403);
    await buyerCtx.close();

    const anonCtx = await browser.newContext({
      baseURL: use.baseURL,
      extraHTTPHeaders: use.extraHTTPHeaders ?? {},
    });
    const anon = await anonCtx.newPage();
    await anon.goto("/admin/orders");
    await expect(anon).toHaveURL(/\/admin\/sign-in\?next=%2Fadmin%2Forders/);
    await anonCtx.close();
  });
});

test.describe("@WF-091 order lifecycle map", () => {
  test("@WF-091 live counts, spec 08 §B captions, fixed 5 / 7 / 3-day rules, counts link to the monitor", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(120_000);
    const p = await parties();
    await makeOrder(p, "on_hold", { onHoldFromStatus: "accepted" });
    await staffPage(page, ["moderator"]);
    await open(page, "/admin/orders/lifecycle");
    await expect(page).toHaveTitle(/Order Lifecycle Map/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Order Lifecycle Map" }),
    ).toBeVisible();

    const main = page.getByTestId("main-path");
    await expect(main.locator("li")).toHaveCount(10);
    await expect(main.locator('li[data-status="draft"]')).toContainText(
      "Buyer edits and submits the order.",
    );
    await expect(main.locator('li[data-status="pending_supplier_acceptance"]')).toContainText(
      "Auto-cancels after 5 days.",
    );
    await expect(main.locator('li[data-status="delivered"]')).toContainText(
      "Buyer confirms delivery. Auto-confirms after 7 days.",
    );
    await expect(main.locator('li[data-status="payment_cleared"]')).toContainText(
      "Eligible 3 days after confirmation",
    );
    // Wireframe captions the rulings rejected (BR-FIN-21, B-32, B-12, B-11) never appear.
    for (const rejected of [
      "bank details",
      "POD uploaded",
      "B/L uploaded",
      "Settled",
      "any post-shipment status",
    ]) {
      await expect(page.getByTestId("order-lifecycle")).not.toContainText(rejected);
    }
    const side = page.getByTestId("side-states");
    await expect(side.locator('li[data-status="disputed"]')).toContainText("A flag, not a step");
    const held = Number((await page.getByTestId("count-on_hold").textContent())!.replace(/,/g, ""));
    expect(held).toBeGreaterThanOrEqual(1);
    await expect(page.getByTestId("count-disputed")).toHaveText(/^\d[\d,]*$/);
    // A11Y-04 (T4-43): every count link is a 44 px target and its name uses the singular for 1.
    const counts = page.locator('a[data-testid^="count-"]:visible');
    for (const link of await counts.all()) {
      const box = (await link.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.width).toBeGreaterThanOrEqual(44);
      const n = (await link.textContent())!.trim();
      const label = await link.getAttribute("aria-label");
      if (label) expect(label).toBe(`${n} ${n === "1" ? "order" : "orders"}, open in the monitor`);
    }

    const rules = page.getByTestId("automation-rules");
    await expect(rules).toContainText("Not accepted within 5 days");
    await expect(rules).toContainText("7 days after Delivered");
    await expect(rules).toContainText("3 days after confirmation");
    await expect(rules).toContainText("Fixed values");
    await expect(rules.getByRole("textbox")).toHaveCount(0);
    await checkPage(page);

    await page.getByTestId("count-on_hold").click();
    await expect(page).toHaveURL(/\/admin\/orders\?status=on_hold/);
    await loaded(page);
    await expect(page.getByTestId("order-monitor")).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Status" })).toContainText("On Hold");
  });

  test("@WF-091 loading and error states with Try Again", async ({ page }) => {
    await staffPage(page, ["operations"]);
    let release: () => void = () => {};
    const held = new Promise<void>((r) => (release = r));
    let fail = true;
    await page.route(/\/api\/v1\/admin\/orders\/lifecycle$/, async (route) => {
      if (fail) {
        await held;
        fail = false;
        return route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({
            error: { code: "INTERNAL_ERROR", message: "x", requestId: "req_t433_091" },
          }),
        });
      }
      return route.fallback();
    });
    await page.goto("/admin/orders/lifecycle");
    await ready(page);
    await expect(page.getByTestId("page-loading").first()).toBeVisible();
    release();
    await expect(page.getByTestId("load-error")).toContainText("req_t433_091");
    await page.getByTestId("load-error").getByRole("button", { name: "Try Again" }).click();
    await loaded(page);
    await expect(page.getByTestId("main-path")).toBeVisible();
  });
});
