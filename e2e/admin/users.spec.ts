// WF-059 User Management list and WF-060 User detail / read-only impersonation (T1-26). Journeys run against the
// real app and database with freshly created staff (2FA enrolled) and fictional buyers; role boundaries prove what
// each staff role is offered, and the server refusals behind them.
import { expect, test } from "@playwright/test";
import { NEEDS_DB, NEEDS_STAFF_FIXTURE, REMOTE, STAFF_FIXTURE_AVAILABLE } from "../remote";
import { expectNoAxeViolations, expectNoHorizontalOverflow, isMobile } from "../design-system/helpers";
import { createUser } from "../auth/helpers";
import { namespacedEmail, releaseStaffFixtures } from "../auth/staff-api";

test.afterAll(async () => releaseStaffFixtures());
<<<<<<< HEAD
import { BUYER_OWNER, flagEnabled, signIn } from "../shell/helpers";
import { apiPost, auditRows, db, loaded, shown, makeBuyer, ready, staffPage } from "./fixtures";
=======
import { BUYER_OWNER, signIn } from "../shell/helpers";
import { apiPost, auditRows, db, expectSupportConsoleOnly, loaded, shown, makeBuyer, ready, staffPage } from "./fixtures";
>>>>>>> 7c081ac (test(d31): admin e2e follows approved rules)

test.describe("@WF-059 user management list", () => {
  test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);

  test("@WF-059 super admin sees the directory with tabs, filters and actions; axe and no overflow", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    await staffPage(page, ["super_admin"]);
    const buyer = await makeBuyer("list");
    await page.goto("/admin/users");
    await ready(page);
    await loaded(page);
    await expect(page.getByRole("heading", { level: 1, name: "User Management" })).toBeVisible();
    for (const t of ["All", "Buyers", "Supplier Users", "Staff", "Staff Invites"]) {
      await expect(page.getByRole("tab", { name: t, exact: true })).toBeVisible();
    }
    await expect(page.getByTestId("invite-staff")).toBeVisible();
    // AUSR-07 export (B-27 / B-53): the button shows only while FF_EXTRA_EXPORTS is on (Super Admin).
    await expect(page.getByTestId("export-users")).toHaveCount((await flagEnabled(page, "FF_EXTRA_EXPORTS")) ? 1 : 0);

    await page.getByTestId("users-search").fill(buyer.email);
    await page.getByTestId("users-search-submit").click();
    await loaded(page);
    await expect(shown(page.getByTestId("user-link").filter({ hasText: buyer.name }))).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });

  test("@WF-059 filtered-empty state offers Clear Filters", async ({ page }) => {
    // B-46 (approved D-31): a support-only user holds no Admin console; a Moderator views the directory.
    await staffPage(page, ["moderator"], "empty");
    await page.goto("/admin/users?q=no-such-person-zz9");
    await ready(page);
    await loaded(page);
    await expect(page.getByRole("heading", { name: "No users match these filters" })).toBeVisible();
    await shown(page.getByTestId("clear-filters")).click();
    await loaded(page);
    await expect(shown(page.getByTestId("user-link"))).toBeVisible();
    await expectNoAxeViolations(page);
  });

  test("@WF-059 operations suspends a buyer with a reason and named confirmation, then reactivates", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    await staffPage(page, ["operations"]);
    const buyer = await makeBuyer("suspend");
    await page.goto(`/admin/users?q=${encodeURIComponent(buyer.email)}`);
    await ready(page);
    await loaded(page);
    await shown(page.getByTestId("user-row-menu")).click();
    await page.getByTestId("user-action-suspend").click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog.getByRole("heading", { name: `Suspend ${buyer.name}?` })).toBeVisible();
    // Validation: reason required.
    await page.getByTestId("user-action-dialog-confirm").click();
    await expect(dialog.getByText("Enter a reason of at least 3 characters.")).toBeVisible();
    await page.getByTestId("user-action-dialog-reason").fill("Fictional e2e: chargeback pattern under review");
    await page.getByTestId("user-action-dialog-confirm").click();
    await expect(page.getByTestId("user-action-dialog-error")).toContainText(`Type ${buyer.email} to confirm.`);
    await page.getByTestId("user-action-dialog-typed").fill(buyer.email);
    await expectNoAxeViolations(page);
    await page.getByTestId("user-action-dialog-confirm").click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText(`${buyer.name} suspended`)).toBeVisible();
    await expect(shown(page.getByText("Suspended", { exact: true }))).toBeVisible();
    expect((await db.user.findUniqueOrThrow({ where: { id: buyer.id } })).status).toBe("suspended");
    expect((await auditRows("user.suspended", { entityId: buyer.id })).length).toBe(1);

    await shown(page.getByTestId("user-row-menu")).click();
    await page.getByTestId("user-action-reactivate").click();
    await page.getByTestId("user-action-dialog-reason").fill("Fictional e2e: review closed");
    await page.getByTestId("user-action-dialog-confirm").click();
    await expect(page.getByText(`${buyer.name} reactivated`)).toBeVisible();
    expect((await db.user.findUniqueOrThrow({ where: { id: buyer.id } })).status).toBe("active");
  });

  test("@WF-059 super admin invites staff, finds it in Staff Invites and revokes it", async ({ page }) => {
    await staffPage(page, ["super_admin"]);
    await page.goto("/admin/users");
    await ready(page);
    await page.getByTestId("invite-staff").click();
    const form = page.getByTestId("invite-staff-form");
    // Validation with the error summary.
    await page.getByTestId("invite-submit").click();
    await expect(page.getByTestId("error-summary")).toBeVisible();
    await expect(form.getByText("Choose at least one role.")).toBeVisible();
    // Remotely the invitee address is in a tracked TSUP namespace, so TSUP-04 removes the revoked invitation.
    const email = namespacedEmail("invitee", "adm-invite", `adm-invite.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}@example.test`);
    await page.getByTestId("invite-name").fill("Invitee (fictional)");
    await page.getByTestId("invite-email").fill(email);
    await form.getByRole("checkbox", { name: /Moderator/ }).click();
    await expectNoAxeViolations(page);
    await page.getByTestId("invite-submit").click();
    await expect(page.getByText(`Invitation sent to ${email}`)).toBeVisible();
    await expect(page.getByRole("tab", { name: "Staff Invites" })).toHaveAttribute("aria-selected", "true");
    await loaded(page);
    const invites = page.getByTestId("staff-invites");
    await expect(shown(invites.getByText(email))).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    await invites.getByRole("button", { name: `Revoke invitation to ${email}` }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Revoke Invitation" }).click();
    await expect(page.getByText(`Invitation to ${email} revoked`)).toBeVisible();
    await expect(invites.getByText(email)).toHaveCount(0);
  });

  test("@WF-059 roles without suspend or staff management get a read-only directory", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    await staffPage(page, ["finance"]);
    await makeBuyer("ro");
    await page.goto("/admin/users");
    await ready(page);
    await loaded(page);
    await expect(page.getByRole("heading", { level: 1, name: "User Management" })).toBeVisible();
    await expect(page.getByTestId("invite-staff")).toHaveCount(0);
    await expect(page.getByRole("tab", { name: "Staff Invites" })).toHaveCount(0);
    await expect(page.getByTestId("user-row-menu")).toHaveCount(0);
    // The server refuses what the UI does not offer.
    const anyUser = await db.user.findFirstOrThrow({ where: { email: BUYER_OWNER } });
    expect(await apiPost(page, `/api/v1/admin/users/${anyUser.id}/suspend`, { reason: "not allowed" })).toEqual({
      status: 403,
      reason: "missing_permission",
    });
    expect((await page.request.get("/api/v1/admin/staff-invitations")).status()).toBe(403);
  });
});

test.describe("@WF-059 @WF-060 customers are denied", () => {
  test("@WF-059 @WF-060 a buyer gets Permission Denied on the user pages", async ({ page }) => {
    await signIn(page, BUYER_OWNER);
    for (const path of ["/admin/users", "/admin/users/00000000-0000-4000-8000-000000000000"]) {
      await page.goto(path);
      await expect(page.getByTestId("permission-denied")).toBeVisible();
      await expect(page.getByRole("heading", { name: "You don't have access" })).toBeVisible();
    }
    expect((await page.request.get("/api/v1/admin/users")).status()).toBe(403);
  });
});

test.describe("@WF-060 user detail and read-only impersonation", () => {
  test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);

  test("@WF-060 a Support agent views as a buyer read-only (support-only: no Admin console, B-46), writes are refused, End Session returns to the user", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const buyer = await makeBuyer("imp");
    // B-46 (approved D-31, FF_SUPPORT_NO_ADMIN_CONSOLE): a support-only agent holds no Admin console, so WF-060 is
    // denied to them at the shell; IMP-01 itself still admits the Support role (CLAUDE.md: Super Admin and Support).
    await staffPage(page, ["support"], "imp-only");
    await page.goto(`/admin/users/${buyer.id}`);
    await ready(page);
    await expectSupportConsoleOnly(page);
    await expect(page.getByTestId("impersonate")).toHaveCount(0);
    await page.context().clearCookies();
    // A Support agent who also holds another staff role keeps the Admin console and views as the user from WF-060.
    // Moderator adds only read access to users (no suspend, no impersonation of its own).
    await staffPage(page, ["support", "moderator"], "imp");
    await page.goto(`/admin/users/${buyer.id}`);
    await ready(page);
    await loaded(page);
    await expect(page.getByRole("heading", { level: 1, name: buyer.name })).toBeVisible();
    await expect(page.getByText("Impersonation is limited to Super Admin and Support roles")).toBeVisible();
    // Support may only send a reset link, never suspend.
    await expect(page.getByTestId("action-suspend")).toHaveCount(0);
    await expect(page.getByTestId("action-reset")).toHaveText("Send Reset Password Link");
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    await page.getByTestId("impersonate").click();
    await expect(page.getByRole("heading", { name: `View as ${buyer.name}?` })).toBeVisible();
    await page.getByTestId("impersonate-dialog-reason").fill("Fictional e2e: ticket TKT-0001 dashboard question");
    await expectNoAxeViolations(page);
    await page.getByTestId("impersonate-dialog-confirm").click();

    await expect(page).toHaveURL(/\/buyer$/);
    const banner = page.getByTestId("impersonation-banner");
    await expect(banner).toBeVisible();
    await expect(banner).toContainText(`You are viewing as ${buyer.name}`);
    await expect(page.getByTestId("impersonation-end")).toBeVisible();
    // Read-only: a write as the user is refused by the API (BR-IMP-02).
    expect(await apiPost(page, "/api/v1/notifications/read-all", {})).toEqual({
      status: 403,
      reason: "impersonation_read_only",
    });
    const started = await auditRows("impersonation.started");
    expect(started.some((r) => (r.metadata as { targetUserId?: string } | null)?.targetUserId === buyer.id)).toBe(true);
    await expectNoAxeViolations(page);

    await ready(page);
    await page.getByTestId("impersonation-end").click();
    await expect(page).toHaveURL(new RegExp(`/admin/users/${buyer.id}$`));
    await expect(page.getByTestId("impersonation-banner")).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1, name: buyer.name })).toBeVisible();
    const ended = await auditRows("impersonation.ended");
    expect(ended.some((r) => (r.metadata as { targetUserId?: string } | null)?.targetUserId === buyer.id)).toBe(true);
  });

  test("@WF-060 moderator, verification, finance and operations cannot impersonate (UI and API)", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const buyer = await makeBuyer("noimp");
    for (const role of ["moderator", "verification", "finance", "operations"] as const) {
      await page.context().clearCookies();
      await staffPage(page, [role]);
      await page.goto(`/admin/users/${buyer.id}`);
      await ready(page);
      await loaded(page);
      await expect(page.getByRole("heading", { level: 1, name: buyer.name }), role).toBeVisible();
      await expect(page.getByTestId("impersonate"), role).toHaveCount(0);
      const r = await apiPost(page, "/api/v1/admin/impersonation", {
        targetUserId: buyer.id,
        reason: "not allowed for this role",
      });
      expect(r, role).toEqual({ status: 403, reason: "missing_permission" });
      if (role === "operations") {
        await expect(page.getByTestId("action-suspend")).toBeVisible();
        await expect(page.getByTestId("action-reset")).toHaveText("Reset Access");
      } else {
        await expect(page.getByTestId("action-suspend"), role).toHaveCount(0);
      }
    }
  });

  test("@WF-060 super admin changes a staff member's roles and deactivates the account", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.skip(isMobile(page) && page.viewportSize()!.width < 390, "one mobile width covers the dialogs");
    await staffPage(page, ["super_admin"]);
    const created = await createUser({ tag: "adm-staff-target", name: "Staff Target (fictional)", staffRoles: ["support"] });
    const target = { id: created.id, email: created.email, name: "Staff Target (fictional)" };
    await page.goto(`/admin/users/${target.id}`);
    await ready(page);
    await loaded(page);
    await expect(page.getByTestId("staff-roles")).toContainText("Support Agent");
    await page.getByTestId("action-roles").click();
    await page.getByTestId("roles-dialog").getByRole("checkbox", { name: "Moderator" }).click();
    await page.getByTestId("roles-dialog-reason").fill("Fictional e2e: covering moderation");
    await page.getByTestId("roles-dialog-confirm").click();
    await expect(page.getByText("Staff roles saved")).toBeVisible();
    await expect(page.getByTestId("staff-roles")).toContainText("Moderator");

    await page.getByTestId("action-deactivate").click();
    await page.getByTestId("deactivate-dialog-reason").fill("Fictional e2e: left the company");
    await page.getByTestId("deactivate-dialog-typed").fill(target.email);
    await page.getByTestId("deactivate-dialog-confirm").click();
    await expect(page.getByText(`${target.name} deactivated`)).toBeVisible();
    expect((await db.user.findUniqueOrThrow({ where: { id: target.id } })).status).toBe("deactivated");
  });

  test("@WF-060 an unknown user shows the not-found state", async ({ page }) => {
    // B-46 (approved D-31): a support-only user holds no Admin console; a Moderator views users.
    await staffPage(page, ["moderator"], "notfound");
    await page.goto("/admin/users/00000000-0000-4000-8000-000000000000");
    await ready(page);
    await expect(page.getByTestId("not-found")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "We couldn't find this record" })).toBeVisible();
  });
});

test.describe("@WF-059 session expired", () => {
  test.skip(REMOTE, NEEDS_DB);
  test("@WF-059 a staff session that ends sends the next list load to the staff sign-in with the timeout reason", async ({ page }) => {
    // B-46 (approved D-31): a support-only user holds no Admin console; a Moderator views the directory.
    const u = await staffPage(page, ["moderator"], "expired");
    await page.goto("/admin/users");
    await ready(page);
    await loaded(page);
    await db.session.deleteMany({ where: { userId: u.id } });
    // An in-page reload of the list (filter change, no navigation) meets the ended session.
    await page.getByRole("combobox", { name: "Status" }).click();
    await page.getByRole("option", { name: "Suspended" }).click();
    // The console reacts to the 401 (SESSION_EXPIRED_EVENT): back to the staff sign-in with the timeout reason
    // and a next link to this page (spec 10 session-expired for staff, WF-076).
    await expect(page).toHaveURL(/\/admin\/sign-in\?next=%2Fadmin%2Fusers.*reason=timeout/);
    await expect(page.getByTestId("admin-users")).toHaveCount(0);
  });
});
