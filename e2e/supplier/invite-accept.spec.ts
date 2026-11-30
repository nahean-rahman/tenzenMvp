import { expect, test } from "@playwright/test";
import { createUser, isolateClient, ready } from "../auth/helpers";
import { NEEDS_DB, REMOTE } from "../remote";
import {
  createSupplier,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  makeInvitation,
  signInFresh,
} from "./helpers";

// `/auth/invite/[token]` (TEAM-08 lookup, TEAM-09 register, TEAM-06 accept): supplier team invitations (WF-037) and
// staff invitations (WF-059), on the WF-131/132 auth layout. Every case makes its own invitation with a known token.

test.describe("@WF-037 @WF-059 invitation acceptance", () => {
  // TEAM-08 is rate limited per client IP (auth bucket): every test looks up from its own address.
  test.beforeEach(async ({ page }) => {
    await isolateClient(page);
  });

  test("@WF-037 @WF-059 a malformed or unknown link shows the invalid state", async ({ page }) => {
    await page.goto("/auth/invite/short");
    await expect(page.getByTestId("invite-invalid")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("This invitation link isn't valid");
    await page.goto(`/auth/invite/${"x".repeat(43)}`);
    await expect(page.getByTestId("invite-invalid")).toBeVisible();
    await expect(page.getByTestId("auth-topbar")).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });

  test("@WF-037 expired, revoked and already-used invitations each get their own state", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const s = await createSupplier({ tag: "invite-states", level: "verified" });
    const expired = await makeInvitation({
      invitedById: s.owner.id,
      supplierCompanyId: s.companyId,
      expiresAt: new Date(Date.now() - 60_000),
    });
    await page.goto(`/auth/invite/${expired.token}`);
    await expect(page.getByTestId("invite-expired")).toContainText("This invitation has expired");
    await expect(page.getByTestId("invite-expired")).toContainText("Rahim Uddin");
    await expectNoAxeViolations(page);
    const revoked = await makeInvitation({ invitedById: s.owner.id, supplierCompanyId: s.companyId, status: "revoked" });
    await page.goto(`/auth/invite/${revoked.token}`);
    await expect(page.getByTestId("invite-revoked")).toContainText("This invitation was withdrawn");
    const used = await makeInvitation({ invitedById: s.owner.id, supplierCompanyId: s.companyId, status: "accepted" });
    await page.goto(`/auth/invite/${used.token}`);
    await expect(page.getByTestId("invite-used")).toContainText("already been used");
    await expect(page.getByTestId("invite-used").getByRole("link", { name: "Sign In" })).toHaveAttribute(
      "href",
      "/auth/sign-in",
    );
  });

  test("@WF-037 new account: validation, then the account is created and joins with the invited role", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const s = await createSupplier({ tag: "invite-new", level: "verified" });
    const inv = await makeInvitation({ invitedById: s.owner.id, supplierCompanyId: s.companyId, role: "finance" });
    await page.goto(`/auth/invite/${inv.token}`);
    await ready(page);
    const reg = page.getByTestId("invite-register");
    await expect(reg.getByTestId("invite-summary")).toContainText(inv.email);
    await expect(reg.getByTestId("invite-summary")).toContainText("Finance");
    await reg.getByTestId("invite-register-submit").click();
    await expect(reg.getByTestId("error-summary")).toBeVisible();
    await expect(reg.getByTestId("invite-name")).toBeFocused();
    await expect(reg.getByText("Accept the terms to create your account.")).toBeVisible();
    await expectNoAxeViolations(page);
    await reg.getByTestId("invite-name").fill("Farzana Haque (fictional)");
    await reg.getByTestId("invite-password").fill("Another-Horse-77!");
    await reg.getByRole("checkbox", { name: /I agree/ }).click();
    await reg.getByTestId("invite-register-submit").click();
    await expect(page.getByTestId("invite-joined")).toContainText(`Welcome to ${s.companyName}`);
    await expect(page.getByTestId("invite-joined").getByRole("heading", { level: 1 })).toBeFocused();
    await page.getByTestId("invite-continue").click();
    await expect(page).toHaveURL(/\/supplier$/);
    const me = await page.request.get("/api/v1/me");
    expect((await me.json()).memberships[0]).toMatchObject({ companyId: s.publicId, role: "finance" });
    // The link is single use.
    await page.context().clearCookies();
    await page.goto(`/auth/invite/${inv.token}`);
    await expect(page.getByTestId("invite-used")).toBeVisible();
  });

  test("@WF-037 existing account: sign in to accept returns to the invitation, then Accept joins", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const s = await createSupplier({ tag: "invite-existing", level: "verified" });
    const u = await createUser({ tag: "invite-existing-user", name: "Imran Kabir (fictional)" });
    const inv = await makeInvitation({ invitedById: s.owner.id, supplierCompanyId: s.companyId, email: u.email, role: "viewer" });
    await page.goto(`/auth/invite/${inv.token}`);
    const box = page.getByTestId("invite-sign-in");
    await expect(box).toContainText("You already have a Tenzen account");
    await expect(box.getByTestId("invite-sign-in-link")).toHaveAttribute(
      "href",
      `/auth/sign-in?next=${encodeURIComponent(`/auth/invite/${inv.token}`)}`,
    );
    await signInFresh(page, u.email);
    await page.goto(`/auth/sign-in?next=${encodeURIComponent(`/auth/invite/${inv.token}`)}`);
    await expect(page).toHaveURL(new RegExp(`/auth/invite/${inv.token}$`));
    await page.getByTestId("invite-accept-button").click();
    await expect(page.getByTestId("invite-joined")).toBeVisible();
    await expect(page.getByTestId("invite-continue")).toHaveAttribute("href", "/supplier");
    await expectNoAxeViolations(page);
  });

  test("@WF-037 signed in with another email: mismatch state, nothing is accepted", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const s = await createSupplier({ tag: "invite-mismatch", level: "verified" });
    const intruder = await createUser({ tag: "invite-intruder" });
    const inv = await makeInvitation({ invitedById: s.owner.id, supplierCompanyId: s.companyId });
    await signInFresh(page, intruder.email);
    await page.goto(`/auth/invite/${inv.token}`);
    const box = page.getByTestId("invite-mismatch");
    await expect(box).toContainText(`You're signed in as ${intruder.email}`);
    await expect(box.getByRole("button", { name: "Sign Out and Continue" })).toBeVisible();
    await expect(page.getByTestId("invite-accept-button")).toHaveCount(0);
    // The API refuses too (TEAM-06 403 invitation_email_mismatch).
    const res = await page.request.post("/api/v1/invitations/accept", { data: { token: inv.token } });
    expect(res.status()).toBe(403);
    await expectNoAxeViolations(page);
  });

  test("@WF-059 staff invitation: create the account, then the console sign-in enrols TOTP", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const admin = await createUser({ tag: "invite-admin", staffRoles: ["super_admin"], name: "Super Admin (fictional)" });
    const inv = await makeInvitation({ invitedById: admin.id, staffRole: "verification" });
    await page.goto(`/auth/invite/${inv.token}`);
    await ready(page);
    const reg = page.getByTestId("invite-register");
    await expect(reg.getByRole("heading", { level: 1 })).toHaveText("Join the Tenzen staff team");
    await expect(reg.getByTestId("invite-summary")).toContainText("Verification Officer");
    await expect(reg.getByText("Two-factor authentication is required")).toBeVisible();
    await expectNoAxeViolations(page);
    await reg.getByTestId("invite-name").fill("Sadia Islam (fictional)");
    await reg.getByTestId("invite-password").fill("Another-Horse-77!");
    await reg.getByRole("checkbox", { name: /I agree/ }).click();
    await reg.getByTestId("invite-register-submit").click();
    const joined = page.getByTestId("invite-joined");
    await expect(joined).toContainText("Your staff account is ready");
    await expect(page.getByTestId("invite-continue")).toHaveAttribute("href", "/admin/sign-in?step=two-factor");
    await page.getByTestId("invite-continue").click();
    // WF-057: the restricted staff session can only enrol an authenticator app.
    await expect(page.getByTestId("two-factor-enrol")).toBeVisible();
    // No console access before TOTP (BR-ADM-03).
    const me = await page.request.get("/api/v1/me");
    expect(me.status()).toBe(403);
  });
});
