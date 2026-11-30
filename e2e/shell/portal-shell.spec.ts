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
    // M1 replaced the placeholder with the WF-035 dashboard (e2e/supplier/dashboard.spec.ts covers its content).
    await expect(
      page.getByRole("heading", { level: 1, name: "Welcome back, Kamal" }),
    ).toBeVisible();
    await expect(page.getByTestId("portal-main")).not.toContainText(/\bM\d\b/);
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
    // A11Y-09 (M2 accessibility review): group titles name their lists instead of being h2s that preceded the
    // page h1, so the groups are checked as named lists (same titles, same order).
    await expect(side.getByRole("heading")).toHaveCount(0);
    const lists = side.getByRole("list");
    await expect(lists).toHaveCount(groups.length);
    for (const [i, g] of groups.entries())
      await expect(lists.nth(i)).toHaveAccessibleName(new RegExp(`^${g}$`, "i"));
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
    // D2 (review UX-6): no sidebar, drawer, bottom-nav or avatar-menu link to a page that ships in M3 / M4 / M5.
    const unbuilt = [
      "/buyer/inquiries",
      "/buyer/rfqs",
      "/buyer/quotations",
      "/buyer/orders",
      "/buyer/shipments",
    ];
    const selector = unbuilt.map((h) => `a[href^="${h}"]`).join(", ");
    await expect(page.locator(selector)).toHaveCount(0);
    if (!isMobile(page)) {
      await expect(
        page.getByTestId("portal-sidebar").locator('a[href="/buyer/notifications"]'),
      ).toHaveCount(0);
      await expect(page.getByTestId("portal-sidebar").getByRole("link")).toContainText([
        "Dashboard",
        "Saved",
        "Recently viewed",
        "Settings",
        "Support",
      ]);
    }
    await page.getByTestId("account-menu-trigger").click();
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitem", { name: "Saved" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Orders" })).toHaveCount(0);
    await expect(menu.getByRole("menuitem", { name: "RFQs" })).toHaveCount(0);
    await page.keyboard.press("Escape");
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
