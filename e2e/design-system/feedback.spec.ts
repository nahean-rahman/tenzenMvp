import { expect, test } from "@playwright/test";
import { SG, expectNoAxeViolations } from "./helpers";

const URL = `${SG}/components`;

test.describe("@WF-117 toast queue and inline alerts", () => {
  test("@WF-117 toasts are announced by one persistent live region with no nested live regions (A11Y-13)", async ({
    page,
  }) => {
    await page.goto(URL);
    const region = page.getByRole("region", { name: "Notifications" });
    // The live region exists (empty) before any toast, so additions are announced reliably.
    await expect(region).toHaveAttribute("aria-live", "polite");
    await expect(region).toHaveAttribute("aria-relevant", "additions text");
    await page.locator("#wf-117").getByRole("button", { name: "Show success toast" }).click();
    const toast = region
      .locator("[data-toast]")
      .filter({ hasText: "RFQ-8821 submitted. Suppliers can now quote." });
    await expect(toast).toBeVisible();
    await page.locator("#wf-117").getByRole("button", { name: "Show error toast" }).click();
    const err = region.locator("[data-toast]").filter({ hasText: "Couldn't save the draft" });
    await expect(err).toBeVisible();
    await expect(err).toHaveAttribute("data-tone", "error");
    // Error tone is conveyed in text, not only by the icon colour.
    await expect(err).toContainText("Error: Couldn't save the draft");
    // Single mechanism: nothing inside the region is itself a live region.
    await expect(
      region.locator('[aria-live], [role="status"], [role="alert"], [role="log"]'),
    ).toHaveCount(0);
  });

  test("@WF-117 shows at most 3 toasts and queues the rest, then auto-dismisses after about 5 s", async ({
    page,
  }) => {
    await page.goto(URL);
    const region = page.getByRole("region", { name: "Notifications" });
    await page.locator("#wf-117").getByRole("button", { name: "Fire 5 toasts" }).click();
    await expect(region.locator("[data-toast]")).toHaveCount(3);
    await expect(region.getByText("Queued notification 4")).toHaveCount(0);
    // First three expire, the queued two are promoted.
    await expect(region.getByText("Queued notification 4")).toBeVisible({ timeout: 8000 });
    await expect(region.getByText("Queued notification 1")).toHaveCount(0);
    await expect(region.locator("[data-toast]")).toHaveCount(0, { timeout: 15000 });
  });

  test("@WF-117 toast can be dismissed, runs its action and pauses on hover", async ({ page }) => {
    await page.goto(URL);
    const region = page.getByRole("region", { name: "Notifications" });
    await page.locator("#wf-117").getByRole("button", { name: "Show error toast" }).click();
    await region.getByRole("button", { name: "Retry" }).click();
    await expect(region.getByText("Draft saved.")).toBeVisible();
    await region.getByRole("button", { name: "Dismiss notification" }).click();
    await expect(region.locator("[data-toast]")).toHaveCount(0);

    await page.locator("#wf-117").getByRole("button", { name: "Fire 5 toasts" }).click();
    const t = region.locator("[data-toast]").filter({ hasText: "Queued notification 1" });
    await t.hover();
    await page.waitForTimeout(5600);
    await expect(t).toBeVisible();
  });

  test("@WF-117 action and error toasts stay until dismissed (WCAG 2.2.1, A11Y-07)", async ({
    page,
  }) => {
    await page.goto(URL);
    const region = page.getByRole("region", { name: "Notifications" });
    const s = page.locator("#wf-117");
    await s.getByRole("button", { name: "Show info toast" }).click(); // has a View action
    await s.getByRole("button", { name: "Show error toast" }).click(); // error + Retry
    await s.getByRole("button", { name: "Show success toast" }).click(); // plain: 5 s
    // Keep the pointer and focus away from the toasts so nothing is paused.
    await page.mouse.move(1, 1);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    const action = region.locator("[data-toast]").filter({ hasText: "ORD-24031" });
    const error = region.locator("[data-toast]").filter({ hasText: "Couldn't save the draft" });
    const plain = region.locator("[data-toast]").filter({ hasText: "RFQ-8821 submitted" });
    await expect(plain).toHaveCount(0, { timeout: 8000 });
    await page.waitForTimeout(1500);
    await expect(action).toBeVisible();
    await expect(error).toBeVisible();
    await error.getByRole("button", { name: "Dismiss notification" }).click();
    await expect(error).toHaveCount(0);
  });

  test("@WF-117 inline alerts use the right roles and can be dismissed", async ({ page }) => {
    await page.goto(URL);
    const s = page.locator("#wf-117");
    await expect(s.getByRole("alert").filter({ hasText: "below the MOQ" })).toBeVisible();
    await expect(s.getByRole("status").filter({ hasText: "Profile saved." })).toBeVisible();
    await s.getByRole("button", { name: "Dismiss alert" }).click();
    await expect(s.getByText("Payment is arranged off-platform in V1.")).toHaveCount(0);
  });

  test("@WF-117 has no axe violations", async ({ page }) => {
    await page.goto(URL);
    await expectNoAxeViolations(page, "#wf-117");
  });
});
