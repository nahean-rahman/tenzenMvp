import { expect, test } from "@playwright/test";
import {
  BUYER_OWNER,
  SUPPLIER_OWNER,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  hydrated,
  isMobile,
  signIn,
} from "./helpers";

// The portal top bar is the WF-110 "Supplier portal / Admin console" header variant; the drawer and bottom nav
// are the WF-111 mobile variants.
test.describe("@WF-110 @WF-111 portal shell", () => {
  test("@WF-110 @WF-111 supplier portal: app chip, scoped search, charcoal sidebar with spec 03 groups", async ({
    page,
  }) => {
    await signIn(page, SUPPLIER_OWNER);
    await page.goto("/supplier");
    await hydrated(page);
    await expect(page.getByTestId("app-chip")).toHaveText("Supplier");
    await expect(page.getByRole("heading", { level: 1, name: "Supplier dashboard" })).toBeVisible();
    // UX WF-110: plain "coming soon" copy (no internal milestone codes) and one next step.
    await expect(
      page.getByRole("heading", { name: "Your dashboard is coming soon" }),
    ).toBeVisible();
    await expect(page.getByTestId("portal-main")).not.toContainText(/\bM\d\b/);
    await expect(page.getByTestId("placeholder-action")).toHaveText("Visit the Help Center");
    await expect(page.getByTestId("placeholder-action")).toHaveAttribute("href", "/help");
    await expectNoHorizontalOverflow(page);

    const groups = ["Overview", "Sell", "Fulfil", "Money", "Company", "Help"];
    if (isMobile(page)) {
      await expect(page.getByTestId("portal-sidebar")).toBeHidden();
      await page.getByTestId("portal-menu-open").click();
      const drawer = page.getByRole("dialog", { name: "Supplier menu" });
      await expect(drawer.getByRole("heading", { level: 3 })).toHaveText(groups);
      await expect(drawer.getByRole("link", { name: "Dashboard" })).toHaveAttribute(
        "aria-current",
        "page",
      );
      await expectNoAxeViolations(page);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("portal-menu-open")).toBeFocused();
      return;
    }
    const side = page.getByTestId("portal-sidebar");
    await expect(side).toBeVisible();
    await expect(side.getByRole("heading", { level: 2 })).toHaveText(groups);
    const active = side.getByRole("link", { name: "Dashboard" });
    await expect(active).toHaveAttribute("aria-current", "page");
    await expect(active.getByTestId("nav-active-indicator")).toHaveCSS(
      "background-color",
      "rgb(238, 108, 41)", // --brand-orange
    );
    await expect(side).toHaveCSS("background-color", "rgb(40, 43, 43)"); // --night (charcoal)
    await expect(
      page.getByRole("search", { name: "Search your products" }).getByRole("searchbox"),
    ).toBeVisible();
    await expectNoAxeViolations(page);

    // Collapsible, remembered across page loads. A11Y-14: one static name, the state is aria-pressed.
    const toggle = page.getByRole("button", { name: "Collapse sidebar" });
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await page.getByTestId("sidebar-toggle").click();
    await expect(side).toHaveAttribute("data-collapsed", "true");
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(side.getByRole("link", { name: "Products" })).toBeVisible();
    await page.reload();
    await hydrated(page);
    await expect(page.getByTestId("portal-sidebar")).toHaveAttribute("data-collapsed", "true");
    await page.getByRole("button", { name: "Collapse sidebar", pressed: true }).click();
    await expect(page.getByTestId("portal-sidebar")).toHaveAttribute("data-collapsed", "false");
  });

  test("@WF-111 buyer workspace keeps the bottom nav on phones and the sidebar on desktop", async ({
    page,
  }) => {
    await signIn(page, BUYER_OWNER);
    await page.goto("/buyer");
    await hydrated(page);
    await expect(page.getByTestId("app-chip")).toHaveText("Buyer");
    await expect(
      page.getByRole("heading", { name: "Your dashboard is coming soon" }),
    ).toBeVisible();
    await expect(page.getByTestId("placeholder-action")).toHaveText("Browse the Marketplace");
    if (isMobile(page)) {
      await expect(page.getByTestId("bottom-nav")).toBeVisible();
      await expect(page.getByTestId("portal-sidebar")).toBeHidden();
    } else {
      await expect(page.getByTestId("bottom-nav")).toBeHidden();
      await expect(page.getByTestId("portal-sidebar")).toBeVisible();
    }
    await expectNoHorizontalOverflow(page);
  });

  test("@WF-122 unknown portal paths stay inside the guarded portal and show the 404", async ({
    page,
  }) => {
    await signIn(page, SUPPLIER_OWNER);
    const res = await page.goto("/supplier/no-such-section");
    expect(res?.status()).toBe(404);
    await expect(page.getByTestId("app-chip")).toHaveText("Supplier");
    await expect(page.getByTestId("not-found").getByRole("heading", { level: 1 })).toHaveText(
      "We couldn't find that page",
    );
    await expect(page.getByTestId("marketplace-header")).toHaveCount(0);
  });
});
