// WF-070 Shipment Monitoring (`/admin/shipments`) and WF-098 shipment detail (`/admin/shipments/:id`) (T4-35; spec 06
// §10; ASHP-01…05, AORD-06; BR-SHP-02/03/05/08, BR-ORD-15; CTO D2, D3; B-23, B-32). Covers: the 06 §10 tabs with
// counts, the exception column (supplier-reported delay with its reason and new ETA, missing tracking, awaiting
// confirmation), Top Exception Causes from the BR-SHP-03 reasons, the On-time Performance chart (shown only with
// FF_SUPPLIER_METRICS on, B-23 approved D-31; the test checks whichever state the server reports), search
// and the filtered-empty state; the detail with FF_SHIPMENT_INCIDENTS off (no EXC- incident): tracker, parties,
// delivery and payment status without amounts; Nudge supplier, Add ops note, Put order on hold, Mark delivered with
// evidence (the order steps to Delivered) and Nudge buyer to confirm, each with its audit row; the role matrix
// (Operations manage; Disputes hold only; Finance read only; Verification and Moderator denied with server 403s); spec
// 10 states. Every fixture is new and fictional in the run's throwaway database.
import { expect, test, type Browser, type Page } from "@playwright/test";
import type { StaffRole } from "@tenzen/shared";
import { expectNoAxeViolations, expectNoHorizontalOverflow, expectTableFitsBox } from "../design-system/helpers";
import { NEEDS_DB, NEEDS_STAFF_FIXTURE, REMOTE, STAFF_FIXTURE_AVAILABLE } from "../remote";
import { releaseStaffFixtures } from "../auth/staff-api";
import { pdfFile } from "../supplier/helpers";
import { apiPost, auditRows, db, expectSupportConsoleOnly, loaded, ready, shown, staffPage } from "./fixtures";
import { isoDay, makeOrder, makeShipment, parties, token } from "./order-fixtures";
import { flagsOn } from "./d31-flags";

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

async function rolePage(browser: Browser, roles: StaffRole[]) {
  const use = test.info().project.use;
  const ctx = await browser.newContext({
    baseURL: use.baseURL,
    viewport: use.viewport ?? null,
    extraHTTPHeaders: use.extraHTTPHeaders ?? {},
  });
  const page = await ctx.newPage();
  await staffPage(page, roles);
  return page;
}

async function listedIds(page: Page): Promise<string[]> {
  const ids = await page
    .locator('[data-testid^="shipment-link-"]:visible')
    .evaluateAll((els) =>
      els.map((e) => e.getAttribute("data-testid")!.replace("shipment-link-", "")),
    );
  return [...new Set(ids)];
}

const reason = "Carrier confirmed delivery by phone (fictional)";
const DAY = 86_400_000;
/** `YYYY-MM-DD` (UTC) of an epoch-ms instant. */
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** A delayed In Transit shipment, a departed one without tracking, and a delivered unconfirmed one. */
async function monitorFixture() {
  const p = await parties();
  const o1 = await makeOrder(p, "in_transit");
  const delayed = await makeShipment(o1.id, "in_transit", {
    delayed: true,
    delayReason: "customs",
    eta: isoDay(4),
    newEta: isoDay(7),
  });
  const o2 = await makeOrder(p, "shipped");
  const missing = await makeShipment(o2.id, "departed", { tracking: null });
  const o3 = await makeOrder(p, "delivered");
  const delivered = await makeShipment(o3.id, "delivered");
  return {
    p,
    delayed: delayed.publicId,
    missing: missing.publicId,
    delivered: delivered.publicId,
    o1: o1.publicId,
  };
}

test.describe("@WF-070 shipment monitoring", () => {
  test("@WF-070 tabs with counts, exception column, top causes, search and empty states", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(180_000);
    const f = await monitorFixture();
    await staffPage(page, ["operations"]);
    await open(page, `/admin/shipments?q=${f.p.tok}`);
    await expect(page).toHaveTitle(/Shipment Monitoring/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Shipment Monitoring" }),
    ).toBeVisible();
    await expect
      .poll(() => listedIds(page).then((x) => new Set(x)))
      .toEqual(new Set([f.delayed, f.missing, f.delivered]));

    const counts = {
      all: 3,
      in_transit: 2,
      delayed: 1,
      missing_tracking: 1,
      delivered: 1,
      awaiting_confirmation: 1,
    };
    for (const [tab, n] of Object.entries(counts))
      await expect(page.getByTestId(`tab-count-${tab}`), tab).toHaveText(`(${n})`);
    // UX-2 (T4-43): from 1440 the table shows Open inside its box; narrower, cards.
    if (page.viewportSize()!.width >= 1440) await expectTableFitsBox(page.getByTestId("table-view"));
    else await expect(page.getByTestId("table-view")).toBeHidden();

    const row = (id: string) =>
      shown(page.locator("tr, li").filter({ has: page.getByTestId(`shipment-link-${id}`) }));
    await expect(row(f.delayed).locator('[data-signal="shipment_delayed"]')).toContainText(
      "Customs",
    );
    await expect(row(f.delayed)).toContainText("(+3 d)");
    await expect(row(f.missing).locator('[data-signal="missing_tracking"]')).toBeVisible();
    await expect(row(f.delivered).locator('[data-signal="awaiting_confirmation"]')).toBeVisible();
    await expect(row(f.delayed).getByRole("link", { name: f.o1 })).toHaveAttribute(
      "href",
      `/admin/orders/${f.o1}`,
    );

    // Top Exception Causes: the server counts the BR-SHP-03 reasons over the search (ASHP-01 `exceptionCauses`,
    // T4-35b). The on-time chart has its own test below (it follows FF_SUPPLIER_METRICS).
    await expect(page.getByTestId("causes").locator("li")).toHaveCount(1);
    await expect(page.getByTestId("causes").locator('[data-reason="customs"]')).toHaveText(
      /Customs\s*1$/,
    );
    await checkPage(page);

    for (const [label, id] of [
      ["Delayed", f.delayed],
      ["Missing Tracking", f.missing],
      ["Awaiting Confirmation", f.delivered],
    ] as const) {
      await page
        .getByTestId("shipment-tabs")
        .getByRole("link", { name: new RegExp(`^${label}`) })
        .click();
      await loaded(page);
      await expect.poll(() => listedIds(page), label).toEqual([id]);
    }

    // Search with no match: filtered empty with Clear Search.
    await page.getByTestId("shipment-search").fill(token());
    await page.getByTestId("shipment-search-submit").click();
    await loaded(page);
    await expect(shown(page.getByText("No shipments match this search"))).toBeVisible();
    await expect(page.getByTestId("causes-empty")).toBeVisible();
    await shown(page.getByTestId("clear-filters")).click();
    await loaded(page);
    await expect(page.getByTestId("shipment-search")).toHaveValue("");

    await open(page, `/admin/shipments?q=${f.delayed}`);
    await shown(page.getByTestId(`open-${f.delayed}`)).click();
    await expect(page).toHaveURL(new RegExp(`/admin/shipments/${f.delayed}$`));
  });

  test("@WF-070 On-time Performance chart follows FF_SUPPLIER_METRICS (BR-ADM-08, B-23 approved D-31)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(180_000);
    // This week's Monday 00:00 UTC (ISO week) and last week's: one delayed delivery this week (ETA was the Sunday
    // before) and one on-time delivery last week (delivered on its ETA day).
    const now = new Date();
    const monday = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - ((now.getUTCDay() + 6) % 7) * DAY;
    const p = await parties();
    const late = await makeShipment((await makeOrder(p, "delivered")).id, "delivered", { eta: dayOf(monday - DAY) });
    const onTime = await makeShipment((await makeOrder(p, "delivered")).id, "delivered", { eta: dayOf(monday - 7 * DAY) });
    await db.shipment.update({ where: { id: late.id }, data: { deliveredAt: new Date(monday) } });
    await db.shipment.update({ where: { id: onTime.id }, data: { deliveredAt: new Date(monday - 7 * DAY + 3_600_000) } });

    await staffPage(page, ["operations"]);
    const config = await (await page.request.get("/api/v1/config")).json();
    await open(page, `/admin/shipments?q=${p.tok}`);
    await expect(page.getByTestId("top-causes")).toBeVisible();
    if (!config.features.FF_SUPPLIER_METRICS) {
      // Flag off: no chart and no on-time numbers (B-23 off-behaviour).
      await expect(page.getByTestId("on-time-performance")).toHaveCount(0);
      await expect(page.getByText("On-time Performance")).toHaveCount(0);
      return;
    }
    const card = page.getByTestId("on-time-performance");
    await expect(card.getByRole("heading", { name: "On-time Performance" })).toBeVisible();
    await expect(card.getByRole("list", { name: "Legend" })).toHaveText(/On time\s*Delayed/);
    await card.getByText("Show data table").click();
    const rows = card.locator("tbody tr");
    await expect(rows).toHaveCount(4);
    // Oldest first: W-3, W-2, last week (1 on time), this week (1 delayed).
    await expect(rows.nth(2).locator("td")).toHaveText(["1", "0"]);
    await expect(rows.nth(3).locator("td")).toHaveText(["0", "1"]);
    await expect(rows.nth(0).locator("td")).toHaveText(["0", "0"]);
    await checkPage(page);
    // A search with no shipments: the card shows its empty state.
    await open(page, `/admin/shipments?q=${token()}`);
    await expect(
      page.getByTestId("on-time-performance").getByText("No shipments with an ETA were delivered in the last 4 weeks."),
    ).toBeVisible();
  });

  test("@WF-070 roles: Finance reads; Support has no Admin console (B-46); Verification and Moderator are denied (page and API)", async ({
    browser,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(180_000);
    const f = await monitorFixture();
    const fin = await rolePage(browser, ["finance"]);
    await open(fin, `/admin/shipments?q=${f.p.tok}`);
    await expect(shown(fin.getByTestId(`open-${f.delayed}`)), "finance").toBeVisible();
    await fin.context().close();
    // B-46 (approved D-31, FF_SUPPORT_NO_ADMIN_CONSOLE): a support-only user holds no Admin console.
    const sup = await rolePage(browser, ["support"]);
    for (const path of [`/admin/shipments?q=${f.p.tok}`, `/admin/shipments/${f.delayed}`]) {
      await sup.goto(path);
      await ready(sup);
      await expectSupportConsoleOnly(sup, path);
      await expect(sup.getByTestId("shipment-monitor")).toHaveCount(0);
      await expect(sup.getByTestId("shipment-detail")).toHaveCount(0);
    }
    await sup.context().close();
    for (const role of ["verification", "moderator"] as const) {
      const page = await rolePage(browser, [role]);
      for (const path of ["/admin/shipments", `/admin/shipments/${f.delayed}`]) {
        await page.goto(path);
        await expect(page.getByTestId("page-permission-denied"), `${role} ${path}`).toBeVisible();
        await expect(page.getByTestId("shipment-monitor")).toHaveCount(0);
        await expect(page.getByTestId("shipment-detail")).toHaveCount(0);
      }
      await checkPage(page);
      expect((await page.request.get("/api/v1/admin/shipments")).status(), role).toBe(403);
      expect((await page.request.get(`/api/v1/admin/shipments/${f.delayed}`)).status(), role).toBe(
        403,
      );
      await page.context().close();
    }
  });

  test("@WF-070 spec 10 states: loading skeleton, error with Try Again, empty tab", async ({
    page,
  }) => {
    await staffPage(page, ["operations"]);
    let release: () => void = () => {};
    const held = new Promise<void>((r) => (release = r));
    let mode: "hold" | "fail" | "pass" = "hold";
    await page.route(/\/api\/v1\/admin\/shipments\?tab=all/, async (route) => {
      if (mode === "hold") {
        await held;
        mode = "fail";
      }
      if (mode === "fail")
        return route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({
            error: { code: "INTERNAL_ERROR", message: "x", requestId: "req_t435_070" },
          }),
        });
      return route.fallback();
    });
    await page.goto("/admin/shipments");
    await ready(page);
    await expect(page.getByTestId("page-loading").first()).toBeVisible();
    release();
    await expect(page.getByTestId("load-error")).toContainText("req_t435_070");
    mode = "pass";
    await page.getByTestId("load-error").getByRole("button", { name: "Try Again" }).click();
    await loaded(page);
    await expect(page.getByTestId("load-error")).toHaveCount(0);
    await page.unrouteAll({ behavior: "wait" });

    await open(page, `/admin/shipments?tab=delayed&q=${token()}`);
    await expect(shown(page.getByText("No shipments match this search"))).toBeVisible();
  });
});

test.describe("@WF-098 shipment detail", () => {
  test("@WF-098 detail sections, nudge supplier, ops note, put order on hold (with audit rows)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(180_000);
    const p = await parties();
    const o = await makeOrder(p, "in_transit");
    const s = await makeShipment(o.id, "in_transit", {
      delayed: true,
      delayReason: "vessel_delay",
      eta: isoDay(3),
      newEta: isoDay(6),
    });
    await staffPage(page, ["operations"]);
    await open(page, `/admin/shipments/${s.publicId}`);
    await expect(page).toHaveTitle(new RegExp(`${s.publicId} \\| Shipment Monitoring`));
    await expect(page.getByRole("heading", { level: 1, name: s.publicId })).toBeVisible();
    await expect(page.getByTestId("shipment-status")).toContainText("In Transit");
    await expect(page.getByTestId("order-link")).toHaveAttribute(
      "href",
      `/admin/orders/${o.publicId}`,
    );
    await expect(page.getByTestId("shipment-buyer")).toContainText(p.buyerName);
    await expect(page.getByTestId("shipment-supplier")).toContainText(p.supplierName);
    await expect(page.getByTestId("shipment-detail")).toContainText("Maersk (fictional)");
    // FF_SHIPMENT_INCIDENTS off: no EXC- incident record, severity or incident timeline (on: wf-069-098-d31-orders).
    if (!(await flagsOn(["FF_SHIPMENT_INCIDENTS"]))) await expect(page.getByTestId("shipment-detail")).not.toContainText("EXC-");
    await expect(page.getByTestId("shipment-delivery")).not.toContainText("$");
    await expect(page.getByTestId("action-nudge_buyer")).toHaveCount(0);
    await checkPage(page);

    await page.getByTestId("action-nudge_supplier").click();
    await expect(page.getByRole("dialog")).toContainText(p.supplierName);
    // A11Y-07 / UX-15 (T4-43): opens on the message field; the dismiss button reads Go Back, as on every order dialog.
    await expect(page.getByRole("dialog").getByRole("textbox", { name: /Message/ })).toBeFocused();
    await expect(page.getByRole("dialog").getByRole("button", { name: "Go Back" })).toBeVisible();
    await expect(page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true })).toHaveCount(0);
    await page
      .getByRole("dialog")
      .getByRole("textbox", { name: /Message/ })
      .fill("Please add the new vessel name (fictional).");
    await page.getByTestId("nudge-confirm").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByText("Supplier nudged").first()).toBeVisible();
    expect((await auditRows("shipment.reminded", { entityPublicId: s.publicId })).length).toBe(1);

    await page
      .getByTestId("note-body")
      .fill("Carrier says the vessel left Colombo today (fictional).");
    await page.getByTestId("note-submit").click();
    await expect(page.getByTestId("ops-note")).toContainText("left Colombo today");
    expect((await auditRows("shipment.note_added", { entityPublicId: s.publicId })).length).toBe(1);

    await page.getByTestId("action-hold").click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText(o.publicId);
    await dialog.getByRole("textbox", { name: /Reason/ }).fill(reason);
    await dialog.getByTestId("reason-dialog-confirm").click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(page.getByText("The order is on hold")).toBeVisible();
    await expect(page.getByTestId("action-hold")).toHaveCount(0);
    expect((await db.order.findUniqueOrThrow({ where: { id: o.id } })).status).toBe("on_hold");
    expect((await auditRows("order.on_hold", { entityPublicId: o.publicId })).length).toBe(1);
  });

  test("@WF-098 Mark delivered needs evidence; the order steps to Delivered; then nudge the buyer to confirm", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(180_000);
    const p = await parties();
    const o = await makeOrder(p, "ready_for_shipment");
    const s = await makeShipment(o.id, "ready");
    await staffPage(page, ["operations"]);
    await open(page, `/admin/shipments/${s.publicId}`);
    await page.getByTestId("action-mark_delivered").click();
    const dialog = page.getByRole("alertdialog");
    await dialog.getByRole("textbox", { name: /Reason/ }).fill(reason);
    await dialog.getByTestId("reason-dialog-confirm").click();
    await expect(dialog).toContainText("Add at least one evidence file");
    await dialog.locator('input[type="file"]').setInputFiles(pdfFile("signed-delivery-note.pdf"));
    await expect(dialog).toContainText("signed-delivery-note.pdf");
    await expect(dialog.getByText(/Uploading/)).toHaveCount(0, { timeout: 20_000 });
    await checkPage(page);
    await dialog.getByTestId("reason-dialog-confirm").click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(page.getByTestId("shipment-status")).toContainText("Delivered");
    // A11Y-03 (T4-43): Mark Delivered is gone; focus moves to the new status, not <body>.
    await expect(page.locator('[data-testid="shipment-detail"] [data-testid="shipment-status"]')).toBeFocused();
    await expect(page.getByTestId("delivery-confirmation")).toContainText(/auto-confirms on/i);

    const ship = await db.shipment.findUniqueOrThrow({ where: { id: s.id } });
    expect(ship.status).toBe("delivered");
    expect(ship.deliveryEvidenceFileIds.length).toBe(1);
    expect((await db.order.findUniqueOrThrow({ where: { id: o.id } })).status).toBe("delivered");
    expect((await auditRows("shipment.delivered", { entityPublicId: s.publicId })).length).toBe(1);
    // D4 / BR-ORD-13: the order stepped through Shipped and In Transit.
    for (const a of ["order.shipped", "order.in_transit", "order.delivered"]) {
      expect((await auditRows(a, { entityPublicId: o.publicId })).length, a).toBe(1);
    }

    await expect(page.getByTestId("action-mark_delivered")).toHaveCount(0);
    await expect(page.getByTestId("action-nudge_supplier")).toHaveCount(0);
    await page.getByTestId("action-nudge_buyer").click();
    await expect(page.getByRole("dialog")).toContainText(
      `Remind the buyer to confirm ${o.publicId}?`,
    );
    await page.getByTestId("nudge-confirm").click();
    await expect(page.getByText("Buyer reminded to confirm").first()).toBeVisible();
    const rows = await auditRows("shipment.reminded", { entityPublicId: s.publicId });
    expect(rows.length).toBe(1);
  });

  test("@WF-098 roles: Disputes may only hold; Finance reads only; server refuses their manage calls", async ({
    browser,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(180_000);
    const p = await parties();
    const o = await makeOrder(p, "in_transit");
    const s = await makeShipment(o.id, "in_transit");

    const fin = await rolePage(browser, ["finance"]);
    await open(fin, `/admin/shipments/${s.publicId}`);
    await expect(fin.getByTestId("no-actions")).toBeVisible();
    await expect(fin.getByTestId("note-submit")).toHaveCount(0);
    expect(
      await apiPost(fin, `/api/v1/admin/shipments/${s.publicId}/nudge`, { target: "supplier" }),
    ).toMatchObject({ status: 403 });
    await checkPage(fin);
    await fin.context().close();

    const dis = await rolePage(browser, ["disputes"]);
    await open(dis, `/admin/shipments/${s.publicId}`);
    await expect(dis.getByTestId("action-hold")).toBeVisible();
    for (const a of ["nudge_supplier", "mark_delivered"])
      await expect(dis.getByTestId(`action-${a}`)).toHaveCount(0);
    await expect(dis.getByTestId("note-submit")).toHaveCount(0);
    expect(
      await apiPost(dis, `/api/v1/admin/shipments/${s.publicId}/notes`, {
        body: "Disputes tries (fictional)",
      }),
    ).toMatchObject({ status: 403 });
    await dis.context().close();
  });

  test("@WF-098 spec 10 states: loading, error with Try Again, not found", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(120_000);
    const p = await parties();
    const o = await makeOrder(p, "shipped");
    const s = await makeShipment(o.id, "departed");
    // B-46 (approved D-31): a support-only user holds no Admin console; Finance reads shipments without actions.
    await staffPage(page, ["finance"], "ship-states");
    let release: () => void = () => {};
    const held = new Promise<void>((r) => (release = r));
    let fail = true;
    await page.route(new RegExp(`/api/v1/admin/shipments/${s.publicId}$`), async (route) => {
      if (fail) {
        await held;
        fail = false;
        return route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({
            error: { code: "INTERNAL_ERROR", message: "x", requestId: "req_t435_098" },
          }),
        });
      }
      return route.fallback();
    });
    await page.goto(`/admin/shipments/${s.publicId}`);
    await ready(page);
    await expect(page.getByTestId("page-loading").first()).toBeVisible();
    release();
    await expect(page.getByTestId("load-error")).toContainText("We couldn't load this shipment");
    await expect(page.getByTestId("load-error")).toContainText("req_t435_098");
    await page.getByTestId("load-error").getByRole("button", { name: "Try Again" }).click();
    await loaded(page);
    await expect(page.getByTestId("shipment-detail")).toBeVisible();
    await expect(page.getByTestId("no-actions")).toBeVisible();
    await page.unrouteAll({ behavior: "wait" });

    await open(page, "/admin/shipments/SHP-99999999");
    await expect(page.getByTestId("not-found")).toContainText("We couldn't find this record");
    // UX-11 (T4-43): a safe way back instead of Try Again.
    await expect(page.getByTestId("not-found-exit")).toHaveAttribute("href", "/admin/shipments");
    await expect(page.getByTestId("not-found-exit")).toHaveText("Back to Shipments");
  });
});
