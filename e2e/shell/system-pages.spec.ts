import { expect, test } from "@playwright/test";
import { getDb } from "@tenzen/db";
import { expectNoAxeViolations, expectNoHorizontalOverflow, hydrated } from "./helpers";
import { isolateClient } from "../auth/helpers";
import { NEEDS_TSUP, REMOTE, TSUP_AVAILABLE } from "../remote";

// Each test gets its own client IP (public-read rate class; parallel tests share one IP otherwise).
test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

test.describe("@WF-116 footer", () => {
  test("@WF-116 spec 03 columns, trust badges, contact placeholder, current year and no registration claim", async ({
    page,
  }) => {
    await page.goto("/");
    await hydrated(page);
    const footer = page.getByTestId("site-footer");
    await expect(footer.getByRole("navigation")).toHaveCount(5);
    for (const col of ["Marketplace", "For Suppliers", "Company", "Support", "Policies"]) {
      await expect(footer.getByRole("navigation", { name: col })).toBeVisible();
    }
    // D2 / ADR-007 §8 amendment: the M3 switch ships on (T3-30), so Marketplace › Post an RFQ → /rfq/new
    // shows, once, and its target renders.
    const postRfq = footer.getByRole("navigation", { name: "Marketplace" }).getByRole("link", {
      name: "Post an RFQ",
    });
    await expect(postRfq).toBeVisible();
    await expect(postRfq).toHaveAttribute("href", "/rfq/new");
    await expect(footer.locator('a[href^="/rfq/new"]')).toHaveCount(1);
    const rfqPage = await page.request.get("/rfq/new");
    expect(rfqPage.status()).toBe(200);
    expect(await rfqPage.text()).toContain("Sign in to post an RFQ");
    await expect(footer.getByRole("link", { name: "Contact", exact: true })).toHaveAttribute(
      "href",
      "/contact",
    );
    // exact: the Policies column also links "Supplier terms" and "Buyer terms".
    await expect(footer.getByRole("link", { name: "Terms", exact: true })).toHaveAttribute(
      "href",
      "/legal/terms",
    );
    await expect(page.getByTestId("trust-badges").getByRole("listitem")).toHaveCount(4);
    // D-18: labelled placeholder, never invented contact details.
    await expect(page.getByTestId("footer-contact")).toContainText(
      "Contact details pending confirmation",
    );
    // D-23: computed year.
    const year = new Date().getFullYear();
    await expect(page.getByTestId("footer-copyright")).toHaveText(
      `© ${year} Tenzen.shop. All rights reserved.`,
    );
    // D-18: no unconfirmed company-registration claim in the footer.
    await expect(footer).not.toContainText("Registered in");
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page, "[data-testid=site-footer]");
  });
});

test.describe("@WF-122 not found", () => {
  test("@WF-122 unknown routes return 404 with a way home", async ({ page }) => {
    const res = await page.goto("/this-page-does-not-exist-zz9");
    expect(res?.status()).toBe(404);
    await hydrated(page);
    const box = page.getByTestId("not-found");
    await expect(box.getByRole("heading", { level: 1 })).toHaveText("We couldn't find that page");
    await expect(page.getByTestId("marketplace-header")).toBeVisible();
    await expect(page.getByTestId("site-footer")).toBeVisible();
    await expect(box.getByRole("link", { name: "Browse Products" })).toBeVisible();
    await expect(box.getByRole("link", { name: "Contact Support" })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
    await box.getByRole("link", { name: "Go to Homepage" }).click();
    await expect(page).toHaveURL(/\/$/);
  });
});

test.describe("@WF-123 server error", () => {
  test("@WF-123 a failing route shows the 500 page with a reference, Try Again and Contact Support", async ({
    page,
  }) => {
    // The forced-error route throws locally (APP_ENV test or development) and on staging only for a request with a
    // valid X-Test-Support-Secret (the TSUP guard, ADR-012 item 2; 404 otherwise, never in production). Remotely the
    // header is added to this one navigation only (never to assets or third-party requests).
    test.skip(REMOTE && !TSUP_AVAILABLE, NEEDS_TSUP);
    if (REMOTE) {
      await page.route(
        (url) => url.pathname === "/__test/error",
        (route) =>
          route.continue({
            headers: { ...route.request().headers(), "x-test-support-secret": process.env.TEST_SUPPORT_SECRET ?? "" },
          }),
      );
    }
    const res = await page.goto("/__test/error");
    expect(res?.status()).toBe(500);
    const box = page.getByTestId("server-error");
    await expect(box.getByRole("heading", { level: 1 })).toHaveText(
      "Something went wrong on our side",
    );
    await expect(box).toContainText("Your data is safe.");
    // The reference is the server-side error digest (also in the server log); no stack trace is shown.
    // UX WF-123: formatted like spec 10's "ref ERR-7F21" (ERR- plus the start of the digest).
    await expect(page.getByTestId("error-ref")).toHaveText(/^ERR-[A-Z0-9]{1,6}$/);
    await expect(page.locator("body")).not.toContainText("Forced error for the WF-123");
    await expect(box.getByRole("button", { name: "Try Again" })).toBeVisible();
    await expect(box.getByRole("link", { name: "Contact Support" })).toHaveAttribute(
      "href",
      "/help",
    );
    await expect(page.getByTestId("site-footer")).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });
});

test.describe("@WF-124 maintenance", () => {
  test("@WF-124 /maintenance and the banner follow the CFG-01 maintenance setting", async ({
    page,
    request,
  }, info) => {
    // Toggles a shared platform setting, so it runs once (chromium-1280) on a local seeded database.
    test.skip(info.project.name !== "chromium-1280", "Runs once (chromium-1280)");
    test.skip(!process.env.DATABASE_URL || !!process.env.PLAYWRIGHT_BASE_URL, "Needs the local DB");
    const db = getDb(process.env.DATABASE_URL);
    const key = "system.maintenance";
    const before = await db.systemSetting.findUnique({ where: { key } });
    const until = "2026-11-30T02:00:00.000Z";
    try {
      await db.systemSetting.upsert({
        where: { key },
        create: { key, value: { enabled: true, message: "Tenzen.shop is being upgraded.", until } },
        update: { value: { enabled: true, message: "Tenzen.shop is being upgraded.", until } },
      });
      const cfg = (await (await request.get("/api/v1/config", { headers: { "x-forwarded-for": `10.9.${Date.now() % 250}.7` } })).json()) as {
        maintenance: { enabled: boolean };
      };
      expect(cfg.maintenance.enabled).toBe(true);

      const res = await page.goto("/maintenance");
      expect(res?.status()).toBe(200);
      const state = page.getByTestId("maintenance-state");
      await expect(state).toHaveAttribute("data-state", "on");
      await expect(state).toHaveText("Scheduled maintenance");
      const body = page.getByTestId("maintenance-page");
      await expect(body).toContainText("Tenzen.shop is being upgraded.");
      await expect(body).toContainText("We expect to be back by 02:00 UTC, 30 Nov 2026.");
      await expect(body).toContainText("Orders, RFQs and messages are safe");
      await expect(page.getByRole("link", { name: "Check Again" })).toHaveAttribute(
        "href",
        "/maintenance",
      );
      await expectNoHorizontalOverflow(page);
      await expectNoAxeViolations(page);

      await page.goto("/");
      const banner = page.getByTestId("maintenance-banner");
      await expect(banner).toContainText("Scheduled maintenance.");
      await expect(banner.getByRole("link", { name: "See details" })).toHaveAttribute(
        "href",
        "/maintenance",
      );
      await expectNoAxeViolations(page, "[data-testid=maintenance-banner]");

      await db.systemSetting.update({ where: { key }, data: { value: { enabled: false } } });
      await page.goto("/maintenance");
      await expect(page.getByTestId("maintenance-state")).toHaveAttribute("data-state", "off");
      await expect(page.getByTestId("maintenance-state")).toHaveText(
        "Tenzen.shop is running normally",
      );
      await expect(page.getByRole("link", { name: "Go to Homepage" })).toHaveAttribute("href", "/");
      await expectNoAxeViolations(page);
      await page.goto("/");
      await expect(page.getByTestId("maintenance-banner")).toHaveCount(0);
    } finally {
      if (before) {
        await db.systemSetting.update({
          where: { key },
          data: { value: before.value ?? {} },
        });
      } else {
        await db.systemSetting.deleteMany({ where: { key } });
      }
      await db.$disconnect();
    }
  });
});
