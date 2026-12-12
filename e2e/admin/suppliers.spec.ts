// WF-061 Supplier Management list, filters and detail drawer (T1-27).
import { expect, test } from "@playwright/test";
import { NEEDS_DB, NEEDS_STAFF_FIXTURE, REMOTE, STAFF_FIXTURE_AVAILABLE } from "../remote";
import { releaseStaffFixtures } from "../auth/staff-api";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "../design-system/helpers";
import { BUYER_OWNER, signIn } from "../shell/helpers";
import { apiPost, auditRows, db, loaded, shown, makeSupplier, ready, staffPage } from "./fixtures";

// T6-17: TSUP-04 removes this worker's staff fixture namespaces (no-op without the test-support API).
test.afterAll(async () => releaseStaffFixtures());

test.describe("@WF-061 supplier management", () => {
  test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);

  test("@WF-061 a moderator searches, filters and opens a supplier read-only; axe and no overflow", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    await staffPage(page, ["moderator"]);
    const s = await makeSupplier({ name: `E2E Moderator View ${Date.now().toString(36)} Ltd (fictional)` });
    await page.goto("/admin/suppliers");
    await ready(page);
    await loaded(page);
    await expect(page.getByRole("heading", { level: 1, name: "Supplier Management" })).toBeVisible();
    await expect(page.getByTestId("export-suppliers")).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    await page.getByTestId("suppliers-search").fill(s.publicId);
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await loaded(page);
    await expect(shown(page.getByText(s.legalName))).toBeVisible();
    await shown(page.getByTestId("supplier-open")).click();
    const drawer = page.getByRole("dialog");
    await expect(drawer.getByTestId("supplier-detail")).toBeVisible();
    await expect(drawer.getByText(s.legalName).first()).toBeVisible();
    // Moderator views suppliers (B-27) but cannot decide.
    await expect(drawer.getByTestId("supplier-suspend")).toHaveCount(0);
    await expectNoAxeViolations(page);
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);
  });

  // UX-3 (UX review M1): at 1280 the Status, Risk and Open columns were off-screen inside the table's scroll box.
  test("@WF-061 at 1280 every column and the Open action fit without sideways scrolling", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    // B-46 (approved D-31): a support-only user holds no Admin console; a Moderator views suppliers (B-27).
    await staffPage(page, ["moderator"], "fit-1280");
    await page.goto("/admin/suppliers");
    await ready(page);
    await loaded(page);
    const table = page.getByTestId("table-view");
    await expect(table.getByRole("columnheader", { name: "Status / Risk" })).toBeInViewport();
    await expect(table.getByTestId("supplier-open").first()).toBeInViewport({ ratio: 1 });
    const fits = await table.evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
    expect(fits).toBe(true);
  });

  test("@WF-061 filters narrow the list and the filtered-empty state clears them", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    // B-46 (approved D-31): a support-only user holds no Admin console; a Moderator views suppliers (B-27).
    await staffPage(page, ["moderator"], "filters");
    const tag = Date.now().toString(36);
    const unverified = await makeSupplier({ level: "unverified", name: `E2E Filter ${tag} Unverified Ltd (fictional)` });
    const verified = await makeSupplier({ name: `E2E Filter ${tag} Verified Ltd (fictional)` });
    await page.goto("/admin/suppliers?q=no-such-supplier-zz9");
    await ready(page);
    await loaded(page);
    await expect(page.getByRole("heading", { name: "No suppliers match these filters" })).toBeVisible();
    await shown(page.getByTestId("clear-filters")).click();
    await loaded(page);
    await expect(shown(page.getByTestId("supplier-open"))).toBeVisible();

    await page.getByTestId("suppliers-search").fill(`E2E Filter ${tag}`);
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await loaded(page);
    const filters = page.getByTestId("supplier-filters");
    await filters.getByRole("combobox").first().click();
    await page.getByRole("option", { name: "Unverified" }).click();
    await page.getByTestId("apply-filters").click();
    await loaded(page);
    // The fresh unverified supplier is listed; a verified one is not.
    await expect(page.getByRole("table", { name: "Suppliers" }).or(page.getByRole("list", { name: "Suppliers" }))).toContainText(unverified.legalName);
    await expect(page.getByText(verified.legalName)).toHaveCount(0);
  });

  test("@WF-061 verification suspends and reactivates a supplier with a reason", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    await staffPage(page, ["verification"]);
    const s = await makeSupplier();
    await page.goto(`/admin/suppliers?q=${s.publicId}`);
    await ready(page);
    await loaded(page);
    await shown(page.getByTestId("supplier-open")).click();
    const drawer = page.getByRole("dialog");
    await drawer.getByTestId("supplier-suspend").click();
    await page.getByTestId("supplier-action-dialog-reason").fill("Fictional e2e: trade licence under review");
    await page.getByTestId("supplier-action-dialog-typed").fill(s.publicId);
    await page.getByTestId("supplier-action-dialog-confirm").click();
    await expect(page.getByText(`${s.legalName} suspended`)).toBeVisible();
    expect((await db.supplierCompany.findUniqueOrThrow({ where: { id: s.id } })).status).toBe("suspended");
    expect(await auditRows("supplier_company.suspended", { entityId: s.id })).toHaveLength(1);

    await drawer.getByTestId("supplier-reactivate").click();
    await page.getByTestId("supplier-action-dialog-reason").fill("Fictional e2e: licence confirmed");
    await page.getByTestId("supplier-action-dialog-confirm").click();
    await expect(page.getByText(`${s.legalName} reactivated`)).toBeVisible();
    expect((await db.supplierCompany.findUniqueOrThrow({ where: { id: s.id } })).status).toBe("active");
    expect(await auditRows("supplier_company.reactivated", { entityId: s.id })).toHaveLength(1);
  });

  test("@WF-061 finance views but cannot suspend (UI and API)", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    await staffPage(page, ["finance"]);
    const s = await makeSupplier();
    await page.goto(`/admin/suppliers?q=${s.publicId}`);
    await ready(page);
    await loaded(page);
    await shown(page.getByTestId("supplier-open")).click();
    await expect(page.getByTestId("supplier-detail")).toBeVisible();
    await expect(page.getByTestId("supplier-suspend")).toHaveCount(0);
    expect(await apiPost(page, `/api/v1/admin/suppliers/${s.publicId}/suspend`, { reason: "not allowed" })).toEqual({
      status: 403,
      reason: "missing_permission",
    });
  });
});

test.describe("@WF-061 customers are denied", () => {
  test("@WF-061 a buyer gets Permission Denied", async ({ page }) => {
    await signIn(page, BUYER_OWNER);
    await page.goto("/admin/suppliers");
    await expect(page.getByTestId("permission-denied")).toBeVisible();
    expect((await page.request.get("/api/v1/admin/suppliers")).status()).toBe(403);
  });
});
