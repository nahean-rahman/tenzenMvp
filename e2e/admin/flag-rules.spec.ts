// WF-090 Automated flagging rules editor (T1-28; D-09 rule-based, no scoring). FF_FLAG_RULE_EXTRAS is on outside
// production since D-31 approved B-51 (BR-PRD-22): the editor offers "Warn sender" and "Test on Last 30 Days".
import { expect, test } from "@playwright/test";
import { NEEDS_DB, NEEDS_STAFF_FIXTURE, REMOTE, STAFF_FIXTURE_AVAILABLE } from "../remote";
import { releaseStaffFixtures } from "../auth/staff-api";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "../design-system/helpers";
import { BUYER_OWNER, signIn } from "../shell/helpers";
import { apiPost, auditRows, db, expectSupportConsoleOnly, loaded, ready, shown, staffPage, unique } from "./fixtures";

// T6-17: TSUP-04 removes this worker's staff fixture namespaces (no-op without the test-support API).
test.afterAll(async () => releaseStaffFixtures());

test.describe("@WF-090 flagging rules editor", () => {
  test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);

  test("@WF-090 verification creates a keyword rule, disables it and deletes it; axe and no overflow", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    await staffPage(page, ["verification"]);
    await page.goto("/admin/settings/verification");
    await ready(page);
    await loaded(page);
    await expect(page.getByRole("heading", { level: 1, name: "Automated Flagging Rules" })).toBeVisible();
    await expect(page.getByText("Rules flag content for human review; they never auto-ban.")).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    await page.getByTestId("rule-new").click();
    const editor = page.getByTestId("rule-editor");
    await expect(editor.getByRole("heading", { name: "New Rule" })).toBeVisible();
    await expect(page.getByTestId("rule-test")).toBeVisible();
    await page.getByTestId("rule-save").click();
    await expect(page.getByTestId("error-summary")).toBeVisible();
    await expect(editor.getByText("Add at least one keyword.")).toBeVisible();
    const name = unique("E2E Brand words");
    await page.getByTestId("rule-name").fill(name);
    // Keywords no other run's content contains, so the enabled rule never flags parallel tests' listings.
    const kw = `zzq${Date.now().toString(36)}`;
    await page.getByTestId("rule-keywords").fill(`${kw}a\n${kw}b`);
    // B-51 dry run (FLAG-05): a read-only count of matches over the last 30 days; these keywords match nothing.
    await page.getByTestId("rule-test").click();
    await expect(page.getByTestId("rule-dry-run")).toContainText("0 matches in the last 30 days");
    await editor.getByRole("combobox", { name: "Action" }).click();
    await expect(page.getByRole("option", { name: "Warn sender" })).toHaveCount(1);
    await page.getByRole("option", { name: "Hold for moderation" }).click();
    await expectNoAxeViolations(page);
    await page.getByTestId("rule-save").click();
    await expect(page.getByText(`${name} created`)).toBeVisible();
    const rule = await db.flagRule.findFirstOrThrow({ where: { name } });
    expect(rule.enabled).toBe(true);
    expect(rule.action).toBe("hold");
    expect(await auditRows("flag_rule.created", { entityId: rule.id })).toHaveLength(1);

    await page.getByRole("button", { name: `Disable ${name}` }).click();
    await expect(page.getByText(`${name} disabled`)).toBeVisible();
    expect((await db.flagRule.findUniqueOrThrow({ where: { id: rule.id } })).enabled).toBe(false);

    await page.getByRole("button", { name: `Edit ${name}` }).click();
    await expect(editor.getByRole("heading", { name: `Edit Rule ${name}` })).toBeVisible();
    await expect(page.getByTestId("rule-keywords")).toHaveValue(`${kw}a\n${kw}b`);
    await page.getByTestId("rule-keywords").fill(`${kw}a\n${kw}b\n${kw}c`);
    await page.getByTestId("rule-save").click();
    await expect(page.getByText(`${name} saved`)).toBeVisible();
    expect(((await db.flagRule.findUniqueOrThrow({ where: { id: rule.id } })).conditions as { config: { keywords: string[] } }).config.keywords).toContain(`${kw}c`);

    await page.getByRole("button", { name: `Delete ${name}` }).click();
    const confirm = page.getByRole("alertdialog");
    await confirm.getByRole("textbox").fill(name);
    await confirm.getByRole("button", { name: "Delete Rule" }).click();
    await expect(page.getByText(`${name} deleted`)).toBeVisible();
    await expect(shown(page.getByText(name, { exact: true }))).toHaveCount(0);
    expect(await db.flagRule.count({ where: { id: rule.id } })).toBe(0);
  });

  test("@WF-090 FF_TRADE_HOLD on (B-70): inquiry, RFQ and message rules offer Hold; switching to Inquiries keeps Hold and the rule saves as hold", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    await staffPage(page, ["super_admin"]);
    await page.goto("/admin/settings/verification");
    await ready(page);
    await loaded(page);
    await page.getByTestId("rule-new").click();
    const editor = page.getByTestId("rule-editor");
    await editor.getByRole("combobox", { name: "Action" }).click();
    await page.getByRole("option", { name: "Hold for moderation" }).click();
    await expect(editor.getByRole("combobox", { name: "Action" })).toContainText("Hold for moderation");
    // The shared flagRuleActionsFor() list: with FF_TRADE_HOLD on hold applies to inquiry, RFQ and message too.
    for (const target of ["RFQs", "Messages", "Inquiries"]) {
      await editor.getByRole("combobox", { name: "Applies to" }).click();
      await page.getByRole("option", { name: target, exact: true }).click();
      await expect(editor.getByRole("combobox", { name: "Action" }), target).toContainText("Hold for moderation");
      await editor.getByRole("combobox", { name: "Action" }).click();
      await expect(page.getByRole("option", { name: "Hold for moderation" }), target).toHaveCount(1);
      await expect(page.getByRole("option", { name: "Flag for review" }), target).toHaveCount(1);
      await page.keyboard.press("Escape");
    }
    // The server accepts hold on an inquiry rule (no 422 not_available). Keywords no other run's content contains.
    const name = unique("E2E Inquiry hold");
    await page.getByTestId("rule-name").fill(name);
    const kw = `zzh${Date.now().toString(36)}`;
    await page.getByTestId("rule-keywords").fill(`${kw}a`);
    await page.getByTestId("rule-save").click();
    await expect(page.getByText(`${name} created`)).toBeVisible();
    const rule = await db.flagRule.findFirstOrThrow({ where: { name } });
    expect([rule.target, rule.action]).toEqual(["inquiry", "hold"]);
    await db.flagRule.delete({ where: { id: rule.id } });
  });

  test("@WF-090 a numeric-range rule validates its range", async ({ page }) => {
    await staffPage(page, ["super_admin"]);
    await page.goto("/admin/settings/verification");
    await ready(page);
    await loaded(page);
    await page.getByTestId("rule-new").click();
    const editor = page.getByTestId("rule-editor");
    await page.getByTestId("rule-name").fill(unique("E2E Low price"));
    await editor.getByRole("combobox", { name: "Condition" }).click();
    await page.getByRole("option", { name: "Number within a range" }).click();
    await page.getByTestId("rule-save").click();
    await expect(editor.getByText("Pick a numeric field.")).toBeVisible();
    await expect(editor.getByText("Set a minimum, a maximum or both.")).toBeVisible();
  });

  test("@WF-090 moderator, support and finance cannot open the rules editor (page and API)", async ({ page }) => {
    for (const role of ["moderator", "support", "finance"] as const) {
      await page.context().clearCookies();
      await staffPage(page, [role]);
      await page.goto("/admin/settings/verification");
      // B-46 (approved D-31): a support-only user holds no Admin console, so the shell denies it before the page.
      if (role === "support") await expectSupportConsoleOnly(page);
      else await expect(page.getByTestId("page-permission-denied"), role).toBeVisible();
      expect(
        await apiPost(page, "/api/v1/admin/flag-rules", {
          name: "Not allowed",
          target: "product",
          matchType: "keyword_any",
          config: { keywords: ["x"] },
          severity: "low",
        }),
        role,
      ).toEqual({ status: 403, reason: "missing_permission" });
    }
  });
});

test.describe("@WF-090 customers are denied", () => {
  test("@WF-090 a buyer gets Permission Denied", async ({ page }) => {
    await signIn(page, BUYER_OWNER);
    await page.goto("/admin/settings/verification");
    await expect(page.getByTestId("permission-denied")).toBeVisible();
  });
});
