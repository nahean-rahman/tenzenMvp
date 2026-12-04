// WF-081 SLA Dashboard & Escalation Rules `/support/sla` (SLA-01, SLA-02, SLA-04…07; FF_SLA_ESCALATION_RULES, D-10),
// WF-082 Knowledge Base `/support/kb` (KB-01, KB-02), WF-083 KB Editor & Suggested Replies `/support/kb/new`,
// `/support/kb/:article` (KB-03…06, KB-08…11; FF_KB_EDITOR, D-10) and WF-084 Support Settings & Team
// `/support/settings` (SSET-01…04; FF_SUPPORT_SETTINGS, D-10) — T5-22. The D-10 flags are on outside production.
// Each journey writes its own article / reply / agent; seeded rows are read only. Runs at 375, 768 and 1280.
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { createUser } from "../auth/helpers";
import { NEEDS_DB, NEEDS_STAFF_FIXTURE, REMOTE, STAFF_FIXTURE_AVAILABLE } from "../remote";
import { releaseStaffFixtures } from "../auth/staff-api";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "../design-system/helpers";
import { apiWrite, db, qaWidthsOnly, staffSession, toast, wideOnly } from "./fixtures";

// T6-17: TSUP-04 removes this worker's staff fixture namespaces (no-op without the test-support API).
test.afterAll(async () => releaseStaffFixtures());

test.beforeEach(() => {
  test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);
});

test.describe("@WF-081 SLA dashboard and escalation rules", () => {
  test("@WF-081 super admin: performance, read-only BR-TKT-02 targets (Medium = 3 business days) and the rules list", async ({
    page,
  }) => {
    qaWidthsOnly();
    await staffSession(page, ["super_admin"], "sla-sa");
    await page.goto("/support/sla");
    const screen = page.getByTestId("support-sla");
    await expect(screen.getByRole("heading", { level: 1, name: "SLA Dashboard & Escalations" })).toBeVisible();
    await expect(page.getByTestId("sla-dashboard")).toBeVisible();
    await expect(page.getByRole("list", { name: "SLA performance" })).toContainText("Breached now");
    const targets = page.getByTestId("sla-targets");
    await expect(targets).toContainText("3 business days"); // Medium (BR-TKT-02; the wireframe's 48 h is rejected BR-TKT-14)
    await expect(targets).toContainText("5 business days"); // Low
    await expect(targets).toContainText("8 hours"); // Urgent resolution
    await expect(targets).toContainText("1 hour"); // Urgent first response
    await expect(targets).toContainText("24 hours"); // High resolution, Low first response as BR-TKT-02 states them (UX-9)
    await expect(targets).not.toContainText("1 day");
    await expect(targets).not.toContainText("48 hours");
    await expect(targets).toContainText("can't be edited here");
    await expect(page.getByRole("button", { name: /Edit Targets/i })).toHaveCount(0);
    await expect(page.getByTestId("sla-rules")).toBeVisible();
    await expect(page.getByTestId("rules-list")).toContainText("Escalate breached payment tickets to Finance");
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
    // SLA-03 stays absent: the targets are approved and fixed.
    const put = await apiWrite(page, "PUT", "/api/v1/support/sla/policies", { items: [] });
    expect([404, 405]).toContain(put.status());
  });

  test("@WF-081 support agent sees performance and targets but not the rules (SLA-04 403)", async ({ page }) => {
    wideOnly();
    await staffSession(page, ["support"], "sla-sup");
    await page.goto("/support/sla");
    await expect(page.getByTestId("sla-dashboard")).toBeVisible();
    await expect(page.getByTestId("sla-targets")).toBeVisible();
    await expect(page.getByTestId("sla-rules")).toHaveCount(0);
    expect((await page.request.get("/api/v1/support/sla/escalation-rules")).status()).toBe(403);
    expect((await page.request.get("/api/v1/support/sla/dashboard?days=30")).status()).toBe(200);
  });
});

test.describe("@WF-082 knowledge base", () => {
  test("@WF-082 any staff role browses and searches articles read-only; no editor without support.kb.manage", async ({
    page,
  }) => {
    qaWidthsOnly();
    await staffSession(page, ["moderator"], "kb-mod");
    await page.goto("/support/kb");
    const kb = page.getByTestId("support-kb");
    await expect(kb.getByRole("heading", { level: 1, name: "Knowledge Base" })).toBeVisible();
    await expect(page.getByTestId("kb-table")).toBeVisible();
    await expect(page.getByTestId("kb-new")).toHaveCount(0);
    await expect(kb.getByRole("tab", { name: "Suggested Replies" })).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    await page.getByTestId("kb-search").fill("zzqq-no-such-article");
    await kb.getByRole("button", { name: "Search" }).click();
    await expect(page.getByTestId("kb-empty")).toContainText("No articles match");
    await page.getByTestId("kb-search").fill("delivery");
    await kb.getByRole("button", { name: "Search" }).click();
    const link = page.locator('[data-testid^="kb-link-"]:visible').first();
    await expect(link).toBeVisible();
    await link.click();
    await expect(page.getByTestId("kb-article-view")).toBeVisible();
    await expect(page.getByTestId("kb-editor")).toHaveCount(0);

    // KB-03 is refused for the role; the editor route shows the denial.
    const create = await apiWrite(page, "POST", "/api/v1/support/kb/articles", {
      title: "Not allowed",
      category: "General",
      body: "<p>Should not be created.</p>",
      tags: [],
    });
    expect(create.status()).toBe(403);
    await page.goto("/support/kb/new");
    await expect(page.getByTestId("page-permission-denied")).toBeVisible();
  });
});

test.describe("@WF-083 KB editor and suggested replies", () => {
  test("@WF-083 write a draft, publish it to the Help Center, then archive it (KB-03…06)", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    qaWidthsOnly();
    await staffSession(page, ["support"], "kb-edit");
    const title = `QA article ${randomUUID().slice(0, 6)} on sample shipping`;
    await page.goto("/support/kb");
    await page.getByTestId("kb-new").click();
    await expect(page).toHaveURL(/\/support\/kb\/new$/);
    const editor = page.getByTestId("kb-editor");
    await expect(editor).toHaveAttribute("data-article", "new");

    await page.getByTestId("kb-save").click();
    await expect(editor.getByText("Write a title (at least 3 characters).")).toBeVisible();
    await expect(editor.getByText("Enter a category (at least 2 characters).")).toBeVisible();
    await expect(editor.getByText("Write the article (at least 10 characters).")).toBeVisible();
    await page.getByTestId("kb-slug").fill("Bad Slug!");
    await page.getByTestId("kb-save").click();
    await expect(editor.getByText(/Use lowercase letters, numbers and single hyphens/)).toBeVisible();
    await page.getByTestId("kb-slug").fill("");

    await page.getByTestId("kb-title").fill(title);
    await page.getByTestId("kb-category").fill("Shipping & Delivery");
    await page.getByTestId("kb-tags").fill("samples, shipping");
    await editor.locator('[contenteditable="true"]').fill("Samples ship by courier within 5 working days of payment (fictional).");
    await page.getByTestId("kb-save").click();
    await expect(toast(page, "Draft created")).toBeVisible();
    await expect(page).toHaveURL(/\/support\/kb\/[0-9a-f-]{36}$/);
    const id = page.url().split("/").pop()!;
    await expect(editor).toHaveAttribute("data-article", id);
    let row = await db.kbArticle.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe("draft");
    // A draft is never public.
    expect((await page.request.get(`/help/${row.slug}`)).status()).toBe(404);
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    await page.getByTestId("kb-publish").click();
    await expect(toast(page, "Article published")).toBeVisible();
    row = await db.kbArticle.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe("published");
    await expect(page.getByTestId("kb-preview")).toHaveAttribute("href", `/help/${row.slug}`);
    const pub = await page.request.get(`/help/${row.slug}`);
    expect(pub.status()).toBe(200);
    expect(await pub.text()).toContain(title);

    await page.getByTestId("kb-archive").click();
    await page.getByRole("button", { name: "Archive Article" }).click();
    await expect(toast(page, "Article archived")).toBeVisible();
    expect((await db.kbArticle.findUniqueOrThrow({ where: { id } })).status).toBe("archived");
    expect((await page.request.get(`/help/${row.slug}`)).status()).toBe(404);
    const audit = await db.auditLog.findMany({ where: { entityId: id }, select: { action: true } });
    expect(audit.map((a) => a.action)).toEqual(
      expect.arrayContaining(["kb_article.created", "kb_article.published", "kb_article.archived"]),
    );
  });

  test("@WF-083 suggested replies: create, edit, delete (KB-08…11)", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    qaWidthsOnly();
    await staffSession(page, ["support"], "canned");
    const title = `QA reply ${randomUUID().slice(0, 6)}`;
    await page.goto("/support/kb?tab=replies");
    const panel = page.getByTestId("canned-panel");
    await expect(panel).toBeVisible();
    await expect(page.getByTestId("canned-list")).toContainText("Delivery auto-confirmation");

    await page.getByTestId("canned-new").click();
    await page.getByTestId("canned-save").click();
    await expect(page.getByTestId("canned-form").getByRole("alert").first()).toBeVisible();
    await page.getByTestId("canned-title").fill(title);
    await page.getByTestId("canned-body").fill("Thank you, we have forwarded your sample request to the supplier (fictional).");
    await page.getByTestId("canned-save").click();
    await expect(toast(page, `Suggested reply "${title}" saved`)).toBeVisible();
    await expect(page.getByTestId("canned-list")).toContainText(title);
    const c = await db.cannedResponse.findFirstOrThrow({ where: { title } });
    expect(c.status).toBe("published");
    await expectNoHorizontalOverflow(page);

    await page.getByTestId(`canned-edit-${c.id}`).click();
    await page.getByTestId("canned-title").fill(`${title} v2`);
    await page.getByTestId("canned-save").click();
    await expect(toast(page, `Suggested reply "${title} v2" saved`)).toBeVisible();

    await page.getByTestId(`canned-delete-${c.id}`).click();
    await page.getByRole("button", { name: "Delete Reply" }).click();
    await expect(toast(page, "Suggested reply deleted")).toBeVisible();
    await expect(page.getByTestId("canned-list")).not.toContainText(`${title} v2`);
  });
});

test.describe("@WF-084 support settings and team", () => {
  test("@WF-084 super admin sees team and hours and edits an agent's max load with validation (SSET-01, SSET-03)", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    qaWidthsOnly();
    await staffSession(page, ["super_admin"], "settings");
    const agentName = `QA Agent ${randomUUID().slice(0, 6)} (fictional)`;
    const agent = await createUser({ tag: "qac-agent", name: agentName, staffRoles: ["support"] });

    await page.goto("/support/settings");
    const screen = page.getByTestId("support-settings");
    await expect(screen.getByRole("heading", { level: 1, name: "Support Settings & Team" })).toBeVisible();
    await expect(page.getByTestId("settings-team")).toContainText(agentName);
    await expect(page.getByTestId("settings-hours-text")).toBeVisible();
    await expect(page.getByTestId("settings-invite")).toHaveAttribute("href", "/admin/users");
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    await page.getByTestId(`agent-edit-${agent.id}`).filter({ visible: true }).click();
    await page.getByTestId("agent-max-load").fill("0");
    await page.getByTestId("agent-save").click();
    await expect(page.getByTestId("agent-form").getByText("Enter a whole number from 1 to 500, or leave it empty for no limit.")).toBeVisible();
    await page.getByTestId("agent-max-load").fill("12");
    await page.getByTestId("agent-save").click();
    await expect(toast(page, `${agentName} updated`)).toBeVisible();
    const team = (await (await page.request.get("/api/v1/support/settings/team")).json()) as {
      items: { user: { id: string }; maxLoad: number | null }[];
    };
    expect(team.items.find((a) => a.user.id === agent.id)?.maxLoad).toBe(12);
  });

  test("@WF-084 support agents are denied the settings page and SSET-02/04 (Super Admin only)", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    wideOnly();
    await staffSession(page, ["support"], "settings-deny");
    await page.goto("/support/settings");
    await expect(page.getByTestId("page-permission-denied")).toBeVisible();
    await expect(page.getByTestId("support-settings")).toHaveCount(0);
    const put = await apiWrite(page, "PUT", "/api/v1/support/settings", {});
    expect(put.status()).toBe(403);
    const anyAgent = await db.user.findFirstOrThrow({ where: { email: "arif.hossain@example.test" }, select: { id: true } });
    const patch = await apiWrite(page, "PATCH", `/api/v1/support/settings/team/${anyAgent.id}`, { maxLoad: 3 });
    expect(patch.status()).toBe(403);
  });
});
