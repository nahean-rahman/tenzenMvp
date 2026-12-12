// F-SEO-01 (T2-26; ADR-007, BR-MKT-04, BR-MKT-06, BR-MKT-01) across the public M2 routes WF-001..011, WF-129/130 and
// the private buyer screens WF-012/013:
// - `/sitemap.xml` is a valid <sitemapindex>; every segment is a valid <urlset> of absolute URLs on the site URL, only
//   public pages (a suspended supplier's product, an unverified supplier and its product, and a draft product are
//   absent; a fresh public product and its supplier are present) and never a private route; each sampled URL renders
//   200 with that URL as its canonical;
// - staging config: robots.txt disallows everything with no Sitemap line, `X-Robots-Tag: noindex, nofollow` on every
//   response (pages, sitemap, robots.txt, API, 404), and the robots meta `noindex, nofollow` on every page;
// - canonical rules for filtered / sorted / currency / search views (§4);
// - every JSON-LD block parses and matches schema basics (Product AggregateOffer, Organization without contacts,
//   BreadcrumbList positions), no rating or review on pages whose supplier has no review (a supplier aggregateRating
//   appears only with FF_SUPPLIER_REVIEWS on and at least one review: e2e/buyer/wf-026-009-supplier-review.spec.ts);
// - no GA4 / Meta Pixel / feeds (D-11).
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { isolateClient, requestUrl, siteAbs as abs, siteUrl } from "../auth/helpers";
import { NEEDS_DB, REMOTE } from "../remote";
import { db, jutebagsCategory } from "../supplier/helpers";
import { isSeededLoc } from "./seeded";

const WIDE = "chromium-1280";

const PRIVATE =
  /^\/(buyer|supplier|admin|support|auth|onboarding|api|maintenance|__styleguide|__test)(\/|$)/;
const ANALYTICS =
  /googletagmanager\.com|google-analytics\.com|gtag\/js|connect\.facebook\.net|facebook\.com\/tr|fbevents\.js|analytics\.js/i;

test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

function expectNoindexHeader(
  res: { headers(): Record<string, string> } | null | undefined,
  what: string,
) {
  expect(res, what).toBeTruthy();
  expect(res!.headers()["x-robots-tag"], what).toBe("noindex, nofollow");
}

/** Parses XML in the browser (DOMParser): no parsererror, the expected root in the sitemap namespace. */
async function parseLocs(page: Page, xml: string, root: "sitemapindex" | "urlset") {
  return page.evaluate(
    ({ xml, root }) => {
      const doc = new DOMParser().parseFromString(xml, "application/xml");
      const err = doc.getElementsByTagName("parsererror").length > 0;
      const el = doc.documentElement;
      const child = root === "sitemapindex" ? "sitemap" : "url";
      const items = [...el.getElementsByTagName(child)].map((n) => ({
        loc: n.getElementsByTagName("loc")[0]?.textContent ?? "",
        lastmod: n.getElementsByTagName("lastmod")[0]?.textContent ?? null,
      }));
      return { err, name: el.localName, ns: el.namespaceURI, items };
    },
    { xml, root },
  );
}

/** `url` is a path or a sitemap <loc> on the site URL (requested on the baseURL). */
async function fetchXml(page: Page, url: string) {
  const res = await page.request.get(requestUrl(url));
  expect(res.status(), url).toBe(200);
  expect(res.headers()["content-type"], url).toContain("application/xml");
  if (REMOTE) {
    // Vercel's CDN consumes `s-maxage` at the edge and forwards only `public` to the client (preview e2e run
    // 46528043459). The exact SITEMAP_CACHE_CONTROL value the app sends is asserted on local runs and by
    // tests/api/sitemap-bounds.api.test.ts.
    expect(res.headers()["cache-control"], url).toContain("public");
  } else {
    expect(res.headers()["cache-control"], url).toContain("s-maxage=3600");
  }
  expectNoindexHeader(res, url);
  return res.text();
}

/** Every URL in every segment, by segment file name. */
async function crawlSitemap(page: Page) {
  const index = await parseLocs(page, await fetchXml(page, "/sitemap.xml"), "sitemapindex");
  expect(index.err).toBe(false);
  expect(index.name).toBe("sitemapindex");
  expect(index.ns).toBe("http://www.sitemaps.org/schemas/sitemap/0.9");
  const segments = new Map<string, { loc: string; lastmod: string | null }[]>();
  for (const s of index.items) {
    expect(s.loc.startsWith(`${siteUrl()}/sitemaps/`), s.loc).toBe(true);
    const set = await parseLocs(page, await fetchXml(page, s.loc), "urlset");
    expect(set.err, s.loc).toBe(false);
    expect(set.name).toBe("urlset");
    expect(set.ns).toBe("http://www.sitemaps.org/schemas/sitemap/0.9");
    expect(set.items.length, s.loc).toBeLessThanOrEqual(10_000);
    segments.set(new URL(s.loc).pathname.replace("/sitemaps/", ""), set.items);
  }
  return segments;
}

/**
 * The entries of a segment a spec may sample: product and supplier segments yield only seeded records, because on a
 * shared remote database a test-created record can still sit in the edge-cached segment (s-maxage=3600) after its spec
 * deleted it (./seeded.ts, CI run 47397014703). A fresh record's presence is asserted by the fixture test below.
 */
function sampleable(segments: Map<string, { loc: string; lastmod: string | null }[]>, file: string) {
  const items = segments.get(file) ?? [];
  return /^(products|suppliers)-\d+\.xml$/.test(file) ? items.filter((u) => isSeededLoc(u.loc)) : items;
}

/** A fictional supplier with one product in the seeded Jute Bags leaf (same shape as the WF-006/WF-009 fixtures). */
async function fixture(
  tag: string,
  over: {
    supplierStatus?: "active" | "suspended";
    level?: "verified" | "unverified";
    productStatus?: "approved" | "draft";
  } = {},
) {
  const { sub } = await jutebagsCategory();
  const supplier = await db.supplierCompany.create({
    data: {
      id: randomUUID(),
      legalName: `SEO Fixture ${tag} Ltd (fictional)`,
      slug: `seo-fixture-${tag}`,
      companyType: "manufacturer",
      status: over.supplierStatus ?? "active",
      verificationLevel: over.level ?? "verified",
      division: "Khulna",
      district: "Khulna",
      exportMarkets: ["EU"],
      onboardingCompletedAt: new Date(),
    },
  });
  const productStatus = over.productStatus ?? "approved";
  const product = await db.product.create({
    data: {
      id: randomUUID(),
      supplierId: supplier.id,
      categoryId: sub.id,
      name: `SEO fixture jute tote ${tag}`,
      slug: `seo-fixture-jute-tote-${tag}`,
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
      status: productStatus,
      publishedAt: productStatus === "approved" ? new Date() : null,
    },
  });
  return {
    supplierUrl: abs(`/s/${supplier.slug}-${supplier.publicId}`),
    productUrl: abs(`/p/${product.slug}-${product.publicId}`),
    supplierId: supplier.id,
  };
}

async function jsonLdBlocks(page: Page) {
  const raw = await page.locator('script[type="application/ld+json"]').allTextContents();
  return raw.map((t) => JSON.parse(t) as Record<string, unknown>);
}

function expectBreadcrumbs(ld: Record<string, unknown>) {
  expect(ld["@context"]).toBe("https://schema.org");
  const items = ld.itemListElement as {
    "@type": string;
    position: number;
    name: string;
    item: string;
  }[];
  expect(items.length).toBeGreaterThan(0);
  items.forEach((it, i) => {
    expect(it["@type"]).toBe("ListItem");
    expect(it.position).toBe(i + 1);
    expect(it.name.length).toBeGreaterThan(0);
    expect(it.item.startsWith(`${siteUrl()}/`), it.item).toBe(true);
  });
  expect(items[0]!.item).toBe(abs("/"));
}

async function canonical(page: Page) {
  return page.locator('link[rel="canonical"]').getAttribute("href");
}

// ---- sitemap ---------------------------------------------------------------------------------------------------

test.describe("@WF-001 @WF-002 @WF-006 @WF-008 @WF-009 @WF-010 sitemap (ADR-007 §7, BR-MKT-06)", () => {
  test.beforeEach(() => {
    test.skip(test.info().project.name !== WIDE, "server output; one width is enough");
  });

  test("@WF-001 @WF-006 @WF-009 the index and every segment are valid XML of public URLs on the site URL only", async ({
    page,
  }) => {
    const segments = await crawlSitemap(page);
    const names = [...segments.keys()];
    for (const n of [
      "static.xml",
      "categories.xml",
      "products-0.xml",
      "suppliers-0.xml",
      "help.xml",
    ]) {
      expect(names, n).toContain(n);
    }
    const all = [...segments.values()].flat();
    expect(all.length).toBeGreaterThan(10);
    expect(new Set(all.map((u) => u.loc)).size).toBe(all.length);
    for (const u of all) {
      expect(u.loc.startsWith(`${siteUrl()}/`), u.loc).toBe(true);
      expect(PRIVATE.test(new URL(u.loc).pathname), u.loc).toBe(false);
      if (u.lastmod) expect(Number.isNaN(Date.parse(u.lastmod)), u.lastmod).toBe(false);
    }
    const paths = (f: string) => (segments.get(f) ?? []).map((u) => new URL(u.loc).pathname);
    expect(paths("static.xml")).toEqual(
      expect.arrayContaining(["/", "/about", "/contact", "/help"]),
    );
    expect(paths("categories.xml").every((p) => p.startsWith("/c/"))).toBe(true);
    expect(paths("products-0.xml").every((p) => /^\/p\/.+-PRD-\d+$/.test(p))).toBe(true);
    expect(paths("suppliers-0.xml").every((p) => /^\/s\/.+-SUP-\d+$/.test(p))).toBe(true);
    expect(paths("help.xml").every((p) => p.startsWith("/help/"))).toBe(true);

    // Unknown files and chunks past the end are 404 (still noindex).
    for (const f of ["/sitemaps/users-0.xml", "/sitemaps/products-999.xml", "/sitemaps/static"]) {
      const r = await page.request.get(f);
      expect(r.status(), f).toBe(404);
      expectNoindexHeader(r, f);
    }
  });

  test("@WF-002 @WF-006 @WF-009 sampled sitemap URLs render 200 with that URL as their canonical", async ({
    page,
  }) => {
    const segments = await crawlSitemap(page);
    const sample = [
      "static.xml",
      "categories.xml",
      "products-0.xml",
      "suppliers-0.xml",
      "help.xml",
      ...(segments.has("collections.xml") ? ["collections.xml"] : []),
    ].flatMap((f) => sampleable(segments, f).slice(0, 3).map((u) => u.loc));
    expect(sample.length).toBeGreaterThan(8);
    for (const loc of sample) {
      // Each sampled page from its own client IP: since security M2 M-2 every SSR catalog page spends the per-IP
      // public-read budget, and the crawl plus the samples from one IP would exceed it (QA M2 B4).
      await isolateClient(page);
      // The <loc> is on the site URL (ADR-007 §4.2); request the same path on the baseURL, but the canonical must
      // be exactly the <loc>.
      const res = await page.goto(requestUrl(loc));
      expect(res?.status(), loc).toBe(200);
      expect(page.url(), loc).toBe(requestUrl(loc));
      expect(await canonical(page), loc).toBe(loc);
      await expect(page.locator('meta[name="robots"]'), loc).toHaveAttribute(
        "content",
        "noindex, nofollow",
      );
    }
  });

  test("@WF-006 @WF-009 a public product appears; suspended, unverified and draft ones do not (BR-DISC-05)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const tag = randomUUID().slice(0, 8);
    const ok = await fixture(`ok-${tag}`);
    const suspended = await fixture(`susp-${tag}`, { supplierStatus: "suspended" });
    const unverified = await fixture(`unv-${tag}`, { level: "unverified" });
    const draft = await fixture(`draft-${tag}`, { productStatus: "draft" });

    const all = new Set([...(await crawlSitemap(page)).values()].flat().map((u) => u.loc));
    expect(all.has(ok.productUrl), ok.productUrl).toBe(true);
    expect(all.has(ok.supplierUrl), ok.supplierUrl).toBe(true);
    expect(all.has(suspended.productUrl)).toBe(false);
    expect(all.has(suspended.supplierUrl)).toBe(false);
    expect(all.has(unverified.productUrl)).toBe(false);
    expect(all.has(unverified.supplierUrl)).toBe(false);
    expect(all.has(draft.productUrl)).toBe(false);

    // Suspending the listed supplier removes it and its product on the next request (BR-SUP-01, no stale cache).
    await db.supplierCompany.update({
      where: { id: ok.supplierId },
      data: { status: "suspended" },
    });
    const after = new Set([...(await crawlSitemap(page)).values()].flat().map((u) => u.loc));
    expect(after.has(ok.productUrl)).toBe(false);
    expect(after.has(ok.supplierUrl)).toBe(false);
  });
});

// ---- robots / noindex --------------------------------------------------------------------------------------------

test.describe("@WF-001 @WF-012 @WF-013 @WF-129 @WF-130 staging noindex (BR-MKT-04, ADR-007 §5)", () => {
  test.beforeEach(() => {
    test.skip(test.info().project.name !== WIDE, "server output; one width is enough");
  });

  test("@WF-001 robots.txt disallows everything and has no Sitemap line", async ({ page }) => {
    const res = await page.request.get("/robots.txt");
    expect(res.status()).toBe(200);
    expectNoindexHeader(res, "/robots.txt");
    const body = await res.text();
    expect(body).toMatch(/User-Agent:\s*\*/i);
    expect(body).toMatch(/Disallow:\s*\/\s*$/im);
    expect(body).not.toMatch(/^Allow:/im);
    expect(body).not.toMatch(/Sitemap:/i);
  });

  test("@WF-001 @WF-129 @WF-130 X-Robots-Tag on every response and the robots meta on every page", async ({
    page,
  }) => {
    const pages = [
      "/",
      "/c/jute-products",
      "/c/jute-products?sort=newest",
      "/search?q=jute&type=products",
      "/suppliers",
      "/help",
      "/about",
      "/contact",
      "/how-it-works",
      "/trade-assurance",
      "/sell",
      "/legal/terms",
      "/legal/verification-criteria",
      "/auth/sign-in",
      "/admin/sign-in",
    ];
    for (const path of pages) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(200);
      expectNoindexHeader(res, path);
      await expect(page.locator('meta[name="robots"]'), path).toHaveAttribute(
        "content",
        "noindex, nofollow",
      );
    }
    for (const path of [
      "/sitemap.xml",
      "/sitemaps/static.xml",
      "/api/v1/catalog/home",
      "/api/health",
      "/this-page-does-not-exist",
      "/sample/jute-products.svg",
    ]) {
      expectNoindexHeader(await page.request.get(path), path);
    }
  });

  test("@WF-012 @WF-013 private buyer screens are noindex before any redirect", async ({
    page,
  }) => {
    for (const path of [
      "/buyer/saved",
      "/buyer/recent",
      "/buyer",
      "/supplier",
      "/onboarding/buyer",
    ]) {
      const res = await page.request.get(path, { maxRedirects: 0 });
      expectNoindexHeader(res, path);
    }
  });
});

// ---- canonical rules ---------------------------------------------------------------------------------------------

test.describe("@WF-002 @WF-003 @WF-006 @WF-008 canonical rules (ADR-007 §4)", () => {
  test.beforeEach(() => {
    test.skip(test.info().project.name !== WIDE, "server output; one width is enough");
  });

  test("@WF-002 @WF-008 filtered, sorted and view variants point at the unfiltered listing", async ({
    page,
  }) => {
    for (const [path, want] of [
      ["/c/jute-products?sort=newest", "/c/jute-products"],
      ["/c/jute-products?view=list&pageSize=48", "/c/jute-products"],
      ["/c/jute-products?currency=BDT", "/c/jute-products"],
      ["/c/jute-products/jute-bags?sort=newest", "/c/jute-products/jute-bags"],
      ["/suppliers?sort=years_desc", "/suppliers"],
      ["/suppliers?view=list", "/suppliers"],
      ["/help?q=order", "/help"],
    ] as const) {
      await page.goto(path);
      expect(await canonical(page), path).toBe(abs(want));
      await expect(page.locator('meta[property="og:url"]'), path).toHaveAttribute(
        "content",
        abs(want),
      );
    }
  });

  test("@WF-003 search canonical is normalised with q first and unknown parameters dropped", async ({
    page,
  }) => {
    await page.goto("/search?sort=newest&type=products&q=%20Jute%20%20BAG%20&utm_source=x");
    expect(await canonical(page)).toBe(abs("/search?q=jute+bag&type=products"));
    await page.goto("/search?type=suppliers&q=Rupsha");
    expect(await canonical(page)).toBe(abs("/search?q=rupsha&type=suppliers"));
  });

  test("@WF-006 a product with display parameters keeps its bare canonical", async ({ page }) => {
    const products = sampleable(await crawlSitemap(page), "products-0.xml");
    const loc = products[0]?.loc;
    expect(loc).toBeTruthy();
    await page.goto(`${requestUrl(loc!)}?currency=BDT`);
    expect(await canonical(page)).toBe(loc);
  });
});

// ---- JSON-LD -----------------------------------------------------------------------------------------------------

test.describe("@WF-001 @WF-002 @WF-006 @WF-009 structured data (ADR-007 §6)", () => {
  test.beforeEach(() => {
    test.skip(test.info().project.name !== WIDE, "server output; one width is enough");
  });

  test("@WF-001 @WF-002 @WF-006 @WF-009 every JSON-LD block parses and matches schema basics", async ({
    page,
  }) => {
    const segments = await crawlSitemap(page);
    const first = (f: string) => sampleable(segments, f)[0]?.loc;
    const product = first("products-0.xml");
    const supplier = first("suppliers-0.xml");
    const category = first("categories.xml");
    const article = first("help.xml");
    expect(product && supplier && category && article).toBeTruthy();

    // Home: Tenzen Organization without unconfirmed contacts (D-18).
    await page.goto("/");
    const home = await jsonLdBlocks(page);
    const org = home.find((b) => b["@type"] === "Organization");
    expect(org).toMatchObject({
      "@context": "https://schema.org",
      name: "Tenzen.shop",
      url: abs("/"),
    });
    expect(JSON.stringify(org)).not.toMatch(/contactPoint|telephone|email|sameAs|address/);

    // Product: Product + BreadcrumbList; AggregateOffer from the public range; no rating or review.
    await page.goto(requestUrl(product!));
    const pdp = await jsonLdBlocks(page);
    const p = pdp.find((b) => b["@type"] === "Product")!;
    expect(p).toBeTruthy();
    expect(p["@context"]).toBe("https://schema.org");
    expect(p.url).toBe(product);
    expect(String(p.sku)).toMatch(/^PRD-\d+$/);
    expect(product!.endsWith(String(p.sku))).toBe(true);
    expect(String(p.name).length).toBeGreaterThan(0);
    expect(await page.getByRole("heading", { level: 1 }).innerText()).toBe(p.name);
    if (p.offers) {
      const o = p.offers as Record<string, string>;
      expect(o["@type"]).toBe("AggregateOffer");
      expect(["USD", "BDT"]).toContain(o.priceCurrency);
      expect(o.lowPrice).toMatch(/^\d+\.\d{2}$/);
      expect(o.highPrice).toMatch(/^\d+\.\d{2}$/);
      expect(Number(o.lowPrice)).toBeLessThanOrEqual(Number(o.highPrice));
    }
    for (const img of (p.image as string[] | undefined) ?? []) expect(img).toMatch(/^https?:\/\//);
    expectBreadcrumbs(pdp.find((b) => b["@type"] === "BreadcrumbList")!);

    // Supplier: Organization (no phone / email, BR-ACC-10) + BreadcrumbList.
    await page.goto(requestUrl(supplier!));
    const prof = await jsonLdBlocks(page);
    const sorg = prof.find((b) => b["@type"] === "Organization")!;
    expect(sorg).toMatchObject({ "@context": "https://schema.org", url: supplier });
    expect(JSON.stringify(sorg)).not.toMatch(/telephone|email|contactPoint/);
    if (sorg.address)
      expect(sorg.address).toMatchObject({ "@type": "PostalAddress", addressCountry: "BD" });
    expectBreadcrumbs(prof.find((b) => b["@type"] === "BreadcrumbList")!);

    // Category and help article: BreadcrumbList ending at the page itself.
    for (const loc of [category!, article!]) {
      await page.goto(requestUrl(loc));
      const blocks = await jsonLdBlocks(page);
      const crumbs = blocks.find((b) => b["@type"] === "BreadcrumbList")!;
      expectBreadcrumbs(crumbs);
      const items = crumbs.itemListElement as { item: string }[];
      expect(items[items.length - 1]!.item, loc).toBe(loc);
    }

    // No rating or review anywhere: products never carry one, and these suppliers have no review (BR-ORD-26; the
    // aggregateRating case is in wf-026-009-supplier-review.spec.ts).
    for (const b of [...home, ...pdp, ...prof]) {
      expect(JSON.stringify(b)).not.toMatch(/aggregateRating|"review"/);
    }
  });
});

// ---- analytics ---------------------------------------------------------------------------------------------------

test.describe("@WF-001 @WF-006 @WF-129 no analytics (D-11, BR-MKT-01)", () => {
  test.beforeEach(() => {
    test.skip(test.info().project.name !== WIDE, "server output; one width is enough");
  });

  test("@WF-001 @WF-006 @WF-129 no GA4 / Meta script or request, and no feeds", async ({
    page,
  }) => {
    const requested: string[] = [];
    page.on("request", (r) => requested.push(r.url()));
    const product = sampleable(await crawlSitemap(page), "products-0.xml")[0]?.loc;
    for (const path of [
      "/",
      "/c/jute-products",
      "/search?q=jute&type=products",
      requestUrl(product!),
      "/about",
      "/suppliers",
    ]) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      const srcs = await page
        .locator("script[src]")
        .evaluateAll((els) => els.map((e) => (e as HTMLScriptElement).src));
      for (const s of srcs) expect(s, path).not.toMatch(ANALYTICS);
      const inline = (await page.locator("script:not([src])").allTextContents()).join("\n");
      expect(inline, path).not.toMatch(/gtag\(|fbq\(|dataLayer\.push/);
    }
    expect(requested.filter((u) => ANALYTICS.test(u))).toEqual([]);
    for (const f of ["/feeds/google.xml", "/feeds/meta.xml", "/feeds/products.xml"]) {
      expect((await page.request.get(f)).status(), f).toBe(404);
    }
  });
});
