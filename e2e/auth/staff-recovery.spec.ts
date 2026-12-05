// Staff password recovery, non-staff refusal and verify-email code lifetime (QA, after 1531f75):
// (a) "Forgot password?" on /admin/sign-in and /support/sign-in → /auth/forgot?portal=… → e-mailed reset link
//     (email_outbox) → new password → "Sign In" returns to that console's sign-in;
// (b) a buyer at /admin/sign-in gets the generic error, holds no session (ME-01 401) and a
//     `staff.sign_in.refused` audit row is written;
// (c) the verify-email screen states the code lifetime from CFG-01 auth.otpExpiryMinutes.
import { expect, test } from "@playwright/test";
import { NEEDS_DB, REMOTE, submitAuthForm } from "../remote";
import {
  TEST_PASSWORD,
  createUser,
  db,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  isolateClient,
  latestEmail,
  ready,
  uniqueEmail,
} from "./helpers";

test.skip(REMOTE, NEEDS_DB);

test.describe("@WF-056 @WF-076 staff password reset returns to the console", () => {
  test.beforeEach(async ({ page }) => {
    await isolateClient(page);
  });

  for (const consoleKind of ["admin", "support"] as const) {
    test(`@WF-056 @WF-076 ${consoleKind}: Forgot password → e-mailed link → new password → back to /${consoleKind}/sign-in`, async ({
      page,
    }) => {
      const u = await createUser({
        tag: `reset${consoleKind}`,
        staffRoles: [consoleKind === "admin" ? "operations" : "support"],
      });
      await page.goto(`/${consoleKind}/sign-in`);
      await ready(page);
      const forgot = page.getByRole("link", { name: "Forgot password?" });
      await expect(forgot).toHaveAttribute("href", `/auth/forgot?portal=${consoleKind}`);
      await forgot.click();
      await expect(page).toHaveURL(new RegExp(`/auth/forgot\\?portal=${consoleKind}$`));
      await ready(page);
      await page.getByLabel("Work email").fill(u.email);
      await page.getByRole("button", { name: "Send Reset Link" }).click();
      await expect(page.getByTestId("forgot-sent")).toContainText(
        `If an account exists for ${u.email}`,
      );
      await expect(page.getByRole("link", { name: "Back to Sign In" }).first()).toHaveAttribute(
        "href",
        `/${consoleKind}/sign-in`,
      );
      await expectNoHorizontalOverflow(page);
      await expectNoAxeViolations(page);

      const text = await latestEmail(u.email, "password_reset");
      const link = /(https?:\/\/\S+\/api\/auth\/reset-password\/\S+)/.exec(text)?.[1];
      expect(link, "reset link in the email").toBeTruthy();
      const url = new URL(link!);
      await page.goto(`${url.pathname}${url.search}`);
      await expect(page).toHaveURL(
        new RegExp(`/auth/reset/[A-Za-z0-9_-]+\\?portal=${consoleKind}$`),
      );
      await ready(page);
      const newPassword = "Staff-New-Pass-2026";
      await page.getByRole("textbox", { name: "New password", exact: true }).fill(newPassword);
      await page.getByLabel("Confirm new password").fill(newPassword);
      await page.getByRole("button", { name: "Change Password" }).click();
      await expect(page.getByTestId("reset-done")).toBeVisible();
      const signInLink = page.getByTestId("reset-done").getByRole("link", { name: "Sign In" });
      await expect(signInLink).toHaveAttribute("href", `/${consoleKind}/sign-in`);
      await signInLink.click();
      await expect(page).toHaveURL(new RegExp(`/${consoleKind}/sign-in$`));
      await ready(page);

      // The new password works on the console sign-in (first sign-in → mandatory TOTP enrolment).
      await page.getByLabel("Work email").fill(u.email);
      await page.getByRole("textbox", { name: "Password", exact: true }).fill(newPassword);
      await submitAuthForm(page, page.getByRole("button", { name: "Continue" }));
      await expect(page.getByTestId("two-factor-enrol")).toBeVisible();
      expect(
        await db.auditLog.count({ where: { entityId: u.id, action: "auth.password_reset" } }),
      ).toBe(1);
    });
  }
});

test.describe("@WF-056 non-staff accounts are refused on the console sign-in", () => {
  test.beforeEach(async ({ page }) => {
    await isolateClient(page);
  });

  test("@WF-056 a buyer gets the generic error, no session cookie, ME-01 401 and a staff.sign_in.refused audit row", async ({
    page,
  }) => {
    const u = await createUser({ tag: "buyerrefused", buyerCompany: true });
    await page.goto("/admin/sign-in");
    await ready(page);
    await page.getByLabel("Work email").fill(u.email);
    await page.getByRole("textbox", { name: "Password", exact: true }).fill(TEST_PASSWORD);
    await submitAuthForm(page, page.getByRole("button", { name: "Continue" }));
    const err = page.getByTestId("sign-in-error");
    await expect(err).toContainText("didn't match a staff account");
    await expect(err).toContainText("This sign-in is for Tenzen staff.");
    // Generic: the same answer as a wrong password, so the account's existence is not revealed.
    await expect(err).not.toContainText(/buyer account|exists/i);

    const cookies = await page.context().cookies();
    expect(cookies.filter((c) => /session_token|session_data/.test(c.name))).toEqual([]);
    expect((await page.request.get("/api/v1/me")).status()).toBe(401);
    await expect
      .poll(() =>
        db.auditLog.count({ where: { entityId: u.id, action: "staff.sign_in.refused" } }),
      )
      .toBe(1);
    // The refusal did not count as a successful sign-in.
    expect(await db.session.count({ where: { userId: u.id } })).toBe(0);
  });
});

test.describe("@WF-132 verify-email code lifetime", () => {
  test.beforeEach(async ({ page }) => {
    await isolateClient(page);
  });

  test("@WF-132 the verify-email screen states the code expiry from CFG-01 auth.otpExpiryMinutes", async ({
    page,
  }) => {
    const cfg = (await (await page.request.get("/api/v1/config")).json()) as {
      auth: { otpExpiryMinutes: number };
    };
    expect(cfg.auth.otpExpiryMinutes).toBeGreaterThan(0);

    const email = uniqueEmail("expiry");
    await page.goto("/auth/sign-up?type=buyer");
    await ready(page);
    const card = page.getByTestId("sign-up-card");
    await card.getByLabel("Full name").fill("Expiry Test (fictional)");
    await card.getByLabel("Work email").fill(email);
    await card.getByRole("textbox", { name: "Password", exact: true }).fill(TEST_PASSWORD);
    await card.getByLabel("Country").fill("Germ");
    await page.getByRole("option", { name: "Germany" }).click();
    await card.getByRole("checkbox", { name: /I agree to the Tenzen/ }).click();
    await card.getByRole("button", { name: "Create Buyer Account" }).click();

    await expect(page).toHaveURL(/\/auth\/verify-email\?type=buyer$/);
    const verify = page.getByTestId("verify-email-card");
    await expect(verify.getByTestId("verify-email-expiry")).toHaveText(
      `${cfg.auth.otpExpiryMinutes} minutes`,
    );
    await expectNoHorizontalOverflow(page);
  });
});
