import { expect, test } from "@playwright/test";
import { isolateClient } from "../auth/helpers";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "./helpers";

// Own client IP per test (QA, M2 regression): the per-IP rate classes otherwise couple parallel tests.
test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

test.describe("@WF-089 public verification criteria", () => {
  test("@WF-089 levels and required documents come from VPOL-01; the page is read-only", async ({
    page,
  }) => {
    const api = await page.request.get("/api/v1/verification/criteria");
    expect(api.status()).toBe(200);
    const criteria = (await api.json()) as {
      levels: { level: string; requiredDocuments: { label: string }[] }[];
      draft: boolean;
    };
    await page.goto("/legal/verification-criteria");
    const root = page.getByTestId("verification-criteria");
    await expect(
      root.getByRole("heading", { level: 1, name: "Compliance Policy & Verification Criteria" }),
    ).toBeVisible();
    // SEO-17: draft until LEGAL_TEXT_APPROVED, in every environment (unset in test runs).
    expect(criteria.draft).toBe(true);
    await expect(root.getByTestId("draft-label")).toHaveText("DRAFT – not legal advice");
    await expect(root.getByTestId("legal-draft-banner")).toContainText("DRAFT – not approved");
    const levels = root.getByTestId("criteria-levels");
    await expect(levels.locator("[data-level]")).toHaveCount(criteria.levels.length + 1);
    for (const l of criteria.levels) {
      const card = levels.locator(`[data-level="${l.level}"]`);
      for (const d of l.requiredDocuments) await expect(card).toContainText(d.label);
    }
    await expect(levels.locator('[data-level="unverified"]')).toContainText("cannot quote");
    // BR-ADM-12: no editing on the public page.
    await expect(root.getByRole("button", { name: /Edit Policy/ })).toHaveCount(0);
    await expect(root.getByRole("link", { name: /Edit Policy|Flagging Rules/ })).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    // FAQ opens from the keyboard.
    const q = root.getByText("Which files can I upload?");
    await q.focus();
    await page.keyboard.press("Enter");
    await expect(root.getByText("PDF documents up to 20 MB")).toBeVisible();
    await expectNoAxeViolations(page);
  });
});
