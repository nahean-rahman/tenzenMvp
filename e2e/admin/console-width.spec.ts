// UX-21 / UX-22 (M1 UX review, round 2): admin list screens follow the width of the content area beside the sidebar
// (main is a CSS container), not the viewport. At 768 px that area is about 450 px wide.
import { expect, test } from "@playwright/test";
import { NEEDS_STAFF_FIXTURE, STAFF_FIXTURE_AVAILABLE } from "../remote";
import { releaseStaffFixtures } from "../auth/staff-api";
import { expectNoHorizontalOverflow, expectUsableInput } from "../design-system/helpers";
import { loaded, ready, staffPage } from "./fixtures";

// T6-17: TSUP-04 removes this worker's staff fixture namespaces (no-op without the test-support API).
test.afterAll(async () => releaseStaffFixtures());

test.describe("admin console at 768 px (content beside the sidebar)", () => {
  test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);
  test.beforeEach(async ({ page }, info) => {
    test.skip(info.project.name !== "chromium-768", "checks the 768 px layout");
    await page.setViewportSize({ width: 768, height: 900 });
  });

  test("@WF-059 the user search is usable and users are cards, not a squeezed table", async ({ page }) => {
    await staffPage(page, ["super_admin"]);
    await page.goto("/admin/users");
    await ready(page);
    await loaded(page);
    await expect(page.getByTestId("card-view").getByTestId("user-link").first()).toBeVisible();
    await expect(page.getByTestId("table-view")).toBeHidden();
    await expectUsableInput(page.getByTestId("users-search"));
    await expectNoHorizontalOverflow(page);
  });

  test("@WF-061 the supplier search is usable and suppliers are cards, not a squeezed table", async ({ page }) => {
    // B-46 (D-31): Support works in the Support console only, so a moderator opens the supplier list (as console-wide does).
    await staffPage(page, ["moderator"]);
    await page.goto("/admin/suppliers");
    await ready(page);
    await loaded(page);
    await expect(page.getByTestId("card-view").getByTestId("supplier-open").first()).toBeVisible();
    await expect(page.getByTestId("table-view")).toBeHidden();
    await expectUsableInput(page.getByTestId("suppliers-search"));
    await expectNoHorizontalOverflow(page);
  });
});
