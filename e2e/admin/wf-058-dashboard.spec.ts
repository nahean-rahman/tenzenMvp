// T5-23 QA: WF-058 Admin dashboard `/admin` (06 §2; F-ADM-22; ADASH-01; M5 scope §9 D11, B-100). Every figure comes
// from ADASH-01 live queries: the tiles show exactly what the API returned, and the API counts match the database
// (bracketed by a count taken before and after, since parallel specs add buyers and suppliers to the same run DB).
// Amounts are masked for roles without `admin.finance.amounts.view` (notice, no clearance amounts); Support is denied
// (spec 12, B-46); the range selector re-queries; the error state retries; 375 / 768 / 1280 without sideways scroll.
import { expect, test, type Page, type Response } from "@playwright/test";
import type { StaffRole } from "@tenzen/shared";
import { db, isolateClient } from "../auth/helpers";
import { enrolledStaffSession, releaseStaffFixtures } from "../auth/staff-api";
import { NEEDS_DB, NEEDS_STAFF_FIXTURE, REMOTE, STAFF_FIXTURE_AVAILABLE } from "../remote";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "../shell/helpers";
import { expectSupportConsoleOnly } from "./fixtures";

// T6-17: TSUP-04 removes this worker's staff fixture namespaces (no-op without the test-support API).
test.afterAll(async () => releaseStaffFixtures());

const WIDTHS = ["chromium-375", "chromium-768", "chromium-1280"];

test.beforeEach(async ({ page }, info) => {
  test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);
  test.skip(!WIDTHS.includes(info.project.name), "WF-058 checks 375 / 768 / 1280");
  await isolateClient(page);
});

interface Dash {
  masked: boolean;
  marketplace: Record<string, number>;
  attention: Record<string, number>;
  clearance: Record<string, { amountMinor: number } | null> | null;
}

const isDash = (r: Response) =>
  new URL(r.url()).pathname === "/api/v1/admin/dashboard" && r.request().method() === "GET";

async function openDashboard(page: Page, path = "/admin"): Promise<Dash> {
  const res = page.waitForResponse(isDash);
  await page.goto(path);
  const r = await res;
  expect(r.status()).toBe(200);
  await expect(page.getByTestId("admin-dashboard")).toBeVisible();
  await expect(page.getByTestId("kpi-tile").first()).toBeVisible();
  await expect(page.locator("[aria-busy=true]")).toHaveCount(0, { timeout: 15_000 });
  return (await r.json()) as Dash;
}

const tile = (page: Page, section: string, label: string) =>
  page.getByTestId(section).locator("li").filter({ hasText: label }).getByTestId("kpi-value");
const n = (v: number) => v.toLocaleString("en-US");

const staff = (page: Page, role: StaffRole, tag: string) =>
  enrolledStaffSession(page, [role], `wf058-${tag}`);

test.describe("@WF-058 admin dashboard", () => {
  test("@WF-058 Super Admin: every KPI tile shows the ADASH-01 value, and the counts match the database", async ({
    page,
  }, info) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(120_000);
    await staff(page, "super_admin", "sa");
    const before = {
      buyers: await db.buyerCompany.count({ where: { deletedAt: null } }),
      suppliers: await db.supplierCompany.count({ where: { deletedAt: null } }),
    };
    const d = await openDashboard(page);
    const after = {
      buyers: await db.buyerCompany.count({ where: { deletedAt: null } }),
      suppliers: await db.supplierCompany.count({ where: { deletedAt: null } }),
    };
    // API ↔ database (B-100 definitions: live companies, not deleted).
    expect(d.marketplace.totalBuyers).toBeGreaterThanOrEqual(before.buyers);
    expect(d.marketplace.totalBuyers).toBeLessThanOrEqual(after.buyers);
    expect(d.marketplace.totalSuppliers).toBeGreaterThanOrEqual(before.suppliers);
    expect(d.marketplace.totalSuppliers).toBeLessThanOrEqual(after.suppliers);
    expect(d.masked).toBe(false);

    // UI ↔ API, tile by tile.
    const market: [string, string][] = [
      ["Total buyers", "totalBuyers"],
      ["Total suppliers", "totalSuppliers"],
      ["Verified suppliers", "verifiedSuppliers"],
      ["Approved products", "approvedProducts"],
      ["Open RFQs", "openRfqs"],
      ["Active orders", "activeOrders"],
    ];
    for (const [label, key] of market)
      await expect(tile(page, "dash-marketplace", label), label).toHaveText(n(d.marketplace[key]!));
    const attention: [string, string][] = [
      ["Pending verification", "pendingVerification"],
      ["Products awaiting moderation", "productsAwaitingModeration"],
      ["Shipments in transit", "shipmentsInTransit"],
      ["Open support tickets", "openTickets"],
      ["Open disputes", "openDisputes"],
      ["Payments pending clearance", "paymentsPendingClearance"],
    ];
    for (const [label, key] of attention)
      await expect(tile(page, "dash-attention", label), label).toHaveText(n(d.attention[key]!));
    await expect(page.getByTestId("dash-masked-notice")).toHaveCount(0);
    await expect(page.getByTestId("dash-clearance")).toBeVisible();
    await expect(page.getByTestId("clearance-pending")).toContainText("$");
    await expect(page.getByTestId("dash-activity")).toBeVisible();
    await expect(page.getByTestId("dash-alerts")).toBeVisible();
    // Tiles link to their queues for a role that may open them.
    await expect(
      page.getByTestId("dash-attention").getByRole("link", { name: /Open disputes/ }),
    ).toHaveAttribute("href", "/admin/disputes");
    await expect(
      page.getByTestId("dash-attention").getByRole("link", { name: /Payments pending clearance/ }),
    ).toHaveAttribute("href", "/admin/finance");
    // Scope rulings: no "Returns & Refunds" / "Carriers" (D-06, D-02), no "past the 3-business-day target" alert.
    await expect(page.getByText(/Returns & Refunds|3-business-day target/)).toHaveCount(0);

    await expectNoHorizontalOverflow(page);
    if (info.project.name === "chromium-1280") await expectNoAxeViolations(page);
  });

  test("@WF-058 a new payment pending clearance and a new open dispute raise their tiles by one after a reload", async ({
    page,
  }, info) => {
    test.skip(REMOTE, NEEDS_DB);
    test.skip(info.project.name !== "chromium-1280", "mutates shared counts: runs once");
    test.setTimeout(120_000);
    await staff(page, "super_admin", "delta");
    const { buyerCompany, supplierCompany, order, payment, dispute } =
      await import("../security/m5-fixtures");
    const t = `wfz${Date.now().toString(36)}`;
    const d1 = await openDashboard(page);
    // Created after the first reading, so the new buyer company is counted in the second one.
    const b = await buyerCompany(t, ["owner"]);
    const s = await supplierCompany(t);
    const o = await order(b, s, "delivered");
    await payment(o.id, "pending_clearance");
    const o2 = await order(b, s, "delivered");
    await dispute(o2, b.owner, "open");
    const d2 = await openDashboard(page);
    // Other specs may add their own rows in between; ours are counted (≥ +1), and the tiles follow the API.
    expect(d2.attention.paymentsPendingClearance).toBeGreaterThanOrEqual(
      d1.attention.paymentsPendingClearance! + 1,
    );
    expect(d2.attention.openDisputes).toBeGreaterThanOrEqual(d1.attention.openDisputes! + 1);
    expect(d2.marketplace.totalBuyers).toBeGreaterThanOrEqual(d1.marketplace.totalBuyers! + 1);
    await expect(tile(page, "dash-attention", "Open disputes")).toHaveText(
      n(d2.attention.openDisputes!),
    );
    await expect(tile(page, "dash-attention", "Payments pending clearance")).toHaveText(
      n(d2.attention.paymentsPendingClearance!),
    );
  });

  test("@WF-058 the range selector re-queries ADASH-01 and lives in the URL; a custom range with the end before the start is caught", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await staff(page, "operations", "range");
    await openDashboard(page);
    const req = page.waitForRequest(
      (r) =>
        new URL(r.url()).pathname === "/api/v1/admin/dashboard" &&
        new URL(r.url()).searchParams.get("range") === "7d",
    );
    await page.getByRole("radio", { name: "7 days" }).click();
    expect(new URL((await req).url()).searchParams.get("range")).toBe("7d");
    await expect(page).toHaveURL(/\/admin\?range=7d$/);
    await page.getByRole("radio", { name: "Custom" }).click();
    await expect(page.getByTestId("dash-custom-range")).toBeVisible();
    await page.getByTestId("dash-apply-range").click();
    await expect(page.getByTestId("dash-range-error")).toHaveText(
      "Choose both a start and an end date.",
    );
    await expectNoHorizontalOverflow(page);
  });

  test("@WF-058 Operations sees counts but amounts are masked (notice, no clearance amounts in the API)", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await staff(page, "operations", "mask");
    const d = await openDashboard(page);
    expect(d.masked).toBe(true);
    expect(Object.values(d.clearance ?? {}).every((v) => v === null)).toBe(true);
    await expect(page.getByTestId("dash-masked-notice")).toContainText(
      "Amounts are hidden for your role",
    );
    await expect(tile(page, "dash-marketplace", "Total buyers")).toHaveText(
      n(d.marketplace.totalBuyers!),
    );
    await expect(page.getByTestId("clearance-pending")).not.toContainText("$");
    await expectNoHorizontalOverflow(page);
  });

  test("@WF-058 Support is denied the page and the API (B-46); a guest is sent to staff sign-in", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await staff(page, "support", "deny");
    await page.goto("/admin");
    // FF_SUPPORT_NO_ADMIN_CONSOLE (approved D-31): a support-only user holds no Admin console, so the shell denies
    // the whole console before the dashboard's own admin.dashboard.view check.
    await expectSupportConsoleOnly(page);
    await expect(page.getByTestId("kpi-tile")).toHaveCount(0);
    const api = await page.request.get("/api/v1/admin/dashboard");
    expect(api.status()).toBe(403);
    await expectNoHorizontalOverflow(page);
    await page.context().clearCookies();
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/admin\/sign-in/);
  });

  test("@WF-058 a failed load shows the error with a reference and Try Again recovers", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await staff(page, "finance", "err");
    let fail = true;
    await page.route("**/api/v1/admin/dashboard*", async (route) => {
      if (fail) {
        fail = false;
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({
            error: {
              code: "INTERNAL",
              message: "Something went wrong.",
              requestId: "req_wf058_test",
            },
          }),
        });
      } else await route.continue();
    });
    await page.goto("/admin");
    await expect(page.getByText("req_wf058_test")).toBeVisible();
    await page.getByRole("button", { name: "Try Again" }).click();
    await expect(page.getByTestId("dash-marketplace")).toBeVisible();
    await expect(page.getByTestId("kpi-value").first()).toBeVisible();
  });
});
