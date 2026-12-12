// WF-079 Ticket Detail `/support/tickets/:id` (spec 07 "Ticket detail"; TKT-04…12, TKT-15/16, KB-07, KB-08; T5-22).
// Journeys on tickets each test creates for a fresh fictional requester: assign (BR-TKT-10), reply and internal note
// (BR-TKT-08: the requester never sees a note), Mark Pending pauses the SLA and Resume / a requester reply restarts it
// (BR-TKT-03, BR-TKT-13), resolve with type + summary (BR-TKT-04), reopen within 30 days and the linked new ticket
// after 30 days (BR-TKT-06), merge (scope §5 M9), escalate and close the escalation by the target team (BR-TKT-07),
// priority / category change (TKT-05, SLA recalculated, stale version 409), KB "Insert Link" (KB-07) and canned
// responses (KB-08), and the loading / error / not-found / session-expired states. Every state change writes an
// audit row (BR-GEN-06). Runs at 375, 768 and 1280.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { NEEDS_DB, NEEDS_STAFF_FIXTURE, REMOTE, STAFF_FIXTURE_AVAILABLE } from "../remote";
import { releaseStaffFixtures } from "../auth/staff-api";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "../design-system/helpers";
import {
  apiWrite,
  assign,
  createMyTicket,
  createTicket,
  db,
  getTicket,
  makeBuyer,
  makeSupplierOwner,
  toast,
  qaWidthsOnly,
  staffSession,
  ticketAudit,
  userApi,
  userPage,
  wideOnly,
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
});

const detail = (page: Page) => page.getByTestId("support-ticket-detail");

async function openTicket(page: Page, id: string) {
  await page.goto(`/support/tickets/${id}`);
  await expect(detail(page)).toHaveAttribute("data-ticket", id);
}

async function pick(page: Page, scope: Locator | Page, label: RegExp, option: RegExp | string) {
  await scope.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option }).click();
}

test.describe("@WF-079 ticket detail journeys", () => {
  test.beforeEach(() => qaWidthsOnly());

  test("@WF-079 assign an Open ticket to an agent: Assigned, assignee shown, audited (TKT-06, BR-TKT-10)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const me = await staffSession(page, ["support"], "assign");
    const buyer = await makeBuyer("assign");
    const t = await createTicket(page, buyer, { subject: "Cannot add a second delivery address" });
    expect(t.status).toBe("open");

    await openTicket(page, t.id);
    await expect(detail(page)).toHaveAttribute("data-status", "open");
    await expect(page.getByTestId("ticket-assignee")).toHaveText("Unassigned");
    // Resolve and Mark Pending are not offered on an Open ticket (ticketMachine: assign first).
    await expect(page.getByTestId("ticket-resolve")).toHaveCount(0);
    await expect(page.getByTestId("ticket-pending")).toHaveCount(0);
    await expectNoHorizontalOverflow(page);

    await expect(page.getByTestId("ticket-assign")).toHaveText("Assign Ticket"); // UX-11: verb + object
    await page.getByTestId("ticket-assign").click();
    const dialog = page.getByRole("dialog", { name: `Assign ${t.id}` });
    await expect(dialog).toBeVisible();
    // Confirm without a choice: inline error, nothing sent.
    await page.getByTestId("assign-form-confirm").click();
    await expect(dialog.getByText("Choose an agent.")).toBeVisible();
    await pick(page, dialog, /^Agent/, new RegExp(`^${me.name.replace(/[()]/g, "\\$&")} \\(`));
    await page.getByTestId("assign-form-confirm").click();
    await expect(toast(page, `${t.id} assigned to ${me.name}`)).toBeVisible();
    await expect(detail(page)).toHaveAttribute("data-status", "assigned");
    await expect(page.getByTestId("ticket-assignee")).toHaveText(me.name);
    await expect(page.getByTestId("ticket-assign")).toHaveText("Reassign Ticket");
    await expect(page.getByTestId("ticket-pending")).toBeVisible();
    await expect(page.getByTestId("ticket-resolve")).toBeVisible();

    const row = await db.ticket.findUniqueOrThrow({ where: { publicId: t.id } });
    expect(row.status).toBe("assigned");
    expect(row.assigneeId).toBe(me.id);
    expect((await ticketAudit(t.id)).length).toBeGreaterThanOrEqual(2); // created + assigned
  });

  test("@WF-079 unassign an Assigned ticket: back to Open in the queue, assignee cleared, audited (TKT-17, B-30)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const me = await staffSession(page, ["support"], "unassign");
    const buyer = await makeBuyer("unassign");
    const t = await createTicket(page, buyer, { subject: "Return label for a damaged carton" });
    await assign(page, t.id, me.id);

    await openTicket(page, t.id);
    await expect(detail(page)).toHaveAttribute("data-status", "assigned");
    await page.getByTestId("ticket-unassign").click();
    const dialog = page.getByRole("dialog", { name: `Unassign ${t.id}` });
    await expect(dialog).toBeVisible();
    await dialog.getByTestId("unassign-note").fill("Needs the logistics desk instead.");
    await expectNoAxeViolations(page);
    await page.getByTestId("unassign-form-confirm").click();
    await expect(toast(page, `${t.id} is back in the queue`)).toBeVisible();
    await expect(detail(page)).toHaveAttribute("data-status", "open");
    await expect(page.getByTestId("ticket-assignee")).toHaveText("Unassigned");
    await expect(page.getByTestId("ticket-unassign")).toHaveCount(0);
    await expectFocusKept(page);

    const row = await db.ticket.findUniqueOrThrow({ where: { publicId: t.id } });
    expect(row).toMatchObject({ status: "open", assigneeId: null });
    expect(await ticketAudit(t.id)).toContain("ticket.unassigned");
    await expectNoHorizontalOverflow(page);
  });

  test("@WF-079 View as Requester: a support-only agent starts the read-only view from the ticket (IMP-01, B-46)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    await staffSession(page, ["support"], "viewas");
    const buyer = await makeBuyer("viewas");
    const t = await createTicket(page, buyer, { subject: "My dashboard shows the wrong totals" });

    await openTicket(page, t.id);
    const button = page.getByTestId("ticket-view-as");
    await expect(button).toHaveText("View as Requester (Read-only)");
    await button.click();
    await expect(page.getByRole("heading", { name: `View as ${buyer.name}?` })).toBeVisible();
    await page.getByTestId("ticket-view-as-dialog-reason").fill(`Fictional e2e: checking ${t.id}`);
    await expectNoAxeViolations(page);
    await page.getByTestId("ticket-view-as-dialog-confirm").click();

    await expect(page).toHaveURL(/\/buyer$/);
    const banner = page.getByTestId("impersonation-banner");
    await expect(banner).toContainText(`You are viewing as ${buyer.name}`);
    const started = await db.auditLog.findMany({ where: { action: "impersonation.started" }, select: { metadata: true } });
    expect(
      started.some((r) => (r.metadata as { reason?: string } | null)?.reason === `Fictional e2e: checking ${t.id}`),
    ).toBe(true);
    await page.getByTestId("impersonation-end").click();
    await expect(page.getByTestId("impersonation-banner")).toHaveCount(0);
  });

  test("@WF-079 reply and internal note: the requester sees the reply, never the note (TKT-09, BR-TKT-08)", async ({
    page,
    browser,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const me = await staffSession(page, ["support"], "reply");
    const supplier = await makeSupplierOwner("reply");
    const api = await userApi(supplier.email);
    const { id } = await createMyTicket(api, { subject: "Packing list upload keeps failing" });
    await assign(page, id, me.id);

    await openTicket(page, id);
    const composer = page.getByTestId("ticket-composer");
    await expect(composer).toHaveAttribute("data-mode", "reply");
    // Empty reply: inline error, nothing sent.
    await page.getByTestId("composer-send").click();
    await expect(composer.getByText("Write a reply before sending.")).toBeVisible();

    const reply = "Thanks for the report. Please try the upload again with a PDF under 20 MB (fictional).";
    await page.getByTestId("composer-body").fill(reply);
    await page.getByTestId("composer-send").click();
    await expect(toast(page, "Reply sent")).toBeVisible();
    await expect(page.getByTestId("ticket-thread")).toContainText(reply);
    await expect(page.getByTestId("composer-body")).toHaveValue("");

    const note = `Internal: check the upload service logs ${Date.now()} (fictional).`;
    await page.getByTestId("composer-mode-note").click();
    await expect(composer).toHaveAttribute("data-mode", "note");
    await expect(composer).toContainText("Internal notes are visible to Tenzen staff only.");
    await page.getByTestId("composer-body").fill(note);
    await page.getByTestId("composer-send").click();
    await expect(toast(page, "Internal note added")).toBeVisible();
    await expect(page.getByTestId("ticket-thread")).toContainText(note);
    await expectNoHorizontalOverflow(page);

    // Staff read: both, the note flagged internal; the first response is recorded (BR-TKT-03).
    const staffMsgs = (await (await page.request.get(`/api/v1/support/tickets/${id}/messages`)).json()) as {
      items: { body: string; internal: boolean }[];
    };
    expect(staffMsgs.items.find((m) => m.body === note)?.internal).toBe(true);
    expect(staffMsgs.items.find((m) => m.body === reply)?.internal).toBe(false);
    expect((await getTicket(page, id)).sla.firstRespondedAt).not.toBeNull();

    // Requester API (RTKT-03) and page: the reply, never the note.
    const mine = (await (await api.get(`/api/v1/me/tickets/${id}`)).json()) as { messages: { body: string }[] };
    expect(mine.messages.map((m) => m.body)).toContain(reply);
    expect(JSON.stringify(mine)).not.toContain(note);
    await api.dispose();
    const requesterCtx = await browser.newContext({ viewport: page.viewportSize()! });
    const rp = await requesterCtx.newPage();
    await userPage(rp, supplier.email);
    await rp.goto(`/supplier/support/${id}`);
    await expect(rp.getByTestId("ticket-messages")).toContainText(reply);
    await expect(rp.getByText(note)).toHaveCount(0);
    await expect(rp.getByText("Internal:")).toHaveCount(0);
    await requesterCtx.close();
  });

  test("@WF-079 Mark Pending pauses the SLA; Resume and a requester reply restart it (BR-TKT-03, BR-TKT-13)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const me = await staffSession(page, ["support"], "pending");
    const buyer = await makeBuyer("pending");
    const api = await userApi(buyer.email);
    const { id } = await createMyTicket(api, { subject: "Need the HS code for jute bags" });
    await assign(page, id, me.id);

    await openTicket(page, id);
    await page.getByTestId("ticket-pending").click();
    await expect(page.getByRole("dialog", { name: `Mark ${id} as pending the customer?` })).toContainText(
      "The SLA clock pauses until the requester replies.",
    );
    await page.getByTestId("status-note").fill("Waiting for the buyer's product photos (fictional).");
    await page.getByTestId("status-form-confirm").click();
    await expect(toast(page, "Ticket is pending the customer")).toBeVisible();
    await expect(detail(page)).toHaveAttribute("data-status", "pending");
    const sla = page.getByTestId("ticket-sla");
    await expect(sla.getByTestId("sla-indicator")).toHaveAttribute("data-sla-state", "paused");
    await expect(sla).toContainText("Paused since");
    await expect(page.getByTestId("ticket-resume")).toBeVisible();
    await expect(page.getByTestId("ticket-pending")).toHaveCount(0);
    const paused = await getTicket(page, id);
    expect(paused.sla.indicator).toBe("paused");
    expect(paused.sla.pausedSince).not.toBeNull();
    await expectNoHorizontalOverflow(page);

    // Resume (agent): back to Assigned, clock runs again, the resolution due time never moves earlier.
    await page.getByTestId("ticket-resume").click();
    await page.getByTestId("status-form-confirm").click();
    await expect(toast(page, "Ticket resumed")).toBeVisible();
    await expect(detail(page)).toHaveAttribute("data-status", "assigned");
    await expect(sla).not.toContainText("Paused since");
    const resumed = await getTicket(page, id);
    expect(resumed.sla.pausedSince).toBeNull();
    expect(resumed.sla.indicator).not.toBe("paused");
    expect(new Date(resumed.sla.resolutionDue!).getTime()).toBeGreaterThanOrEqual(
      new Date(paused.sla.resolutionDue!).getTime(),
    );

    // Pending again, then the requester replies (RTKT-04): the system resumes it (BR-TKT-13).
    const again = await apiWrite(page, "POST", `/api/v1/support/tickets/${id}/status`, { to: "pending" });
    expect(again.status(), await again.text()).toBe(200);
    const r = await api.post(`/api/v1/me/tickets/${id}/messages`, { data: { body: "Photos attached in the next mail (fictional)." } });
    expect(r.status(), await r.text()).toBe(201);
    await api.dispose();
    const back = await getTicket(page, id);
    expect(back.status).toBe("assigned");
    expect(back.sla.pausedSince).toBeNull();
    const audit = await ticketAudit(id);
    expect(audit.length).toBeGreaterThanOrEqual(6); // created, assigned, pending, resumed, pending, resumed
  });

  test("@WF-079 resolve needs a type and a summary; the resolution shows and the SLA stops (BR-TKT-04)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const me = await staffSession(page, ["support"], "resolve");
    const buyer = await makeBuyer("resolve");
    const t = await createTicket(page, buyer, { category: "order", assigneeId: me.id });
    expect(t.status).toBe("assigned");

    // API boundary: no summary → 422, nothing changes.
    const bad = await apiWrite(page, "POST", `/api/v1/support/tickets/${t.id}/status`, { to: "resolved", resolutionType: "fixed" });
    expect(bad.status()).toBe(422);
    expect((await getTicket(page, t.id)).status).toBe("assigned");

    await openTicket(page, t.id);
    await page.getByTestId("ticket-resolve").click();
    const dialog = page.getByRole("dialog", { name: `Resolve ${t.id}?` });
    await page.getByTestId("resolve-form-confirm").click();
    await expect(dialog.getByText("Choose how the ticket was resolved.")).toBeVisible();
    // A11Y-4: focus moves to the first invalid field (the resolution type).
    await expect(dialog.getByRole("radio").first()).toBeFocused();
    await expect(dialog.getByText("Write a short resolution summary (at least 3 characters).")).toBeVisible();
    await expectNoAxeViolations(page, '[role="dialog"]');
    await dialog.getByRole("radio", { name: "Fixed" }).click();
    const summary = "Re-sent the order confirmation; the buyer can now see it (fictional).";
    await page.getByTestId("resolve-summary").fill(summary);
    await page.getByTestId("resolve-form-confirm").click();
    await expect(toast(page, "Ticket resolved")).toBeVisible();
    await expect(detail(page)).toHaveAttribute("data-status", "resolved");
    // A11Y-1: Resolve is gone once the ticket is resolved; focus moved to the page heading, not <body>.
    await expect(page.getByTestId("ticket-title")).toBeFocused();
    await expectFocusKept(page);
    await expect(page.getByTestId("ticket-resolution")).toContainText("Resolved: Fixed");
    await expect(page.getByTestId("ticket-resolution")).toContainText(summary);
    await expect(page.getByTestId("ticket-sla").getByTestId("sla-indicator")).toHaveAttribute("data-sla-state", "met");
    await expect(page.getByTestId("ticket-reopen")).toBeVisible();
    await expectNoHorizontalOverflow(page);

    const row = await db.ticket.findUniqueOrThrow({ where: { publicId: t.id } });
    expect(row.resolutionType).toBe("fixed");
    expect(row.resolutionSummary).toBe(summary);
    expect(row.resolvedAt).not.toBeNull();
  });

  test("@WF-079 reopen within 30 days returns to Assigned; after 30 days a new linked ticket opens (BR-TKT-06)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const me = await staffSession(page, ["support"], "reopen");
    const buyer = await makeBuyer("reopen");
    const t = await createTicket(page, buyer, { assigneeId: me.id });
    const res = await apiWrite(page, "POST", `/api/v1/support/tickets/${t.id}/status`, {
      to: "resolved",
      resolutionType: "answered",
      resolutionSummary: "Explained the steps (fictional).",
    });
    expect(res.status(), await res.text()).toBe(200);

    await openTicket(page, t.id);
    await page.getByTestId("ticket-reopen").click();
    await page.getByTestId("reopen-reason").fill("The buyer says it still fails (fictional).");
    await page.getByTestId("reopen-form-confirm").click();
    await expect(toast(page, "Ticket reopened")).toBeVisible();
    await expect(detail(page)).toHaveAttribute("data-status", "assigned");
    await expect(page.getByTestId("ticket-resolution")).toHaveCount(0);

    // Closed more than 30 days ago: Reopen creates a new ticket linked to the old one (201) and opens it.
    const old = await createTicket(page, buyer, { subject: "An old closed question" });
    const closed = await apiWrite(page, "POST", `/api/v1/support/tickets/${old.id}/status`, { to: "closed" });
    expect(closed.status(), await closed.text()).toBe(200);
    await db.ticket.update({ where: { publicId: old.id }, data: { closedAt: new Date(Date.now() - 40 * 86_400_000) } });
    await openTicket(page, old.id);
    await expect(page.getByTestId("ticket-readonly")).toContainText("This ticket is closed. Reopen it to reply.");
    await expect(page.getByTestId("ticket-composer")).toHaveCount(0);
    await page.getByTestId("ticket-reopen").click();
    await page.getByTestId("reopen-form-confirm").click();
    await expect(page).not.toHaveURL(new RegExp(`/support/tickets/${old.id}$`));
    await expect(page).toHaveURL(/\/support\/tickets\/TKT-\d+$/);
    const newId = page.url().split("/").pop()!;
    await expect(detail(page)).toHaveAttribute("data-ticket", newId);
    await expect(page.getByTestId("ticket-linked")).toContainText(`Follow-up of ${old.id}`);
    expect((await getTicket(page, newId)).linkedTicket).toBe(old.id);
    expect((await getTicket(page, old.id)).status).toBe("closed");
  });

  test("@WF-079 merge into another ticket: source closed as duplicate, its conversation on the target (TKT-11)", async ({
    page,
  }) => {
    await staffSession(page, ["support"], "merge");
    const buyer = await makeBuyer("merge");
    const target = await createTicket(page, buyer, { subject: "Payment for my order is not going through" });
    const source = await createTicket(page, buyer, {
      subject: "Payment still failing",
      description: "Second message about the same failing payment (fictional).",
    });

    await openTicket(page, source.id);
    await page.getByTestId("ticket-merge").click();
    const dialog = page.getByRole("dialog", { name: `Merge ${source.id} into another ticket?` });
    await page.getByTestId("merge-target").fill("not-a-ticket");
    await page.getByTestId("merge-form-confirm").click();
    await expect(dialog.getByText("Enter the ticket to merge into, like TKT-8821.")).toBeVisible();
    await page.getByTestId("merge-target").fill(source.id);
    await page.getByTestId("merge-form-confirm").click();
    await expect(dialog.getByText("A ticket can't be merged into itself.")).toBeVisible();
    await page.getByTestId("merge-target").fill(target.id.toLowerCase());
    await page.getByTestId("merge-form-confirm").click();
    await expect(toast(page, `${source.id} merged into ${target.id}`)).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/support/tickets/${target.id}$`));
    await expect(page.getByTestId("ticket-linked")).toContainText(source.id);
    await expect(page.getByTestId("ticket-thread")).toContainText("Second message about the same failing payment");

    const src = await getTicket(page, source.id);
    expect(src.status).toBe("closed");
    expect(src.mergedInto).toBe(target.id);
    expect(src.resolution?.type).toBe("duplicate");
    expect((await getTicket(page, target.id)).mergedTicketIds).toContain(source.id);

    await openTicket(page, source.id);
    await expect(page.getByTestId("ticket-merged-into")).toHaveAttribute("href", `/support/tickets/${target.id}`);
    await expect(page.getByTestId("ticket-reopen")).toHaveCount(0); // a merged ticket is not reopened
    await expectNoHorizontalOverflow(page);
  });

  test("@WF-079 escalate to Finance; Finance closes it with a note on the escalated view (TKT-10, TKT-15/16)", async ({
    page,
    browser,
  }) => {
    const me = await staffSession(page, ["support"], "escalate");
    const buyer = await makeBuyer("escalate");
    const t = await createTicket(page, buyer, { category: "payment_settlement", assigneeId: me.id });

    await openTicket(page, t.id);
    await page.getByTestId("ticket-escalate").click();
    const dialog = page.getByRole("dialog", { name: `Escalate ${t.id}` });
    await page.getByTestId("escalate-form-confirm").click();
    await expect(dialog.getByText("Choose the team to escalate to.")).toBeVisible();
    await dialog.getByRole("radio", { name: "Finance" }).click();
    const reason = `The buyer asks when the refund will be paid ${Date.now()} (fictional).`;
    await page.getByTestId("escalate-reason").fill(reason);
    await page.getByTestId("escalate-form-confirm").click();
    await expect(toast(page, "Escalated to Finance")).toBeVisible();
    await expect(page.getByTestId("ticket-badges")).toContainText("1 open escalation");
    const panel = page.getByTestId("ticket-escalations");
    await expect(panel).toContainText("To Finance");
    await expect(panel).toContainText(reason);
    // The ticket stays with the agent (BR-TKT-07).
    await expect(page.getByTestId("ticket-assignee")).toHaveText(me.name);
    const esc = (await getTicket(page, t.id)).escalations[0]!;
    expect(esc.status).toBe("open");

    // Support may see but not close an escalation to another team (TKT-16 403).
    const denied = await apiWrite(page, "POST", `/api/v1/support/escalations/${esc.id}/close`, { note: "Done" });
    expect(denied.status()).toBe(403);

    // Finance closes it from "Escalated to My Team".
    const finCtx = await browser.newContext({ viewport: page.viewportSize()! });
    const fin = await finCtx.newPage();
    await staffSession(fin, ["finance"], "esc-fin");
    await fin.goto("/support/tickets?view=escalated");
    await expect(fin.getByTestId("escalations-list")).toContainText(t.id);
    await fin.getByTestId(`escalation-close-${esc.id}`).click();
    await fin.getByTestId("escalation-close-confirm").click();
    await expect(fin.getByText("Write what your team did (at least 3 characters).")).toBeVisible(); // a note is required
    const note = "Refund batch STL scheduled for Thursday (fictional).";
    await fin.getByTestId("escalation-close-note").fill(note);
    await fin.getByTestId("escalation-close-confirm").click();
    await expect(toast(fin, `Escalation on ${t.id} closed`)).toBeVisible();
    await expect(fin.locator(`[data-escalation="${esc.id}"]`)).toHaveCount(0);
    await finCtx.close();

    await page.reload();
    await expect(page.getByTestId("ticket-escalations")).toContainText(`Close note: ${note}`);
    await expect(page.getByTestId("ticket-badges")).not.toContainText("open escalation");
    expect((await getTicket(page, t.id)).escalations[0]!.status).toBe("closed");
  });

  test("@WF-079 priority and category change recalculate the SLA; a stale version is refused (TKT-05)", async ({
    page,
  }) => {
    const me = await staffSession(page, ["support"], "props");
    const buyer = await makeBuyer("props");
    const t = await createTicket(page, buyer, { priority: "low", category: "other", assigneeId: me.id });

    await openTicket(page, t.id);
    const props = page.getByTestId("ticket-properties");
    await expect(page.getByTestId("ticket-properties-save")).toBeDisabled();
    await pick(page, props, /^Priority/, "Urgent");
    await pick(page, props, /^Category/, "Shipment");
    await page.getByTestId("ticket-properties-save").click();
    await expect(toast(page, "Ticket updated")).toBeVisible();
    await expect(page.getByTestId("ticket-badges")).toContainText("Urgent");
    await expect(page.getByTestId("ticket-badges")).toContainText("Shipment");

    const after = await getTicket(page, t.id);
    expect(after.priority).toBe("urgent");
    expect(after.category).toBe("shipment");
    // Urgent resolves within hours, Low within business days: the due time moves earlier.
    expect(new Date(after.sla.resolutionDue!).getTime()).toBeLessThan(new Date(t.sla.resolutionDue!).getTime());

    const stale = await apiWrite(page, "PATCH", `/api/v1/support/tickets/${t.id}`, { version: t.version, priority: "high" });
    expect(stale.status()).toBe(409);
    expect((await getTicket(page, t.id)).priority).toBe("urgent");
    await expectNoHorizontalOverflow(page);
  });

  test("@WF-079 KB panel inserts a Help Center link and canned responses insert a published reply (KB-07, KB-08)", async ({
    page,
  }) => {
    const me = await staffSession(page, ["support"], "kb");
    const buyer = await makeBuyer("kb");
    const t = await createTicket(page, buyer, { category: "order", subject: "How do I confirm delivery?", assigneeId: me.id });

    await openTicket(page, t.id);
    const kb = page.getByTestId("ticket-kb");
    await page.getByTestId("ticket-kb-search").fill("zzqq-no-article-matches");
    await kb.getByRole("button", { name: "Search" }).click();
    await expect(page.getByTestId("ticket-kb-empty")).toBeVisible();
    await page.getByTestId("ticket-kb-search").fill("confirm delivery");
    await kb.getByRole("button", { name: "Search" }).click();
    const list = page.getByTestId("ticket-kb-list");
    await expect(list).toBeVisible();
    // A11Y-6: below md the article title link's hit area is at least 44 px tall. Since UX-M6-7 (94d8566) the link
    // itself is that hit area (a block of min-h-11, no ::after box any more), so its own box is measured.
    if ((page.viewportSize()?.width ?? 1280) < 768) {
      const hit = await list
        .locator("[data-kb-article] :is(h2, h3, h4) a")
        .first()
        .evaluate((a) => a.getBoundingClientRect().height);
      expect(hit).toBeGreaterThanOrEqual(44);
    }
    const insert = list.getByRole("button", { name: /^Insert link to ".+" into the reply$/ }).first();
    const label = (await insert.getAttribute("aria-label"))!;
    const title = /^Insert link to "(.+)" into the reply$/.exec(label)![1]!;
    await insert.click();
    const body = page.getByTestId("composer-body");
    await expect(body).toHaveValue(new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}: https?://[^ ]+/help/[a-z0-9-]+$`));

    // Canned response appended below the link; drafts are never offered.
    await page.getByTestId("composer-canned").click();
    const canned = page.getByTestId("canned-dialog");
    await expect(canned).toContainText("Delivery auto-confirmation");
    await expect(canned).not.toContainText("Settlement status update"); // seed draft
    await expectNoAxeViolations(page, '[role="dialog"]');
    await canned
      .getByRole("listitem")
      .filter({ hasText: "Delivery auto-confirmation" })
      .getByRole("button", { name: "Use in Reply" })
      .click();
    await expect(canned).toHaveCount(0);
    await expect(body).toHaveValue(/\/help\/[a-z0-9-]+\n\nIf the buyer does not confirm delivery, the order is confirmed automatically 7 days/);
    // Search with no match.
    await page.getByTestId("composer-canned").click();
    await canned.getByRole("searchbox", { name: "Search replies" }).fill("zzqq-nothing");
    await canned.getByRole("button", { name: "Search" }).click();
    await expect(page.getByTestId("canned-empty")).toHaveText("No suggested replies match this search.");
    await page.getByRole("dialog", { name: "Insert a suggested reply" }).getByRole("button", { name: "Cancel" }).click();

    await page.getByTestId("composer-send").click();
    await expect(toast(page, "Reply sent")).toBeVisible();
    await expect(page.getByTestId("ticket-thread")).toContainText("/help/");
    await expectNoHorizontalOverflow(page);
  });
});

test.describe("@WF-079 ticket detail accessibility", () => {
  test("@WF-079 the working ticket page (composer, KB panel, properties) has no axe violations", async ({ page }) => {
    qaWidthsOnly();
    const me = await staffSession(page, ["support"], "a11y");
    const buyer = await makeBuyer("a11y");
    const t = await createTicket(page, buyer, { assigneeId: me.id });
    await openTicket(page, t.id);
    await expect(page.getByTestId("ticket-composer")).toBeVisible();
    // The reply box is reachable by its visible label (FormField "Reply").
    await expect(page.getByRole("textbox", { name: /^Reply/ })).toBeVisible();
    await expectNoAxeViolations(page);
    await page.getByTestId("composer-mode-note").click();
    await expect(page.getByRole("textbox", { name: /^Internal note/ })).toBeVisible();
    await expectNoAxeViolations(page);
  });
});

test.describe("@WF-079 ticket detail states", () => {
  test("@WF-079 loading, load error with Try Again, session expired, not found (spec 10)", async ({ page }) => {
    qaWidthsOnly();
    await staffSession(page, ["support"], "states");
    const buyer = await makeBuyer("states");
    const t = await createTicket(page, buyer);
    const url = `**/api/v1/support/tickets/${t.id}`;

    // Loading: the TKT-04 call is held until we release it.
    let release: () => void = () => undefined;
    const held = new Promise<void>((r) => (release = r));
    await page.route(url, async (route) => {
      await held;
      await route.continue();
    });
    await page.goto(`/support/tickets/${t.id}`);
    await expect(page.getByTestId("page-loading")).toBeVisible();
    release();
    await expect(detail(page)).toBeVisible();
    await page.unroute(url);

    // Error: 500 → retryable error state; Try Again recovers.
    let fail = true;
    await page.route(url, (route) =>
      fail
        ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "INTERNAL_ERROR", message: "x", requestId: "req-qa-500" } }) })
        : route.continue(),
    );
    await page.goto(`/support/tickets/${t.id}`);
    await expect(page.getByTestId("load-error")).toBeVisible();
    await expect(page.getByTestId("load-error")).toContainText("We couldn't load this ticket");
    await expectNoAxeViolations(page);
    fail = false;
    await page.getByTestId("load-error").getByRole("button", { name: /Try Again/i }).click();
    await expect(detail(page)).toBeVisible();
    await page.unroute(url);

    // Not found: a well-formed id that does not exist → not-found with a way back.
    await page.goto("/support/tickets/TKT-99999999");
    await expect(page.getByTestId("not-found")).toBeVisible();
    await expect(page.getByTestId("not-found-exit")).toHaveAttribute("href", "/support/tickets");
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    // Session expired: 401 → the screen shows the spec 10 session-expired state (Sign In Again with next), and the
    // console (StaffIdleTimeout, SESSION_EXPIRED_EVENT) signs out and opens /support/sign-in?next=…&reason=timeout,
    // as on every staff screen (spec 06 §1; WF-059, WF-068). The console's sign-out call is held so the in-screen
    // state is checked before that redirect replaces the page (otherwise the two race), then released.
    let releaseSignOut: () => void = () => undefined;
    const signOutHeld = new Promise<void>((r) => (releaseSignOut = r));
    await page.route("**/api/auth/sign-out", async (route) => {
      await signOutHeld;
      await route.continue();
    });
    await page.route(url, (route) =>
      route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAUTHENTICATED", message: "x" } }) }),
    );
    await page.goto(`/support/tickets/${t.id}`);
    const expired = page.getByTestId("session-expired");
    await expect(expired).toBeVisible();
    await expect(expired).toContainText("Your session has ended");
    await expect(expired.getByRole("link", { name: "Sign In Again" })).toHaveAttribute(
      "href",
      new RegExp(`^/support/sign-in\\?next=%2Fsupport%2Ftickets%2F${t.id}&reason=timeout$`),
    );
    await expect(page).toHaveURL(new RegExp(`/support/tickets/${t.id}$`));
    releaseSignOut();
    await expect(page).toHaveURL(new RegExp(`/support/sign-in\\?next=%2Fsupport%2Ftickets%2F${t.id}&reason=timeout$`));
    await page.unroute(url);
    await page.unroute("**/api/auth/sign-out");
  });

  test("@WF-079 seeded tickets: breached SLA with late first response, merged duplicate, internal channel (seed)", async ({
    page,
  }) => {
    wideOnly("read-only seed checks, one width");
    await staffSession(page, ["support"], "seed");
    // TKT-8823: first response late, resolution breached.
    await openTicket(page, "TKT-8823");
    const sla = page.getByTestId("ticket-sla");
    await expect(sla.getByTestId("sla-indicator")).toHaveAttribute("data-sla-state", "breached");
    await expect(sla).toContainText("(late)");
    // TKT-8827 merged into TKT-8612.
    await openTicket(page, "TKT-8827");
    await expect(page.getByTestId("ticket-merged-into")).toHaveText("TKT-8612");
    await expect(page.getByTestId("ticket-resolution")).toContainText("Resolved: Duplicate");
    // TKT-8829 internal channel, staff requester.
    await openTicket(page, "TKT-8829");
    await expect(page.getByText("via Internal")).toBeVisible();
    await expect(page.getByTestId("ticket-requester")).toContainText("Staff");
    // TKT-8822 internal note is shown to staff as internal.
    const msgs = (await (await page.request.get("/api/v1/support/tickets/TKT-8822/messages")).json()) as {
      items: { body: string; internal: boolean }[];
    };
    expect(msgs.items.some((m) => m.internal && m.body.startsWith("Internal: never share bank details"))).toBe(true);
  });
});
