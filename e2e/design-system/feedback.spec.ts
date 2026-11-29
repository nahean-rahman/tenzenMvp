import { expect, test } from "@playwright/test";
import { SG, expectNoAxeViolations } from "./helpers";

const URL = `${SG}/components`;

test.describe("@WF-117 toast queue and inline alerts", () => {
  test("@WF-117 a toast appears in an aria-live region and is announced by role", async ({
    page,
  }) => {
    await page.goto(URL);
    const region = page.getByRole("region", { name: "Notifications" });
    await expect(region).toHaveAttribute("aria-live", "polite");
    await page.locator("#wf-117").getByRole("button", { name: "Show success toast" }).click();
    const toast = region
      .getByRole("status")
      .filter({ hasText: "RFQ-8821 submitted. Suppliers can now quote." });
    await expect(toast).toBeVisible();
    await page.locator("#wf-117").getByRole("button", { name: "Show error toast" }).click();
    await expect(
      region.getByRole("alert").filter({ hasText: "Couldn't save the draft" }),
    ).toBeVisible();
  });

  test("@WF-117 shows at most 3 toasts and queues the rest, then auto-dismisses after about 5 s", async ({
    page,
  }) => {
    await page.goto(URL);
    const region = page.getByRole("region", { name: "Notifications" });
    await page.locator("#wf-117").getByRole("button", { name: "Fire 5 toasts" }).click();
    await expect(region.getByRole("status")).toHaveCount(3);
    await expect(region.getByText("Queued notification 4")).toHaveCount(0);
    // First three expire, the queued two are promoted.
    await expect(region.getByText("Queued notification 4")).toBeVisible({ timeout: 8000 });
    await expect(region.getByText("Queued notification 1")).toHaveCount(0);
    await expect(region.getByRole("status")).toHaveCount(0, { timeout: 15000 });
  });

  test("@WF-117 toast can be dismissed, runs its action and pauses on hover", async ({ page }) => {
    await page.goto(URL);
    const region = page.getByRole("region", { name: "Notifications" });
    await page.locator("#wf-117").getByRole("button", { name: "Show error toast" }).click();
    await region.getByRole("button", { name: "Retry" }).click();
    await expect(region.getByText("Draft saved.")).toBeVisible();
    await region.getByRole("button", { name: "Dismiss notification" }).click();
    await expect(region.getByRole("status")).toHaveCount(0);

    await page.locator("#wf-117").getByRole("button", { name: "Show info toast" }).click();
    const t = region.getByRole("status").filter({ hasText: "ORD-24031" });
    await t.hover();
    await page.waitForTimeout(5600);
    await expect(t).toBeVisible();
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
