import { expect, test } from "@playwright/test";
import { getDb } from "@tenzen/db";
import { expectNoAxeViolations, getCategories, hydrated, isMobile } from "./helpers";
import { isolateClient } from "../auth/helpers";

// Each test gets its own client IP: the M2 public pages (home, mega menu) use the public-read rate class, and
// parallel tests from one IP hit 429.
test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

/** Top-level visible + active categories straight from the seeded database (local runs only). */
async function dbTopCategories(): Promise<string[] | null> {
  const url = process.env.DATABASE_URL;
  if (!url || process.env.PLAYWRIGHT_BASE_URL) return null;
  const db = getDb(url);
  try {
    const rows = await db.category.findMany({
      where: { parentId: null, status: "active", visibility: "public" },
      orderBy: { position: "asc" },
      select: { name: true },
    });
    return rows.map((r) => r.name);
  } finally {
    await db.$disconnect();
  }
}

test.describe("@WF-112 mega menu", () => {
  test("@WF-112 lists the seeded categories from CAT-01 and their subcategories", async ({
    page,
    request,
  }) => {
    test.skip(isMobile(page), "Below 768px categories live in the hamburger drawer (WF-111)");
    const cats = await getCategories(request);
    expect(cats.length).toBeGreaterThan(0);
    const fromDb = await dbTopCategories();
    if (fromDb) expect(cats.map((c) => c.name)).toEqual(fromDb);

    await page.goto("/");
    await hydrated(page);
    const trigger = page.getByTestId("mega-menu-trigger");
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await trigger.click();
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    const panel = page.getByTestId("mega-menu");
    await expect(panel).toBeVisible();
    const list = panel.getByRole("navigation", { name: "Categories" }).getByRole("link");
    await expect(list).toHaveText(cats.map((c) => c.name));
    for (const [i, c] of cats.entries()) {
      await expect(list.nth(i)).toHaveAttribute("href", `/c/${c.slug}`);
    }

    // Hovering a category shows its subcategories.
    const withSubs = cats.find((c) => c.children.length > 0)!;
    await list.nth(cats.indexOf(withSubs)).hover();
    await expect(panel.getByRole("heading", { name: withSubs.name })).toBeVisible();
    for (const s of withSubs.children) {
      await expect(panel.getByRole("link", { name: s.name, exact: true })).toHaveAttribute(
        "href",
        `/c/${withSubs.slug}/${s.slug}`,
      );
    }
    await expectNoAxeViolations(page, "[data-testid=mega-menu]");

    // Esc closes and returns focus to the trigger.
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test("@WF-112 is keyboard operable", async ({ page, request }) => {
    test.skip(isMobile(page), "Desktop control");
    const cats = await getCategories(request);
    await page.goto("/");
    await hydrated(page);
    await page.getByTestId("mega-menu-trigger").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("mega-menu")).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(
      page.getByRole("link", { name: cats[0]!.name, exact: true }).first(),
    ).toBeFocused();
    await page.keyboard.press("Tab");
    // Focusing another category previews it.
    await expect(page.getByTestId("mega-menu").getByRole("heading", { level: 2 })).toHaveText(
      cats[1]!.name,
    );
  });
});
