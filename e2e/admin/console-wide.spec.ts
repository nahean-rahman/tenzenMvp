// UX-34 (M1 UX review, round 3): at 1280 and 1440 the console tables fit the space they get. The table box does not
// scroll sideways and every row's last action (Review, Open, the row menu, Delete) is fully inside the box. The 768
// layout is covered in console-width.spec.ts.
import { expect, test, type TestInfo } from "@playwright/test";
import { NEEDS_STAFF_FIXTURE, STAFF_FIXTURE_AVAILABLE } from "../remote";
import { expectNoHorizontalOverflow, expectTableFitsBox } from "../design-system/helpers";
import { enrolledStaffSession, releaseStaffFixtures } from "../auth/staff-api";
import { isolateClient } from "../auth/helpers";
import { loaded, ready, shown, staffPage } from "./fixtures";

// T6-17: TSUP-04 removes this worker's staff fixture namespaces (no-op without the test-support API).
test.afterAll(async () => releaseStaffFixtures());

const WIDE = ["chromium-1280", "chromium-1440"];
const onlyWide = (info: TestInfo) => test.skip(!WIDE.includes(info.project.name), "checks the 1280 and 1440 px layouts");

test.describe("admin console tables at 1280 and 1440 px", () => {
  test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);

  test("@WF-085 the review queue fits: Assignee and Review are inside the table box", async ({ page }, info) => {
    onlyWide(info);
    await isolateClient(page);
    await enrolledStaffSession(page, ["verification"], "wide-085");
    await page.goto("/admin/verification");
    await ready(page);
    const queue = page.getByTestId("queue");
    await expect(shown(queue.getByTestId("queue-review"))).toBeVisible();
    const table = queue.getByTestId("table-view");
    await expect(table.getByRole("columnheader", { name: "Assignee" })).toBeVisible();
    await expectTableFitsBox(table);
    // Supplier names wrap by phrase, not one word per line: the supplier link is at most two lines tall.
    const link = table.getByTestId("queue-supplier-link").first();
    const lines = await link.evaluate((el) => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight));
    expect(lines).toBeLessThanOrEqual(2.1);
    await expectNoHorizontalOverflow(page);
  });

  test("@WF-061 the supplier table fits: Status / Risk is whole and Open is inside the table box", async ({ page }, info) => {
    onlyWide(info);
    // B-46 (approved D-31): a support-only user holds no Admin console; a Moderator views suppliers (B-27).
    await staffPage(page, ["moderator"], "wide-061");
    await page.goto("/admin/suppliers");
    await ready(page);
    await loaded(page);
    const table = page.getByTestId("table-view");
    await expect(table.getByTestId("supplier-open").first()).toBeVisible();
    await expect(table.getByRole("columnheader", { name: "Status / Risk" })).toBeVisible();
    await expectTableFitsBox(table);
    // Nothing (the sticky Open column) sits on top of a status badge.
    const statuses = table.getByTestId("supplier-status");
    const n = await statuses.count();
    for (let i = 0; i < n; i++) {
      const uncovered = await statuses.nth(i).locator("[data-tone]").first().evaluate((el) => {
        el.scrollIntoView({ block: "center" });
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.right - 3, r.top + r.height / 2);
        return hit !== null && el.contains(hit);
      });
      expect(uncovered, `status badge ${i + 1} is fully visible`).toBe(true);
    }
    await expectNoHorizontalOverflow(page);
  });

  test("@WF-059 the user table fits: View and the row menu are inside the table box", async ({ page }, info) => {
    onlyWide(info);
    await staffPage(page, ["super_admin"], "wide-059");
    await page.goto("/admin/users");
    await ready(page);
    await loaded(page);
    const table = shown(page.getByTestId("table-view"));
    await expect(table.getByTestId("user-row-menu").first()).toBeVisible();
    await expectTableFitsBox(table);
    // Rows without a menu keep View in line with the rows that have one.
    const views = table.getByTestId("user-row-actions").getByRole("link", { name: /^View / });
    const rights = await views.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().right)));
    expect(new Set(rights).size).toBe(1);
    await expectNoHorizontalOverflow(page);
  });

  test("@WF-090 the rule table fits: Delete is inside the box and descriptions are clamped", async ({ page }, info) => {
    onlyWide(info);
    await staffPage(page, ["verification"], "wide-090");
    await page.goto("/admin/settings/verification");
    await ready(page);
    await loaded(page);
    const table = page.getByTestId("table-view");
    await expect(table.getByTestId("rule-edit").first()).toBeVisible();
    await expectTableFitsBox(table);
    const desc = table.getByTestId("rule-description").first();
    const lines = await desc.evaluate((el) => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight));
    expect(lines).toBeLessThanOrEqual(2.1);
    // The Rule column has room for its name: about 190 px or more.
    const rule = await table.getByRole("columnheader", { name: "Rule" }).boundingBox();
    expect(rule!.width).toBeGreaterThanOrEqual(190);
    await expectNoHorizontalOverflow(page);
  });
});

// M5 UX-2: the M5 work queues are tables (not cards) from 1280 beside the console sidebar, and low-priority columns
// step aside so no table box scrolls sideways; also checked just above the narrowest width that shows each table.
test.describe("M5 work queues from about 1150 px to 1440 px", () => {
  test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);

  const QUEUES: { path: string; roles: Parameters<typeof staffPage>[1]; tables: string[]; minWidth: number }[] = [
    { path: "/admin/finance?tab=operations", roles: ["finance"], tables: ["Payments pending clearance", "Open settlements"], minWidth: 1160 },
    { path: "/admin/finance/settlements", roles: ["finance"], tables: ["Settlements"], minWidth: 1160 },
    { path: "/admin/finance/invoices", roles: ["finance"], tables: ["Invoices"], minWidth: 1160 },
    { path: "/admin/orders", roles: ["operations"], tables: ["Orders"], minWidth: 1160 },
    { path: "/support/tickets?view=all", roles: ["support"], tables: ["All tickets"], minWidth: 1150 },
    { path: "/support/sla", roles: ["support"], tables: ["Recent SLA breaches"], minWidth: 1150 },
  ];

  test("@WF-071 @WF-100 @WF-068 @WF-078 @WF-081 work queues show tables that fit their box (no cards, no sideways scroll)", async ({ page }, info) => {
    onlyWide(info);
    test.setTimeout(180_000);
    const own = info.project.name === "chromium-1440" ? 1440 : 1280;
    for (const q of QUEUES) {
      await page.context().clearCookies();
      await staffPage(page, q.roles, `wide-m5-${q.roles.join("-")}`);
      for (const width of own === 1280 ? [q.minWidth, 1280] : [1440]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(q.path);
        await ready(page);
        for (const name of q.tables) {
          const box = page.getByTestId("table-view").filter({ has: page.getByRole("table", { name, exact: true }) });
          await expect(box, `${q.path} ${name} at ${width}`).toBeVisible();
          await expect(box.locator("tbody tr").first()).toBeVisible();
          const m = await box.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
          expect(m.scroll, `${q.path} ${name} at ${width}: ${m.scroll} px in ${m.client} px`).toBeLessThanOrEqual(m.client + 1);
        }
        await expectNoHorizontalOverflow(page);
      }
    }
  });
});
