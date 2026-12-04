import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  SG,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  expectWithin,
  isMobile,
} from "./helpers";

// M2 public discovery components (T2-07, T2-08) on the WF-126 component showcase: /__styleguide/discovery.
// Screens (WF-001…011) carry their own @WF tags in their journeys; these tests cover the shared components.
const URL = `${SG}/discovery`;

async function setState(page: Page, section: string, name: string, state: string) {
  await page
    .locator(section)
    .getByRole("radiogroup", { name: `${name} demo state` })
    .getByRole("radio", { name: state })
    .click();
}

const productCards = (scope: Locator) =>
  scope.getByRole("list", { name: "Products" }).getByRole("article");

test.describe("@WF-126 @T2-07 @T2-08 discovery page", () => {
  test("@WF-126 @T2-07 @T2-08 page has no axe violations and no horizontal overflow", async ({
    page,
  }) => {
    await page.goto(URL);
    await expect(
      page.getByRole("heading", { level: 1, name: "Public Discovery Components" }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });
});

test.describe("@WF-126 @T2-07 product and supplier cards", () => {
  test("@WF-126 @T2-07 product card is one link, with save toggle, badge, price and states", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-product-card");
    const grid = s.getByRole("list", { name: "Product card states" });
    const cards = grid.getByRole("article");
    await expect(cards).toHaveCount(4);
    const first = cards.first();
    await expect(first).toHaveAccessibleName("Natural Jute Shopping Bag with Cotton Web Handles");
    await expect(first).toContainText("Verified Exporter");
    await expect(first).toContainText("$1.20 – $1.65");
    await expect(first).toContainText("1,000 Pieces");
    // Nothing runs past the card edge at any width.
    for (const el of await first.locator("img, h3, dl, button").all())
      await expectWithin(el, first);

    // The whole card is the product link (stretched title link): clicking the image opens the product.
    // page.mouse clicks at viewport coordinates and does not scroll, so bring the image into the viewport first (at
    // 375 px its centre sits below the 800 px fold once the styleguide nav wraps to more lines).
    await first.locator("img").scrollIntoViewIfNeeded();
    const pic = (await first.locator("img").boundingBox())!;
    await page.mouse.click(pic.x + pic.width / 2, pic.y + pic.height / 2);
    await expect(page).toHaveURL(/#PRD-5101$/);

    // Save toggle: keyboard operable, state in aria-pressed, name never changes.
    const save = first.getByRole("button", {
      name: "Save Natural Jute Shopping Bag with Cotton Web Handles",
    });
    await expect(save).toHaveAttribute("aria-pressed", "false");
    await save.focus();
    await page.keyboard.press("Space");
    await expect(save).toHaveAttribute("aria-pressed", "true");
    await expect(s.getByTestId("cards-log")).toHaveText(
      "Saved Natural Jute Shopping Bag with Cotton Web Handles",
    );

    // Action is described by the product title.
    const contact = first.getByRole("button", { name: "Contact Supplier" });
    await expect(contact).toHaveAccessibleDescription(
      "Natural Jute Shopping Bag with Cotton Web Handles",
    );
    await contact.click();
    await expect(s.getByTestId("cards-log")).toHaveText(
      "Contact Supplier: Natural Jute Shopping Bag with Cotton Web Handles",
    );

    // Converted price, no image, featured and unavailable states.
    await expect(cards.nth(1)).toContainText("Featured");
    await expect(cards.nth(1)).toContainText("Audited Factory");
    await expect(cards.nth(2)).toContainText("≈ BDT 105.00 – BDT 135.00");
    await expect(cards.nth(2)).toContainText("No image");
    const gone = cards.nth(3);
    await expect(gone).toContainText("No longer available");
    await expect(gone.getByRole("button", { name: "Contact Supplier" })).toHaveCount(0);
    await expect(gone).not.toContainText("$");
  });

  test("@WF-126 @T2-07 list variant lays out on its own width", async ({ page }) => {
    await page.goto(URL);
    const rows = page.locator('#ds-product-card article[data-variant="list"]');
    await expect(rows).toHaveCount(2);
    const row = rows.first();
    await expect(row).toContainText("PRD-5101");
    await expect(row).toContainText("25–30 days");
    await expect(row.getByRole("list", { name: "Certifications" })).toContainText("OEKO-TEX");
    const img = (await row.locator("img").boundingBox())!;
    const title = (await row.getByRole("heading").boundingBox())!;
    if (isMobile(page)) expect(img.y + img.height).toBeLessThanOrEqual(title.y + 1);
    else expect(img.x + img.width).toBeLessThanOrEqual(title.x + 1);
    for (const el of await row.locator("h3, dl, button, ul").all()) await expectWithin(el, row);
  });

  test("@WF-126 @T2-07 supplier card shows metrics as dashes and a reasoned disabled action", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-supplier-card");
    const cards = s.getByRole("article");
    await expect(cards).toHaveCount(3);
    const rupsha = cards.first();
    await expect(rupsha).toHaveAccessibleName("Rupsha Jute Mills");
    await expect(rupsha).toContainText("SUP-1001");
    await expect(rupsha.getByRole("definition").first()).toHaveText("— (not available yet)");
    await expect(
      rupsha.getByRole("list", { name: "Products from Rupsha Jute Mills" }).getByRole("img"),
    ).toHaveCount(3);
    await rupsha.getByRole("button", { name: "Save Rupsha Jute Mills" }).click();
    await expect(s.getByTestId("suppliers-log")).toHaveText("Saved Rupsha Jute Mills");
    await rupsha.getByRole("button", { name: "Send Inquiry" }).click();
    await expect(s.getByTestId("suppliers-log")).toHaveText("Send Inquiry: Rupsha Jute Mills");
    const blocked = cards.nth(2).getByRole("button", { name: "Send Inquiry" });
    await expect(blocked).toHaveAttribute("aria-disabled", "true");
    await expect(blocked).toHaveAccessibleDescription(
      "Sign in with a buyer account to send inquiries.",
    );
    // Still focusable (the reason is reachable), but activating it does nothing.
    await blocked.focus();
    await expect(blocked).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(s.getByTestId("suppliers-log")).toHaveText("Send Inquiry: Rupsha Jute Mills");
    for (const c of await cards.all()) await expectWithin(c.getByRole("button").last(), c);
  });
});

test.describe("@WF-126 @T2-07 filters, sort, view, chips and pagination", () => {
  test("@WF-126 @T2-07 desktop facets filter results, chips remove with focus kept, ranges validate", async ({
    page,
  }) => {
    test.skip(isMobile(page), "the panel is in the Filters sheet below 768px (next test)");
    await page.goto(URL);
    const s = page.locator("#ds-results");
    const panel = s.getByRole("complementary", { name: "Product filters" });
    await expect(productCards(s)).toHaveCount(6);
    await expect(s.getByRole("status").filter({ hasText: "Showing" })).toHaveText(
      "Showing 1–6 of 6 products for “jute”",
    );
    // Counts in text, with the noun for screen readers.
    const gots = panel.getByRole("checkbox", { name: /^GOTS/ });
    await expect(panel).toContainText("GOTS(2)");
    await gots.focus();
    await page.keyboard.press("Space");
    const oeko = panel.getByRole("checkbox", { name: /^OEKO-TEX/ });
    await oeko.focus();
    await page.keyboard.press("Space");
    await expect(productCards(s)).toHaveCount(4);
    const chips = s.getByRole("list", { name: "Active filters" });
    await expect(chips.getByRole("listitem")).toHaveCount(2);
    // Removing a chip by keyboard moves focus to the next chip.
    await chips.getByRole("button", { name: "Remove filter: GOTS" }).focus();
    await page.keyboard.press("Enter");
    await expect(chips.getByRole("listitem")).toHaveCount(1);
    await expect(chips.getByRole("button", { name: "Remove filter: OEKO-TEX" })).toBeFocused();
    await expect(gots).toHaveAttribute("aria-checked", "false");

    // Long facet: selected options stay visible, the rest behind "Show 3 More".
    await expect(panel.getByRole("checkbox", { name: /^HACCP/ })).toHaveCount(0);
    await panel.getByRole("button", { name: "Show 3 More" }).click();
    await expect(panel.getByRole("checkbox", { name: /^HACCP/ })).toBeVisible();

    // Range validation, then apply with Enter.
    const min = panel.getByRole("textbox", { name: "Min Price (USD)" });
    const max = panel.getByRole("textbox", { name: "Max Price (USD)" });
    await min.fill("5");
    await max.fill("1");
    await panel.getByRole("button", { name: "Apply Price (USD)" }).click();
    await expect(panel.getByRole("alert")).toHaveText(
      "Minimum price can't be more than the maximum.",
    );
    await expect(min).toHaveAttribute("aria-invalid", "true");
    await chips.getByRole("button", { name: "Remove filter: OEKO-TEX" }).click();
    await min.fill("3");
    await max.fill("20");
    await max.press("Enter");
    await expect(s.getByRole("list", { name: "Active filters" })).toContainText("Price: $3 – $20");
    await expect(productCards(s)).toHaveCount(3);

    // Zero results: plain title, Clear Filters.
    await panel.getByRole("radio", { name: /^15 days or less/ }).click();
    await panel.getByRole("checkbox", { name: /^BSCI/ }).click();
    const empty = s.getByTestId("no-results");
    await expect(empty.getByRole("heading")).toHaveText(
      "No products match “jute” with these filters",
    );
    await expect(empty.getByRole("link", { name: "hessian" })).toHaveAttribute("href", /q=hessian/);
    await expectNoAxeViolations(page, "#ds-results");
    await empty.getByRole("button", { name: "Clear Filters" }).click();
    await expect(productCards(s)).toHaveCount(6);
    await expect(min).toHaveValue("");

    // Groups collapse (disclosure).
    const lead = panel.getByRole("button", { name: "Lead time" });
    await lead.click();
    await expect(lead).toHaveAttribute("aria-expanded", "false");
    await expect(panel.getByRole("radio", { name: /^15 days or less/ })).toBeHidden();
  });

  test("@WF-126 @T2-07 mobile filters open in a sheet and apply staged choices", async ({
    page,
  }) => {
    test.skip(!isMobile(page), "desktop shows the panel inline");
    await page.goto(URL);
    const s = page.locator("#ds-results");
    await expect(s.getByRole("complementary", { name: "Product filters" })).toBeHidden();
    const trigger = s.getByRole("button", { name: "Filters", exact: true });
    await trigger.click();
    const sheet = page.getByRole("dialog", { name: "Filters" });
    await expect(sheet).toBeVisible();
    await sheet.getByRole("checkbox", { name: /^GOTS/ }).click();
    // Staged: results behind the (aria-hidden) sheet backdrop do not change until Apply.
    await expect(s.locator('ul[aria-label="Products"] > li')).toHaveCount(6);
    await expectNoAxeViolations(page);
    const apply = sheet.getByRole("button", { name: "Show 2 Results" });
    expect((await apply.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await apply.click();
    await expect(sheet).toBeHidden();
    await expect(productCards(s)).toHaveCount(2);
    await expect(s.getByRole("button", { name: "Filters (1)" })).toBeFocused();
    await expect(s.getByRole("list", { name: "Active filters" })).toContainText("GOTS");
    await expectNoHorizontalOverflow(page);
  });

  test("@WF-126 @T2-07 view toggle uses arrow keys and sort reorders", async ({ page }) => {
    await page.goto(URL);
    const s = page.locator("#ds-results");
    const view = s.getByRole("radiogroup", { name: "View" });
    const grid = view.getByRole("radio", { name: "Grid" });
    await expect(grid).toHaveAttribute("aria-checked", "true");
    await grid.focus();
    await page.keyboard.press("ArrowRight");
    const list = view.getByRole("radio", { name: "List" });
    await expect(list).toHaveAttribute("aria-checked", "true");
    await expect(list).toBeFocused();
    await expect(s.locator('article[data-variant="list"]')).toHaveCount(6);
    await s.getByRole("combobox", { name: "Sort by" }).click();
    await page.getByRole("option", { name: "Price: low to high" }).click();
    await expect(productCards(s).first()).toHaveAccessibleName("Hessian Jute Fabric Roll 40 inch");
    await expectNoHorizontalOverflow(page);
  });

  test("@WF-126 @T2-07 pagination pages are crawlable links", async ({ page }) => {
    await page.goto(URL);
    const nav = page.locator("#ds-results").getByRole("navigation", { name: "Pagination" });
    const page1 = nav.getByRole("link", { name: "Page 1", exact: true });
    await expect(page1).toHaveAttribute("aria-current", "page");
    await expect(page1).toHaveAttribute("href", "/__styleguide/discovery#ds-results");
    await expect(nav.getByRole("link", { name: "Page 13" })).toHaveAttribute(
      "href",
      /\?page=13#ds-results$/,
    );
    await expect(nav.getByRole("link", { name: "Previous page" })).toHaveCount(0);
    const next = nav.getByRole("link", { name: "Next page" });
    await expect(next).toHaveAttribute("rel", "next");
    if (isMobile(page)) expect((await next.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await next.click();
    await expect(page).toHaveURL(/\?page=2#ds-results$/);
    await expect(nav.getByRole("link", { name: "Page 2", exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(nav.getByRole("link", { name: "Previous page" })).toHaveAttribute("rel", "prev");
  });

  test("@WF-126 @WF-128 @T2-07 results loading state announces once", async ({ page }) => {
    await page.goto(URL);
    const s = page.locator("#ds-results");
    await setState(page, "#ds-results", "Results", "Loading");
    await expect(s.getByRole("status").filter({ hasText: "Loading products" })).toBeVisible();
    await expect(s.getByRole("status").filter({ hasText: "Updating results…" })).toBeVisible();
    await setState(page, "#ds-results", "Results", "Empty");
    await expect(s.getByTestId("no-results").getByRole("heading")).toHaveText(
      "No products match “jute”",
    );
  });
});

test.describe("@WF-126 @T2-08 search, hero and home blocks", () => {
  test("@WF-126 @T2-08 search box is a keyboard combobox with grouped suggestions", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-search");
    const box = s.getByRole("combobox", { name: "Search products and suppliers" });
    await box.focus();
    await expect(box).toHaveAttribute("aria-expanded", "false");
    await box.pressSequentially("jute");
    await expect(box).toHaveAttribute("aria-expanded", "true");
    const listbox = s.getByRole("listbox");
    await expect(listbox.getByRole("option")).toHaveCount(5);
    await expect(listbox.getByRole("group", { name: "Suppliers" }).getByRole("option")).toHaveText(
      /Rupsha Jute Mills/,
    );
    await expect(s.getByRole("status").filter({ hasText: "suggestions available" })).toHaveText(
      "5 suggestions available. Use the arrow keys to choose.",
    );
    await expectNoAxeViolations(page, "#ds-search");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    const active = listbox.getByRole("option", { name: "Hessian jute fabric" });
    await expect(active).toHaveAttribute("aria-selected", "true");
    await expect(box).toHaveAttribute("aria-activedescendant", (await active.getAttribute("id"))!);
    await expect(box).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(s.getByTestId("search-log")).toHaveText("Suggestion chosen: Hessian jute fabric");
    await expect(box).toHaveAttribute("aria-expanded", "false");
    // Esc closes, then clears.
    await box.fill("denim");
    await expect(box).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Escape");
    await expect(box).toHaveAttribute("aria-expanded", "false");
    await expect(box).toHaveValue("denim");
    await page.keyboard.press("Escape");
    await expect(box).toHaveValue("");
    // Enter with no active option searches the text.
    await box.pressSequentially("bamboo sofa");
    await page.keyboard.press("Enter");
    await expect(s.getByTestId("search-log")).toHaveText("Search submitted: bamboo sofa");
    // Pointer pick and clear button.
    await box.fill("mill");
    await s.getByRole("option", { name: /Rupsha Jute Mills/ }).click();
    await expect(s.getByTestId("search-log")).toHaveText("Suggestion chosen: Rupsha Jute Mills");
    await s.getByRole("button", { name: "Clear search" }).click();
    await expect(box).toHaveValue("");
    await expect(box).toBeFocused();
    expect((await box.boundingBox())!.height).toBeGreaterThanOrEqual(isMobile(page) ? 44 : 40);
  });

  test("@WF-126 @T2-08 search shows loading and no-match messages without a listbox", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-search");
    const box = s.getByRole("combobox", { name: "Search products and suppliers" });
    await box.fill("zz");
    await expect(s.getByRole("listbox")).toBeHidden();
    await expect(s.getByRole("status").filter({ hasText: "No suggestions" })).toHaveText(
      "No suggestions. Press Enter to search.",
    );
    await page.keyboard.press("Escape");
    await s.getByRole("switch", { name: "Suggestions loading" }).click();
    await box.fill("jute");
    await expect(s.getByRole("status").filter({ hasText: "Loading suggestions" })).toBeAttached();
    await expect(s.getByText("Loading suggestions").first()).toBeVisible();
    await expectNoAxeViolations(page, "#ds-search");
  });

  test("@WF-126 @T2-08 hero switches search type by keyboard and keeps one search landmark", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-home");
    const hero = s.getByTestId("hero-search");
    await expect(hero.getByRole("heading", { level: 2 })).toContainText("Source directly from");
    const type = hero.getByRole("radiogroup", { name: "Search in" });
    await type.getByRole("radio", { name: "Products" }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(type.getByRole("radio", { name: "Suppliers" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    const box = hero.getByRole("combobox", { name: "Search suppliers" });
    await box.pressSequentially("me");
    await expect(hero.getByRole("option")).toHaveText([/Meghna Denim/]);
    await page.keyboard.press("Enter");
    await expect(s.getByTestId("home-log")).toHaveText("Hero search (suppliers): me");
    await expect(hero.getByRole("search", { name: "Search suppliers" })).toHaveCount(1);
    await expect(hero.getByRole("link", { name: "Jute bags" })).toHaveAttribute(
      "href",
      /q=jute\+bags#ds-home$/,
    );
    await expectNoAxeViolations(page, "#ds-home");
    await expectNoHorizontalOverflow(page);
  });

  test("@WF-126 @T2-08 section header, category tiles and scroll strip", async ({ page }) => {
    await page.goto(URL);
    const s = page.locator("#ds-home");
    await expect(s.getByRole("link", { name: "View All Browse by Category" })).toHaveAttribute(
      "href",
      "#ds-home",
    );
    const tiles = s.getByRole("list", { name: "Categories", exact: true }).getByRole("link");
    await expect(tiles).toHaveCount(6);
    await expect(tiles.nth(1)).toHaveAccessibleName(/^Home Textiles\s?1,240 products$/);
    await expect(tiles.last()).toContainText("1 product");
    await expect(s.getByRole("list", { name: "Sub-categories" }).getByRole("link")).toHaveCount(4);
    const strip = s.getByRole("region", { name: "Recently viewed products" });
    await expect(strip.getByRole("article")).toHaveCount(6);
    const before = await strip.evaluate((el) => el.scrollLeft);
    await strip.focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => strip.evaluate((el) => el.scrollLeft)).toBeGreaterThan(before);
  });
});

test.describe("@WF-126 @T2-08 product detail components", () => {
  test("@WF-126 @T2-08 gallery navigates by buttons, keys and thumbnails, and zooms", async ({
    page,
  }) => {
    await page.goto(URL);
    const g = page.getByRole("region", { name: "Natural Jute Shopping Bag images" });
    const main = g.locator("img").first();
    await expect(main).toHaveAttribute("alt", "Jute bag, front view (sample image)");
    await g.getByRole("button", { name: "Next image" }).click();
    await expect(main).toHaveAttribute("alt", "Jute bag, handle detail (sample image)");
    await expect(g.getByText("Image 2 of 4")).toBeAttached();
    await page.keyboard.press("ArrowRight");
    await expect(main).toHaveAttribute("alt", "Jute bag, export packing (sample image)");
    await g.getByRole("button", { name: "Previous image" }).click();
    await g.getByRole("button", { name: "Previous image" }).click();
    await page.keyboard.press("ArrowLeft");
    await expect(main).toHaveAttribute("alt", "Jute bag, lining (sample image)");
    const thumbs = g.getByRole("list", { name: "Choose an image" });
    if (isMobile(page)) {
      await expect(thumbs).toBeHidden();
    } else {
      await thumbs.getByRole("button", { name: /^Show image 1 of 4/ }).click();
      await expect(thumbs.getByRole("button", { name: /^Show image 1 of 4/ })).toHaveAttribute(
        "aria-current",
        "true",
      );
      await page.keyboard.press("ArrowRight");
      await expect(thumbs.getByRole("button", { name: /^Show image 2 of 4/ })).toBeFocused();
      await expect(main).toHaveAttribute("alt", "Jute bag, handle detail (sample image)");
    }
    const zoom = g.getByRole("button", { name: "Zoom image" });
    await zoom.click();
    const dlg = page.getByRole("dialog", {
      name: /Natural Jute Shopping Bag images: image \d of 4/,
    });
    await expect(dlg).toBeVisible();
    const zoomIn = dlg.getByRole("button", { name: "Zoom In (2x)" });
    await expect(zoomIn).toHaveAttribute("aria-pressed", "false");
    await expectNoAxeViolations(page);
    await zoomIn.click();
    await expect(zoomIn).toHaveAttribute("aria-pressed", "true");
    await dlg.getByRole("button", { name: "Next Image" }).click();
    await page.keyboard.press("Escape");
    await expect(dlg).toBeHidden();
    await expect(zoom).toBeFocused();
    await expectNoHorizontalOverflow(page);
  });

  test("@WF-126 @WF-128 @T2-08 gallery loading and empty states", async ({ page }) => {
    await page.goto(URL);
    const s = page.locator("#ds-gallery");
    await setState(page, "#ds-gallery", "Gallery", "Loading");
    await expect(
      s.getByRole("status").filter({ hasText: "Loading Natural Jute Shopping Bag images" }),
    ).toBeVisible();
    await setState(page, "#ds-gallery", "Gallery", "Empty");
    await expect(s).toContainText("No images yet");
  });

  test("@WF-126 @T2-08 tier table marks the tier for the entered quantity", async ({ page }) => {
    await page.goto(URL);
    const s = page.locator("#ds-tiers");
    const table = s.getByRole("table", { name: "Price by order quantity" });
    await expect(table.getByRole("columnheader", { name: "Unit Price (FOB)" })).toBeVisible();
    await expect(table.locator('tr[aria-current="true"]')).toContainText("5,000 – 9,999 Pieces");
    await expect(table.locator('tr[aria-current="true"]')).toContainText("Your quantity");
    await s.getByLabel("Order quantity (pieces)").fill("12000");
    await expect(table.locator('tr[aria-current="true"]')).toContainText("10,000+ Pieces");
    await s.getByLabel("Order quantity (pieces)").fill("500");
    await expect(table.locator('tr[aria-current="true"]')).toHaveCount(0);
    await expect(table.getByRole("rowheader").first()).toHaveText("1,000 – 4,999 Pieces");
  });

  test("@WF-126 @T2-08 sticky action bar keeps one orange button and pins below 768px", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-sticky");
    const bar = s.getByRole("region", { name: "Product actions" });
    await expect(bar.locator('[data-variant="primary"]')).toHaveCount(1);
    await expect(bar.getByRole("button", { name: "Send Inquiry" })).toHaveAttribute(
      "data-variant",
      "primary",
    );
    const save = bar.getByRole("button", { name: "Save Natural Jute Shopping Bag" });
    await save.click();
    await expect(save).toHaveAttribute("aria-pressed", "true");
    await expect(s.getByTestId("sticky-log")).toHaveText("Saved");
    for (const b of await bar.getByRole("button").all())
      expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);

    await s.getByRole("switch", { name: "Pin the bar to the viewport (mobile preview)" }).click();
    const pinned = page.getByRole("region", { name: "Pinned product actions" });
    if (isMobile(page)) {
      await expect(pinned).toBeVisible();
      const box = (await pinned.boundingBox())!;
      expect(Math.round(box.y + box.height)).toBe(page.viewportSize()!.height);
      expect(box.width).toBe(page.viewportSize()!.width);
      await pinned.getByRole("button", { name: "Request Quote" }).click();
      await expect(s.getByTestId("sticky-log")).toHaveText("Request Quote");
      await expectNoHorizontalOverflow(page);
    } else {
      await expect(pinned).toBeHidden();
    }
  });

  test("@WF-126 @T2-08 trust panel shows badge, documents, timeline and the unverified notice", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-trust");
    const panels = s.getByTestId("trust-panel");
    const verified = panels.first();
    await expect(verified.getByRole("heading", { name: "Trust & Verification" })).toBeVisible();
    await expect(verified).toContainText("Verified Exporter");
    await expect(verified).toContainText("Export Registration Certificate (ERC)");
    const tl = verified.getByRole("list", { name: "Verification timeline" });
    await expect(tl.getByRole("listitem")).toHaveCount(3);
    await expect(tl.locator('li[aria-current="true"]')).toContainText(
      "ERC verified: Verified Exporter",
    );
    await expect(tl.locator("time").first()).toHaveText("3 Jan 2026");
    await expect(panels.nth(1).getByRole("note")).toContainText(
      "Tangail Weavers Co-op has not completed verification",
    );
    await expect(panels.nth(1)).not.toContainText("Verified Exporter");
    await setState(page, "#ds-trust", "Trust timeline", "Loading");
    await expect(
      s.getByRole("status").filter({ hasText: "Loading verification timeline" }),
    ).toBeVisible();
    await setState(page, "#ds-trust", "Trust timeline", "Empty");
    await expect(s.getByRole("heading", { name: "No verification decisions yet" })).toBeVisible();
    await setState(page, "#ds-trust", "Trust timeline", "Error");
    await expect(s.getByRole("alert")).toContainText("We couldn't load the verification timeline.");
    await s.getByRole("button", { name: "Try Again" }).click();
    await expect(tl.getByRole("listitem")).toHaveCount(3);
    await expectNoAxeViolations(page, "#ds-trust");
  });
});
