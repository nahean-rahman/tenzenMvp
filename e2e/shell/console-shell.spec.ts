// WF-110 console variant of the portal shell (Admin and Support consoles) and the D-13 switcher for staff. (QA)
// The admin sidebar groups come from spec 03 section E: Overview · Trust · Marketplace · Trade · Operations ·
// Finance · System. The switcher never offers a Buyer Portal inside the Admin console (spec 03, D-13).
import { expect, test, type Page } from "@playwright/test";
import { REMOTE, NEEDS_STAFF_FIXTURE } from "../remote";
import { createUser, enrolStaffViaUi, isolateClient } from "../auth/helpers";
import {
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  getMe,
  hydrated,
  isMobile,
} from "./helpers";

const ADMIN_GROUPS = ["Overview", "Trust", "Marketplace", "Trade", "Operations", "Finance", "System"];

async function sidebarGroups(page: Page, appLabel: string): Promise<string[]> {
  if (isMobile(page)) {
    await expect(page.getByTestId("portal-sidebar")).toBeHidden();
    await page.getByTestId("portal-menu-open").click();
    const drawer = page.getByRole("dialog", { name: `${appLabel} menu` });
    await expect(drawer).toBeVisible();
    const groups = await drawer.getByRole("heading", { level: 3 }).allTextContents();
    await expectNoAxeViolations(page);
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    return groups;
  }
  const side = page.getByTestId("portal-sidebar");
  await expect(side).toBeVisible();
  // A11Y-09 (M2 accessibility review): the sidebar's group titles label their lists instead of being h2s before the
  // page h1; the groups are read from those labels (same titles, same order).
  await expect(side.getByRole("heading")).toHaveCount(0);
  return side
    .getByRole("list")
    .evaluateAll((lists) =>
      lists.map((l) => document.getElementById(l.getAttribute("aria-labelledby") ?? "")?.textContent ?? ""),
    );
}

test.describe("@WF-110 @WF-115 staff console shells", () => {
  test.skip(REMOTE, NEEDS_STAFF_FIXTURE);
  test.beforeEach(async ({ page }) => {
    await isolateClient(page);
  });

  test("@WF-110 @WF-115 super admin: admin shell with spec 03 groups, switcher lists only the two consoles, switch to Support", async ({
    page,
  }) => {
    const u = await createUser({ tag: "superadm", name: "Ayesha QA (fictional)", staffRoles: ["super_admin"] });
    await enrolStaffViaUi(page, "admin", u.email);
    await page.getByRole("checkbox", { name: "I have saved my backup codes" }).click();
    await page.getByTestId("enrol-continue").click();
    await expect(page).toHaveURL(/\/admin$/);
    await hydrated(page);

    await expect(page.getByTestId("app-chip")).toHaveText("Admin");
    await expect(page.getByRole("heading", { level: 1, name: "Admin dashboard" })).toBeVisible();
    await expect(page.getByTestId("marketplace-header")).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    expect(await sidebarGroups(page, "Admin")).toEqual(ADMIN_GROUPS);
    if (!isMobile(page)) {
      await expect(
        page.getByTestId("portal-sidebar").getByRole("link", { name: "Dashboard" }),
      ).toHaveAttribute("aria-current", "page");
      await expectNoAxeViolations(page);
    }

    const me = await getMe(page);
    expect(me.workspaces.map((w) => w.key)).toEqual(["admin", "support"]);
    await page.getByTestId("account-menu-trigger").click();
    const menu = page.getByRole("menu");
    await expect(page.getByTestId("workspace-option")).toHaveCount(2);
    await expect(menu.getByText(/Buyer Portal|Supplier Portal|Buyer workspace|Supplier workspace/)).toHaveCount(0);
    await page.locator('[data-testid="workspace-option"][data-workspace="support"]').click();
    await expect(page).toHaveURL(/\/support$/);
    await hydrated(page);
    await expect(page.getByTestId("app-chip")).toHaveText("Support");
    await expect(page.getByRole("heading", { level: 1, name: "Support dashboard" })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    const supportGroups = await sidebarGroups(page, "Support");
    expect(supportGroups[0]).toBe("Overview");
    if (!isMobile(page)) {
      await expect(
        page.getByRole("search", { name: "Search support records" }).getByRole("searchbox"),
      ).toBeVisible();
    }
  });
});
