// WF-099 Finance Dashboard and WF-071 Settlement Operations `/admin/finance` (?tab=operations) (T5-20; 06 §11; PAY-01…09,
// STL-01…07, STL-10; BR-PAY-03…07, BR-FIN-01…06, BR-FIN-10/11, BR-GEN-06). Covers: dashboard tiles, needs-attention,
// tools and the export dialog (range validation, CSV download, audit row); the clearance queue views (All · Eligible ·
// Upcoming · Blocked) with search; every payment action end to end through the UI with its audit rows (Record Receipt
// with validation, Hold with a required reason, Release, Clear with a note → order Payment Cleared, then Completed when
// its settlement is Paid, B-12) and the payment drawer; Create Settlement → Approve → Mark Paid (payments Settled, supplier notified) and Mark Failed → Retry;
// the server refusing what the UI does not offer (409 blockedBy not_yet / dispute, release of a dispute hold); spec 10
// states (loading, error with Try Again, empty search); permission denied for every other staff role, buyers and
// suppliers, in the UI and on the API. Every fixture is new and fictional (finance-fixtures.ts). The > $50,000 two-person
// rule, the clearance boundary and view-as are their own specs (wf-071-099-finance-{two-person,clearance,impersonation}).
import { expect, test, type Page } from "@playwright/test";
import type { StaffRole } from "@tenzen/shared";
import { NEEDS_DB, NEEDS_STAFF_FIXTURE, REMOTE, STAFF_FIXTURE_AVAILABLE } from "../remote";
import { releaseStaffFixtures } from "../auth/staff-api";
import {
  DAY,
  api,
  auditActions,
  checkPage,
  cleared,
  db,
  eligible,
  finOrder,
  finPayment,
  finSettlement,
  finWorld,
  holdThenFail,
  loaded,
  newPage,
  open,
  ready,
  shown,
  staffPage,
  userPage,
} from "./finance-fixtures";

// T6-17: TSUP-04 removes this worker's staff fixture namespaces (no-op without the test-support API).
test.afterAll(async () => releaseStaffFixtures());

/** A11Y-1 (M5 accessibility): after an action removed its trigger, focus is on something in the page, never <body>. */
const expectFocusKept = (page: Page) =>
  expect
    .poll(() =>
      page.evaluate(() => {
        const a = document.activeElement;
        return a !== null && a !== document.body && a.closest("main") !== null;
      }),
    )
    .toBe(true);

test.beforeEach(() => {
  test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);
});

const OPS = "/admin/finance?tab=operations";

async function search(page: Page, q: string) {
  await page.getByTestId("clearance-search").fill(q);
  await page.getByTestId("clearance-search-submit").click();
  await loaded(page);
}

const queue = (page: Page) => page.getByTestId("clearance-queue");
const dialog = (page: Page) => page.getByRole("dialog");
const paymentRow = (id: string) => db.payment.findUniqueOrThrow({ where: { id } });
const orderRow = (id: string) => db.order.findUniqueOrThrow({ where: { id } });

test.describe("@WF-099 finance dashboard", () => {
  test("@WF-099 Finance sees the tiles, needs attention, tools, and exports a CSV (range validated, audit-logged)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(180_000);
    const w = await finWorld();
    const e = await eligible(w);
    const c = await cleared(w);
    await finSettlement(
      w,
      [{ id: c.payment.id, orderId: c.order.id, amountMinor: c.payment.amountMinor }],
      {
        status: "failed",
      },
    );
    const me = await staffPage(page, ["finance"]);
    await open(page, "/admin/finance");
    await expect(page).toHaveTitle("Finance | Admin Console | Tenzen.shop");
    await expect(page.getByRole("heading", { level: 1, name: "Finance Dashboard" })).toBeVisible();
    const nav = page.getByTestId("finance-nav");
    await expect(nav.getByRole("link", { name: "Overview" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    for (const [name, href] of [
      ["Operations", OPS],
      ["Invoices", "/admin/finance/invoices"],
      ["Settlements", "/admin/finance/settlements"],
      ["Exceptions", "/admin/finance/exceptions"],
      ["Payments & FX", "/admin/settings/currency"],
    ] as const)
      await expect(nav.getByRole("link", { name, exact: true })).toHaveAttribute("href", href);

    const tiles = page.getByRole("list", { name: "Payment status" });
    for (const [label, href] of [
      ["Awaiting payment", OPS],
      ["Received", OPS],
      ["Pending clearance", OPS],
      ["Cleared", "/admin/finance/settlements"],
      ["Settled", "/admin/finance/settlements?status=paid"],
      ["Exceptions", "/admin/finance/exceptions"],
    ] as const)
      await expect(tiles.getByRole("link", { name: new RegExp(`^${label}`) })).toHaveAttribute(
        "href",
        href,
      );
    // Finance holds admin.finance.amounts.view: amounts and the chart show, never the masked card (BR-FIN-11).
    await expect(page.getByTestId("chart-masked")).toHaveCount(0);
    await expect(tiles).not.toContainText("Amount hidden");
    await expect(page.getByTestId("dashboard-as-of")).toContainText("As of");
    const pending = Number(
      await tiles
        .getByRole("link", { name: /^Pending clearance/ })
        .getByTestId("kpi-value")
        .innerText(),
    );
    expect(pending).toBeGreaterThanOrEqual(1);
    await expect(page.getByTestId("attention-eligible")).toContainText(/eligible to clear/);
    await expect(
      page.getByTestId("attention-eligible").getByRole("link", { name: "Open queue" }),
    ).toHaveAttribute("href", `${OPS}&view=eligible`);
    await expect(page.getByTestId("attention-failed")).toContainText(/payouts? failed/);
    await expect(
      page.getByTestId("attention-failed").getByRole("link", { name: "Review" }),
    ).toHaveAttribute("href", "/admin/finance/settlements?status=failed");
    await checkPage(page);

    // Export: the range is validated like the API, then the file downloads and the export is audit-logged (BR-FIN-10).
    await page.getByTestId("finance-export").click();
    const form = page.getByTestId("finance-export-dialog");
    await expect(dialog(page)).toContainText("Export finance reports");
    const today = new Date().toISOString().slice(0, 10);
    const longAgo = new Date(Date.now() - 400 * DAY).toISOString().slice(0, 10);
    await form.getByTestId("finance-export-dialog-from").fill("2099-01-01");
    await page.getByTestId("finance-export-dialog-confirm").click();
    await expect(form).toContainText("The start date must be on or before the end date.");
    await form.getByTestId("finance-export-dialog-from").fill(longAgo);
    await page.getByTestId("finance-export-dialog-confirm").click();
    await expect(form).toContainText("Choose a range of at most 366 days.");
    await checkPage(page);
    const from = new Date(Date.now() - 30 * DAY).toISOString().slice(0, 10);
    await form.getByTestId("finance-export-dialog-from").fill(from);
    const download = page.waitForEvent("download");
    await page.getByTestId("finance-export-dialog-confirm").click();
    expect((await download).suggestedFilename()).toBe(`tenzen-settlements-${from}-${today}.csv`);
    await expect(page.getByText("Export downloaded", { exact: true }).first()).toBeVisible();
    await expect(form).toHaveCount(0);
    await expect
      .poll(async () =>
        db.auditLog.count({
          where: { action: "finance.exported", actorId: me.id, entityPublicId: "settlements" },
        }),
      )
      .toBe(1);

    // "Open queue" lands on the Eligible view of WF-071 with the payment in it.
    await page.getByTestId("attention-eligible").getByRole("link", { name: "Open queue" }).click();
    await expect(page).toHaveURL(/tab=operations&view=eligible/);
    await loaded(page);
    await search(page, w.tok);
    await expect(shown(page.getByTestId(`clear-${e.order.publicId}`))).toBeVisible();
  });

  test("@WF-099 spec 10 states: loading skeleton, error with reference and Try Again, then the dashboard", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await staffPage(page, ["super_admin"]);
    const release = await holdThenFail(
      page,
      /\/api\/v1\/admin\/finance\/dashboard/,
      "req_t520_099",
    );
    await page.goto("/admin/finance");
    await ready(page);
    await expect(page.getByTestId("page-loading").first()).toBeVisible();
    release();
    const err = page.getByTestId("load-error");
    await expect(err).toContainText("We couldn't load the finance dashboard");
    await expect(err).toContainText("req_t520_099");
    await checkPage(page);
    await err.getByRole("button", { name: "Try Again" }).click();
    await loaded(page);
    await expect(page.getByRole("list", { name: "Payment status" }).getByRole("link")).toHaveCount(
      6,
    );
    await expect(page.getByTestId("needs-attention")).toBeVisible();
    // Super Admin: export and the Payments & FX tool too.
    await expect(page.getByTestId("finance-export")).toBeVisible();
    await expect(page.getByRole("link", { name: "Payments & FX rates" })).toHaveAttribute(
      "href",
      "/admin/settings/currency",
    );
  });
});

test.describe("@WF-071 settlement operations", () => {
  test("@WF-071 clearance queue views and search; Clear with a note → Payment Cleared → Completed (audit, notices)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(240_000);
    const w = await finWorld();
    const e = await eligible(w);
    const upOrder = await finOrder(w, "delivered");
    const up = await finPayment(upOrder.id, "pending_clearance", {
      eligibleAt: new Date(Date.now() + 2 * DAY),
    });
    const dspOrder = await finOrder(w, "delivered", { hasOpenDispute: true });
    const dsp = await finPayment(dspOrder.id, "on_hold", {
      hold: { source: "dispute", from: "pending_clearance" },
    });
    const fhOrder = await finOrder(w, "delivered");
    await finPayment(fhOrder.id, "on_hold", {
      hold: { source: "finance", from: "pending_clearance" },
    });
    const me = await staffPage(page, ["finance"]);

    await open(page, OPS);
    await expect(page).toHaveTitle("Finance | Admin Console | Tenzen.shop");
    await expect(
      page.getByRole("heading", { level: 1, name: "Settlement Operations" }),
    ).toBeVisible();
    await expect(
      page.getByTestId("finance-nav").getByRole("link", { name: "Operations" }),
    ).toHaveAttribute("aria-current", "page");
    await expect(queue(page)).toContainText(
      "A payment becomes eligible 3 days after the buyer confirms delivery.",
    );
    await expect(page.getByTestId("create-settlement")).toBeVisible();
    await expect(page.getByTestId("finance-export")).toBeVisible();
    // FF_BANK_RECONCILIATION on (B-18 approved D-31): Finance may post a reasoned adjustment, and the batches panel links
    // to the bank reconciliation on WF-102 (the journeys are in wf-071-102-d31-finance.spec.ts).
    await expect(page.getByTestId("post-adjustment")).toHaveText("Post Adjustment");
    await expect(page.getByRole("link", { name: "Reconciliation", exact: true })).toHaveAttribute(
      "href",
      "/admin/finance/settlements#bank-lines-heading",
    );

    // All: the four payments of this world.
    await search(page, w.tok);
    for (const o of [e.order, upOrder, dspOrder, fhOrder])
      await expect(shown(page.getByTestId(`details-${o.publicId}`))).toBeVisible();
    await expect(shown(page.getByTestId(`clear-${e.order.publicId}`))).toBeVisible();
    await expect(page.getByTestId(`clear-${upOrder.publicId}`)).toHaveCount(0);
    await expect(page.getByTestId(`clear-${dspOrder.publicId}`)).toHaveCount(0);
    await expect(page.getByTestId(`release-${dspOrder.publicId}`)).toHaveCount(0); // a dispute hold is not Finance's
    await expect(shown(page.getByTestId(`release-${fhOrder.publicId}`))).toBeVisible();
    await checkPage(page);

    // Upcoming: "Eligible on …", nothing to clear.
    await page
      .getByTestId("clearance-views")
      .getByRole("link", { name: /^Upcoming/ })
      .click();
    await expect(page).toHaveURL(/view=upcoming/);
    await loaded(page);
    await search(page, w.tok);
    await expect(shown(page.getByTestId(`details-${upOrder.publicId}`))).toBeVisible();
    await expect(
      queue(page).locator('[data-clearance="not_yet"]').filter({ visible: true }).first(),
    ).toContainText("Eligible on");
    await expect(page.getByTestId(`details-${e.order.publicId}`)).toHaveCount(0);

    // Blocked: the dispute hold and the Finance hold.
    await page
      .getByTestId("clearance-views")
      .getByRole("link", { name: /^Blocked/ })
      .click();
    await expect(page).toHaveURL(/view=blocked/);
    await loaded(page);
    await search(page, w.tok);
    await expect(shown(page.getByTestId(`details-${dspOrder.publicId}`))).toBeVisible();
    await expect(shown(page.getByTestId(`details-${fhOrder.publicId}`))).toBeVisible();
    await expect(
      queue(page).locator('[data-clearance="dispute"]').filter({ visible: true }),
    ).toHaveCount(1);
    await expect(page.getByTestId(`details-${e.order.publicId}`)).toHaveCount(0);

    // The server refuses what the queue does not offer (PAY-05 409 with details.blockedBy).
    const notYet = await api(page, "POST", `/api/v1/admin/finance/payments/${up.id}/clear`, {});
    expect(notYet.status).toBe(409);
    expect((notYet.body?.error as { details?: { blockedBy?: string } }).details?.blockedBy).toBe(
      "not_yet",
    );
    const held = await api(page, "POST", `/api/v1/admin/finance/payments/${dsp.id}/clear`, {});
    expect(held.status).toBe(409);
    expect((held.body?.error as { details?: { blockedBy?: string } }).details?.blockedBy).toBe(
      "dispute",
    );
    const rel = await api(page, "POST", `/api/v1/admin/finance/payments/${dsp.id}/release`, {});
    expect(rel.status).toBe(409);
    expect((rel.body?.error as { details?: { holdSource?: string } }).details?.holdSource).toBe(
      "dispute",
    );
    expect((await paymentRow(up.id)).status).toBe("pending_clearance");
    expect((await paymentRow(dsp.id)).status).toBe("on_hold");

    // Eligible: Clear with a note (no receipt recorded → the dialog warns; D-24 allows it, CTO D2).
    await page
      .getByTestId("clearance-views")
      .getByRole("link", { name: /^Eligible/ })
      .click();
    await expect(page).toHaveURL(/view=eligible/);
    await loaded(page);
    await search(page, w.tok);
    await shown(page.getByTestId(`clear-${e.order.publicId}`)).click();
    await expect(dialog(page)).toContainText(`Clear the payment for ${e.order.publicId}?`);
    await expect(dialog(page)).toContainText("No receipt recorded");
    await expect(dialog(page)).toContainText("$10,500.00");
    await expect(dialog(page)).toContainText(w.supplier.name);
    await page
      .getByTestId("clear-dialog-note")
      .fill("Bank statement checked by phone (fictional).");
    await checkPage(page);
    await page.getByTestId("clear-dialog-confirm").click();
    await expect(page.getByText("Payment cleared", { exact: true }).first()).toBeVisible();
    await expect(dialog(page)).toHaveCount(0);
    await expect(queue(page)).toContainText("No payments match your search");
    // A11Y-1: the cleared row (and its Clear button) left the queue; focus moved to the queue, not <body>.
    await expectFocusKept(page);
    const p = await paymentRow(e.payment.id);
    expect(p.status).toBe("cleared");
    expect(p.clearedById).toBe(me.id);
    // FF_COMPLETE_ON_SETTLEMENT on (B-12 approved D-31, BR-ORD-20): the order stays Payment Cleared until the
    // settlement that includes it is marked Paid.
    expect((await orderRow(e.order.id)).status).toBe("payment_cleared");
    const pa = await auditActions({ entityId: e.payment.id });
    expect(pa.filter((a) => /clear/.test(a)).length, pa.join()).toBe(1);
    const oa = await auditActions({ entityId: e.order.id });
    expect(
      oa.some((a) => /payment_cleared/.test(a)),
      oa.join(),
    ).toBe(true);
    expect(
      oa.some((a) => /completed/.test(a)),
      oa.join(),
    ).toBe(false);
    // BR-NOT-09: the buyer and the supplier are notified.
    await expect
      .poll(async () =>
        db.notification.count({
          where: { userId: { in: [w.buyer.members.owner.id, w.supplier.members.owner.id] } },
        }),
      )
      .toBeGreaterThanOrEqual(2);
    // Clearing again is refused: it is no longer pending clearance.
    const again = await api(
      page,
      "POST",
      `/api/v1/admin/finance/payments/${e.payment.id}/clear`,
      {},
    );
    expect(again.status).toBe(409);
    // B-12: the settlement with this payment is approved and marked Paid (STL-05) → the order is Completed.
    const stl = await finSettlement(
      w,
      [{ id: e.payment.id, orderId: e.order.id, amountMinor: e.payment.amountMinor }],
      { status: "processing" },
    );
    const paid = await api(page, "POST", `/api/v1/admin/finance/settlements/${stl.publicId}/mark-paid`, {
      reference: `BEFTN-${w.tok.slice(0, 8).toUpperCase()}`,
    });
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    expect((await orderRow(e.order.id)).status).toBe("completed");
    const oaPaid = await auditActions({ entityId: e.order.id });
    expect(
      oaPaid.some((a) => /completed/.test(a)),
      oaPaid.join(),
    ).toBe(true);
  });

  test("@WF-071 Record Receipt (validated), Hold with a reason, Release, and the payment drawer", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(240_000);
    const w = await finWorld();
    const aOrder = await finOrder(w, "processing");
    const a = await finPayment(aOrder.id, "awaiting", { eligibleAt: null });
    const e = await eligible(w);
    await staffPage(page, ["finance"]);
    await open(page, OPS);
    await search(page, w.tok);
    // An awaiting payment is not in the clearance queue (it is not pending clearance yet).
    await expect(page.getByTestId(`details-${aOrder.publicId}`)).toHaveCount(0);

    // Record Receipt from the queue row of the eligible payment (no receipt yet).
    await shown(page.getByTestId(`receipt-${e.order.publicId}`)).click();
    await expect(dialog(page)).toContainText(`Record the payment receipt for ${e.order.publicId}`);
    await page.getByTestId("receipt-dialog-confirm").click();
    await expect(dialog(page)).toContainText("Enter the bank reference (at least 3 characters).");
    await expect(page.getByTestId("receipt-dialog-reference")).toBeFocused();
    await page
      .getByTestId("receipt-dialog-reference")
      .fill(`SWIFT ${w.tok.slice(0, 8).toUpperCase()}`);
    await page
      .getByTestId("receipt-dialog-date")
      .fill(new Date(Date.now() + 2 * DAY).toISOString().slice(0, 10));
    await page.getByTestId("receipt-dialog-confirm").click();
    await expect(dialog(page)).toContainText("The date can't be in the future.");
    await page
      .getByTestId("receipt-dialog-date")
      .fill(new Date(Date.now() - DAY).toISOString().slice(0, 10));
    await checkPage(page);
    await page.getByTestId("receipt-dialog-confirm").click();
    await expect(page.getByText("Payment receipt recorded", { exact: true }).first()).toBeVisible();
    await expect(dialog(page)).toHaveCount(0);
    const afterReceipt = await paymentRow(e.payment.id);
    expect(afterReceipt.receivedReference).toBe(`SWIFT ${w.tok.slice(0, 8).toUpperCase()}`);
    expect(afterReceipt.receivedAt).not.toBeNull();
    expect(afterReceipt.status).toBe("pending_clearance");
    await expect(shown(page.getByTestId(`details-${e.order.publicId}`))).toBeVisible();
    await expect(page.getByTestId(`receipt-${e.order.publicId}`)).toHaveCount(0); // recorded now

    // Hold: reason required, then on hold (Blocked), Release returns it to Pending Clearance.
    await shown(page.getByTestId(`hold-${e.order.publicId}`)).click();
    const hold = page.getByRole("alertdialog");
    await expect(hold).toContainText(`Put the payment for ${e.order.publicId} on hold?`);
    await page.getByTestId("hold-dialog-confirm").click();
    await expect(hold).toContainText("Enter a reason of at least 3 characters.");
    await page.getByTestId("hold-dialog-reason").fill("Amount differs from the PI (fictional).");
    await checkPage(page);
    await page.getByTestId("hold-dialog-confirm").click();
    await expect(page.getByText("Payment on hold", { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    const onHold = await paymentRow(e.payment.id);
    expect(onHold.status).toBe("on_hold");
    expect(onHold.holdSource).toBe("finance");
    expect(onHold.holdReason).toBe("Amount differs from the PI (fictional).");
    await expect(shown(page.getByTestId(`release-${e.order.publicId}`))).toBeVisible();
    await expect(page.getByTestId(`clear-${e.order.publicId}`)).toHaveCount(0);
    // A held payment can't be held twice (server).
    expect(
      (
        await api(page, "POST", `/api/v1/admin/finance/payments/${e.payment.id}/hold`, {
          reason: "again",
        })
      ).status,
    ).toBe(409);

    // Payment drawer (PAY-09): hold info and the actions it offers.
    await shown(page.getByTestId(`details-${e.order.publicId}`)).click();
    const drawer = page.getByTestId("payment-drawer");
    await expect(
      page.getByRole("dialog", { name: `Payment for ${e.order.publicId}` }),
    ).toBeVisible();
    await expect(drawer.getByTestId("drawer-hold-info")).toContainText(
      "Amount differs from the PI (fictional).",
    );
    await expect(drawer).toContainText(`SWIFT ${w.tok.slice(0, 8).toUpperCase()}`);
    await checkPage(page);
    await page.getByTestId("drawer-release").click();
    await expect(
      page.getByRole("dialog", { name: `Release the hold on ${e.order.publicId}?` }),
    ).toContainText("Hold reason: Amount differs from the PI (fictional).");
    await page.getByTestId("release-dialog-confirm").click();
    await expect(page.getByText("Hold released", { exact: true }).first()).toBeVisible();
    const released = await paymentRow(e.payment.id);
    expect(released.status).toBe("pending_clearance");
    expect(released.holdSource).toBeNull();
    const actions = await auditActions({ entityId: e.payment.id });
    expect(
      actions.some((x) => /receipt|received/.test(x)),
      actions.join(),
    ).toBe(true);
    expect(
      actions.some((x) => /on_hold|hold/.test(x)),
      actions.join(),
    ).toBe(true);
    expect(
      actions.some((x) => /release/.test(x)),
      actions.join(),
    ).toBe(true);
    expect((await paymentRow(a.id)).status).toBe("awaiting");
  });

  test("@WF-071 Create Settlement → Approve → Mark Paid (payments Settled, supplier notified); Mark Failed → Retry", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(240_000);
    const w = await finWorld();
    const c1 = await cleared(w, { amount: 1_200_000n });
    const c2 = await cleared(w, { amount: 800_000n });
    await staffPage(page, ["finance"]);
    await open(page, OPS);

    await page.getByTestId("create-settlement").click();
    const create = page.getByTestId("create-settlement-dialog");
    await expect(create.getByTestId("candidates-loading")).toHaveCount(0);
    const group = create.getByTestId("settlement-group");
    if ((await group.count()) > 0)
      await group.getByRole("radio", { name: new RegExp(`${w.tok}.*USD`) }).click();
    await expect(create.getByTestId(`settlement-payment-${c1.order.publicId}`)).toBeVisible();
    await expect(create.getByTestId(`settlement-payment-${c2.order.publicId}`)).toBeVisible();
    await expect(create.getByTestId("settlement-gross")).toContainText("$20,000.00");
    await create
      .getByTestId(`settlement-payment-${c2.order.publicId}`)
      .getByRole("checkbox")
      .click();
    await expect(create.getByTestId("settlement-gross")).toContainText("$12,000.00");
    await create
      .getByTestId(`settlement-payment-${c1.order.publicId}`)
      .getByRole("checkbox")
      .click();
    await page.getByTestId("create-settlement-dialog-confirm").click();
    await expect(create).toContainText("Choose at least one payment.");
    await create
      .getByTestId(`settlement-payment-${c1.order.publicId}`)
      .getByRole("checkbox")
      .click();
    await create
      .getByTestId(`settlement-payment-${c2.order.publicId}`)
      .getByRole("checkbox")
      .click();
    await checkPage(page);
    await page.getByTestId("create-settlement-dialog-confirm").click();
    await expect(page.getByText(/^STL-\d+ created$/).first()).toBeVisible();
    await expect(create).toHaveCount(0);
    const s = await db.settlement.findFirstOrThrow({
      where: { supplierId: w.supplier.id },
      include: { items: true },
    });
    expect(s.status).toBe("scheduled");
    expect(s.grossMinor).toBe(2_000_000n);
    expect(s.requiresSecondApproval).toBe(false);
    expect(s.items).toHaveLength(2);
    expect(s.bankLast4).toBe("4417");
    expect(await auditActions({ entityPublicId: s.publicId })).toContain("settlement.created");

    // The new batch is in "Settlement batches"; Approve (≤ $50,000: one approval) → Processing.
    const batches = page.getByTestId("settlement-batches");
    await expect(shown(batches.getByTestId(`approve-${s.publicId}`))).toHaveText("Approve");
    await shown(batches.getByTestId(`approve-${s.publicId}`)).click();
    await expect(dialog(page)).toContainText(`Approve ${s.publicId}?`);
    await expect(page.getByTestId("settlement-dialog-net")).toHaveText("$20,000.00");
    await expect(dialog(page)).toContainText("•••• 4417");
    await page.getByTestId("approve-dialog-confirm").click();
    await expect(page.getByText(`${s.publicId} approved`, { exact: true }).first()).toBeVisible();
    // A11Y-1: Approve became Mark Paid; focus moved to the row's next action (or the batches heading), not <body>.
    await expect(shown(batches.getByTestId(`mark-paid-${s.publicId}`))).toBeVisible();
    await expectFocusKept(page);
    expect((await db.settlement.findUniqueOrThrow({ where: { id: s.id } })).status).toBe(
      "processing",
    );

    // Mark Paid needs the payout reference; then Paid, payments Settled, supplier notified (BR-FIN-03, BR-NOT-09).
    await shown(batches.getByTestId(`mark-paid-${s.publicId}`)).click();
    await page.getByTestId("mark-paid-dialog-confirm").click();
    await expect(dialog(page)).toContainText(
      "Enter the bank's payout reference (at least 3 characters).",
    );
    const ref = `BEFTN-${w.tok.slice(0, 8).toUpperCase()}`;
    await page.getByTestId("mark-paid-dialog-reference").fill(ref);
    await checkPage(page);
    await page.getByTestId("mark-paid-dialog-confirm").click();
    await expect(
      page.getByText(`${s.publicId} marked paid`, { exact: true }).first(),
    ).toBeVisible();
    const paid = await db.settlement.findUniqueOrThrow({ where: { id: s.id } });
    expect(paid.status).toBe("paid");
    expect(paid.payoutReference).toBe(ref);
    expect((await paymentRow(c1.payment.id)).status).toBe("settled");
    expect((await paymentRow(c2.payment.id)).status).toBe("settled");
    // FF_COMPLETE_ON_SETTLEMENT on (B-12 approved D-31): the Paid settlement completes its orders.
    expect((await orderRow(c1.order.id)).status).toBe("completed");
    expect((await orderRow(c2.order.id)).status).toBe("completed");
    await expect(batches.getByTestId(`review-${s.publicId}`)).toHaveCount(0); // no longer open
    await expect
      .poll(async () => db.notification.count({ where: { userId: w.supplier.members.finance.id } }))
      .toBeGreaterThanOrEqual(1);
    const sa = await auditActions({ entityPublicId: s.publicId });
    expect(sa.filter((a) => /paid/.test(a)).length, sa.join()).toBe(1);

    // A second batch: Approve → Mark Failed (reason required) → Retry → Processing again.
    const c3 = await cleared(w, { amount: 300_000n });
    const s2 = await finSettlement(
      w,
      [{ id: c3.payment.id, orderId: c3.order.id, amountMinor: 300_000n }],
      {
        status: "processing",
      },
    );
    await page.reload();
    await ready(page);
    await loaded(page);
    await shown(batches.getByTestId(`mark-failed-${s2.publicId}`)).click();
    const failed = page.getByRole("alertdialog");
    await page.getByTestId("mark-failed-dialog-confirm").click();
    await expect(failed).toContainText("Enter a reason of at least 3 characters.");
    await page
      .getByTestId("mark-failed-dialog-reason")
      .fill("Beneficiary name mismatch (fictional).");
    await page.getByTestId("mark-failed-dialog-confirm").click();
    await expect(
      page.getByText(`${s2.publicId} marked failed`, { exact: true }).first(),
    ).toBeVisible();
    const f = await db.settlement.findUniqueOrThrow({ where: { id: s2.id } });
    expect(f.status).toBe("failed");
    expect(f.failedReason).toBe("Beneficiary name mismatch (fictional).");
    // BR-NOT-14: every active Super Admin is alerted; Retry returns it to Processing.
    await shown(batches.getByTestId(`retry-${s2.publicId}`)).click();
    await expect(dialog(page)).toContainText(`Retry the payout for ${s2.publicId}?`);
    await page.getByTestId("retry-dialog-confirm").click();
    await expect(
      page.getByText(`${s2.publicId} is Processing again`, { exact: true }).first(),
    ).toBeVisible();
    const r = await db.settlement.findUniqueOrThrow({ where: { id: s2.id } });
    expect(r.status).toBe("processing");
    expect(r.retryCount).toBe(1);
    const a2 = await auditActions({ entityPublicId: s2.publicId });
    expect(
      a2.some((a) => /failed/.test(a)),
      a2.join(),
    ).toBe(true);
    expect(
      a2.some((a) => /retr/.test(a)),
      a2.join(),
    ).toBe(true);
  });

  test("@WF-071 @WF-102 reflow at 320 px: the approval chip wraps, settlements do not scroll sideways (A11Y-2)", async ({
    page,
  }, info) => {
    test.skip(info.project.name !== "chromium-375", "one narrow run is enough");
    await staffPage(page, ["finance"]);
    await page.setViewportSize({ width: 320, height: 800 });
    await open(page, "/admin/finance/settlements");
    const chip = shown(page.locator('[data-approval="needs_second"]'));
    await expect(chip).toBeVisible();
    await expect(chip).toContainText("2nd approval needed");
    const right = await chip.evaluate((el) => el.getBoundingClientRect().right);
    expect(right).toBeLessThanOrEqual(320);
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth))
      .toBeLessThanOrEqual(0);
  });

  test("@WF-071 spec 10 states: queue loading → error with Try Again; empty search; settlements panel error", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await staffPage(page, ["super_admin"]);
    const release = await holdThenFail(
      page,
      /\/api\/v1\/admin\/finance\/clearance-queue/,
      "req_t520_071",
    );
    await page.goto(OPS);
    await ready(page);
    await expect(queue(page).getByTestId("page-loading")).toBeVisible();
    release();
    const err = queue(page).getByTestId("load-error");
    await expect(err).toContainText("We couldn't load the clearance queue");
    await expect(err).toContainText("req_t520_071");
    await checkPage(page);
    await err.getByRole("button", { name: "Try Again" }).click();
    await loaded(page);
    await expect(queue(page).getByTestId("load-error")).toHaveCount(0);
    await search(page, "zzqqxxnomatchzzqq");
    await expect(queue(page)).toContainText("No payments match your search");
    await expect(queue(page)).toContainText("Try another order ID, buyer or supplier.");
    await page.unrouteAll({ behavior: "wait" });

    const releaseStl = await holdThenFail(
      page,
      /\/api\/v1\/admin\/finance\/settlements\?/,
      "req_t520_071s",
    );
    await page.reload();
    await ready(page);
    releaseStl();
    const stlErr = page.getByTestId("settlement-batches").getByTestId("load-error");
    await expect(stlErr).toContainText("We couldn't load the settlements");
    await stlErr.getByRole("button", { name: "Try Again" }).click();
    await expect(page.getByTestId("settlement-batches").getByTestId("load-error")).toHaveCount(0);
  });
});

test.describe("@WF-071 @WF-099 permission denied", () => {
  const DENIED: StaffRole[] = ["operations", "disputes", "support", "verification", "moderator"];

  test("@WF-071 @WF-099 operations, disputes, support, verification and moderator are denied in the UI and on the API", async ({
    browser,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(300_000);
    const w = await finWorld();
    const e = await eligible(w);
    const c = await cleared(w);
    const s = await finSettlement(w, [
      { id: c.payment.id, orderId: c.order.id, amountMinor: c.payment.amountMinor },
    ]);
    const failures: string[] = [];
    for (const role of DENIED) {
      const page = await newPage(browser);
      await staffPage(page, [role]);
      // B-46 (approved D-31, FF_SUPPORT_NO_ADMIN_CONSOLE): a support-only user holds no Admin console, so the
      // shell denies it (console-level Permission Denied) before the page checks its own key.
      const denial = role === "support" ? "permission-denied" : "page-permission-denied";
      for (const path of ["/admin/finance", OPS]) {
        await page.goto(path);
        await ready(page);
        if ((await page.getByTestId(denial).count()) !== 1) failures.push(`${role} ${path}: no denial`);
        if (
          (await page.getByTestId("finance-dashboard").count()) +
          (await page.getByTestId("finance-operations").count())
        )
          failures.push(`${role} ${path}: finance screen rendered`);
      }
      for (const path of [
        "/api/v1/admin/finance/dashboard",
        "/api/v1/admin/finance/clearance-queue?view=all",
        "/api/v1/admin/finance/payments",
        `/api/v1/admin/finance/payments/${e.payment.id}`,
        "/api/v1/admin/finance/settlements",
      ]) {
        const r = await api(page, "GET", path);
        if (r.status !== 403) failures.push(`${role} GET ${path}: ${r.status}`);
      }
      for (const [path, body] of [
        [`/api/v1/admin/finance/payments/${e.payment.id}/clear`, {}],
        [`/api/v1/admin/finance/payments/${e.payment.id}/hold`, { reason: "not allowed" }],
        [`/api/v1/admin/finance/settlements/${s.publicId}/approve`, {}],
        [
          "/api/v1/admin/finance/settlements",
          { supplierId: w.supplier.publicId, paymentIds: [c.payment.id] },
        ],
      ] as const) {
        const r = await api(page, "POST", path, body);
        if (r.status !== 403) failures.push(`${role} POST ${path}: ${r.status}`);
      }
      if (role === "operations") await checkPage(page);
      await page.context().close();
    }
    expect(failures).toEqual([]);
    expect((await paymentRow(e.payment.id)).status).toBe("pending_clearance");
    expect((await db.settlement.findUniqueOrThrow({ where: { id: s.id } })).status).toBe(
      "scheduled",
    );
  });

  test("@WF-071 @WF-099 buyer and supplier accounts (even Owners and supplier Finance) are denied", async ({
    browser,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(180_000);
    const w = await finWorld();
    const e = await eligible(w);
    for (const email of [
      w.buyer.members.owner.email,
      w.supplier.members.owner.email,
      w.supplier.members.finance.email,
    ]) {
      const page = await newPage(browser);
      await userPage(page, email);
      await page.goto("/admin/finance");
      await expect(page.getByTestId("finance-dashboard")).toHaveCount(0);
      await expect(
        page
          .locator('[data-testid="permission-denied"], [data-testid="page-permission-denied"]')
          .first(),
      ).toBeVisible();
      expect((await api(page, "GET", "/api/v1/admin/finance/dashboard")).status).toBe(403);
      expect(
        (await api(page, "POST", `/api/v1/admin/finance/payments/${e.payment.id}/clear`, {}))
          .status,
      ).toBe(403);
      await page.context().close();
    }
    expect((await paymentRow(e.payment.id)).status).toBe("pending_clearance");
  });
});
