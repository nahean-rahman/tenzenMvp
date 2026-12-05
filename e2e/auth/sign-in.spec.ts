import { expect, test } from "@playwright/test";
import { FIXTURE_ACCOUNTS_AVAILABLE, NEEDS_DB, NEEDS_FIXTURE_ACCOUNT, REMOTE, submitAuthForm } from "../remote";
import {
  TEST_PASSWORD,
  createUser,
  db,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  isolateClient,
  latestEmail,
  ready,
} from "./helpers";
import { newBuyerAccount, releaseStaffFixtures } from "./staff-api";

// T6-17: TSUP-04 removes this worker's fixture namespaces (no-op without the test-support API).
test.afterAll(async () => releaseStaffFixtures());

test.describe("@WF-131 sign in (buyers and suppliers)", () => {
  test.beforeEach(async ({ page }) => {
    await isolateClient(page);
  });

  test("@WF-131 renders the sign-in screen with labels, links, password toggle and blur validation", async ({
    page,
  }) => {
    await page.goto("/auth/sign-in");
    await ready(page);
    await expect(
      page.getByRole("heading", { level: 1, name: "Welcome back to Tenzen" }),
    ).toBeVisible();
    const card = page.getByTestId("sign-in-card");
    await expect(card.getByRole("heading", { name: "Sign In" })).toBeVisible();
    const email = card.getByLabel("Work email");
    const password = card.getByRole("textbox", { name: "Password", exact: true });
    await expect(email).toHaveAttribute("autocomplete", "username");
    await expect(password).toHaveAttribute("autocomplete", "current-password");
    await expect(password).toHaveAttribute("type", "password");
    await expect(card.getByRole("link", { name: "Forgot password?" })).toHaveAttribute(
      "href",
      "/auth/forgot",
    );
    await expect(card.getByRole("link", { name: "Create Buyer Account" })).toHaveAttribute(
      "href",
      "/auth/sign-up?type=buyer",
    );
    await expect(card.getByRole("link", { name: "Become a Seller" })).toHaveAttribute(
      "href",
      "/auth/sign-up?type=supplier",
    );
    await expect(card.getByText("Keep me signed in on this device")).toBeVisible();
    // No Google / SSO in V1 (ADR-001).
    await expect(page.getByRole("button", { name: /google/i })).toHaveCount(0);

    // Show / hide password.
    await password.fill("secret-value");
    await card.getByRole("button", { name: "Show password" }).click();
    await expect(password).toHaveAttribute("type", "text");
    await card.getByRole("button", { name: "Hide password" }).click();
    await expect(password).toHaveAttribute("type", "password");

    // Errors appear on blur, not while typing, and clear once fixed.
    await email.fill("emma@");
    await expect(card.getByText("Enter an email address like name@company.com.")).toHaveCount(0);
    await email.blur();
    await expect(card.getByText("Enter an email address like name@company.com.")).toBeVisible();
    await expect(email).toHaveAttribute("aria-invalid", "true");
    await email.fill("emma@example.test");
    await expect(card.getByText("Enter an email address like name@company.com.")).toHaveCount(0);

    // Submitting an empty password focuses it.
    await password.fill("");
    await card.getByRole("button", { name: "Sign In" }).click();
    await expect(card.getByText("Enter your password.")).toBeVisible();
    await expect(password).toBeFocused();

    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });

  test("@WF-131 a wrong password shows a generic error that does not blame the user", async ({
    page,
  }) => {
    test.skip(!FIXTURE_ACCOUNTS_AVAILABLE, NEEDS_FIXTURE_ACCOUNT);
    const u = await newBuyerAccount("wrongpw");
    await page.goto("/auth/sign-in");
    await ready(page);
    await page.getByLabel("Work email").fill(u.email);
    await page.getByRole("textbox", { name: "Password", exact: true }).fill("not-the-password-1");
    await submitAuthForm(page, page.getByRole("button", { name: "Sign In" }));
    const err = page.getByTestId("sign-in-error");
    await expect(err).toContainText("didn't match our records");
    await expect(err.getByRole("alert")).toBeVisible();
    // The same text for an unknown account (no account enumeration, BR-AUTH-06).
    await page.getByLabel("Work email").fill("nobody.at.all@example.test");
    await page.getByRole("textbox", { name: "Password", exact: true }).fill("not-the-password-1");
    await submitAuthForm(page, page.getByRole("button", { name: "Sign In" }));
    await expect(err).toContainText("didn't match our records");
    await expect(page).toHaveURL(/\/auth\/sign-in$/);
    await expectNoAxeViolations(page);
  });

  test("@WF-131 next is honoured after sign-in", async ({ page }) => {
    test.skip(!FIXTURE_ACCOUNTS_AVAILABLE, NEEDS_FIXTURE_ACCOUNT);
    const u = await newBuyerAccount("nextok");
    await page.goto("/buyer/orders");
    await expect(page).toHaveURL(/\/auth\/sign-in\?next=%2Fbuyer%2Forders$/);
    await ready(page);
    await page.getByLabel("Work email").fill(u.email);
    await page.getByRole("textbox", { name: "Password", exact: true }).fill(TEST_PASSWORD);
    await submitAuthForm(page, page.getByRole("button", { name: "Sign In" }));
    await expect(page).toHaveURL(/\/buyer\/orders$/);
    await expect(page.getByTestId("portal-topbar")).toBeVisible();
  });

  test("@WF-131 an off-site next is rejected and the user lands on their workspace", async ({
    page,
  }) => {
    test.skip(!FIXTURE_ACCOUNTS_AVAILABLE, NEEDS_FIXTURE_ACCOUNT);
    const u = await newBuyerAccount("nextbad");
    await page.goto(`/auth/sign-in?next=${encodeURIComponent("https://evil.example/steal")}`);
    await ready(page);
    await page.getByLabel("Work email").fill(u.email);
    await page.getByRole("textbox", { name: "Password", exact: true }).fill(TEST_PASSWORD);
    await submitAuthForm(page, page.getByRole("button", { name: "Sign In" }));
    await expect(page).toHaveURL(/\/buyer$/);
    // A protocol-relative next is dropped too (the signed-in visitor is sent on by /auth/continue).
    await page.goto(`/auth/sign-in?next=${encodeURIComponent("//evil.example/x")}`);
    await expect(page).toHaveURL(/\/buyer$/);
  });

  test("@WF-131 timeout, suspended and unverified-email states", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    await page.goto("/auth/sign-in?reason=timeout&next=%2Fbuyer");
    await ready(page);
    await expect(page.getByRole("status").filter({ hasText: "You were signed out" })).toBeVisible();
    await page.goto("/auth/sign-in?reason=suspended");
    await ready(page);
    await expect(
      page.getByRole("alert").filter({ hasText: "This account is suspended" }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Contact Support" })).toBeVisible();

    const u = await createUser({ tag: "unverified", emailVerified: false });
    await page.getByLabel("Work email").fill(u.email);
    await page.getByRole("textbox", { name: "Password", exact: true }).fill(TEST_PASSWORD);
    await submitAuthForm(page, page.getByRole("button", { name: "Sign In" }));
    const err = page.getByTestId("sign-in-error");
    await expect(err).toContainText("Verify your email address");
    await err.getByRole("link", { name: "Verify Email" }).click();
    await expect(page).toHaveURL(/\/auth\/verify-email/);
    await expect(page.getByText(u.email)).toBeVisible();
    await expectNoAxeViolations(page);
  });

  test("@WF-131 forgot password sends a link and the new password signs in", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const u = await createUser({ tag: "reset", buyerCompany: true });
    await page.goto("/auth/sign-in");
    await ready(page);
    await page.getByRole("link", { name: "Forgot password?" }).click();
    await expect(page).toHaveURL(/\/auth\/forgot$/);
    await ready(page);
    await page.getByLabel("Work email").fill(u.email);
    await page.getByRole("button", { name: "Send Reset Link" }).click();
    await expect(page.getByTestId("forgot-sent")).toContainText(
      `If an account exists for ${u.email}`,
    );
    await expectNoAxeViolations(page);

    const text = await latestEmail(u.email, "password_reset");
    const link = /(https?:\/\/\S+\/api\/auth\/reset-password\/\S+)/.exec(text)?.[1];
    expect(link, "reset link in the email").toBeTruthy();
    const url = new URL(link!);
    await page.goto(`${url.pathname}${url.search}`);
    await expect(page).toHaveURL(/\/auth\/reset\/[A-Za-z0-9_-]+$/);
    await ready(page);
    const newPassword = "Brand-New-Pass-2026";
    await page.getByRole("textbox", { name: "New password", exact: true }).fill(newPassword);
    await page.getByLabel("Confirm new password").fill("something-else-1");
    await page.getByRole("button", { name: "Change Password" }).click();
    await expect(page.getByText("The passwords don't match.")).toBeVisible();
    await page.getByLabel("Confirm new password").fill(newPassword);
    await page.getByRole("button", { name: "Change Password" }).click();
    await expect(page.getByTestId("reset-done")).toBeVisible();
    await page.getByRole("link", { name: "Sign In" }).last().click();
    await expect(page).toHaveURL(/\/auth\/sign-in\?reset=done$/);
    await ready(page);
    await expect(page.getByText("Your password was changed.")).toBeVisible();
    await page.getByLabel("Work email").fill(u.email);
    await page.getByRole("textbox", { name: "Password", exact: true }).fill(newPassword);
    await submitAuthForm(page, page.getByRole("button", { name: "Sign In" }));
    await expect(page).toHaveURL(/\/buyer$/);

    // A used link shows the expired state.
    await page.context().clearCookies();
    await page.goto(`${url.pathname}${url.search}`);
    await expect(page.getByTestId("reset-expired")).toBeVisible();
    const audit = await db.auditLog.count({
      where: { entityId: u.id, action: "auth.password_reset" },
    });
    expect(audit).toBe(1);
  });
});
