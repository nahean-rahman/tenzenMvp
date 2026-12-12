// D-31 discovery rules, each behind its flag (turned on here for the test, restored afterwards):
// - @WF-001 popular-search chips (BR-DISC-09, B-60, FF_DISCOVERY_PERSONALIZATION): the most frequent searches of the
//   last 30 days, linking to the search page; a search run on /search is logged without user data.
// - @WF-003 @WF-006 guest "Recently viewed" (BR-DISC-19, B-63, FF_GUEST_RECENTLY_VIEWED): a guest's product views stay
//   in browser storage (≤ 10), show as a strip on search results (CATL-12 cards) and merge into the buyer's RecentView
//   at sign-in (RECV-02 `items`), after which the browser copy is cleared.
// Needs direct DB access (flags and fixtures), so it skips remotely; runs at chromium-1280 only (it flips global flags).
import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { isolateClient } from "../auth/helpers";
import { NEEDS_DB, REMOTE } from "../remote";
import { BUYER_OWNER, db, expectNoAxeViolations, expectNoHorizontalOverflow, signIn } from "../supplier/helpers";

test.describe.configure({ mode: "serial" });
test.skip(REMOTE, NEEDS_DB);

type FlagKey = "FF_DISCOVERY_PERSONALIZATION" | "FF_GUEST_RECENTLY_VIEWED";

/** Turns a flag on through its feature_flags row and waits out the app's 10 s flag cache (CFG-01 shows it). */
async function flagOn(page: Page, key: FlagKey): Promise<() => Promise<void>> {
  const before = await db.featureFlag.findUnique({ where: { key } });
  await db.featureFlag.upsert({ where: { key }, create: { key, enabled: true }, update: { enabled: true } });
  await expect
    .poll(async () => ((await (await page.request.get("/api/v1/config")).json()) as { features: Record<string, boolean> }).features[key], {
      timeout: 20_000,
      intervals: [1_000],
    })
    .toBe(true);
  return async () => {
    if (before) await db.featureFlag.update({ where: { key }, data: { enabled: before.enabled } });
    else await db.featureFlag.delete({ where: { key } });
  };
}

async function publicProduct(page: Page): Promise<{ id: string; slug: string; name: string }> {
  const res = await page.request.get("/api/v1/catalog/products?pageSize=1&facets=false&sort=newest");
  expect(res.status()).toBe(200);
  const body = (await res.json()) as { items: { id: string; slug: string; name: string }[] };
  expect(body.items.length).toBeGreaterThan(0);
  return body.items[0]!;
}

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium-1280", "flips a global flag: one project only");
  await isolateClient(page);
});

test("@WF-001 popular-search chips are the most frequent searches of the last 30 days", async ({ page }) => {
  const word = `chipword${randomBytes(3).toString("hex")}`;
  const restore = await flagOn(page, "FF_DISCOVERY_PERSONALIZATION");
  try {
    // Fixture: the most frequent search by far (other searches in the window are seeded test traffic).
    await db.searchLog.createMany({
      data: Array.from({ length: 500 }, () => ({ query: word, scope: "products", resultCount: 3, createdAt: new Date() })),
    });
    await page.goto("/");
    const chip = page.getByRole("link", { name: word.charAt(0).toUpperCase() + word.slice(1), exact: true });
    await expect(chip).toBeVisible();
    await expect(page.getByText("Popular:")).toBeVisible();
    await expect(chip).toHaveAttribute("href", new RegExp(`/search\\?.*q=${word}`));
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    // A search run on the results page is logged: words only, no user data.
    const q = `jute ${randomBytes(2).toString("hex")}`;
    await page.goto(`/search?q=${encodeURIComponent(q)}`);
    await expect(page.locator("main")).toBeVisible();
    await expect.poll(async () => db.searchLog.count({ where: { query: q } })).toBe(1);
  } finally {
    await db.searchLog.deleteMany({ where: { query: word } });
    await restore();
  }
});

test("@WF-003 @WF-006 guest recently viewed: browser-only strip, merged into the account at sign-in", async ({ page }) => {
  const restore = await flagOn(page, "FF_GUEST_RECENTLY_VIEWED");
  try {
    const p = await publicProduct(page);
    await page.goto(`/p/${p.slug}-${p.id}`);
    await expect(page.getByRole("heading", { level: 1, name: p.name })).toBeVisible();
    await expect
      .poll(async () => page.evaluate(() => window.localStorage.getItem("tenzen.recentlyViewed.v1")))
      .toContain(p.id);

    await page.goto("/search?q=jute");
    const strip = page.getByTestId("search-recently-viewed");
    await expect(strip).toBeVisible();
    await expect(strip.getByRole("heading", { name: "Recently viewed" })).toBeVisible();
    await expect(strip.getByText(p.name).first()).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // Sign in: the first page merges the browser list into RecentView and clears it.
    const buyer = await db.user.findUniqueOrThrow({ where: { email: BUYER_OWNER }, select: { id: true } });
    const product = await db.product.findUniqueOrThrow({ where: { publicId: p.id }, select: { id: true } });
    await db.recentView.deleteMany({ where: { userId: buyer.id, productId: product.id } });
    await signIn(page, BUYER_OWNER, { fresh: true });
    await page.goto("/");
    await expect
      .poll(async () => db.recentView.count({ where: { userId: buyer.id, productId: product.id } }), { timeout: 15_000 })
      .toBe(1);
    await expect.poll(async () => page.evaluate(() => window.localStorage.getItem("tenzen.recentlyViewed.v1"))).toBeNull();
  } finally {
    await restore();
  }
});
