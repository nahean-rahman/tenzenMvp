// BR-ADM-09 (B-41 default): licence / registration numbers are 3–50 characters of letters, digits, spaces, / and -.
// The rule is enforced in the forms only (WF-032 registration Step 2, WF-036 Company Profile); the API (SONB-03,
// SUP-02) accepts any 1–60 character string, which is reported as a defect rather than asserted here.
import { expect, test } from "@playwright/test";
import { isolateClient, ready } from "../auth/helpers";
import { NEEDS_DB, REMOTE } from "../remote";
import { createSupplier, db, expectNoHorizontalOverflow, signInFresh } from "./helpers";

const FORMAT_ERROR = "Use 3 to 50 letters, digits, spaces, / or -.";
const FIFTY = "TRAD/DNCC-2026 ".padEnd(50, "9");

// Own client IP per test (QA, M2 regression): the per-IP rate classes otherwise couple parallel tests.
test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

test.describe("@WF-036 @WF-032 licence number format (BR-ADM-09)", () => {
  test.skip(REMOTE, NEEDS_DB);

  test("@WF-036 the Owner can't save a licence number that is too short, too long or has other characters", async ({
    page,
  }) => {
    const s = await createSupplier({ tag: "cp-licfmt" });
    await signInFresh(page, s.owner.email);
    await page.goto("/supplier/company");
    const licences = page.getByTestId("company-licences");
    const tl = licences.getByLabel("Trade License number");
    await expect(tl).toBeEditable();
    const erc = licences.getByLabel("ERC number");

    for (const bad of ["AB", "TL#2026_0042", `${FIFTY}0`]) {
      await tl.fill(bad);
      await page.getByTestId("company-save").click();
      await expect(licences.getByText(FORMAT_ERROR)).toBeVisible();
      await expect(page.getByText("Company profile saved")).toHaveCount(0);
    }
    await tl.fill("TRAD/DNCC/2026/0042");
    await erc.fill("ERC.2026.118");
    await page.getByTestId("company-save").click();
    await expect(licences.getByText(FORMAT_ERROR)).toBeVisible();
    await expect(page.getByText("Company profile saved")).toHaveCount(0);
    expect(
      await db.document.count({
        where: { ownerId: s.companyId, kind: { in: ["trade_license", "erc"] }, deletedAt: null },
      }),
    ).toBe(0);
    await expectNoHorizontalOverflow(page);

    // Boundaries: 3 and 50 characters of the allowed set are accepted and stored.
    await tl.fill(FIFTY);
    await erc.fill("E-1");
    await page.getByTestId("company-save").click();
    await expect(page.getByText("Company profile saved")).toBeVisible();
    await expect(licences.getByText(FORMAT_ERROR)).toHaveCount(0);
    const docs = await db.document.findMany({
      where: { ownerId: s.companyId, kind: { in: ["trade_license", "erc"] }, deletedAt: null },
      select: { kind: true, number: true },
    });
    expect(Object.fromEntries(docs.map((d) => [d.kind, d.number]))).toEqual({
      trade_license: FIFTY,
      erc: "E-1",
    });
  });

  test("@WF-032 registration Step 2 refuses a malformed Trade License or registration number", async ({
    page,
  }) => {
    const s = await createSupplier({ tag: "reg-licfmt", registered: false });
    await signInFresh(page, s.owner.email);
    await page.goto("/onboarding/supplier");
    await ready(page);
    const card = page.getByTestId("registration-card");
    await expect(card.getByTestId("registration-step")).toHaveAttribute("data-step", "legal_bank");
    await card.getByRole("textbox", { name: "TIN / BIN" }).fill("5482 1190 3375");
    await card.getByLabel("Trade License expiry").fill("2030-06-30");

    await card.getByLabel("Trade License number").fill("K1");
    await card.getByLabel("Company registration number").fill("C-1234#5");
    await card.getByTestId("registration-continue").click();
    await expect(card.getByText(FORMAT_ERROR)).toHaveCount(2);
    await expect(card.getByTestId("registration-step")).toHaveAttribute("data-step", "legal_bank");
    expect(
      (await db.supplierCompany.findUniqueOrThrow({ where: { id: s.companyId } })).onboardingStep,
    ).toBe(1);
    await expectNoHorizontalOverflow(page);
  });
});
