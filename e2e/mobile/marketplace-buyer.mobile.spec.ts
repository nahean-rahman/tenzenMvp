import { expect, test, type Page } from "@playwright/test";
import { isolateClient } from "../auth/helpers";
import { BUYER_OWNER, signIn } from "../shell/helpers";

// Mobile audit, Marketplace + Buyer (docs/MOBILE_AUDIT_MARKETPLACE_BUYER.md). Runs only in the opt-in phone projects
// (playwright.config.ts: mobile-webkit-375/430 = iPhone 13 in WebKit, mobile-chromium-375/430 = Pixel 7 in Chromium):
//   E2E_MOBILE=1 pnpm e2e e2e/mobile/marketplace-buyer.mobile.spec.ts
// Against a running server instead of a fresh build: add PLAYWRIGHT_BASE_URL=http://localhost:<port>.
// Engine emulation with touch and a mobile user agent, not physical devices.

const PUBLIC = [
  "/",
  "/about",
  "/contact",
  "/how-it-works",
  "/trade-assurance",
  "/sell",
  "/help",
  "/help/sending-a-product-inquiry",
  "/suppliers",
  "/suppliers/featured",
  "/legal/terms",
  "/legal/privacy",
  "/legal/verification-criteria",
  "/c/garments-textiles",
  "/c/garments-textiles/knitwear",
  "/collections/eco-jute-essentials",
  "/p/ring-spun-cotton-bath-towel-500-gsm-70x140cm-PRD-5602",
  "/p/no-such-product-PRD-999999",
  "/s/ananta-apparels-SUP-1002",
  "/s/no-such-supplier-SUP-999999",
  "/search?q=cotton",
  "/search?q=zzzqqq",
  "/search?q=jute&type=suppliers",
  "/rfq/new",
  "/auth/sign-in",
  "/auth/sign-up",
  "/auth/forgot",
  "/auth/reset",
  "/auth/verify-email",
  "/maintenance",
] as const;

const BUYER = [
  "/onboarding/buyer",
  "/buyer",
  "/buyer/orders",
  "/buyer/orders/new?from=cart",
  "/buyer/rfqs",
  "/buyer/rfqs/new",
  "/buyer/inquiries",
  "/buyer/quotations",
  "/buyer/invoices",
  "/buyer/shipments",
  "/buyer/saved",
  "/buyer/recent",
  "/buyer/notifications",
  "/buyer/support",
  "/buyer/support/new",
  "/buyer/settings",
  "/buyer/settings/profile",
  "/buyer/settings/company",
  "/buyer/settings/addresses",
  "/buyer/settings/team",
  "/buyer/settings/security",
  "/buyer/settings/notifications",
  "/buyer/settings/region",
] as const;

/** Detail pages: the first record linked from each list (seed ids differ between databases). */
const DETAILS = [
  {
    list: "/buyer/orders",
    prefix: "/buyer/orders/ORD-",
    re: /^\/buyer\/orders\/ORD-\d+$/,
    extra: ["", "/dispute"],
  },
  {
    list: "/buyer/rfqs",
    prefix: "/buyer/rfqs/RFQ-",
    re: /^\/buyer\/rfqs\/RFQ-\d+$/,
    extra: ["", "/compare"],
  },
  {
    list: "/buyer/inquiries",
    prefix: "/buyer/inquiries/INQ-",
    re: /^\/buyer\/inquiries\/INQ-\d+$/,
    extra: [""],
  },
  {
    list: "/buyer/shipments",
    prefix: "/buyer/shipments/SHP-",
    re: /^\/buyer\/shipments\/SHP-\d+$/,
    extra: [""],
  },
  {
    list: "/buyer/support",
    prefix: "/buyer/support/TKT-",
    re: /^\/buyer\/support\/TKT-\d+$/,
    extra: [""],
  },
] as const;

/** Brief rule 1: the page never scrolls sideways (tables scroll inside their own box). */
async function expectNoPageOverflow(page: Page) {
  const m = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    inner: window.innerWidth,
  }));
  expect(m.scroll, "document scrollWidth vs innerWidth").toBeLessThanOrEqual(m.inner + 1);
}

/**
 * Brief rule 4: iOS Safari zooms the page when a control under 16px gets focus. Every control a user can focus
 * (rendered, not aria-hidden, not tabindex=-1 and off-screen like the contact honeypot) must be 16px or larger.
 */
async function expectNoZoomingInputs(page: Page) {
  const small = await page.evaluate(() =>
    [
      ...document.querySelectorAll<HTMLElement>(
        "input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]), select, textarea",
      ),
    ]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        if (r.width <= 2 || r.height <= 2) return false; // Radix's 1px native <select> mirror, hidden fields
        if (el.closest("[aria-hidden=true]")) return false;
        if (el.tabIndex < 0 && (r.right < 0 || r.left > window.innerWidth)) return false; // honeypot
        const cs = getComputedStyle(el);
        return cs.visibility !== "hidden" && parseFloat(cs.fontSize) < 16;
      })
      .map(
        (el) =>
          `${el.tagName.toLowerCase()}#${el.id || (el as HTMLInputElement).name} ${getComputedStyle(el).fontSize}`,
      ),
  );
  expect(small, "controls under 16px (iOS focus zoom)").toEqual([]);
}

async function open(page: Page, path: string) {
  const res = await page.goto(path);
  expect(res?.status() ?? 0, `${path} status`).toBeLessThan(500);
  // Marketplace and buyer pages mark <html data-search-ready> once hydrated, the auth screens data-auth-ready; the
  // maintenance page is static.
  if (path !== "/maintenance")
    await expect(page.locator("html[data-search-ready], html[data-auth-ready]")).toHaveCount(1);
}

test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

test.describe("mobile marketplace (visitor)", () => {
  for (const path of PUBLIC) {
    test(`no overflow, no zooming inputs: ${path}`, async ({ page }) => {
      await open(page, path);
      await expectNoPageOverflow(page);
      await expectNoZoomingInputs(page);
    });
  }

  test("bottom nav labels are at least 12px and its slots at least 44px tall", async ({ page }) => {
    await open(page, "/");
    const nav = page.getByTestId("bottom-nav");
    await expect(nav).toBeVisible();
    const items = nav.locator("li > a, li > button");
    await expect(items).toHaveCount(5);
    for (const item of await items.all()) {
      const fs = await item.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      expect(fs).toBeGreaterThanOrEqual(12);
      const box = (await item.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
  });

  test("PDP 404 search input is 16px (no iOS zoom)", async ({ page }) => {
    await page.goto("/p/no-such-product-PRD-999999");
    const input = page.locator("#pdp-404-q");
    await expect(input).toBeVisible();
    expect(await input.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBe(16);
  });

  test("a tap anywhere on a radio row selects it (sign-up account type)", async ({ page }) => {
    await open(page, "/auth/sign-up");
    const radio = page.getByRole("radio").nth(1);
    await expect(radio).toBeVisible();
    await expect(radio).toHaveAttribute("aria-checked", "false");
    const row = radio.locator("xpath=..");
    const rowBox = (await row.boundingBox())!;
    expect(rowBox.height).toBeGreaterThanOrEqual(44);
    // Bottom-right corner of the row: away from the circle and the label text (WebKit's touch adjustment would snap a
    // tap near the label onto it).
    await page.touchscreen.tap(rowBox.x + rowBox.width - 4, rowBox.y + rowBox.height - 3);
    await expect(radio).toHaveAttribute("aria-checked", "true");
  });

  test("mobile menu, search overlay and filter sheet fit the screen and close", async ({
    page,
  }) => {
    await open(page, "/search?q=cotton");
    const vw = page.viewportSize()!.width;
    const check = async (trigger: () => Promise<void>, name: RegExp) => {
      await trigger();
      const dlg = page.getByRole("dialog", { name });
      await expect(dlg).toBeVisible();
      const vh = page.viewportSize()!.height;
      // Polled: the enter animation (slide / pop-in) settles over a few frames.
      await expect
        .poll(async () => {
          const b = await dlg.boundingBox();
          return (
            !!b && b.x >= -1 && b.x + b.width <= vw + 1 && b.y >= -1 && b.y + b.height <= vh + 1
          );
        }, "dialog lies inside the viewport")
        .toBe(true);
      await expectNoZoomingInputs(page);
      await page.keyboard.press("Escape");
      await expect(dlg).toBeHidden();
    };
    await check(() => page.getByRole("button", { name: "Open menu" }).click(), /menu|Tenzen/i);
    await check(
      () => page.getByTestId("bottom-nav").getByRole("button", { name: "Search" }).click(),
      /Search Tenzen/,
    );
    await check(() => page.getByRole("button", { name: /^Filters/ }).click(), /Filters/);
  });

  test("bottom-sheet dialogs cap at 85% of the visible (dynamic) viewport height", async ({
    page,
  }) => {
    await open(page, "/search?q=cotton");
    await page.getByRole("button", { name: "Save This Search" }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg).toBeVisible();
    // dvh, not vh: iOS Safari's vh ignores its toolbar. Emulation cannot show the toolbar, so check the rule itself.
    await expect(dlg).toHaveClass(/max-h-\[85dvh\]/);
    const box = (await dlg.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    await page.keyboard.press("Escape");
    await expect(dlg).toBeHidden();
  });
});

test.describe("mobile buyer app (signed in)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, BUYER_OWNER);
  });

  for (const path of BUYER) {
    test(`no overflow, no zooming inputs: ${path}`, async ({ page }) => {
      await open(page, path);
      expect(new URL(page.url()).pathname, "stays in the buyer app").not.toMatch(/^\/auth\//);
      await expectNoPageOverflow(page);
      await expectNoZoomingInputs(page);
    });
  }

  for (const d of DETAILS) {
    test(`no overflow, no zooming inputs: detail pages from ${d.list}`, async ({ page }) => {
      await open(page, d.list);
      // Lists load their rows on the client: wait for the first record link.
      const links = page.locator(`main a[href^="${d.prefix}"]`);
      await expect(links.first()).toBeAttached({ timeout: 20_000 });
      const hrefs = await links.evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
      const first = hrefs.find((h) => d.re.test(h));
      expect(first, `a seeded record is linked from ${d.list}`).toBeTruthy();
      for (const suffix of d.extra) {
        await open(page, `${first}${suffix}`);
        await expectNoPageOverflow(page);
        await expectNoZoomingInputs(page);
      }
    });
  }

  test("notifications panel and account menu fit the screen and close", async ({ page }) => {
    await open(page, "/buyer");
    const vw = page.viewportSize()!.width;
    await page.getByRole("button", { name: /^Notifications/ }).click();
    const panel = page.getByRole("dialog", { name: /Notifications/ });
    await expect(panel).toBeVisible();
    await expect.poll(async () => (await panel.boundingBox())?.width).toBeLessThanOrEqual(vw);
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await page.getByRole("button", { name: /account menu/ }).click();
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    const box = (await menu.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(-1);
    expect(box.x + box.width).toBeLessThanOrEqual(vw + 1);
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
  });
});
