import { expect, test, type Page } from "@playwright/test";
import { SG, expectNoAxeViolations, expectNoHorizontalOverflow, isMobile } from "./helpers";

// M3 quoting components A (T3-20) on the WF-126 component showcase: /__styleguide/quoting. Screens (WF-014…018,
// WF-047/048) carry their own @WF tags in their journeys; these tests cover the shared components.
const URL = `${SG}/quoting`;

async function setState(page: Page, section: string, name: string, state: string) {
  await page
    .locator(section)
    .getByRole("radiogroup", { name: `${name} demo state` })
    .getByRole("radio", { name: state, exact: true })
    .click();
}

test.describe("@WF-126 @T3-20 quoting page", () => {
  test("@WF-126 @T3-20 page has no axe violations and no horizontal overflow", async ({ page }) => {
    await page.goto(URL);
    await expect(page.getByRole("heading", { level: 1, name: "Quoting Components" })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });

  test("@WF-126 @T3-20 states stay accessible: four columns, mixed currency, preview, errors, open rail", async ({
    page,
  }) => {
    await page.goto(URL);
    await setState(page, "#ds-compare", "Comparison", "Four");
    await setState(page, "#ds-version-diff", "Version diff", "Error");
    await page
      .locator("#ds-stepper")
      .getByRole("button", { name: "Continue to Delivery & shipping" })
      .click();
    await page
      .locator("#ds-stepper")
      .getByRole("button", { name: "Continue to Payment & visibility" })
      .click();
    await page.locator("#ds-stepper").getByRole("button", { name: "Review RFQ" }).click();
    if (isMobile(page)) await page.getByRole("button", { name: /Show RFQ Summary/ }).click();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
    await setState(page, "#ds-compare", "Comparison", "Mixed currency");
    await setState(page, "#ds-compare", "Comparison", "Empty");
    await expectNoAxeViolations(page, "#ds-compare");
  });
});

test.describe("@WF-126 @T3-20 quotation comparison", () => {
  test("@WF-126 @T3-20 table structure, badges, best-value tags and missing metrics", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-compare");
    const region = s.getByRole("region", { name: /Quotations for RFQ-8821/ });
    const table = region.getByRole("table");
    await expect(table.getByRole("columnheader")).toHaveCount(3);
    await expect(table.getByRole("columnheader").nth(0)).toContainText("Ananta Apparels");
    await expect(table.getByRole("columnheader").nth(0)).toContainText("Audited Factory");
    await expect(table.getByRole("columnheader").nth(1)).toContainText("Verified");
    await expect(table.getByRole("columnheader").nth(2)).toContainText("Verified Exporter");
    await expect(table.getByRole("columnheader").nth(2)).toContainText("v2");
    await expect(table.getByRole("rowheader", { name: "Unit price" })).toBeVisible();

    // BR-QT-10: unit and total price Lowest = Ananta ($1.08), Fastest lead time = Rupsha (28 days). Text, not colour.
    const lowest = table.locator('td[data-best="Lowest"]');
    await expect(lowest).toHaveCount(2);
    await expect(lowest.first()).toContainText("Lowest");
    await expect(lowest.first()).toContainText("$1.08");
    const fastest = table.locator('td[data-best="Fastest"]');
    await expect(fastest).toHaveCount(1);
    await expect(fastest).toContainText("28 days");
    // never orange: the best cell uses the slate-blue tint
    const bg = await fastest.evaluate((el) => getComputedStyle(el).backgroundColor);
    const orange = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue("--brand-orange").trim(),
    );
    expect(bg).not.toBe(orange);
    await expect(table).not.toContainText("Rating");

    // Missing metrics: "—" visible with "Not available" for screen readers.
    const onTime = table.getByRole("row", { name: /On-time delivery/ });
    await expect(onTime.getByRole("cell").first()).toHaveText("—Not available");

    // Validity per BR-QT-13 (fixed clock 30 Nov 2026 12:00 UTC): 30 Nov is still valid for 12 h.
    await expect(table.getByRole("row", { name: /Valid until/ })).toContainText("12 h left");

    // Per-column actions.
    await s.getByRole("button", { name: "Accept Quotation QT-55108" }).click();
    await expect(s.getByTestId("compare-log")).toHaveText("Accept quotation: QT-55108");
  });

  test("@WF-126 @T3-20 the table scrolls inside its frame with pinned row labels; keyboard scroll works", async ({
    page,
  }) => {
    await page.goto(URL);
    await setState(page, "#ds-compare", "Comparison", "Four");
    const region = page.locator("#ds-compare").getByTestId("quotation-compare");
    await expect(region.getByRole("columnheader")).toHaveCount(4);
    const label = region.getByRole("rowheader", { name: "Unit price" });
    const before = (await label.boundingBox())!;
    const scrollable = await region.evaluate((el) => el.scrollWidth > el.clientWidth);
    if (scrollable) {
      await region.focus();
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("End");
      await expect.poll(() => region.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
      const after = (await label.boundingBox())!;
      expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(1);
    }
    await expectNoHorizontalOverflow(page);
  });

  test("@WF-126 @T3-20 mixed currencies mark no Lowest; fewer than two shows the empty state; loading", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-compare");
    await setState(page, "#ds-compare", "Comparison", "Mixed currency");
    await expect(s.locator('td[data-best="Lowest"]')).toHaveCount(0);
    await expect(s.getByRole("note")).toContainText("different currencies (USD, BDT)");
    await expect(
      s.getByRole("region", { name: /Quotations for RFQ-8821/ }),
    ).toHaveAccessibleDescription(/different currencies/);
    await setState(page, "#ds-compare", "Comparison", "Loading");
    await expect(s.getByRole("status").filter({ hasText: "Loading quotations" })).toBeVisible();
    await setState(page, "#ds-compare", "Comparison", "Empty");
    await expect(s.getByRole("heading", { name: "Select quotations to compare" })).toBeVisible();
    await s.getByRole("button", { name: "Back to Supplier Responses" }).click();
    await expect(s.getByRole("table")).toBeVisible();
  });
});

test.describe("@WF-126 @T3-20 money field and price lines", () => {
  test("@WF-126 @T3-20 total = quantity × unit price, live, in minor units; blur errors clear on fix", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-money");
    const total = s.getByTestId("quotation-total");
    await expect(total).toHaveText("$13,800.00");
    const qty = s.getByRole("textbox", { name: "Quantity" });
    const price = s.getByRole("textbox", { name: "Unit price (per Piece)" });
    await expect(price).toHaveAccessibleDescription(/USD/);
    await qty.fill("2,000");
    await expect(total).toHaveText("$18,400.00");
    await price.fill("1.105");
    await price.blur();
    await expect(s.getByRole("alert")).toHaveText(
      "Use at most 2 decimal places, for example 1.25.",
    );
    await expect(price).toHaveAttribute("aria-invalid", "true");
    await price.fill("1.1");
    await expect(s.getByRole("alert")).toHaveCount(0);
    await price.blur();
    await expect(price).toHaveValue("1.10");
    await expect(total).toHaveText("$2,200.00");

    // Freight line only when the (proposed) flag is on.
    await expect(s.getByRole("textbox", { name: /Freight/ })).toHaveCount(0);
    await s.getByRole("switch", { name: "Freight line (flag on)" }).click();
    await expect(s.getByRole("textbox", { name: /Freight \(DAP\)/ })).toHaveValue("1,150.00");
    await expect(total).toHaveText("$3,350.00");

    // Standalone field: value kept as minor units.
    const sample = s.getByRole("textbox", { name: /Sample cost/ });
    await sample.fill("40");
    await expect(s.getByTestId("money-value")).toHaveText(
      "Stored value: 4000 minor units ($40.00)",
    );
  });

  test("@WF-126 @T3-20 money inputs use the decimal keypad and are usable at every width", async ({
    page,
  }) => {
    await page.goto(URL);
    const price = page
      .locator("#ds-money")
      .getByRole("textbox", { name: "Unit price (per Piece)" });
    await expect(price).toHaveAttribute("inputmode", "decimal");
    const box = (await price.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(200);
    expect(box.height).toBeGreaterThanOrEqual(isMobile(page) ? 44 : 40);
  });
});

test.describe("@WF-126 @T3-20 validity and deadlines", () => {
  test("@WF-126 @T3-20 BR-QT-13: valid through the end of the UTC day, countdown in text", async ({
    page,
  }) => {
    await page.goto(URL);
    const chips = page.getByRole("list", { name: "Validity chip states" }).getByRole("listitem");
    await expect(chips.nth(0)).toHaveText("Valid until 12 Dec 2026 · 13 days left");
    await expect(chips.nth(1)).toHaveText("Valid until 2 Dec 2026 · 3 days left");
    await expect(chips.nth(2)).toHaveText("Valid until 30 Nov 2026 · 12 h left");
    await expect(chips.nth(3)).toHaveText("Valid until 29 Nov 2026 · Expired");
    await expect(chips.nth(4)).toHaveText("Quotes due 5 Dec 2026 · 6 days left");
    await expect(page.locator("#ds-validity")).toContainText("4 h left");
    await expect(page.locator("#ds-validity")).toContainText("Deadline passed");
    await expect(page.locator("#ds-validity [aria-live]")).toHaveCount(0);
  });
});

test.describe("@WF-126 @T3-20 version diff", () => {
  test("@WF-126 @T3-20 changed fields in del/ins with version labels; unchanged behind a toggle; states", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-version-diff");
    const list = s.getByRole("definition").first();
    await expect(s.getByText("4 fields changed")).toBeVisible();
    await expect(s.locator("del").first()).toContainText("$1.19");
    await expect(s.locator("ins").first()).toContainText("$1.12");
    await expect(list).toContainText("Version 1");
    await expect(s.getByText("Lead time")).toHaveCount(0);
    const toggle = s.getByRole("button", { name: "Show unchanged fields (2)" });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(s.getByRole("button", { name: "Hide unchanged fields (2)" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await expect(s.getByText("Lead time")).toBeVisible();
    await setState(page, "#ds-version-diff", "Version diff", "No changes");
    await expect(s.getByRole("heading", { name: "No fields changed in version 2" })).toBeVisible();
    await setState(page, "#ds-version-diff", "Version diff", "Error");
    await expect(s.getByRole("alert")).toContainText("ERR-QT41");
    await s.getByRole("button", { name: "Try Again" }).click();
    await expect(s.getByText("4 fields changed")).toBeVisible();
  });
});

test.describe("@WF-126 @T3-20 stepper, preview and summary rail (CTO D1)", () => {
  test("@WF-126 @T3-20 four steps + preview; completed steps go back; Edit returns to a step", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-stepper");
    const progress = s.getByRole("region", { name: "Progress" });
    if (isMobile(page)) {
      await expect(progress.getByTestId("stepper-compact")).toHaveText(
        "Step 2 of 4 · Quantity & price",
      );
      await expect(progress.getByRole("list")).toBeHidden();
    } else {
      await expect(progress.getByRole("listitem")).toHaveCount(5);
      await expect(progress.getByRole("listitem").nth(1)).toHaveAttribute("aria-current", "step");
      await expect(progress.getByRole("button")).toHaveCount(1);
      await progress.getByRole("button", { name: "Go to step 1: Product (completed)" }).click();
      await expect(progress.getByRole("listitem").nth(0)).toHaveAttribute("aria-current", "step");
      await s.getByRole("button", { name: "Continue to Quantity & price" }).click();
    }
    await s.getByRole("button", { name: "Continue to Delivery & shipping" }).click();
    await s.getByRole("button", { name: "Continue to Payment & visibility" }).click();
    await s.getByRole("button", { name: "Review RFQ" }).click();
    if (isMobile(page)) await expect(progress.getByTestId("stepper-compact")).toHaveText("Preview");
    else
      await expect(progress.getByRole("listitem").nth(4)).toHaveAttribute("aria-current", "step");
    await expect(s.getByRole("heading", { name: "Payment & visibility" })).toBeVisible();
    await expect(s.getByRole("button", { name: "Submit RFQ" })).toBeVisible();
    const edit = s.getByRole("button", { name: "Edit Product" });
    await edit.focus();
    await page.keyboard.press("Enter");
    await expect(s.getByRole("textbox", { name: "Product name" })).toBeVisible();
  });

  test("@WF-126 @T3-20 summary rail: always open from 768 px, a disclosure below; loading state", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-stepper");
    const rail = s.getByRole("complementary", { name: "RFQ Summary" });
    await expect(rail).toBeVisible();
    if (isMobile(page)) {
      const toggle = rail.getByRole("button", { name: /Show RFQ Summary/ });
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await expect(toggle).toContainText("Est. Total: $22,000.00");
      await expect(rail.getByRole("term").first()).toBeHidden();
      await toggle.click();
      await expect(rail.getByRole("button", { name: /Hide RFQ Summary/ })).toHaveAttribute(
        "aria-expanded",
        "true",
      );
    } else {
      await expect(rail.getByRole("button", { name: /RFQ Summary/ })).toBeHidden();
    }
    await expect(rail.getByRole("term").first()).toHaveText("Product");
    await expect(rail).toContainText("$22,000.00");
    await expect(rail).toContainText("Not set");
    await s.getByRole("switch", { name: "Summary loading" }).click();
    await expect(rail.getByRole("status")).toContainText("Loading RFQ Summary");
  });
});
