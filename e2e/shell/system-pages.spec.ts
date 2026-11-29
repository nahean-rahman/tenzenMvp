import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoHorizontalOverflow, hydrated } from "./helpers";

test.describe("@WF-116 footer", () => {
  test("@WF-116 spec 03 columns, trust badges, contact placeholder, current year and registration", async ({
    page,
  }) => {
    await page.goto("/");
    await hydrated(page);
    const footer = page.getByTestId("site-footer");
    await expect(footer.getByRole("navigation")).toHaveCount(5);
    for (const col of ["Marketplace", "For Suppliers", "Company", "Support", "Policies"]) {
      await expect(footer.getByRole("navigation", { name: col })).toBeVisible();
    }
    await expect(footer.getByRole("link", { name: "Post an RFQ" })).toHaveAttribute(
      "href",
      "/rfq/new",
    );
    await expect(footer.getByRole("link", { name: "Terms" })).toHaveAttribute(
      "href",
      "/legal/terms",
    );
    await expect(page.getByTestId("trust-badges").getByRole("listitem")).toHaveCount(4);
    // D-18: labelled placeholder, never invented contact details.
    await expect(page.getByTestId("footer-contact")).toContainText(
      "Contact details pending confirmation",
    );
    // D-23: computed year.
    const year = new Date().getFullYear();
    await expect(page.getByTestId("footer-copyright")).toHaveText(
      `© ${year} Tenzen.shop. All rights reserved.`,
    );
    await expect(footer).toContainText("Registered in Bangladesh & United States");
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page, "[data-testid=site-footer]");
  });
});

test.describe("@WF-122 not found", () => {
  test("@WF-122 unknown routes return 404 with a way home", async ({ page }) => {
    const res = await page.goto("/this-page-does-not-exist-zz9");
    expect(res?.status()).toBe(404);
    await hydrated(page);
    const box = page.getByTestId("not-found");
    await expect(box.getByRole("heading", { level: 1 })).toHaveText("We couldn't find that page");
    await expect(page.getByTestId("marketplace-header")).toBeVisible();
    await expect(page.getByTestId("site-footer")).toBeVisible();
    await expect(box.getByRole("link", { name: "Browse Products" })).toBeVisible();
    await expect(box.getByRole("link", { name: "Contact Support" })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
    await box.getByRole("link", { name: "Go to Homepage" }).click();
    await expect(page).toHaveURL(/\/$/);
  });
});

test.describe("@WF-123 server error", () => {
  test("@WF-123 a failing route shows the 500 page with a reference, Try Again and Contact Support", async ({
    page,
  }) => {
    // The forced-error route exists only when APP_ENV is test or development (local runs).
    test.skip(!!process.env.PLAYWRIGHT_BASE_URL, "Forced-error route is local-only");
    const res = await page.goto("/__test/error");
    expect(res?.status()).toBe(500);
    const box = page.getByTestId("server-error");
    await expect(box.getByRole("heading", { level: 1 })).toHaveText(
      "Something went wrong on our side",
    );
    await expect(box).toContainText("Your data is safe.");
    // The reference is the server-side error digest (also in the server log); no stack trace is shown.
    await expect(page.getByTestId("error-ref")).toHaveText(/\S+/);
    await expect(page.locator("body")).not.toContainText("Forced error for the WF-123");
    await expect(box.getByRole("button", { name: "Try Again" })).toBeVisible();
    await expect(box.getByRole("link", { name: "Contact Support" })).toHaveAttribute(
      "href",
      "/help",
    );
    await expect(page.getByTestId("site-footer")).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });
});

test.describe("@WF-124 maintenance", () => {
  test("@WF-124 /maintenance and the banner reflect CFG-01 maintenance", async ({
    page,
    request,
  }) => {
    const cfg = (await (await request.get("/api/v1/config")).json()) as {
      maintenance: { enabled: boolean };
    };
    const res = await page.goto("/maintenance");
    expect(res?.status()).toBe(200);
    const state = page.getByTestId("maintenance-state");
    if (cfg.maintenance.enabled) {
      await expect(state).toHaveAttribute("data-state", "on");
      await expect(state).toHaveText("Scheduled maintenance");
      await expect(page.getByTestId("maintenance-page")).toContainText(
        "Orders, RFQs and messages are safe",
      );
      await expect(page.getByRole("link", { name: "Check Again" })).toBeVisible();
    } else {
      await expect(state).toHaveAttribute("data-state", "off");
      await expect(state).toHaveText("Tenzen.shop is running normally");
      await expect(page.getByRole("link", { name: "Go to Homepage" })).toHaveAttribute("href", "/");
    }
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
    await page.goto("/");
    await expect(page.getByTestId("maintenance-banner")).toHaveCount(
      cfg.maintenance.enabled ? 1 : 0,
    );
  });
});
