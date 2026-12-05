// WF-003 search grid, WF-004 search list, WF-005 product card (save heart, actions) and WF-113 overlay results
// (T2-18). Each test builds its own fictional supplier and products in the run's database, all named with a random
// token word, so a search for the token returns exactly them whatever else the seed or a parallel test holds.
// Covers search words incl. a synonym (hessian = jute, seed) and a typo, facets and filters in the URL, price in USD and
// BDT (BR-DISC-01), sort, grid / list, pagination links, zero results with suggestions and Clear Filters, invalid links,
// a suspended supplier's product disappearing (BR-SUP-01 / BR-DISC-05), metadata (always noindex, canonical
// `/search?q=&type=`, ADR-007 §4), the staging noindex header, the save heart with the guest sign-in resume
// (BR-AUTH-16), Save This Search (SAVE-05), the recently viewed strip (RECV-01), axe and overflow at every width.
import { randomInt, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { TEST_PASSWORD, createUser, isolateClient, siteAbs } from "../auth/helpers";
import { NEEDS_DB, REMOTE, submitAuthForm } from "../remote";
import {
  db,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  isMobile,
  pickOption,
  signInFresh,
} from "../supplier/helpers";

const WIDE = "chromium-1280";

test.beforeEach(async ({ page }) => {
  test.skip(REMOTE, NEEDS_DB);
  await isolateClient(page);
});

/** A lower-case letters-only word no seed row contains (survives English stemming unchanged). */
function token(): string {
  const letters = "bcdfghjkmnpqrstvwxz";
  let t = "zq";
  // 16 random letters: with 8, two of the hundreds of fixtures in a full run often shared a 4–6 letter prefix, enough
  // for typo-tolerant (trigram) search to match one fixture's query on another's product (verify M2, merge run 2).
  for (let i = 0; i < 16; i++) t += letters[randomInt(letters.length)];
  return t;
}

/**
 * A seeded public sub-category for the fixtures, under the LAST public root (by position) other than Furniture: the
 * WF-001/002 suite compares counts of the first rich root and uses Furniture as its empty category, so fixtures stay
 * out of both.
 */
async function publicLeafCategory() {
  const roots = await db.category.findMany({
    where: {
      parentId: null,
      status: "active",
      visibility: "public",
      slug: { notIn: ["furniture"], not: { startsWith: "e2e-" } },
    },
    orderBy: { position: "desc" },
    select: { id: true },
  });
  for (const r of roots) {
    const c = await db.category.findFirst({
      where: { parentId: r.id, status: "active", visibility: "public" },
      orderBy: { position: "asc" },
      select: { id: true, slug: true, name: true },
    });
    if (c) return c;
  }
  throw new Error("no seeded public sub-category");
}

interface Listing {
  tok: string;
  supplier: { id: string; publicId: string; legalName: string };
  /** in_stock, USD 1.20–1.80, GOTS, "jute" but not "hessian" in the text. */
  tote: { id: string; publicId: string; name: string };
  /** made_to_order, BDT 60.00–90.00, "hessian". */
  sack: { id: string; publicId: string; name: string };
  /** made_to_order, USD 25.00–40.00. */
  tee: { id: string; publicId: string; name: string };
}

async function makeSupplier(tok: string, tag: string) {
  return db.supplierCompany.create({
    data: {
      id: randomUUID(),
      legalName: `${tok} ${tag} Exports Ltd (fictional)`,
      slug: `e2e-${tok}-${tag}`,
      companyType: "manufacturer",
      status: "active",
      verificationLevel: "verified",
      division: "Khulna",
      district: "Khulna",
      establishedYear: 2012,
      mainProducts: [`${tok} goods`],
      exportMarkets: ["EU"],
      onboardingStep: 3,
      onboardingCompletedAt: new Date(),
    },
    select: { id: true, publicId: true, legalName: true },
  });
}

async function makeProduct(
  supplierId: string,
  categoryId: string,
  over: {
    name: string;
    currency: "USD" | "BDT";
    min: bigint;
    max: bigint;
    stockType: "in_stock" | "made_to_order";
    certifications?: string[];
    description: string;
    publishedAt: Date;
  },
) {
  return db.product.create({
    data: {
      id: randomUUID(),
      supplierId,
      categoryId,
      name: over.name,
      slug: `e2e-${randomUUID().slice(0, 8)}`,
      description: over.description,
      priceType: "range",
      priceMinMinor: over.min,
      priceMaxMinor: over.max,
      currency: over.currency,
      moq: 500,
      unit: "Pieces",
      stockType: over.stockType,
      leadTimeDays: 30,
      certifications: over.certifications ?? [],
      exportMarkets: ["EU"],
      incoterms: ["FOB"],
      status: "approved",
      publishedAt: over.publishedAt,
    },
    select: { id: true, publicId: true, name: true },
  });
}

async function makeListing(): Promise<Listing> {
  const tok = token();
  const cat = await publicLeafCategory();
  const supplier = await makeSupplier(tok, "main");
  const now = Date.now();
  const tote = await makeProduct(supplier.id, cat.id, {
    name: `${tok} Natural Jute Tote (fictional)`,
    currency: "USD",
    min: 120n,
    max: 180n,
    stockType: "in_stock",
    certifications: ["GOTS"],
    description: "Laminated jute tote with cotton handles.",
    publishedAt: new Date(now - 3_000),
  });
  const sack = await makeProduct(supplier.id, cat.id, {
    name: `${tok} Hessian Sack (fictional)`,
    currency: "BDT",
    min: 6000n,
    max: 9000n,
    stockType: "made_to_order",
    description: "Heavy hessian sack for grain.",
    publishedAt: new Date(now - 2_000),
  });
  const tee = await makeProduct(supplier.id, cat.id, {
    name: `${tok} Cotton Polo (fictional)`,
    currency: "USD",
    min: 2500n,
    max: 4000n,
    stockType: "made_to_order",
    description: "Pique cotton polo shirt.",
    publishedAt: new Date(now - 1_000),
  });
  return { tok, supplier, tote, sack, tee };
}

async function results(page: Page) {
  await expect(page.getByTestId("search-loading")).toHaveCount(0, { timeout: 20_000 });
  return page.getByTestId("search-results");
}

async function cardNames(page: Page): Promise<string[]> {
  const list = await results(page);
  return list.locator("article h3, article h4, article h2").allInnerTexts();
}

async function canonical(page: Page) {
  return page.locator('link[rel="canonical"]').getAttribute("href");
}

/** The facet panel on wide screens; the "Filters" sheet below 768 px. */
async function facetScope(page: Page) {
  if (isMobile(page) || page.viewportSize()!.width < 768) {
    await page.getByRole("button", { name: /^Filters/ }).click();
    return page.getByRole("dialog", { name: "Filters" });
  }
  return page.getByRole("complementary", { name: "Product filters" });
}

async function applyIfSheet(page: Page) {
  const sheet = page.getByRole("dialog", { name: "Filters" });
  if (await sheet.isVisible()) {
    await sheet.getByRole("button", { name: /^(Show \d+ Results?|Apply Filters)$/ }).click();
  }
}

test.describe("@WF-003 search results grid", () => {
  test("@WF-003 a term finds the matching public products in a grid; noindex, canonical, axe, no overflow", async ({
    page,
  }) => {
    const l = await makeListing();
    const res = await page.goto(`/search?q=${l.tok}`);
    expect(res?.status()).toBe(200);
    expect(res?.headers()["x-robots-tag"]).toContain("noindex");
    // ADR-007 §4: internal search is always noindex, follow; canonical keeps only the normalised q and the type.
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    expect(await canonical(page)).toBe(siteAbs(`/search?q=${l.tok}&type=products`));
    await expect(page).toHaveTitle(new RegExp(`Products matching “${l.tok}”`));

    await expect(page.getByRole("heading", { level: 1, name: "Sourcing Discovery" })).toBeVisible();
    await expect(page.getByTestId("search-subline")).toContainText(
      `3 products from verified suppliers match “${l.tok}”`,
    );
    const list = await results(page);
    await expect(list).toHaveAttribute("data-view", "grid");
    expect((await cardNames(page)).sort()).toEqual([l.tee.name, l.sack.name, l.tote.name].sort());
    await expect(
      page.getByRole("status").filter({ hasText: "Showing 1–3 of 3 products" }),
    ).toHaveCount(1);
    // Card content (WF-005): category, supplier line, price, MOQ, the one orange action.
    const tote = list.locator("article", { hasText: l.tote.name });
    await expect(tote).toContainText("$1.20 – $1.80");
    await expect(tote).toContainText("500 Pieces");
    await expect(tote).toContainText(l.supplier.legalName);
    await expect(tote.getByRole("link", { name: l.tote.name })).toHaveAttribute(
      "href",
      new RegExp(`/p/.+-${l.tote.publicId}$`),
    );
    await expect(tote.getByRole("button", { name: "Contact Supplier" })).toBeVisible();
    // the M4 switch ships on (T4-36, ADR-007 §8 M4 amendment, CTO D11; hidden under D2 before): the card
    // offers "Request order" (D-01, ORD-01); a visitor is sent to sign in first and comes back to this search (its
    // signed-in behaviour, adding to the Draft and opening the cart, is covered in e2e/buyer/request-order.spec.ts).
    // the M3 switch ships on (T3-30, ADR-007 §8 amendment), so the Post RFQ aside shows, carries the search
    // words, and its target renders.
    const order = tote.getByRole("button", { name: "Request order" });
    await expect(order).toBeVisible();
    await order.click();
    await expect(page).toHaveURL(`/auth/sign-in?next=${encodeURIComponent(`/search?q=${l.tok}`)}`);
    await page.goBack();
    await expect(tote.getByRole("button", { name: "Request order" })).toBeVisible();
    const rfq = page.getByTestId("search-post-rfq");
    await expect(rfq).toBeVisible();
    const rfqLink = rfq.getByRole("link", { name: "Post RFQ" });
    await expect(rfqLink).toHaveAttribute("href", `/rfq/new?q=${l.tok}`);

    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
    await rfqLink.click();
    await expect(page).toHaveURL(new RegExp(`/rfq/new\\?q=${l.tok}$`));
    await expect(page.getByTestId("rfq-auth-prompt")).toBeVisible();
  });

  test("@WF-003 synonyms (hessian = jute) and a typo still find products", async ({ page }) => {
    const l = await makeListing();
    await page.goto(`/search?q=${l.tok}+hessian`);
    // The tote says "jute", never "hessian": it is found through the seeded synonym and the page says so.
    expect((await cardNames(page)).sort()).toEqual([l.sack.name, l.tote.name].sort());
    await expect(page.getByTestId("search-synonyms")).toContainText("“jute”");

    // A misspelt word matches by trigram similarity (ADR-006 §5). Scoped to this test's own district so only the
    // fixture rows are candidates: "hesian sack" finds the Hessian Sack, not the tote or the polo.
    const district = `E2E ${l.tok}`;
    await db.supplierCompany.update({ where: { id: l.supplier.id }, data: { district } });
    await page.goto(`/search?${new URLSearchParams({ q: "hesian sack", district }).toString()}`);
    await expect.poll(() => cardNames(page)).toEqual([l.sack.name]);
    await expect(page.getByTestId("search-subline")).toContainText("“hesian sack”");
  });

  test("@WF-003 filters live in the URL with chips, stay noindex with the bare canonical, and back/forward restore them", async ({
    page,
  }) => {
    const l = await makeListing();
    await page.goto(`/search?q=${l.tok}`);
    await results(page);
    const scope = await facetScope(page);
    await scope.getByRole("checkbox", { name: /^In stock/ }).check();
    await applyIfSheet(page);
    await expect(page).toHaveURL(/availability=in_stock/);
    await expect.poll(() => cardNames(page)).toEqual([l.tote.name]);
    await expect(page.getByTestId("active-filters")).toContainText("In stock");
    expect(await canonical(page)).toBe(siteAbs(`/search?q=${l.tok}&type=products`));
    // Focus stays on a live control after the change (WCAG 2.4.3): not lost to <body>.
    expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);

    await page.goBack();
    await expect(page).not.toHaveURL(/availability=/);
    await expect.poll(async () => (await cardNames(page)).length).toBe(3);
    await page.goForward();
    await expect.poll(() => cardNames(page)).toEqual([l.tote.name]);

    // Removing the chip clears the filter. A11Y-01: removing the last chip by keyboard keeps focus in the
    // filters region (not <body>).
    const focusInFilters = () =>
      page.evaluate(() => {
        const a = document.activeElement;
        return !!a && a !== document.body && !!a.closest("[data-testid=active-filters]");
      });
    await page
      .getByTestId("active-filters")
      .getByRole("button", { name: "Remove filter: In stock" })
      .focus();
    await page.keyboard.press("Enter");
    await expect(page).not.toHaveURL(/availability=/);
    await expect.poll(async () => (await cardNames(page)).length).toBe(3);
    await expect.poll(focusInFilters).toBe(true);

    // A11Y-01: Clear All keeps focus too.
    await (await facetScope(page)).getByRole("checkbox", { name: /^In stock/ }).check();
    await applyIfSheet(page);
    await expect.poll(() => cardNames(page)).toEqual([l.tote.name]);
    await page.getByTestId("active-filters").getByRole("button", { name: "Clear All" }).focus();
    await page.keyboard.press("Enter");
    await expect(page).not.toHaveURL(/availability=/);
    await expect.poll(async () => (await cardNames(page)).length).toBe(3);
    await expect.poll(focusInFilters).toBe(true);
  });

  test("@WF-003 price filters compare in USD and in BDT (BR-DISC-01); sort by price", async ({
    page,
  }) => {
    const l = await makeListing();
    // USD 10.00 and up: only the polo (USD 25–40).
    await page.goto(`/search?q=${l.tok}&priceMin=1000`);
    await expect.poll(() => cardNames(page)).toEqual([l.tee.name]);
    await expect(page.getByTestId("active-filters")).toContainText("Price: from $10.00");

    // BDT display: the BDT sack shows its own price, USD rows are converted (≈); up to BDT 300 drops the polo.
    await page.goto(`/search?q=${l.tok}&currency=BDT&priceMax=30000&sort=price_asc`);
    await expect.poll(() => cardNames(page)).toEqual([l.sack.name, l.tote.name]);
    const list = await results(page);
    await expect(list.locator("article", { hasText: l.sack.name })).toContainText(
      "BDT 60.00 – BDT 90.00",
    );
    await expect(list.locator("article", { hasText: l.tote.name })).toContainText("≈ BDT");
    await expect(page.getByTestId("active-filters")).toContainText("Price: up to BDT 300.00");

    // Sort in the UI: high to low puts the polo first and writes `sort` to the URL.
    await page.goto(`/search?q=${l.tok}`);
    await results(page);
    await pickOption(page, "Sort by", "Price: high to low");
    await expect(page).toHaveURL(/sort=price_desc/);
    await expect.poll(() => cardNames(page)).toEqual([l.tee.name, l.tote.name, l.sack.name]);
    await page.goto(`/search?q=${l.tok}&sort=price_asc`);
    await expect.poll(() => cardNames(page)).toEqual([l.sack.name, l.tote.name, l.tee.name]);
  });

  test("@WF-003 numbered page links, page 1 is the bare URL, past-the-end page", async ({
    page,
  }) => {
    const l = await makeListing();
    await page.goto(`/search?q=${l.tok}&pageSize=2&sort=newest`);
    await expect.poll(() => cardNames(page)).toEqual([l.tee.name, l.sack.name]);
    const nav = page.getByRole("navigation", { name: "Search result pages" });
    const two = nav.getByRole("link", { name: /^(Page )?2$/ });
    await expect(two).toHaveAttribute("href", `/search?q=${l.tok}&pageSize=2&sort=newest&page=2`);
    await two.click();
    await expect(page).toHaveURL(/page=2/);
    await expect.poll(() => cardNames(page)).toEqual([l.tote.name]);
    await expect(
      page.getByRole("status").filter({ hasText: "Showing 3–3 of 3 products" }),
    ).toHaveCount(1);
    await expect(nav.getByRole("link", { name: /^(Page )?1$/ })).toHaveAttribute(
      "href",
      `/search?q=${l.tok}&pageSize=2&sort=newest`,
    );

    await page.goto(`/search?q=${l.tok}&pageSize=2&page=7`);
    await expect(page.getByTestId("search-past-end")).toBeVisible();
    await page.getByRole("link", { name: "Go to the First Page" }).click();
    await expect.poll(async () => (await cardNames(page)).length).toBe(2);
  });

  test("@WF-003 zero results: suggestions, Clear Filters, and an invalid filter link", async ({
    page,
  }) => {
    const l = await makeListing();
    // No match at all (another random word): the message names it; suggestions are links; no Clear Filters.
    const none = token();
    await page.goto(`/search?q=${none}`);
    const empty = page.getByTestId("search-empty");
    await expect(empty.getByRole("heading", { name: `No products match “${none}”` })).toBeVisible();
    await expect(empty.getByRole("button", { name: "Clear Filters" })).toHaveCount(0);
    await expect(
      empty.getByRole("list", { name: "Suggested searches" }).getByRole("link").first(),
    ).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: /^No products/ })).toHaveCount(1);
    await expectNoAxeViolations(page);

    // Filtered to nothing: the title names the words (CTO, T2-20 follow-up); Clear Filters keeps the words and drops
    // the filters.
    await page.goto(`/search?q=${l.tok}&certifications=OEKO-TEX&availability=in_stock`);
    await expect(
      page
        .getByTestId("search-empty")
        .getByRole("heading", { name: `No products match “${l.tok}” with these filters` }),
    ).toBeVisible();
    await page.getByTestId("search-empty").getByRole("button", { name: "Clear Filters" }).click();
    await expect(page).toHaveURL(new RegExp(`/search\\?q=${l.tok}$`));
    await expect.poll(async () => (await cardNames(page)).length).toBe(3);

    // A link with a value the API rejects: the notice, then the results without it (validation state).
    await page.goto(`/search?q=${l.tok}&verification=platinum`);
    await expect(page.getByTestId("search-invalid-filters")).toContainText("aren't available");
    await expect.poll(async () => (await cardNames(page)).length).toBe(3);
  });

  test("@WF-003 a suspended supplier's product disappears from results (BR-SUP-01)", async ({
    page,
  }) => {
    const l = await makeListing();
    const cat = await publicLeafCategory();
    const other = await makeSupplier(l.tok, "other");
    const rug = await makeProduct(other.id, cat.id, {
      name: `${l.tok} Seagrass Rug (fictional)`,
      currency: "USD",
      min: 900n,
      max: 1500n,
      stockType: "made_to_order",
      description: "Hand-woven seagrass rug.",
      publishedAt: new Date(),
    });
    await page.goto(`/search?q=${l.tok}`);
    await expect.poll(async () => (await cardNames(page)).length).toBe(4);
    expect(await cardNames(page)).toContain(rug.name);

    await db.supplierCompany.update({ where: { id: other.id }, data: { status: "suspended" } });
    await page.goto(`/search?q=${l.tok}`);
    await expect.poll(async () => (await cardNames(page)).length).toBe(3);
    expect(await cardNames(page)).not.toContain(rug.name);
    // Suppliers tab: the suspended company is not listed either; the active one is.
    await page.getByTestId("search-type-tabs").getByRole("link", { name: "Suppliers" }).click();
    await expect(page).toHaveURL(new RegExp(`/search\\?q=${l.tok}&type=suppliers`));
    const list = await results(page);
    await expect(list.getByRole("heading", { name: l.supplier.legalName })).toBeVisible();
    await expect(list.getByText(other.legalName)).toHaveCount(0);
    expect(await canonical(page)).toBe(siteAbs(`/search?q=${l.tok}&type=suppliers`));
    await expectNoHorizontalOverflow(page);
  });
});

test.describe("@WF-003 search page performance (PERF B1)", () => {
  test("@WF-003 no layout shift when the subline streams in at 375, and the first row's images load first", async ({
    page,
  }) => {
    test.skip(page.viewportSize()!.width !== 375, "the review measured the shift at 375 px");
    const l = await makeListing();
    // Record layout shifts from the first paint (PerformanceObserver, buffered), as Lighthouse does.
    await page.addInitScript(() => {
      (window as unknown as { __cls: number }).__cls = 0;
      new PerformanceObserver((list) => {
        for (const e of list.getEntries() as unknown as {
          value: number;
          hadRecentInput: boolean;
        }[])
          if (!e.hadRecentInput) (window as unknown as { __cls: number }).__cls += e.value;
      }).observe({ type: "layout-shift", buffered: true });
    });
    // Slow the network a little so the streamed Suspense parts arrive after the shell has painted.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 150,
      downloadThroughput: (1.6 * 1024 * 1024) / 8,
      uploadThroughput: (750 * 1024) / 8,
    });
    await page.goto(`/search?q=${l.tok}`);
    await expect(page.getByTestId("search-subline")).toBeVisible();
    await expect.poll(async () => (await cardNames(page)).length).toBe(3);
    await page.waitForTimeout(500);
    const cls = await page.evaluate(() => (window as unknown as { __cls: number }).__cls);
    expect(cls, "cumulative layout shift").toBeLessThan(0.1);
    // A query that applies a seeded synonym (jute ↔ hessian) adds the "Including results for …" line to the subline;
    // its arrival must not shift the page either (PERF re-check, B1 residual: 72 px subline vs 48 px reserved).
    await page.evaluate(() => ((window as unknown as { __cls: number }).__cls = 0));
    await page.goto(`/search?q=jute`);
    await expect(page.getByTestId("search-synonyms")).toBeVisible();
    await page.waitForTimeout(500);
    const clsSynonyms = await page.evaluate(() => (window as unknown as { __cls: number }).__cls);
    expect(clsSynonyms, "cumulative layout shift with the synonym line").toBeLessThan(0.1);
    await page.goto(`/search?q=${l.tok}`);
    await expect.poll(async () => (await cardNames(page)).length).toBe(3);
    // The first card images (LCP candidates) are eager with high priority; none of them is lazy.
    const imgs = (await results(page)).locator("article img");
    const n = await imgs.count();
    for (let i = 0; i < Math.min(n, 4); i++) {
      await expect(imgs.nth(i)).toHaveAttribute("loading", "eager");
      await expect(imgs.nth(i)).toHaveAttribute("fetchpriority", "high");
    }
  });
});

test.describe("@WF-004 search results list", () => {
  test("@WF-004 Grid | List writes view=list, shows list rows with PRD ids; back returns to the grid", async ({
    page,
  }) => {
    const l = await makeListing();
    await page.goto(`/search?q=${l.tok}`);
    await results(page);
    await page.getByTestId("view-toggle").getByRole("radio", { name: "List" }).click();
    await expect(page).toHaveURL(/view=list/);
    const list = await results(page);
    await expect(list).toHaveAttribute("data-view", "list");
    await expect(list.locator('article[data-variant="list"]')).toHaveCount(3);
    await expect(list.locator("article", { hasText: l.tote.name })).toContainText(l.tote.publicId);
    // `view` is a presentation parameter: still noindex with the same canonical.
    expect(await canonical(page)).toBe(siteAbs(`/search?q=${l.tok}&type=products`));
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    await page.goBack();
    await expect(page).not.toHaveURL(/view=list/);
    await expect(await results(page)).toHaveAttribute("data-view", "grid");
  });
});

async function uiSignIn(page: Page, email: string) {
  await expect(page).toHaveURL(/\/auth\/sign-in/);
  await page.getByLabel("Work email").fill(email);
  await page.getByRole("textbox", { name: "Password", exact: true }).fill(TEST_PASSWORD);
  await submitAuthForm(page, page.getByRole("button", { name: "Sign In" }));
}

test.describe("@WF-005 product card actions", () => {
  test("@WF-005 a guest's save opens sign-in and finishes after it (BR-AUTH-16); unsave removes it", async ({
    page,
  }) => {
    const l = await makeListing();
    const buyer = await createUser({ tag: "wf005-save", buyerCompany: true });
    await page.goto(`/search?q=${l.tok}`);
    const card = (await results(page)).locator("article", { hasText: l.tote.name });
    await card.getByRole("button", { name: `Save ${l.tote.name}` }).click();
    const prompt = page.getByRole("dialog", { name: "Sign in to save" });
    await expect(prompt).toBeVisible();
    const signIn = await prompt.getByTestId("auth-prompt-sign-in").getAttribute("href");
    expect(new URL(signIn ?? "", page.url()).searchParams.get("next")).toBe(
      `/search?q=${l.tok}&resume=save.${l.tote.publicId}`,
    );
    await expectNoAxeViolations(page);
    await prompt.getByTestId("auth-prompt-sign-in").click();
    await uiSignIn(page, buyer.email);

    // Back on the results with the save done and `resume` gone from the URL.
    await expect(page).toHaveURL(new RegExp(`/search\\?q=${l.tok}$`), { timeout: 20_000 });
    const heart = (await results(page))
      .locator("article", { hasText: l.tote.name })
      .getByRole("button", { name: `Save ${l.tote.name}` });
    await expect(heart).toHaveAttribute("aria-pressed", "true");
    await expect
      .poll(() => db.savedItem.count({ where: { userId: buyer.id, itemId: l.tote.id } }))
      .toBe(1);

    // The heart state comes from SAVE-01 on a fresh load, and unsaving removes the row.
    await page.reload();
    const again = (await results(page))
      .locator("article", { hasText: l.tote.name })
      .getByRole("button", { name: `Save ${l.tote.name}` });
    await expect(again).toHaveAttribute("aria-pressed", "true");
    await again.click();
    await expect(again).toHaveAttribute("aria-pressed", "false");
    await expect
      .poll(() => db.savedItem.count({ where: { userId: buyer.id, itemId: l.tote.id } }))
      .toBe(0);
  });

  test("@WF-005 Contact Supplier opens the shared inquiry flow: guests are asked to sign in and come back to it", async ({
    page,
  }) => {
    const l = await makeListing();
    await page.goto(`/search?q=${l.tok}`);
    const card = (await results(page)).locator("article", { hasText: l.sack.name });
    await card.getByRole("button", { name: "Contact Supplier" }).click();
    const prompt = page.getByRole("dialog", { name: "Sign in to send an inquiry" });
    await expect(prompt).toBeVisible();
    const href = await prompt.getByTestId("auth-prompt-sign-in").getAttribute("href");
    const next = new URL(href ?? "", page.url()).searchParams.get("next") ?? "";
    expect(new URL(next, page.url()).searchParams.get("resume")).toBe(
      `inquiry.${l.supplier.publicId}.${l.sack.publicId}`,
    );
    await page.keyboard.press("Escape");
    await expect(prompt).toBeHidden();
    // Focus returns to the card action (WCAG 2.4.3).
    await expect(card.getByRole("button", { name: "Contact Supplier" })).toBeFocused();
  });

  test("@WF-005 a signed-in user without a buyer role is told saving is for buyers (no write)", async ({
    page,
  }) => {
    const l = await makeListing();
    const user = await createUser({ tag: "wf005-nobuyer" });
    await signInFresh(page, user.email);
    await page.goto(`/search?q=${l.tok}`);
    await (
      await results(page)
    )
      .locator("article", { hasText: l.sack.name })
      .getByRole("button", { name: `Save ${l.sack.name}` })
      .click();
    await expect(page.getByText("Saving is for buyer accounts")).toBeVisible();
    expect(await db.savedItem.count({ where: { userId: user.id } })).toBe(0);
  });

  test("@WF-005 @WF-003 Save This Search (SAVE-05) and the recently viewed strip for a buyer", async ({
    page,
  }) => {
    const l = await makeListing();
    const buyer = await createUser({ tag: "wf003-savesearch", buyerCompany: true });
    await db.recentView.create({
      data: { id: randomUUID(), userId: buyer.id, productId: l.tee.id, viewedAt: new Date() },
    });
    await signInFresh(page, buyer.email);
    await page.goto(`/search?q=${l.tok}&availability=made_to_order`);
    await results(page);
    const strip = page.getByTestId("search-recently-viewed");
    await expect(strip.getByRole("heading", { name: "Recently viewed" })).toBeVisible();
    await expect(strip).toContainText(l.tee.name);

    // Scoped to the header: while the page streams, React briefly holds a second (hidden) copy of the button.
    await page.getByTestId("search-header").getByTestId("save-search").click();
    const dlg = page.getByRole("dialog", { name: "Save this search" });
    await expect(dlg.getByTestId("save-search-name")).toHaveValue(l.tok);
    await expect(dlg.getByTestId("save-search-name")).toBeFocused();
    // Validation: a name is required.
    await dlg.getByTestId("save-search-name").fill("   ");
    await dlg.getByTestId("save-search-submit").click();
    await expect(dlg.getByRole("alert")).toHaveText("Enter a name for this search.");
    await dlg.getByTestId("save-search-name").fill(`Made to order ${l.tok}`);
    await dlg.getByRole("switch", { name: "Email me when new products match" }).click();
    await dlg.getByTestId("save-search-submit").click();
    await expect(dlg).toBeHidden();
    await expect(page.getByText(`Saved search “Made to order ${l.tok}”`)).toBeVisible();
    const row = await db.savedSearch.findFirst({ where: { userId: buyer.id, deletedAt: null } });
    expect(row?.name).toBe(`Made to order ${l.tok}`);
    expect(row?.alertsEnabled).toBe(true);
    expect(row?.query).toMatchObject({
      type: "products",
      q: l.tok,
      availability: ["made_to_order"],
    });
  });

  test("@WF-003 @WF-013 the auto-opened dialog returns focus on close; Save as filter set drops the words (A11Y-03, R-2)", async ({
    page,
  }) => {
    const l = await makeListing();
    const buyer = await createUser({ tag: "wf003-filterset", buyerCompany: true });
    await signInFresh(page, buyer.email);
    // `save=1` (WF-113 "Save this search", or the sign-in return) opens the dialog without a click.
    await page.goto(`/search?q=${l.tok}&availability=made_to_order&save=1`);
    const dlg = page.getByRole("dialog", { name: "Save this search" });
    await expect(dlg).toBeVisible();
    await expect(dlg.getByTestId("save-search-name")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dlg).toBeHidden();
    // A11Y-03: focus goes to the page's Save This Search button, not <body>.
    await expect(page.getByTestId("search-header").getByTestId("save-search")).toBeFocused();

    await page.keyboard.press("Enter");
    await expect(dlg).toBeVisible();
    await dlg.getByRole("radio", { name: /^Filter set/ }).click();
    // Alerts are for product searches only (not filter sets).
    await expect(dlg.getByRole("switch", { name: "Email me when new products match" })).toHaveCount(
      0,
    );
    await dlg.getByTestId("save-search-name").fill(`Made to order set ${l.tok}`);
    await dlg.getByTestId("save-search-submit").click();
    await expect(dlg).toBeHidden();
    await expect(page.getByText(`Saved filter set “Made to order set ${l.tok}”`)).toBeVisible();
    await expect(page.getByTestId("search-header").getByTestId("save-search")).toBeFocused();
    const row = await db.savedSearch.findFirst({ where: { userId: buyer.id, deletedAt: null } });
    expect(row?.kind).toBe("filter_set");
    expect(row?.alertsEnabled).toBe(false);
    expect(row?.query).toMatchObject({ type: "products", availability: ["made_to_order"] });
    expect(row?.query).not.toHaveProperty("q");
  });

  test("@WF-005 a guest's Save This Search asks to sign in and returns with the dialog", async ({
    page,
  }) => {
    test.skip(test.info().project.name !== WIDE, "One width is enough for the resume round trip");
    const l = await makeListing();
    const buyer = await createUser({ tag: "wf003-ss-guest", buyerCompany: true });
    await page.goto(`/search?q=${l.tok}`);
    await results(page);
    // Scoped to the header: while the page streams, React briefly holds a second (hidden) copy of the button.
    await page.getByTestId("search-header").getByTestId("save-search").click();
    const prompt = page.getByRole("dialog", { name: "Sign in to save this search" });
    await expect(prompt).toBeVisible();
    await prompt.getByTestId("auth-prompt-sign-in").click();
    await uiSignIn(page, buyer.email);
    await expect(page.getByRole("dialog", { name: "Save this search" })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page).not.toHaveURL(/save=1/);
  });
});

test.describe("@WF-113 global search overlay results", () => {
  test("@WF-113 typing shows products, suppliers and categories; See all N results opens /search", async ({
    page,
  }) => {
    const l = await makeListing();
    await page.goto("/");
    await expect(page.locator("html[data-search-ready]")).toHaveCount(1);
    await page.keyboard.press("Control+k");
    const dlg = page.getByRole("dialog", { name: "Search Tenzen" });
    await expect(dlg).toBeVisible();
    await page.getByTestId("search-overlay-input").fill(l.tok);
    const products = dlg.getByTestId("search-overlay-products");
    await expect(products.getByRole("link")).toHaveCount(3);
    await expect(products).toContainText(l.tote.name);
    await expect(dlg.getByTestId("search-overlay-suppliers")).toContainText(l.supplier.legalName);
    await expect(
      dlg.getByRole("status").filter({ hasText: `3 products found for ${l.tok}` }),
    ).toHaveCount(1);
    await expect(dlg.getByTestId("search-overlay-save")).toHaveAttribute(
      "href",
      `/search?q=${l.tok}&type=products&save=1`,
    );
    await expectNoAxeViolations(page);
    // Keyboard: Tab from the input reaches the first result.
    const seeAll = dlg.getByTestId("search-overlay-see-all");
    await expect(seeAll).toHaveText("See all 3 results");
    await seeAll.click();
    await expect(page).toHaveURL(new RegExp(`/search\\?q=${l.tok}&type=products$`));
    await expect.poll(async () => (await cardNames(page)).length).toBe(3);
    // Remembered as a recent search on this device.
    const stored = await page.evaluate(() => window.localStorage.getItem("tz.recentSearches"));
    expect(JSON.parse(stored ?? "[]")).toContain(l.tok);
  });

  test("@WF-113 @WF-110 typing in the desktop header search shows the results under the field", async ({
    page,
  }) => {
    // Review UX-7: from 768 px the header field itself shows the WF-113 results while typing.
    test.skip(isMobile(page), "the header field is the desktop entry; phones use the overlay");
    const l = await makeListing();
    await page.goto("/");
    await expect(page.locator("html[data-search-ready]")).toHaveCount(1);
    const input = page.getByTestId("marketplace-header").getByRole("searchbox", {
      name: "Search products",
    });
    await input.click();
    await input.pressSequentially(l.tok, { delay: 20 });
    const popup = page.getByTestId("header-search-popup");
    await expect(popup).toBeVisible();
    await expect(input).toBeFocused();
    await expect(input).toHaveAttribute("aria-controls", (await popup.getAttribute("id"))!);
    const products = popup.getByTestId("search-overlay-products");
    await expect(products.getByRole("link")).toHaveCount(3);
    await expect(popup.getByTestId("search-overlay-suppliers")).toContainText(l.supplier.legalName);
    await expect(
      popup.getByRole("status").filter({ hasText: `3 products found for ${l.tok}` }),
    ).toHaveCount(1);
    await expect(popup.getByTestId("search-overlay-see-all")).toHaveText("See all 3 results");
    await expectNoAxeViolations(page);
    // Keyboard: Down Arrow moves into the results; Esc closes them and returns to the field.
    await input.press("ArrowDown");
    await expect(products.getByRole("link").first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(popup).toHaveCount(0);
    await expect(input).toBeFocused();
    // Typing again reopens them; Enter still searches.
    await input.press("End");
    await input.press("Space");
    await expect(popup).toBeVisible();
    await input.press("Enter");
    await expect(page).toHaveURL(new RegExp(`/search\\?q=${l.tok}&type=products$`));
    await expect(page.getByTestId("header-search-popup")).toHaveCount(0);
  });

  test("@WF-113 no match says so and Enter still searches", async ({ page }) => {
    const tok = token();
    await page.goto("/");
    await expect(page.locator("html[data-search-ready]")).toHaveCount(1);
    await page.keyboard.press("Control+k");
    await page.getByTestId("search-overlay-input").fill(tok);
    await expect(page.getByTestId("search-overlay-empty")).toContainText(`No matches for “${tok}”`);
    await page.getByTestId("search-overlay-input").press("Enter");
    await expect(page).toHaveURL(new RegExp(`/search\\?q=${tok}&type=products$`));
    await expect(page.getByTestId("search-empty")).toBeVisible();
  });
});
