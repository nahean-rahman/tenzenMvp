// T5-19 integration smoke: with the M5 release switch shipped on (ADR-007 §8 M5 amendment, CTO D1; removed in T6-00), every M5
// route renders for its intended role against the seeded database: no 5xx, no error boundary, no 404 page and no
// permission denial, and the page shows its main heading. It does not exercise the screens' actions; the QA packages
// (T5-20…T5-23) own those. Record ids come from the real list APIs, never from hardcoded seed ids.
import { expect, test, type Page } from "@playwright/test";
import type { StaffRole } from "@tenzen/shared";
import { isolateClient } from "../auth/helpers";
import { enrolledStaffSession, releaseStaffFixtures } from "../auth/staff-api";
import { NEEDS_STAFF_FIXTURE, STAFF_FIXTURE_AVAILABLE } from "../remote";
import { BUYER_OWNER, SUPPLIER_OWNER, signIn } from "../shell/helpers";

/** Loads `path` and returns why it is broken, or null. */
async function broken(page: Page, path: string): Promise<string | null> {
  const res = await page.goto(path);
  const status = res?.status() ?? 0;
  if (status === 404) return "404 status";
  if (status >= 500) return `${status} status`;
  await page
    .locator("h1")
    .first()
    .waitFor({ timeout: 20_000 })
    .catch(() => undefined);
  if ((await page.getByRole("heading", { name: "Something went wrong on our side" }).count()) > 0)
    return "error boundary";
  if ((await page.getByTestId("not-found").count()) > 0) return "in-shell 404 page";
  if ((await page.getByRole("heading", { name: "We couldn't find that page" }).count()) > 0) return "404 page";
  if ((await page.getByRole("heading", { name: "You don't have access" }).count()) > 0) return "permission denied";
  if ((await page.locator("h1").count()) === 0) return "no h1";
  return null;
}

async function expectAllRender(page: Page, paths: (string | null)[]) {
  const problems: string[] = [];
  for (const p of paths) {
    if (!p) continue;
    const why = await broken(page, p);
    if (why) problems.push(`${p}: ${why}`);
  }
  expect(problems).toEqual([]);
}

/** `items[0]` of a list endpoint (the real API), or null when the list is empty. */
async function first<T>(page: Page, url: string): Promise<T | null> {
  const res = await page.request.get(url);
  expect(res.status(), url).toBe(200);
  const body = (await res.json()) as { items: T[] };
  return body.items[0] ?? null;
}

const staffSession = (page: Page, role: StaffRole, tag: string) =>
  enrolledStaffSession(page, [role], `m5smoke-${tag}`);

test.describe("@WF-028 @WF-053 @WF-054 @WF-055 @WF-058 @WF-071 @WF-072 @WF-073 @WF-074 @WF-075 @WF-077 @WF-078 @WF-079 @WF-081 @WF-082 @WF-083 @WF-084 @WF-099 @WF-100 @WF-101 @WF-102 @WF-103 @WF-105 @WF-106 M5 routes render for their roles (T5-19)", () => {
  test.afterAll(async () => releaseStaffFixtures());
  test.beforeEach(async ({ page }, info) => {
    // Rendering, not layout: the five widths are each screen's own spec; one width keeps the smoke fast.
    test.skip(info.project.name !== "chromium-1280", "Runs once (chromium-1280)");
    await isolateClient(page);
  });

  test("@WF-028 @WF-105 buyer owner: invoices, notification centre, support tickets, dispute intake and case", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await signIn(page, BUYER_OWNER);
    const disputed = await first<{ id: string }>(page, "/api/v1/buyer/orders?disputed=true&limit=1");
    const anyOrder = await first<{ id: string }>(page, "/api/v1/buyer/orders?limit=1");
    let casePath: string | null = null;
    if (disputed) {
      const detail = (await (await page.request.get(`/api/v1/buyer/orders/${disputed.id}`)).json()) as {
        disputes: { id: string }[];
      };
      expect(detail.disputes.length, "ORD-06 lists the disputed order's cases (T5-19)").toBeGreaterThan(0);
      casePath = `/buyer/orders/${disputed.id}/dispute?case=${detail.disputes[0]!.id}`;
    }
    await expectAllRender(page, [
      "/buyer/invoices",
      "/buyer/notifications",
      "/buyer/support",
      "/buyer/support/new",
      "/buyer/settings/notifications",
      anyOrder ? `/buyer/orders/${anyOrder.id}` : null,
      anyOrder ? `/buyer/orders/${anyOrder.id}/dispute` : null,
      casePath,
    ]);
    if (casePath) {
      await page.goto(casePath);
      await expect(page.getByTestId("dispute-intake")).toHaveCount(0);
    }
  });

  test("@WF-053 @WF-054 @WF-055 @WF-105 supplier owner: finance, payouts, invoices, settlement, notifications, settings, support, dispute", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await signIn(page, SUPPLIER_OWNER);
    const settlement = await first<{ id: string }>(page, "/api/v1/supplier/finance/settlements?limit=1");
    const order = await first<{ id: string }>(page, "/api/v1/supplier/orders?limit=1");
    await expectAllRender(page, [
      "/supplier/finance",
      "/supplier/finance/payouts",
      "/supplier/finance/invoices",
      "/supplier/finance/settlements",
      settlement ? `/supplier/finance/settlements/${settlement.id}` : null,
      "/supplier/notifications",
      "/supplier/settings/profile",
      "/supplier/settings/security",
      "/supplier/settings/notifications",
      "/supplier/support",
      "/supplier/support/new",
      order ? `/supplier/orders/${order.id}` : null,
      order ? `/supplier/orders/${order.id}/dispute` : null,
    ]);
  });

  test("@WF-058 @WF-071 @WF-072 @WF-073 @WF-074 @WF-075 @WF-099 @WF-100 @WF-101 @WF-102 @WF-103 @WF-106 super admin: admin console M5 pages", async ({
    page,
  }) => {
    test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);
    test.setTimeout(240_000);
    await staffSession(page, "super_admin", "sa");
    const dispute = await first<{ id: string; order: { id: string } }>(page, "/api/v1/admin/disputes?limit=1");
    const invoice = await first<{ id: string }>(page, "/api/v1/admin/finance/invoices?limit=1");
    const settlement = await first<{ id: string }>(page, "/api/v1/admin/finance/settlements?limit=1");
    await expectAllRender(page, [
      "/admin",
      "/admin/disputes",
      "/admin/disputes?view=board",
      dispute ? `/admin/disputes/${dispute.id}` : null,
      dispute ? `/admin/orders/${dispute.order.id}` : null,
      "/admin/finance",
      "/admin/finance?tab=operations",
      "/admin/finance/invoices",
      invoice ? `/admin/finance/invoices/${invoice.id}` : null,
      "/admin/finance/settlements",
      settlement ? `/admin/finance/settlements/${settlement.id}` : null,
      "/admin/finance/exceptions",
      "/admin/audit",
      "/admin/settings",
      "/admin/settings/currency",
      "/admin/settings/roles",
      "/admin/settings/notifications",
      "/admin/settings/marketplace",
      "/admin/settings/orders",
      "/admin/settings/system",
      "/admin/settings/security",
    ]);
    // WF-069: the order's linked dispute opens its case (T5-19).
    if (dispute) {
      await page.goto(`/admin/orders/${dispute.order.id}`);
      await expect(page.getByTestId("linked-dispute-link").first()).toHaveAttribute(
        "href",
        /^\/admin\/disputes\/DSP-/,
      );
    }
  });

  test("@WF-077 @WF-078 @WF-079 @WF-081 @WF-082 @WF-083 @WF-084 super admin: support console M5 pages", async ({
    page,
  }) => {
    test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);
    test.setTimeout(180_000);
    await staffSession(page, "super_admin", "sas");
    const ticket = await first<{ id: string }>(page, "/api/v1/support/tickets?limit=1");
    await expectAllRender(page, [
      "/support",
      "/support/tickets",
      "/support/tickets?view=queue",
      ticket ? `/support/tickets/${ticket.id}` : null,
      "/support/tickets/new",
      "/support/sla",
      "/support/search?q=ORD",
      "/support/kb",
      "/support/kb/new",
      "/support/settings",
    ]);
  });

  test("@WF-072 @WF-078 @WF-099 other staff roles reach their M5 pages (support agent, finance, disputes)", async ({
    page,
  }) => {
    test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);
    test.setTimeout(180_000);
    await staffSession(page, "support", "sup");
    await expectAllRender(page, ["/support", "/support/tickets", "/support/search", "/support/kb"]);
    // BR-ACC-13 (B-46, FF_SUPPORT_NO_ADMIN_CONSOLE approved D-31): a support-only agent holds no Admin console, so the
    // disputes list is refused by the Admin shell (read-only lookups go through /support/search).
    expect(await broken(page, "/admin/disputes")).toBe("permission denied");
    await expect(page.getByTestId("permission-denied")).toBeVisible();
    await expect(page.getByTestId("portal-sidebar")).toHaveCount(0);
    await page.context().clearCookies();
    await staffSession(page, "finance", "fin");
    await expectAllRender(page, [
      "/admin/finance",
      "/admin/finance/invoices",
      "/admin/finance/settlements",
      "/admin/settings/currency",
      "/admin/disputes",
      "/admin/audit",
      "/support/tickets",
    ]);
    await page.context().clearCookies();
    await staffSession(page, "disputes", "dsp");
    await expectAllRender(page, ["/admin/disputes", "/admin/audit", "/support/tickets", "/support/kb"]);
  });
});
