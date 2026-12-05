import { expect, test } from "@playwright/test";
import { REMOTE, NEEDS_DB, NEEDS_STAFF_FIXTURE, STAFF_FIXTURE_AVAILABLE, submitAuthForm } from "../remote";
import {
  TEST_PASSWORD,
  createUser,
  db,
  enrolStaffViaUi,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  isolateClient,
  ready,
  totp,
} from "./helpers";
import { newStaffAccount, releaseStaffFixtures } from "./staff-api";

// T6-17: TSUP-04 removes this worker's staff fixture namespaces (no-op without the test-support API).
test.afterAll(async () => releaseStaffFixtures());

test.describe("@WF-056 @WF-057 admin sign-in and two-factor", () => {
  test.beforeEach(async ({ page }) => {
    await isolateClient(page);
  });

  test("@WF-056 admin sign-in screen: staff-only copy, 2FA and idle-timeout notice, accessible", async ({
    page,
  }) => {
    await page.goto("/admin/sign-in?reason=timeout");
    await ready(page);
    await expect(page.getByTestId("staff-console-title")).toHaveText("Tenzen Admin Console");
    await expect(
      page.getByRole("heading", { level: 1, name: "Sign in to Admin Console" }),
    ).toBeVisible();
    await expect(
      page.getByText("Authorized Tenzen staff only. All access is logged."),
    ).toBeVisible();
    await expect(
      page.getByText(
        "You were signed out after 30 minutes of inactivity. Sign in again to return to your page.",
      ),
    ).toBeVisible();
    await expect(
      page.getByText("Two-factor authentication is mandatory for all staff."),
    ).toBeVisible();
    await expect(page.getByLabel("Work email")).toHaveAttribute("autocomplete", "username");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByText("Enter your email address.")).toBeVisible();
    await expect(page.getByLabel("Work email")).toBeFocused();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });

  test("@WF-056 @WF-057 first staff sign-in enrols TOTP, shows backup codes once and reaches /admin", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_STAFF_FIXTURE);
    const u = await createUser({ tag: "opsenrol", staffRoles: ["operations"] });
    // An unknown console path sends the visitor to sign-in with next (catch-all, no loop).
    await page.goto("/admin/nothing-here");
    await expect(page).toHaveURL(/\/admin\/sign-in\?next=%2Fadmin%2Fnothing-here$/);

    const { secret } = await enrolStaffViaUi(page, "admin", u.email, { alreadyOnSignIn: true });
    expect(secret.length).toBeGreaterThan(0);
    await expect(page).toHaveURL(/\/admin\/sign-in\?step=two-factor&next=%2Fadmin%2Fnothing-here$/);
    await expectNoAxeViolations(page);
    const go = page.getByTestId("enrol-continue");
    await expect(go).toHaveAttribute("aria-disabled", "true");
    await page.getByRole("checkbox", { name: "I have saved my backup codes" }).click();
    await go.click();
    // next was the unknown console path: it now shows the in-console 404.
    await expect(page).toHaveURL(/\/admin\/nothing-here$/);
    await expect(page.getByTestId("portal-topbar")).toBeVisible();
    await expect(page.getByTestId("not-found")).toBeVisible();
    await page.goto("/admin");
    await expect(page.getByTestId("permission-denied")).toHaveCount(0);

    const user = await db.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(user.twoFactorEnabled).toBe(true);
    const audit = await db.auditLog.findFirst({
      where: { entityId: u.id, action: "user.two_factor_enabled" },
    });
    expect(audit).not.toBeNull();
  });

  test("@WF-057 a later staff sign-in asks for the code; wrong code, backup code and trusted device", async ({
    page,
  }) => {
    test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);
    const u = await newStaffAccount(page, "operations", "opscode");
    const { secret, backupCodes } = await enrolStaffViaUi(page, "admin", u.email);
    await page.context().clearCookies();

    // Second sign-in: password, then the 6-digit code.
    await page.goto("/admin/sign-in?next=%2Fadmin");
    await ready(page);
    await page.getByLabel("Work email").fill(u.email);
    await page.getByRole("textbox", { name: "Password", exact: true }).fill(TEST_PASSWORD);
    await submitAuthForm(page, page.getByRole("button", { name: "Continue" }));
    const form = page.getByTestId("two-factor-form");
    await expect(form.getByRole("heading", { name: "Two-Factor Verification" })).toBeVisible();
    await expect(page).toHaveURL(/\/admin\/sign-in\?step=two-factor&next=%2Fadmin$/);
    await expect(form.getByLabel("Verification code")).toBeFocused();
    await expect(
      form.getByRole("checkbox", { name: "Trust this device for 30 days" }),
    ).toBeVisible();
    await expectNoAxeViolations(page);

    // The console stays closed until the code is entered.
    const blocked = await page.request.get("/api/v1/me");
    expect(blocked.status()).toBe(401);

    const good = totp(secret);
    await form.getByLabel("Verification code").fill(good === "000000" ? "111111" : "000000");
    await submitAuthForm(page, form.getByRole("button", { name: "Verify & Sign In" }), "/two-factor/verify-totp");
    await expect(form.getByTestId("two-factor-error")).toContainText("didn't work");
    // UX WF-132 pattern: the rejected code stays, so no conflicting "Enter the 6-digit code" error.
    await expect(form.getByLabel("Verification code")).not.toHaveValue("");
    await expect(form.getByText("Enter the 6-digit code.")).toHaveCount(0);

    // A reload keeps the pending challenge (server-detected step).
    await page.reload();
    await ready(page);
    await expect(page.getByTestId("two-factor-form")).toBeVisible();

    // Backup code fallback.
    await page.getByRole("button", { name: "Use a Backup Code" }).click();
    await page.getByLabel("Backup code").fill(backupCodes[0]!);
    await page.getByRole("checkbox", { name: "Trust this device for 30 days" }).click();
    await submitAuthForm(page, page.getByRole("button", { name: "Verify & Sign In" }), "/two-factor/verify-backup-code");
    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByTestId("permission-denied")).toHaveCount(0);

    // Trusted device: the next sign-in on this browser skips the code (BR-AUTH-04).
    const trust = (await page.context().cookies()).filter((c) => c.name.includes("trust_device"));
    expect(trust).toHaveLength(1);
    await page.context().clearCookies();
    await page.context().addCookies(trust);
    await page.goto("/admin/sign-in");
    await ready(page);
    await page.getByLabel("Work email").fill(u.email);
    await page.getByRole("textbox", { name: "Password", exact: true }).fill(TEST_PASSWORD);
    await submitAuthForm(page, page.getByRole("button", { name: "Continue" }));
    await expect(page).toHaveURL(/\/admin$/);
  });

  test("@WF-056 a buyer account is refused on the admin sign-in", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const u = await createUser({ tag: "buyeradmin", buyerCompany: true });
    await page.goto("/admin/sign-in");
    await ready(page);
    await page.getByLabel("Work email").fill(u.email);
    await page.getByRole("textbox", { name: "Password", exact: true }).fill(TEST_PASSWORD);
    await submitAuthForm(page, page.getByRole("button", { name: "Continue" }));
    const err = page.getByTestId("sign-in-error");
    await expect(err).toContainText("This sign-in is for Tenzen staff.");
    await expect(err.getByRole("link", { name: "Go to marketplace sign-in" })).toHaveAttribute(
      "href",
      "/auth/sign-in",
    );
    // No session is left behind, and the console is still closed.
    expect((await page.request.get("/api/v1/me")).status()).toBe(401);
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/admin\/sign-in\?next=%2Fadmin$/);
  });
});

test.describe("@WF-076 support console sign-in", () => {
  test.beforeEach(async ({ page }) => {
    await isolateClient(page);
  });

  test("@WF-076 support agent signs in with password + TOTP and reaches /support (no SSO)", async ({
    page,
  }) => {
    test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);
    const u = await newStaffAccount(page, "support", "agent");
    await page.goto("/support");
    await expect(page).toHaveURL(/\/support\/sign-in\?next=%2Fsupport$/);
    await ready(page);
    await expect(page.getByTestId("staff-console-title")).toHaveText("Tenzen Support");
    await expect(
      page.getByRole("heading", { level: 1, name: "Sign in to Support Console" }),
    ).toBeVisible();
    // BR-AUTH-15 rejected: no Google Workspace SSO.
    await expect(page.getByText(/google|sso/i)).toHaveCount(0);
    await expectNoAxeViolations(page);

    await enrolStaffViaUi(page, "support", u.email, { alreadyOnSignIn: true });
    await page.getByRole("checkbox", { name: "I have saved my backup codes" }).click();
    await page.getByRole("button", { name: "Continue to Support Console" }).click();
    await expect(page).toHaveURL(/\/support$/);
    await expect(page.getByTestId("app-chip")).toBeVisible();
    await expect(page.getByTestId("permission-denied")).toHaveCount(0);

    // Unknown support path: in-console 404, not a redirect loop.
    await page.goto("/support/not-a-page");
    await expect(page.getByTestId("not-found")).toBeVisible();
    await expect(page.getByTestId("portal-topbar")).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});
