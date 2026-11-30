import { expect, test } from "@playwright/test";
import { SG, expectNoAxeViolations, expectNoHorizontalOverflow } from "./helpers";

test.describe("@WF-125 design tokens style guide", () => {
  test("@WF-125 renders colours, type scale, spacing, radius, shadows and motion from the generated tokens", async ({
    page,
  }) => {
    await page.goto(SG);
    await expect(
      page.getByRole("heading", { level: 1, name: "Design Tokens and Style Guide" }),
    ).toBeVisible();
    for (const h of [
      "Colour",
      "Status badges",
      "Typography",
      "Spacing (4px base)",
      "Radius",
      "Shadows and focus",
      "Motion",
    ]) {
      await expect(page.getByRole("heading", { level: 2, name: h })).toBeVisible();
    }
    // tokens.json values and the D-16 additions are present with the exact hex.
    await expect(page.locator('[data-token="brand-orange"]')).toContainText("#ee6c29");
    await expect(page.locator('[data-token="error"]')).toContainText("#d93a3a");
    await expect(page.locator('[data-token="error-strong"]')).toContainText("#a12424");
    await expect(page.locator('[data-token="slate-teal-700"]')).toContainText("#4a6f7a");
    await expect(page.locator('[data-token="slate-teal-700"]')).toContainText("Added by D-16");
    await expect(page.getByText("duration-slow")).toBeVisible();
    await expect(page.getByText("cubic-bezier(0.2, 0.8, 0.2, 1)")).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test("@WF-125 the theme applies tokens: CSS variables, display font and self-hosted fonts", async ({
    page,
  }) => {
    await page.goto(SG);
    const vars = await page.evaluate(() => {
      const cs = getComputedStyle(document.documentElement);
      return {
        orange: cs.getPropertyValue("--color-brand-orange").trim(),
        ink: cs.getPropertyValue("--ink").trim(),
      };
    });
    expect(vars).toEqual({ orange: "#ee6c29", ink: "#282b2b" });
    const h1Font = await page
      .getByRole("heading", { level: 1 })
      .evaluate((el) => getComputedStyle(el).fontFamily);
    expect(h1Font).toContain("Plus Jakarta Sans");
    const bodyFont = await page.locator("body").evaluate((el) => getComputedStyle(el).fontFamily);
    expect(bodyFont).toContain("Inter");
    await page.evaluate(() => document.fonts.ready);
    const loaded = await page.evaluate(() =>
      [...document.fonts]
        .filter((f) => f.status === "loaded")
        .map((f) => f.family.replace(/"/g, "")),
    );
    expect(loaded).toContain("Plus Jakarta Sans");
  });

  test("@WF-125 has no axe violations", async ({ page }) => {
    await page.goto(SG);
    await expectNoAxeViolations(page);
  });
});
