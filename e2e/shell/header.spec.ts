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
  test("@WF-110 visitor header: logo, categories, scoped search, Post RFQ (M3 switch on), EN · USD, sign in and join", async ({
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
    // D2 / ADR-007 §8 amendment: FF_RELEASE_M3_QUOTING ships on (T3-30), so "Post RFQ" → /rfq/new is in the header,
    // shown from the lg breakpoint (1024 px; the drawer and footer carry it below), and its target renders.
    const postRfq = header.getByTestId("header-post-rfq");
    await expect(postRfq).toHaveAttribute("href", "/rfq/new");
    await expect(header.locator('a[href^="/rfq/new"]')).toHaveCount(1);
    if ((page.viewportSize()?.width ?? 1280) >= 1024) {
      await expect(postRfq).toBeVisible();
      await expect(postRfq).toHaveText("Post RFQ");
    } else {
      await expect(postRfq).toBeHidden();
    }
    const rfqPage = await page.request.get("/rfq/new");
    expect(rfqPage.status()).toBe(200);
    expect(await rfqPage.text()).toContain("Sign in to post an RFQ");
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
    // D2 (review UX-6) / ADR-007 §8 amendment: Messages opens the buyer inquiry inbox (WF-019), which ships with
    // FF_RELEASE_M3_QUOTING, on since T3-30. Shown from 768 px (the bottom nav and sidebar carry it below).
    const messages = header.locator('a[href="/buyer/inquiries"]');
    await expect(messages).toHaveCount(1);
    if (isMobile(page)) await expect(messages).toBeHidden();
    else await expect(header.getByRole("link", { name: "Messages" })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page, "[data-testid=marketplace-header]");
    // Its target renders for the buyer.
    if (isMobile(page)) await page.goto("/buyer/inquiries");
    else await messages.click();
    await expect(page).toHaveURL(/\/buyer\/inquiries$/);
    await expect(
      page.getByTestId("inquiry-list").getByRole("heading", { level: 1, name: "Inquiries" }),
    ).toBeVisible();
  });
});
