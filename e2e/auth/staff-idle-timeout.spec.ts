// Staff session idle timeout UX (WF-057 states, spec 06 §1, BR-AUTH-02, F-AUTH-08, QA-01).
// The server's injectable clock is not reachable from the browser, so the client timeline is shortened with the
// test-only query parameters tzIdleRemaining / tzIdleWarning, which the console shell honours only when APP_ENV=test.
// A deployed app ignores them, so remote runs move the page clock instead (openWithIdleWarning in ./helpers).
// The server-side limit itself is real: the "server is authoritative" case ages the session row in the database.
import { expect, test, type Page } from "@playwright/test";
import { NEEDS_DB, NEEDS_STAFF_FIXTURE, REMOTE, STAFF_FIXTURE_AVAILABLE } from "../remote";
import {
  db,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  isolateClient,
  openWithIdleWarning,
  runOutIdleLimit,
} from "./helpers";
import { enrolledStaffSession, releaseStaffFixtures } from "./staff-api";

// T6-17: TSUP-04 removes this worker's staff fixture namespaces (no-op without the test-support API).
test.afterAll(async () => releaseStaffFixtures());

const dialog = (page: Page) => page.getByRole("alertdialog", { name: "Your session is about to end" });

async function expectSignedOut(page: Page) {
  const me = await page.request.get("/api/v1/me");
  expect(me.status()).toBe(401);
}

test.describe("@WF-057 staff session timeout", () => {
  test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);
  test.beforeEach(async ({ page }) => {
    await isolateClient(page);
  });

  test("@WF-057 warns before the 30-minute idle limit; Stay Signed In refreshes the session through ME-01", async ({
    page,
  }) => {
    await enrolledStaffSession(page, ["operations"], "idle-stay");
    // The page renders with ~1800 s left; a 1799 s warning lead opens the warning within a second or two.
    const opened = await openWithIdleWarning(page, "/admin", "tzIdleWarning=1799");
    const d = dialog(page);
    await expect(d).toBeVisible();
    await expect(d.getByText("For security, staff sessions end after 30 minutes without activity.")).toBeVisible();
    await expect(d.getByTestId("idle-countdown")).toHaveText(/^\d+:\d{2}$/);
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    const refreshed = page.waitForResponse((r) => r.url().endsWith("/api/v1/me") && r.request().method() === "GET");
    await d.getByRole("button", { name: "Stay Signed In" }).click();
    const res = await refreshed;
    expect(res.status()).toBe(200);
    expect(Number(res.headers()["x-session-idle-remaining"])).toBeGreaterThan(1700);
    await expect(d).toBeHidden();
    // The refreshed window (about 30 minutes) replaces the shortened test timeline: no new warning.
    await page.waitForTimeout(2500);
    await expect(d).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`${opened.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`));
  });

  test("@WF-057 at the limit the console signs out and opens its sign-in with the timeout notice, returning to the page", async ({
    page,
  }) => {
    await enrolledStaffSession(page, ["support"], "idle-expire");
    await openWithIdleWarning(page, "/support", "tzIdleRemaining=4&tzIdleWarning=3");
    await expect(dialog(page)).toBeVisible();
    await runOutIdleLimit(page);
    await expect(page).toHaveURL(/\/support\/sign-in\?next=%2Fsupport&reason=timeout$/, { timeout: 15_000 });
    await expect(page.getByText("You were signed out after 30 minutes of inactivity.")).toBeVisible();
    await expectSignedOut(page);
    await expectNoAxeViolations(page);
  });

  test("@WF-057 the server is authoritative: a session idle for more than 30 minutes is refused and the console signs out", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const u = await enrolledStaffSession(page, ["finance"], "idle-server");
    await page.goto("/admin/users?tzIdleWarning=1799");
    const d = dialog(page);
    await expect(d).toBeVisible();
    // The server last saw this session 31 minutes ago.
    await db.session.updateMany({
      where: { userId: u.id },
      data: { lastActiveAt: new Date(Date.now() - 31 * 60_000) },
    });
    await d.getByRole("button", { name: "Stay Signed In" }).click();
    await expect(page).toHaveURL(/\/admin\/sign-in\?next=%2Fadmin%2Fusers&reason=timeout$/);
    await expect(page.getByText("You were signed out after 30 minutes of inactivity.")).toBeVisible();
    await expectSignedOut(page);
  });

  test("@WF-057 Sign Out in the warning ends the session", async ({ page }) => {
    await enrolledStaffSession(page, ["super_admin"], "idle-signout");
    await openWithIdleWarning(page, "/admin", "tzIdleWarning=1799");
    const d = dialog(page);
    await expect(d).toBeVisible();
    await d.getByRole("button", { name: "Sign Out" }).click();
    await expect(page).toHaveURL(/\/admin\/sign-in$/);
    await expectSignedOut(page);
  });

  test("@WF-057 navigating inside the console refreshes the idle window (ME-01)", async ({ page }) => {
    await enrolledStaffSession(page, ["operations"], "idle-nav");
    await page.goto("/admin/users");
    await expect(page.locator("html[data-search-ready]")).toHaveCount(1);
    const touched = page.waitForResponse((r) => r.url().endsWith("/api/v1/me") && r.request().method() === "GET");
    // A client-side navigation (the console logo links to the console home).
    await page.getByTestId("portal-topbar").getByRole("link", { name: /home$/ }).click();
    await expect(page).toHaveURL(/\/admin$/);
    const res = await touched;
    expect(res.status()).toBe(200);
    expect(res.headers()["x-session-idle-remaining"]).toMatch(/^\d+$/);
  });
});
