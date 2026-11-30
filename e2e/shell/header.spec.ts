import { expect, test } from "@playwright/test";
import {
  BUYER_OWNER,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  isMobile,
  signIn,
  hydrated,
} from "./helpers";

const wide = (w: number | undefined) => (w ?? 1280) >= 1200;

test.describe("@WF-110 marketplace header", () => {
  test("@WF-110 visitor header: logo, categories, scoped search, no Post RFQ (D2), EN · USD, sign in and join", async ({
    page,
  }) => {
    await page.goto("/");
    await hydrated(page);
    const header = page.getByTestId("marketplace-header");
    await expect(header.getByRole("link", { name: "Tenzen home" })).toHaveAttribute("href", "/");
    await expectNoHorizontalOverflow(page);
    if (isMobile(page)) {
      // WF-111 compact header: menu + logo + search icon; desktop-only controls are hidden.
      await expect(header.getByRole("button", { name: "Open menu" })).toBeVisible();
      await expect(header.getByRole("button", { name: "Search" })).toBeVisible();
      await expect(page.getByTestId("header-search")).toBeHidden();
      await expect(page.getByTestId("header-join")).toBeHidden();
      return;
    }
    await expect(page.getByTestId("mega-menu-trigger")).toBeVisible();
    // Scoped to the header: the homepage hero (WF-001) has its own "Search in" switch.
    const scope = header.getByLabel("Search in");
    await expect(scope.locator("option")).toHaveText(["Products", "Suppliers"]);
    await expect(page.getByTestId("header-sign-in")).toHaveAttribute("href", "/auth/sign-in");
    await expect(page.getByTestId("header-join")).toHaveAttribute("href", "/auth/sign-up");
    // D2: "Post RFQ" targets /rfq/new (M3), so it stays hidden while FF_RELEASE_M3_QUOTING is off.
    await expect(header.getByRole("link", { name: "Post RFQ" })).toHaveCount(0);
    await expect(header.locator('a[href^="/rfq/new"]')).toHaveCount(0);
    if (wide(page.viewportSize()?.width)) {
      const region = page.getByTestId("region-menu-trigger");
      await expect(region).toContainText("EN · USD");
      await region.click();
      const menu = page.getByRole("menu");
      // D-04: English only, and it cannot be changed.
      await expect(menu.getByRole("menuitem", { name: /English/ })).toHaveAttribute(
        "aria-disabled",
        "true",
      );
      await expect(menu.getByRole("menuitem", { name: /USD/ })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(menu).toBeHidden();
    }
    await expectNoAxeViolations(page, "[data-testid=marketplace-header]");
  });

  test("@WF-110 header search submits the query with the chosen scope", async ({ page }) => {
    test.skip(isMobile(page), "Mobile uses the search overlay (WF-113)");
    await page.goto("/");
    await hydrated(page);
    await page.getByTestId("marketplace-header").getByLabel("Search in").selectOption("suppliers");
    await page.getByRole("searchbox", { name: "Search suppliers" }).fill("jute mills");
    await page.getByRole("searchbox", { name: "Search suppliers" }).press("Enter");
    await expect(page).toHaveURL(/\/search\?q=jute\+mills&type=suppliers$/);
  });

  test("@WF-110 signed-in header swaps sign in / join for bell, messages and the avatar menu", async ({
    page,
  }) => {
    await signIn(page, BUYER_OWNER);
    await page.goto("/");
    await hydrated(page);
    const header = page.getByTestId("marketplace-header");
    await expect(header.getByTestId("notifications-open")).toBeVisible();
    await expect(header.getByTestId("account-menu-trigger")).toBeVisible();
    await expect(page.getByTestId("header-sign-in")).toHaveCount(0);
    await expect(page.getByTestId("header-join")).toHaveCount(0);
    // D2 (review UX-6): Messages opens the buyer inquiry inbox, which ships in M3 behind FF_RELEASE_M3_QUOTING
    // (off in every environment until then), so the header has no link to it yet.
    await expect(header.getByRole("link", { name: "Messages" })).toHaveCount(0);
    await expect(header.locator('a[href^="/buyer/inquiries"]')).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page, "[data-testid=marketplace-header]");
  });
});
