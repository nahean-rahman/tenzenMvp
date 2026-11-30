// T1-00 (UX R2 N1): the workspace switcher sends each staff role to the first console page its role can see, so no
// role lands on a dashboard it is denied (Support Agent → not /admin, Finance → not /support).
import { expect, test } from "@playwright/test";
import type { StaffRole } from "@tenzen/shared";
import { REMOTE, NEEDS_STAFF_FIXTURE } from "../remote";
import { isolateClient } from "../auth/helpers";
import { enrolledStaffSession } from "../auth/staff-api";
import { hydrated } from "./helpers";

/** Expected homes: the first sidebar item each role holds (nav-config SIDEBARS + spec 12 permission keys). */
const HOMES: Record<StaffRole, { admin: string; support: string }> = {
  super_admin: { admin: "/admin", support: "/support" },
  verification: { admin: "/admin", support: "/support/tickets" },
  moderator: { admin: "/admin", support: "/support/tickets" },
  operations: { admin: "/admin", support: "/support/tickets" },
  finance: { admin: "/admin", support: "/support/tickets" },
  disputes: { admin: "/admin", support: "/support/tickets" },
  support: { admin: "/admin/verification", support: "/support" },
};

test.describe("@WF-115 role-specific console home (T1-00)", () => {
  test.skip(REMOTE, NEEDS_STAFF_FIXTURE);
  test.beforeEach(async ({ page }, info) => {
    test.skip(info.project.name !== "chromium-1280", "Runs once (chromium-1280)");
    await isolateClient(page);
  });

  for (const role of Object.keys(HOMES) as StaffRole[]) {
    test(`@WF-115 ${role}: the switcher opens a console page the role can see`, async ({ page }) => {
      await enrolledStaffSession(page, [role], `home-${role}`);
      // Start inside the Admin console on a page every staff role holds.
      await page.goto("/admin/users");
      await hydrated(page);
      for (const kind of ["support", "admin"] as const) {
        await page.getByTestId("account-menu-trigger").click();
        await page.locator(`[data-testid="workspace-option"][data-workspace="${kind}"]`).click();
        await expect(page, `${role} → ${kind}`).toHaveURL(new RegExp(`${HOMES[role][kind].replace(/\//g, "\\/")}$`));
        await hydrated(page);
        await expect(page.getByTestId("page-permission-denied"), `${role} ${kind} home`).toHaveCount(0);
        await expect(page.getByTestId("permission-denied"), `${role} ${kind} home`).toHaveCount(0);
        await expect(page.getByTestId("portal-topbar")).toBeVisible();
      }
      // The logo link of the console points at the same role home.
      await expect(page.getByRole("link", { name: "Tenzen Admin home" })).toHaveAttribute("href", HOMES[role].admin);
    });
  }

  test("@WF-115 a denied dashboard's exit leads to a page the role can see", async ({ page }) => {
    await enrolledStaffSession(page, ["finance"], "home-exit");
    await page.goto("/support");
    const denied = page.getByTestId("page-permission-denied");
    await expect(denied).toBeVisible();
    const exit = denied.getByRole("link").first();
    const href = await exit.getAttribute("href");
    expect(href).toBe("/support/tickets");
    await exit.click();
    await expect(page).toHaveURL(/\/support\/tickets$/);
    await expect(page.getByTestId("page-permission-denied")).toHaveCount(0);
  });
});
