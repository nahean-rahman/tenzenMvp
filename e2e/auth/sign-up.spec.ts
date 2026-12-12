import { expect, test } from "@playwright/test";
import { REMOTE, NEEDS_DB } from "../remote";
import {
  TEST_PASSWORD,
  db,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  isolateClient,
  latestOtp,
  ready,
  uniqueEmail,
} from "./helpers";

test.describe("@WF-132 sign up and buyer onboarding", () => {
  test.beforeEach(async ({ page }) => {
    await isolateClient(page);
  });

  test("@WF-132 buyer signs up, verifies the email code, sets up the company and lands on /buyer", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const email = uniqueEmail("signup");
    await page.goto("/auth/sign-up?type=buyer");
    await ready(page);
    await expect(
      page.getByRole("heading", { level: 1, name: "Create a Buyer Account" }),
    ).toBeVisible();
    await expect(page.getByRole("radio", { name: "Buyer" })).toBeChecked();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    // Blur-first validation.
    const card = page.getByTestId("sign-up-card");
    await card.getByLabel("Work email").fill("emma@hamburghome");
    await card.getByLabel("Work email").blur();
    await expect(card.getByText("Enter an email address like name@company.com.")).toBeVisible();
    await card.getByRole("textbox", { name: "Password", exact: true }).fill("short");
    await card.getByRole("textbox", { name: "Password", exact: true }).blur();
    await expect(card.getByText(/Use at least \d+ characters\./)).toBeVisible();
    await card.getByRole("button", { name: "Create Buyer Account" }).click();
    await expect(card.getByTestId("terms-error")).toBeVisible();
    // Spec 10 §1: an error summary at the top names every field still to fix; each entry focuses its field.
    const summary = card.getByTestId("error-summary");
    await expect(summary.getByTestId("error-summary-item")).toHaveText([
      "Full name",
      "Work email",
      "Password",
      "Agreement to the Terms and Privacy Policy",
    ]);
    // Focus moves to the first invalid field on submit.
    await expect(card.getByLabel("Full name")).toBeFocused();
    // A11Y-03: the Terms checkbox is marked invalid and its error is associated with it.
    const terms = card.getByRole("checkbox", { name: /I agree to the Tenzen/ });
    await expect(terms).toHaveAttribute("aria-invalid", "true");
    await expect(terms).toHaveAccessibleDescription(/Accept the terms to create an account\./);
    await summary
      .getByRole("button", { name: "Agreement to the Terms and Privacy Policy" })
      .click();
    await expect(terms).toBeFocused();
    await summary.getByRole("button", { name: "Work email" }).click();
    await expect(card.getByLabel("Work email")).toBeFocused();

    await card.getByLabel("Full name").fill("Emma Test (fictional)");
    await card.getByLabel("Work email").fill(email);
    await card.getByRole("textbox", { name: "Password", exact: true }).fill(TEST_PASSWORD);
    await card.getByLabel("Country").fill("Germ");
    await page.getByRole("option", { name: "Germany" }).click();
    await card.getByRole("checkbox", { name: /I agree to the Tenzen/ }).click();
    // Every field fixed: the summary is gone.
    await expect(card.getByTestId("error-summary")).toHaveCount(0);
    await card.getByRole("button", { name: "Create Buyer Account" }).click();

    // Step 2: verify email (code read from the outbox).
    await expect(page).toHaveURL(/\/auth\/verify-email\?type=buyer$/);
    const verify = page.getByTestId("verify-email-card");
    await expect(verify.getByRole("heading", { name: "Check your inbox" })).toBeVisible();
    await expect(verify).toContainText(email);
    // The 60 s resend cooldown is running.
    await expect(verify.getByTestId("verify-email-resend")).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await expect(verify.getByTestId("verify-email-resend")).toContainText(/Resend Code \(\d+s\)/);
    const otp = await latestOtp(email);
    await verify.getByLabel("Verification code").fill(otp === "000000" ? "111111" : "000000");
    await verify.getByRole("button", { name: "Verify Email" }).click();
    await expect(verify.getByTestId("verify-email-error")).toContainText("didn't work");
    // UX WF-132: the rejected code stays (selected) so no conflicting "Enter the 6-digit code" error appears.
    await expect(verify.getByLabel("Verification code")).not.toHaveValue("");
    await expect(verify.getByLabel("Verification code")).toBeFocused();
    await expect(verify.getByText("Enter the 6-digit code.")).toHaveCount(0);
    await expectNoAxeViolations(page);
    await verify.getByLabel("Verification code").fill(otp);
    await verify.getByRole("button", { name: "Verify Email" }).click();

    // Step 3: company setup (ONB-01).
    await expect(page).toHaveURL(/\/onboarding\/buyer$/);
    // Full page load (window.location.assign): wait until the onboarding form has hydrated before clicking,
    // otherwise the first Continue click can land on the server-rendered button and be lost.
    await ready(page);
    const ob = page.getByTestId("onboarding-card");
    await expect(ob.getByTestId("onboarding-step")).toHaveText("Step 1 of 4: Company");
    await expect(page.getByTestId("marketplace-header")).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await ob.getByRole("button", { name: "Continue" }).click();
    await expect(ob.getByText("Enter your company name (at least 2 characters).")).toBeVisible();
    await expect(ob.getByText("Choose your business type.")).toBeVisible();
    await ob.getByLabel("Company name").fill("Hamburg Home Test GmbH (fictional)");
    await ob.getByRole("combobox", { name: "Business type" }).click();
    await page.getByRole("option", { name: "Retailer" }).click();
    await ob.getByLabel("Website").fill("www.example.com");
    await ob.getByRole("button", { name: "Continue" }).click();

    await expect(ob.getByTestId("onboarding-step")).toHaveText("Step 2 of 4: Location");
    await ob.getByLabel("Country").fill("Germ");
    await page.getByRole("option", { name: "Germany" }).click();
    await ob.getByLabel("City").fill("Hamburg");
    await ob.getByRole("button", { name: "Continue" }).click();

    await expect(ob.getByTestId("onboarding-step")).toHaveText("Step 3 of 4: Contact");
    // Prefilled from the account.
    await expect(ob.getByLabel("Contact person")).toHaveValue("Emma Test (fictional)");
    await expect(ob.getByLabel("Contact email")).toHaveValue(email);
    await ob.getByLabel("Phone").fill("+49 40 3009 1122");
    await ob.getByRole("button", { name: "Continue" }).click();

    await expect(ob.getByTestId("onboarding-step")).toHaveText("Step 4 of 4: Sourcing Interests");
    const firstCategory = ob.getByTestId("onboarding-categories").getByRole("checkbox").first();
    await firstCategory.click();
    await expectNoAxeViolations(page);
    await ob.getByRole("button", { name: "Finish Setup" }).click();

    const done = page.getByTestId("onboarding-done");
    await expect(done.getByRole("heading", { name: "Your buyer account is active" })).toBeVisible();
    await expect(done.getByRole("heading", { name: "Your buyer account is active" })).toBeFocused();
    await expect(done).toContainText(/BUY-\d+/);

    const user = await db.user.findUniqueOrThrow({
      where: { email },
      include: { memberships: { include: { buyerCompany: true } } },
    });
    expect(user.emailVerified).toBe(true);
    expect(user.status).toBe("active");
    expect(user.memberships).toHaveLength(1);
    expect(user.memberships[0]!.role).toBe("owner");
    expect(user.memberships[0]!.buyerCompany?.name).toBe("Hamburg Home Test GmbH (fictional)");
    expect(user.memberships[0]!.buyerCompany?.website).toBe("https://www.example.com");
    expect(user.memberships[0]!.buyerCompany?.contactPhone).toBe("+494030091122");
    expect(user.memberships[0]!.buyerCompany?.sourcingCategories).toHaveLength(1);

    await done.getByRole("link", { name: "Go to Buyer Dashboard" }).click();
    await expect(page).toHaveURL(/\/buyer$/);
    await expect(page.getByTestId("portal-topbar")).toBeVisible();
    await expect(page.getByTestId("permission-denied")).toHaveCount(0);
  });

  test("@WF-132 password rule: strength meter and not-the-email while FF_AUTH_POLICY is on (BR-AUTH-12, B-24)", async ({
    page,
  }) => {
    await page.goto("/auth/sign-up?type=buyer");
    await ready(page);
    const cfg = (await (await page.request.get("/api/v1/config")).json()) as {
      features: Record<string, boolean>;
      auth: { passwordMinLength: number };
    };
    const card = page.getByTestId("sign-up-card");
    const email = uniqueEmail("meter");
    await card.getByLabel("Work email").fill(email);
    const pw = card.getByRole("textbox", { name: "Password", exact: true });
    await pw.fill("abcdefghij");
    if (!cfg.features.FF_AUTH_POLICY) {
      // Off: library defaults, no meter.
      await expect(card.getByTestId("password-strength")).toHaveCount(0);
      return;
    }
    expect(cfg.auth.passwordMinLength).toBe(10);
    const meter = card.getByTestId("password-strength");
    await expect(meter).toHaveAttribute("data-level", "1");
    await expect(card.getByTestId("password-strength-label")).toContainText("Weak");
    await pw.fill("Abcdefghij12!x");
    await expect(meter).toHaveAttribute("data-level", "4");
    await expect(card.getByTestId("password-strength-label")).toContainText("Strong");
    await pw.fill(email);
    await pw.blur();
    await expect(card.getByText("Choose a password that is different from your email.")).toBeVisible();
    await expect(meter).toHaveAttribute("data-level", "0");
    await expectNoAxeViolations(page);
  });

  test("@WF-132 signing up with an existing email does not reveal the account (BR-AUTH-06)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const existing = "emma.schneider@example.test"; // seeded buyer owner
    const before = await db.user.findUniqueOrThrow({ where: { email: existing } });
    await page.goto("/auth/sign-up");
    await ready(page);
    const card = page.getByTestId("sign-up-card");
    await card.getByLabel("Full name").fill("Someone Else");
    await card.getByLabel("Work email").fill(existing);
    await card.getByRole("textbox", { name: "Password", exact: true }).fill(TEST_PASSWORD);
    await card.getByRole("checkbox", { name: /I agree to the Tenzen/ }).click();
    await card.getByRole("button", { name: "Create Buyer Account" }).click();
    // Same next step as a new address: nothing tells a visitor that the account exists.
    await expect(page).toHaveURL(/\/auth\/verify-email\?type=buyer$/);
    await expect(page.getByTestId("verify-email-card")).toContainText(existing);
    const after = await db.user.findUniqueOrThrow({ where: { email: existing } });
    expect(after.id).toBe(before.id);
    expect(after.name).toBe(before.name);
    expect(await db.user.count({ where: { email: existing } })).toBe(1);
  });

  test("@WF-132 supplier sign-up verifies the email and shows the M1 registration empty state", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const email = uniqueEmail("supsignup");
    await page.goto("/auth/sign-up?type=supplier");
    await ready(page);
    await expect(
      page.getByRole("heading", { level: 1, name: "Create a Supplier Account" }),
    ).toBeVisible();
    await expect(page.getByRole("radio", { name: "Supplier" })).toBeChecked();
    // Switching type updates heading and URL.
    await page.getByRole("radio", { name: "Buyer" }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Create a Buyer Account" }),
    ).toBeVisible();
    await expect(page).toHaveURL(/type=buyer/);
    await page.getByRole("radio", { name: "Supplier" }).click();
    await expect(page).toHaveURL(/type=supplier/);

    const card = page.getByTestId("sign-up-card");
    await card.getByLabel("Full name").fill("Kamal Test (fictional)");
    await card.getByLabel("Work email").fill(email);
    await card.getByLabel("Phone").fill("+880 1712 345678");
    await card.getByRole("textbox", { name: "Password", exact: true }).fill(TEST_PASSWORD);
    await card.getByRole("checkbox", { name: /I agree to the Tenzen/ }).click();
    await card.getByRole("button", { name: "Create Supplier Account" }).click();
    await expect(page).toHaveURL(/\/auth\/verify-email\?type=supplier$/);
    const verify = page.getByTestId("verify-email-card");
    await verify.getByLabel("Verification code").fill(await latestOtp(email));
    await verify.getByRole("button", { name: "Verify Email" }).click();

    await expect(page).toHaveURL(/\/onboarding\/supplier$/);
    // WF-031: the supplier registration starts at step 1 (M1 replaced the M0 "coming soon" placeholder).
    const box = page.getByTestId("supplier-onboarding");
    await expect(
      box.getByRole("heading", { level: 1, name: "Register as a Supplier" }),
    ).toBeVisible();
    await expect(box.getByTestId("registration-step")).toHaveAttribute("data-step", "company");
    await expect(box.getByLabel("Contact person")).toHaveValue("Kamal Test (fictional)");
    await expect(page.getByTestId("marketplace-header")).toBeVisible();
    const user = await db.user.findUniqueOrThrow({ where: { email } });
    expect(user.signupAccountType).toBe("supplier");
    expect(user.phone).toBe("+8801712345678");
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });
});
