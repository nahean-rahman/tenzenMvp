import { expect, test } from "@playwright/test";
import { SG, expectNoAxeViolations, expectNoHorizontalOverflow, isMobile } from "./helpers";

const URL = `${SG}/tables`;

test.describe("@WF-127 table examples and column toggle", () => {
  test("@WF-127 column toggle hides and restores a column", async ({ page }) => {
    await page.goto(URL);
    const s = page.locator("#wf-127-column-toggle");
    const mobile = isMobile(page);
    const present = () =>
      mobile
        ? s.getByTestId("card-view").getByText("Location", { exact: true }).first()
        : s.getByTestId("table-view").getByRole("columnheader", { name: /Location/ });
    await expect(present()).toBeVisible();
    await s.getByRole("button", { name: "Columns" }).click();
    await page.getByRole("menuitemcheckbox", { name: "Location" }).click();
    await page.keyboard.press("Escape");
    await expect(present()).toHaveCount(0);
    // Hidden-by-default columns can be shown.
    await s.getByRole("button", { name: "Columns" }).click();
    await page.getByRole("menuitemcheckbox", { name: "Staff" }).click();
    await page.keyboard.press("Escape");
    if (!mobile)
      await expect(
        s.getByTestId("table-view").getByRole("columnheader", { name: /Staff/ }),
      ).toBeVisible();
    // The identifier column is never offered for hiding; Reset Columns restores defaults.
    await s.getByRole("button", { name: "Columns" }).click();
    await expect(page.getByRole("menuitemcheckbox", { name: "Supplier" })).toHaveCount(0);
    await page.getByRole("menuitem", { name: "Reset Columns" }).click();
    await expect(present()).toBeVisible();
    if (!mobile)
      await expect(
        s.getByTestId("table-view").getByRole("columnheader", { name: /Staff/ }),
      ).toHaveCount(0);
  });

  test("@WF-127 sortable headers announce aria-sort and reorder rows (desktop)", async ({
    page,
  }) => {
    await page.goto(URL);
    if (isMobile(page)) {
      // Header sorting lives in the table view; mobile uses the card list.
      await expect(page.locator("#wf-127-column-toggle").getByTestId("table-view")).toBeHidden();
      return;
    }
    const table = page.locator("#wf-127-column-toggle").getByRole("table", { name: "Suppliers" });
    const header = table.getByRole("columnheader", { name: /Supplier/ });
    await expect(header).toHaveAttribute("aria-sort", "ascending");
    const first = () => table.locator("tbody tr").first().innerText();
    expect(await first()).toContain("Ananta Apparels");
    await header.getByRole("button").click();
    await expect(header).toHaveAttribute("aria-sort", "descending");
    expect(await first()).toContain("Tangail Weavers");
  });

  test("@WF-127 row selection shows the bulk bar with a count", async ({ page }) => {
    await page.goto(URL);
    const s = page.locator("#wf-127-selection");
    const mobile = isMobile(page);
    const view = s.getByTestId(mobile ? "card-view" : "table-view");
    await view.getByRole("checkbox", { name: "Select ORD-24031" }).check();
    await view.getByRole("checkbox", { name: "Select ORD-24018" }).check();
    const bar = s.getByRole("region", { name: "Bulk actions" });
    await expect(bar).toContainText("2 selected");
    await expect(bar.getByRole("button", { name: "Bulk Approve" })).toBeVisible();
    await bar.getByRole("button", { name: "Clear selection" }).click();
    await expect(bar).toHaveCount(0);
    if (!mobile) {
      await view.getByRole("checkbox", { name: "Select all rows" }).check();
      await expect(bar).toContainText("6 selected");
    }
  });

  test("@WF-127 table becomes a card list under 768px and never scrolls the page", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#wf-127-selection");
    if (isMobile(page)) {
      await expect(s.getByTestId("table-view")).toBeHidden();
      const card = s
        .getByTestId("card-view")
        .getByRole("listitem")
        .filter({ hasText: "ORD-24018" });
      await expect(card).toContainText("In Transit");
      await expect(card).toContainText("Rupsha Jute Mills");
      await expect(card).toContainText("$16,560.00");
      await expect(card).toContainText("12 Dec 2026");
    } else {
      await expect(s.getByTestId("card-view")).toBeHidden();
      await expect(s.getByRole("table", { name: "Orders" })).toBeVisible();
    }
    await expectNoHorizontalOverflow(page);
  });

  test("@WF-127 empty state offers a next step", async ({ page }) => {
    await page.goto(URL);
    const s = page.locator("#wf-127-empty");
    await expect(
      s.getByText("No orders match these filters").locator("visible=true"),
    ).toBeVisible();
    await s.getByRole("button", { name: "Clear Filters" }).locator("visible=true").click();
    await expect(s.getByText("ORD-24031").locator("visible=true")).toBeVisible();
  });

  test("@WF-127 row action menus open from the keyboard", async ({ page }) => {
    await page.goto(URL);
    const view = page
      .locator("#wf-127-selection")
      .getByTestId(isMobile(page) ? "card-view" : "table-view");
    const btn = view.getByRole("button", { name: "Actions for ORD-24031" });
    await btn.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitem", { name: "View order" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(btn).toBeFocused();
  });

  test("@WF-127 has no axe violations", async ({ page }) => {
    await page.goto(URL);
    await expectNoAxeViolations(page);
  });
});

test.describe("@WF-127 wide tables scroll inside their box", () => {
  test("@WF-127 sr-only text in cells of an overflowing table never widens the page", async ({ page }) => {
    await page.goto(URL);
    const s = page.locator("#wf-127-wide");
    if (!isMobile(page)) {
      const box = s.getByTestId("table-view");
      await expect(box.getByRole("table", { name: "Order lines" })).toBeVisible();
      // The table really is wider than its scroll box (otherwise this test proves nothing)...
      expect(await box.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
      // ...and the box is the containing block of the sr-only spans, so they can't reach the document.
      expect(await box.evaluate((el) => getComputedStyle(el).position)).toBe("relative");
      // Keyboard users can scroll it: a named, focusable region while it overflows (WCAG 2.1.1).
      await expect(box).toHaveAttribute("tabindex", "0");
      await expect(box).toHaveAttribute("role", "region");
      await expect(box).toHaveAccessibleName("Order lines (scrollable)");
    }
    await expectNoHorizontalOverflow(page);
  });
});
