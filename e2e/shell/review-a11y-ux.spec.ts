// M0 review follow-ups (docs/reviews/M0/ux-reviewer.md, accessibility.md): search shortcuts (A11Y-05), console
// denial chrome and role-filtered staff nav (UX WF-110/115, spec 12), error summaries (spec 10 §1), success/back
// focus (A11Y-04), staff enrolment wrong-code copy (A11Y-02), idle dialog wording/focus (A11Y-09),
// verify-email heading (UX WF-132 nit). (Frontend, extending QA's suites.)
import { expect, test } from "@playwright/test";
import { REMOTE, NEEDS_STAFF_FIXTURE } from "../remote";
import { TEST_PASSWORD, createUser, isolateClient, ready, totp } from "../auth/helpers";
import { enrolledStaffSession } from "../auth/staff-api";
import {
  BUYER_OWNER,
  expectNoAxeViolations,
  hydrated,
  isMobile,
  searchReady,
  signIn,
} from "./helpers";

test.describe("@WF-110 @WF-113 search shortcuts", () => {
  test("@WF-113 Ctrl+K opens search; the '/' shortcut can be turned off and stays off (WCAG 2.1.4)", async ({
    page,
  }) => {
    await page.goto("/");
    await searchReady(page);
    const dlg = page.getByRole("dialog", { name: "Search Tenzen" });
    await page.keyboard.press("Control+k");
    await expect(dlg).toBeVisible();
    await expect(page.getByTestId("search-overlay-input")).toBeFocused();

    const toggle = dlg.getByRole("switch", { name: "Use / to open search" });
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(await page.evaluate(() => localStorage.getItem("tenzen.shortcuts.slash"))).toBe("0");
    await page.keyboard.press("Escape");
    await expect(dlg).toBeHidden();

    await page.reload();
    await searchReady(page);
    await page.locator("body").press("/");
    await expect(dlg).toHaveCount(0);
    await page.keyboard.press("Meta+k");
    await expect(dlg).toBeVisible();
    await dlg.getByRole("switch", { name: "Use / to open search" }).click();
    await page.keyboard.press("Escape");
    await page.keyboard.press("/");
    await expect(dlg).toBeVisible();
  });
});

test.describe("@WF-115 console-level permission denial", () => {
  test("@WF-115 a buyer on /admin gets a minimal top bar: no app chip, search, sidebar or menu", async ({
    page,
  }) => {
    await signIn(page, BUYER_OWNER);
    await page.goto("/admin");
    await hydrated(page);
    const denied = page.getByTestId("permission-denied");
    // A11Y-10: the denial is the page, so its heading is the h1.
    await expect(denied.getByRole("heading", { level: 1 })).toHaveText("You don't have access");
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    const bar = page.getByTestId("portal-topbar");
    await expect(bar).toBeVisible();
    await expect(page.getByTestId("app-chip")).toHaveCount(0);
    await expect(bar.getByRole("search")).toHaveCount(0);
    await expect(page.getByTestId("portal-menu-open")).toHaveCount(0);
    await expect(page.getByTestId("portal-sidebar")).toHaveCount(0);
    // The account menu stays so the user can switch workspace or sign out.
    await expect(page.getByTestId("account-menu-trigger")).toBeVisible();
    await expectNoAxeViolations(page);
  });
});

test.describe("@WF-110 staff navigation follows the role (spec 12)", () => {
  test("@WF-110 finance sees only its built areas (Finance waits for M5), not Verification or Moderation; verification the reverse", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_STAFF_FIXTURE);
    test.skip(
      isMobile(page),
      "Same groups in the drawer; the role matrix is unit tested (shell-a11y.test.ts)",
    );
    await isolateClient(page);
    await enrolledStaffSession(page, ["finance"], "nav-fin");
    await page.goto("/admin");
    await hydrated(page);
    const side = page.getByTestId("portal-sidebar");
    // ADR-007 §8 amendment (T3-30): /admin/finance ships in M5, so while FF_RELEASE_M5_MONEY_SUPPORT is off Finance
    // staff have no Finance link (D4: no link to an unbuilt page); they keep the areas their role holds that are
    // built (spec 12): Dashboard, Users, Suppliers, and since FF_RELEASE_M4_ORDERS shipped (T4-36, ADR-007 §8 M4
    // amendment, CTO D11) Orders and Shipments (admin.orders.view / admin.shipments.view; hidden before). Each of those
    // renders for them (no denial, no 404).
    await expect(side.getByRole("link")).toHaveText([
      "Dashboard",
      "Users",
      "Suppliers",
      "Orders",
      "Shipments",
    ]);
    await expect(side.getByRole("link", { name: "Finance" })).toHaveCount(0);
    await expect(side.locator('a[href^="/admin/finance"]')).toHaveCount(0);
    await expect(side.getByRole("link", { name: "Verification" })).toHaveCount(0);
    await expect(side.getByRole("link", { name: "Moderation" })).toHaveCount(0);
    await expect(side.getByRole("link", { name: "Categories" })).toHaveCount(0);
    await expectNoAxeViolations(page);
    for (const href of ["/admin/users", "/admin/suppliers", "/admin/orders", "/admin/shipments"]) {
      const res = await page.goto(href);
      expect(res?.status(), href).toBe(200);
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
      await expect(page.getByRole("heading", { name: "You don't have access" })).toHaveCount(0);
      await expect(page.getByTestId("not-found")).toHaveCount(0);
    }

    await page.context().clearCookies();
    await enrolledStaffSession(page, ["verification"], "nav-ver");
    await page.goto("/admin");
    await hydrated(page);
    await expect(side.getByRole("link", { name: "Verification" })).toBeVisible();
    await expect(side.getByRole("link", { name: "Finance" })).toHaveCount(0);
    await expect(side.getByRole("heading", { name: "Finance" })).toHaveCount(0);
  });
});

test.describe("@WF-131 @WF-056 error summary and focus", () => {
  test("@WF-131 sign-in: submitting empty lists both fields at the top; entries focus their field", async ({
    page,
  }) => {
    await page.goto("/auth/sign-in");
    await ready(page);
    const card = page.getByTestId("sign-in-card");
    await card.getByRole("button", { name: "Sign In", exact: true }).click();
    const summary = card.getByTestId("error-summary");
    await expect(summary.getByTestId("error-summary-item")).toHaveText(["Work email", "Password"]);
    await expect(card.getByLabel("Work email")).toBeFocused();
    await summary.getByRole("button", { name: "Password" }).click();
    await expect(card.getByRole("textbox", { name: "Password", exact: true })).toBeFocused();
    await expectNoAxeViolations(page);
    await card.getByLabel("Work email").fill("emma@example.test");
    await expect(summary.getByTestId("error-summary-item")).toHaveText(["Password"]);
  });

  test("@WF-131 forgot password: the confirmation heading takes focus (A11Y-04)", async ({
    page,
  }) => {
    await page.goto("/auth/forgot");
    await ready(page);
    await page.getByRole("button", { name: "Send Reset Link" }).click();
    await expect(page.getByTestId("error-summary")).toContainText("Work email");
    await page.getByLabel("Work email").fill("nobody-zz9@example.test");
    await page.getByRole("button", { name: "Send Reset Link" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Check your email" })).toBeFocused();
    await expect(page.getByTestId("forgot-sent")).toBeVisible();
  });

  test("@WF-057 enrolment: a wrong code says it didn't match and keeps it; Back to Sign In focuses the heading", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_STAFF_FIXTURE);
    test.skip(isMobile(page), "Keyboard/focus journey; runs on desktop widths");
    await isolateClient(page);
    const u = await createUser({ tag: "enrolwrong", staffRoles: ["operations"] });
    await page.goto("/admin/sign-in");
    await ready(page);
    await page.getByLabel("Work email").fill(u.email);
    await page.getByRole("textbox", { name: "Password", exact: true }).fill(TEST_PASSWORD);
    await page.getByRole("button", { name: "Continue" }).click();
    const enrol = page.getByTestId("two-factor-enrol");
    await expect(enrol.getByTestId("totp-setup-key")).toBeVisible();
    const secret = (await enrol.getByTestId("totp-setup-key").textContent())!.replace(/\s+/g, "");
    const good = totp(secret);
    const code = enrol.getByLabel("Verification code");
    await code.fill(good === "000000" ? "111111" : "000000");
    await enrol.getByRole("button", { name: "Verify & Turn On" }).click();
    // A11Y-02: not "sign-in expired".
    await expect(enrol.getByTestId("enrol-error")).toContainText("That code didn't match");
    await expect(enrol.getByTestId("enrol-error")).not.toContainText("expired");
    await expect(code).not.toHaveValue("");
    await expect(enrol.getByText("Enter the 6-digit code.")).toHaveCount(0);

    await enrol.getByRole("button", { name: "Back to Sign In" }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Sign in to Admin Console" }),
    ).toBeFocused();
  });
});

test.describe("@WF-132 verify-email opened directly", () => {
  test("@WF-132 says 'Verify your email' until a code was sent", async ({ page }) => {
    await page.goto("/auth/verify-email");
    await ready(page);
    const card = page.getByTestId("verify-email-card");
    await expect(card.getByRole("heading", { level: 1 })).toHaveText("Verify your email");
    await expect(card.getByLabel("Email")).toBeVisible();
    await expectNoAxeViolations(page);
  });
});

test.describe("@WF-057 idle warning", () => {
  test("@WF-057 the dialog states the time left in its description and focuses Stay Signed In (A11Y-09)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_STAFF_FIXTURE);
    await isolateClient(page);
    await enrolledStaffSession(page, ["operations"], "idle-a11y");
    // Same test hook as staff-idle-timeout.spec.ts: a 1799 s warning lead opens the warning almost at once.
    await page.goto("/admin?tzIdleWarning=1799");
    const d = page.getByRole("alertdialog", { name: "Your session is about to end" });
    await expect(d).toBeVisible();
    await expect(d).toHaveAccessibleDescription(
      /You will be signed out in (about \d+ minutes?|\d+ seconds?) unless you stay signed in\./,
    );
    await expect(d.getByTestId("idle-stay-signed-in")).toBeFocused();
  });
});
