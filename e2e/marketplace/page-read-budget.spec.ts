// Security M2 M-2 follow-up (final M2 gate): every server-rendered catalog page request consumes one `public-read`
// unit (120 per minute per client, shared with /api/v1/catalog/*). Next's automatic viewport / hover prefetches of the
// supplier and product links on a page are page requests too, so one view of /suppliers spent 77 units and a buyer
// opening the directory twice a minute got an error page. Catalog links no longer prefetch (components/link.tsx).
// Here a guest with its own client IP views a page (load, scroll to the end, hover the first cards, wait 3 s), then
// the test counts how many API reads that IP still has; the view itself may spend only a few units, images included
// (UPL-09 file bytes use their own `public-file` class, D-28).
import { randomInt } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { NEEDS_DB, REMOTE } from "../remote";

const BUDGET = 120; // RATE_CLASSES["public-read"].max
const MAX_UNITS_PER_VIEW = 3;
const PROBE = "/api/v1/catalog/suppliers?pageSize=1&facets=false";

async function firstCategoryPath(request: APIRequestContext): Promise<string> {
  // Loopback request (no X-Forwarded-For): not counted by the local test server.
  const res = await request.get("/api/v1/categories?depth=1");
  expect(res.status()).toBe(200);
  const { items } = (await res.json()) as { items: { slug: string; productCount: number }[] };
  const root = items.find((c) => c.productCount > 0);
  expect(root, "a seeded category with products").toBeTruthy();
  return `/c/${root!.slug}`;
}

/** Units this client has left in the current window: API reads until the first 429. */
async function remaining(page: Page, ip: string): Promise<number> {
  let ok = 0;
  for (let i = 0; i <= BUDGET; i++) {
    const r = await page.request.get(PROBE, { headers: { "x-forwarded-for": ip } });
    if (r.status() === 429) return ok;
    expect(r.status(), PROBE).toBe(200);
    ok++;
  }
  return ok;
}

/** What the browser asked the server for during one view (for the failure message). */
interface Seen {
  pages: number;
  files: number;
  api: string[];
}

async function view(page: Page, path: string): Promise<Seen> {
  const seen: Seen = { pages: 0, files: 0, api: [] };
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith("/api/v1/files/")) seen.files++;
    else if (u.pathname.startsWith("/api/")) seen.api.push(`${u.pathname}${u.search}`);
    else if (r.resourceType() === "document" || r.headers()["rsc"] === "1") seen.pages++;
  });
  const res = await page.goto(path);
  expect(res?.status(), path).toBe(200);
  await page.waitForLoadState("networkidle");
  // Scroll through the whole page so every card link enters the viewport (viewport prefetch).
  for (let i = 0; i < 30; i++) {
    const done = await page.evaluate(() => {
      window.scrollBy(0, window.innerHeight * 0.8);
      return window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
    });
    await page.waitForTimeout(100);
    if (done) break;
  }
  // Hover the first few card links (hover prefetch).
  const links = page.locator("main article a[href]");
  const n = Math.min(await links.count(), 4);
  for (let i = 0; i < n; i++)
    await links
      .nth(i)
      .hover({ force: true })
      .catch(() => undefined);
  await page.waitForTimeout(3000);
  return seen;
}

test.describe("@WF-001 @WF-002 @WF-003 @WF-008 public-read budget per page view (M-2)", () => {
  test.skip(REMOTE, NEEDS_DB);

  for (const p of ["/suppliers", "/search?q=jute", "/", "category"] as const) {
    test(`@WF-001 @WF-002 @WF-003 @WF-008 one view of ${p} spends at most ${MAX_UNITS_PER_VIEW} public-read units`, async ({
      page,
      request,
    }) => {
      const width = page.viewportSize()?.width ?? 0;
      test.skip(width !== 375 && width !== 1280, "one phone and one desktop width");
      const path = p === "category" ? await firstCategoryPath(request) : p;
      const ip = `10.${randomInt(1, 255)}.${randomInt(0, 256)}.${randomInt(1, 255)}`;
      await page.context().setExtraHTTPHeaders({
        ...(test.info().project.use.extraHTTPHeaders ?? {}),
        "x-forwarded-for": ip,
      });
      const seen = await view(page, path);
      const spent = BUDGET - (await remaining(page, ip));
      const detail = `page/RSC requests ${seen.pages}, image files ${seen.files}, API ${JSON.stringify(seen.api)}`;
      // Page requests and catalog API reads: one page request per view, no prefetches.
      expect(seen.pages, `${path}: page requests (${detail})`).toBe(1);
      // Every public-read unit the view spent, images included: public file bytes (UPL-09 /api/v1/files) have their
      // own `public-file` class since CTO decision D-28, so they no longer spend this budget.
      expect(spent, `${path}: public-read units spent by one view (${detail})`).toBeLessThanOrEqual(
        MAX_UNITS_PER_VIEW,
      );
    });
  }

  test("@WF-008 @WF-003 @WF-002 over the budget, listing pages show their own error state, not the 500 page", async ({
    page,
    request,
  }) => {
    test.skip(page.viewportSize()?.width !== 1280, "one width is enough");
    const category = await firstCategoryPath(request);
    const ip = `10.${randomInt(1, 255)}.${randomInt(0, 256)}.${randomInt(1, 255)}`;
    await page.context().setExtraHTTPHeaders({
      ...(test.info().project.use.extraHTTPHeaders ?? {}),
      "x-forwarded-for": ip,
    });
    await remaining(page, ip); // spend the whole window
    for (const [path, testId] of [
      ["/suppliers", "suppliers-error"],
      ["/search?q=jute", "search-error"],
      [category, "category-error"],
    ] as const) {
      await page.goto(path);
      await expect(
        page.getByRole("heading", { name: "Something went wrong on our side" }),
      ).toHaveCount(0);
      const state = page.getByTestId(testId).first();
      await expect(state, path).toBeVisible();
      await expect(state, path).toContainText("RATE-LIMITED");
    }
  });
});
