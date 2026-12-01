// T1-00 (UX R2 N1): the workspace switcher sends each staff role to the first console page its role can see, so no
// role lands on a dashboard it is denied (Support Agent → not /admin, Finance → not /support). M3 D4 (ADR-007 §8
// amendment): homes skip pages behind an off release switch, so with the shipped switches (M5 off) ticket-only staff
// open the Help Center instead of the unbuilt ticket queue /support/tickets.
import { expect, test } from "@playwright/test";
import type { StaffRole } from "@tenzen/shared";
import { REMOTE, NEEDS_STAFF_FIXTURE } from "../remote";
import { isolateClient } from "../auth/helpers";
import { enrolledStaffSession } from "../auth/staff-api";
import { hydrated } from "./helpers";

/**
 * Expected homes: the first sidebar item each role holds (nav-config SIDEBARS + spec 12 permission keys) with the
 * shipped release switches; "/help" when every console page the role holds is M5 (FF_RELEASE_M5_MONEY_SUPPORT off).
 */
const HOMES: Record<StaffRole, { admin: string; support: string }> = {
  super_admin: { admin: "/admin", support: "/support" },
  verification: { admin: "/admin", support: "/help" },
  moderator: { admin: "/admin", support: "/help" },
  operations: { admin: "/admin", support: "/help" },
  finance: { admin: "/admin", support: "/help" },
  disputes: { admin: "/admin", support: "/help" },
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
        if (HOMES[role][kind] === "/help") {
          // The Help Center is a marketplace page: built, no denial, never the unbuilt ticket queue.
          await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
          await expect(page.getByTestId("not-found")).toHaveCount(0);
          // Back into the Admin console for the next switch.
          await page.goto("/admin/users");
          await hydrated(page);
        } else {
          await expect(page.getByTestId("portal-topbar")).toBeVisible();
        }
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
    // The ticket queue is M5: while FF_RELEASE_M5_MONEY_SUPPORT is off the exit is the Help Center (M3 D4).
    expect(href).toBe("/help");
    await exit.click();
    await expect(page).toHaveURL(/\/help$/);
    await expect(page.getByTestId("page-permission-denied")).toHaveCount(0);
  });
});
