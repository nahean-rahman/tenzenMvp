// WF-110 console variant of the portal shell (Admin and Support consoles) and the D-13 switcher for staff. (QA)
// The admin sidebar groups come from spec 03 section E: Overview · Trust · Marketplace · Trade · Operations ·
// Finance · System, filtered by the release switches (ADR-007 §8 amendments, T3-30, T4-36): with the M3 switch
// and the M4 switch on and M5 off, Finance and System (Audit logs, Settings) are hidden, so a super admin sees
// Overview · Trust · Marketplace · Trade · Operations (Orders, Shipments; hidden before T4-36, CTO D11). The switcher never offers a Buyer Portal inside the Admin console
// (spec 03, D-13).
import { expect, test, type Page } from "@playwright/test";
import { NEEDS_STAFF_FIXTURE, STAFF_FIXTURE_AVAILABLE } from "../remote";
import { enrolStaffViaUi, isolateClient } from "../auth/helpers";
import { newStaffAccount, releaseStaffFixtures } from "../auth/staff-api";
import {
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  getMe,
  hydrated,
  isMobile,
} from "./helpers";

// M5 D1 (T5-19): the Finance and System groups ship with the M5 switch on (super admin holds every key).
const ADMIN_GROUPS = ["Overview", "Trust", "Marketplace", "Trade", "Operations", "Finance", "System"];
/** The Operations group's M4 pages (WF-068, WF-070) and their headings. */
const OPERATIONS_PAGES = [
  ["/admin/orders", "Orders"],
  ["/admin/shipments", "Shipments"],
] as const;
/** The Trade group's M3 pages (WF-067) and the tab each one opens on the monitoring page. */
const TRADE_PAGES = [
  ["/admin/inquiries", "Inquiries"],
  ["/admin/rfqs", "RFQs"],
  ["/admin/quotations", "Quotations"],
] as const;

async function sidebarGroups(page: Page, appLabel: string): Promise<string[]> {
  if (isMobile(page)) {
    await expect(page.getByTestId("portal-sidebar")).toBeHidden();
    await page.getByTestId("portal-menu-open").click();
    const drawer = page.getByRole("dialog", { name: `${appLabel} menu` });
    await expect(drawer).toBeVisible();
    const groups = await drawer.getByRole("heading", { level: 3 }).allTextContents();
    await expectNoAxeViolations(page);
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    return groups;
  }
  const side = page.getByTestId("portal-sidebar");
  await expect(side).toBeVisible();
  // A11Y-09 (M2 accessibility review): the sidebar's group titles label their lists instead of being h2s before the
  // page h1; the groups are read from those labels (same titles, same order).
  await expect(side.getByRole("heading")).toHaveCount(0);
  return side
    .getByRole("list")
    .evaluateAll((lists) =>
      lists.map(
        (l) => document.getElementById(l.getAttribute("aria-labelledby") ?? "")?.textContent ?? "",
      ),
    );
}

test.describe("@WF-110 @WF-115 staff console shells", () => {
  test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);
  test.afterAll(async () => releaseStaffFixtures());
  test.beforeEach(async ({ page }) => {
    await isolateClient(page);
  });

  test("@WF-110 @WF-115 super admin: admin shell with spec 03 groups, switcher lists only the two consoles, switch to Support", async ({
    page,
  }) => {
    const u = await newStaffAccount(page, "super_admin", "superadm");
    await enrolStaffViaUi(page, "admin", u.email);
    await page.getByRole("checkbox", { name: "I have saved my backup codes" }).click();
    await page.getByTestId("enrol-continue").click();
    await expect(page).toHaveURL(/\/admin$/);
    await hydrated(page);

    await expect(page.getByTestId("app-chip")).toHaveText("Admin");
    // WF-058 (T5-18): the admin dashboard's h1 is "Command Center" (it was "Admin dashboard" before M5).
    await expect(page.getByRole("heading", { level: 1, name: "Command Center" })).toBeVisible();
    await expect(page.getByTestId("marketplace-header")).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    expect(await sidebarGroups(page, "Admin")).toEqual(ADMIN_GROUPS);
    if (!isMobile(page)) {
      const side = page.getByTestId("portal-sidebar");
      await expect(side.getByRole("link", { name: "Dashboard" })).toHaveAttribute(
        "aria-current",
        "page",
      );
      for (const [href] of TRADE_PAGES)
        await expect(side.locator(`a[href="${href}"]`)).toHaveCount(1);
      for (const [href] of OPERATIONS_PAGES)
        await expect(side.locator(`a[href="${href}"]`)).toHaveCount(1);
      // M5 D1 (T5-19): the M5 switch ships on, so the M5 targets are linked (before T5-19 this asserted them hidden;
      // the expected behaviour changed by D1). Settings opens the /admin/settings index.
      for (const href of ["/admin/finance", "/admin/disputes", "/admin/audit", "/admin/settings"])
        await expect(side.locator(`a[href="${href}"]`), href).toHaveCount(1);
      await expect(side.locator('a[href="/admin/settings/roles"]')).toHaveCount(0);
      await expectNoAxeViolations(page);
      // UX-13 (M5 UX review 13): at 1280×900 the admin sidebar overflows; a fade + chevron hints at the items below
      // and goes away once the list is scrolled to its end.
      const viewport = page.viewportSize();
      await page.setViewportSize({ width: 1280, height: 900 });
      const scroller = page.getByTestId("sidebar-scroll");
      const overflows = await scroller.evaluate((el) => el.scrollHeight > el.clientHeight + 2);
      if (overflows) {
        await expect(page.getByTestId("sidebar-more")).toBeVisible();
        // A11Y-M6-06: the hint sits below the scroll area (its own bottom strip), never over a label.
        const hint = await page.getByTestId("sidebar-more").boundingBox();
        const area = await scroller.boundingBox();
        expect(hint!.y).toBeGreaterThanOrEqual(area!.y + area!.height - 1);
        await scroller.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
        await expect(page.getByTestId("sidebar-more")).toHaveCount(0);
      } else await expect(page.getByTestId("sidebar-more")).toHaveCount(0);
      if (viewport) await page.setViewportSize(viewport);
    }
    // The Trade links' targets render (not the in-shell 404).
    for (const [href, tab] of TRADE_PAGES) {
      const res = await page.goto(href);
      expect(res?.status(), href).toBe(200);
      await expect(
        page.getByRole("heading", { level: 1, name: "Inquiry, RFQ & Quotation Monitoring" }),
      ).toBeVisible();
      await expect(page.getByTestId("trade-tabs").getByRole("link", { name: tab })).toHaveAttribute(
        "aria-current",
        "page",
      );
      await expect(page.getByTestId("not-found")).toHaveCount(0);
    }
    // The Operations links' targets render too (M4, T4-36).
    for (const [href] of OPERATIONS_PAGES) {
      const res = await page.goto(href);
      expect(res?.status(), href).toBe(200);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.getByTestId("not-found")).toHaveCount(0);
      await expect(page.getByRole("heading", { name: "You don't have access" })).toHaveCount(0);
    }
    await page.goto("/admin");
    await hydrated(page);

    const me = await getMe(page);
    expect(me.workspaces.map((w) => w.key)).toEqual(["admin", "support"]);
    await page.getByTestId("account-menu-trigger").click();
    const menu = page.getByRole("menu");
    await expect(page.getByTestId("workspace-option")).toHaveCount(2);
    await expect(
      menu.getByText(/Buyer Portal|Supplier Portal|Buyer workspace|Supplier workspace/),
    ).toHaveCount(0);
    await page.locator('[data-testid="workspace-option"][data-workspace="support"]').click();
    await expect(page).toHaveURL(/\/support$/);
    await hydrated(page);
    await expect(page.getByTestId("app-chip")).toHaveText("Support");
    // WF-077 (T5-17): the Support dashboard greets the agent ("Good morning, …") instead of the M0 title.
    await expect(page.getByTestId("support-dashboard")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: /^Good (morning|afternoon|evening), / })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    const supportGroups = await sidebarGroups(page, "Support");
    expect(supportGroups[0]).toBe("Overview");
    // The support top-bar search submits to the customer lookup /support/search (F-SUPP-11, M5). M5 D1 (T5-19):
    // the M5 release switch ships on (removed in T6-00), so it is offered (before T5-19 this asserted it absent; the
    // expected behaviour changed by D1).
    await expect(page.getByTestId("portal-search")).toHaveCount(1);
    if (!isMobile(page)) {
      await expect(page.locator('form[action="/support/search"]')).toHaveCount(1);
      await expect(page.getByRole("search", { name: "Search support records" })).toBeVisible();
    }
  });
});
