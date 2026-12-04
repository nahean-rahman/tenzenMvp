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

    // ADR-007 §8 amendment (T3-30, f6f68ad, 43eb8a7): the sidebar follows the release switches. the M3 switch
    // is on, so Sell holds Inquiries / RFQ Marketplace / Quotations. the M4 switch ships on too (T4-36, CTO
    // D11), so Fulfil (Orders, Shipping) is shown (it was hidden before). M5 D1 (T5-19): the M5 release switch ships
    // on (removed in T6-00), so Money (Finance, Payment history, Invoices), Help (Support, F-SUP-08) and Account (Notifications,
    // Settings) are shown too; before T5-19 this asserted them hidden (the expected behaviour changed by D1).
    const groups = ["Overview", "Sell", "Fulfil", "Money", "Company", "Help", "Account"];
    const m5 = [
      ["Finance", "/supplier/finance"],
      ["Payment history", "/supplier/finance/payouts"],
      ["Invoices", "/supplier/finance/invoices"],
      ["Support", "/supplier/support"],
      ["Notifications", "/supplier/notifications"],
      ["Settings", "/supplier/settings/profile"],
    ] as const;
    const sell = ["Products", "Inquiries", "RFQ Marketplace", "Quotations"];
    const fulfil = [
      ["Orders", "/supplier/orders"],
      ["Shipping", "/supplier/shipments"],
    ] as const;
    if (isMobile(page)) {
      await expect(page.getByTestId("portal-sidebar")).toBeHidden();
      await page.getByTestId("portal-menu-open").click();
      const drawer = page.getByRole("dialog", { name: "Supplier menu" });
      await expect(drawer.getByRole("heading", { level: 3 })).toHaveText(groups);
      for (const name of sell) await expect(drawer.getByRole("link", { name })).toBeVisible();
      for (const [name, href] of fulfil)
        await expect(drawer.getByRole("link", { name, exact: true })).toHaveAttribute("href", href);
      for (const [name, href] of m5)
        await expect(drawer.getByRole("link", { name, exact: true })).toHaveAttribute("href", href);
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
    await expect(lists.nth(1).getByRole("link")).toHaveText(sell);
    await expect(lists.nth(2).getByRole("link")).toHaveText(fulfil.map(([name]) => name));
    for (const [name, href] of fulfil)
      await expect(side.getByRole("link", { name, exact: true })).toHaveAttribute("href", href);
    for (const [name, href] of m5)
      await expect(side.getByRole("link", { name, exact: true })).toHaveAttribute("href", href);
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
    // T4-24: the WF-024 dashboard replaced the M2 placeholder (its own spec: e2e/buyer/wf-024-dashboard.spec.ts).
    await expect(
      page.getByTestId("buyer-dashboard").getByRole("heading", { level: 1, name: /^Welcome back/ }),
    ).toBeVisible();
    if (isMobile(page)) {
      await expect(page.getByTestId("bottom-nav")).toBeVisible();
      await expect(page.getByTestId("portal-sidebar")).toBeHidden();
    } else {
      await expect(page.getByTestId("bottom-nav")).toBeHidden();
      await expect(page.getByTestId("portal-sidebar")).toBeVisible();
    }
    // D2 (review UX-6) and M5 D1 (T5-19): the notification centre ships with M5 and the switch is on, so the sidebar
    // links it from 768 px (before T5-19 this asserted no link; the expected behaviour changed by D1).
    if (!isMobile(page))
      await expect(page.getByTestId("portal-sidebar").locator('a[href="/buyer/notifications"]')).toHaveCount(1);
    // ADR-007 §8 amendments: the M3 switch ships on (T3-30), so the M3 pages are linked: the sidebar's
    // Sourcing group (Inquiries, RFQs, Quotations) from 768 px, the bottom nav's RFQs slot below it, and the avatar
    // menu's RFQs everywhere. the M4 switch ships on (T4-36, CTO D11; hidden before), so the sidebar's Orders
    // group (Orders, Shipments), the bottom nav's Orders slot and the avatar menu's Orders appear as well. Each target
    // is opened below.
    if (!isMobile(page)) {
      const side = page.getByTestId("portal-sidebar");
      await expect(side.getByRole("link")).toHaveText([
        "Dashboard",
        "Inquiries",
        "RFQs",
        "Quotations",
        "Orders",
        "Shipments",
        // M5 D1 (T5-19): Invoices (WF-028) and Notifications ship with the M5 switch on.
        "Invoices",
        "Saved",
        "Recently viewed",
        "Notifications",
        "Settings",
        "Support",
      ]);
      for (const [name, href] of [
        ["Inquiries", "/buyer/inquiries"],
        ["RFQs", "/buyer/rfqs"],
        ["Quotations", "/buyer/quotations"],
        ["Orders", "/buyer/orders"],
        ["Shipments", "/buyer/shipments"],
        ["Invoices", "/buyer/invoices"],
        ["Notifications", "/buyer/notifications"],
      ] as const)
        await expect(side.getByRole("link", { name, exact: true })).toHaveAttribute("href", href);
    } else {
      await expect(
        page.getByTestId("bottom-nav").getByRole("link", { name: "RFQs" }),
      ).toHaveAttribute("href", "/buyer/rfqs");
      await expect(
        page.getByTestId("bottom-nav").getByRole("link", { name: "Orders" }),
      ).toHaveAttribute("href", "/buyer/orders");
    }
    await page.getByTestId("account-menu-trigger").click();
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitem", { name: "Saved" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Orders" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "RFQs" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expectNoHorizontalOverflow(page);

    for (const [href, testId, h1] of [
      ["/buyer/inquiries", "inquiry-list", "Inquiries"],
      ["/buyer/rfqs", "rfq-list", "My RFQs"],
      ["/buyer/quotations", "quotation-list", "Quotations"],
      ["/buyer/orders", "order-list", "Orders"],
      ["/buyer/shipments", "shipment-list", "Shipments"],
    ] as const) {
      const res = await page.goto(href);
      expect(res?.status(), href).toBe(200);
      await expect(
        page.getByTestId(testId).getByRole("heading", { level: 1, name: h1 }),
      ).toBeVisible();
    }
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
