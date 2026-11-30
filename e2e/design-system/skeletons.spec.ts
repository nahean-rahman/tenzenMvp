import { expect, test } from "@playwright/test";
import { SG, expectNoAxeViolations, expectNoHorizontalOverflow } from "./helpers";

test.describe("@WF-128 skeletons and loading library", () => {
  test("@WF-128 renders every skeleton pattern as an announced loading region", async ({
    page,
  }) => {
    await page.goto(`${SG}/skeletons`);
    await expect(
      page.getByRole("heading", { level: 1, name: "Skeletons and Loading" }),
    ).toBeVisible();
    for (const [id, label] of [
      ["wf-128-table", "Loading orders"],
      ["wf-128-product", "Loading products"],
      ["wf-128-thread", "Loading messages"],
      ["wf-128-detail", "Loading order details"],
    ] as const) {
      const region = page.locator(`#${id}`).getByRole("status");
      await expect(region).toHaveAttribute("aria-busy", "true");
      await expect(region).toContainText(label);
    }
    // Decorative blocks are hidden from assistive tech.
    expect(
      await page.locator("#wf-128-table .tz-skeleton").first().getAttribute("aria-hidden"),
    ).toBe("true");
    expect(await page.locator(".tz-skeleton").count()).toBeGreaterThan(20);
    await expect(
      page.locator("#wf-128-spinners").getByRole("button", { name: /Submitting/ }),
    ).toHaveAttribute("aria-busy", "true");
    await expectNoHorizontalOverflow(page);
  });

  test("@WF-128 has no axe violations", async ({ page }) => {
    await page.goto(`${SG}/skeletons`);
    await expectNoAxeViolations(page);
  });
});
