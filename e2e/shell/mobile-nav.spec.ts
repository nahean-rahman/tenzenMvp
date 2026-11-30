import { expect, test } from "@playwright/test";
import {
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  getCategories,
  isMobile,
  hydrated,
} from "./helpers";
import { isolateClient } from "../auth/helpers";

// Each test gets its own client IP: the M2 public pages (home, mega menu) use the public-read rate class, and
// parallel tests from one IP hit 429.
test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

test.describe("@WF-111 mobile header and buyer bottom nav", () => {
  test("@WF-111 bottom nav shows below 768px and is hidden on desktop", async ({ page }) => {
    await page.goto("/");
    await hydrated(page);
    const nav = page.getByTestId("bottom-nav");
    if (!isMobile(page)) {
      await expect(nav).toBeHidden();
      return;
    }
    await expect(nav).toBeVisible();
    // D2 (review UX-6): RFQs and Orders ship in M3 / M4 behind FF_RELEASE_M3_QUOTING / FF_RELEASE_M4_ORDERS (off
    // in every environment until then), so their slots hold built destinations: Saved and Support.
    await expect(nav.getByRole("listitem")).toHaveText([
      "Home",
      "Search",
      "Saved",
      "Support",
      "Account",
    ]);
    await expect(nav.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
    await expect(nav.locator('a[href*="/buyer/rfqs"], a[href*="/buyer/orders"]')).toHaveCount(0);
    // Visitors are sent to sign-in from Saved, Support and Account, and come back there.
    for (const [name, target] of [
      ["Saved", "/buyer/saved"],
      ["Support", "/buyer/support"],
      ["Account", "/buyer/settings/profile"],
    ] as const) {
      await expect(nav.getByRole("link", { name })).toHaveAttribute(
        "href",
        `/auth/sign-in?next=${encodeURIComponent(target)}`,
      );
    }
    // Search opens the full-screen overlay.
    await nav.getByRole("button", { name: "Search" }).click();
    const dlg = page.getByRole("dialog", { name: "Search Tenzen" });
    await expect(dlg).toBeVisible();
    // Full-screen sheet once the pop-in animation has finished.
    await expect
      .poll(async () => (await dlg.boundingBox())?.width)
      .toBe(page.viewportSize()?.width);
    await page.keyboard.press("Escape");
    await expect(dlg).toBeHidden();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page, "[data-testid=bottom-nav]");
  });

  test("@WF-111 hamburger drawer lists the categories from CAT-01", async ({ page, request }) => {
    test.skip(!isMobile(page), "The hamburger drawer is the mobile navigation");
    const cats = await getCategories(request);
    await page.goto("/");
    await hydrated(page);
    await page.getByRole("button", { name: "Open menu" }).click();
    const drawer = page.getByRole("dialog", { name: "Menu" });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole("link", { name: "Sign In" })).toHaveAttribute(
      "href",
      "/auth/sign-in",
    );
    for (const c of cats)
      await expect(drawer.getByText(c.name, { exact: true }).first()).toBeVisible();
    const first = cats.find((c) => c.children.length > 0);
    if (first) {
      await drawer.getByText(first.name, { exact: true }).first().click();
      await expect(
        drawer.getByRole("link", { name: first.children[0]!.name, exact: true }),
      ).toHaveAttribute("href", `/c/${first.slug}/${first.children[0]!.slug}`);
    }
    await expectNoAxeViolations(page);
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(page.getByRole("button", { name: "Open menu" })).toBeFocused();
  });
});
