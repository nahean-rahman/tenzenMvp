// T5-23 QA: WF-075 System Settings & Localization `/admin/settings/system` and the admin settings sections (06 §14,
// 03 §E; F-ADM-32/33; SET-01/02, CFG-01, ROLE-01..04, NTPL-01/02; M5 scope §9 D12). Fixed business-rule values are
// read-only text with their source (5 / 7 / 3 days B-16, $50,000, 30 minutes, staff 2FA mandatory); English only,
// USD + BDT only (EUR "Not in V1"); maintenance mode is the one approved editable system value (BR-ADM-01), confirmed
// before it goes on and audited; the settings nav shows a section only to its key holders and every page checks again;
// custom roles are created / edited / deleted (system roles stay read-only, impersonation not grantable); notification
// templates are edited and reset. 375 / 768 / 1280; state-changing journeys run once (1280).
import { expect, test, type Page } from "@playwright/test";
import type { StaffRole } from "@tenzen/shared";
import { db, isolateClient } from "../auth/helpers";
import { enrolledStaffSession, releaseStaffFixtures } from "../auth/staff-api";
import { NEEDS_DB, NEEDS_STAFF_FIXTURE, REMOTE, STAFF_FIXTURE_AVAILABLE } from "../remote";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "../shell/helpers";
import { token } from "../security/m5-fixtures";
import { expectSupportConsoleOnly } from "./fixtures";

// T6-17: TSUP-04 removes this worker's staff fixture namespaces (no-op without the test-support API).
test.afterAll(async () => releaseStaffFixtures());

const WIDTHS = ["chromium-375", "chromium-768", "chromium-1280"];

test.beforeEach(async ({ page }, info) => {
  test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);
  test.skip(!WIDTHS.includes(info.project.name), "WF-075 checks 375 / 768 / 1280");
  await isolateClient(page);
});

const staff = (page: Page, role: StaffRole, tag: string) =>
  enrolledStaffSession(page, [role], `wf075-${tag}-${token().slice(0, 4)}`);
const origin = () => new URL(test.info().project.use.baseURL!).origin;
async function settled(page: Page) {
  await expect(page.locator("[aria-busy=true]")).toHaveCount(0, { timeout: 15_000 });
}

test.describe("@WF-075 system settings", () => {
  test("@WF-075 Super Admin sees every section; fixed values are read-only text with their source; English only, USD + BDT only; the business rules show 5 / 7 / 3 days, $50,000, 30 minutes and mandatory 2FA", async ({
    page,
  }, info) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(120_000);
    await staff(page, "super_admin", "sa");
    await page.goto("/admin/settings/system");
    await expect(
      page.getByRole("heading", { level: 1, name: "System Settings & Localization" }),
    ).toBeVisible();
    await settled(page);

    const nav = page.getByTestId("settings-nav");
    for (const id of [
      "roles",
      "staff",
      "notifications",
      "marketplace",
      "currency",
      "orders",
      "verification",
      "categories",
      "system",
      "security",
    ])
      await expect(nav.getByTestId(`settings-nav-${id}`), id).toHaveCount(1);

    // Maintenance: the one editable system value (BR-ADM-01); everything else is Fixed, without an input.
    const maint = page.getByTestId("setting-system.maintenance");
    await expect(maint).toHaveAttribute("data-editable", "true");
    await expect(maint.getByTestId("maintenance-editor")).toBeVisible();
    for (const key of ["system.upload_limits", "system.rate_limits"]) {
      const row = page.getByTestId(`setting-${key}`);
      await expect(row, key).toHaveAttribute("data-editable", "false");
      await expect(row.getByText("Fixed", { exact: true }), key).toBeVisible();
      await expect(row.locator("input, textarea, [role=switch]"), key).toHaveCount(0);
    }

    // Currencies and languages (D-07, D-04).
    const cur = page.getByTestId("currencies-table");
    await expect(cur.locator("tr").filter({ hasText: "USD" })).toContainText("Enabled");
    await expect(cur.locator("tr").filter({ hasText: "BDT" })).toContainText("Enabled");
    await expect(cur.locator("tr").filter({ hasText: "EUR" })).toContainText("Not in V1");
    const langs = page.getByTestId("languages-table");
    await expect(langs.locator("tr").filter({ hasText: "English" })).toContainText("Enabled");
    await expect(langs.locator("tr").filter({ hasText: "Bangla" })).toContainText("Not in V1");
    await expect(page.getByTestId("formats-table")).toContainText("24 Nov 2026");

    // Business rules (read-only): the values the engines enforce.
    const rules: [string, string][] = [
      ["orders.auto_cancel_days", "5 days"],
      ["orders.auto_confirm_days", "7 days"],
      ["orders.clearance_days", "3 days"],
      ["finance.second_approval_threshold_usd", "$50,000"],
      ["security.staff_idle_timeout_minutes", "30 minutes without activity"],
      ["security.staff_2fa_required", "Mandatory"],
    ];
    for (const [key, text] of rules)
      await expect(page.getByTestId(`rule-${key}`), key).toHaveText(text);
    await expect(page.getByTestId("business-rules-table").locator("input")).toHaveCount(0);

    // The API refuses a fixed value even for its section holder (422 read_only), and nothing is stored.
    const put = await page.request.put("/api/v1/admin/settings/orders", {
      headers: { origin: origin() },
      data: { values: [{ key: "orders.auto_cancel_days", value: 9 }] },
    });
    expect(put.status()).toBe(422);
    expect(
      ((await put.json()) as { error: { details: { reason: string } } }).error.details.reason,
    ).toBe("read_only");
    expect(await db.systemSetting.count({ where: { key: "orders.auto_cancel_days" } })).toBe(0);

    await expectNoHorizontalOverflow(page);
    if (info.project.name === "chromium-1280") await expectNoAxeViolations(page);

    // A11Y-M6-05: the other Super Admin sections pass axe and fit the viewport too.
    for (const path of ["/admin/settings/marketplace", "/admin/settings/security"]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 }), path).toBeVisible();
      await settled(page);
      await expectNoHorizontalOverflow(page);
      if (info.project.name === "chromium-1280") await expectNoAxeViolations(page);
    }
  });

  test("@WF-075 @WF-124 maintenance mode: turning it on asks first, saves through SET-02, shows on CFG-01 and the public banner, is audited; turning it off needs no confirmation", async ({
    page,
  }, info) => {
    test.skip(REMOTE, NEEDS_DB);
    test.skip(
      info.project.name !== "chromium-1280",
      "toggles a shared platform setting: runs once",
    );
    test.setTimeout(150_000);
    const sa = await staff(page, "super_admin", "maint");
    const key = "system.maintenance";
    const before = await db.systemSetting.findUnique({ where: { key } });
    const message = `Planned upgrade ${token().slice(0, 6)} (fictional).`;
    try {
      await page.goto("/admin/settings/system");
      await settled(page);
      const editor = page.getByTestId("maintenance-editor");
      await editor.getByRole("switch").click();
      await editor.getByTestId("maintenance-message").fill(message);
      await expect(page.getByTestId("settings-system-bar")).toHaveAttribute("data-dirty", "true");
      await page.getByTestId("settings-system-save").click();
      const confirm = page.getByRole("alertdialog", { name: "Turn on maintenance mode?" });
      await expect(confirm).toBeVisible();
      // Cancel keeps it off.
      await confirm.getByRole("button", { name: "Cancel" }).click();
      expect(
        (
          (await db.systemSetting.findUnique({ where: { key } }))?.value as {
            enabled?: boolean;
          } | null
        )?.enabled ?? false,
      ).toBe(false);
      await page.getByTestId("settings-system-save").click();
      await page
        .getByRole("alertdialog", { name: "Turn on maintenance mode?" })
        .getByRole("button", { name: "Turn On Maintenance" })
        .click();
      await expect(page.getByText("System saved")).toBeVisible();
      const cfg = (await (await page.request.get("/api/v1/config")).json()) as {
        maintenance: { enabled: boolean; message: string | null };
      };
      expect(cfg.maintenance).toMatchObject({ enabled: true, message });
      await expect
        .poll(async () =>
          db.auditLog.count({
            where: { actorId: sa.id, action: { startsWith: "system_setting." } },
          }),
        )
        .toBeGreaterThanOrEqual(1);
      await page.goto("/");
      await expect(page.getByTestId("maintenance-banner")).toContainText("Scheduled maintenance");

      // Off again: no confirmation.
      await page.goto("/admin/settings/system");
      await settled(page);
      await page.getByTestId("maintenance-editor").getByRole("switch").click();
      await page.getByTestId("settings-system-save").click();
      await expect(page.getByRole("alertdialog")).toHaveCount(0);
      await expect(page.getByText("System saved")).toBeVisible();
      const off = (await (await page.request.get("/api/v1/config")).json()) as {
        maintenance: { enabled: boolean };
      };
      expect(off.maintenance.enabled).toBe(false);
    } finally {
      if (before)
        await db.systemSetting.update({ where: { key }, data: { value: before.value ?? {} } });
      else await db.systemSetting.deleteMany({ where: { key } });
    }
  });

  test("@WF-075 sections per role: Operations gets Orders only (System denied), Finance gets fees and currency, Support no admin settings; pages and SET-01 agree", async ({
    page,
  }) => {
    test.setTimeout(150_000);
    await staff(page, "operations", "ops");
    // The index is the section list itself (cards); inside a section the frame's nav lists the same sections.
    await page.goto("/admin/settings");
    const index = page.getByTestId("settings-index");
    await expect(index.getByTestId("settings-card-orders")).toHaveCount(1);
    for (const id of ["roles", "notifications", "system", "security", "marketplace", "currency"])
      await expect(index.getByTestId(`settings-card-${id}`), id).toHaveCount(0);
    await page.goto("/admin/settings/system");
    await expect(page.getByTestId("page-permission-denied")).toBeVisible();
    expect((await page.request.get("/api/v1/admin/settings/system")).status()).toBe(403);
    await page.goto("/admin/settings/orders");
    await settled(page);
    await expect(page.getByTestId("page-permission-denied")).toHaveCount(0);
    await expect(page.getByTestId("setting-orders.auto_cancel_days")).toHaveAttribute(
      "data-editable",
      "false",
    );
    await expectNoHorizontalOverflow(page);

    await page.context().clearCookies();
    await staff(page, "finance", "fin");
    await page.goto("/admin/settings");
    const finIndex = page.getByTestId("settings-index");
    await expect(finIndex.getByTestId("settings-card-marketplace")).toHaveCount(1);
    await expect(finIndex.getByTestId("settings-card-currency")).toHaveCount(1);
    await expect(finIndex.getByTestId("settings-card-system")).toHaveCount(0);
    await page.goto("/admin/settings/currency");
    const finNav = page.getByTestId("settings-nav");
    await expect(finNav.getByTestId("settings-nav-currency")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(finNav.getByTestId("settings-nav-system")).toHaveCount(0);
    expect((await page.request.get("/api/v1/admin/settings/fees")).status()).toBe(200);
    expect((await page.request.get("/api/v1/admin/settings/orders")).status()).toBe(403);
    for (const p of [
      "/admin/settings/roles",
      "/admin/settings/notifications",
      "/admin/settings/system",
    ]) {
      await page.goto(p);
      await expect(page.getByTestId("page-permission-denied"), p).toBeVisible();
    }

    await page.context().clearCookies();
    await staff(page, "support", "sup");
    await page.goto("/admin/settings");
    // B-46 (approved D-31): a support-only user holds no Admin console; the shell denies it before the page.
    await expectSupportConsoleOnly(page);
    await expect(page.getByTestId("settings-index")).toHaveCount(0);
    for (const section of ["orders", "fees", "system"])
      expect((await page.request.get(`/api/v1/admin/settings/${section}`)).status(), section).toBe(
        403,
      );
  });
});

test.describe("@WF-075 roles and notification templates", () => {
  test("@WF-075 Super Admin: system roles are a read-only matrix; a custom role is created, edited and deleted (audited); impersonation can't be granted; Operations is denied", async ({
    page,
  }, info) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(150_000);
    await staff(page, "super_admin", "roles");
    await page.goto("/admin/settings/roles");
    await expect(
      page.getByRole("heading", { level: 1, name: "Roles & Permissions" }),
    ).toBeVisible();
    await settled(page);
    await expect(page.getByTestId("system-role-matrix")).toBeVisible();
    await expect(
      page.getByTestId("system-role-matrix").locator("input, [role=checkbox]"),
    ).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    if (info.project.name !== "chromium-1280") return; // the create / edit / delete journey runs once

    const name = `QA reviewers ${token().slice(0, 6)}`;
    await page.getByTestId("role-create").click();
    const editor = page.getByTestId("role-editor");
    await expect(editor).toBeVisible();
    // No checkbox for the impersonation key (the note under the list names it as not available).
    await expect(
      editor
        .getByTestId("role-permissions")
        .getByRole("checkbox", { name: "admin.users.impersonate" }),
    ).toHaveCount(0);
    await expect(
      editor.getByTestId("role-permissions").getByRole("checkbox", { name: "admin.audit.view" }),
    ).toHaveCount(1);
    await expect(editor.getByTestId("role-permissions")).toContainText(
      "Not available for custom roles",
    );
    // Save without a name or permission shows the errors and creates nothing.
    await page.getByTestId("role-save").click();
    await expect(editor.getByRole("alert").first()).toBeVisible();
    await editor.getByTestId("role-name").fill(name);
    await editor
      .getByTestId("role-permissions")
      .getByText("admin.audit.view", { exact: true })
      .click();
    await page.getByTestId("role-save").click();
    await expect(page.getByText(`${name} created`)).toBeVisible();
    const row = page.getByTestId("custom-role-row").filter({ hasText: name });
    await expect(row).toContainText("1 permission");
    const role = await db.customRole.findFirstOrThrow({ where: { name } });

    await row.getByTestId("role-edit").click();
    await page
      .getByTestId("role-editor")
      .getByTestId("role-description")
      .fill("Reads the audit log (fictional).");
    await page.getByTestId("role-save").click();
    await expect(page.getByText(`${name} saved`)).toBeVisible();
    await expect(row).toContainText("Reads the audit log (fictional).");

    await row.getByTestId("role-delete").click();
    await page
      .getByRole("alertdialog", { name: `Delete ${name}?` })
      .getByRole("button", { name: "Delete Role" })
      .click();
    await expect(page.getByTestId("custom-role-row").filter({ hasText: name })).toHaveCount(0);
    expect(await db.customRole.count({ where: { id: role.id } })).toBe(0);
    const actions = (
      await db.auditLog.findMany({ where: { entityId: role.id }, orderBy: { createdAt: "asc" } })
    ).map((a) => a.action);
    expect(actions).toEqual(["custom_role.created", "custom_role.updated", "custom_role.deleted"]);

    await page.context().clearCookies();
    await staff(page, "operations", "roles-ops");
    await page.goto("/admin/settings/roles");
    await expect(page.getByTestId("page-permission-denied")).toBeVisible();
  });

  test("@WF-075 Super Admin edits a notification template (known placeholders only), the change is audited, then resets it to the default", async ({
    page,
  }, info) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(150_000);
    await staff(page, "super_admin", "tpl");
    await page.goto("/admin/settings/notifications");
    await expect(
      page.getByRole("heading", { level: 1, name: "Notification Templates" }),
    ).toBeVisible();
    await settled(page);
    await expectNoHorizontalOverflow(page);
    if (info.project.name !== "chromium-1280") return; // edits a shared template: once

    const tpl = await db.notificationTemplate.findFirstOrThrow({
      where: { eventKey: "shipment.delay", channel: "email" },
    });
    try {
      await page
        .getByRole("button", { name: "Edit Shipment · Delay Email template" })
        .filter({ visible: true })
        .first()
        .click();
      const form = page.getByTestId("template-editor");
      await expect(form).toBeVisible();
      await form.getByTestId("template-body").fill("Hello {{buyerName}}");
      await page.getByTestId("template-save").click();
      await expect(form).toContainText(/placeholder/i);
      const body = `{{body}}\n\nTrack it here: {{link}} (QA ${token().slice(0, 4)})`;
      await form.getByTestId("template-body").fill(body);
      await page.getByTestId("template-save").click();
      await expect
        .poll(
          async () =>
            (await db.notificationTemplate.findUniqueOrThrow({ where: { id: tpl.id } })).body,
        )
        .toBe(body);
      await expect
        .poll(async () =>
          db.auditLog.count({
            where: { entityId: tpl.id, action: "notification_template.updated" },
          }),
        )
        .toBeGreaterThanOrEqual(1);
      await page
        .getByRole("button", { name: "Edit Shipment · Delay Email template" })
        .filter({ visible: true })
        .first()
        .click();
      await page.getByTestId("template-reset").click();
      await page
        .getByRole("alertdialog", { name: "Reset this template to the default wording?" })
        .getByRole("button", { name: "Reset Template" })
        .click();
      await expect
        .poll(
          async () =>
            (await db.notificationTemplate.findUniqueOrThrow({ where: { id: tpl.id } })).body,
        )
        .not.toBe(body);
    } finally {
      await db.notificationTemplate.update({
        where: { id: tpl.id },
        data: { subject: tpl.subject, body: tpl.body },
      });
    }
    await page.context().clearCookies();
    await staff(page, "finance", "tpl-fin");
    await page.goto("/admin/settings/notifications");
    await expect(page.getByTestId("page-permission-denied")).toBeVisible();
  });
});
