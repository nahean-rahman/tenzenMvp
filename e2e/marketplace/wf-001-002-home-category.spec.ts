// WF-001 homepage and WF-002 category landing (T2-17). Content comes from the seeded catalogue through CATL-01 /
// CAT-02 / CATL-02 / CATL-05 (BR-DISC-05 visibility), compared here with the same API. Covers guest vs signed-in,
// metadata / canonical / JSON-LD (ADR-007), the staging noindex header (BR-MKT-04), the release switch (D2; since T3-30
// the M3 switch ships on, so the RFQ band and "Post RFQ in …" show and lead to /rfq/new, ADR-007 §8 amendment),
// filters in the URL, pagination, the empty, invalid-filter
// and hidden-category (404) states, overflow at every width and axe.
import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { isolateClient, siteAbs } from "../auth/helpers";
import { NEEDS_DB, REMOTE, getPageRead, gotoPageRead, settlePageRead } from "../remote";
import {
  BUYER_OWNER,
  db,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  isMobile,
  signIn,
} from "../supplier/helpers";
import { expectCardMetrics, type CardMetrics } from "./supplier-metrics";

interface CategoryNode {
  id: string;
  slug: string;
  name: string;
  productCount: number;
  children: CategoryNode[];
}
interface Home {
  categories: CategoryNode[];
  recommendedCategories: { id: string; slug: string; name: string }[];
  featuredProducts: { id: string; name: string }[];
  verifiedSuppliers: ({ id: string; name: string } & CardMetrics)[];
  sourcingHubs: { key: string; label: string; productCount: number }[];
  stats: { verifiedSuppliers: number; liveProducts: number; buyerCountries: number };
}

const WIDE = "chromium-1280";

// Own client IP per test (as the other suites do): the public-read limit is per IP and the hero type-ahead, the
// header and these checks all count against it.
test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

// The public API is rate limited per IP (public-read, 120/min) and every worker shares one IP, so the read-only
// reference data is fetched once per worker.
let homeMemo: Promise<Home> | null = null;
let treeMemo: Promise<CategoryNode[]> | null = null;

async function getJson<T>(page: Page, path: string): Promise<T> {
  const res = await page.request.get(path);
  expect(res.status(), path).toBe(200);
  return (await res.json()) as T;
}

function home(page: Page): Promise<Home> {
  homeMemo ??= getJson<Home>(page, "/api/v1/catalog/home");
  return homeMemo;
}

async function jsonLd(page: Page, testId: string) {
  const raw = await page.getByTestId(testId).textContent();
  return JSON.parse(raw ?? "") as Record<string, unknown>;
}

async function canonical(page: Page) {
  return page.locator('link[rel="canonical"]').getAttribute("href");
}

/** Root category used by the category tests: has products and sub-categories (not Furniture, used for the empty case). */
async function richRoot(page: Page): Promise<CategoryNode> {
  treeMemo ??= getJson<{ items: CategoryNode[] }>(page, "/api/v1/categories?depth=2").then(
    (r) => r.items,
  );
  const items = await treeMemo;
  const root = items.find(
    (c) =>
      c.slug !== "furniture" &&
      c.productCount > 1 &&
      c.children.filter((x) => x.productCount > 0).length > 1,
  );
  expect(root, "a seeded category with products in two sub-categories").toBeTruthy();
  return root!;
}

test.describe("@WF-001 homepage", () => {
  test("@WF-001 a guest sees spec 04 §1 sections filled from the seeded catalogue", async ({
    page,
  }) => {
    const data = await home(page);
    const res = await page.goto("/");
    expect(res?.status()).toBe(200);
    expect(res?.headers()["x-robots-tag"]).toContain("noindex");
    const root = page.getByTestId("home-page");
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "Source directly from verified Bangladeshi manufacturers",
      }),
    ).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);

    // Trust line from real counts.
    const trust = root.getByTestId("home-trust-line");
    await expect(trust).toContainText(
      `${data.stats.verifiedSuppliers.toLocaleString("en-US")} verified supplier`,
    );
    await expect(trust).toContainText(`${data.stats.liveProducts.toLocaleString("en-US")} product`);
    // Guest footer in the hero; no welcome strip.
    await expect(root.getByRole("link", { name: "Create a buyer account" })).toHaveAttribute(
      "href",
      "/auth/sign-up?type=buyer",
    );
    await expect(root.getByTestId("home-welcome")).toHaveCount(0);

    // Sections in spec order (the data sections stream in behind a skeleton).
    await expect(root.getByTestId("home-categories")).toBeVisible();
    const order = await root
      .locator("[data-testid^=home-]")
      .evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")));
    const sections = [
      "home-categories",
      "home-featured",
      "home-suppliers",
      "home-hubs",
      "home-recommended",
      "home-how",
      "home-trust",
      "home-sell",
    ];
    expect(order.filter((x) => sections.includes(x ?? ""))).toEqual(sections);

    const cats = root.getByTestId("home-categories").getByRole("listitem");
    await expect(cats).toHaveCount(data.categories.length);
    for (const [i, c] of data.categories.entries()) {
      await expect(cats.nth(i)).toContainText(c.name);
      await expect(cats.nth(i).getByRole("link")).toHaveAttribute("href", `/c/${c.slug}`);
    }
    const featured = root.getByTestId("home-featured").getByRole("article");
    await expect(featured).toHaveCount(data.featuredProducts.length);
    for (const p of data.featuredProducts)
      await expect(root.getByTestId("home-featured")).toContainText(p.name);
    const suppliers = root.getByTestId("home-suppliers").getByRole("article");
    await expect(suppliers).toHaveCount(data.verifiedSuppliers.length);
    // FF_SUPPLIER_METRICS / FF_SUPPLIER_REVIEWS on (B-23 approved D-31): each card shows the API's metrics, and a rating
    // only when the supplier has reviews; no invented wireframe text.
    for (const sup of data.verifiedSuppliers)
      await expectCardMetrics(suppliers.filter({ hasText: sup.name }).first(), sup);
    await expect(root.getByTestId("home-suppliers")).not.toContainText(/Responds in/);
    await expect(root.getByTestId("home-hub")).toHaveCount(data.sourcingHubs.length);
    await expect(root.getByTestId("home-hub").first()).toHaveAttribute(
      "href",
      /\/search\?type=products&district=/,
    );
    // FF_DISCOVERY_PERSONALIZATION on (B-60 approved D-31, BR-DISC-09): a guest gets the categories ranked by product
    // views in the last 30 days, in the order CATL-01 returns them.
    await expect(root.getByTestId("home-recommended").getByRole("link")).toHaveText(
      data.recommendedCategories.map((c) => c.name),
    );

    // D2 / ADR-007 §8 amendment: the M3 switch ships on (T3-30), so the RFQ band (spec 04 §1 item 9) shows
    // and posts to /rfq/new. B-60: still no testimonials.
    const band = root.getByTestId("home-rfq");
    await expect(band).toBeVisible();
    await expect(band.locator("form")).toHaveAttribute("action", "/rfq/new");
    await expect(band.getByRole("button", { name: "Post an RFQ" })).toBeVisible();
    await expect(root).not.toContainText(/testimonial/i);
    await expect(root.getByTestId("home-sell-cta")).toHaveAttribute("href", "/sell");

    // ADR-007: canonical from the site URL, Organization JSON-LD without placeholder contacts.
    expect(await canonical(page)).toBe(siteAbs("/"));
    const org = await jsonLd(page, "jsonld-organization");
    expect(org).toMatchObject({
      "@context": "https://schema.org",
      "@type": "Organization",
      name: "Tenzen.shop",
    });
    expect(org.url).toBe(siteAbs("/"));
    expect(org).not.toHaveProperty("contactPoint");
    expect(org).not.toHaveProperty("address");

    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });

  test("@WF-001 a signed-in buyer gets the welcome strip instead of the sign-up line", async ({
    page,
  }) => {
    test.skip(test.info().project.name !== WIDE, "session variant, one width is enough");
    await signIn(page, BUYER_OWNER);
    await page.goto("/");
    const welcome = page.getByTestId("home-welcome");
    await expect(welcome).toContainText("Welcome back");
    await expect(welcome.getByRole("link", { name: "Buyer dashboard" })).toHaveAttribute(
      "href",
      "/buyer",
    );
    await expect(
      page.getByTestId("home-page").getByRole("link", { name: "Create a buyer account" }),
    ).toHaveCount(0);
    await expectNoAxeViolations(page);
  });

  test("@WF-001 the hero searches products with type-ahead, and suppliers when switched", async ({
    page,
  }) => {
    await page.goto("/");
    const hero = page.getByTestId("hero-search");
    const box = hero.getByRole("combobox", { name: "Search products" });
    await box.click();
    await box.pressSequentially("jute");
    await expect(
      page
        .getByRole("listbox", { name: "Search products suggestions" })
        .getByRole("option")
        .first(),
    ).toBeVisible();
    await expect(box).toHaveAttribute("aria-expanded", "true");
    await box.press("Escape");
    await box.press("Enter");
    await expect(page).toHaveURL(/\/search\?q=jute&type=products$/);

    await page.goto("/");
    await page.getByTestId("hero-search").getByRole("radio", { name: "Suppliers" }).click();
    const sbox = page
      .getByTestId("hero-search")
      .getByRole("combobox", { name: "Search suppliers" });
    await sbox.fill("denim");
    await sbox.press("Escape");
    await sbox.press("Enter");
    await expect(page).toHaveURL(/\/search\?q=denim&type=suppliers$/);
  });

  test("@WF-001 a category tile opens its landing page", async ({ page }) => {
    const data = await home(page);
    const first = data.categories[0]!;
    await page.goto("/");
    await page
      .getByTestId("home-categories")
      .getByRole("link", { name: new RegExp(first.name) })
      .click();
    await expect(page).toHaveURL(new RegExp(`/c/${first.slug}$`));
    await expect(page.getByRole("heading", { level: 1, name: first.name })).toBeVisible();
  });

  test("@WF-001 the RFQ band (always on since T5-00) leads a guest to the RFQ sign-in prompt", async ({
    page,
  }) => {
    await page.goto("/");
    const band = page.getByTestId("home-rfq");
    await band.getByLabel("Product").fill("Cotton tote bags");
    await band.getByRole("button", { name: "Post an RFQ" }).click();
    await expect(page).toHaveURL(/\/rfq\/new\?/);
    await expect(page.getByRole("heading", { level: 1, name: "Sign in to post an RFQ" })).toBeVisible();
    await expect(page.getByTestId("rfq-sign-in")).toBeVisible();
  });
});

test.describe("@WF-002 category landing", () => {
  test("@WF-002 a root category shows counts, sub-categories, products, suppliers and its SEO data", async ({
    page,
  }) => {
    const cat = await richRoot(page);
    const list = await getJson<{ total: number; items: { name: string }[] }>(
      page,
      `/api/v1/catalog/products?category=${cat.slug}&pageSize=24&facets=false`,
    );
    const res = await gotoPageRead(page, `/c/${cat.slug}`);
    expect(res?.status()).toBe(200);
    expect(res?.headers()["x-robots-tag"]).toContain("noindex");
    const root = page.getByTestId("category-page");
    await expect(page.getByRole("heading", { level: 1, name: cat.name })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText("Home");
    await expect(root.getByTestId("category-stats")).toContainText(
      `${cat.productCount} ${cat.productCount === 1 ? "product" : "products"}`,
    );
    await expect(root.getByTestId("category-stats")).toContainText(/verified supplier/);
    const subs = root.getByTestId("category-subcategories").getByRole("link");
    await expect(subs).toHaveCount(cat.children.length);
    for (const ch of cat.children)
      await expect(root.getByTestId("category-subcategories")).toContainText(ch.name);
    await expect(root.getByTestId("results-region").getByRole("article")).toHaveCount(
      list.items.length,
    );
    await expect(root.getByRole("status").filter({ hasText: "Showing" })).toContainText(
      `of ${list.total.toLocaleString("en-US")}`,
    );
    await expect(root.getByTestId("category-suppliers").getByRole("article").first()).toBeVisible();
    // D2 / ADR-007 §8 amendment: the M3 switch ships on (T3-30), so "Post RFQ in …" shows with the category
    // pre-selected (its target is checked to render in the empty-category test and the band test below).
    const postRfq = root.getByTestId("category-post-rfq");
    await expect(postRfq).toBeVisible();
    await expect(postRfq).toHaveText(`Post RFQ in ${cat.name}`);
    await expect(postRfq).toHaveAttribute(
      "href",
      `/rfq/new?${new URLSearchParams({ category: cat.slug }).toString()}`,
    );
    await expect(root.getByTestId("category-browse-all")).toHaveAttribute(
      "href",
      `/search?type=products&category=${cat.slug}`,
    );

    expect(await canonical(page)).toBe(siteAbs(`/c/${cat.slug}`));
    // ADR-007 §5 (T2-26): on staging the root robots meta is `noindex, nofollow` on every page, overriding the
    // per-page rule (which unit tests cover in production config); the indexable shape is the bare canonical above.
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      "noindex, nofollow",
    );
    const crumbs = await jsonLd(page, "jsonld-breadcrumbs");
    expect(crumbs["@type"]).toBe("BreadcrumbList");
    const items = crumbs.itemListElement as { position: number; name: string; item: string }[];
    expect(items.map((i) => i.name)).toEqual(["Home", cat.name]);
    expect(items[1]!.item).toBe(siteAbs(`/c/${cat.slug}`));

    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });

  test("@WF-002 @WF-005 category cards carry the save heart and inquiry actions; supplier cards stay in the orange budget", async ({
    page,
  }) => {
    // UX-4: the same card actions as /search and home. UX-10: product cards say "Contact Supplier".
    // UX-3: supplier-card "Send Inquiry" is the orange outline (spec 02 orange budget). UX-1: the logo is not hidden
    // under the cover. UX-2: the verification badge is not clipped in the 2-column grid at 375.
    const cat = await richRoot(page);
    await gotoPageRead(page, `/c/${cat.slug}`);
    const product = page.getByTestId("results-region").getByRole("article").first();
    await expect(product.getByRole("button", { name: /^Save / })).toBeVisible();
    const contact = product.getByRole("button", { name: "Contact Supplier" });
    await expect(contact).toBeVisible();
    await expect(product.getByRole("button", { name: "Send Inquiry" })).toHaveCount(0);

    const supplier = page.getByTestId("category-suppliers").getByRole("article").first();
    await expect(supplier.getByRole("button", { name: /^Save / })).toBeVisible();
    await expect(supplier.getByRole("link", { name: "View Profile" })).toBeVisible();
    const send = supplier.getByRole("button", { name: "Send Inquiry" });
    await expect(send).toHaveAttribute("data-variant", "outline-brand");
    await expect(
      page.getByTestId("category-suppliers").locator('[data-variant="primary"]'),
    ).toHaveCount(0);
    const logo = supplier.getByTestId("supplier-card-logo");
    await logo.scrollIntoViewIfNeeded();
    const logoOnTop = await logo.evaluate((el) => {
      // The card's stretched title link covers the whole card on purpose; set it aside for the paint check.
      const link = el.closest("article")!.querySelector<HTMLElement>(".tz-card-link")!;
      link.style.visibility = "hidden";
      const r = el.getBoundingClientRect();
      // Sample the top quarter of the logo, which overlaps the cover.
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 4);
      link.style.visibility = "";
      return !!hit && el.contains(hit);
    });
    expect(logoOnTop, "supplier logo paints above the cover").toBe(true);

    // Every visible badge row fits its card (no clipped "Verified Exporter").
    const clipped = await page
      .getByTestId("results-region")
      .getByTestId("product-card-badges")
      .evaluateAll((rows) =>
        rows.flatMap((row) => {
          const card = row.closest("article")!.getBoundingClientRect();
          return [...row.children]
            .filter((b) => {
              const r = b.getBoundingClientRect();
              return r.right > card.right + 0.5 || b.scrollWidth > b.clientWidth + 0.5;
            })
            .map((b) => b.textContent);
        }),
      );
    expect(clipped).toEqual([]);

    // Guest: the shared inquiry flow asks to sign in, and focus returns to the card action.
    await contact.click();
    const prompt = page.getByRole("dialog", { name: "Sign in to send an inquiry" });
    await expect(prompt).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(prompt).toBeHidden();
    await expect(contact).toBeFocused();
    await expectNoHorizontalOverflow(page);
  });

  test("@WF-002 filters live in the URL, are noindex with the bare canonical, and clear", async ({
    page,
  }) => {
    const cat = await richRoot(page);
    await gotoPageRead(page, `/c/${cat.slug}`);
    const root = page.getByTestId("category-page");
    let panel = root.getByTestId("facet-panel").first();
    if (isMobile(page)) {
      await root.getByRole("button", { name: /^Filters/ }).click();
      panel = page.getByRole("dialog", { name: "Filters" }).getByTestId("facet-panel");
    }
    const box = panel.getByRole("checkbox").first();
    await box.check();
    if (isMobile(page))
      await page
        .getByRole("dialog", { name: "Filters" })
        .getByRole("button", { name: /Apply Filters|Show/ })
        .click();
    await expect(page).toHaveURL(/verification=/);
    const value = new URL(page.url()).searchParams.get("verification")!;
    const filtered = await getJson<{ total: number }>(
      page,
      `/api/v1/catalog/products?category=${cat.slug}&verification=${value}&pageSize=1&facets=false`,
    );
    await expect(root.getByRole("status").filter({ hasText: "Showing" })).toContainText(
      `of ${filtered.total.toLocaleString("en-US")}`,
    );
    await expect(root.getByRole("list", { name: "Active filters" })).toBeVisible();
    // ADR-007 §4.
    expect(await canonical(page)).toBe(siteAbs(`/c/${cat.slug}`));
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    await expectNoAxeViolations(page);

    await root.getByRole("button", { name: "Clear All" }).last().click();
    await expect(page).toHaveURL(new RegExp(`/c/${cat.slug}$`));
  });

  test("@WF-002 sub-categories, canonical redirects, pages and an invalid filter link", async ({
    page,
  }) => {
    test.skip(test.info().project.name !== WIDE, "navigation states, one width is enough");
    const cat = await richRoot(page);
    const sub = cat.children.find((c) => c.productCount > 0)!;
    await gotoPageRead(page, `/c/${cat.slug}`);
    await page
      .getByTestId("category-subcategories")
      .getByRole("link", { name: new RegExp(sub.name) })
      .click();
    await expect(page).toHaveURL(new RegExp(`/c/${cat.slug}/${sub.slug}$`));
    await settlePageRead(page);
    await expect(page.getByRole("heading", { level: 1, name: sub.name })).toBeVisible();
    const crumbs = await jsonLd(page, "jsonld-breadcrumbs");
    expect((crumbs.itemListElement as { name: string }[]).map((i) => i.name)).toEqual([
      "Home",
      cat.name,
      sub.name,
    ]);

    // A sub-category reached by its bare slug redirects to the canonical path (308).
    const direct = await getPageRead(page, `/c/${sub.slug}`, { maxRedirects: 0 });
    expect(direct.status()).toBe(308);
    expect(direct.headers().location).toContain(`/c/${cat.slug}/${sub.slug}`);

    // Numbered pages with real links (pageSize keeps the seed small enough to page).
    await gotoPageRead(page, `/c/${cat.slug}?pageSize=1`);
    const pages = page.getByRole("navigation", { name: `${cat.name} result pages` });
    await expect(pages).toBeVisible();
    await expect(pages.getByRole("link", { name: "Next page" })).toHaveAttribute(
      "href",
      `/c/${cat.slug}?pageSize=1&page=2`,
    );
    await pages.getByRole("link", { name: "Next page" }).click();
    await expect(page).toHaveURL(/page=2/);
    await settlePageRead(page);
    await expect(page.getByTestId("results-region").getByRole("article")).toHaveCount(1);
    // Past the last page: derived from the category's product count (page is capped at 100 by the API schema, so a
    // fixed `pageSize=1&page=100` stops being past the end once a root category holds 100+ products).
    const maxPageSize = 48;
    const pastEndPage = Math.ceil(cat.productCount / maxPageSize) + 1;
    expect(pastEndPage, "past-end page within the API's page limit").toBeLessThanOrEqual(100);
    await gotoPageRead(page, `/c/${cat.slug}?pageSize=${maxPageSize}&page=${pastEndPage}`);
    await expect(page.getByTestId("category-past-end")).toBeVisible();

    // A filter value the API rejects is dropped with a warning (validation state), not an error page. With
    // FF_SUPPLIER_TYPE_BUCKETS (B-63 (a) approved, BR-DISC-18) the supplier types are the Manufacturer / Trader /
    // Exporter buckets, so `exporter` is valid and a stored type such as `buying_house` is the rejected value.
    const bucket = await gotoPageRead(page, `/c/${cat.slug}?supplierType=exporter`);
    expect(bucket?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByTestId("category-invalid-filters")).toHaveCount(0);
    const bad = await gotoPageRead(page, `/c/${cat.slug}?supplierType=buying_house`);
    expect(bad?.status()).toBe(200);
    await expect(page.getByTestId("category-invalid-filters")).toBeVisible();
    await expect(page.getByTestId("results-region").getByRole("article").first()).toBeVisible();

    // Filtered empty: Clear Filters.
    await gotoPageRead(page, `/c/${cat.slug}?moqMin=99999999`);
    await expect(page.getByTestId("no-results")).toBeVisible();
    await page.getByRole("button", { name: "Clear Filters" }).click();
    await expect(page).toHaveURL(new RegExp(`/c/${cat.slug}$`));
    await expectNoAxeViolations(page);
  });

  test("@WF-002 unknown and hidden categories are 404; an empty category says so", async ({
    page,
  }) => {
    expect((await getPageRead(page, "/c/no-such-category-zz9")).status()).toBe(404);
    test.skip(REMOTE, NEEDS_DB);
    test.skip(test.info().project.name !== WIDE, "data states, one width is enough");
    const tag = randomBytes(4).toString("hex");
    const parent = await db.category.findUniqueOrThrow({ where: { slug: "furniture" } });
    const hidden = await db.category.create({
      data: {
        name: `Hidden E2E ${tag}`,
        slug: `hidden-e2e-${tag}`,
        parentId: parent.id,
        visibility: "hidden",
      },
    });
    const empty = await db.category.create({
      data: {
        name: `Empty E2E ${tag}`,
        slug: `empty-e2e-${tag}`,
        parentId: parent.id,
        position: 99,
      },
    });
    try {
      expect((await getPageRead(page, `/c/furniture/${hidden.slug}`)).status()).toBe(404);
      expect((await getPageRead(page, `/c/${hidden.slug}`)).status()).toBe(404);
      const res = await gotoPageRead(page, `/c/furniture/${empty.slug}`);
      expect(res?.status()).toBe(200);
      await expect(page.getByTestId("category-empty")).toContainText(
        `No products in ${empty.name} yet`,
      );
      // the M3 switch on (T3-30): the empty state offers Post an RFQ for this category instead of Browse
      // Categories, and the target renders (a guest gets the sign-in prompt that resumes into the wizard).
      const rfqLink = page.getByTestId("category-empty").getByRole("link", { name: "Post an RFQ" });
      await expect(rfqLink).toHaveAttribute(
        "href",
        `/rfq/new?${new URLSearchParams({ category: empty.slug }).toString()}`,
      );
      await expectNoAxeViolations(page);
      await rfqLink.click();
      await expect(page).toHaveURL(new RegExp(`/rfq/new\\?category=${empty.slug}$`));
      await expect(page.getByTestId("rfq-auth-prompt")).toBeVisible();
      await expect(page.getByTestId("rfq-sign-in")).toHaveAttribute(
        "href",
        `/auth/sign-in?${new URLSearchParams({ next: `/buyer/rfqs/new?category=${empty.slug}` }).toString()}`,
      );
    } finally {
      await db.category.deleteMany({ where: { id: { in: [hidden.id, empty.id] } } });
    }
  });
});
