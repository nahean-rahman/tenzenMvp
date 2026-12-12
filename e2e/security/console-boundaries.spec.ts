// M0 permission boundaries through the running app (QA). The server-side matrix lives in
// tests/api/permission-boundaries.api.test.ts; these checks prove the same boundaries hold for real page loads and
// real browser requests (guards run in the layouts, not in the UI).
import { expect, test, type Page } from "@playwright/test";
import { NEEDS_STAFF_FIXTURE, STAFF_FIXTURE_AVAILABLE, submitAuthForm } from "../remote";
import {
  TEST_PASSWORD,
  enrolStaffViaUi,
  isolateClient,
  ready,
} from "../auth/helpers";
import { enrolledStaffSession, newStaffAccount, releaseStaffFixtures } from "../auth/staff-api";
import {
  BUYER_OWNER,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  getMe,
  hydrated,
  signIn,
} from "../shell/helpers";

/** URL ends with the given path + query, matched literally. */
const endsWith = (s: string) => new RegExp(`${s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);

async function expectDenied(page: Page, path: string, exit: { name: RegExp | string; href: string }) {
  await page.goto(path);
  const denied = page.getByTestId("permission-denied");
  await expect(denied).toBeVisible();
  await expect(denied.getByRole("heading", { name: "You don't have access" })).toBeVisible();
  // Nothing of the guarded area leaks: no sidebar, no section navigation.
  await expect(page.getByTestId("portal-sidebar")).toHaveCount(0);
  await expect(denied.getByRole("link", { name: exit.name })).toHaveAttribute("href", exit.href);
}

test.describe("@WF-056 @WF-076 console guards for visitors", () => {
  test("@WF-056 @WF-076 visitors are sent to each console's own sign-in with next, deep links included", async ({
    page,
  }) => {
    for (const [path, signInPath] of [
      ["/admin", "/admin/sign-in"],
      ["/admin/users", "/admin/sign-in"],
      ["/admin/finance/settlements", "/admin/sign-in"],
      ["/support", "/support/sign-in"],
      ["/support/tickets", "/support/sign-in"],
    ] as const) {
      await page.goto(path);
      await expect(page, path).toHaveURL(endsWith(`${signInPath}?next=${encodeURIComponent(path)}`));
      await expect(page.getByTestId("portal-topbar")).toHaveCount(0);
    }
    // The staff APIs behind the consoles answer 401, not data.
    expect((await page.request.get("/api/v1/me")).status()).toBe(401);
    expect((await page.request.get("/api/v1/notifications")).status()).toBe(401);
  });
});

test.describe("@WF-115 customers cannot enter the staff consoles", () => {
  test("@WF-115 a buyer sees Permission Denied on /admin and /support and the supplier set-up prompt on /supplier", async ({
    page,
  }) => {
    await signIn(page, BUYER_OWNER);
    const me = await getMe(page);
    const own = me.workspaces[0]!;
    for (const path of ["/admin", "/admin/users", "/support", "/support/tickets"]) {
      await expectDenied(page, path, { name: `Go to ${own.label}`, href: own.homePath });
    }
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    // A buyer without a supplier company is offered supplier onboarding, not the portal.
    await expectDenied(page, "/supplier", {
      name: "Set Up a Supplier Account",
      href: "/onboarding/supplier",
    });
    await expectNoAxeViolations(page);
  });
});

test.describe("@WF-057 staff without 2FA in this session", () => {
  test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);
  test.afterAll(async () => releaseStaffFixtures());
  test.beforeEach(async ({ page }) => {
    await isolateClient(page);
  });

  test("@WF-057 a password-only staff session is held at the 2FA step for every console page and refused by the API", async ({
    page,
  }) => {
    const u = await newStaffAccount(page, "super_admin", "no2fa");
    await page.goto("/admin/sign-in");
    await ready(page);
    await page.getByLabel("Work email").fill(u.email);
    await page.getByRole("textbox", { name: "Password", exact: true }).fill(TEST_PASSWORD);
    await submitAuthForm(page, page.getByRole("button", { name: "Continue" }));
    await expect(page.getByTestId("two-factor-enrol")).toBeVisible();

    for (const [path, consoleKind] of [
      ["/admin", "admin"],
      ["/admin/users", "admin"],
      ["/support", "support"],
      ["/support/tickets", "support"],
    ] as const) {
      await page.goto(path);
      await expect(page, path).toHaveURL(
        endsWith(`/${consoleKind}/sign-in?step=two-factor&next=${encodeURIComponent(path)}`),
      );
      await expect(page.getByTestId("portal-topbar")).toHaveCount(0);
    }
    // Customer portals are no way around it either.
    await page.goto("/buyer");
    await expect(page).toHaveURL(/\/sign-in\?step=two-factor&next=%2Fbuyer$/);

    for (const url of ["/api/v1/me", "/api/v1/notifications", "/api/v1/uploads"]) {
      const res = await page.request.get(url);
      expect(res.status(), url).toBe(403);
      expect(((await res.json()) as { error: { details: { reason: string } } }).error.details.reason).toBe(
        "two_factor_required",
      );
    }
  });
});

test.describe("@WF-076 a support agent's consoles and customer portals", () => {
  test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);
  test.afterAll(async () => releaseStaffFixtures());
  test.beforeEach(async ({ page }) => {
    await isolateClient(page);
  });

  // BR-ACC-12: the switcher and the console guards agree. D-31 approved FF_SUPPORT_NO_ADMIN_CONSOLE (BR-ACC-13, B-46)
  // and FF_STAFF_NO_COMPANY (BR-ACC-05, B-29), both on outside production: a support-only agent holds only the
  // Support console (the Admin shell itself denies it), and the customer portals deny staff instead of offering
  // onboarding. The flag-off (production) branch is asserted in tests/api/permission-boundaries.api.test.ts.
  test("@WF-076 a 2FA-verified support agent: switcher = console guards, Admin console denied, portals deny staff", async ({
    page,
  }) => {
    const u = await newStaffAccount(page, "support", "agentws");
    await enrolStaffViaUi(page, "support", u.email);
    await page.getByRole("checkbox", { name: "I have saved my backup codes" }).click();
    await page.getByRole("button", { name: "Continue to Support Console" }).click();
    await expect(page).toHaveURL(/\/support$/);

    const me = await getMe(page);
    expect(me.workspaces.map((w) => w.kind)).toEqual(["support"]);
    await page.goto("/support");
    await hydrated(page);
    await page.getByTestId("account-menu-trigger").click();
    const options = page.getByTestId("workspace-option");
    await expect(options).toHaveCount(1);
    await expect(options.nth(0)).toHaveAttribute("data-workspace", "support");
    await page.keyboard.press("Escape");

    // The Admin shell refuses the agent (same rule as the switcher): no sidebar, no dashboard, exit to Support.
    await expectDenied(page, "/admin", { name: "Go to Support console", href: "/support" });
    await expect(page.getByRole("heading", { name: "Command Center" })).toHaveCount(0);
    await expectNoAxeViolations(page);
    await expectDenied(page, "/admin/users", { name: "Go to Support console", href: "/support" });
    // ME-02 agrees: the Admin console cannot be selected.
    const sw = await page.evaluate(
      async () =>
        (
          await fetch("/api/v1/me/active-workspace", {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ workspace: "admin" }),
          })
        ).status,
    );
    expect(sw).toBe(403);

    // BR-ACC-05: staff hold no company, so the customer portals deny them (no onboarding offer).
    for (const path of ["/buyer", "/supplier"]) {
      await expectDenied(page, path, { name: "Go to Support console", href: "/support" });
      await expect(page.getByRole("link", { name: /Set Up a (Buyer|Supplier) Account/ })).toHaveCount(0);
    }
  });
});

test.describe("@WF-115 @WF-056 @WF-076 console access equals the workspace switcher", () => {
  test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);
  test.afterAll(async () => releaseStaffFixtures());
  for (const role of ["super_admin", "verification", "moderator", "operations", "finance", "disputes", "support"] as const) {
    test(`@WF-115 @WF-056 @WF-076 ${role}: /admin and /support open exactly when ME-01 lists them`, async ({ page }) => {
      await enrolledStaffSession(page, [role], `agree-${role}`);
      const me = await getMe(page);
      const listed = me.workspaces.map((w) => w.kind);
      // Spec 12: every role works tickets (Support console). BR-ACC-13 (B-46, FF_SUPPORT_NO_ADMIN_CONSOLE, approved
      // D-31): every role but a support-only user holds the Admin shell.
      expect(listed).toEqual(role === "support" ? ["support"] : ["admin", "support"]);
      for (const kind of ["admin", "support"] as const) {
        await page.goto(`/${kind}`);
        await expect(page, `${role} /${kind}`).toHaveURL(new RegExp(`/${kind}$`));
        if (listed.includes(kind)) {
          await expect(page.getByTestId("portal-sidebar"), `${role} /${kind}`).toHaveCount(1);
          await expect(page.getByTestId("permission-denied")).toHaveCount(0);
        } else {
          await expect(page.getByTestId("permission-denied"), `${role} /${kind}`).toBeVisible();
        }
      }
      // The Admin dashboard page needs admin.dashboard.view, held by every role that enters the Admin shell; Support is
      // stopped by the shell itself (above), so no page-level denial renders for it.
      await page.goto("/admin");
      await expect(page.getByTestId("page-permission-denied")).toHaveCount(0);
      await expect(page.getByTestId("permission-denied")).toHaveCount(role === "support" ? 1 : 0);
      // WF-058 (T5-18): the admin dashboard's h1 is "Command Center" (it was "Admin dashboard" before M5).
      if (role !== "support") await expect(page.getByRole("heading", { name: "Command Center" })).toBeVisible();

      // Review M0 S1/S2: the Support dashboard page checks support.dashboard.view itself (Super Admin and Support).
      // The other roles keep the Support console shell (they work tickets). The ticket queue is M5; M5 D1 (T5-19) ships
      // the M5 release switch on and T6-00 removes it, so the exit is the ticket queue (before T5-19 it was the Help
      // Center; the expected behaviour changed by D1).
      await page.goto("/support");
      const supportDenied = page.getByTestId("page-permission-denied");
      if (role === "super_admin" || role === "support") {
        // WF-077 (T5-17): the Support dashboard greets the agent ("Good morning, …") instead of the M0 title.
        await expect(page.getByTestId("support-dashboard")).toBeVisible();
        await expect(page.getByRole("heading", { level: 1, name: /^Good (morning|afternoon|evening), / })).toBeVisible();
        await expect(supportDenied).toHaveCount(0);
      } else {
        await expect(supportDenied.getByRole("heading", { name: "You don't have access" })).toBeVisible();
        await expect(supportDenied.getByRole("link", { name: "Go to the ticket queue" })).toHaveAttribute(
          "href",
          "/support/tickets",
        );
        await expect(page.getByTestId("support-dashboard")).toHaveCount(0);
        await expect(page.getByTestId("portal-sidebar")).toHaveCount(1);
      }
    });
  }
});

test.describe("@WF-115 impersonation boundaries (IMP-01..03, M1)", () => {
  test("@WF-115 a buyer cannot start, read or end a view-as session, and ME-01 reports none", async ({ page }) => {
    await signIn(page, BUYER_OWNER);
    const me = (await getMe(page)) as unknown as { impersonation: unknown };
    expect(me.impersonation).toBeNull();
    await page.goto("/");
    for (const method of ["GET", "POST", "DELETE"] as const) {
      const res = await page.evaluate(
        async (m) => {
          const r = await fetch("/api/v1/admin/impersonation", {
            method: m,
            headers: { "content-type": "application/json" },
            ...(m === "POST" ? { body: JSON.stringify({ targetUserId: "00000000-0000-4000-8000-000000000001", reason: "Fictional" }) } : {}),
          });
          return { status: r.status, reason: ((await r.json()) as { error?: { details?: { reason?: string } } }).error?.details?.reason };
        },
        method,
      );
      expect(res, method).toEqual({ status: 403, reason: "staff_only" });
    }
  });
});

test.describe("@WF-120 upload API through the running app", () => {
  test("@WF-120 UPL-01..06 from the browser: intent, PUT, complete, list, download, delete; another account gets 404", async ({
    page,
    browser,
  }) => {
    await signIn(page, BUYER_OWNER);
    await page.goto("/");
    const pdf = "%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n";
    const r = await page.evaluate(async (body) => {
      const j = async (res: Response) => ({ status: res.status, body: await res.json().catch(() => null) });
      const intent = await j(
        await fetch("/api/v1/uploads", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            purpose: "rfq_attachment",
            fileName: "qa-spec-sheet.pdf",
            contentType: "application/pdf",
            sizeBytes: new TextEncoder().encode(body).byteLength,
          }),
        }),
      );
      if (intent.status !== 201) return { intent };
      const i = intent.body as { uploadId: string; uploadUrl: string; clientToken: string; method: string };
      if (i.method !== "local-put") return { intent, skipped: true };
      const put = await fetch(i.uploadUrl, {
        method: "PUT",
        headers: { authorization: `Bearer ${i.clientToken}`, "content-type": "application/pdf" },
        body,
      });
      const done = await j(
        await fetch(`/api/v1/uploads/${i.uploadId}/complete`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        }),
      );
      const list = await j(await fetch("/api/v1/uploads?purpose=rfq_attachment"));
      const dl = await fetch(`/api/v1/uploads/${i.uploadId}/content`);
      const text = await dl.text();
      return { intent, i, put: put.status, done, list, dl: dl.status, text };
    }, pdf);

    expect(r.intent.status).toBe(201);
    test.skip(!!(r as { skipped?: boolean }).skipped, "Blob driver (staging): covered by the API tests");
    expect(r.put).toBe(200);
    expect(r.done!.status).toBe(200);
    expect(r.done!.body).toMatchObject({ status: "ready", fileName: "qa-spec-sheet.pdf" });
    const id = r.i!.uploadId;
    expect((r.list!.body as { items: { id: string }[] }).items.map((x) => x.id)).toContain(id);
    expect(r.dl).toBe(200);
    expect(r.text).toBe(pdf);

    // Another signed-in account (the seed supplier owner) cannot see it.
    const other = await browser.newContext({
      baseURL: test.info().project.use.baseURL,
      extraHTTPHeaders: test.info().project.use.extraHTTPHeaders ?? {},
    });
    const op = await other.newPage();
    await signIn(op, "kamal.hossain@example.test");
    expect((await op.request.get(`/api/v1/uploads/${id}`)).status()).toBe(404);
    expect((await op.request.get(`/api/v1/uploads/${id}/content`, { maxRedirects: 0 })).status()).toBe(404);
    await other.close();

    // The owner deletes it (UPL-06); it is gone afterwards.
    const del = await page.evaluate(
      async (uid) => (await fetch(`/api/v1/uploads/${uid}`, { method: "DELETE" })).status,
      id,
    );
    expect(del).toBe(204);
    expect((await page.request.get(`/api/v1/uploads/${id}`)).status()).toBe(404);
  });
});
