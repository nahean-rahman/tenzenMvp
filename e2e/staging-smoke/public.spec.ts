// Staging smoke (T6-19, CTO D1) for public screens whose full specs build their listings in the database and skip
// remotely: a guest opens the screen over the seeded catalogue at 375 and 1280. Seed rows are only read.
import { expect, test } from "@playwright/test";
import { expectScreen, smokeWidths } from "./harness";

test.describe("@WF-004 staging smoke: search results list view", () => {
  test("@WF-004 a guest's search in List view renders list rows with PRD ids, no error state", async ({ page }) => {
    smokeWidths(375, 1280);
    await expectScreen(page, "/search?q=jute&view=list", "Sourcing Discovery");
    await expect(page.getByTestId("search-loading")).toHaveCount(0, { timeout: 20_000 });
    const list = page.getByTestId("search-results");
    await expect(list).toHaveAttribute("data-view", "list");
    const rows = list.locator('article[data-variant="list"]');
    await expect(rows.first()).toBeVisible();
    await expect(rows.first()).toContainText(/PRD-\d+/);
  });
});
