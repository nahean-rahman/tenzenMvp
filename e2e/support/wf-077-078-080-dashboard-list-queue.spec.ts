// WF-077 Agent Dashboard `/support` (TKT-01), WF-078 Tickets List `/support/tickets?view=` (TKT-02, TKT-13) and WF-080
// Queue Management `/support/tickets?view=queue` (TKT-02, TKT-06; FF_TICKET_AUTO_ROUTING off, B-30) — T5-22.
// SLA indicators (BR-TKT-03: on track / at risk / breached / paused / stopped) are read per request, so each test
// creates its own tickets and moves their due times; seeded tickets are only read. Runs at 375, 768 and 1280.
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { NEEDS_DB, NEEDS_STAFF_FIXTURE, REMOTE, STAFF_FIXTURE_AVAILABLE } from "../remote";
import { releaseStaffFixtures } from "../auth/staff-api";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "../design-system/helpers";
import {
  apiWrite,
  createTicket,
  db,
  getTicket,
  makeBuyer,
  qaWidthsOnly,
  shiftSla,
  staffSession,
  toast,
} from "./fixtures";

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
  qaWidthsOnly();
});

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The visible row (table) or card of a ticket in a list. */
function rowOf(page: Page, id: string) {
  return page
    .locator("tr:visible, li:visible")
    .filter({ has: page.getByTestId(`ticket-link-${id}`) })
    .last();
}

test.describe("@WF-077 agent dashboard", () => {
  test("@WF-077 KPIs, my queue (empty, then by SLA), escalations awaiting me and New Ticket (TKT-01)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const me = await staffSession(page, ["support"], "dash");
    const served = page.waitForResponse((r) => r.url().includes("/api/v1/support/dashboard") && r.status() === 200);
    await page.goto("/support");
    const kpis = (await (await served).json()) as { kpis: { open: number; unassigned: number; slaBreached: number } };
    const dash = page.getByTestId("support-dashboard");
    await expect(dash.getByRole("heading", { level: 1, name: /^Good (morning|afternoon|evening), QA$/ })).toBeVisible();
    for (const k of ["Open", "Unassigned", "SLA at risk", "SLA breached", "Resolved today", "Avg first response", "CSAT"])
      await expect(dash.getByRole("list", { name: "Ticket KPIs" })).toContainText(k);
    await expect(page.getByTestId("my-queue-empty")).toContainText("No tickets in this view. Nice work.");
    await expect(page.getByTestId("escalations-empty")).toBeVisible();
    await expect(page.getByTestId("dashboard-new-ticket")).toHaveAttribute("href", "/support/tickets/new");
    await expect(page.getByTestId("dashboard-my-tickets")).toHaveAttribute("href", "/support/tickets?view=my_open");
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    // The tiles show what TKT-01 served.
    const tiles = dash.getByRole("list", { name: "Ticket KPIs" });
    await expect(tiles.getByRole("listitem").filter({ hasText: /^Open/ })).toContainText(String(kpis.kpis.open));
    await expect(tiles.getByRole("listitem").filter({ hasText: /^Unassigned/ })).toContainText(String(kpis.kpis.unassigned));
    await expect(tiles.getByRole("listitem").filter({ hasText: /^SLA breached/ })).toContainText(String(kpis.kpis.slaBreached));

    // Two tickets assigned to me, one breached: the breached one is first; an escalation on mine shows up.
    const buyer = await makeBuyer("dash");
    const calm = await createTicket(page, buyer, { subject: "Calm question about MOQ", assigneeId: me.id });
    const hot = await createTicket(page, buyer, { subject: "Urgent customs hold", priority: "urgent", assigneeId: me.id });
    await shiftSla(hot.id, "breached");
    const e = await apiWrite(page, "POST", `/api/v1/support/tickets/${hot.id}/escalate`, {
      targetTeam: "operations",
      reason: "Customs need the commercial invoice re-issued (fictional).",
    });
    expect(e.status(), await e.text()).toBe(201);
    await page.reload();
    const queue = page.getByTestId("my-queue");
    await expect(queue.getByTestId(`queue-ticket-${hot.id}`).filter({ visible: true })).toBeVisible();
    await expect(queue.getByTestId(`queue-ticket-${calm.id}`).filter({ visible: true })).toBeVisible();
    const order = await queue.locator('[data-testid^="queue-ticket-"]:visible').evaluateAll((els) =>
      els.map((el) => el.getAttribute("data-testid")),
    );
    expect(order.indexOf(`queue-ticket-${hot.id}`)).toBeLessThan(order.indexOf(`queue-ticket-${calm.id}`));
    const awaiting = page.getByTestId("escalations-awaiting");
    await expect(awaiting).toContainText(hot.id);
    await expect(awaiting).toContainText("To Operations");
    await expectNoHorizontalOverflow(page);
    await queue.getByTestId(`queue-ticket-${hot.id}`).filter({ visible: true }).click();
    await expect(page).toHaveURL(new RegExp(`/support/tickets/${hot.id}$`));
  });

  test("@WF-077 loading and error with Try Again (spec 10)", async ({ page }) => {
    await staffSession(page, ["support"], "dash-states");
    let release: () => void = () => undefined;
    const held = new Promise<void>((r) => (release = r));
    let fail = false;
    await page.route("**/api/v1/support/dashboard**", async (route) => {
      await held;
      if (fail)
        return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "INTERNAL_ERROR", message: "x" } }) });
      return route.continue();
    });
    await page.goto("/support");
    await expect(page.getByTestId("page-loading")).toBeVisible();
    release();
    await expect(page.getByRole("list", { name: "Ticket KPIs" })).toBeVisible();
    fail = true;
    await page.reload();
    await expect(page.getByTestId("load-error")).toContainText("We couldn't load the support dashboard");
    fail = false;
    await page.getByTestId("load-error").getByRole("button", { name: /Try Again/i }).click();
    await expect(page.getByRole("list", { name: "Ticket KPIs" })).toBeVisible();
  });
});

test.describe("@WF-078 tickets list", () => {
  test("@WF-078 search, filters, empty and cleared states, view tabs and counts (TKT-02)", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    await staffSession(page, ["support"], "list");
    const buyer = await makeBuyer("list");
    const token = `qalist${randomUUID().slice(0, 6)}`;
    const t = await createTicket(page, buyer, { subject: `Invoice copy needed ${token}`, priority: "medium", category: "order" });

    await page.goto("/support/tickets");
    const screen = page.getByTestId("support-tickets");
    await expect(screen).toHaveAttribute("data-view", "all");
    await expect(screen.getByRole("heading", { level: 1, name: "Tickets" })).toBeVisible();
    await expect(page.getByTestId("view-count")).toContainText(/^All: \d+ tickets?/);
    await expect(page.getByTestId("tickets-new")).toHaveAttribute("href", "/support/tickets/new");
    await expectNoHorizontalOverflow(page);

    await page.getByTestId("tickets-search").fill(token);
    await screen.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(new RegExp(`/support/tickets\\?q=${token}$`));
    await expect(page.getByTestId(`ticket-link-${t.id}`).filter({ visible: true })).toBeVisible();
    await expect(rowOf(page, t.id)).toContainText("Medium");
    await expect(rowOf(page, t.id)).toContainText(buyer.name);
    await expectNoAxeViolations(page);

    // A filter that excludes it: filtered-empty state with Clear Filters.
    await screen.getByRole("combobox", { name: "Priority" }).click();
    await page.getByRole("option", { name: "Urgent" }).click();
    const empty = page.getByTestId("tickets-empty");
    await expect(empty).toContainText("No tickets match these filters");
    await expectNoHorizontalOverflow(page);
    await page.getByTestId("tickets-clear").click();
    await expect(page).toHaveURL(/\/support\/tickets$/);
    await expect(page.getByTestId("tickets-search")).toHaveValue("");

    // View tabs are links; Unassigned holds the new Open ticket.
    await page.getByTestId("ticket-views").getByRole("link", { name: "Unassigned" }).click();
    await expect(screen).toHaveAttribute("data-view", "unassigned");
    await expect(page.getByTestId("ticket-views").getByRole("link", { name: "Unassigned" })).toHaveAttribute("aria-current", "page");
    await page.goto(`/support/tickets?view=unassigned&q=${token}`);
    await expect(page.getByTestId(`ticket-link-${t.id}`).filter({ visible: true })).toBeVisible();
    await page.goto(`/support/tickets?view=urgent&q=${token}`);
    await expect(page.getByTestId("tickets-empty")).toBeVisible();
    // An unknown view falls back to All.
    await page.goto("/support/tickets?view=bogus");
    await expect(screen).toHaveAttribute("data-view", "all");
  });

  test("@WF-078 SLA indicators: on track, at risk, breached, paused and stopped; the SLA at Risk view (BR-TKT-03)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const me = await staffSession(page, ["support"], "sla");
    const buyer = await makeBuyer("sla");
    const token = `qasla${randomUUID().slice(0, 6)}`;
    const onTrack = await createTicket(page, buyer, { subject: `On track ${token}`, priority: "high", assigneeId: me.id });
    const atRisk = await createTicket(page, buyer, { subject: `At risk ${token}`, priority: "urgent", assigneeId: me.id });
    const breached = await createTicket(page, buyer, { subject: `Breached ${token}`, priority: "urgent", assigneeId: me.id });
    const paused = await createTicket(page, buyer, { subject: `Paused ${token}`, priority: "high", assigneeId: me.id });
    const resolved = await createTicket(page, buyer, { subject: `Resolved ${token}`, priority: "low", assigneeId: me.id });
    await shiftSla(atRisk.id, "at_risk");
    await shiftSla(breached.id, "breached");
    expect((await apiWrite(page, "POST", `/api/v1/support/tickets/${paused.id}/status`, { to: "pending" })).status()).toBe(200);
    expect(
      (
        await apiWrite(page, "POST", `/api/v1/support/tickets/${resolved.id}/status`, {
          to: "resolved",
          resolutionType: "answered",
          resolutionSummary: "Answered (fictional).",
        })
      ).status(),
    ).toBe(200);
    expect((await getTicket(page, onTrack.id)).sla.indicator).toBe("on_track");
    expect((await getTicket(page, atRisk.id)).sla.indicator).toBe("at_risk");
    expect((await getTicket(page, breached.id)).sla.indicator).toBe("breached");

    await page.goto(`/support/tickets?q=${token}`);
    const sla = (id: string) => rowOf(page, id).getByTestId("sla-indicator");
    await expect(sla(onTrack.id)).toHaveAttribute("data-sla-state", "on_track");
    await expect(sla(atRisk.id)).toHaveAttribute("data-sla-state", "at_risk");
    await expect(sla(breached.id)).toHaveAttribute("data-sla-state", "breached");
    await expect(sla(paused.id)).toHaveAttribute("data-sla-state", "paused");
    await expect(sla(resolved.id)).toHaveAttribute("data-sla", "stopped");
    await expect(sla(atRisk.id)).toContainText("At risk");
    await expect(sla(breached.id)).toContainText("Breached");
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    // SLA at Risk: at risk and breached only, most urgent first.
    await page.goto(`/support/tickets?view=sla_at_risk&q=${token}`);
    await expect(page.getByTestId(`ticket-link-${breached.id}`).filter({ visible: true })).toBeVisible();
    await expect(page.getByTestId(`ticket-link-${atRisk.id}`).filter({ visible: true })).toBeVisible();
    await expect(page.getByTestId(`ticket-link-${onTrack.id}`)).toHaveCount(0);
    await expect(page.getByTestId(`ticket-link-${paused.id}`)).toHaveCount(0);
    const ids = await page
      .locator('[data-testid^="ticket-link-"]:visible')
      .evaluateAll((els) => els.map((el) => el.getAttribute("data-testid")));
    expect(ids.indexOf(`ticket-link-${breached.id}`)).toBeLessThan(ids.indexOf(`ticket-link-${atRisk.id}`));

    // Pending Customer holds the paused one.
    await page.goto(`/support/tickets?view=pending_customer&q=${token}`);
    await expect(page.getByTestId(`ticket-link-${paused.id}`).filter({ visible: true })).toBeVisible();
    await expect(page.getByTestId(`ticket-link-${onTrack.id}`)).toHaveCount(0);
  });

  test("@WF-078 bulk change priority, assign and close with per-ticket results (TKT-13, BR-TKT-15)", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const me = await staffSession(page, ["support"], "bulk");
    const buyer = await makeBuyer("bulk");
    const token = `qabulk${randomUUID().slice(0, 6)}`;
    const a = await createTicket(page, buyer, { subject: `Bulk A ${token}`, priority: "low" });
    const b = await createTicket(page, buyer, { subject: `Bulk B ${token}`, priority: "low" });

    await page.goto(`/support/tickets?q=${token}`);
    const select = async () => {
      for (const t of [a, b])
        await page.getByRole("checkbox", { name: new RegExp(`^Select ${t.id} `) }).check();
    };
    await select();
    await page.getByTestId("bulk-priority").click();
    await page.getByTestId("bulk-confirm").click();
    await expect(page.getByTestId("bulk-dialog").getByText("Choose a priority.")).toBeVisible();
    await page.getByTestId("bulk-dialog").getByRole("combobox", { name: /^Priority/ }).click();
    await page.getByRole("option", { name: "High" }).click();
    await page.getByTestId("bulk-confirm").click();
    await expect(toast(page, "2 of 2 tickets updated")).toBeVisible();
    await expect(page.getByTestId("bulk-result")).toContainText("2 updated, 0 not changed");
    await expect(page.getByTestId("bulk-dialog")).toHaveCount(0);
    expect((await getTicket(page, a.id)).priority).toBe("high");
    expect((await getTicket(page, b.id)).priority).toBe("high");

    await select();
    await page.getByTestId("bulk-assign").click();
    await page.getByTestId("bulk-dialog").getByRole("combobox", { name: /^Agent/ }).click();
    await page.getByRole("option", { name: new RegExp(`^${esc(me.name)} \\(`) }).click();
    await page.getByTestId("bulk-confirm").click();
    await expect(page.getByTestId("bulk-dialog")).toHaveCount(0);
    await expect(page.getByTestId("bulk-result")).toContainText("2 updated, 0 not changed");
    expect((await getTicket(page, a.id)).assignee?.id).toBe(me.id);
    expect((await getTicket(page, b.id)).status).toBe("assigned");
    await expectNoHorizontalOverflow(page);

    await select();
    await page.getByTestId("bulk-close").click();
    await page.getByTestId("bulk-confirm").click();
    await expect(page.getByTestId("bulk-dialog")).toHaveCount(0);
    await expect(page.getByTestId("bulk-result")).toContainText("2 updated, 0 not changed");
    expect((await db.ticket.findUniqueOrThrow({ where: { publicId: a.id } })).status).toBe("closed");
    expect((await db.ticket.findUniqueOrThrow({ where: { publicId: b.id } })).status).toBe("closed");

    // A closed ticket can't be closed again: the per-ticket result reports it.
    const again = await apiWrite(page, "POST", "/api/v1/support/tickets/bulk", { ticketIds: [a.id], action: "close" });
    expect(again.status()).toBe(200);
    const r = (await again.json()) as { results: { ticketId: string; ok: boolean }[] };
    expect(r.results).toEqual([expect.objectContaining({ ticketId: a.id, ok: false })]);
  });

  test("@WF-078 loading and error states of the list (spec 10)", async ({ page }) => {
    await staffSession(page, ["support"], "list-states");
    let release: () => void = () => undefined;
    const held = new Promise<void>((r) => (release = r));
    let fail = false;
    await page.route("**/api/v1/support/tickets?**", async (route) => {
      await held;
      if (fail)
        return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "INTERNAL_ERROR", message: "x" } }) });
      return route.continue();
    });
    await page.goto("/support/tickets");
    await expect(page.getByTestId("page-loading")).toBeVisible();
    release();
    await expect(page.getByTestId("tickets-table")).toBeVisible();
    fail = true;
    await page.reload();
    await expect(page.getByTestId("load-error")).toContainText("We couldn't load tickets");
    await expectNoAxeViolations(page);
  });
});

test.describe("@WF-080 queue management", () => {
  test("@WF-080 unassigned tickets by category, agent load and manual assignment (TKT-02 queue, TKT-06)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const me = await staffSession(page, ["support"], "queue");
    const buyer = await makeBuyer("queue");
    const t = await createTicket(page, buyer, { subject: "Queue ticket for manual assignment", category: "feedback", priority: "urgent" });

    await page.goto("/support/tickets?view=queue");
    const screen = page.getByTestId("support-tickets");
    await expect(screen).toHaveAttribute("data-view", "queue");
    await expect(screen.getByRole("heading", { level: 1, name: "Queue Management" })).toBeVisible();
    await expect(page.getByTestId("queue-manual-note")).toContainText("Automatic routing rules are not switched on.");
    // FF_TICKET_AUTO_ROUTING off: no Auto-assign.
    await expect(page.getByRole("button", { name: /Auto-assign/i })).toHaveCount(0);
    const board = page.getByTestId("queue-board");
    await expect(board).toContainText("Queue ticket for manual assignment");
    await expect(board).toContainText(me.name);
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
    // A11Y-6: below md the queue card's ticket link is at least 44 px tall.
    if ((page.viewportSize()?.width ?? 1280) < 768) {
      const box = await board.getByRole("link", { name: /Queue ticket for manual assignment/ }).boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }

    await page.getByTestId(`queue-assign-${t.id}`).click();
    await expect(board.getByText("Choose an agent first.")).toBeVisible();
    await board.getByRole("combobox", { name: `Agent for ${t.id}` }).click();
    await page.getByRole("option", { name: new RegExp(`^${esc(me.name)} \\(`) }).click();
    await page.getByTestId(`queue-assign-${t.id}`).click();
    await expect(toast(page, `${t.id} assigned to ${me.name}`)).toBeVisible();
    await expect(board.getByText("Queue ticket for manual assignment")).toHaveCount(0);
    // A11Y-1: the assigned ticket left the queue with its Assign button; focus moved to the board, not <body>.
    await expectFocusKept(page);
    const after = await getTicket(page, t.id);
    expect(after.status).toBe("assigned");
    expect(after.assignee?.id).toBe(me.id);
  });
});
