// WF-065 Category taxonomy editor and WF-066 HS code mapping (T1-27). Each journey edits categories and HS codes it
// created itself (unique names), so viewport projects never collide.
import { expect, test } from "@playwright/test";
import { NEEDS_DB, NEEDS_STAFF_FIXTURE, REMOTE, STAFF_FIXTURE_AVAILABLE } from "../remote";
import { releaseStaffFixtures } from "../auth/staff-api";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "../design-system/helpers";
import { BUYER_OWNER, signIn } from "../shell/helpers";
import {
  apiPost,
  auditRows,
  db,
  expectSupportConsoleOnly,
  loaded,
  makeCategory,
  makePendingProduct,
  ready,
  shown,
  staffPage,
  unique,
} from "./fixtures";

// T6-17: TSUP-04 removes this worker's staff fixture namespaces (no-op without the test-support API).
test.afterAll(async () => releaseStaffFixtures());

test.describe("@WF-065 category taxonomy editor", () => {
  test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);

  test("@WF-065 a moderator adds a sub-category in the tree, renames it and saves its form; axe and no overflow", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    await staffPage(page, ["moderator"]);
    const parent = await makeCategory({ name: unique("E2E Parent") });
    await page.goto("/admin/categories");
    await ready(page);
    await expect(page.getByRole("heading", { level: 1, name: "Category & Taxonomy" })).toBeVisible();
    const tree = page.getByRole("tree", { name: "Category tree" });
    await expect(tree).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    await tree.getByRole("treeitem", { name: new RegExp(parent.name) }).click();
    await expect(page.getByTestId("category-name")).toHaveValue(parent.name);
    await page.getByRole("button", { name: "Add Child" }).click();
    const childName = unique("E2E Child");
    await page.getByRole("textbox", { name: new RegExp(`New category under ${parent.name}`) }).fill(childName);
    await page.getByRole("button", { name: "Add Category" }).click();
    // The tree keeps focus on the parent (expanded); select the new child to edit it.
    await tree.getByRole("treeitem", { name: new RegExp(childName) }).click();
    await expect(page.getByTestId("category-name")).toHaveValue(childName);
    const child = await db.category.findFirstOrThrow({ where: { name: childName } });
    expect(child.parentId).toBe(parent.id);

    // Rename through the tree toolbar (ACAT-03 with the version).
    const renamed = `${childName} Renamed`;
    await page.getByRole("button", { name: "Rename" }).click();
    await page.getByRole("textbox", { name: new RegExp(`New name for ${childName}`) }).fill(renamed);
    await page.getByRole("button", { name: "Save Name" }).click();
    await expect(tree.getByRole("treeitem", { name: new RegExp(renamed) })).toBeVisible();

    // Edit the form: description, HS hint, hidden; unsaved indicator, then save.
    await expect(page.getByTestId("category-name")).toHaveValue(renamed);
    await page.getByLabel("Default HS hint").fill("6305.10");
    await expect(page.getByTestId("unsaved-indicator")).toBeVisible();
    // A sub-category starts visible; hiding it keeps the public tree of parallel runs unchanged (its parent is hidden).
    await expect(page.getByRole("checkbox", { name: "Visible in marketplace" })).toBeChecked();
    await page.getByRole("checkbox", { name: "Visible in marketplace" }).click();
    await page.getByTestId("category-save").click();
    await expect(page.getByText(`${renamed} saved`)).toBeVisible();
    const saved = await db.category.findUniqueOrThrow({ where: { id: child.id } });
    expect(saved.hsHint).toBe("6305.10");
    expect(saved.visibility).toBe("hidden");
    expect(saved.version).toBeGreaterThan(child.version);
  });

  test("@WF-065 a stale save shows the conflict banner and reloads", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    await staffPage(page, ["super_admin"]);
    const c = await makeCategory({ name: unique("E2E Stale") });
    await page.goto("/admin/categories");
    await ready(page);
    await page.getByRole("tree", { name: "Category tree" }).getByRole("treeitem", { name: new RegExp(c.name) }).click();
    await page.getByTestId("category-slug").fill(`${c.slug}-x`);
    // Someone else saves first (ADR-005 version bump).
    await db.category.update({ where: { id: c.id }, data: { description: "Changed elsewhere", version: { increment: 1 } } });
    await page.getByTestId("category-save").click();
    const banner = page.locator("[data-conflict]");
    await expect(banner).toBeVisible();
    await expect(banner).toContainText(`Someone else changed the category ${c.name}`);
    await expectNoAxeViolations(page);
    await banner.getByRole("button", { name: /Reload/ }).click();
    await expect(page.locator("[data-conflict]")).toHaveCount(0);
    await expect(page.getByTestId("category-slug")).toHaveValue(c.slug);
  });

  test("@WF-065 archiving needs a reason and the typed name", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    await staffPage(page, ["moderator"]);
    // B-52 (approved D-31, FF_CATEGORY_DELETE): a category with no products and no sub-categories offers Delete
    // instead of Archive; one that holds a product (any status) can only be archived.
    const empty = await makeCategory({ name: unique("E2E Empty") });
    const c = await makeCategory({ name: unique("E2E Archive") });
    await makePendingProduct("archive", c.id);
    await page.goto("/admin/categories");
    await ready(page);
    const tree = page.getByRole("tree", { name: "Category tree" });
    await tree.getByRole("treeitem", { name: new RegExp(empty.name) }).click();
    await expect(page.getByTestId("category-delete")).toBeVisible();
    await expect(page.getByTestId("category-archive")).toHaveCount(0);
    await tree.getByRole("treeitem", { name: new RegExp(c.name) }).click();
    await expect(page.getByTestId("category-delete")).toHaveCount(0);
    await page.getByTestId("category-archive").click();
    await page.getByTestId("archive-dialog-reason").fill("Fictional e2e: merged into another category");
    await page.getByTestId("archive-dialog-typed").fill(c.name);
    await page.getByTestId("archive-dialog-confirm").click();
    await expect(page.getByText(`${c.name} archived`)).toBeVisible();
    expect((await db.category.findUniqueOrThrow({ where: { id: c.id } })).status).toBe("archived");
    expect(await auditRows("category.archived", { entityId: c.id })).toHaveLength(1);
  });

  test("@WF-065 verification, support and finance cannot manage categories (page and API)", async ({ page }) => {
    for (const role of ["verification", "support", "finance"] as const) {
      await page.context().clearCookies();
      await staffPage(page, [role]);
      await page.goto("/admin/categories");
      // B-46 (approved D-31): a support-only user holds no Admin console, so the shell denies it before the page.
      if (role === "support") await expectSupportConsoleOnly(page);
      else await expect(page.getByTestId("page-permission-denied"), role).toBeVisible();
      expect(await apiPost(page, "/api/v1/admin/categories", { name: "Not allowed" }), role).toEqual({
        status: 403,
        reason: "missing_permission",
      });
    }
  });
});

test.describe("@WF-066 HS code mapping", () => {
  test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);

  test("@WF-066 a moderator adds a mapping, remaps it inline and deletes it; axe and no overflow", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    await staffPage(page, ["moderator"]);
    const cat = await makeCategory({ name: unique("E2E HS Cat") });
    const code = `99${String(Math.floor(Math.random() * 100)).padStart(2, "0")}.${String(Math.floor(Math.random() * 100)).padStart(2, "0")}.${String(Math.floor(Math.random() * 100)).padStart(2, "0")}`;
    await page.goto("/admin/categories/hs-codes");
    await ready(page);
    await loaded(page);
    await expect(page.getByRole("heading", { level: 1, name: "HS Code Mapping" })).toBeVisible();
    await expect(page.getByText("Duty notes are informational for buyers")).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    await page.getByTestId("hs-add").click();
    await page.getByTestId("hs-save").click();
    await expect(page.getByText("Enter a valid HS code, like 6305.10.")).toBeVisible();
    await page.getByTestId("hs-code").fill(code);
    await page.getByTestId("hs-description").fill("Fictional e2e goods");
    await page.getByLabel("EU duty note").fill("GSP 0%");
    await page.getByTestId("hs-form").getByRole("checkbox", { name: cat.name }).click();
    await expectNoAxeViolations(page);
    await page.getByTestId("hs-save").click();
    await expect(page.getByText(`${code} added`)).toBeVisible();
    const row = await db.hsCode.findFirstOrThrow({ where: { code }, include: { categories: true } });
    expect(row.dutyNotesEu).toBe("GSP 0%");
    expect(row.categories.map((c) => c.categoryId)).toEqual([cat.id]);

    await page.getByTestId("hs-search").fill(code);
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await loaded(page);
    await shown(page.getByRole("combobox", { name: `Category for ${code}` })).click();
    await page.getByRole("option", { name: "Not mapped" }).click();
    await expect(page.getByText(`${code} unmapped`)).toBeVisible();
    expect(await db.categoryHsCode.count({ where: { hsCodeId: row.id } })).toBe(0);

    await page.getByRole("button", { name: `Delete ${code}` }).click();
    const confirm = page.getByRole("alertdialog");
    await confirm.getByRole("textbox").fill(code);
    await confirm.getByRole("button", { name: "Delete HS Code" }).click();
    await expect(page.getByText(`${code} deleted`)).toBeVisible();
    expect(await db.hsCode.count({ where: { code } })).toBe(0);
  });

  test("@WF-066 import checks the file first, then imports", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    await staffPage(page, ["super_admin"]);
    const code = `98${String(Math.floor(Math.random() * 100)).padStart(2, "0")}.${String(Math.floor(Math.random() * 100)).padStart(2, "0")}.${String(Math.floor(Math.random() * 100)).padStart(2, "0")}`;
    await page.goto("/admin/categories/hs-codes");
    await ready(page);
    await page.getByTestId("hs-import").click();
    await page.getByTestId("hs-import-text").fill(`code,description,duty_eu,duty_us\n${code},Fictional imported goods,GSP 0%,2%\nbad,Broken row,,`);
    await expect(page.getByTestId("hs-import-run")).toBeDisabled();
    await page.getByTestId("hs-import-check").click();
    const preview = page.getByTestId("hs-import-preview");
    await expect(preview).toContainText("1 to add");
    await expect(preview).toContainText("Row 2");
    await expectNoAxeViolations(page);
    expect(await db.hsCode.count({ where: { code } })).toBe(0);
    await page.getByTestId("hs-import-run").click();
    await expect(page.getByText("1 added, 0 updated, 0 skipped")).toBeVisible();
    expect(await db.hsCode.count({ where: { code } })).toBe(1);
  });

  test("@WF-066 roles without category management are denied", async ({ page }) => {
    await staffPage(page, ["operations"]);
    await page.goto("/admin/categories/hs-codes");
    await expect(page.getByTestId("page-permission-denied")).toBeVisible();
    expect((await page.request.get("/api/v1/admin/hs-codes")).status()).toBe(403);
  });
});

test.describe("@WF-065 @WF-066 customers are denied", () => {
  test("@WF-065 @WF-066 a buyer gets Permission Denied", async ({ page }) => {
    await signIn(page, BUYER_OWNER);
    for (const path of ["/admin/categories", "/admin/categories/hs-codes"]) {
      await page.goto(path);
      await expect(page.getByTestId("permission-denied")).toBeVisible();
    }
  });
});
