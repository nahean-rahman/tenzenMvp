import { expect, test } from "@playwright/test";
import { isolateClient, db } from "../auth/helpers";
import { NEEDS_DB, REMOTE } from "../remote";
import {
  STATE_OWNERS,
  SUP1001,
  apiAddDocument,
  createSupplier,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  pdfFile,
  signIn,
  signInFresh,
} from "./helpers";

// Own client IP per test (QA, M2 regression): the per-IP rate classes otherwise couple parallel tests.
test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

test.describe("@WF-036 company profile (seed roles)", () => {
  test("@WF-036 viewers see the profile read-only", async ({ page }) => {
    await signIn(page, SUP1001.viewer);
    await page.goto("/supplier/company");
    const cp = page.getByTestId("company-profile");
    await expect(cp.getByRole("heading", { level: 1, name: "Company Profile" })).toBeVisible();
    await expect(cp.getByTestId("company-read-only")).toBeVisible();
    await expect(cp.getByTestId("company-save")).toHaveCount(0);
    await expect(cp.getByLabel("Trading name")).toBeDisabled();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });

  test("@WF-036 a Manager edits the profile but not the legal details", async ({ page }) => {
    await signIn(page, SUP1001.manager);
    await page.goto("/supplier/company");
    const cp = page.getByTestId("company-profile");
    await expect(cp.getByLabel("Trading name")).toBeEnabled();
    const licences = cp.getByTestId("company-licences");
    await expect(licences).toContainText("Only the company Owner can change legal details.");
    await expect(licences.getByLabel("Trade License number")).toBeDisabled();
    await expectNoAxeViolations(page);
  });

  test("@WF-036 legal details are locked while verification is in review", async ({ page }) => {
    await signIn(page, STATE_OWNERS.inReview);
    await page.goto("/supplier/company");
    const licences = page.getByTestId("company-licences");
    await expect(licences.getByTestId("company-legal-locked")).toBeVisible();
    await expect(licences.getByLabel("TIN / BIN")).toBeDisabled();
  });
});

test.describe("@WF-036 company profile editing", () => {
  test.skip(REMOTE, NEEDS_DB);

  test("@WF-036 the Owner saves changes (SUP-02), sees validation and the stale-version banner", async ({
    page,
  }) => {
    const s = await createSupplier({ tag: "cp-owner" });
    await signInFresh(page, s.owner.email);
    await page.goto("/supplier/company");
    const cp = page.getByTestId("company-profile");
    await expect(cp.getByLabel("Trading name")).toHaveValue(s.companyName);

    // Validation.
    await cp.getByLabel("Monthly capacity").fill("lots");
    await cp.getByTestId("company-save").click();
    await expect(page.getByTestId("error-summary")).toContainText("Monthly capacity");
    await expect(cp.getByText("Enter the monthly capacity as a whole number.")).toBeVisible();
    await cp.getByLabel("Monthly capacity").fill("60000");
    await cp.getByRole("combobox", { name: "Capacity unit" }).click();
    await page.getByRole("option", { name: "Pieces", exact: true }).click();
    await cp.getByLabel("Trading name").fill("Meghna Test Renamed (fictional)");
    await cp.getByLabel("About").fill("Woven fabrics for EU retailers (fictional).");
    await cp.getByTestId("company-save").click();
    await expect(page.getByText("Company profile saved")).toBeVisible();
    const saved = await db.supplierCompany.findUniqueOrThrow({ where: { id: s.companyId } });
    expect(saved.brandName).toBe("Meghna Test Renamed (fictional)");
    expect(saved.monthlyCapacity).toBe(60000);
    expect(saved.capacityUnit).toBe("pieces");
    await page.reload();
    await expect(page.getByLabel("Trading name")).toHaveValue("Meghna Test Renamed (fictional)");

    // Someone else saved meanwhile.
    await db.supplierCompany.update({
      where: { id: s.companyId },
      data: { version: { increment: 1 } },
    });
    await page.getByLabel("Trading name").fill("Meghna Stale Edit (fictional)");
    await page.getByTestId("company-save").click();
    const conflict = page.locator("[data-conflict]");
    await expect(conflict).toContainText("Someone else changed this company profile");
    await expect(conflict).toBeFocused();
    await expectNoAxeViolations(page);
    await conflict.getByRole("button", { name: "Reload Latest Version" }).click();
    await expect(conflict).toHaveCount(0);
    await expect(page.getByLabel("Trading name")).toHaveValue("Meghna Test Renamed (fictional)");

    // Submit profile for review (VER-05) from the profile. FF_VERIFICATION_SUBMIT_CHECK (B-49 (a) approved,
    // BR-VER-19): the level's documents must be uploaded first; the panel names what is missing.
    const submit = page.getByTestId("company-submit-review");
    await expect(submit).toBeVisible();
    await submit.getByTestId("verification-submit").click();
    await expect(submit.getByRole("listitem")).toHaveText([
      "Upload the Trade License.",
      "Upload the TIN / BIN certificate.",
      "Upload the Ownership proof.",
      "Upload the Factory evidence (photos or lease).",
    ]);
    expect((await db.verificationCase.findUniqueOrThrow({ where: { id: s.caseId } })).status).toBe(
      "not_started",
    );
    for (const kind of ["trade_license", "tin_bin", "ownership", "factory_evidence"])
      await apiAddDocument(page, kind, pdfFile(`${kind}.pdf`));
    await submit.getByTestId("verification-submit").click();
    await expect(page.getByTestId("company-submit-review")).toHaveCount(0);
    expect((await db.verificationCase.findUniqueOrThrow({ where: { id: s.caseId } })).status).toBe(
      "submitted",
    );
  });

  test("@WF-036 the Owner changes a licence number (legal field) and a Sales member can't save at all", async ({
    page,
    browser,
  }) => {
    const s = await createSupplier({ tag: "cp-legal", members: ["sales"] });
    await signInFresh(page, s.owner.email);
    await page.goto("/supplier/company");
    const licences = page.getByTestId("company-licences");
    await licences.getByLabel("Trade License number").fill("TRAD/DNCC/2026/0042");
    await page.getByTestId("company-save").click();
    await expect(page.getByText("Company profile saved")).toBeVisible();
    const doc = await db.document.findFirstOrThrow({
      where: { ownerId: s.companyId, kind: "trade_license", deletedAt: null },
    });
    expect(doc.number).toBe("TRAD/DNCC/2026/0042");

    const ctx = await browser.newContext({ viewport: page.viewportSize()! });
    const sales = await ctx.newPage();
    await signInFresh(sales, s.members.sales!.email);
    await sales.goto("/supplier/company");
    await expect(sales.getByTestId("company-read-only")).toBeVisible();
    const origin = new URL(sales.url()).origin;
    const api = await sales.request.patch("/api/v1/supplier/company", {
      headers: { origin },
      data: { version: 1, brandName: "Not allowed" },
    });
    expect(api.status()).toBe(403);
    await ctx.close();
  });
});
