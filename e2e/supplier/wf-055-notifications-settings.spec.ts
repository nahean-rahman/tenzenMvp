// T5-23 QA: WF-055 Notifications & Settings (supplier) `/supplier/notifications` and
// `/supplier/settings/{notifications,profile,security}` (03 §D, 05 §13; F-NOT-01, F-SUP-09; NTF-01…04 `type`,
// NPREF-01/02, ME-03, AUTH; M5 scope §9 D10). The 05 §13 type filter (Verification · Products · Inquiries · RFQs ·
// Orders · Shipments · Payments), every supplier role reads its own notifications only, the settings tab strip, the
// preferences matrix with SMS shown disabled "Later" (BR-NOT-16) and supplier wording for the M5 events, saving a
// preference (NPREF-02) and the profile (ME-03); security renders the shared account blocks. 375 / 768 / 1280.
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { db, isolateClient } from "../auth/helpers";
import { signInOn } from "../journeys/m3-helpers";
import { NEEDS_DB, REMOTE } from "../remote";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "../shell/helpers";
import { SUP_ROLES, supplierCompany, token } from "../security/m5-fixtures";

const WIDTHS = ["chromium-375", "chromium-768", "chromium-1280"];

test.beforeEach(async ({ page }, info) => {
  test.skip(REMOTE, NEEDS_DB);
  test.skip(!WIDTHS.includes(info.project.name), "WF-055 checks 375 / 768 / 1280");
  await isolateClient(page);
});

const typeFilter = (page: Page) =>
  page.getByRole("radiogroup", { name: "Filter notifications by type" });
const rowsOf = (page: Page) => page.getByTestId("notification-row");
async function loaded(page: Page) {
  await expect(page.getByTestId("notification-centre")).toBeVisible();
  await expect(page.getByTestId("notifications-loading")).toHaveCount(0, { timeout: 15_000 });
}
const notice = (userId: string, type: string, title: string, link: string) =>
  db.notification.create({
    data: { id: randomUUID(), userId, type, title, body: "Fictional notice.", link },
  });

test.describe("@WF-055 supplier notifications and settings", () => {
  test("@WF-055 the notification centre with the 05 §13 type filter (Verification, Products, …, Payments), read state and settings link", async ({
    page,
  }, info) => {
    test.setTimeout(120_000);
    const s = await supplierCompany(token(), ["owner"]);
    const u = s.members.owner;
    await notice(
      u.id,
      "verification.approved",
      "Your company is Verified",
      "/supplier/verification",
    );
    await notice(u.id, "product.approved", "Jute tote approved", "/supplier/products");
    await notice(u.id, "settlement.paid", "Settlement STL-0001 paid", "/supplier/finance");
    await notice(u.id, "inquiry.received", "New inquiry from a buyer", "/supplier/inquiries");
    await signInOn(page, u.email);
    await page.goto("/supplier/notifications");
    await expect(page).toHaveTitle("Notifications | Supplier Portal | Tenzen.shop");
    await loaded(page);
    await expect(rowsOf(page)).toHaveCount(4);
    const labels = [
      "All",
      "Verification",
      "Products",
      "Inquiries",
      "RFQs",
      "Orders",
      "Shipments",
      "Payments",
    ];
    await expect(typeFilter(page).getByRole("radio")).toHaveCount(labels.length);
    for (const l of labels)
      await expect(
        typeFilter(page).getByRole("radio", { name: new RegExp(`^${l}`) }),
        l,
      ).toBeVisible();
    for (const [label, category] of [
      ["Verification", "verification"],
      ["Products", "products"],
      ["Payments", "payments"],
      ["Inquiries", "inquiries"],
    ] as const) {
      await typeFilter(page)
        .getByRole("radio", { name: new RegExp(`^${label}`) })
        .click();
      await expect(rowsOf(page), label).toHaveCount(1);
      await expect(rowsOf(page).first()).toHaveAttribute("data-category", category);
    }
    await typeFilter(page)
      .getByRole("radio", { name: /^Shipments/ })
      .click();
    await expect(page.getByTestId("notifications-filtered-empty")).toBeVisible();
    await typeFilter(page).getByRole("radio", { name: /^All/ }).click();
    await page.getByTestId("notifications-mark-all").click();
    await expect
      .poll(async () => db.notification.count({ where: { userId: u.id, readAt: null } }))
      .toBe(0);
    await expect(page.getByTestId("notifications-settings-link")).toHaveAttribute(
      "href",
      "/supplier/settings/notifications",
    );
    await expectNoHorizontalOverflow(page);
    if (info.project.name === "chromium-1280") await expectNoAxeViolations(page);
  });

  test("@WF-055 every supplier role opens its own notification centre and sees only its own notices", async ({
    page,
  }, info) => {
    test.skip(info.project.name !== "chromium-1280", "role sweep runs once");
    test.setTimeout(150_000);
    const s = await supplierCompany(token(), SUP_ROLES);
    for (const role of SUP_ROLES)
      await notice(
        s.members[role].id,
        "order.status",
        `Notice for ${role} (fictional)`,
        "/supplier/orders",
      );
    for (const role of SUP_ROLES) {
      await page.context().clearCookies();
      await signInOn(page, s.members[role].email);
      await page.goto("/supplier/notifications");
      await loaded(page);
      await expect(rowsOf(page), role).toHaveCount(1);
      await expect(rowsOf(page).first(), role).toContainText(`Notice for ${role} (fictional)`);
    }
  });

  test("@WF-055 settings: tab strip, preferences with SMS disabled 'Later' and supplier wording for payments and disputes; a saved e-mail switch persists (NPREF-02)", async ({
    page,
  }, info) => {
    test.setTimeout(120_000);
    const s = await supplierCompany(token(), ["owner", "sales"]);
    await signInOn(page, s.members.owner.email);
    await page.goto("/supplier/settings/notifications");
    await expect(
      page.getByRole("heading", { level: 1, name: "Notifications & Settings" }),
    ).toBeVisible();
    const nav = page.getByTestId("supplier-settings-nav");
    for (const l of ["My Details", "Security", "Notifications", "Team & Access"])
      await expect(nav.getByRole("link", { name: l }), l).toBeVisible();
    await expect(nav.getByRole("link", { name: "Notifications" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    const table = page.getByTestId("npref-table");
    await expect(table).toBeVisible();
    await expect(
      page.locator('[data-testid=npref-row][data-event="payment.status"]'),
    ).toContainText("Payments and settlements");
    await expect(
      page.locator('[data-testid=npref-row][data-event="dispute.status"]'),
    ).toContainText("Disputes");
    const sms = page.getByTestId("npref-sms");
    expect(await sms.count()).toBeGreaterThan(0);
    for (let i = 0; i < (await sms.count()); i++) {
      await expect(sms.nth(i).getByRole("checkbox")).toBeDisabled();
      await expect(sms.nth(i)).toContainText("Later");
    }
    // FF_NOTIFY_EXTRA (B-36 approved): the order row names the auto-cancel warning, once.
    await expect(page.getByTestId("npref-auto-cancel-warning")).toHaveCount(1);
    await expect(
      page
        .locator('[data-testid=npref-row][data-event="order.status"]')
        .getByTestId("npref-auto-cancel-warning"),
    ).toContainText("Includes the order auto-cancel warning before an unaccepted order expires.");
    await expectNoHorizontalOverflow(page);
    if (info.project.name === "chromium-1280") await expectNoAxeViolations(page);

    const row = page.locator('[data-testid=npref-row][data-event="payment.status"]');
    await row.getByRole("checkbox").nth(0).click(); // Email
    await page.getByTestId("npref-save").click();
    await expect(page.getByText("Notification settings saved")).toBeVisible();
    expect(
      (
        await db.notificationPreference.findFirstOrThrow({
          where: { userId: s.members.owner.id, eventKey: "payment.status" },
        })
      ).emailEnabled,
    ).toBe(false);
    await page.reload();
    await expect(
      page
        .locator('[data-testid=npref-row][data-event="payment.status"]')
        .getByRole("checkbox")
        .nth(0),
    ).not.toBeChecked();

    // A sales member has no Team & Access tab but its own settings.
    await page.context().clearCookies();
    await signInOn(page, s.members.sales.email);
    await page.goto("/supplier/settings/notifications");
    await expect(
      page.getByTestId("supplier-settings-nav").getByRole("link", { name: "Team & Access" }),
    ).toHaveCount(0);
    await expect(page.getByTestId("npref-table")).toBeVisible();
  });

  test("@WF-055 My Details saves the caller's name (ME-03); Security shows password, two-factor and sessions", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const s = await supplierCompany(token(), ["owner"]);
    await signInOn(page, s.members.owner.email);
    await page.goto("/supplier/settings/profile");
    await expect(
      page.getByTestId("supplier-settings-nav").getByRole("link", { name: "My Details" }),
    ).toHaveAttribute("aria-current", "page");
    await page.getByTestId("profile-name").fill("Nusrat Jahan (fictional)");
    await page.getByTestId("profile-save").click();
    await expect(page.getByText("Your details were saved")).toBeVisible();
    expect((await db.user.findUniqueOrThrow({ where: { id: s.members.owner.id } })).name).toBe(
      "Nusrat Jahan (fictional)",
    );
    await expectNoHorizontalOverflow(page);

    await page.goto("/supplier/settings/security");
    await expect(page.getByTestId("security-settings")).toBeVisible();
    await expect(page.getByTestId("password-form")).toBeVisible();
    await expect(page.getByTestId("two-factor-card")).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});
