// T1-00 (UX R2 N1): the workspace switcher sends each staff role to the first console page its role can see, so no
// role lands on a dashboard it is denied (Support Agent → not /admin, Finance → not /support). M3 D4 (ADR-007 §8
// amendment): homes skipped pages behind an off release switch. M5 D1 (T5-19): the M5 release switch ships on (removed
// in T6-00), so ticket-only staff now open the ticket queue /support/tickets (before T5-19 they opened the Help Center; the expected
// behaviour changed by D1).
import { expect, test } from "@playwright/test";
import type { StaffRole } from "@tenzen/shared";
import { NEEDS_STAFF_FIXTURE, STAFF_FIXTURE_AVAILABLE } from "../remote";
import { isolateClient } from "../auth/helpers";
import { enrolledStaffSession, releaseStaffFixtures } from "../auth/staff-api";
import { hydrated } from "./helpers";

/**
 * Expected homes: the first sidebar item each role holds (nav-config SIDEBARS + spec 12 permission keys) with the
 * shipped release switches (M5 on since T5-19); "/help" only when every console page the role holds is behind an off
 * switch, which no role hits with the shipped defaults.
 */
const HOMES: Record<StaffRole, { admin: string | null; support: string }> = {
  super_admin: { admin: "/admin", support: "/support" },
  verification: { admin: "/admin", support: "/support/tickets" },
  moderator: { admin: "/admin", support: "/support/tickets" },
  operations: { admin: "/admin", support: "/support/tickets" },
  finance: { admin: "/admin", support: "/support/tickets" },
  disputes: { admin: "/admin", support: "/support/tickets" },
  // BR-ACC-13 (B-46, FF_SUPPORT_NO_ADMIN_CONSOLE, approved D-31): a support-only agent holds no Admin console, so the
  // switcher offers no Admin home (before D-31 it opened /admin/verification).
  support: { admin: null, support: "/support" },
};

test.describe("@WF-115 role-specific console home (T1-00)", () => {
  test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);
  test.afterAll(async () => releaseStaffFixtures());
  test.beforeEach(async ({ page }, info) => {
    test.skip(info.project.name !== "chromium-1280", "Runs once (chromium-1280)");
    await isolateClient(page);
  });

  for (const role of Object.keys(HOMES) as StaffRole[]) {
    test(`@WF-115 ${role}: the switcher opens a console page the role can see`, async ({ page }) => {
      await enrolledStaffSession(page, [role], `home-${role}`);
      const adminHome = HOMES[role].admin;
      // Start inside a console on a page the role holds: the Admin user list, or the ticket queue without the Admin console.
      const start = adminHome ? "/admin/users" : "/support/tickets";
      await page.goto(start);
      await hydrated(page);
      const kinds = adminHome ? (["support", "admin"] as const) : (["support"] as const);
      for (const kind of kinds) {
        const home = HOMES[role][kind]!;
        await page.getByTestId("account-menu-trigger").click();
        if (!adminHome)
          await expect(page.locator('[data-testid="workspace-option"][data-workspace="admin"]')).toHaveCount(0);
        await page.locator(`[data-testid="workspace-option"][data-workspace="${kind}"]`).click();
        await expect(page, `${role} → ${kind}`).toHaveURL(new RegExp(`${home.replace(/\//g, "\\/")}$`));
        await hydrated(page);
        await expect(page.getByTestId("page-permission-denied"), `${role} ${kind} home`).toHaveCount(0);
        await expect(page.getByTestId("permission-denied"), `${role} ${kind} home`).toHaveCount(0);
        if (home === "/help") {
          // The Help Center is a marketplace page: built, no denial, never the unbuilt ticket queue.
          await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
          await expect(page.getByTestId("not-found")).toHaveCount(0);
          // Back into the starting console for the next switch.
          await page.goto(start);
          await hydrated(page);
        } else {
          await expect(page.getByTestId("portal-topbar")).toBeVisible();
        }
      }
      // The logo link of the console points at the same role home.
      if (adminHome) await expect(page.getByRole("link", { name: "Tenzen Admin home" })).toHaveAttribute("href", adminHome);
      else
        await expect(page.getByRole("link", { name: "Tenzen Support home" })).toHaveAttribute("href", HOMES[role].support);
    });
  }

  test("@WF-115 a denied dashboard's exit leads to a page the role can see", async ({ page }) => {
    await enrolledStaffSession(page, ["finance"], "home-exit");
    await page.goto("/support");
    const denied = page.getByTestId("page-permission-denied");
    await expect(denied).toBeVisible();
    const exit = denied.getByRole("link").first();
    const href = await exit.getAttribute("href");
    // The ticket queue is M5; M5 D1 (T5-19) ships the switch on, so the exit is the queue (it was /help before T5-19).
    expect(href).toBe("/support/tickets");
    await exit.click();
    await expect(page).toHaveURL(/\/support\/tickets$/);
    await expect(page.getByTestId("page-permission-denied")).toHaveCount(0);
  });
});
