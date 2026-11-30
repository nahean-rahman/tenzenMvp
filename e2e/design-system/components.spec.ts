import { expect, test } from "@playwright/test";
import { SG, expectNoAxeViolations, expectNoHorizontalOverflow } from "./helpers";

const URL = `${SG}/components`;

test.describe("@WF-126 component showcase", () => {
  test("@WF-126 shows buttons, inputs, selects, date picker and every status machine", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#wf-126");
    await expect(
      s.getByRole("heading", { name: "Buttons, inputs, selects and date pickers" }),
    ).toBeVisible();
    await expect(s.getByRole("button", { name: "Submit RFQ" })).toBeVisible();
    await expect(s.getByRole("button", { name: "Sending inquiry" })).toHaveAttribute(
      "aria-busy",
      "true",
    );
    // 12 status machines of spec 08.
    await expect(s.locator("#status-map div[data-domain]")).toHaveCount(12);
    await expect(
      s.locator('div[data-domain="order"]').getByText("Pending Supplier Acceptance"),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test("@WF-126 disabled-with-reason button stays focusable and explains why", async ({ page }) => {
    await page.goto(URL);
    const b = page.getByRole("button", { name: /Publish Listing/ });
    await expect(b).toHaveAttribute("aria-disabled", "true");
    // Retry: focus can land before hydration attaches the tooltip handlers.
    await expect(async () => {
      await b.blur();
      await b.focus();
      await expect(page.getByRole("tooltip")).toContainText(
        "Add at least one product before you publish.",
        { timeout: 1000 },
      );
    }).toPass();
    // Clicking does nothing and the button stays focusable (not natively disabled).
    await b.click({ force: true });
    await expect(b).toBeFocused();
    await expect(b).toHaveAttribute("aria-disabled", "true");
  });

  test("@WF-126 field errors appear on blur and are linked with aria-describedby", async ({
    page,
  }) => {
    await page.goto(URL);
    const email = page.getByLabel(/Work email/);
    await expect(email).not.toHaveAttribute("aria-invalid", "true");
    await email.focus();
    await email.blur();
    await expect(email).toHaveAttribute("aria-invalid", "true");
    const describedBy = await email.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    const errId = describedBy!.split(" ")[0]!;
    await expect(page.locator(`[id="${errId}"]`)).toHaveText(/Enter an email/);
    await email.fill("buyer@hamburg-home.example");
    await expect(email).not.toHaveAttribute("aria-invalid", "true");
  });

  test("@WF-126 select and combobox are keyboard operable", async ({ page }) => {
    await page.goto(URL);
    const select = page.getByRole("combobox", { name: "Incoterm" });
    await select.focus();
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("option", { name: "CIF Cost, Insurance and Freight" }),
    ).toBeVisible();
    await expect(page.getByRole("option", { name: /FOB/ })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("option", { name: /CIF/ })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(select).toContainText(/CIF/);
    // Radix returns focus to the trigger after the list closes; wait for it so the next field's focus is not stolen.
    await expect(page.getByRole("listbox")).toHaveCount(0);
    await expect(select).toBeFocused();

    const combo = page.getByRole("combobox", { name: "Destination country" });
    await combo.fill("ger");
    await expect(page.getByRole("option")).toHaveCount(1);
    await page.keyboard.press("Enter");
    await expect(combo).toHaveValue("Germany");
  });

  test("@WF-126 date picker shows the product date format", async ({ page }) => {
    await page.goto(URL);
    await expect(page.getByLabel("Required by")).toHaveValue("2026-12-12");
    await expect(page.locator("#wf-126").getByText("12 Dec 2026", { exact: true })).toBeVisible();
    await page.getByLabel("Required by").fill("2026-12-24");
    await expect(page.locator("#wf-126").getByText("24 Dec 2026", { exact: true })).toBeVisible();
  });

  test("@WF-126 tabs and pagination announce state", async ({ page }) => {
    await page.goto(URL);
    const tabs = page.getByRole("tablist", { name: "Supplier sections" });
    await tabs.getByRole("tab", { name: "Overview" }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(tabs.getByRole("tab", { name: "Products" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const nav = page.getByRole("navigation", { name: "Pagination" }).first();
    await expect(nav.getByRole("button", { name: "Page 3" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await nav.getByRole("button", { name: "Next page" }).click();
    await expect(nav.getByRole("button", { name: "Page 4" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  test("@WF-126 has no axe violations", async ({ page }) => {
    await page.goto(URL);
    await expectNoAxeViolations(page, "#wf-126");
  });
});
