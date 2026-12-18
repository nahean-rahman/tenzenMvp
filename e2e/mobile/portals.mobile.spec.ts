// Mobile audit of the Supplier Portal, Admin & Operations Console and Support Console (docs/MOBILE_AUDIT_PORTALS.md).
// Runs only in the `mobile-webkit` (iPhone 13, WebKit = the iOS Safari engine) and `mobile-chromium` (Pixel 7)
// projects, at 375 and 430 px. This is engine emulation with touch and the mobile viewport, not physical devices.
//
// For every route: no horizontal page overflow, and no focusable text control under 16 px (iOS Safari zooms the page
// when such a control gets focus). Targeted checks cover each fix of the audit (44 px hit areas, plural copy).
//
// Local run against the full suite harness: `pnpm e2e --project=mobile-webkit --project=mobile-chromium e2e/mobile/portals.mobile.spec.ts`
// Against a running dev server (cloud dev database, staff created there):
//   node scripts/with-dev-env.mjs env PLAYWRIGHT_BASE_URL=http://localhost:3102 pnpm exec playwright test \
//     e2e/mobile/portals.mobile.spec.ts --project=mobile-webkit --project=mobile-chromium --workers=3
import { expect, test, type Locator, type Page } from "@playwright/test";
import { releaseStaffFixtures } from "../auth/staff-api";
import { STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE } from "../remote";
import { PORTAL_ROUTES, resolveRoute, settle, type MobileRoute } from "./portals-routes";
import { consoleSession } from "./portals-session";

const WIDTHS = [
  { width: 375, height: 667 },
  { width: 430, height: 932 },
] as const;

// Staff sessions come from the run's database (or the test-support API remotely); a remote run that also has the
// dev DATABASE_URL (with-dev-env, above) creates its staff there.
const STAFF_OK = STAFF_FIXTURE_AVAILABLE || !!process.env.DATABASE_URL;

test.afterAll(async () => releaseStaffFixtures());

async function horizontalOverflow(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

/** Focusable text controls whose computed font size is under 16 px (iOS Safari zooms on focus). */
async function zoomingControls(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("input, select, textarea")]
      .filter((el) => {
        const type = (el as HTMLInputElement).type;
        if (["checkbox", "radio", "hidden", "file", "range", "submit", "button", "reset", "image"].includes(type)) return false;
        if (el.closest('[aria-hidden="true"]') || el.tabIndex < 0) return false; // e.g. Radix's hidden native <select>
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        if (r.width <= 1 || r.height <= 1 || cs.visibility === "hidden" || cs.display === "none") return false;
        return parseFloat(cs.fontSize) < 16;
      })
      .map((el) => `${el.tagName.toLowerCase()}[name=${el.getAttribute("name") ?? ""}] ${getComputedStyle(el).fontSize}`),
  );
}

/** The tappable area of a control: its box, or the transparent ::after hit area of the tapTarget recipe if larger. */
async function hitArea(target: Locator) {
  await target.scrollIntoViewIfNeeded();
  return target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const after = getComputedStyle(el, "::after");
    const pseudo = after.content !== "none" && after.position === "absolute";
    return {
      width: Math.max(r.width, pseudo ? parseFloat(after.width) || 0 : 0),
      height: Math.max(r.height, pseudo ? parseFloat(after.height) || 0 : 0),
    };
  });
}

/** The first visible match (list screens render a card view and a hidden table view of the same rows). */
async function expectHitArea(targets: Locator, min = 44) {
  const target = targets.filter({ visible: true }).first();
  await expect(target).toBeVisible();
  const a = await hitArea(target);
  expect(a.height, "tap target height").toBeGreaterThanOrEqual(min);
  expect(a.width, "tap target width").toBeGreaterThanOrEqual(min);
}

/** Targeted checks for the fixes of the audit, run at every width after the generic ones. */
const TARGETED: Record<string, (page: Page) => Promise<void>> = {
  "admin-home": async (page) => {
    await expectHitArea(page.getByTestId("dash-clearance").getByRole("link", { name: "Open Finance" }));
    await expectHitArea(page.getByTestId("dash-activity").getByRole("link", { name: "View Audit Logs" }));
  },
  "support-home": async (page) => {
    await expectHitArea(page.getByRole("link", { name: "View all my tickets" }));
    await expectHitArea(page.getByRole("link", { name: "All escalations" }));
  },
  "admin-settings-system": async (page) => {
    await expectHitArea(page.getByRole("main").getByRole("link", { name: "Exchange Rates" }));
  },
  "admin-dispute": async (page) => {
    await expectHitArea(page.getByRole("link", { name: "Add a note in Mediation" }));
  },
  "supplier-order": async (page) => {
    await expectHitArea(page.getByTestId("order-finance-link"));
  },
  "supplier-inquiry": async (page) => {
    await expectHitArea(page.getByRole("link", { name: /^View Order ORD-/ }));
  },
  "admin-orders-lifecycle": async (page) => {
    await expectHitArea(page.getByTestId("monitor-link"));
  },
  "admin-users": async (page) => {
    await expectHitArea(page.getByTestId("card-view").getByTestId("user-link"));
  },
  "supplier-products": async (page) => {
    await expectHitArea(page.getByTestId("product-link"));
  },
  "admin-verification": async (page) => {
    await expectHitArea(page.getByTestId("queue-supplier-link"));
    const tabs = page.locator("dt > button").filter({ visible: true });
    expect(await tabs.count()).toBeGreaterThan(0);
    for (const b of await tabs.all()) {
      const a = await hitArea(b);
      expect(a.height, "queue count button height").toBeGreaterThanOrEqual(44);
    }
  },
  "admin-settings-roles": async (page) => {
    await expect(page.getByText(/^\d+ permissions?$/).first()).toBeVisible();
    await expect(page.getByText(/^1 permissions$/)).toHaveCount(0);
  },
};

function routeTest(route: MobileRoute) {
  const tags = TARGETED[route.key] ? " @mobile-fix" : "";
  test(`${route.key} (${route.path ?? "detail"}) fits 375-430 px${tags}`, async ({ page, browser }, info) => {
    test.skip(!info.project.name.startsWith("mobile-"), "mobile engine projects only (playwright.config.ts)");
    test.skip(route.console !== "supplier" && !STAFF_OK, NEEDS_STAFF_FIXTURE);
    test.setTimeout(180_000);
    await consoleSession(page, browser, info.project.use as never, route.console);
    const path = await resolveRoute(page, route.key);
    test.skip(!path, `no ${route.key} record reachable from ${route.from?.join(", ")} for this account`);
    for (const size of WIDTHS) {
      await test.step(`${size.width} px`, async () => {
        await page.setViewportSize(size);
        const res = await page.goto(path!);
        expect(res?.status(), `GET ${path}`).toBeLessThan(400);
        await settle(page);
        await expect(page.locator("h1").first()).toBeVisible();
        expect(await horizontalOverflow(page), "horizontal page overflow (px)").toBeLessThanOrEqual(1);
        expect(await zoomingControls(page), "text controls under 16 px").toEqual([]);
        await TARGETED[route.key]?.(page);
      });
    }
  });
}

test.describe("portals at 375-430 px (mobile engines)", () => {
  for (const route of PORTAL_ROUTES) routeTest(route);
});
