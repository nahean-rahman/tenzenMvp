// T5-26: journey J4 (admin & operations), M5 steps 2, 7, 8 and 9 (docs/reviews/M5/scope.md §10; GOALS J4; CLAUDE.md
// "An open dispute holds clearance", "Impersonation … is read-only and is always audit-logged", "Every state change …
// writes an audit log row"; BR-DSP-07…11, BR-TKT-03/04/05/07/13, BR-NOT-12/13, BR-IMP-01…04, BR-GEN-06).
//   A. A delivered, confirmed order of a fresh buyer and supplier (real M4 API), +3 days so its payment is eligible
//      (controllable clock, ./m5-helpers.ts). The buyer reports a problem on the order page (WF-026 → WF-105): the
//      payment is held (Finance queue: Blocked, "Held: dispute"). Step 2: the Super Admin dashboard (WF-058) reads live
//      data (tiles = ADASH-01, our open dispute counted). Step 7: a Disputes officer finds the case in the list
//      (WF-072), assigns it to themself, starts the investigation, requests information from the buyer (WF-073); the
//      buyer opens the notice, answers on the case page; the officer resumes, posts in the mediation thread (WF-108),
//      resolves it (WF-109) → hold released, the payment eligible again in the Finance queue, parties notified and the
//      buyer reads the decision from the notice; +7 days CRON-08 closes it (job clock, once per run). Step 9: the audit
//      log (WF-074) holds every dispute step and the payment hold / release. A Super Admin views as the buyer: read
//      only — the case and the order render, a write is refused (403 impersonation_read_only) and audit-logged.
//   B. Step 8: a supplier raises a ticket in its workspace; a Support agent picks it from the queue (WF-080), sees it on
//      the dashboard (WF-077) and in the list (WF-078), replies (the supplier reads the notice and the reply), marks it
//      Pending (the supplier's reply resumes it, BR-TKT-13), escalates to Operations, who close the escalation with a
//      note; the agent resolves it with a type and a summary (WF-079); the supplier sees Resolved; +5 days CRON-07
//      auto-closes it (job clock, once per run) and the supplier is told; the audit log holds every step.
// Local and remote (T6-16): fixtures and time through the test-support API when TEST_SUPPORT_SECRET is set (TSUP-07
// ages the journey's own dispute / ticket, the cron routes run at real time), the run's database and the job clock
// otherwise (./trade.ts); every check reads the product API. 375 / 768 / 1280.
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { db } from "../auth/helpers";
import { releaseStaffFixtures } from "../auth/staff-api";
import {
  DAY,
  VIA_TSUP,
  auditOf,
  checkPage,
  clearanceClock,
  confirmDeliveryApi,
  inTransitOrder,
  isOnce,
  notices,
  openNotice,
  orderState,
  qaWidthsOnly,
  runJob,
  settledPage,
  shown,
  staffOn,
  toast,
  tradeWorld,
  userOn,
  visit,
  write,
} from "./m5-helpers";
import {
  NEEDS_TRADE_HARNESS,
  TRADE_RUNNABLE,
  age,
  apiAs,
  auditRows,
  getJson,
  recordFullReceipt,
  releaseTrade,
  staffApi,
} from "./trade";

test.beforeEach(() => {
  test.skip(!TRADE_RUNNABLE, NEEDS_TRADE_HARNESS);
  qaWidthsOnly();
});
// Trade namespaces first (their rows reference the staff fixtures), then the staff namespaces.
test.afterEach(releaseTrade);
test.afterAll(releaseStaffFixtures);

/** ADSP-02 (staff). */
const disputeOf = (reader: APIRequestContext, id: string) =>
  getJson<{ status: string; decision: string | null }>(reader, `/api/v1/admin/disputes/${id}`);
/** TKT-04 (staff). */
const ticketOf = (reader: APIRequestContext, id: string) =>
  getJson<{
    status: string;
    category: string;
    channel: string;
    requester: { kind: string };
    escalations: { id: string; status: string }[];
  }>(reader, `/api/v1/support/tickets/${id}`);

const OPS = "/admin/finance?tab=operations";
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The clearance queue (WF-071) for one view, searched by the order id. */
async function queue(page: Page, view: "eligible" | "blocked", orderId: string) {
  await visit(page, `${OPS}&view=${view}`);
  await page.getByTestId("clearance-search").fill(orderId);
  await page.getByTestId("clearance-search-submit").click();
  await expect(page.getByTestId("page-loading")).toHaveCount(0, { timeout: 20_000 });
}

/** Confirms a dispute TextActionDialog (optional text). */
async function confirmDialog(page: Page, testId: string, text?: string) {
  await expect(page.getByTestId(testId)).toBeVisible();
  if (text !== undefined) await page.getByTestId(`${testId}-text`).fill(text);
  await page.getByTestId(`${testId}-confirm`).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
}

/** The Audit Logs entity timeline (WF-074) for one record: its rows match AUD-01 for the same filter. */
async function auditTimeline(page: Page, type: string, entity: string, actions: string[]) {
  await visit(page, `/admin/audit?type=${type}&entity=${entity}&range=all`);
  await expect(page.getByTestId("audit-logs")).toBeVisible();
  await expect(page.getByLabel("Loading the audit log")).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByTestId("audit-timeline-heading")).toContainText(entity);
  const api = await page.request.get(
    `/api/v1/admin/audit-logs?entityType=${type}&entityId=${entity}&limit=100`,
  );
  expect(api.status()).toBe(200);
  const items = ((await api.json()) as { items: { action: string }[] }).items.map((i) => i.action);
  expect(items).toEqual(expect.arrayContaining(actions));
  await expect(page.getByTestId("audit-row-open").filter({ visible: true })).toHaveCount(
    items.length,
  );
  await checkPage(page);
}

test.describe("@J4 admin & operations journey", () => {
  test("@J4 @WF-058 @WF-072 @WF-073 @WF-108 @WF-109 @WF-071 @WF-074 @WF-105 dispute holds clearance → Disputes investigate, request info, resolve → hold released, parties notified → +7 d closed; audit trail; view-as read-only", async ({
    page,
    browser,
  }) => {
    test.setTimeout(480_000);
    const startedAt = new Date(Date.now() - 60_000).toISOString();
    const w = await tradeWorld("j4d");
    // Reads through AORD-02 / PAY-09 / ADSP-02 / AUD-01 as a Super Admin (amounts unmasked).
    const reader = (await staffApi("super_admin", "j4d-reader")).api;
    const supApi = await apiAs(w.s.owner.email);
    const buyerApi = await apiAs(w.b.owner.email);
    const { orderId } = await inTransitOrder(w);
    // B-13 (approved D-31, FF_PAYMENT_INSTALMENTS): Pending Clearance needs the full amount received AND the delivery
    // confirmed, so Finance records the buyer's payment (PAY-03) first.
    expect((await recordFullReceipt(orderId)).status).toBe("received");
    await confirmDeliveryApi(w, orderId);
    await clearanceClock(w, orderId, 3);
    let st = await orderState(reader, orderId);
    expect([st.status, st.payment.status]).toEqual(["delivered", "pending_clearance"]);
    const fin = await staffOn(browser, ["finance"], `J4 Finance ${w.tok.slice(0, 4)}`);
    await queue(fin.page, "eligible", orderId);
    await expect(shown(fin.page.getByTestId(`clear-${orderId}`))).toBeVisible();

    // ---- The buyer reports a problem from the order page (WF-026 → WF-105) ------------------------------------------
    const buyer = await userOn(browser, w.b.owner.email);
    await visit(buyer, `/buyer/orders/${orderId}`);
    await buyer.getByTestId("order-report-problem").click();
    await expect(buyer).toHaveURL(new RegExp(`/buyer/orders/${orderId}/dispute$`));
    await settledPage(buyer);
    await expect(buyer.getByTestId("dispute-hold-notice")).toContainText(
      "holds the supplier's payment clearance",
    );
    await buyer.getByRole("combobox", { name: "Issue category" }).click();
    await buyer.getByRole("option", { name: "Short shipment", exact: true }).click();
    await buyer
      .getByTestId("dispute-description")
      .fill(`Two cartons of 100 bags were missing on arrival ${w.tok} (fictional).`);
    await buyer.getByTestId("dispute-amount").fill("300.00");
    await buyer.getByTestId("dispute-submit").click();
    await expect(buyer).toHaveURL(/\?case=DSP-\d+/);
    const id = new URL(buyer.url()).searchParams.get("case")!;
    const caseUrl = `/buyer/orders/${orderId}/dispute?case=${id}`;
    await expect(buyer.getByTestId("dispute-status")).toContainText("Open");
    await checkPage(buyer);
    expect((await disputeOf(reader, id)).status).toBe("open");

    // Clearance held: Blocked "Held: dispute", nothing offered, PAY-05 409 blockedBy dispute.
    st = await orderState(reader, orderId);
    expect([st.payment.status, st.payment.holdSource, st.hasOpenDispute]).toEqual([
      "on_hold",
      "dispute",
      true,
    ]);
    await queue(fin.page, "eligible", orderId);
    await expect(fin.page.getByTestId(`details-${orderId}`)).toHaveCount(0);
    await queue(fin.page, "blocked", orderId);
    await expect(shown(fin.page.getByTestId(`details-${orderId}`))).toBeVisible();
    await expect(
      fin.page
        .getByTestId("clearance-queue")
        .locator('[data-clearance="dispute"]')
        .filter({ visible: true }),
    ).toHaveCount(1);
    await expect(fin.page.getByTestId(`clear-${orderId}`)).toHaveCount(0);
    await expect(fin.page.getByTestId(`release-${orderId}`)).toHaveCount(0);
    const held = await write(
      fin.page,
      "POST",
      `/api/v1/admin/finance/payments/${st.payment.id}/clear`,
    );
    expect([held.status, held.details?.blockedBy]).toEqual([409, "dispute"]);
    // The supplier is told (BR-NOT-12).
    await expect.poll(() => notices(supApi, "dispute.opened_supplier", id)).toHaveLength(1);

    // ---- Step 2: the Admin dashboard reads live data (WF-058) ----------------------------------------------------------
    const sa = await staffOn(browser, ["super_admin"], `J4 Admin ${w.tok.slice(0, 4)}`);
    const dashRes = sa.page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === "/api/v1/admin/dashboard" && r.request().method() === "GET",
    );
    await sa.page.goto("/admin");
    const dash = (await (await dashRes).json()) as { attention: Record<string, number> };
    await expect(sa.page.getByTestId("admin-dashboard")).toBeVisible();
    await expect(sa.page.locator("[aria-busy=true]")).toHaveCount(0, { timeout: 15_000 });
    expect(dash.attention.openDisputes).toBeGreaterThanOrEqual(1);
    const attention = sa.page.getByTestId("dash-attention");
    for (const [label, key] of [
      ["Open disputes", "openDisputes"],
      ["Open support tickets", "openTickets"],
      ["Payments pending clearance", "paymentsPendingClearance"],
    ] as const)
      await expect(
        attention.locator("li").filter({ hasText: label }).getByTestId("kpi-value"),
        label,
      ).toHaveText(dash.attention[key]!.toLocaleString("en-US"));
    await attention.getByRole("link", { name: /Open disputes/ }).click();
    await expect(sa.page).toHaveURL(/\/admin\/disputes$/);
    await checkPage(sa.page);

    // ---- Step 7: Disputes investigate → request info → resolve (WF-072/073/108/109) ----------------------------------
    const off = await staffOn(browser, ["disputes"], `J4 Disputes ${w.tok.slice(0, 4)}`);
    await visit(off.page, "/admin/disputes");
    await off.page.getByTestId("dispute-search").fill(w.tok);
    await off.page.getByTestId("dispute-search-submit").click();
    await expect(off.page.getByTestId("page-loading")).toHaveCount(0, { timeout: 20_000 });
    await checkPage(off.page);
    await shown(off.page.getByTestId(`dispute-link-${id}`)).click();
    await expect(off.page).toHaveURL(new RegExp(`/admin/disputes/${id}$`));
    await settledPage(off.page);
    const status = off.page.getByTestId("dispute-status");
    await expect(status).toContainText("Open");
    await expect(off.page.getByTestId("dispute-payment")).toContainText("Held by an open dispute");
    // Assign to themself, start the investigation.
    await off.page.getByTestId("action-assign").click();
    await off.page.getByRole("dialog").getByRole("combobox", { name: "Owner" }).click();
    await off.page.getByRole("option", { name: off.user.name }).click();
    await off.page.getByTestId("assign-dialog-confirm").click();
    await expect(off.page.getByTestId("dispute-owner")).toContainText(off.user.name);
    await off.page.getByTestId("action-start").click();
    await confirmDialog(
      off.page,
      "start-dialog",
      "Checking the packing list against the B/L (fictional).",
    );
    await expect(status).toContainText("Investigating");
    // Request information from the buyer.
    await off.page.getByTestId("action-request-info").click();
    await off.page
      .getByTestId("request-info-dialog-text")
      .fill("Please upload the forwarder's unloading tally sheet (fictional).");
    await off.page.getByRole("radio", { name: /^Buyer/ }).click();
    await off.page.getByTestId("request-info-dialog-confirm").click();
    await expect(off.page.getByRole("alertdialog")).toHaveCount(0);
    await expect(status).toContainText("Waiting");
    await expect(off.page.getByTestId("dispute-status-rail")).toContainText("The buyer");
    await checkPage(off.page);

    // The buyer opens the notice and answers on the case page.
    await expect.poll(() => notices(buyerApi, "dispute.updated_buyer", id)).not.toHaveLength(0);
    await openNotice(buyer, "/buyer/notifications", `Dispute ${id} updated`, caseUrl);
    await settledPage(buyer);
    await expect(buyer.getByTestId("info-requested")).toContainText(
      "Tenzen needs more information from you",
    );
    await buyer
      .getByTestId("dispute-composer-body")
      .fill("Tally sheet shows 58 cartons received of 60 shipped (fictional).");
    await buyer.getByTestId("dispute-composer-send").click();
    await expect(buyer.getByTestId("dispute-composer-body")).toHaveValue("");
    await expect(buyer.getByTestId("dispute-thread").locator("[data-case-thread]")).toContainText(
      "58 cartons received",
    );
    await checkPage(buyer);

    // B-31 (FF_DISPUTE_PARTY_RESUME, approved D-31): the named party's reply returned the case to Investigating (audit
    // dispute.resumed by the buyer), so Disputes has nothing to resume. Then a mediation message both parties see
    // (WF-108), then resolve (WF-109).
    await visit(off.page, `/admin/disputes/${id}`);
    await expect(status).toContainText("Investigating");
    await expect(off.page.getByTestId("action-resume")).toHaveCount(0);
    await visit(off.page, `/admin/disputes/${id}?tab=mediation`);
    const med = off.page.getByTestId("dispute-mediation");
    await expect(med.locator("[data-case-thread]")).toContainText("58 cartons received");
    await off.page
      .getByTestId("staff-composer-body")
      .fill("The supplier will ship the two missing cartons with the next lot (fictional).");
    await off.page.getByTestId("staff-composer-send").click();
    await expect(off.page.getByTestId("staff-composer-body")).toHaveValue("");
    await checkPage(off.page);
    await visit(off.page, `/admin/disputes/${id}?tab=resolution`);
    await off.page.getByTestId("resolve-form").getByRole("radio", { name: "Replacement" }).click();
    await off.page
      .getByTestId("resolve-notes")
      .fill("Two missing cartons replaced with the next shipment (fictional).");
    await off.page.getByTestId("resolve-submit").click();
    await expect(off.page.getByRole("alertdialog", { name: `Resolve ${id}?` })).toContainText(
      "Replacement",
    );
    await off.page.getByTestId("resolve-confirm").click();
    await expect(off.page.getByTestId("dispute-decision")).toContainText("Replacement");
    await expect(status).toContainText("Resolved");
    await checkPage(off.page);

    // Hold released: the payment is eligible again in the Finance queue.
    st = await orderState(reader, orderId);
    expect([st.payment.status, st.payment.holdSource, st.hasOpenDispute]).toEqual([
      "pending_clearance",
      null,
      false,
    ]);
    await queue(fin.page, "eligible", orderId);
    await expect(shown(fin.page.getByTestId(`clear-${orderId}`))).toBeVisible();
    await queue(fin.page, "blocked", orderId);
    await expect(fin.page.getByTestId(`details-${orderId}`)).toHaveCount(0);

    // Parties notified (BR-NOT-12); the buyer reads the decision from the notice; the supplier sees it too.
    await expect.poll(() => notices(buyerApi, "dispute.resolved_buyer", id)).toHaveLength(1);
    expect(await notices(supApi, "dispute.resolved_supplier", id)).toHaveLength(1);
    await openNotice(buyer, "/buyer/notifications", `Dispute ${id} resolved`, caseUrl);
    await settledPage(buyer);
    await expect(buyer.getByTestId("dispute-outcome")).toContainText("Replacement");
    await expect(buyer.getByTestId("dispute-thread").locator("[data-case-thread]")).toContainText(
      "ship the two missing cartons",
    );
    await expect(buyer.getByTestId("auto-close-note")).toBeVisible();
    await checkPage(buyer);
    const sup = await userOn(browser, w.s.owner.email);
    await openNotice(
      sup,
      "/supplier/notifications",
      `Dispute ${id} resolved`,
      `/supplier/orders/${orderId}/dispute?case=${id}`,
    );
    await settledPage(sup);
    await expect(sup.getByTestId("dispute-outcome")).toContainText("Replacement");
    await sup.context().close();

    // ---- +7 days: CRON-08 closes it (job clock; once per run, it moves shared state) ------------------------------------
    if (isOnce()) {
      // The due instant: TSUP mode ages the dispute (TSUP-07) to an hour before it and runs the job at real time;
      // DB mode moves it 30 days back and runs the job at a clock a minute before and after.
      let dueAt = new Date();
      if (VIA_TSUP) {
        await age(w, "disputes", id, 7 * 24 - 1);
      } else {
        const shift = 30 * DAY;
        const row = await db.dispute.findUniqueOrThrow({ where: { publicId: id } });
        const resolvedAt = new Date(row.resolvedAt!.getTime() - shift);
        await db.dispute.update({
          where: { id: row.id },
          data: {
            createdAt: new Date(row.createdAt.getTime() - shift),
            investigationStartedAt: row.investigationStartedAt
              ? new Date(row.investigationStartedAt.getTime() - shift)
              : null,
            resolvedAt,
          },
        });
        dueAt = new Date(resolvedAt.getTime() + 7 * DAY);
      }
      const early = await runJob(page, "disputes-auto-close", new Date(dueAt.getTime() - 60_000));
      expect(early.affectedIds ?? []).not.toContain(id);
      expect((await disputeOf(reader, id)).status).toBe("resolved");
      if (VIA_TSUP) await age(w, "disputes", id, 1);
      const due = await runJob(page, "disputes-auto-close", new Date(dueAt.getTime() + 60_000));
      expect(due.affectedIds).toContain(id);
      const closed = await disputeOf(reader, id);
      expect([closed.status, closed.decision]).toEqual(["closed", "replacement"]);
      await visit(buyer, caseUrl);
      await expect(buyer.getByTestId("dispute-status")).toContainText("Closed");
      await expect(
        buyer.getByText("This dispute is closed. The conversation is read only."),
      ).toBeVisible();
      await expect(buyer.getByTestId("dispute-composer")).toHaveCount(0);
      await visit(off.page, `/admin/disputes/${id}`);
      await expect(status).toContainText("Closed");
      await expect(off.page.getByTestId("no-actions")).toHaveText("This dispute is closed.");
    }
    await buyer.context().close();

    // ---- Step 9: the audit trail shows every step (WF-074) --------------------------------------------------------------
    const dispActions = await auditOf(reader, "Dispute", id);
    expect(dispActions.slice(0, 7)).toEqual([
      "dispute.opened",
      "dispute.assigned",
      "dispute.investigation_started",
      "dispute.info_requested",
      "dispute.message_posted",
      "dispute.resumed",
      "dispute.message_posted",
    ]);
    expect(dispActions[7]).toBe("dispute.resolved");
    if (isOnce()) expect(dispActions.slice(8)).toEqual(["dispute.closed"]);
    expect(await auditOf(reader, "Payment", st.payment.id)).toEqual([
      "payment.created",
      "payment.received", // PAY-03 by Finance before the confirmation (B-13)
      "payment.pending_clearance",
      "payment.on_hold",
      "payment.released",
    ]);
    await auditTimeline(sa.page, "Dispute", id, dispActions);

    // ---- View-as the buyer is read-only and audited ---------------------------------------------------------------------
    const start = await write(sa.page, "POST", "/api/v1/admin/impersonation", {
      targetUserId: w.b.owner.id,
      workspaceKind: "buyer",
      reason: `J4 journey: check what the buyer sees on ${id} (fictional)`,
    });
    expect(start.status, JSON.stringify(start.body)).toBe(201);
    await visit(sa.page, `/buyer/orders/${orderId}`);
    await expect(sa.page.getByTestId("impersonation-banner")).toBeVisible();
    await expect(sa.page.getByTestId("order-disputes")).toContainText(id);
    await visit(sa.page, caseUrl);
    await expect(sa.page.getByTestId("impersonation-banner")).toBeVisible();
    await expect(sa.page.getByTestId("dispute-outcome")).toContainText("Replacement");
    await checkPage(sa.page);
    // AUD-01: refused writes made under this Super Admin's view-as (impersonator), since the test started.
    const refused = async () =>
      (await auditRows(reader, { action: "impersonation.write_refused", from: startedAt })).filter(
        (r) => r.impersonatorId === sa.user.id,
      ).length;
    const before = await refused();
    for (const [path, body] of [
      [`/api/v1/buyer/disputes/${id}/messages`, { body: "View-as write attempt (fictional)." }],
      [`/api/v1/buyer/orders/${orderId}/reorder`, {}],
    ] as const) {
      const r = await write(sa.page, "POST", path, body);
      expect([r.status, r.reason], path).toEqual([403, "impersonation_read_only"]);
    }
    expect(await refused()).toBe(before + 2);
    expect(
      await auditRows(reader, { action: "impersonation.started", actorId: sa.user.id }),
    ).toHaveLength(1);
    expect((await write(sa.page, "DELETE", "/api/v1/admin/impersonation")).status).toBe(204);
    expect(
      await auditRows(reader, { action: "impersonation.ended", actorId: sa.user.id }),
    ).toHaveLength(1);
    for (const p of [sa.page, fin.page, off.page]) await p.context().close();
  });

  test("@J4 @WF-077 @WF-078 @WF-079 @WF-080 @WF-074 supplier ticket → Support picks, replies, pending, escalates to Operations, resolves with a summary → +5 d auto-closed; audit trail", async ({
    page,
    browser,
  }) => {
    test.setTimeout(420_000);
    const w = await tradeWorld("j4t");
    // Reads through TKT-04 / AUD-01 as a Super Admin.
    const reader = (await staffApi("super_admin", "j4t-reader")).api;
    const supApi = await apiAs(w.s.owner.email);
    const subject = `Settlement timing question ${w.tok}`;

    // ---- The supplier raises a ticket in its workspace ------------------------------------------------------------------
    const sup = await userOn(browser, w.s.owner.email);
    await visit(sup, "/supplier/support");
    await sup.getByTestId("ticket-new").click();
    await expect(sup).toHaveURL(/\/supplier\/support\/new$/);
    await settledPage(sup);
    await sup.getByRole("combobox", { name: /Topic/ }).click();
    await sup.getByRole("option", { name: "Payments", exact: true }).click();
    await sup.getByTestId("ticket-subject").fill(subject);
    await sup
      .getByTestId("ticket-description")
      .fill("When will the payout for our completed order be scheduled? (fictional)");
    await sup.getByTestId("ticket-submit").click();
    await expect(sup).toHaveURL(/\/supplier\/support\/TKT-\d+$/);
    const id = sup.url().split("/").pop()!;
    const detailUrl = `/supplier/support/${id}`;
    await expect(sup.getByTestId("ticket-detail")).toHaveAttribute("data-status", "open");
    await checkPage(sup);
    const t0 = await ticketOf(reader, id);
    expect([t0.category, t0.requester.kind, t0.channel]).toEqual([
      "payment_settlement",
      "supplier",
      "web",
    ]);

    // ---- Support picks it from the queue (WF-080), dashboard (WF-077), list (WF-078) ----------------------------------
    const agent = await staffOn(browser, ["support"], `J4 Agent ${w.tok.slice(0, 4)}`);
    const ap = agent.page;
    await visit(ap, "/support/tickets?view=queue");
    const board = ap.getByTestId("queue-board");
    await expect(board).toContainText(subject);
    await board.getByRole("combobox", { name: `Agent for ${id}` }).click();
    await ap.getByRole("option", { name: new RegExp(`^${esc(agent.user.name)} \\(`) }).click();
    await ap.getByTestId(`queue-assign-${id}`).click();
    await expect(toast(ap, `${id} assigned to ${agent.user.name}`)).toBeVisible();
    await checkPage(ap);
    await visit(ap, "/support");
    await expect(ap.getByTestId("my-queue")).toContainText(id);
    await checkPage(ap);
    await visit(ap, `/support/tickets?q=${w.tok}`);
    await shown(ap.getByTestId(`ticket-link-${id}`)).click();
    await expect(ap).toHaveURL(new RegExp(`/support/tickets/${id}$`));
    const detail = ap.getByTestId("support-ticket-detail");
    await expect(detail).toHaveAttribute("data-status", "assigned");
    await expect(ap.getByTestId("ticket-assignee")).toHaveText(agent.user.name);

    // Reply; the supplier reads it from the notice.
    const reply =
      "Settlements are created after clearance, 3 days after delivery confirmation (fictional).";
    await ap.getByTestId("composer-body").fill(reply);
    await ap.getByTestId("composer-send").click();
    await expect(toast(ap, "Reply sent")).toBeVisible();
    await expect(ap.getByTestId("ticket-thread")).toContainText(reply);
    await checkPage(ap);
    await expect
      .poll(() => notices(supApi, "ticket.updated_supplier", id))
      .not.toHaveLength(0);
    await openNotice(sup, "/supplier/notifications", `New reply on ${id}`, detailUrl);
    await expect(sup.getByTestId("ticket-messages")).toContainText(reply);

    // Pending → the supplier replies → resumed (BR-TKT-13).
    await ap.getByTestId("ticket-pending").click();
    await ap
      .getByTestId("status-note")
      .fill("Waiting for the supplier's order number (fictional).");
    await ap.getByTestId("status-form-confirm").click();
    await expect(toast(ap, "Ticket is pending the customer")).toBeVisible();
    await expect(detail).toHaveAttribute("data-status", "pending");
    await visit(sup, detailUrl);
    await expect(sup.getByTestId("ticket-detail")).toHaveAttribute("data-status", "pending");
    await sup
      .getByTestId("ticket-reply-body")
      .fill("It is our latest completed order (fictional).");
    await sup.getByTestId("ticket-reply-send").click();
    await expect(sup.getByTestId("ticket-detail").getByTestId("ticket-message")).toHaveCount(3);
    await expect
      .poll(async () => (await ticketOf(reader, id)).status)
      .toBe("assigned");

    // Escalate to Operations; Operations close it with a note.
    await ap.reload();
    await expect(detail).toHaveAttribute("data-status", "assigned");
    await ap.getByTestId("ticket-escalate").click();
    const escDlg = ap.getByRole("dialog", { name: `Escalate ${id}` });
    await escDlg.getByRole("radio", { name: "Operations" }).click();
    await ap
      .getByTestId("escalate-reason")
      .fill("Please confirm the order's delivery date (fictional).");
    await ap.getByTestId("escalate-form-confirm").click();
    await expect(toast(ap, "Escalated to Operations")).toBeVisible();
    await expect(ap.getByTestId("ticket-badges")).toContainText("1 open escalation");
    const escalations = (await ticketOf(reader, id)).escalations;
    expect(escalations).toHaveLength(1);
    const escalation = escalations[0]!;
    const ops = await staffOn(browser, ["operations"], `J4 Ops ${w.tok.slice(0, 4)}`);
    await visit(ops.page, "/support/tickets?view=escalated");
    await expect(ops.page.getByTestId("escalations-list")).toContainText(id);
    await ops.page.getByTestId(`escalation-close-${escalation.id}`).click();
    const note = "Delivery confirmed on the order page; clearance date stands (fictional).";
    await ops.page.getByTestId("escalation-close-note").fill(note);
    await ops.page.getByTestId("escalation-close-confirm").click();
    await expect(toast(ops.page, `Escalation on ${id} closed`)).toBeVisible();
    await checkPage(ops.page);
    await ops.page.context().close();
    await ap.reload();
    await expect(ap.getByTestId("ticket-escalations")).toContainText(`Close note: ${note}`);
    await expect(ap.getByTestId("ticket-badges")).not.toContainText("open escalation");

    // Resolve with a type and a summary (BR-TKT-04).
    await ap.getByTestId("ticket-resolve").click();
    const resolveDlg = ap.getByRole("dialog", { name: `Resolve ${id}?` });
    await resolveDlg.getByRole("radio", { name: "Answered" }).click();
    const summary =
      "Explained clearance and settlement timing; Operations confirmed delivery (fictional).";
    await ap.getByTestId("resolve-summary").fill(summary);
    await ap.getByTestId("resolve-form-confirm").click();
    await expect(toast(ap, "Ticket resolved")).toBeVisible();
    await expect(detail).toHaveAttribute("data-status", "resolved");
    await expect(ap.getByTestId("ticket-resolution")).toContainText(summary);
    await checkPage(ap);
    await expect
      .poll(async () =>
        (await notices(supApi, "ticket.updated_supplier", id)).map((n) => n.title),
      )
      .toContain(`Ticket ${id} is now Resolved`);
    await visit(sup, detailUrl);
    await expect(sup.getByTestId("ticket-detail")).toHaveAttribute("data-status", "resolved");
    await checkPage(sup);

    // ---- +5 days: CRON-07 auto-closes it (job clock; once per run) -----------------------------------------------------
    if (isOnce()) {
      // The due instant: TSUP mode ages the ticket and its messages (TSUP-07) to an hour before it and runs the job at
      // real time; DB mode moves them 30 days back and runs the job at a clock a minute before and after.
      let dueAt = new Date();
      if (VIA_TSUP) {
        await age(w, "tickets", id, 5 * 24 - 1);
      } else {
        const shift = 30 * DAY;
        const row = await db.ticket.findUniqueOrThrow({ where: { publicId: id } });
        const resolvedAt = new Date(row.resolvedAt!.getTime() - shift);
        await db.ticket.update({
          where: { id: row.id },
          data: { createdAt: new Date(row.createdAt.getTime() - shift), resolvedAt },
        });
        for (const m of await db.ticketMessage.findMany({ where: { ticketId: row.id } }))
          await db.ticketMessage.update({
            where: { id: m.id },
            data: { createdAt: new Date(m.createdAt.getTime() - shift) },
          });
        dueAt = new Date(resolvedAt.getTime() + 5 * DAY);
      }
      const early = await runJob(page, "ticket-sla", new Date(dueAt.getTime() - 60_000));
      expect(early.affectedIds ?? []).not.toContain(id);
      expect((await ticketOf(reader, id)).status).toBe("resolved");
      if (VIA_TSUP) await age(w, "tickets", id, 1);
      const due = await runJob(page, "ticket-sla", new Date(dueAt.getTime() + 60_000));
      expect(due.affectedIds).toContain(id);
      expect((await ticketOf(reader, id)).status).toBe("closed");
      await expect
        .poll(async () =>
          (await notices(supApi, "ticket.updated_supplier", id)).map((n) => n.title),
        )
        .toContain(`Ticket ${id} is now Closed`);
      await openNotice(sup, "/supplier/notifications", `Ticket ${id} is now Closed`, detailUrl);
      // B-64 (c) (FF_TICKET_CUSTOMER_REOPEN, approved D-31): within 30 days of closing the requester may still reply,
      // which reopens the ticket, so the page keeps the reply form instead of the read-only "closed" notice.
      await expect(sup.getByTestId("ticket-detail")).toHaveAttribute("data-status", "closed");
      await expect(sup.getByTestId("ticket-reply-form")).toBeVisible();
      await expect(sup.getByTestId("ticket-closed")).toHaveCount(0);
      await visit(ap, `/support/tickets/${id}`);
      await expect(detail).toHaveAttribute("data-status", "closed");
    }
    await sup.context().close();

    // ---- Audit trail (WF-074) -----------------------------------------------------------------------------------------
    const actions = await auditOf(reader, "Ticket", id);
    const want = [
      "ticket.created",
      "ticket.assigned",
      "ticket.pending",
      "ticket.resumed",
      "ticket.escalated",
      "ticket.escalation_closed",
      "ticket.resolved",
      ...(isOnce() ? ["ticket.auto_closed"] : []),
    ];
    expect(actions, actions.join()).toEqual(expect.arrayContaining(want));
    const sa = await staffOn(browser, ["super_admin"], `J4 Audit ${w.tok.slice(0, 4)}`);
    await auditTimeline(sa.page, "Ticket", id, want);
    for (const p of [sa.page, ap]) await p.context().close();
  });
});
