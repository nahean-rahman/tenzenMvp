// M2 SEO review fixes (docs/reviews/M2/seo.md), checked on the raw server HTML (no client JavaScript):
// - SEO-02 / SEO-11: 404s for unknown products, suppliers, categories, help articles, collections and legal pages are
//   server-rendered (marketplace header, one h1, search) with a "… not found | Tenzen.shop" title, not Next's empty
//   `__next_error__` document; a non-public product gets the same body as an unknown id (BR-DISC-04);
// - SEO-13: a lower-case PRD- / SUP- id answers 308 to the canonical URL;
// - SEO-03: a public detail page whose data cannot be loaded answers 5xx without a "Page not found" title (the
//   failure is the caller's exhausted `public-read` budget, the one server-side failure a test can cause);
// - SEO-04: a listing page past the end keeps the bare canonical;
// - SEO-06: every public page sends an absolute og:image, and the default image is a PNG.
import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { isolateClient, siteAbs, siteUrl } from "../auth/helpers";
import { NEEDS_DB, REMOTE } from "../remote";
import { db } from "../supplier/helpers";
import { isSeededLoc } from "./seeded";

const WIDE = "chromium-1280";

test.beforeEach(async ({ page }) => {
  test.skip(test.info().project.name !== WIDE, "server output; one width is enough");
  await isolateClient(page);
});

const h1s = (html: string) => html.match(/<h1[\s>]/g)?.length ?? 0;
const titleOf = (html: string) =>
  /<title>([^<]*)<\/title>/.exec(html)?.[1]?.replace(/&amp;/g, "&") ?? null;
const canonicalOf = (html: string) =>
  /<link rel="canonical" href="([^"]+)"/.exec(html)?.[1]?.replace(/&amp;/g, "&") ?? null;
const ogImagesOf = (html: string) =>
  [...html.matchAll(/<meta property="og:image" content="([^"]+)"/g)].map((m) =>
    m[1]!.replace(/&amp;/g, "&"),
  );

/**
 * First `n` paths of a sitemap segment (only public URLs are listed there). Product and supplier segments yield only
 * seeded records: on a shared remote database a test-created record can still sit in the edge-cached segment after its
 * spec deleted it (./seeded.ts, CI run 47397014703).
 */
async function sitemapPaths(page: Page, file: string, n = 1): Promise<string[]> {
  const res = await page.request.get(`/sitemaps/${file}`);
  if (res.status() !== 200) return [];
  const stableOnly = /^(products|suppliers)-\d+\.xml$/.test(file);
  return [...(await res.text()).matchAll(/<loc>([^<]+)<\/loc>/g)]
    .map((m) => new URL(m[1]!).pathname)
    .filter((path) => !stableOnly || isSeededLoc(path))
    .slice(0, n);
}

async function rawHtml(request: APIRequestContext, path: string) {
  const res = await request.get(path, { maxRedirects: 0 });
  return { status: res.status(), html: await res.text(), headers: res.headers() };
}

function expectServerRendered404(html: string, path: string, title: string) {
  expect(html, path).not.toContain('id="__next_error__"');
  // Any attribute order on <html>: Vercel deployments add `data-dpl-id` before `lang` (CI e2e on PR #9).
  expect(html, path).toMatch(/<html\b[^>]*\slang="en"/);
  expect(h1s(html), `${path}: one h1 in the server HTML`).toBe(1);
  expect(html, `${path}: marketplace header`).toContain('data-testid="marketplace-header"');
  expect(html, `${path}: a search form`).toMatch(/role="search"/);
  expect(titleOf(html), path).toBe(`${title} | Tenzen.shop`);
}

test.describe("@WF-122 server-rendered 404s (SEO-02, SEO-11)", () => {
  test("@WF-122 @WF-002 @WF-006 @WF-009 @WF-010 @WF-030 @WF-129 unknown detail URLs answer 404 with a server-rendered page", async ({
    page,
  }) => {
    const cases: { path: string; title: string; body: string }[] = [
      {
        path: "/p/no-such-product-PRD-999999999",
        title: "Product not found",
        body: 'data-testid="pdp-not-found"',
      },
      {
        path: "/p/not-a-product-id",
        title: "Product not found",
        body: 'data-testid="pdp-not-found"',
      },
      {
        path: "/s/no-such-supplier-SUP-99999999",
        title: "Supplier not found",
        body: 'data-testid="supplier-not-found-search"',
      },
      { path: "/c/no-such-category-zz9", title: "Page not found", body: 'data-testid="not-found"' },
      {
        path: "/c/no-such-category-zz9/sub",
        title: "Page not found",
        body: 'data-testid="not-found"',
      },
      {
        path: "/help/no-such-article-zz9",
        title: "Page not found",
        body: 'data-testid="not-found"',
      },
      {
        path: "/collections/no-such-collection-zz9",
        title: "Page not found",
        body: 'data-testid="not-found"',
      },
      { path: "/legal/no-such-doc-zz9", title: "Page not found", body: 'data-testid="not-found"' },
    ];
    for (const c of cases) {
      const r = await rawHtml(page.request, c.path);
      expect(r.status, c.path).toBe(404);
      expectServerRendered404(r.html, c.path, c.title);
      expect(r.html, c.path).toContain(c.body);
      expect(r.headers["x-robots-tag"], c.path).toBe("noindex, nofollow");
    }
    // The product 404 says so in its h1 (not just after hydration).
    const p = await rawHtml(page.request, cases[0]!.path);
    expect(p.html).toMatch(/<h1[^>]*>This product isn(&#x27;|')t available<\/h1>/);
  });

  test("@WF-122 @WF-006 a non-public product gets the same server-rendered 404 as an unknown id (BR-DISC-04)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    // Review R-10: an own draft product (never approved) under a public supplier and category, so the test cannot
    // pass vacuously when the seed happens to have no non-public product.
    const supplier = await db.supplierCompany.findFirstOrThrow({
      where: { status: "active", verificationLevel: { not: "unverified" } },
      select: { id: true },
    });
    const category = await db.category.findFirstOrThrow({
      where: { status: "active", visibility: "public", parentId: { not: null } },
      select: { id: true },
    });
    const tag = randomUUID().slice(0, 8);
    const hidden = await db.product.create({
      data: {
        id: randomUUID(),
        supplierId: supplier.id,
        categoryId: category.id,
        name: `SEO draft fixture ${tag} (fictional)`,
        slug: `seo-draft-fixture-${tag}`,
        currency: "USD",
        priceType: "range",
        priceMinMinor: 150n,
        priceMaxMinor: 210n,
        moq: 500,
        unit: "pc",
        stockType: "made_to_order",
        leadTimeDays: 30,
        exportMarkets: ["EU"],
        incoterms: ["FOB"],
        certifications: [],
        status: "draft",
      },
      select: { publicId: true, slug: true },
    });
    const path = `/p/${hidden.slug}-${hidden.publicId}`;
    const r = await rawHtml(page.request, path);
    expect(r.status, path).toBe(404);
    expectServerRendered404(r.html, path, "Product not found");
    expect(r.html, path).toContain('data-testid="pdp-not-found"');
  });

  test("@WF-122 @WF-006 the 404 page still works in the browser and keeps the requested URL", async ({
    page,
  }) => {
    const res = await page.goto("/p/no-such-product-PRD-999999999");
    expect(res?.status()).toBe(404);
    expect(new URL(page.url()).pathname).toBe("/p/no-such-product-PRD-999999999");
    await expect(page.getByTestId("pdp-not-found")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "This product isn't available",
    );
    await expect(page).toHaveTitle("Product not found | Tenzen.shop");
    // Review R-1: the 404 suggests public alternatives (product cards with the inquiry action), still noindex.
    expect(res?.headers()["x-robots-tag"]).toContain("noindex");
    const alt = page.getByTestId("pdp-not-found-alternatives");
    await expect(alt.getByRole("heading", { level: 2, name: "You might also like" })).toBeVisible();
    await expect(alt.getByRole("article").first()).toBeVisible();
    await expect(alt.getByRole("button", { name: "Contact Supplier" }).first()).toBeVisible();
  });
});

test.describe("@WF-006 @WF-009 canonical id case (SEO-13)", () => {
  test("@WF-006 @WF-009 a lower-case PRD- or SUP- id answers 308 to the canonical URL", async ({
    page,
  }) => {
    const [product] = await sitemapPaths(page, "products-0.xml");
    const [supplier] = await sitemapPaths(page, "suppliers-0.xml");
    expect(product && supplier, "the seed lists a product and a supplier").toBeTruthy();
    for (const canonical of [product!, supplier!]) {
      const lower = canonical.replace(
        /(PRD|SUP)-(\d+)$/,
        (_m, p: string, n: string) => `${p.toLowerCase()}-${n}`,
      );
      expect(lower).not.toBe(canonical);
      const res = await page.request.get(`${lower}?utm_source=qa`, { maxRedirects: 0 });
      expect(res.status(), lower).toBe(308);
      expect(new URL(res.headers().location!, res.url()).pathname, lower).toBe(canonical);
      expect(res.headers().location, lower).toContain("utm_source=qa");
    }
  });
});

test.describe("@WF-123 load failures are 5xx (SEO-03)", () => {
  test("@WF-123 @WF-006 @WF-009 @WF-010 a detail page that cannot load its data answers 5xx, not a 200 error state", async ({
    page,
  }) => {
    // The local server honours X-Forwarded-For (isolateClient); a remote one keys the runner's real IP, and
    // exhausting it would starve the rest of the run.
    test.skip(
      REMOTE,
      "exhausts the caller's public-read budget; the local server keys the test's own client IP",
    );
    const paths = [
      ...(await sitemapPaths(page, "products-0.xml")),
      ...(await sitemapPaths(page, "suppliers-0.xml")),
      ...(await sitemapPaths(page, "collections.xml")),
    ];
    expect(paths.length).toBeGreaterThanOrEqual(2);
    // Spend this client's 120-per-minute public-read budget (shared by /api/v1/catalog/* and the SSR pages, M-2).
    let refused = false;
    for (let i = 0; i < 150 && !refused; i++) {
      refused = (await page.request.get("/api/v1/config")).status() === 429;
    }
    expect(refused, "the public-read budget is spent").toBe(true);
    for (const path of paths) {
      const r = await rawHtml(page.request, path);
      expect(r.status, path).toBeGreaterThanOrEqual(500);
      expect(r.status, path).toBeLessThan(600);
      expect(titleOf(r.html) ?? "", path).not.toMatch(/not found/i);
      expect(canonicalOf(r.html), path).toBeNull();
    }
  });
});

test.describe("@WF-002 @WF-008 @WF-010 past-the-end listing pages (SEO-04)", () => {
  test("@WF-002 @WF-008 @WF-010 a page past the last result keeps the bare canonical", async ({
    page,
  }) => {
    const [category] = await sitemapPaths(page, "categories.xml");
    const [collection] = await sitemapPaths(page, "collections.xml");
    const listings = [category, "/suppliers", collection].filter((p): p is string => !!p);
    expect(listings.length).toBeGreaterThanOrEqual(2);
    for (const path of listings) {
      const r = await rawHtml(page.request, `${path}?page=999`);
      expect(r.status, path).toBe(200);
      expect(canonicalOf(r.html), path).toBe(siteAbs(path));
      expect(titleOf(r.html), path).not.toContain("Page 999");
    }
  });
});

test.describe("@WF-001 @WF-002 @WF-006 @WF-008 @WF-009 @WF-129 Open Graph image (SEO-06, ADR-007 §3)", () => {
  test("@WF-001 @WF-002 @WF-006 @WF-008 @WF-009 @WF-129 every public page sends an absolute og:image", async ({
    page,
  }) => {
    const paths = [
      "/",
      "/about",
      "/suppliers",
      "/help",
      ...(await sitemapPaths(page, "categories.xml")),
      ...(await sitemapPaths(page, "products-0.xml")),
      ...(await sitemapPaths(page, "suppliers-0.xml")),
      ...(await sitemapPaths(page, "collections.xml")),
    ];
    for (const path of paths) {
      const r = await rawHtml(page.request, path);
      expect(r.status, path).toBe(200);
      const images = ogImagesOf(r.html);
      expect(images.length, `${path}: og:image`).toBeGreaterThanOrEqual(1);
      for (const url of images)
        expect(url.startsWith(`${siteUrl()}/`), `${path}: ${url}`).toBe(true);
    }
    const home = ogImagesOf((await rawHtml(page.request, "/")).html);
    expect(home).toEqual([siteAbs("/og-image.png")]);
    const img = await page.request.get("/og-image.png");
    expect(img.status()).toBe(200);
    expect(img.headers()["content-type"]).toBe("image/png");
    expect((await img.body()).subarray(1, 4).toString()).toBe("PNG");
  });
});
