// WF-114 states not covered by notifications.spec.ts: empty (a real account with no notifications), error with a
// reference and Try Again, and opening an item (NTF-03 marks it read, then navigates to its link). (QA)
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { FIXTURE_ACCOUNTS_AVAILABLE, NEEDS_DB, NEEDS_FIXTURE_ACCOUNT, REMOTE, authPost } from "../remote";
import { TEST_PASSWORD, db, isolateClient } from "../auth/helpers";
import { newBuyerAccount, releaseStaffFixtures } from "../auth/staff-api";
import { expectNoAxeViolations, hydrated } from "./helpers";

test.skip(!FIXTURE_ACCOUNTS_AVAILABLE, NEEDS_FIXTURE_ACCOUNT);
// T6-17: TSUP-04 removes this worker's fixture namespaces (no-op without the test-support API).
test.afterAll(async () => releaseStaffFixtures());

async function signInFresh(page: Page) {
  await isolateClient(page);
  const u = await newBuyerAccount("ntfstate");
  const res = await authPost(page.request, "/api/auth/sign-in/email", {
    data: { email: u.email, password: TEST_PASSWORD },
  });
  expect(res.status()).toBe(200);
  return u;
}

test.describe("@WF-114 notifications panel states", () => {
  test("@WF-114 empty state for an account with no notifications; Mark All as Read explains why it is disabled", async ({
    page,
  }) => {
    await signInFresh(page);
    await page.goto("/");
    await hydrated(page);
    await expect(page.getByTestId("notifications-badge")).toHaveCount(0);
    await page.getByTestId("notifications-open").click();
    const panel = page.getByRole("dialog", { name: "Notifications" });
    await expect(panel.getByTestId("notifications-loading")).toHaveCount(0);
    await expect(panel.getByText("No notifications yet")).toBeVisible();
    await expect(panel.getByRole("button", { name: "Mark All as Read" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await panel.getByRole("tab", { name: "Unread" }).click();
    await expect(panel.getByText("You're all caught up")).toBeVisible();
    await expectNoAxeViolations(page);
  });

  test("@WF-114 error state shows a reference and Try Again recovers", async ({ page }) => {
    await signInFresh(page);
    await page.goto("/");
    await hydrated(page);
    let fail = true;
    await page.route(/\/api\/v1\/notifications\?/, async (route) => {
      if (!fail) return route.fallback();
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        headers: { "x-request-id": "req_qa_ntf_500" },
        body: JSON.stringify({
          error: { code: "INTERNAL", message: "Something went wrong.", requestId: "req_qa_ntf_500" },
        }),
      });
    });
    await page.getByTestId("notifications-open").click();
    const panel = page.getByRole("dialog", { name: "Notifications" });
    const err = panel.getByTestId("notifications-error").first();
    await expect(err).toBeVisible();
    await expect(err).toContainText("We couldn't load your notifications.");
    await expect(err).toContainText("req_qa_ntf_500");
    await expectNoAxeViolations(page);
    fail = false;
    await err.getByRole("button", { name: "Try Again" }).click();
    await expect(panel.getByTestId("notifications-error")).toHaveCount(0);
    await expect(panel.getByText("No notifications yet")).toBeVisible();
  });

  test("@WF-114 opening an unread notification marks it read (NTF-03) and goes to its link", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const u = await signInFresh(page);
    const n = await db.notification.create({
      data: {
        id: randomUUID(),
        userId: u.id,
        type: "quotation.received",
        title: "QA: new quotation on RFQ-8821 (fictional)",
        body: "Fictional test notification",
        link: "/buyer",
      },
    });
    await page.goto("/");
    await hydrated(page);
    await expect(page.getByTestId("notifications-badge")).toHaveText("1");
    await page.getByTestId("notifications-open").click();
    const panel = page.getByRole("dialog", { name: "Notifications" });
    await panel.getByRole("button", { name: /QA: new quotation on RFQ-8821/ }).click();
    await expect(page).toHaveURL(/\/buyer$/);
    await expect
      .poll(async () => (await db.notification.findUniqueOrThrow({ where: { id: n.id } })).readAt)
      .not.toBeNull();
    await expect(page.getByTestId("notifications-badge")).toHaveCount(0);
  });
});
