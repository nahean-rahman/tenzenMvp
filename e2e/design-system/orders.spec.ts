import { expect, test, type Page } from "@playwright/test";
import { SG, expectNoAxeViolations, expectNoHorizontalOverflow, isMobile } from "./helpers";

// M4 order components A (T4-13) on the WF-126 component showcase: /__styleguide/orders. Screens (WF-020…026, WF-049,
// WF-050, WF-068, WF-069, WF-091) carry their own @WF tags in their journeys; these tests cover the shared components.
const URL = `${SG}/orders`;

async function setState(page: Page, section: string, name: string, state: string) {
  await page
    .locator(section)
    .getByRole("radiogroup", { name: `${name} demo state` })
    .getByRole("radio", { name: state, exact: true })
    .click();
}

/** Orange budget (spec 02): at most one solid orange (primary) button in a view region. */
async function expectOrangeBudget(page: Page, section: string) {
  expect(
    await page.locator(`${section} [data-variant="primary"]:visible`).count(),
  ).toBeLessThanOrEqual(1);
}

test.describe("@WF-126 @T4-13 orders page", () => {
  test("@WF-126 @T4-13 page has no axe violations and no horizontal overflow", async ({ page }) => {
    await page.goto(URL);
    await expect(page.getByRole("heading", { level: 1, name: "Order Components" })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
    for (const s of [
      "#ds-order-status",
      "#ds-lifecycle",
      "#ds-activity",
      "#ds-lines",
      "#ds-checkout",
    ])
      await expectOrangeBudget(page, s);
  });

  test("@WF-126 @T4-13 every state stays accessible and inside the viewport", async ({ page }) => {
    await page.goto(URL);
    for (const s of [
      "On hold",
      "Cancelled",
      "Rejected",
      "Not accepted in time",
      "Completed",
      "Loading",
    ]) {
      await setState(page, "#ds-lifecycle", "Lifecycle", s);
      await expectNoHorizontalOverflow(page);
      await expectNoAxeViolations(page, "#ds-lifecycle");
    }
    for (const s of ["Staff view", "Loading", "Empty", "Error"]) {
      await setState(page, "#ds-activity", "Activity", s);
      await expectNoAxeViolations(page, "#ds-activity");
    }
    for (const s of ["Editable draft", "BDT", "Loading", "Empty", "Error"]) {
      await setState(page, "#ds-lines", "Lines", s);
      await expectNoHorizontalOverflow(page);
      await expectNoAxeViolations(page, "#ds-lines");
    }
  });
});

test.describe("@WF-126 @T4-13 status badges", () => {
  test("@WF-126 @T4-13 spec 08 names, effective cancel and the Disputed chip", async ({ page }) => {
    await page.goto(URL);
    const orders = page.getByRole("list", { name: "Order statuses" });
    for (const label of [
      "Draft",
      "Pending Supplier Acceptance",
      "Accepted",
      "Processing",
      "Ready for Shipment",
      "Shipped",
      "In Transit",
      "Delivered",
      "Payment Cleared",
      "Completed",
      "Cancelled",
      "Rejected",
      "On Hold",
    ])
      await expect(orders.getByText(label, { exact: true }).first()).toBeVisible();
    await expect(orders.getByText("Cancelled — not accepted in time")).toBeVisible();
    await expect(orders.locator('[data-signal="disputed"]')).toHaveText("Disputed");
    await expect(
      page.getByRole("list", { name: "Shipment statuses" }).getByRole("listitem"),
    ).toHaveCount(11);
    const pay = page.getByRole("list", { name: "Payment statuses" });
    await expect(pay.getByText("Awaiting Payment")).toBeVisible();
    await expect(pay.getByText("No payment record yet")).toBeAttached();
  });
});

test.describe("@WF-126 @T4-13 lifecycle stepper", () => {
  test("@WF-126 @T4-13 10 steps, current in text, side states summarised", async ({ page }) => {
    await page.goto(URL);
    const s = page.locator("#ds-lifecycle");
    const list = s.getByRole("list", { name: "Lifecycle of ORD-24018" });
    await expect(list.getByRole("listitem")).toHaveCount(10);
    const current = list.locator('[aria-current="step"]');
    await expect(current).toHaveCount(1);
    await expect(current).toContainText("In Transit");
    await expect(current).toContainText("Current");
    await expect(current).toContainText("ETA 12 Dec 2026");
    await expect(list.locator('[data-status="accepted"]')).toContainText("3 Nov 2026");
    // Horizontal once the component is 1024 px wide (container query), vertical below.
    const dir = await list.evaluate((el) => getComputedStyle(el).flexDirection);
    const width = await list.evaluate((el) => el.getBoundingClientRect().width);
    expect(dir).toBe(width >= 1024 ? "row" : "column");

    await setState(page, "#ds-lifecycle", "Lifecycle", "On hold");
    await expect(s.getByTestId("lifecycle-side-state")).toContainText("On Hold since 25 Nov 2026");
    await expect(s.getByTestId("lifecycle-side-state")).toContainText("Paused at Processing");
    await expect(list.locator('[aria-current="step"]')).toContainText("On hold here");

    await setState(page, "#ds-lifecycle", "Lifecycle", "Rejected");
    await expect(s.getByTestId("lifecycle-side-state")).toContainText(
      "Natural jute is out of stock",
    );
    await expect(list.locator('[data-state="skipped"]')).toHaveCount(8);

    await setState(page, "#ds-lifecycle", "Lifecycle", "Not accepted in time");
    await expect(s.getByTestId("lifecycle-side-state")).toContainText(
      "Cancelled — not accepted in time",
    );
  });
});

test.describe("@WF-126 @T4-13 activity timeline", () => {
  test("@WF-126 @T4-13 actor, time and notes in text; staff-only tag; new activity is announced", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-activity");
    const list = s.getByRole("list", { name: "Activity on ORD-24018" });
    await expect(list.getByRole("listitem").first()).toContainText("Shipment status: In Transit");
    await expect(list.getByRole("listitem").last()).toContainText(
      "Order placed, awaiting supplier acceptance",
    );
    await expect(list.getByRole("listitem").last()).toContainText(
      "Emma Schneider, Hamburg Home GmbH (Manager)",
    );
    await expect(list.getByRole("listitem").last()).toContainText("2 Nov 2026, 08:30");
    await expect(list).not.toContainText("Staff only");

    await s.getByRole("button", { name: "Simulate New Activity" }).click();
    await expect(s.getByRole("status").filter({ hasText: "1 new activity" })).toBeAttached();
    await expect(list.getByRole("listitem").first()).toContainText(
      "Shipment delayed: Port congestion",
    );

    await setState(page, "#ds-activity", "Activity", "Staff view");
    await expect(list.getByText("Staff only")).toHaveCount(1);
    await expect(list.getByRole("listitem").first()).toContainText("Rafiq Islam");

    await setState(page, "#ds-activity", "Activity", "Error");
    await expect(s.getByRole("alert")).toContainText("didn't load");
    await s.getByRole("button", { name: "Try Again" }).click();
    await expect(list).toBeVisible();
  });
});

test.describe("@WF-126 @T4-13 deadlines", () => {
  test("@WF-126 @T4-13 auto-cancel and auto-confirm wording with the date", async ({ page }) => {
    await page.goto(URL);
    const s = page.locator("#ds-deadline");
    const chips = s.getByRole("list", { name: "Auto-cancel examples" });
    await expect(chips).toContainText("Auto-cancel in 4 days");
    await expect(chips).toContainText("Auto-cancel in 5 h");
    await expect(chips).toContainText("Not accepted in time");
    await expect(chips.locator('[data-deadline-tone="urgent"]')).toHaveCount(1);
    await expect(
      s.getByText("Delivery auto-confirms on 4 Dec 2026 if you take no action."),
    ).toBeVisible();
    await expect(s.getByText("unless the buyer confirms first")).toBeVisible();
  });
});

test.describe("@WF-126 @T4-13 order lines", () => {
  test("@WF-126 @T4-13 table on wide widths, cards on narrow ones; totals and MOQ in text", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-lines");
    const table = s.getByRole("table", { name: "Items in ORD-24018" });
    const cards = s.getByRole("list", { name: "Items in ORD-24018" });
    const wrap = s.getByTestId("order-lines");
    const w = await wrap.evaluate((el) => el.getBoundingClientRect().width);
    if (w >= 672) {
      await expect(table).toBeVisible();
      await expect(cards).toBeHidden();
      await expect(table.getByRole("columnheader")).toHaveText([
        "Item",
        "Quantity",
        "Unit price",
        "Amount",
      ]);
      await expect(table.getByRole("rowheader", { name: "Total", exact: true })).toBeVisible();
      await expect(table.locator('[data-total="total"]')).toContainText("$16,560.00");
    } else {
      await expect(table).toBeHidden();
      await expect(cards).toBeVisible();
      await expect(s.locator('[data-view="cards"] [data-total="total"]')).toContainText(
        "$16,560.00",
      );
    }
    await expect(s.getByText("12,000 Pieces").filter({ visible: true }).first()).toBeVisible();
    await expect(s.getByText("$1.38").filter({ visible: true }).first()).toBeVisible();
    await expect(
      s.getByText("Per agreed incoterm").filter({ visible: true }).first(),
    ).toBeVisible();

    await setState(page, "#ds-lines", "Lines", "Editable draft");
    const warn = s.locator('[data-moq="warning"]:visible');
    await expect(warn).toContainText("Below MOQ (2,000 Pieces).");
    await expect(warn).toContainText("You can still place the order");
    const qty = s
      .getByRole("textbox", { name: "Quantity of Terry Bath Towel 500 GSM (Pieces)" })
      .locator("visible=true");
    await qty.fill("2,000");
    await expect(qty).toHaveValue("2,000");
    await s
      .getByRole("button", { name: "Remove Hand Towel 400 GSM" })
      .locator("visible=true")
      .click();
    await expect(s.getByTestId("lines-log")).toHaveText("Remove Hand Towel 400 GSM");

    await setState(page, "#ds-lines", "Lines", "BDT");
    await expect(s.getByText("BDT 16,560.00").filter({ visible: true }).first()).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});

test.describe("@WF-126 @T4-13 checkout", () => {
  test("@WF-126 @T4-13 3-step stepper, draft cards with MOQ notice, one orange action", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-checkout");
    if (isMobile(page))
      await expect(s.getByTestId("stepper-compact")).toHaveText(/Step 1 of 3.*Cart/);
    else await expect(s.locator('[aria-current="step"]')).toContainText("Cart");

    const cards = s.getByTestId("supplier-draft-card");
    await expect(cards).toHaveCount(2);
    await expect(cards.nth(0).getByRole("heading", { name: "Rupsha Jute Mills" })).toBeVisible();
    await expect(cards.nth(0)).toContainText("Verified Exporter");
    await expect(cards.nth(0)).toContainText("$7,250.00");
    await expect(cards.nth(1).getByTestId("draft-moq-notice")).toContainText(
      "1 item is below the supplier's minimum order quantity.",
    );
    await expect(cards.nth(1).getByRole("link", { name: "Move to RFQ" })).toHaveAttribute(
      "href",
      "#move-to-rfq",
    );
    for (const i of [0, 1]) await expect(cards.nth(i)).not.toContainText(/platform fee/i);
    await expectOrangeBudget(page, "#ds-checkout");

    await cards.nth(1).getByRole("button", { name: "Delete Draft" }).click();
    await expect(s.getByTestId("checkout-log")).toHaveText("Delete draft ORD-24032");

    const go = s.getByRole("button", { name: "Checkout", exact: true });
    await go.focus();
    await page.keyboard.press("Enter");
    await expect(s.getByRole("button", { name: "Continue to Payment" })).toBeVisible();
    if (isMobile(page)) {
      await expect(s.getByTestId("stepper-compact")).toHaveText(/Step 2 of 3.*Review & shipping/);
    } else {
      await expect(s.locator('[aria-current="step"]')).toContainText("Review & shipping");
      // A completed step is a button back to it.
      await s.getByRole("button", { name: "Go to step 1: Cart (completed)" }).click();
      await expect(s.locator('[aria-current="step"]')).toContainText("Cart");
      await expect(s.getByTestId("checkout-log")).toHaveText("Back to cart");
    }
    await expectNoAxeViolations(page, "#ds-checkout");
  });
});
