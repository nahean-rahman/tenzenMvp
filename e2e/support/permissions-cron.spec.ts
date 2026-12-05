// Support Console permission boundaries (spec 12 "Support tickets"; ROLES_AND_PERMISSIONS; scope §3 D14 fixes) and
// CRON-07 `ticket-sla` (BR-TKT-03 stamps, BR-TKT-05 auto-close; ADR-011 item 8) through the controllable job clock
// (`now`, test env only) — T5-22.
// - Moderator works `product_listing` tickets only, Verification `verification` only; anything else is 404 (not 403,
//   nothing leaks). Work roles reply and change category (support.tickets.work) but never assign / merge / reopen /
//   change priority (support.tickets.manage). Finance / Operations / Disputes see the queue but not the dashboard,
//   lookup or create. Buyers, suppliers and guests never reach the console or its API.
// - CRON-07 is Bearer CRON_SECRET only; it stamps at-risk / breached / first-response-breached once (system event +
//   audit row each) and auto-closes Resolved tickets after 5 days without a reply.
import { randomUUID } from "node:crypto";
import { expect, test, type Browser } from "@playwright/test";
import type { StaffRole } from "@tenzen/shared";
import { DEV_ONLY_CRON_SECRET } from "../../apps/web/src/env";
import { createUser, isolateClient } from "../auth/helpers";
import { NEEDS_DB, NEEDS_STAFF_FIXTURE, REMOTE, STAFF_FIXTURE_AVAILABLE } from "../remote";
import { releaseStaffFixtures } from "../auth/staff-api";
import { BUYER_OWNER, signIn } from "../shell/helpers";
import {
  apiWrite,
  createTicket,
  db,
  getTicket,
  makeBuyer,
  shiftSla,
  staffSession,
  ticketAudit,
  wideOnly,
} from "./fixtures";

// T6-17: TSUP-04 removes this worker's staff fixture namespaces (no-op without the test-support API).
test.afterAll(async () => releaseStaffFixtures());

test.beforeEach(() => {
  test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);
  wideOnly();
});

const DENIED = { name: "You don't have access" } as const;

/** A ticket in `category`, created by a separate Support session (the scoped roles can't create). */
async function seedTicket(category: string, browser: Browser) {
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  const agent = await staffSession(p, ["support"], `perm-${category}`);
  const buyer = await makeBuyer(`perm-${category}`);
  const t = await createTicket(p, buyer, { category, assigneeId: agent.id });
  await ctx.close();
  return t;
}

test.describe("@WF-077 @WF-078 @WF-079 @WF-080 support console permission boundaries", () => {
  test("@WF-078 @WF-079 moderator: product listing tickets only; works them but cannot manage (TKT-02…12)", async ({
    page,
    browser,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const mine = await seedTicket("product_listing", browser);
    const other = await seedTicket("payment_settlement", browser);
    await staffSession(page, ["moderator"], "perm-mod");

    // Dashboard: denied (no support.dashboard.view) with a way to the queue.
    await page.goto("/support");
    await expect(page.getByTestId("page-permission-denied")).toBeVisible();
    expect((await page.request.get("/api/v1/support/dashboard")).status()).toBe(403);

    // TKT-02: only product listing rows; no bulk, no New Ticket.
    const list = (await (await page.request.get("/api/v1/support/tickets?limit=100")).json()) as {
      items: { id: string; category: string }[];
    };
    expect(list.items.length).toBeGreaterThan(0);
    expect(new Set(list.items.map((t) => t.category))).toEqual(new Set(["product_listing"]));
    expect(list.items.map((t) => t.id)).toContain(mine.id);
    await page.goto("/support/tickets");
    await expect(page.getByTestId("support-tickets")).toBeVisible();
    await expect(page.getByTestId("tickets-new")).toHaveCount(0);
    await expect(page.getByRole("checkbox", { name: "Select all rows" })).toHaveCount(0);

    // Outside the category: 404 on the API and the not-found state (nothing leaks).
    expect((await page.request.get(`/api/v1/support/tickets/${other.id}`)).status()).toBe(404);
    expect((await page.request.get("/api/v1/support/tickets/TKT-8822")).status()).toBe(404);
    await page.goto(`/support/tickets/${other.id}`);
    await expect(page.getByTestId("not-found")).toBeVisible();
    await expect(page.getByText(other.subject)).toHaveCount(0);
    expect((await apiWrite(page, "POST", `/api/v1/support/tickets/${other.id}/messages`, { body: "x", internal: false })).status()).toBe(404);

    // Inside the category: reply and internal note, no manage actions in the UI.
    await page.goto(`/support/tickets/${mine.id}`);
    await expect(page.getByTestId("ticket-composer")).toBeVisible();
    for (const a of ["ticket-assign", "ticket-merge", "ticket-close", "ticket-reopen"]) await expect(page.getByTestId(a)).toHaveCount(0);
    const reply = await apiWrite(page, "POST", `/api/v1/support/tickets/${mine.id}/messages`, { body: "Checking the listing now (fictional).", internal: false });
    expect(reply.status()).toBe(201);

    // Manage keys are refused on the server.
    const me = await db.user.findFirstOrThrow({ where: { name: { startsWith: "QA perm-mod" } }, select: { id: true } });
    expect((await apiWrite(page, "POST", `/api/v1/support/tickets/${mine.id}/assign`, { assigneeId: me.id })).status()).toBe(403);
    expect((await apiWrite(page, "POST", `/api/v1/support/tickets/${mine.id}/merge`, { targetTicketId: "TKT-8831" })).status()).toBe(403);
    expect((await apiWrite(page, "POST", `/api/v1/support/tickets/${mine.id}/status`, { to: "closed" })).status()).toBe(403);
    expect((await apiWrite(page, "POST", "/api/v1/support/tickets/bulk", { ticketIds: [mine.id], action: "close" })).status()).toBe(403);
    const t = await getTicket(page, mine.id);
    expect((await apiWrite(page, "PATCH", `/api/v1/support/tickets/${mine.id}`, { version: t.version, priority: "urgent" })).status()).toBe(403);
    // Category is a work field (scope §3 D14): allowed for the moderator on a ticket in scope.
    const cat = await apiWrite(page, "PATCH", `/api/v1/support/tickets/${mine.id}`, { version: t.version, category: "product_listing" });
    expect(cat.status(), await cat.text()).toBe(200);

    // Escalations: a moderator is not an escalation team.
    const esc = (await (await page.request.get("/api/v1/support/escalations")).json()) as { items: unknown[] };
    expect(esc.items).toEqual([]);
    // Lookup and create: Super Admin and Support only.
    expect((await page.request.get("/api/v1/support/lookup?q=ORD-24018")).status()).toBe(403);
    await page.goto("/support/tickets/new");
    await expect(page.getByTestId("page-permission-denied")).toBeVisible();
    await page.goto("/support/search");
    await expect(page.getByTestId("page-permission-denied")).toBeVisible();
  });

  test("@WF-079 a work-only role can change the category from the Properties panel (TKT-05: category = support.tickets.work)", async ({
    page,
    browser,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const mine = await seedTicket("verification", browser);
    await staffSession(page, ["verification"], "perm-ver-cat");
    await page.goto(`/support/tickets/${mine.id}`);
    const props = page.getByTestId("ticket-properties");
    await expect(props.getByRole("combobox", { name: /^Category/ })).toBeVisible();
    await expect(props.getByRole("combobox", { name: /^Priority/ })).toHaveCount(0);
  });

  test("@WF-078 @WF-079 verification: verification tickets only (seed TKT-8745 visible, TKT-8822 not)", async ({
    page,
    browser,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    // This run's own fixtures, tagged with a unique token so the assertions below never depend on what other specs
    // (e.g. the M5 permission matrix, TKT-16) leave in the shared test DB: one out-of-category ticket never escalated,
    // and one out-of-category ticket escalated to the Verification team (scope §7: staff also read tickets escalated
    // to their team; `supportScopeWhere` / `ticketReadVia`).
    const tag = `permver${randomUUID().slice(0, 8)}`;
    const ctx = await browser.newContext();
    const sp = await ctx.newPage();
    const agent = await staffSession(sp, ["support"], "perm-ver-seed");
    const requester = await makeBuyer("perm-ver-seed");
    const hidden = await createTicket(sp, requester, { category: "payment_settlement", subject: `${tag} not escalated`, assigneeId: agent.id });
    const escalated = await createTicket(sp, requester, { category: "payment_settlement", subject: `${tag} escalated`, assigneeId: agent.id });
    const esc = await apiWrite(sp, "POST", `/api/v1/support/tickets/${escalated.id}/escalate`, {
      targetTeam: "verification",
      reason: "Needs the verification team (fictional).",
    });
    expect(esc.status(), await esc.text()).toBe(201);
    await ctx.close();

    await staffSession(page, ["verification"], "perm-ver");
    expect((await page.request.get("/api/v1/support/tickets/TKT-8745")).status()).toBe(200);
    expect((await page.request.get("/api/v1/support/tickets/TKT-8822")).status()).toBe(404);
    expect((await page.request.get("/api/v1/support/tickets/TKT-8831")).status()).toBe(404);
    // Out of category and never escalated: 404 on detail and absent from the list (searched by this run's token);
    // the escalated one is readable, which is the only way out-of-category rows enter Verification's queue.
    expect((await page.request.get(`/api/v1/support/tickets/${hidden.id}`)).status()).toBe(404);
    expect((await page.request.get(`/api/v1/support/tickets/${escalated.id}`)).status()).toBe(200);
    const mine = (await (await page.request.get(`/api/v1/support/tickets?limit=100&q=${tag}`)).json()) as {
      items: { id: string }[];
    };
    expect(mine.items.map((t) => t.id)).toEqual([escalated.id]);
    // The list and the detail share one scope: seed TKT-8745 (readable above) is in Verification's queue too, found by
    // its id so the check never depends on how many newer tickets other specs put ahead of it on page 1. Its stored
    // category is the legacy display form "Verification", so this also pins that the list scope normalises the stored
    // category the way the detail's `can()` and the DTO's `ticketCategoryOf` do.
    const seedRow = (await (await page.request.get("/api/v1/support/tickets?limit=100&q=TKT-8745")).json()) as {
      items: { id: string; category: string }[];
    };
    expect(seedRow.items.map((t) => [t.id, t.category])).toEqual([["TKT-8745", "verification"]]);

    // The whole queue: every row is a verification ticket or one escalated to the Verification team; any other
    // category without such an escalation is a scope leak. Seed TKT-8822 / TKT-8831 never appear.
    const list = (await (await page.request.get("/api/v1/support/tickets?limit=100")).json()) as {
      items: { id: string; category: string }[];
    };
    // In M5 this held only when another test's fixture `verification` ticket happened to be created first
    // (order-dependent); seed TKT-8745 itself was never listed. With TKT-8745 listed it holds in any order.
    expect(list.items.some((t) => t.category === "verification")).toBe(true);
    const ids = list.items.map((t) => t.id);
    expect(ids).not.toContain("TKT-8822");
    expect(ids).not.toContain("TKT-8831");
    const others = list.items.filter((t) => t.category !== "verification").map((t) => t.id);
    const escalatedToVerification = await db.ticket.findMany({
      where: { publicId: { in: others }, escalations: { some: { targetTeam: "verification" } } },
      select: { publicId: true },
    });
    expect(new Set(escalatedToVerification.map((t) => t.publicId))).toEqual(new Set(others));
    await page.goto("/support/tickets/TKT-8745");
    await expect(page.getByTestId("support-ticket-detail")).toHaveAttribute("data-ticket", "TKT-8745");
  });

  for (const role of ["finance", "operations", "disputes"] as StaffRole[]) {
    test(`@WF-077 @WF-078 ${role}: the whole queue, but no dashboard, lookup, create, assign or SLA page`, async ({ page }) => {
      test.skip(REMOTE, NEEDS_DB);
      await staffSession(page, [role], `perm-${role}`);
      expect((await page.request.get("/api/v1/support/tickets?limit=5")).status()).toBe(200);
      expect((await page.request.get("/api/v1/support/tickets/TKT-8822")).status()).toBe(200);
      await page.goto("/support/tickets");
      await expect(page.getByTestId("support-tickets")).toBeVisible();
      await expect(page.getByTestId("tickets-new")).toHaveCount(0);
      for (const path of ["/support", "/support/tickets/new", "/support/search", "/support/sla", "/support/settings"]) {
        await page.goto(path);
        await expect(page.getByTestId("page-permission-denied"), path).toBeVisible();
      }
      expect((await page.request.get("/api/v1/support/dashboard")).status()).toBe(403);
      expect((await page.request.get("/api/v1/support/lookup?q=BUY-2001")).status()).toBe(403);
      const buyer = await createUser({ tag: `qac-perm-${role}`, buyerCompany: true });
      const create = await apiWrite(page, "POST", "/api/v1/support/tickets", {
        requesterUserId: buyer.id,
        channel: "email",
        category: "other",
        subject: "Not allowed",
        description: "This role cannot create tickets (fictional).",
      });
      expect(create.status()).toBe(403);
      expect((await apiWrite(page, "POST", "/api/v1/support/tickets/TKT-8824/assign", { assigneeId: buyer.id })).status()).toBe(403);
      expect((await apiWrite(page, "POST", "/api/v1/support/tickets/TKT-8831/reopen", {})).status()).toBe(403);
      // Every staff role reads the knowledge base.
      await page.goto("/support/kb");
      await expect(page.getByTestId("support-kb")).toBeVisible();
    });
  }

  test("@WF-079 Support sees an escalation to another team but is not offered Close (TKT-16 is target team only)", async ({
    page,
  }) => {
    const me = await staffSession(page, ["support"], "perm-esc");
    const buyer = await makeBuyer("perm-esc");
    const t = await createTicket(page, buyer, { assigneeId: me.id });
    const e = await apiWrite(page, "POST", `/api/v1/support/tickets/${t.id}/escalate`, { targetTeam: "disputes", reason: "Buyer wants to dispute (fictional)." });
    expect(e.status(), await e.text()).toBe(201);
    const escId = ((await e.json()) as { id: string }).id;
    expect((await apiWrite(page, "POST", `/api/v1/support/escalations/${escId}/close`, { note: "Done here" })).status()).toBe(403);
    await page.goto(`/support/tickets/${t.id}`);
    await expect(page.getByTestId("ticket-escalations")).toContainText("To Disputes");
    await expect(page.getByTestId(`ticket-escalation-close-${escId}`)).toHaveCount(0);
  });

  test("@WF-077 @WF-078 buyers, suppliers and guests never reach the console or its API", async ({ page }) => {
    await isolateClient(page);
    // Guest: sign-in with next.
    await page.goto("/support/tickets");
    await expect(page).toHaveURL(/\/support\/sign-in\?.*next=%2Fsupport%2Ftickets/);
    expect((await page.request.get("/api/v1/support/tickets")).status()).toBe(401);
    // Buyer owner.
    await signIn(page, BUYER_OWNER);
    await page.goto("/support");
    await expect(page.getByRole("heading", DENIED)).toBeVisible();
    await page.goto("/support/tickets/TKT-8822");
    await expect(page.getByRole("heading", DENIED)).toBeVisible();
    await expect(page.getByText("Bank asks for a beneficiary confirmation")).toHaveCount(0);
    expect((await page.request.get("/api/v1/support/tickets/TKT-8822")).status()).toBe(403);
    expect((await page.request.get("/api/v1/support/tickets/TKT-8822/messages")).status()).toBe(403);
  });
});

test.describe("@WF-077 @WF-078 CRON-07 ticket SLA job", () => {
  const auth = { authorization: `Bearer ${process.env.CRON_SECRET || DEV_ONLY_CRON_SECRET}` };

  test("@WF-078 CRON-07 is Bearer-only; stamps at risk / breached / first response once; auto-closes after 5 days", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const me = await staffSession(page, ["support"], "cron");
    // A staff session is not a cron credential.
    expect((await page.request.get("/api/cron/ticket-sla")).status()).toBe(401);
    expect((await page.request.get("/api/cron/ticket-sla", { headers: { authorization: "Bearer wrong" } })).status()).toBe(401);

    const buyer = await makeBuyer("cron");
    const atRisk = await createTicket(page, buyer, { priority: "urgent", category: "technical_issue", assigneeId: me.id });
    const breached = await createTicket(page, buyer, { priority: "urgent", category: "technical_issue", assigneeId: me.id });
    const noReply = await createTicket(page, buyer, { priority: "urgent", category: "technical_issue" });
    const oldResolved = await createTicket(page, buyer, { category: "technical_issue", assigneeId: me.id });
    const newResolved = await createTicket(page, buyer, { category: "technical_issue", assigneeId: me.id });
    await shiftSla(atRisk.id, "at_risk");
    await shiftSla(breached.id, "breached");
    // Open, never answered, first response due an hour ago.
    await db.ticket.update({
      where: { publicId: noReply.id },
      data: { createdAt: new Date(Date.now() - 2 * 3_600_000), firstResponseDue: new Date(Date.now() - 3_600_000) },
    });
    for (const t of [oldResolved, newResolved]) {
      const r = await apiWrite(page, "POST", `/api/v1/support/tickets/${t.id}/status`, {
        to: "resolved",
        resolutionType: "answered",
        resolutionSummary: "Answered (fictional).",
      });
      expect(r.status(), await r.text()).toBe(200);
    }
    await db.ticket.update({ where: { publicId: oldResolved.id }, data: { resolvedAt: new Date(Date.now() - 6 * 86_400_000) } });
    await db.ticket.update({ where: { publicId: newResolved.id }, data: { resolvedAt: new Date(Date.now() - 4 * 86_400_000) } });

    const at = new Date().toISOString();
    const run = await page.request.get(`/api/cron/ticket-sla?now=${encodeURIComponent(at)}`, { headers: auth });
    expect(run.status(), await run.text()).toBe(200);
    const body = (await run.json()) as { job: string; affectedIds: string[] };
    expect(body.job).toBe("ticket-sla");
    expect(body.affectedIds).toEqual(expect.arrayContaining([atRisk.id, breached.id, noReply.id, oldResolved.id]));
    expect(body.affectedIds).not.toContain(newResolved.id);

    const row = (id: string) => db.ticket.findUniqueOrThrow({ where: { publicId: id } });
    expect((await row(atRisk.id)).slaAtRiskAt).not.toBeNull();
    expect((await row(atRisk.id)).slaBreachedAt).toBeNull();
    expect((await row(breached.id)).slaBreachedAt).not.toBeNull();
    expect((await row(noReply.id)).firstResponseBreached).toBe(true);
    expect((await row(oldResolved.id)).status).toBe("closed");
    expect((await row(newResolved.id)).status).toBe("resolved");
    expect(await ticketAudit(atRisk.id)).toContain("ticket.sla_at_risk");
    expect(await ticketAudit(breached.id)).toContain("ticket.sla_breached");
    expect(await ticketAudit(noReply.id)).toContain("ticket.first_response_breached");
    const kinds = async (id: string) =>
      (await getTicket(page, id)).timeline.filter((e) => e.kind.startsWith("sla") || e.kind === "first_response_breached");
    expect((await kinds(breached.id)).map((e) => [e.kind, e.visibility])).toEqual([["sla_breached", "staff"]]);

    // Idempotent: a second run stamps nothing new on these tickets.
    const before = (await ticketAudit(breached.id)).length + (await ticketAudit(atRisk.id)).length + (await ticketAudit(oldResolved.id)).length;
    const again = await page.request.get(`/api/cron/ticket-sla?now=${encodeURIComponent(new Date().toISOString())}`, { headers: auth });
    expect(again.status()).toBe(200);
    const after = (await ticketAudit(breached.id)).length + (await ticketAudit(atRisk.id)).length + (await ticketAudit(oldResolved.id)).length;
    expect(after).toBe(before);

    // The detail shows the auto-closed ticket closed and read-only; the breached one breached.
    await page.goto(`/support/tickets/${oldResolved.id}`);
    await expect(page.getByTestId("support-ticket-detail")).toHaveAttribute("data-status", "closed");
    await page.goto(`/support/tickets/${breached.id}`);
    await expect(page.getByTestId("ticket-sla").getByTestId("sla-indicator")).toHaveAttribute("data-sla-state", "breached");
  });
});
