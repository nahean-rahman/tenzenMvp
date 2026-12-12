// WF-029 Buyer Profile & Account Settings (T2-24): /buyer/settings/{profile,company,addresses,team,security,
// notifications,region}. Role journeys (Owner edits; Manager and Viewer read-only), supplier-only and staff denied,
// the 409 stale-version banner on the company form, axe and horizontal overflow at every project width.
// Read-only checks use the seed team of BUY-2001 (docs/DATABASE_SCHEMA.md "Seed accounts"); journeys that change data
// create their own fictional buyer in the run's throwaway database and skip remotely (NEEDS_DB).
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { createUser, db, isolateClient, totp, TEST_PASSWORD } from "../auth/helpers";
import { enrolledStaffSession, releaseStaffFixtures } from "../auth/staff-api";
import { NEEDS_DB, NEEDS_STAFF_FIXTURE, REMOTE, STAFF_FIXTURE_AVAILABLE, submitAuthForm } from "../remote";
import {
  BUYER_OWNER,
  SUPPLIER_OWNER,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  pickOption,
  signIn,
  signInFresh,
} from "../supplier/helpers";

// T6-17: TSUP-04 removes this worker's staff fixture namespaces (no-op without the test-support API).
test.afterAll(async () => releaseStaffFixtures());

const MANAGER = "jonas.weber@example.test"; // BUY-2001 manager
const VIEWER = "lena.fischer@example.test"; // BUY-2001 viewer
const TABS = [
  { path: "profile", testId: "profile-settings" },
  { path: "company", testId: "company-settings" },
  { path: "addresses", testId: "addresses-settings" },
  { path: "team", testId: "team-settings" },
  { path: "security", testId: "security-settings" },
  { path: "notifications", testId: "notification-settings" },
  { path: "region", testId: "region-settings" },
] as const;
const WIDE = "chromium-1280";

// Own client IP per test: public and account pages share the per-IP rate classes (QA T2-28/T2-29).
test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

async function freshOwner(page: Page, tag: string) {
  const u = await createUser({ tag, name: "Greta Hansen (fictional)", buyerCompany: true });
  const m = await db.membership.findFirstOrThrow({ where: { userId: u.id, companyKind: "buyer" } });
  // Complete the contact fields onboarding (ONB-01) would have set, so the company form starts valid.
  await db.buyerCompany.update({
    where: { id: m.buyerCompanyId! },
    data: {
      contactName: "Greta Hansen (fictional)",
      contactPhone: "+494030091122",
      contactEmail: u.email,
    },
  });
  await signInFresh(page, u.email);
  return { ...u, companyId: m.buyerCompanyId! };
}

test.describe("@WF-029 buyer settings", () => {
  test("@WF-029 every tab renders for the Owner with the tab strip, no overflow and no axe violations", async ({
    page,
  }) => {
    await signIn(page, BUYER_OWNER);
    await page.goto("/buyer/settings");
    await expect(page).toHaveURL(/\/buyer\/settings\/profile$/);
    for (const t of TABS) {
      await page.goto(`/buyer/settings/${t.path}`);
      await expect(page.getByRole("heading", { level: 1, name: "Account Settings" })).toBeVisible();
      await expect(page.getByTestId(t.testId)).toBeVisible();
      if (t.path === "notifications") {
        // A11Y-08: the card's region name does not repeat another landmark's ("Notifications").
        await expect(page.getByRole("region", { name: "Notification preferences" })).toHaveCount(1);
      }
      const current = page.getByTestId("settings-nav").locator('a[aria-current="page"]');
      await expect(current).toHaveAttribute("href", `/buyer/settings/${t.path}`);
      // UX-16: the open tab is scrolled fully into the strip's visible part at every width (375 included).
      await expect
        .poll(() =>
          current.evaluate((a) => {
            const strip = a.closest("ul")!.getBoundingClientRect();
            const r = a.getBoundingClientRect();
            return r.left >= strip.left - 0.5 && r.right <= strip.right + 0.5;
          }),
        )
        .toBe(true);
      await expectNoHorizontalOverflow(page);
      await expectNoAxeViolations(page);
    }
  });

  test("@WF-029 the Owner sees edit controls; the API data drives the team and company (BUY-01, BTEAM-01)", async ({
    page,
  }) => {
    await signIn(page, BUYER_OWNER);
    const company = await (await page.request.get("/api/v1/buyer/company")).json();
    expect(company.canEdit).toBe(true);
    await page.goto("/buyer/settings/company");
    await expect(page.getByTestId("company-name")).toHaveValue(company.name);
    await expect(page.getByTestId("company-name")).toBeEnabled();
    await expect(page.getByTestId("company-read-only")).toHaveCount(0);
    await expect(page.getByTestId("company-save")).toBeVisible();

    const team = await (await page.request.get("/api/v1/buyer/team")).json();
    expect(team.canManage).toBe(true);
    await page.goto("/buyer/settings/team");
    await expect(page.getByTestId("team-member")).toHaveCount(team.members.length);
    await expect(page.getByTestId("team-invitation")).toHaveCount(team.invitations.length);
    await expect(page.getByTestId("team-invite-form")).toBeVisible();
    await expect(
      page.locator(`[data-testid="team-member"][data-email="${BUYER_OWNER}"]`),
    ).toContainText("(you)");
    const matrix = page.getByTestId("role-matrix").getByRole("row", { name: /Manage team/ });
    await expect(matrix.locator('[data-role="owner"]')).toHaveAttribute("data-grant", "yes");
    await expect(matrix.locator('[data-role="manager"]')).toHaveAttribute("data-grant", "no");
  });

  for (const [role, email] of [
    ["Manager", MANAGER],
    ["Viewer", VIEWER],
  ] as const) {
    test(`@WF-029 a ${role} sees company, addresses and team read-only and the API refuses edits (403)`, async ({
      page,
    }) => {
      await signIn(page, email);
      await page.goto("/buyer/settings/company");
      await expect(page.getByTestId("company-read-only")).toBeVisible();
      await expect(page.getByTestId("company-name")).toBeDisabled();
      await expect(page.getByTestId("company-save")).toHaveCount(0);
      await expectNoAxeViolations(page);

      await page.goto("/buyer/settings/addresses");
      await expect(page.getByTestId("addresses-read-only")).toBeVisible();
      await expect(page.getByTestId("address-add")).toHaveCount(0);
      await expect(page.getByRole("button", { name: /^Delete / })).toHaveCount(0);

      await page.goto("/buyer/settings/team");
      await expect(page.getByTestId("team-read-only")).toBeVisible();
      await expect(page.getByTestId("team-invite-form")).toHaveCount(0);
      await expect(page.getByRole("combobox", { name: /Role for/ })).toHaveCount(0);
      await expect(page.getByRole("button", { name: /^(Remove|Resend|Revoke)/ })).toHaveCount(0);
      await expectNoHorizontalOverflow(page);

      // Own profile stays editable for every role.
      await page.goto("/buyer/settings/profile");
      await expect(page.getByTestId("profile-name")).toBeEnabled();

      const origin = new URL(page.url()).origin;
      const c = await (await page.request.get("/api/v1/buyer/company")).json();
      expect(c.canEdit).toBe(false);
      const patch = await page.request.patch("/api/v1/buyer/company", {
        headers: { origin },
        data: { version: c.version, name: "Not Allowed GmbH" },
      });
      expect(patch.status()).toBe(403);
      const invite = await page.request.post("/api/v1/buyer/team/invitations", {
        headers: { origin },
        data: { email: "nobody@example.test", role: "viewer" },
      });
      expect(invite.status()).toBe(403);
    });
  }

  test("@WF-029 guests are sent to sign in; supplier-only and staff users get permission denied", async ({
    page,
  }) => {
    const res = await page.goto("/buyer/settings/company");
    expect(res?.status()).toBeLessThan(500);
    await expect(page).toHaveURL(/\/auth\/sign-in\?next=%2Fbuyer%2Fsettings%2Fcompany/);

    await signIn(page, SUPPLIER_OWNER);
    for (const p of ["profile", "company", "team"]) {
      await page.goto(`/buyer/settings/${p}`);
      await expect(page.getByTestId("permission-denied")).toBeVisible();
      await expect(page.getByTestId("buyer-settings")).toHaveCount(0);
    }
    expect((await page.request.get("/api/v1/buyer/company")).status()).toBe(403);
    await expectNoAxeViolations(page);
  });

  test("@WF-029 staff without a buyer company are denied", async ({ page }) => {
    test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);
    test.skip(test.info().project.name !== WIDE, "role boundary, one width is enough");
    await isolateClient(page);
    await enrolledStaffSession(page, ["support"], "wf029-staff");
    await page.goto("/buyer/settings/team");
    await expect(page.getByTestId("permission-denied")).toBeVisible();
    expect((await page.request.get("/api/v1/buyer/team")).status()).toBe(403);
  });
});

test.describe("@WF-029 buyer settings journeys", () => {
  test.skip(REMOTE, NEEDS_DB);

  test("@WF-029 the Owner saves the company profile; validation errors; 409 shows the conflict banner (BUY-02)", async ({
    page,
  }) => {
    const o = await freshOwner(page, "wf029-company");
    await page.goto("/buyer/settings/company");
    const name = page.getByTestId("company-name");
    await name.fill("");
    await page.getByTestId("company-save").click();
    await expect(page.getByTestId("error-summary")).toBeVisible();
    await expect(name).toBeFocused();

    await name.fill("Elbe Living GmbH (fictional)");
    await page.getByLabel("City").fill("Hamburg");
    await expect(page.getByTestId("company-bar")).toHaveAttribute("data-dirty", "true");
    await page.getByTestId("company-save").click();
    await expect(page.getByText("Company profile saved")).toBeVisible();
    const saved = await db.buyerCompany.findUniqueOrThrow({ where: { id: o.companyId } });
    expect(saved.name).toBe("Elbe Living GmbH (fictional)");
    expect(saved.city).toBe("Hamburg");
    await expect(page.getByTestId("company-bar")).toHaveAttribute("data-dirty", "false");

    // Someone else saves first: the stale version answers 409 and the banner takes focus.
    await name.fill("Elbe Living Stale Edit (fictional)");
    await db.buyerCompany.update({
      where: { id: o.companyId },
      data: { version: { increment: 1 }, name: "Changed Elsewhere GmbH (fictional)" },
    });
    await page.getByTestId("company-save").click();
    const conflict = page.locator("[data-conflict]");
    await expect(conflict).toContainText("Someone else changed your company profile");
    await expect(conflict).toBeFocused();
    await expectNoAxeViolations(page);
    await conflict.getByRole("button", { name: "Reload Latest Version" }).click();
    await expect(conflict).toHaveCount(0);
    await expect(name).toHaveValue("Changed Elsewhere GmbH (fictional)");
  });

  test("@WF-029 leaving with unsaved changes asks first", async ({ page }) => {
    await freshOwner(page, "wf029-unsaved");
    await page.goto("/buyer/settings/profile");
    await page.getByTestId("profile-name").fill("Greta Edited (fictional)");
    await expect(page.getByTestId("profile-bar")).toContainText("You have unsaved changes");
    await page.getByTestId("settings-nav").getByRole("link", { name: "Company" }).click();
    const dialog = page.getByRole("dialog").or(page.getByRole("alertdialog"));
    await expect(dialog).toBeVisible();
    await expect(page).toHaveURL(/\/buyer\/settings\/profile$/);
    await page.keyboard.press("Escape");
    await page.getByTestId("profile-discard").click();
    await expect(page.getByTestId("profile-name")).toHaveValue("Greta Hansen (fictional)");
  });

  test("@WF-029 browser Back with unsaved changes asks first; Keep Editing stays, Discard leaves; saved or clean forms leave quietly (T4-15)", async ({
    page,
  }) => {
    await freshOwner(page, "wf029-back");
    const dlg = page.getByRole("alertdialog", { name: "Discard unsaved changes?" });
    const nav = page.getByTestId("settings-nav");
    const name = page.getByTestId("profile-name");
    const path = () => new URL(page.url()).pathname;
    const native: string[] = [];
    page.on("dialog", (d) => {
      native.push(d.type());
      void d.dismiss();
    });
    const toProfile = async () => {
      await nav.getByRole("link", { name: "My Details" }).click();
      await page.waitForURL((url) => url.pathname === "/buyer/settings/profile");
      await expect(name).toBeVisible();
    };

    // 1) Nothing unsaved: Back after in-app navigation leaves with no prompt.
    await page.goto("/buyer/settings/company");
    await expect(page.getByTestId("company-settings")).toBeVisible();
    await toProfile();
    await page.goBack();
    await page.waitForURL((url) => url.pathname === "/buyer/settings/company");
    await expect(page.getByTestId("company-settings")).toBeVisible();
    await expect(dlg).toHaveCount(0);

    // 2) Unsaved edit: Back asks; Keep Editing stays with the edit and the URL restored.
    await toProfile();
    await name.fill("Greta Edited (fictional)");
    await expect(page.getByTestId("profile-bar")).toContainText("You have unsaved changes");
    await page.goBack();
    await expect(dlg).toBeVisible();
    await expect(dlg.getByRole("button", { name: "Keep Editing" })).toBeFocused();
    await expect.poll(path).toBe("/buyer/settings/profile");
    await expectNoAxeViolations(page);
    await dlg.getByRole("button", { name: "Keep Editing" }).click();
    await expect(dlg).toBeHidden();
    await expect(name).toHaveValue("Greta Edited (fictional)");
    expect(path()).toBe("/buyer/settings/profile");

    // Back again asks again; Discard Changes completes it (one entry back, to Company).
    await page.goBack();
    await expect(dlg).toBeVisible();
    await dlg.getByRole("button", { name: "Discard Changes" }).click();
    await page.waitForURL((url) => url.pathname === "/buyer/settings/company");
    await expect(page.getByTestId("company-settings")).toBeVisible();
    await expect(dlg).toHaveCount(0);

    // 3) After saving, Back leaves quietly and no guard entry is left behind.
    await toProfile();
    await name.fill("Greta Saved (fictional)");
    await page.getByTestId("profile-save").click();
    await expect(page.getByText("Your details were saved")).toBeVisible();
    await page.goBack();
    await page.waitForURL((url) => url.pathname === "/buyer/settings/company");
    await expect(page.getByTestId("company-settings")).toBeVisible();
    await expect(dlg).toHaveCount(0);
    expect(native).toEqual([]);
  });

  test("@WF-029 profile, language & region and notifications save (ME-03, NPREF-02)", async ({
    page,
  }) => {
    const o = await freshOwner(page, "wf029-profile");
    await page.goto("/buyer/settings/profile");
    await page.getByTestId("profile-phone").fill("12345");
    await page.getByTestId("profile-save").click();
    await expect(page.getByText(/Enter the number with its country code/).first()).toBeVisible();
    await page.getByTestId("profile-name").fill("Greta Hansen-Lund (fictional)");
    await page.getByTestId("profile-phone").fill("+49 40 3009 1122");
    await page.getByTestId("profile-save").click();
    await expect(page.getByText("Your details were saved")).toBeVisible();
    const u = await db.user.findUniqueOrThrow({ where: { id: o.id } });
    expect(u.name).toBe("Greta Hansen-Lund (fictional)");
    expect(u.phone).toBe("+494030091122");

    await page.goto("/buyer/settings/region");
    // BR-ACC-16: the Units control exactly while FF_UNIT_PREFERENCE is on (journey: d31-unit-preference.spec.ts).
    const unitsOn = (
      (await (await page.request.get("/api/v1/config")).json()) as { features: Record<string, boolean> }
    ).features.FF_UNIT_PREFERENCE;
    await expect(page.getByRole("combobox", { name: /Units/ })).toHaveCount(unitsOn ? 1 : 0);
    await pickOption(page, /Display currency/, /^BDT/);
    await page.getByTestId("region-save").click();
    await expect(page.getByText("Language and region saved")).toBeVisible();
    expect((await db.user.findUniqueOrThrow({ where: { id: o.id } })).currency).toBe("BDT");

    await page.goto("/buyer/settings/notifications");
    const row = page.locator('[data-testid="npref-row"]').first();
    const event = await row.getAttribute("data-event");
    await row.getByRole("checkbox").nth(1).click();
    await page.getByTestId("npref-save").click();
    await expect(page.getByText("Notification settings saved")).toBeVisible();
    const pref = await db.notificationPreference.findFirstOrThrow({
      where: { userId: o.id, eventKey: event! },
    });
    expect(pref.emailEnabled).toBe(false);
    await page.reload();
    await expect(
      page.locator(`[data-testid="npref-row"][data-event="${event}"]`).getByRole("checkbox").nth(1),
    ).not.toBeChecked();
  });

  test("@WF-029 addresses: empty, add with default, make another default, delete (BUY-03..06)", async ({
    page,
  }) => {
    const o = await freshOwner(page, "wf029-addr");
    await page.goto("/buyer/settings/addresses");
    await expect(page.getByTestId("addresses-empty")).toBeVisible();

    const add = async (label: string, isDefault: boolean) => {
      await page.getByTestId("address-add").click();
      const form = page.getByTestId("address-form");
      await form.getByTestId("address-save").click();
      await expect(form.getByTestId("error-summary")).toBeVisible();
      await form.getByTestId("address-label").fill(label);
      await form.getByTestId("address-line1").fill("Am Sandtorkai 41");
      await form.getByTestId("address-city").fill("Hamburg");
      const country = form.getByRole("combobox", { name: /Country/ });
      await country.fill("Germ");
      await page.getByRole("option", { name: "Germany" }).click();
      if (isDefault) await form.getByRole("checkbox", { name: /default ship-to/ }).click();
      await form.getByTestId("address-save").click();
      await expect(page.getByText(`${label} was added`)).toBeVisible();
    };
    await add("Hamburg warehouse", true);
    const first = page.locator('[data-testid="address-card"][data-label="Hamburg warehouse"]');
    await expect(first.getByTestId("address-default")).toBeVisible();
    await add("Bremen depot", false);
    const second = page.locator('[data-testid="address-card"][data-label="Bremen depot"]');
    await expect(second.getByTestId("address-default")).toHaveCount(0);

    await second.getByRole("button", { name: /Make Default/ }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Make Default" }).click();
    await expect(second.getByTestId("address-default")).toBeVisible();
    await expect(first.getByTestId("address-default")).toHaveCount(0);
    const defaults = await db.address.count({
      where: { buyerCompanyId: o.companyId, isDefault: true, deletedAt: null },
    });
    expect(defaults).toBe(1);

    await first.getByRole("button", { name: /^Delete/ }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete Address" }).click();
    await expect(first).toHaveCount(0);
    await expect(page.locator(":focus")).toBeVisible();
    await expectNoAxeViolations(page);
    await expectNoHorizontalOverflow(page);
  });

  test("@WF-029 team: invite, resend, revoke; a manager's role change and removal (BTEAM-02..06)", async ({
    page,
  }) => {
    const o = await freshOwner(page, "wf029-team");
    await page.goto("/buyer/settings/team");
    await expect(page.getByTestId("team-empty")).toBeVisible();
    const form = page.getByTestId("team-invite-form");
    await form.getByTestId("team-invite-send").click();
    await expect(form.getByText("Enter your colleague's email address.")).toBeVisible();
    await expect(form.getByTestId("team-invite-email")).toBeFocused();

    const invitee = `buyer.colleague.${Date.now()}${Math.floor(Math.random() * 1e4)}@example.test`;
    await form.getByTestId("team-invite-email").fill(invitee);
    await form.getByTestId("team-invite-send").click();
    await expect(page.getByText(`Invitation sent to ${invitee}`)).toBeVisible();
    const row = page.locator(`[data-testid="team-invitation"][data-email="${invitee}"]`);
    await expect(row).toContainText("Manager");
    await form.getByTestId("team-invite-email").fill(invitee);
    await form.getByTestId("team-invite-send").click();
    await expect(form.getByText(/already a member or has a pending invitation/)).toBeVisible();

    await row.getByRole("button", { name: /Resend/ }).click();
    await expect(page.getByText(`Invitation re-sent to ${invitee}`)).toBeVisible();
    await row.getByRole("button", { name: /Revoke/ }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Revoke Invitation" }).click();
    await expect(row).toHaveCount(0);

    // A teammate added directly: change their role, then remove them.
    const mate = await createUser({ tag: "wf029-mate", name: "Jan Peters (fictional)" });
    await db.membership.create({
      data: {
        id: randomUUID(),
        userId: mate.id,
        companyKind: "buyer",
        buyerCompanyId: o.companyId,
        role: "viewer",
      },
    });
    await page.reload();
    const mateRow = page.locator(`[data-testid="team-member"][data-email="${mate.email}"]`);
    await pickOption(page, "Role for Jan Peters (fictional)", "Manager");
    await page.getByRole("alertdialog").getByRole("button", { name: "Change Role" }).click();
    await expect(page.getByText("Jan Peters (fictional) is now Manager")).toBeVisible();
    await mateRow.getByRole("button", { name: /Remove/ }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove Member" }).click();
    await expect(mateRow).toHaveCount(0);
    await expectNoAxeViolations(page);
  });

  test("@WF-029 security: change password, sessions, turn two-factor on and off (AUTH-09/10, AUTH-12..15)", async ({
    page,
  }) => {
    test.skip(test.info().project.name !== WIDE, "account security journey, one width is enough");
    await freshOwner(page, "wf029-sec");
    await page.goto("/buyer/settings/security");
    const pw = page.getByTestId("password-form");
    await pw
      .getByRole("textbox", { name: "Current password", exact: true })
      .fill("not-my-password");
    await pw.getByRole("textbox", { name: "New password", exact: true }).fill("Another-Horse-77!");
    await pw
      .getByRole("textbox", { name: "Confirm new password", exact: true })
      .fill("Another-Horse-77!");
    await pw.getByTestId("password-save").click();
    await expect(pw.getByText("That isn't your current password.")).toBeVisible();
    await pw.getByRole("textbox", { name: "Current password", exact: true }).fill(TEST_PASSWORD);
    await pw.getByTestId("password-save").click();
    await expect(page.getByText("Password changed")).toBeVisible();

    const current = page.locator('[data-testid="session-row"][data-current="true"]');
    await expect(current).toContainText("This device");
    await expect(current.getByRole("button", { name: /Sign Out/ })).toHaveCount(0);

    await page.getByTestId("two-factor-enable").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("textbox", { name: "Password", exact: true }).fill("Another-Horse-77!");
    await submitAuthForm(page, dialog.getByRole("button", { name: "Continue" }), "/two-factor/enable");
    const key = (await dialog.getByTestId("two-factor-setup-key").innerText()).replace(/\s/g, "");
    await dialog.getByTestId("two-factor-code").fill("000000");
    await dialog.getByTestId("two-factor-confirm").click();
    await expect(dialog.getByText(/That code didn't match/)).toBeVisible();
    await dialog.getByTestId("two-factor-code").fill(totp(key));
    await dialog.getByTestId("two-factor-confirm").click();
    await expect(dialog.getByTestId("backup-codes")).toBeVisible();
    await expectNoAxeViolations(page);
    await dialog.getByTestId("two-factor-done").click();
    await expect(page.getByTestId("two-factor-status")).toHaveText("On");
    await expect(page.getByTestId("two-factor-disable")).toBeFocused();

    await page.getByTestId("two-factor-disable").click();
    await page
      .getByRole("dialog")
      .getByRole("textbox", { name: "Password", exact: true })
      .fill("Another-Horse-77!");
    await page.getByTestId("two-factor-disable-confirm").click();
    await expect(page.getByTestId("two-factor-status")).toHaveText("Recommended");
  });
});
