import { expect, test, type Page } from "@playwright/test";
import { isolateClient, createUser, db, ready, uniqueEmail } from "../auth/helpers";
import { NEEDS_DB, REMOTE } from "../remote";
import {
  SUP1001,
  SUPPLIER_OWNER,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  pdfFile,
  signIn,
  signInFresh,
  uploadFactoryEvidence,
  uploadInChecklist,
} from "./helpers";

async function pick(
  page: Page,
  scope: ReturnType<Page["getByTestId"]>,
  field: string,
  option: string,
) {
  await scope.getByRole("combobox", { name: field }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

/** Fills the required Step 1 fields. */
async function fillCompany(page: Page, legalName: string) {
  const card = page.getByTestId("registration-card");
  await card.getByLabel("Legal company name").fill(legalName);
  await card.getByLabel("Trading name").fill("Meghna Test Jute (fictional)");
  await pick(page, card, "Business type", "Manufacturer & Exporter");
  await card.getByRole("combobox", { name: "Primary category" }).click();
  await page.getByRole("option").first().click();
  await pick(page, card, "Division", "Khulna");
  await card.getByLabel("District").fill("Khulna");
  await card.getByLabel("Postcode").fill("9204");
  await card.getByLabel("Mobile number").fill("+880 1711 223344");
}

// Own client IP per test (QA, M2 regression): the per-IP rate classes otherwise couple parallel tests.
test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

test.describe("@WF-031 @WF-032 @WF-033 supplier registration journey", () => {
  test.skip(REMOTE, NEEDS_DB);

  test("@WF-031 @WF-032 @WF-033 register in three steps, upload documents and submit for verification", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const u = await createUser({ tag: "supreg", name: "Arif Test (fictional)" });
    await signInFresh(page, u.email);
    await page.goto("/onboarding/supplier");
    await ready(page);
    const card = page.getByTestId("registration-card");
    await expect(
      page.getByRole("heading", { level: 1, name: "Register as a Supplier" }),
    ).toBeVisible();
    await expect(card.getByTestId("registration-step")).toHaveAttribute("data-step", "company");
    await expect(page.getByRole("progressbar", { name: "Registration progress" })).toHaveAttribute(
      "aria-valuenow",
      "0",
    );
    // Prefilled from the account.
    await expect(card.getByLabel("Contact person")).toHaveValue("Arif Test (fictional)");
    await expect(card.getByLabel("Business email")).toHaveValue(u.email);
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    // WF-031 validation: errors never blame the user, the summary lists the fields, focus moves to the first.
    await card.getByTestId("registration-continue").click();
    const summary = page.getByTestId("error-summary");
    await expect(summary).toBeVisible();
    // In the form's order (UX-28): Legal company name is the first field, Business type comes after it.
    await expect(summary.getByTestId("error-summary-item")).toContainText([
      "Legal company name",
      "Business type",
      "Primary category",
      "Division",
      "District",
      "Mobile number",
    ]);
    await expect(card.getByLabel("Legal company name")).toBeFocused();
    await card.getByLabel("Mobile number").fill("+49 40 3009 1122");
    await card.getByLabel("Mobile number").blur();
    await expect(
      card.getByText("Use a Bangladeshi mobile number starting with +880."),
    ).toBeVisible();
    await expectNoAxeViolations(page);

    const legalName = `Meghna Test Jute Mills ${Date.now()} Ltd. (fictional)`;
    await fillCompany(page, legalName);
    await card.getByLabel("Company description").fill("Hessian fabric and jute bags (fictional).");
    await card.getByTestId("registration-continue").click();

    // WF-032 Step 2.
    await expect(card.getByTestId("registration-step")).toHaveAttribute("data-step", "legal_bank");
    await expect(card.getByTestId("registration-step")).toBeFocused();
    const company = await db.supplierCompany.findFirstOrThrow({ where: { legalName } });
    expect(company.onboardingStep).toBe(1);
    expect(company.about).toBe("Hessian fabric and jute bags (fictional).");
    expect(company.contactPhone).toBe("+8801711223344");
    await card.getByTestId("registration-continue").click();
    await expect(card.getByText("Enter the Trade License number.")).toBeVisible();
    await expect(card.getByText("Enter the TIN or BIN.")).toBeVisible();
    await card.getByLabel("Trade License number").fill("KCC-TRAD-2024-118823");
    await card.getByLabel("Trade License expiry").fill("2030-06-30");
    await card.getByRole("textbox", { name: "TIN / BIN" }).fill("5482 1190 3375");
    // Bank is optional, but once started every required bank field is checked (D-25 J4).
    await card.getByLabel("Account name", { exact: true }).fill(legalName);
    await card.getByTestId("registration-continue").click();
    await expect(card.getByText("Enter the account number.")).toBeVisible();
    await card.getByLabel("Bank", { exact: true }).fill("Trust Bank PLC");
    await card.getByLabel("Branch", { exact: true }).fill("Khulna Main");
    await card.getByLabel("Account number").fill("0012 3456 7890 4417");
    await card.getByLabel("SWIFT code").fill("TTBLBDDH");

    const tl = await uploadInChecklist(
      page,
      "registration-legal-documents",
      "trade_license",
      pdfFile(),
    );
    await expect(tl).toHaveAttribute("data-status", "pending_review");
    const tin = await uploadInChecklist(
      page,
      "registration-legal-documents",
      "tin_bin",
      pdfFile("tin.pdf"),
    );
    await expect(tin).toHaveAttribute("data-status", "pending_review");
    // Client-side file rules (D-25 J5): a .txt file is refused before upload.
    const own = page
      .getByTestId("registration-legal-documents")
      .locator('li[data-doc="ownership"]');
    await own.getByRole("button", { name: "Upload Ownership proof" }).click();
    await own.locator('input[type="file"]').setInputFiles({
      name: "notes.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("not a document"),
    });
    await expect(own).toContainText("Unsupported type");
    // …and the real ownership proof is uploaded: Submit for review needs every document of the requested level
    // (FF_VERIFICATION_SUBMIT_CHECK, B-49 (a) approved).
    // (The upload panel is still open after the refused file.)
    await own.locator('input[type="file"]').setInputFiles(pdfFile("ownership.pdf"));
    await expect(own).toHaveAttribute("data-status", "pending_review");
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
    await card.getByTestId("registration-continue").click();

    // WF-033 Step 3.
    await expect(card.getByTestId("registration-step")).toHaveAttribute(
      "data-step",
      "factory_team",
    );
    const bank = await db.supplierBankAccount.findFirstOrThrow({
      where: { supplierId: company.id },
    });
    expect(bank.last4).toBe("4417");
    expect(bank.accountNumberEnc).not.toContain("4417"); // stored encrypted
    const tlDoc = await db.document.findFirstOrThrow({
      where: {
        ownerId: company.id,
        kind: "trade_license",
        deletedAt: null,
        fileObjectId: { not: null },
      },
    });
    expect(tlDoc.number).toBe("KCC-TRAD-2024-118823");

    await card.getByLabel("Floor area (sq ft)").fill("85,000");
    await card.getByLabel("Monthly capacity").fill("60000");
    await card.getByTestId("registration-submit").click();
    await expect(card.getByText("Choose the unit for the monthly capacity.")).toBeVisible();
    await pick(page, card, "Capacity unit", "Pieces");
    await card.getByLabel("Certifications held").fill("ISO 9001:2015, OEKO-TEX Standard 100");
    await uploadFactoryEvidence(page);

    // Team invite (TEAM-02).
    const team = page.getByTestId("team-panel");
    await expect(team).toContainText(u.email);
    await team.getByTestId("team-add").click();
    const colleague = uniqueEmail("supreg-sales");
    await team.getByLabel("Colleague's email").fill(colleague);
    await team.getByTestId("team-invite-send").click();
    await expect(team).toContainText(colleague);
    await expect(team.getByText("Invitation Pending")).toBeVisible();

    // Terms are required.
    await card.getByTestId("registration-submit").click();
    await expect(card.getByText("Accept the Supplier Terms to continue.")).toBeVisible();
    await expect(page.getByTestId("error-summary")).toContainText("Terms and consents");
    await expectNoAxeViolations(page);
    await card.getByRole("checkbox", { name: /Supplier Terms/ }).click();
    await card.getByRole("checkbox", { name: /Prohibited Items/ }).click();
    await card.getByRole("checkbox", { name: /Privacy Policy/ }).click();
    await expect(page.getByRole("radio", { name: "Verified", exact: true })).toBeChecked();
    await card.getByTestId("registration-submit").click();

    const done = page.getByTestId("registration-done");
    await expect(
      done.getByRole("heading", { name: "Welcome, Meghna Test Jute (fictional)" }),
    ).toBeFocused();
    await expect(done.getByTestId("registration-case-status")).toHaveText("Submitted for review");
    await expectNoAxeViolations(page);
    const after = await db.supplierCompany.findUniqueOrThrow({ where: { id: company.id } });
    expect(after.onboardingCompletedAt).not.toBeNull();
    expect(after.certifications).toEqual(["ISO 9001:2015", "OEKO-TEX Standard 100"]);
    expect(after.monthlyCapacity).toBe(60000);
    const vcase = await db.verificationCase.findFirstOrThrow({ where: { supplierId: company.id } });
    expect(vcase.status).toBe("submitted");
    expect(vcase.levelRequested).toBe("verified");
    expect(await db.supplierConsent.count({ where: { supplierId: company.id } })).toBe(3);
    expect(
      await db.teamInvite.count({ where: { supplierCompanyId: company.id, email: colleague } }),
    ).toBe(1);

    await done.getByTestId("registration-go-verification").click();
    await expect(page).toHaveURL(/\/supplier\/verification$/);
    await expect(page.getByTestId("verification-case-status")).toHaveText("Submitted");
  });

  test("@WF-031 @WF-032 Save & Exit keeps progress, resumes at the next step, and a stale save shows the conflict banner", async ({
    page,
  }) => {
    const u = await createUser({ tag: "supresume" });
    await signInFresh(page, u.email);
    await page.goto("/onboarding/supplier");
    await ready(page);
    const legalName = `Padma Test Leather ${Date.now()} Ltd. (fictional)`;
    await fillCompany(page, legalName);
    await page.getByTestId("registration-save-exit").click();
    await expect(page).toHaveURL(/\/supplier$/);
    const dash = page.getByTestId("supplier-dashboard");
    await expect(
      dash.getByRole("status").filter({ hasText: "Finish your registration" }),
    ).toBeVisible();
    await dash.getByTestId("dashboard-finish-registration").click();

    await expect(page).toHaveURL(/\/onboarding\/supplier$/);
    await ready(page);
    const card = page.getByTestId("registration-card");
    await expect(card.getByTestId("registration-step")).toHaveAttribute("data-step", "legal_bank");
    await expect(page.getByRole("progressbar", { name: "Registration progress" })).toHaveAttribute(
      "aria-valuenow",
      "1",
    );

    // Someone else saved meanwhile (ADR-005): 409 stale_version → conflict banner, focus, reload.
    const company = await db.supplierCompany.findFirstOrThrow({ where: { legalName } });
    await db.supplierCompany.update({
      where: { id: company.id },
      data: { version: { increment: 1 } },
    });
    await card.getByLabel("Trade License number").fill("KCC-TRAD-2025-000111");
    await card.getByRole("textbox", { name: "TIN / BIN" }).fill("1234 5678 9012");
    await card.getByTestId("registration-continue").click();
    const conflict = page.locator("[data-conflict]");
    await expect(conflict).toContainText("Someone else changed this registration");
    await expect(conflict).toBeFocused();
    await expectNoAxeViolations(page);
    await conflict.getByRole("button", { name: "Reload Latest Version" }).click();
    await expect(conflict).toHaveCount(0);
    await expect(card.getByLabel("Trade License number")).toHaveValue("");
    await card.getByLabel("Trade License number").fill("KCC-TRAD-2025-000111");
    await card.getByRole("textbox", { name: "TIN / BIN" }).fill("1234 5678 9012");
    await card.getByTestId("registration-continue").click();
    await expect(card.getByTestId("registration-step")).toHaveAttribute(
      "data-step",
      "factory_team",
    );

    // Back keeps the saved values.
    await card.getByTestId("registration-back").click();
    await expect(card.getByLabel("Trade License number")).toHaveValue("KCC-TRAD-2025-000111");
  });

  test("@WF-031 @WF-032 a company verified mid-registration: a legal name change is held for re-verification (notice) and the next step still saves", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const u = await createUser({ tag: "supheld" });
    await signInFresh(page, u.email);
    await page.goto("/onboarding/supplier");
    await ready(page);
    const card = page.getByTestId("registration-card");
    const legalName = `Rupsha Test Jute ${Date.now()} Ltd. (fictional)`;
    await fillCompany(page, legalName);
    await card.getByTestId("registration-continue").click();
    await expect(card.getByTestId("registration-step")).toHaveAttribute("data-step", "legal_bank");
    await card.getByLabel("Trade License number").fill("KCC-TRAD-2025-000222");
    await card.getByRole("textbox", { name: "TIN / BIN" }).fill("2234 5678 9012");
    await card.getByTestId("registration-continue").click();
    await expect(card.getByTestId("registration-step")).toHaveAttribute(
      "data-step",
      "factory_team",
    );

    // Staff set the level before registration finished (ASUP-05): legal changes are now held (BR-VER-08).
    const company = await db.supplierCompany.findFirstOrThrow({ where: { legalName } });
    await db.supplierCompany.update({
      where: { id: company.id },
      data: { verificationLevel: "verified" },
    });

    await card.getByTestId("registration-back").click();
    await expect(card.getByTestId("registration-step")).toHaveAttribute("data-step", "legal_bank");
    await card.getByTestId("registration-back").click();
    await expect(card.getByTestId("registration-step")).toHaveAttribute("data-step", "company");
    await expect(page.getByTestId("registration-held-notice")).toHaveCount(0);
    await card.getByLabel("Legal company name").fill(`${legalName} Renamed`);
    await card.getByTestId("registration-continue").click();
    await expect(card.getByTestId("registration-step")).toHaveAttribute("data-step", "legal_bank");
    await expect(page.getByTestId("registration-held-notice")).toHaveText(
      "Legal detail changes were sent for re-verification. Your badge stays until the review completes.",
    );
    await expectNoAxeViolations(page);

    // Review M1 NF-8: with the re-review open, unchanged legal details still save and the registration moves on.
    await card.getByTestId("registration-continue").click();
    await expect(card.getByTestId("registration-step")).toHaveAttribute(
      "data-step",
      "factory_team",
    );
    await expect(page.getByTestId("registration-error")).toHaveCount(0);
    const after = await db.supplierCompany.findUniqueOrThrow({ where: { id: company.id } });
    expect(after.legalName).toBe(legalName);
    const vcase = await db.verificationCase.findFirstOrThrow({
      where: { supplierId: company.id },
      orderBy: { createdAt: "desc" },
    });
    expect(vcase.status).toBe("in_review");
  });

  test("@WF-031 server errors keep the form and show a reference", async ({ page }) => {
    const u = await createUser({ tag: "supreg500" });
    await signInFresh(page, u.email);
    await page.goto("/onboarding/supplier");
    await ready(page);
    await fillCompany(page, "Error Test Ltd. (fictional)");
    await page.route("**/api/v1/onboarding/supplier", (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({
          error: { code: "INTERNAL_ERROR", message: "x", requestId: "req-e2e-500" },
        }),
      }),
    );
    await page.getByTestId("registration-continue").click();
    const err = page.getByTestId("registration-error");
    await expect(err).toContainText("Something went wrong on our side");
    await expect(err).toContainText("req-e2e-500");
    await expect(page.getByLabel("Legal company name")).toHaveValue("Error Test Ltd. (fictional)");
  });
});

test.describe("@WF-031 registration access", () => {
  test("@WF-031 signed-out visitors are sent to sign-in and back", async ({ page }) => {
    await page.goto("/onboarding/supplier");
    await expect(page).toHaveURL(/\/auth\/sign-in\?next=%2Fonboarding%2Fsupplier/);
  });

  test("@WF-031 a supplier team member who is not the Owner can't open the registration", async ({
    page,
  }) => {
    await signIn(page, SUP1001.manager);
    await page.goto("/onboarding/supplier");
    const denied = page.getByTestId("permission-denied");
    await expect(
      denied.getByRole("heading", { level: 1, name: "You don't have access" }),
    ).toBeVisible();
    await expect(denied).toContainText(
      "Only the company Owner can complete the supplier registration.",
    );
    await expect(denied.getByRole("link", { name: "Go to Supplier Dashboard" })).toHaveAttribute(
      "href",
      "/supplier",
    );
    await expectNoAxeViolations(page);
  });

  test("@WF-031 an Owner whose registration is finished goes to the Verification Center", async ({
    page,
  }) => {
    await signIn(page, SUPPLIER_OWNER);
    await page.goto("/onboarding/supplier");
    await expect(page).toHaveURL(/\/supplier\/verification$/);
    await expect(page.getByTestId("verification-center")).toBeVisible();
  });
});
