// WF-008 supplier directory, WF-009 supplier profile (T2-20) and the D-10 screens WF-010 collections / WF-011 trending
// & featured suppliers (T2-21). Content is compared with the same public API the pages read in-process (CATL-05/06/07,
// CATL-08/09/10; BR-DISC-05). Covers: directory facets in the URL (supplier type = stored types while
// FF_SUPPLIER_TYPE_BUCKETS is off, B-63), search, sort, grid / list, pages, empty and invalid-filter states; profile tabs
// in the URL, public catalogue / brochure downloads, certificates as badges only (FF_PUBLIC_CERTIFICATE_DOWNLOAD off),
// the BR-ACC-10 contact block per caller, suspended → 404 with search (BR-SUP-02), unverified → grey notice + noindex +
// no JSON-LD (BR-VER-15), 308 to the canonical slug, Organization (no phone / email) + BreadcrumbList JSON-LD; Send
// inquiry through the shared modal (guest → sign in → resume → INQ-01 `sent`), disabled with the reason for viewer /
// supplier-only; save; collections and the featured hub (trending empty state and a ranked fixture); D2 (no RFQ entry
// point on the directory; since T3-30 the M3 switch ships on, so the profile's Request Quote / Request Custom
// RFQ and the collection's Post an RFQ show and lead to pages that render, ADR-007 §8 amendment); axe and overflow at
// every width.
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import {
  createUser,
  isolateClient,
  requestUrl,
  siteAbs as abs,
  TEST_PASSWORD,
} from "../auth/helpers";
import { NEEDS_DB, REMOTE, getPacingRateLimit, submitAuthForm } from "../remote";
import { expectCardMetrics, expectDetailMetrics, type CardMetrics, type DetailMetrics } from "./supplier-metrics";
import {
  BUYER_OWNER,
  SUPPLIER_OWNER,
  db,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  isMobile,
  jutebagsCategory,
  signIn,
} from "../supplier/helpers";

const WIDE = "chromium-1280";
const BUYER_VIEWER = "lena.fischer@example.test"; // BUY-2001 viewer

interface Facet {
  value: string;
  label?: string;
  count: number;
}
interface SupplierCard {
  id: string;
  slug: string;
  name: string;
  verificationLevel: string;
  mainCategories: { slug: string; name: string }[];
  metrics?: CardMetrics["metrics"];
  rating?: CardMetrics["rating"];
}
interface SupplierPage {
  total: number;
  totalPages: number;
  items: SupplierCard[];
  facets: { verification: Facet[]; supplierType: Facet[] };
}
interface Profile {
  id: string;
  slug: string;
  name: string;
  state: string;
  publicProductCount: number;
  metrics?: DetailMetrics | null;
  documents: { title: string; downloadUrl: string }[];
  certificationBadges: { name: string; downloadUrl: string | null }[];
  contact: {
    mode: "shown" | "via_tenzen";
    person: { name: string; phone: string | null; email: string | null } | null;
  };
}
interface CollectionSummary {
  slug: string;
  title: string;
  productCount: number;
}
interface Collection extends CollectionSummary {
  total: number;
  items: { id: string; name: string }[];
  more: CollectionSummary[];
}
interface Hub {
  featured: SupplierCard[];
  trending: { supplier: SupplierCard; inquiries30d: number; trendPercent: number | null }[];
}

test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

const profilePath = (s: { slug: string; id: string }) => `/s/${s.slug}-${s.id}`;

async function getJson<T>(page: Page, path: string): Promise<T> {
  const res = await getPacingRateLimit(page.request, path);
  expect(res.status(), path).toBe(200);
  return (await res.json()) as T;
}

async function jsonLd(page: Page, testId: string) {
  return JSON.parse((await page.getByTestId(testId).textContent()) ?? "") as Record<
    string,
    unknown
  >;
}

async function hydrated(page: Page) {
  await expect(page.locator("html[data-search-ready]")).toHaveCount(1);
}

async function canonical(page: Page) {
  return page.locator('link[rel="canonical"]').getAttribute("href");
}

/** A fictional supplier (active + verified unless overridden) with one approved product in Jute Bags. */
async function fixtureSupplier(
  over: { status?: "active" | "suspended" | "pending"; level?: "verified" | "unverified" } = {},
) {
  const tag = randomUUID().slice(0, 8);
  const { sub } = await jutebagsCategory();
  const supplier = await db.supplierCompany.create({
    data: {
      id: randomUUID(),
      legalName: `Profile Fixture ${tag} Ltd (fictional)`,
      slug: `profile-fixture-${tag}`,
      companyType: "manufacturer",
      status: over.status ?? "active",
      verificationLevel: over.level ?? "verified",
      division: "Khulna",
      district: "Khulna",
      exportMarkets: ["EU"],
      mainCategories: [sub.id],
      contactName: "Rina Akter (fictional)",
      contactPhone: "+8801700000000",
      contactEmail: `fixture-${tag}@example.test`,
      contactVisibility: "public",
      onboardingCompletedAt: new Date(),
    },
  });
  const product = await db.product.create({
    data: {
      id: randomUUID(),
      supplierId: supplier.id,
      categoryId: sub.id,
      name: `Profile fixture jute tote ${tag}`,
      slug: `profile-fixture-jute-tote-${tag}`,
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
      status: "approved",
      publishedAt: new Date(),
    },
  });
  return { supplier, product, path: `/s/${supplier.slug}-${supplier.publicId}` };
}

// ---- WF-008 -----------------------------------------------------------------------------------------------------

test.describe("@WF-008 supplier directory", () => {
  test("@WF-008 long single-choice filters collapse after 6 options behind Show More (UX-13)", async ({
    page,
  }) => {
    test.skip(
      (page.viewportSize()?.width ?? 0) < 768,
      "the side panel; phones use the same panel in a sheet",
    );
    await page.goto("/suppliers");
    const panel = page.getByRole("complementary", { name: "Supplier filters" });
    const category = panel.getByRole("radiogroup", { name: "Category" });
    await expect(category).toBeVisible();
    // The seed has ~40 sub-categories: "All categories" + 6 options, the rest behind the button.
    const region = category.locator("..");
    await expect(category.getByRole("radio")).toHaveCount(7);
    await region.getByRole("button", { name: /^Show \d+ More$/ }).click();
    await expect.poll(() => category.getByRole("radio").count()).toBeGreaterThan(7);
    await region.getByRole("button", { name: "Show Fewer" }).click();
    await expect(category.getByRole("radio")).toHaveCount(7);
  });

  test("@WF-008 a guest sees the listable suppliers from CATL-05 with their metrics (B-23), SEO and no unverified row", async ({
    page,
  }) => {
    const api = await getJson<SupplierPage>(page, "/api/v1/catalog/suppliers?pageSize=24");
    const res = await page.goto("/suppliers");
    expect(res?.status()).toBe(200);
    expect(res?.headers()["x-robots-tag"]).toContain("noindex");
    const root = page.getByTestId("suppliers-page");
    await expect(page.getByRole("heading", { level: 1, name: "Find Suppliers" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    // The page groups thousands ("1,020", formatCount); fixture suppliers created by other specs during a full
    // run take the total past 1,000, so the API count is formatted the same way before comparing.
    await expect(root.getByTestId("suppliers-count")).toContainText(
      `${api.total.toLocaleString("en-US")} verified`,
    );
    const cards = root.getByTestId("supplier-results").getByRole("article");
    await expect(cards).toHaveCount(api.items.length);
    for (const s of api.items)
      await expect(root.getByTestId("supplier-results")).toContainText(s.name);
    // BR-VER-15 / BR-DISC-06: no unverified supplier in the list.
    expect(api.items.every((s) => s.verificationLevel !== "unverified")).toBe(true);
    await expect(root).not.toContainText("Tangail Weavers");
    // B-23 approved D-31 (FF_SUPPLIER_METRICS / FF_SUPPLIER_REVIEWS on): each card shows the API's metrics, and a rating
    // only when the supplier has reviews; D2: no RFQ entry point anywhere on the page.
    for (const s of api.items) await expectCardMetrics(cards.filter({ hasText: s.name }).first(), s);
    await expect(root).not.toContainText(/Responds in/);
    await expect(page.locator('main a[href^="/rfq/new"]')).toHaveCount(0);
    // Each card: View Profile link and an enabled Send Inquiry (guest gets the prompt on click).
    const first = api.items[0]!;
    const card = cards.filter({ hasText: first.name }).first();
    await expect(card.getByRole("link", { name: "View Profile" })).toHaveAttribute(
      "href",
      profilePath(first),
    );
    await expect(card.getByRole("button", { name: "Send Inquiry" })).toBeVisible();
    // UX-3: the card inquiry is the orange outline, not a solid orange button (spec 02 orange budget).
    await expect(card.getByRole("button", { name: "Send Inquiry" })).toHaveAttribute(
      "data-variant",
      "outline-brand",
    );
    // PERF B2: the first cards' covers (the LCP candidates) load eagerly with high priority; later ones stay lazy.
    const covers = await cards.evaluateAll((els) =>
      els.map((el) => {
        const img = el.querySelector<HTMLImageElement>("[data-testid=supplier-card-cover]");
        return img ? `${img.getAttribute("loading")}/${img.getAttribute("fetchpriority")}` : null;
      }),
    );
    covers.forEach((c, i) => {
      if (c === null) return;
      expect(c, `cover ${i}`).toBe(i < 3 ? "eager/high" : "lazy/null");
    });
    // Trending & featured hub link (FF_FEATURED_SUPPLIERS_HUB on outside production).
    await expect(root.getByTestId("suppliers-featured-link")).toHaveAttribute(
      "href",
      "/suppliers/featured",
    );

    // ADR-007: bare canonical, indexable shape, BreadcrumbList.
    expect(await canonical(page)).toBe(abs("/suppliers"));
    // ADR-007 §5 (T2-26): on staging the root robots meta is `noindex, nofollow` on every page, overriding the
    // per-page rule (which unit tests cover in production config); the indexable shape is the bare canonical above.
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      "noindex, nofollow",
    );
    const crumbs = await jsonLd(page, "jsonld-breadcrumbs");
    expect((crumbs.itemListElement as { name: string }[]).map((i) => i.name)).toEqual([
      "Home",
      "Suppliers",
    ]);

    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    // The list view's table scrolls inside its own frame at every width.
    await page.goto("/suppliers?view=list");
    await expect(page.getByTestId("supplier-results")).toHaveAttribute("data-view", "list");
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });

  test("@WF-008 a verification facet filters in the URL with the API count, noindex and the bare canonical", async ({
    page,
  }) => {
    await page.goto("/suppliers");
    await hydrated(page);
    const root = page.getByTestId("suppliers-page");
    let panel = root.getByTestId("facet-panel").first();
    if (isMobile(page)) {
      await root.getByRole("button", { name: /^Filters/ }).click();
      panel = page.getByRole("dialog", { name: "Filters" }).getByTestId("facet-panel");
    }
    await panel
      .getByRole("group", { name: "Verification level" })
      .getByRole("checkbox")
      .first()
      .check();
    if (isMobile(page))
      await page
        .getByRole("dialog", { name: "Filters" })
        .getByRole("button", { name: /^(Apply Filters|Show \d+ Results?)$/ })
        .click();
    await expect(page).toHaveURL(/verification=/);
    const value = new URL(page.url()).searchParams.get("verification")!;
    const filtered = await getJson<SupplierPage>(
      page,
      `/api/v1/catalog/suppliers?verification=${value}&pageSize=24&facets=false`,
    );
    await expect(root.getByRole("status").filter({ hasText: "Showing" })).toContainText(
      `of ${filtered.total.toLocaleString("en-US")}`,
    );
    await expect(root.getByTestId("supplier-results").getByRole("article")).toHaveCount(
      filtered.items.length,
    );
    await expect(root.getByRole("list", { name: "Active filters" })).toBeVisible();
    expect(await canonical(page)).toBe(abs("/suppliers"));
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    await expectNoAxeViolations(page);
    await root.getByRole("button", { name: "Clear All" }).last().click();
    await expect(page).toHaveURL(/\/suppliers$/);
  });

  test("@WF-008 supplier type shows the Manufacturer / Trader / Exporter buckets (FF_SUPPLIER_TYPE_BUCKETS); stored-type links warn", async ({
    page,
  }) => {
    test.skip(test.info().project.name !== WIDE, "facet content, one width is enough");
    const api = await getJson<SupplierPage>(page, "/api/v1/catalog/suppliers?pageSize=1");
    const labels = api.facets.supplierType.map((f) => f.label ?? f.value);
    // BR-DISC-18 (B-63 (a) approved): the three buckets replace the four stored company types.
    expect(api.facets.supplierType.map((f) => f.value)).toEqual(["manufacturer", "trader", "exporter"]);
    expect(labels).toEqual(["Manufacturer", "Trader", "Exporter"]);
    await page.goto("/suppliers");
    await hydrated(page);
    const group = page
      .getByTestId("facet-panel")
      .first()
      .getByRole("group", { name: "Supplier type" });
    const toggle = page
      .getByTestId("facet-panel")
      .first()
      .getByRole("button", { name: /^Supplier type/ });
    if ((await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
    for (const l of labels) await expect(group).toContainText(l);
    await expect(group.getByRole("checkbox", { name: /^Exporter\b/ })).toHaveCount(1);
    await expect(group.getByRole("checkbox", { name: /^Buying house\b/i })).toHaveCount(0);

    // A stored company type (only valid with the flag off) is a 422 for CATL-05: the page drops it with a warning.
    expect(
      (await page.request.get("/api/v1/catalog/suppliers?supplierType=buying_house")).status(),
    ).toBe(422);
    const res = await page.goto("/suppliers?supplierType=buying_house");
    expect(res?.status()).toBe(200);
    await expect(page.getByTestId("suppliers-invalid-filters")).toBeVisible();
    await expect(page.getByTestId("supplier-results").getByRole("article").first()).toBeVisible();
    // FF_SUPPLIER_METRICS on (B-23 approved D-31): the response-rate sort and the "90% or more" filter are offered.
    await page.getByRole("combobox", { name: "Sort by" }).click();
    await expect(page.getByRole("option", { name: "Response rate" })).toHaveCount(1);
    await expect(page.getByRole("option", { name: "Years in business" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(
      page.getByTestId("facet-panel").first().getByRole("button", { name: /^Response rate/ }),
    ).toHaveCount(1);
  });

  test("@WF-008 search, sort, list view, pages, past the end and the filtered empty state", async ({
    page,
  }) => {
    test.skip(test.info().project.name !== WIDE, "navigation states, one width is enough");
    const all = await getJson<SupplierPage>(
      page,
      "/api/v1/catalog/suppliers?pageSize=24&facets=false",
    );
    const target = all.items[0]!;
    const word = target.name.split(/\s+/)[0]!;
    const hits = await getJson<SupplierPage>(
      page,
      `/api/v1/catalog/suppliers?q=${encodeURIComponent(word)}&pageSize=24&facets=false`,
    );
    await page.goto("/suppliers");
    await hydrated(page);
    const search = page.getByTestId("suppliers-search");
    await search.getByRole("searchbox", { name: "Search suppliers" }).fill(word);
    await search.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(new RegExp(`/suppliers\\?q=${encodeURIComponent(word)}`));
    await expect(page.getByTestId("supplier-results").getByRole("article")).toHaveCount(
      hits.items.length,
    );
    await expect(page.getByTestId("suppliers-count")).toContainText(`matching “${word}”`);

    // Sort writes the URL; years_desc = oldest first (API order).
    await page.goto("/suppliers");
    await hydrated(page);
    await page.getByRole("combobox", { name: "Sort by" }).click();
    await page.getByRole("option", { name: "Years in business" }).click();
    await expect(page).toHaveURL(/sort=years_desc/);
    const byYears = await getJson<SupplierPage>(
      page,
      "/api/v1/catalog/suppliers?sort=years_desc&pageSize=24&facets=false",
    );
    await expect(page.getByTestId("supplier-results").getByRole("article").first()).toContainText(
      byYears.items[0]!.name,
    );

    // List view: one table row per supplier, Send Inquiry per row.
    await page.getByRole("radio", { name: "List" }).click();
    await expect(page).toHaveURL(/view=list/);
    const table = page.getByRole("region", { name: "Suppliers", exact: true });
    await expect(table.getByRole("row")).toHaveCount(byYears.items.length + 1);
    await expect(table.getByRole("button", { name: /Send Inquiry/ }).first()).toBeVisible();
    await expectNoAxeViolations(page);

    // Numbered pages with real links.
    await page.goto("/suppliers?pageSize=2");
    const pages = page.getByRole("navigation", { name: "Supplier result pages" });
    await expect(pages.getByRole("link", { name: "Next page" })).toHaveAttribute(
      "href",
      "/suppliers?pageSize=2&page=2",
    );
    await pages.getByRole("link", { name: "Next page" }).click();
    await expect(page).toHaveURL(/page=2/);
    await expect(page.getByTestId("supplier-results").getByRole("article")).toHaveCount(2);
    // Past the end = a few pages after the last. A fixed `pageSize=2&page=100` stops being past the end once a full
    // M0..M2 run has created 200+ listable suppliers (page is capped at 100), so use the largest page size.
    const big = await getJson<SupplierPage>(page, "/api/v1/catalog/suppliers?pageSize=48");
    const pastEnd = big.totalPages + 5;
    expect(pastEnd, "page cap 100 leaves room past the end").toBeLessThanOrEqual(100);
    await page.goto(`/suppliers?pageSize=48&page=${pastEnd}`);
    await expect(page.getByTestId("suppliers-past-end")).toBeVisible();

    // Filtered empty → Clear Filters. The query must share no word with any supplier name: "zzqx-no-such-supplier"
    // is one 4+ character word to ADR-006 §5, and word_similarity scores it exactly 0.5 (the match threshold) against
    // any name containing "Supplier", which the M5 fixture suppliers ("M5 Supplier <token>") in the shared run
    // database have. Letters and digits mixed this way are in no seeded or fixture name.
    await page.goto("/suppliers?q=qx7zv9-zz4kq8");
    await hydrated(page);
    await expect(page.getByTestId("no-results")).toBeVisible();
    await expect(
      page.getByRole("heading", {
        name: "No suppliers match “qx7zv9-zz4kq8” with these filters",
      }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Clear Filters" }).click();
    await expect(page).toHaveURL(/\/suppliers$/);
  });

  test("@WF-008 Send Inquiry and Save: guest prompt, buyer modal, viewer disabled with the reason", async ({
    page,
  }) => {
    test.skip(test.info().project.name !== WIDE, "action states, one width is enough");
    const api = await getJson<SupplierPage>(
      page,
      "/api/v1/catalog/suppliers?pageSize=24&facets=false",
    );
    const s = api.items[0]!;
    await page.goto("/suppliers");
    await hydrated(page);
    const card = () =>
      page.getByTestId("supplier-results").getByRole("article").filter({ hasText: s.name }).first();
    await card().getByRole("button", { name: "Send Inquiry" }).click();
    const prompt = page.getByRole("dialog", { name: "Sign in to send an inquiry" });
    await expect(prompt).toBeVisible();
    expect(
      decodeURIComponent(
        (await prompt.getByRole("link", { name: "Sign In" }).getAttribute("href"))!,
      ),
    ).toContain(`/suppliers?resume=inquiry.${s.id}`);
    await page.keyboard.press("Escape");
    await card()
      .getByRole("button", { name: `Save ${s.name}` })
      .click();
    await expect(page.getByRole("dialog", { name: "Sign in to save" })).toBeVisible();
    await page.keyboard.press("Escape");

    await signIn(page, BUYER_OWNER);
    await page.goto("/suppliers");
    await hydrated(page);
    await card().getByRole("button", { name: "Send Inquiry" }).click();
    const modal = page.getByRole("dialog", { name: "Send inquiry" });
    await expect(modal).toBeVisible();
    await expect(modal.getByTestId("inquiry-message")).toHaveValue(new RegExp(s.name));
    await expectNoAxeViolations(page);
    await modal.getByTestId("inquiry-cancel").click();
    await expect(modal).toHaveCount(0);
    // Focus returns to the card's trigger.
    await expect(card().getByRole("button", { name: "Send Inquiry" })).toBeFocused();
    // Save toggles SAVE-02 / SAVE-03 (state from SAVE-01).
    const heart = card().getByRole("button", { name: `Save ${s.name}` });
    const before = await heart.getAttribute("aria-pressed");
    await heart.click();
    await expect(heart).toHaveAttribute("aria-pressed", before === "true" ? "false" : "true");
    await heart.click();
    await expect(heart).toHaveAttribute("aria-pressed", before ?? "false");

    await page.context().clearCookies();
    await signIn(page, BUYER_VIEWER);
    await page.goto("/suppliers");
    await hydrated(page);
    const trigger = card().getByRole("button", { name: "Send Inquiry" });
    await expect(trigger).toHaveAttribute("aria-disabled", "true");
    const describedBy = await trigger.getAttribute("aria-describedby");
    await expect(page.locator(`[id="${describedBy}"]`)).toHaveText(/role is Viewer/);
  });
});

// ---- WF-009 -----------------------------------------------------------------------------------------------------

test.describe("@WF-009 supplier profile", () => {
  test("@WF-009 a guest sees the profile from CATL-06: header, tabs, trust panel, contact via Tenzen and SEO", async ({
    page,
  }) => {
    const p = await getJson<Profile>(page, "/api/v1/catalog/suppliers/SUP-1001");
    expect(p.state).toBe("active");
    const res = await page.goto(profilePath(p));
    expect(res?.status()).toBe(200);
    expect(res?.headers()["x-robots-tag"]).toContain("noindex");
    const root = page.getByTestId("supplier-profile");
    await expect(root).toHaveAttribute("data-state", "active");
    await expect(page.getByRole("heading", { level: 1, name: p.name })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(root.getByTestId("profile-header")).toContainText(p.id);
    await hydrated(page);
    const tabs = page.getByRole("tablist", { name: "Supplier profile sections" });
    for (const t of [
      "Overview",
      /^Products/,
      "Factory & Capabilities",
      "Certifications",
      "Documents",
      "Photos",
    ])
      await expect(tabs.getByRole("tab", { name: t })).toBeVisible();
    await expect(tabs.getByRole("tab", { name: /^Products/ })).toContainText(
      `(${p.publicProductCount})`,
    );
    await expect(root.getByTestId("profile-overview")).toContainText(`About ${p.name}`);
    // Trust panel: badge, the API's metrics (B-23, "—" until CRON-11 computes one), no trust score, timeline.
    const trust = root.getByTestId("trust-panel");
    await expect(trust).toContainText("Trust & Verification");
    await expectDetailMetrics(trust, p.metrics);
    await expect(root).not.toContainText(/Trust Score|\/ 100|★/);
    await expect(trust).toContainText("Verification timeline");
    // BR-ACC-10: guests never see contact details.
    const contact = root.getByTestId("profile-contact");
    await expect(contact).toHaveAttribute("data-mode", "via_tenzen");
    await expect(contact).not.toContainText(/@|\+880/);
    await expect(contact.getByTestId("profile-contact-sign-in")).toBeVisible();
    // D2 / ADR-007 §8 amendment: the M3 switch ships on (T3-30), so Request Quote and Request Custom RFQ
    // show; a guest's Custom RFQ goes to /rfq/new with the supplier pre-selected (its target is opened at the end).
    await expect(root.getByTestId("profile-request-quote")).toBeVisible();
    await expect(root.getByTestId("profile-request-quote")).toHaveText("Request Quote");
    await expect(root.getByTestId("profile-custom-rfq")).toBeVisible();
    const customRfq = root.getByTestId("profile-custom-rfq-link");
    await expect(customRfq).toHaveText("Request Custom RFQ");
    await expect(customRfq).toHaveAttribute("href", `/rfq/new?supplier=${p.id}`);
    await expect(page.locator('main a[href^="/rfq/new"]')).toHaveCount(1);

    // ADR-007: canonical, Organization without phone / email, BreadcrumbList.
    expect(await canonical(page)).toBe(abs(profilePath(p)));
    // ADR-007 §5 (T2-26): on staging the root robots meta is `noindex, nofollow` on every page, overriding the
    // per-page rule (which unit tests cover in production config); the indexable shape is the bare canonical above.
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      "noindex, nofollow",
    );
    const org = await jsonLd(page, "jsonld-organization");
    expect(org).toMatchObject({
      "@context": "https://schema.org",
      "@type": "Organization",
      name: p.name,
      url: abs(profilePath(p)),
    });
    expect(JSON.stringify(org)).not.toMatch(/telephone|email|contactPoint|aggregateRating|review/);
    const crumbs = await jsonLd(page, "jsonld-breadcrumbs");
    expect((crumbs.itemListElement as { name: string }[]).map((i) => i.name)).toEqual([
      "Home",
      "Suppliers",
      p.name,
    ]);

    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    // The visible M3 entry points lead somewhere real: Request Quote opens the guest sign-in prompt, Request Custom
    // RFQ the /rfq/new sign-in page that resumes into the wizard with the supplier pre-selected.
    await root.getByTestId("profile-request-quote").click();
    const prompt = page.getByRole("dialog", { name: "Sign in to request a quote" });
    await expect(prompt).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(prompt).toHaveCount(0);
    await customRfq.click();
    await expect(page).toHaveURL(new RegExp(`/rfq/new\\?supplier=${p.id}$`));
    await expect(page.getByTestId("rfq-auth-prompt")).toBeVisible();
    await expect(page.getByTestId("rfq-sign-in")).toHaveAttribute(
      "href",
      `/auth/sign-in?${new URLSearchParams({ next: `/buyer/rfqs/new?supplier=${p.id}` }).toString()}`,
    );
  });

  test("@WF-009 a signed-in buyer's Request Custom RFQ opens the RFQ wizard with the supplier invited", async ({
    page,
  }) => {
    await signIn(page, BUYER_OWNER);
    const p = await getJson<Profile>(page, "/api/v1/catalog/suppliers/SUP-1001");
    await page.goto(profilePath(p));
    const link = page.getByTestId("profile-custom-rfq-link");
    await expect(link).toHaveAttribute("href", `/buyer/rfqs/new?supplier=${p.id}`);
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/buyer/rfqs/new\\?supplier=${p.id}$`));
    await expect(page.getByRole("heading", { level: 1, name: "Create RFQ" })).toBeVisible();
    await expect(page.getByTestId("rfq-form")).toBeVisible();
  });

  test("@WF-009 tabs live in the URL: products (search, category, pages), documents download, certificate badges", async ({
    page,
  }) => {
    test.skip(test.info().project.name !== WIDE, "tab content, one width is enough");
    const p = await getJson<Profile>(page, "/api/v1/catalog/suppliers/SUP-1002");
    const catalog = await getJson<{ total: number; items: { name: string }[] }>(
      page,
      "/api/v1/catalog/suppliers/SUP-1002/products?pageSize=12",
    );
    await page.goto(profilePath(p));
    await hydrated(page);
    const tabs = page.getByRole("tablist", { name: "Supplier profile sections" });
    await tabs.getByRole("tab", { name: /^Products/ }).click();
    await expect(page).toHaveURL(/tab=products/);
    const products = page.getByTestId("profile-products");
    await expect(products.getByTestId("profile-products-count")).toContainText(
      `${catalog.total} product`,
    );
    await expect(products.getByRole("article")).toHaveCount(catalog.items.length);
    // Keyboard: arrows move between tabs.
    await tabs.getByRole("tab", { name: /^Products/ }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(tabs.getByRole("tab", { name: "Factory & Capabilities" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(page).toHaveURL(/tab=factory/);

    // A reload keeps the tab (server-rendered from the URL).
    await page.goto(`${profilePath(p)}?tab=products&pq=zzqx-none`);
    await expect(page.getByTestId("profile-products-filtered-empty")).toBeVisible();
    // Search for a word from the first product.
    const word = catalog.items[0]!.name.split(/\s+/)[0]!;
    await page.goto(`${profilePath(p)}?tab=products`);
    await page.getByRole("searchbox", { name: "Search this supplier's products" }).fill(word);
    await page.getByTestId("profile-products").getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(new RegExp(`pq=${encodeURIComponent(word)}`));
    await expect(page.getByTestId("profile-products").getByRole("article").first()).toBeVisible();
    // A tab / product state is not the canonical page.
    expect(await canonical(page)).toBe(abs(profilePath(p)));
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);

    // Documents: public brochure downloadable through UPL-09; company documents are badges only.
    await page.goto(`${profilePath(p)}?tab=documents`);
    const docs = page.getByTestId("profile-documents");
    expect(p.documents.length).toBeGreaterThan(0);
    for (const d of p.documents) {
      const row = docs.getByTestId("document-row").filter({ hasText: d.title });
      await expect(row.getByRole("link", { name: `Download ${d.title}` })).toHaveAttribute(
        "href",
        d.downloadUrl,
      );
      // Absolute public file URLs are built on the site URL (APP_BASE_URL); fetch the same path on the baseURL.
      const file = await page.request.get(requestUrl(d.downloadUrl));
      expect(file.status(), d.downloadUrl).toBe(200);
    }
    await expectNoAxeViolations(page);

    // Certifications: badges with status; no download while FF_PUBLIC_CERTIFICATE_DOWNLOAD is off (BR-FILE-09).
    await page.goto(`${profilePath(p)}?tab=certifications`);
    const certs = page.getByTestId("profile-certifications");
    for (const c of p.certificationBadges) {
      expect(c.downloadUrl).toBeNull();
      await expect(
        certs.getByTestId("certification-row").filter({ hasText: c.name }),
      ).toBeVisible();
    }
    await expect(certs.getByRole("link", { name: /^Download/ })).toHaveCount(0);
    await expectNoAxeViolations(page);
  });

  test("@WF-009 contact block per caller (BR-ACC-10): buyer sees public / buyers-only details, hidden stays via Tenzen", async ({
    page,
  }) => {
    test.skip(test.info().project.name !== WIDE, "role states, one width is enough");
    // Supplier-only: never the details.
    await signIn(page, SUPPLIER_OWNER);
    await page.goto("/s/x-SUP-1002");
    await expect(page.getByTestId("profile-contact")).toHaveAttribute("data-mode", "via_tenzen");
    await expect(page.getByTestId("profile-contact-note")).toContainText("buyer accounts");
    await page.context().clearCookies();

    await signIn(page, BUYER_OWNER);
    for (const [id, mode] of [
      ["SUP-1002", "shown"], // contact_visibility public
      ["SUP-1001", "shown"], // buyers_only
      ["SUP-1003", "via_tenzen"], // hidden
    ] as const) {
      const api = await getJson<Profile>(page, `/api/v1/catalog/suppliers/${id}`);
      await page.goto(profilePath(api));
      const contact = page.getByTestId("profile-contact");
      await expect(contact, id).toHaveAttribute("data-mode", api.contact.mode);
      expect(api.contact.mode, id).toBe(mode);
      if (api.contact.person) {
        await expect(contact).toContainText(api.contact.person.name);
        if (api.contact.person.email)
          await expect(
            contact.getByRole("link", { name: api.contact.person.email }),
          ).toHaveAttribute("href", `mailto:${api.contact.person.email}`);
      } else {
        await expect(contact).not.toContainText(/@/);
        await expect(contact.getByRole("button", { name: "Send Inquiry" })).toBeVisible();
      }
    }
    await expectNoAxeViolations(page);
  });

  test("@WF-009 slug 308, unknown 404 with search, suspended 404, unverified notice with noindex and no actions", async ({
    page,
  }) => {
    const p = await getJson<Profile>(page, "/api/v1/catalog/suppliers/SUP-1001");
    const r = await page.request.get(`/s/old-name-${p.id}?tab=documents`, { maxRedirects: 0 });
    expect(r.status()).toBe(308);
    expect(r.headers().location).toBe(`${profilePath(p)}?tab=documents`);

    for (const path of ["/s/no-such-supplier-SUP-99999999", "/s/no-id-here"]) {
      const nf = await page.goto(path);
      expect(nf?.status(), path).toBe(404);
      await expect(
        page.getByRole("heading", { level: 1, name: "This supplier profile isn't available" }),
      ).toBeVisible();
      await expect(
        page.getByTestId("supplier-not-found-search").getByRole("searchbox"),
      ).toBeVisible();
    }
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
    // The 404 search runs a supplier search.
    await page.getByTestId("supplier-not-found-search").getByRole("searchbox").fill("jute");
    await page
      .getByTestId("supplier-not-found-search")
      .getByRole("button", { name: "Search" })
      .click();
    await expect(page).toHaveURL(/\/search\?type=suppliers&q=jute/);

    test.skip(REMOTE, NEEDS_DB);
    // BR-SUP-02: suspended → 404 (and absent from the directory API).
    const suspended = await fixtureSupplier({ status: "suspended" });
    expect((await page.goto(suspended.path))?.status()).toBe(404);
    await expect(page.getByTestId("supplier-not-found-search")).toBeVisible();

    // BR-VER-15: unverified (pending) opens with the grey notice, noindex, no JSON-LD, no actions, no products.
    const pending = await fixtureSupplier({ status: "pending", level: "unverified" });
    const res = await page.goto(pending.path);
    expect(res?.status()).toBe(200);
    const root = page.getByTestId("supplier-profile");
    await expect(root).toHaveAttribute("data-state", "unverified");
    await expect(page.getByTestId("supplier-unverified-notice")).toContainText("not verified yet");
    // UX-5 (BR-VER-14, spec 02 §10): no badge for Unverified; the grey notice is the only signal.
    await expect(root.getByRole("heading", { level: 1 }).locator("..")).not.toContainText(
      "Unverified",
    );
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    await expect(page.getByTestId("jsonld-organization")).toHaveCount(0);
    await expect(root.getByTestId("profile-send-inquiry")).toHaveCount(0);
    await expect(root.getByTestId("save-toggle")).toHaveCount(0);
    await expect(page.getByTestId("profile-contact")).toHaveAttribute("data-mode", "via_tenzen");
    await expect(page.getByTestId("profile-contact")).not.toContainText(/@|\+880/);
    await expect(page.getByTestId("profile-featured-empty")).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });

  test("@WF-009 a guest sends an inquiry from the profile: sign in, the modal resumes, INQ-01 is Sent", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.skip(test.info().project.name !== WIDE, "end-to-end write, one width is enough");
    const f = await fixtureSupplier();
    const buyer = await createUser({ tag: "profile-guest", buyerCompany: true });
    await page.goto(f.path);
    await hydrated(page);
    await page.getByTestId("profile-send-inquiry").click();
    const prompt = page.getByRole("dialog", { name: "Sign in to send an inquiry" });
    await expect(prompt).toBeVisible();
    await prompt.getByRole("link", { name: "Sign In" }).click();
    await expect(page).toHaveURL(/\/auth\/sign-in\?next=/);
    await expect(page.locator("html[data-auth-ready]")).toHaveCount(1);
    await page.getByLabel("Work email").fill(buyer.email);
    await page.getByRole("textbox", { name: "Password", exact: true }).fill(TEST_PASSWORD);
    await submitAuthForm(page, page.getByRole("button", { name: "Sign In" }));

    const modal = page.getByRole("dialog", { name: "Send inquiry" });
    await expect(modal).toBeVisible({ timeout: 15_000 });
    await expect(page).toHaveURL(new RegExp(`${f.path}$`));
    const message = `Please share your catalogue and MOQ for jute totes (fictional ${randomUUID().slice(0, 6)}).`;
    await modal.getByTestId("inquiry-message").fill(message);
    await modal.getByTestId("inquiry-submit").click();
    // The dialog is renamed "Inquiry sent" on success.
    const done = page.getByRole("dialog", { name: "Inquiry sent" });
    const ok = done.getByTestId("inquiry-success-message");
    await expect(ok).toBeVisible();
    await expect(ok).toContainText(
      new RegExp(`Inquiry INQ-\\d+ sent to ${f.supplier.legalName.replace(/[()]/g, "\\$&")}`),
    );
    const inqId = (await ok.textContent())!.match(/INQ-\d+/)![0];
    const row = await db.inquiry.findUniqueOrThrow({ where: { publicId: inqId } });
    expect(row).toMatchObject({
      status: "sent",
      supplierId: f.supplier.id,
      productId: null,
      createdById: buyer.id,
    });
    await done.getByTestId("inquiry-success-close").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // The buyer now sees the contact details this supplier shares publicly with buyers (BR-ACC-10).
    await page.reload();
    await expect(page.getByTestId("profile-contact")).toHaveAttribute("data-mode", "shown");
    await expect(page.getByTestId("profile-contact")).toContainText("Rina Akter (fictional)");
  });

  test("@WF-009 viewer sees Send Inquiry disabled; a buyer saves and unsaves the supplier", async ({
    page,
  }) => {
    test.skip(test.info().project.name !== WIDE, "action states, one width is enough");
    await signIn(page, BUYER_VIEWER);
    await page.goto("/s/x-SUP-1001");
    await page.waitForURL(/\/s\/[a-z0-9-]+-SUP-1001$/);
    await hydrated(page);
    const trigger = page.getByTestId("profile-send-inquiry");
    await expect(trigger).toHaveAttribute("aria-disabled", "true");
    const describedBy = await trigger.getAttribute("aria-describedby");
    await expect(page.locator(`[id="${describedBy}"]`)).toHaveText(/role is Viewer/);
    await page.context().clearCookies();

    await signIn(page, BUYER_OWNER);
    await page.goto("/s/x-SUP-1003");
    await page.waitForURL(/SUP-1003$/);
    await hydrated(page);
    const heart = page.getByTestId("profile-actions").getByRole("button", { name: /^Save / });
    const before = await heart.getAttribute("aria-pressed");
    await heart.click();
    await expect(heart).toHaveAttribute("aria-pressed", before === "true" ? "false" : "true");
    await heart.click();
    await expect(heart).toHaveAttribute("aria-pressed", before ?? "false");
  });
});

// ---- WF-010 -----------------------------------------------------------------------------------------------------

test.describe("@WF-010 featured collection", () => {
  test("@WF-010 a live collection from CATL-08 with products, more collections, SEO and the header menu", async ({
    page,
  }) => {
    const list = await getJson<{ items: CollectionSummary[] }>(page, "/api/v1/catalog/collections");
    expect(list.items.length).toBeGreaterThan(0);
    const first = list.items[0]!;
    const c = await getJson<Collection>(page, `/api/v1/catalog/collections/${first.slug}`);
    const res = await page.goto(`/collections/${c.slug}`);
    expect(res?.status()).toBe(200);
    const root = page.getByTestId("collection-page");
    await expect(page.getByRole("heading", { level: 1, name: c.title })).toBeVisible();
    await expect(root.getByTestId("collection-count")).toContainText(`${c.total} product`);
    const cards = root.getByTestId("collection-products-list").getByRole("article");
    await expect(cards).toHaveCount(c.items.length);
    for (const p of c.items)
      await expect(root.getByTestId("collection-products-list")).toContainText(p.name);
    // More collections: the other served ones.
    if (c.more.length) {
      const more = root.getByTestId("more-collections");
      for (const m of c.more)
        await expect(more.getByRole("link", { name: new RegExp(m.title) })).toHaveAttribute(
          "href",
          `/collections/${m.slug}`,
        );
    }
    // D2 / ADR-007 §8 amendment: the M3 switch ships on (T3-30), so "Post an RFQ" shows; its target renders.
    await expect(root.getByTestId("collection-post-rfq")).toBeVisible();
    await expect(root.getByTestId("collection-post-rfq")).toHaveAttribute("href", "/rfq/new");
    const rfqPage = await page.request.get("/rfq/new");
    expect(rfqPage.status()).toBe(200);
    expect(await rfqPage.text()).toContain("Sign in to post an RFQ");
    // "Shop the Collection" jumps to the products.
    await root.getByTestId("collection-shop").click();
    await expect(page).toHaveURL(/#collection-products$/);

    expect(await canonical(page)).toBe(abs(`/collections/${c.slug}`));
    const crumbs = await jsonLd(page, "jsonld-breadcrumbs");
    expect((crumbs.itemListElement as { name: string }[]).map((i) => i.name)).toEqual([
      "Home",
      c.title,
    ]);

    // Header "Collections" menu (CATL-10) on wide screens; the mobile drawer lists them below 768 px.
    await hydrated(page);
    if (isMobile(page)) {
      await page.getByTestId("marketplace-menu-open").click();
      const drawer = page.getByTestId("marketplace-menu-collections");
      for (const it of list.items)
        await expect(drawer.getByRole("link", { name: it.title })).toBeVisible();
      await page.keyboard.press("Escape");
    } else if ((page.viewportSize()?.width ?? 0) >= 1200) {
      await page.getByTestId("collections-menu-trigger").click();
      const menu = page.getByRole("menu");
      for (const it of list.items)
        await expect(menu.getByRole("menuitem", { name: it.title })).toHaveAttribute(
          "href",
          `/collections/${it.slug}`,
        );
      await page.keyboard.press("Escape");
    }
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });

  test("@WF-010 unknown, draft and out-of-window collections are 404; a live one with no public items is empty", async ({
    page,
  }) => {
    expect((await page.goto("/collections/no-such-collection-zz9"))?.status()).toBe(404);
    test.skip(REMOTE, NEEDS_DB);
    test.skip(test.info().project.name !== WIDE, "data states, one width is enough");
    const tag = randomUUID().slice(0, 8);
    const day = 86_400_000;
    const draft = await db.collection.create({
      data: { slug: `e2e-draft-${tag}`, title: `Draft E2E ${tag}`, status: "draft" },
    });
    const ended = await db.collection.create({
      data: {
        slug: `e2e-ended-${tag}`,
        title: `Ended E2E ${tag}`,
        status: "published",
        endsAt: new Date(Date.now() - day),
      },
    });
    const empty = await db.collection.create({
      data: {
        slug: `e2e-empty-${tag}`,
        title: `Empty E2E ${tag}`,
        status: "published",
        position: 99,
      },
    });
    try {
      expect((await page.goto(`/collections/${draft.slug}`))?.status()).toBe(404);
      expect((await page.goto(`/collections/${ended.slug}`))?.status()).toBe(404);
      const res = await page.goto(`/collections/${empty.slug}`);
      expect(res?.status()).toBe(200);
      await expect(page.getByTestId("collection-empty")).toBeVisible();
      await expect(page.getByTestId("collection-shop")).toHaveCount(0);
      await expectNoAxeViolations(page);
      // CATL-10 leaves out collections without public items: not in the header menu.
      const list = await getJson<{ items: CollectionSummary[] }>(
        page,
        "/api/v1/catalog/collections",
      );
      expect(list.items.map((i) => i.slug)).not.toContain(empty.slug);
    } finally {
      await db.collection.deleteMany({ where: { id: { in: [draft.id, ended.id, empty.id] } } });
    }
  });

  test("@WF-010 collection cards save and send inquiries (guest prompt, buyer modal)", async ({
    page,
  }) => {
    test.skip(test.info().project.name !== WIDE, "action states, one width is enough");
    const list = await getJson<{ items: CollectionSummary[] }>(page, "/api/v1/catalog/collections");
    const c = await getJson<Collection>(page, `/api/v1/catalog/collections/${list.items[0]!.slug}`);
    const item = c.items[0]!;
    await page.goto(`/collections/${c.slug}`);
    await hydrated(page);
    const card = () =>
      page
        .getByTestId("collection-products-list")
        .getByRole("article")
        .filter({ hasText: item.name })
        .first();
    // Product cards name the inquiry action "Contact Supplier" on every page (review UX-10).
    await card().getByRole("button", { name: "Contact Supplier" }).click();
    await expect(page.getByRole("dialog", { name: "Sign in to send an inquiry" })).toBeVisible();
    await page.keyboard.press("Escape");
    await signIn(page, BUYER_OWNER);
    await page.goto(`/collections/${c.slug}`);
    await hydrated(page);
    await card().getByRole("button", { name: "Contact Supplier" }).click();
    const modal = page.getByRole("dialog", { name: "Send inquiry" });
    await expect(modal.getByTestId("inquiry-product")).toContainText(item.name);
    await modal.getByTestId("inquiry-cancel").click();
    await expect(modal).toHaveCount(0);
  });
});

// ---- WF-011 -----------------------------------------------------------------------------------------------------

test.describe("@WF-011 trending and featured suppliers", () => {
  test("@WF-011 featured suppliers from CATL-09, the trending table or its empty state, SEO", async ({
    page,
  }) => {
    const hub = await getJson<Hub>(page, "/api/v1/catalog/featured-suppliers");
    const res = await page.goto("/suppliers/featured");
    expect(res?.status()).toBe(200);
    const root = page.getByTestId("featured-hub-page");
    await expect(
      page.getByRole("heading", { level: 1, name: /Trending & Featured Suppliers/ }),
    ).toBeVisible();
    const featured = root.getByTestId("hub-featured-list").getByRole("article");
    await expect(featured).toHaveCount(hub.featured.length);
    for (const s of hub.featured)
      await expect(root.getByTestId("hub-featured")).toContainText(s.name);
    // B-23 approved D-31 (FF_SUPPLIER_METRICS / FF_SUPPLIER_REVIEWS on): the API's metrics, a rating only with reviews.
    for (const s of hub.featured) await expectCardMetrics(featured.filter({ hasText: s.name }).first(), s);
    await expect(root).not.toContainText(/Responds in/);
    // Trending reflects CATL-09 (other tests may add inquiries meanwhile, so compare after a fresh read).
    await expect
      .poll(async () => {
        const now = await getJson<Hub>(page, "/api/v1/catalog/featured-suppliers");
        await page.reload();
        return now.trending.length === 0
          ? (await root.getByTestId("hub-trending-empty").count()) === 1
          : (await root.getByTestId("trending-row").count()) === now.trending.length;
      })
      .toBe(true);
    expect(await canonical(page)).toBe(abs("/suppliers/featured"));
    // ADR-007 §5 (T2-26): on staging the root robots meta is `noindex, nofollow` on every page, overriding the
    // per-page rule (which unit tests cover in production config); the indexable shape is the bare canonical above.
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      "noindex, nofollow",
    );
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });

  test("@WF-011 a category link narrows both lists; a supplier with inquiries ranks with its 30-day trend", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.skip(test.info().project.name !== WIDE, "data states, one width is enough");
    const f = await fixtureSupplier();
    const buyer = await createUser({ tag: "hub-trend", buyerCompany: true });
    const m = await db.membership.findFirstOrThrow({
      where: { userId: buyer.id, companyKind: "buyer" },
    });
    const day = 86_400_000;
    const at = (d: number) => new Date(Date.now() - d * day);
    await db.inquiry.createMany({
      data: [
        ...Array.from({ length: 40 }, (_, i) => ({ createdAt: at(1 + (i % 20)) })),
        ...Array.from({ length: 20 }, (_, i) => ({ createdAt: at(31 + (i % 20)) })),
      ].map((x) => ({
        id: randomUUID(),
        buyerCompanyId: m.buyerCompanyId!,
        supplierId: f.supplier.id,
        createdById: buyer.id,
        status: "sent" as const,
        createdAt: x.createdAt,
      })),
    });
    const { top } = await jutebagsCategory();
    const hub = await getJson<Hub>(page, `/api/v1/catalog/featured-suppliers?category=${top.slug}`);
    const mine = hub.trending.find((t) => t.supplier.id === f.supplier.publicId);
    expect(mine).toMatchObject({ inquiries30d: 40, trendPercent: 100 });

    await page.goto("/suppliers/featured");
    await page.getByTestId("featured-hub-categories").getByRole("link", { name: top.name }).click();
    await expect(page).toHaveURL(new RegExp(`category=${top.slug}`));
    await expect(page.getByRole("heading", { level: 1 })).toContainText(`in ${top.name}`);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    const row = page.getByTestId("trending-row").filter({ hasText: f.supplier.legalName });
    await expect(row).toContainText("40");
    await expect(row).toContainText("+100%");
    await expect(row.getByRole("link", { name: f.supplier.legalName })).toHaveAttribute(
      "href",
      f.path,
    );
    // Same list as CATL-09 read right after the page rendered: other tests in this run add suppliers with
    // inquiries in this category in parallel, so a read taken before the navigation can be a different snapshot.
    // (Catalog links no longer prefetch, so the page now renders on click, later than the first API read.)
    const after = await getJson<Hub>(
      page,
      `/api/v1/catalog/featured-suppliers?category=${top.slug}`,
    );
    await expect(page.getByTestId("trending-row")).toHaveCount(after.trending.length);
    await expectNoAxeViolations(page);

    // An unknown category is dropped with a warning.
    await page.goto("/suppliers/featured?category=no-such-category-zz9");
    await expect(page.getByTestId("featured-hub-invalid-category")).toBeVisible();
  });

  test("@WF-011 trending by inquiries counts the M3 seed's real inquiries (C12, BR-DISC-16)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.skip(test.info().project.name !== WIDE, "data states, one width is enough");
    // The M3 seed (packages/db/seed/quoting.ts, trade.ts) holds real INQ-33xx inquiries with fixed dates. Each seeded
    // supplier with seeded inquiries in the last 30 days (an hour clear of the window edge) must rank in its root
    // category's trending list with at least those inquiries (parallel tests may add more, never fewer); one whose
    // seeded inquiries are all older is in the list only if this run added newer ones.
    const DAY = 86_400_000;
    const now = Date.now();
    const seeded = await db.inquiry.findMany({
      where: { publicId: { startsWith: "INQ-33" }, deletedAt: null },
      select: { createdAt: true, supplier: { select: { id: true, publicId: true, legalName: true } } },
    });
    expect(seeded.length, "the M3 seed has inquiries").toBeGreaterThan(5);
    const inWindow = new Map<string, { n: number; name: string; uuid: string }>();
    for (const i of seeded) {
      const age = now - i.createdAt.getTime();
      if (age < 30 * DAY - 3_600_000 && age > 0) {
        const cur = inWindow.get(i.supplier.publicId) ?? { n: 0, name: i.supplier.legalName, uuid: i.supplier.id };
        cur.n += 1;
        inWindow.set(i.supplier.publicId, cur);
      }
    }
    test.info().annotations.push({
      type: "seeded inquiries in the 30-day window",
      description: JSON.stringify([...inWindow].map(([id, v]) => [id, v.n])),
    });

    let checked = 0;
    for (const [publicId, s] of inWindow) {
      // Only listable suppliers rank (BR-DISC-06 / BR-VER-15): the public profile says so.
      const prof = await page.request.get(`/api/v1/catalog/suppliers/${publicId}`);
      if (prof.status() !== 200) continue;
      const p = (await prof.json()) as { state: string; verificationLevel: string };
      if (p.state !== "active" || p.verificationLevel === "unverified") continue;
      const product = await db.product.findFirst({
        where: { supplierId: s.uuid, status: "approved", deletedAt: null },
        select: { category: { select: { id: true, slug: true, parentId: true } } },
      });
      if (!product) continue;
      let cat = product.category;
      while (cat.parentId) {
        cat = await db.category.findUniqueOrThrow({
          where: { id: cat.parentId },
          select: { id: true, slug: true, parentId: true },
        });
      }
      const hub = await getJson<Hub>(
        page,
        `/api/v1/catalog/featured-suppliers?category=${cat.slug}&limit=24`,
      );
      const row = hub.trending.find((t) => t.supplier.id === publicId);
      expect(row, `${publicId} trends in ${cat.slug}`).toBeTruthy();
      expect(row!.inquiries30d).toBeGreaterThanOrEqual(s.n);
      await page.goto(`/suppliers/featured?category=${cat.slug}`);
      await expect(
        page.getByTestId("trending-row").filter({ hasText: row!.supplier.name }),
      ).toBeVisible();
      checked += 1;
    }
    // While the seed's dates are inside the window (they are fixed, so they age out), at least one listable seeded
    // supplier must have been checked.
    if (inWindow.size > 0)
      expect(checked, "at least one listable seeded supplier was checked").toBeGreaterThan(0);
  });
});
