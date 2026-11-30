import { expect, test, type Page } from "@playwright/test";
import { isolateClient } from "../auth/helpers";
import { NEEDS_DB, REMOTE } from "../remote";
import {
  BUYER_OWNER,
  SUP1001,
  SUPPLIER_OWNER,
  createSupplier,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  invitationPath,
  pickOption,
  signIn,
  signInFresh,
} from "./helpers";

const memberRow = (page: Page, email: string) => page.locator(`[data-testid="team-member"][data-email="${email}"]`);
const inviteRow = (page: Page, email: string) => page.locator(`[data-testid="team-invitation"][data-email="${email}"]`);

test.describe("@WF-037 supplier team & access", () => {
  test("@WF-037 the Owner sees members, pending and expired invitations and the role matrix (TEAM-01)", async ({
    page,
  }) => {
    await signIn(page, SUPPLIER_OWNER);
    const api = await page.request.get("/api/v1/supplier/team");
    expect(api.status()).toBe(200);
    const team = (await api.json()) as {
      members: { email: string }[];
      invitations: { email: string; status: string }[];
    };
    await page.goto("/supplier/settings/team");
    const screen = page.getByTestId("team-access");
    await expect(screen.getByRole("heading", { level: 1, name: "Team & Access" })).toBeVisible();
    await expect(screen.getByTestId("team-member")).toHaveCount(team.members.length);
    await expect(screen.getByTestId("team-invitation")).toHaveCount(team.invitations.length);
    // The Owner's own row has no role picker or Remove; teammates do.
    await expect(memberRow(page, SUPPLIER_OWNER).getByText("(you)")).toBeVisible();
    await expect(memberRow(page, SUPPLIER_OWNER).getByRole("button", { name: /Remove/ })).toHaveCount(0);
    await expect(memberRow(page, SUP1001.sales).getByRole("combobox", { name: /Role for/ })).toBeVisible();
    const expired = team.invitations.find((i) => i.status === "expired");
    if (expired) await expect(inviteRow(page, expired.email)).toContainText("Invitation Expired");
    // Matrix follows the shared permission table: only the Owner manages the team; Sales can't archive/import.
    const matrix = screen.getByTestId("role-matrix");
    const teamRow = matrix.getByRole("row", { name: /Manage team/ });
    await expect(teamRow.locator('[data-role="owner"]')).toHaveAttribute("data-grant", "yes");
    await expect(teamRow.locator('[data-role="manager"]')).toHaveAttribute("data-grant", "no");
    const manageRow = matrix.getByRole("row", { name: /Archive, delete/ });
    await expect(manageRow.locator('[data-role="manager"]')).toHaveAttribute("data-grant", "yes");
    await expect(manageRow.locator('[data-role="sales"]')).toHaveAttribute("data-grant", "no");
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });

  test("@WF-037 invite validation: empty, malformed, already a member (409)", async ({ page }) => {
    await signIn(page, SUPPLIER_OWNER);
    await page.goto("/supplier/settings/team");
    const form = page.getByTestId("team-invite-form");
    await form.getByTestId("team-invite-send").click();
    await expect(form.getByText("Enter your colleague's email address.")).toBeVisible();
    await expect(form.getByTestId("team-invite-email")).toBeFocused();
    await form.getByTestId("team-invite-email").fill("not-an-email");
    await form.getByTestId("team-invite-send").click();
    await expect(form.getByText(/Enter an email address like/)).toBeVisible();
    await form.getByTestId("team-invite-email").fill(SUP1001.sales);
    await form.getByTestId("team-invite-send").click();
    await expect(form.getByRole("alert")).toBeVisible();
    await expectNoAxeViolations(page);
  });

  test("@WF-037 journey: invite → accept as a new account → member appears; resend, role change, remove, revoke", async ({
    page,
    browser,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const s = await createSupplier({ tag: "team-journey", level: "verified" });
    await signInFresh(page, s.owner.email);
    await page.goto("/supplier/settings/team");
    await expect(page.getByTestId("team-empty")).toBeVisible();

    const invitee = `new.colleague.${Date.now()}${Math.floor(Math.random() * 1e4)}@example.test`;
    const form = page.getByTestId("team-invite-form");
    await form.getByTestId("team-invite-email").fill(invitee);
    await pickOption(page, "Role", "Sales");
    await form.getByTestId("team-invite-send").click();
    await expect(page.getByText(`Invitation sent to ${invitee}`)).toBeVisible();
    await expect(inviteRow(page, invitee)).toContainText("Invited");

    // Resend rotates the token (TEAM-07): the first link stops working.
    const first = await invitationPath(invitee);
    await inviteRow(page, invitee).getByRole("button", { name: /Resend/ }).click();
    await expect(page.getByText(`Invitation re-sent to ${invitee}`)).toBeVisible();
    await expect.poll(() => invitationPath(invitee)).not.toBe(first);
    const link = await invitationPath(invitee);

    // The invitee opens the link in their own browser and creates the account (TEAM-08, TEAM-09).
    const ctx = await browser.newContext({ viewport: page.viewportSize() ?? undefined });
    const other = await ctx.newPage();
    await isolateClient(other);
    await other.goto(first);
    await expect(other.getByTestId("invite-invalid")).toBeVisible();
    await other.goto(link);
    const reg = other.getByTestId("invite-register");
    await expect(reg.getByTestId("invite-summary")).toContainText(s.companyName);
    await expect(reg.getByTestId("invite-summary")).toContainText("Sales");
    await reg.getByTestId("invite-name").fill("Nusrat Jahan (fictional)");
    await reg.getByTestId("invite-password").fill("Another-Horse-77!");
    await reg.getByRole("checkbox", { name: /I agree/ }).click();
    await reg.getByTestId("invite-register-submit").click();
    await expect(other.getByTestId("invite-joined")).toBeVisible();
    await other.getByTestId("invite-continue").click();
    await expect(other).toHaveURL(/\/supplier$/);
    await ctx.close();

    // The member appears for the Owner; the role changes after a named confirmation (TEAM-03).
    await page.reload();
    const row = page.locator(`[data-testid="team-member"][data-email="${invitee}"]`);
    await expect(row).toContainText("Nusrat Jahan");
    await expect(inviteRow(page, invitee)).toHaveCount(0);
    await row.getByRole("combobox", { name: /Role for/ }).click();
    await page.getByRole("option", { name: "Logistics", exact: true }).click();
    const dlg = page.getByRole("alertdialog");
    await expect(dlg).toContainText("Change Nusrat Jahan (fictional)'s role to Logistics?");
    await dlg.getByRole("button", { name: "Change Role" }).click();
    await expect(page.getByText("Nusrat Jahan (fictional) is now Logistics")).toBeVisible();

    // Remove (TEAM-04).
    await row.getByRole("button", { name: /Remove/ }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove Member" }).click();
    await expect(row).toHaveCount(0);

    // Revoke a fresh invitation (TEAM-05).
    const second = `second.${Date.now()}@example.test`;
    await form.getByTestId("team-invite-email").fill(second);
    await form.getByTestId("team-invite-send").click();
    await expect(inviteRow(page, second)).toBeVisible();
    await inviteRow(page, second).getByRole("button", { name: /Revoke/ }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Revoke Invitation" }).click();
    await expect(inviteRow(page, second)).toHaveCount(0);
    await expectNoAxeViolations(page);
  });

  test("@WF-037 a refused role change (last Owner, 409) keeps the dialog open with the reason", async ({ page }) => {
    await signIn(page, SUPPLIER_OWNER);
    await page.route("**/api/v1/supplier/team/members/*", (route) =>
      route.request().method() === "PATCH"
        ? route.fulfill({
            status: 409,
            contentType: "application/json",
            body: JSON.stringify({
              error: { code: "CONFLICT", message: "x", requestId: "req-e2e-owner", details: { reason: "last_owner" } },
            }),
          })
        : route.continue(),
    );
    await page.goto("/supplier/settings/team");
    const row = memberRow(page, SUP1001.manager);
    await row.getByRole("combobox", { name: /Role for/ }).click();
    await page.getByRole("option", { name: "Viewer", exact: true }).click();
    const dlg = page.getByRole("alertdialog");
    await dlg.getByRole("button", { name: "Change Role" }).click();
    await expect(dlg.getByRole("alert")).toContainText("needs at least one Owner");
    await expectNoAxeViolations(page);
    await dlg.getByRole("button", { name: "Cancel" }).click();
    await expect(row.getByRole("combobox", { name: /Role for/ })).toHaveText(/Manager/);
  });

  test("@WF-037 error state with reference and Try Again", async ({ page }) => {
    await signIn(page, SUPPLIER_OWNER);
    let fail = true;
    await page.route("**/api/v1/supplier/team", (route) =>
      fail
        ? route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({ error: { code: "INTERNAL_ERROR", message: "x", requestId: "req-e2e-team" } }),
          })
        : route.continue(),
    );
    await page.goto("/supplier/settings/team");
    const err = page.getByTestId("load-error");
    await expect(err).toContainText("We couldn't load team & access");
    await expect(err).toContainText("req-e2e-team");
    fail = false;
    await err.getByRole("button", { name: "Try Again" }).click();
    await expect(page.getByTestId("team-access")).toBeVisible();
  });

  test("@WF-037 only the Owner manages the team: Manager, Sales and buyers are denied (page and API)", async ({
    page,
  }) => {
    for (const email of [SUP1001.manager, SUP1001.sales]) {
      await signIn(page, email);
      await page.goto("/supplier/settings/team");
      await expect(page.getByTestId("permission-denied")).toBeVisible();
      await expect(page.getByTestId("team-access")).toHaveCount(0);
      expect((await page.request.get("/api/v1/supplier/team")).status()).toBe(403);
      if (email === SUP1001.manager) await expectNoAxeViolations(page);
      await page.context().clearCookies();
    }
    await signIn(page, BUYER_OWNER);
    await page.goto("/supplier/settings/team");
    await expect(page.getByTestId("team-access")).toHaveCount(0);
    expect((await page.request.get("/api/v1/supplier/team")).status()).toBe(403);
  });
});
