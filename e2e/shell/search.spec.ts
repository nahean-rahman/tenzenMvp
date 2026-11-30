import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, isMobile, searchReady } from "./helpers";

test.describe("@WF-110 @WF-113 global search overlay", () => {
  test("@WF-113 '/' opens the overlay with the input focused; Esc closes it", async ({ page }) => {
    await page.goto("/");
    await searchReady(page);
    await page.keyboard.press("/");
    const dlg = page.getByRole("dialog", { name: "Search Tenzen" });
    await expect(dlg).toBeVisible();
    await expect(page.getByTestId("search-overlay-input")).toBeFocused();
    // The slash opened the overlay; it was not typed into the field.
    await expect(page.getByTestId("search-overlay-input")).toHaveValue("");
    if (isMobile(page)) {
      // Full-screen sheet once the pop-in animation has finished.
      await expect
        .poll(async () => (await dlg.boundingBox())?.width)
        .toBe(page.viewportSize()?.width);
      await expect
        .poll(async () => (await dlg.boundingBox())?.height)
        .toBe(page.viewportSize()?.height);
    }
    await expectNoAxeViolations(page);
    await page.keyboard.press("Escape");
    await expect(dlg).toBeHidden();
  });

  test("@WF-113 keeps focus inside while open", async ({ page }) => {
    await page.goto("/");
    await searchReady(page);
    await page.keyboard.press("/");
    const dlg = page.getByRole("dialog", { name: "Search Tenzen" });
    await expect(dlg).toBeVisible();
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press("Tab");
      const inside = await dlg.evaluate((el) => el.contains(document.activeElement));
      expect(inside).toBe(true);
    }
  });

  test("@WF-113 validates an empty query, submits to /search with the scope and remembers it locally", async ({
    page,
  }) => {
    await page.goto("/");
    await searchReady(page);
    await page.keyboard.press("/");
    const dlg = page.getByRole("dialog", { name: "Search Tenzen" });
    await expect(page.getByTestId("search-recent-empty")).toBeVisible();
    await dlg.getByRole("button", { name: "Search", exact: true }).click();
    await expect(dlg.getByRole("alert")).toHaveText(
      "Enter a product, supplier or category to search.",
    );
    await expect(page.getByTestId("search-overlay-input")).toHaveAttribute("aria-invalid", "true");

    await dlg.getByText("Suppliers", { exact: true }).click();
    await page.getByTestId("search-overlay-input").fill("terry towel");
    await page.getByTestId("search-overlay-input").press("Enter");
    await expect(page).toHaveURL(/\/search\?q=terry\+towel&type=suppliers$/);

    // Recent searches live in this browser only.
    const stored = await page.evaluate(() => window.localStorage.getItem("tz.recentSearches"));
    expect(JSON.parse(stored ?? "[]")).toEqual(["terry towel"]);
    await page.goto("/");
    await searchReady(page);
    await page.keyboard.press("/");
    await expect(page.getByTestId("search-recent").getByRole("button")).toHaveText(["terry towel"]);
    await page.getByRole("button", { name: "Clear recent searches" }).click();
    await expect(page.getByTestId("search-recent-empty")).toBeVisible();
  });

  test("@WF-113 '/' typed inside a text field does not open the overlay", async ({ page }) => {
    test.skip(isMobile(page), "The inline header search is desktop only");
    await page.goto("/");
    await searchReady(page);
    const box = page.getByRole("searchbox", { name: "Search products" });
    await box.pressSequentially("a/b");
    await expect(box).toHaveValue("a/b");
    await expect(page.getByRole("dialog", { name: "Search Tenzen" })).toHaveCount(0);
  });
});
