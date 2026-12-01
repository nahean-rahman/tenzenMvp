import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { isolateClient, db } from "../auth/helpers";
import { NEEDS_DB, REMOTE } from "../remote";
import {
  BUYER_OWNER,
  SUP1001,
  SUPPLIER_OWNER,
  apiCreateCompleteProduct,
  createSupplier,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  jutebagsCategory,
  moderate,
  originHeader,
  signIn,
  signInFresh,
} from "./helpers";

// Own client IP per test (QA, M2 regression): the per-IP rate classes otherwise couple parallel tests.
test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

test.describe("@WF-039 supplier product detail", () => {
  test("@WF-039 a rejected product shows the moderation decision, stats and history (PRD-03, PRD-10)", async ({
    page,
  }) => {
    await signIn(page, SUPPLIER_OWNER);
    const p = await (await page.request.get("/api/v1/supplier/products/PRD-6304")).json();
    await page.goto("/supplier/products/PRD-6304");
    const d = page.getByTestId("product-detail");
    await expect(d.getByRole("heading", { level: 1 })).toHaveText(p.name);
    await expect(d).toHaveAttribute("data-status", "rejected");
    await expect(d.getByTestId("product-stat-views")).toContainText(String(p.stats.views30d));
    await expect(d.getByTestId("product-moderation")).toBeVisible();
    await expect(d.getByTestId("product-history").getByRole("list")).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });

  test("@WF-039 another company's product and a malformed id are not found", async ({ page }) => {
    await signIn(page, SUPPLIER_OWNER);
    await page.goto("/supplier/products/PRD-6307"); // SUP-1004's product
    await expect(page.getByTestId("product-not-found")).toBeVisible();
    expect((await page.request.get("/api/v1/supplier/products/PRD-6307")).status()).toBe(404);
    await expectNoAxeViolations(page);
    await page.goto("/supplier/products/not-a-product");
    await expect(page.getByTestId("product-detail")).toHaveCount(0);
  });

  test("@WF-039 Sales sees no archive or delete; Viewer sees no actions at all", async ({ page }) => {
    await signIn(page, SUP1001.sales);
    await page.goto("/supplier/products/PRD-6302"); // draft
    const actions = page.getByTestId("product-actions");
    await expect(actions.getByRole("button", { name: "Submit for Review" })).toBeVisible();
    await expect(actions.getByRole("button", { name: "Archive" })).toHaveCount(0);
    await expect(actions.getByRole("button", { name: "Delete Draft" })).toHaveCount(0);
    await page.context().clearCookies();
    await signIn(page, SUP1001.viewer);
    await page.goto("/supplier/products/PRD-6302");
    await expect(page.getByTestId("product-detail")).toBeVisible();
    await expect(page.getByTestId("product-actions")).toHaveCount(0);
    await expect(page.getByTestId("product-edit")).toHaveCount(0);
    await expectNoAxeViolations(page);
  });

  test("@WF-039 journey: submit from the detail page, then archive, restore, duplicate and delete", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const s = await createSupplier({ tag: "pdetail", level: "verified" });
    await signInFresh(page, s.owner.email);
    const { sub } = await jutebagsCategory();
    const id = await apiCreateCompleteProduct(page, sub.id, "Detail Jute Tote (fictional)");
    await page.goto(`/supplier/products/${id}`);
    const d = page.getByTestId("product-detail");
    await d.getByTestId("product-actions").getByRole("button", { name: "Submit for Review" }).click();
    await expect(d).toHaveAttribute("data-status", "pending_review");
    await expect(d.getByTestId("product-history")).toContainText("Submitted for review");
    await expect(d.getByTestId("product-edit")).toHaveCount(0);

    await moderate(id, "approved");
    await page.reload();
    await expect(d).toHaveAttribute("data-status", "approved");
    await d.getByTestId("product-actions").getByRole("button", { name: "Archive" }).click();
    const dlg = page.getByRole("alertdialog");
    await expect(dlg).toContainText("Buyers will no longer find it");
    await dlg.getByRole("button", { name: "Archive Product" }).click();
    await expect(d).toHaveAttribute("data-status", "archived");
    await d.getByTestId("product-actions").getByRole("button", { name: "Restore from Archive" }).click();
    await expect(d).toHaveAttribute("data-status", /draft|approved/);

    await d.getByTestId("product-actions").getByRole("button", { name: "Duplicate" }).click();
    await expect(page).toHaveURL(/\/supplier\/products\/PRD-\d+\/edit$/);
    const copyId = /PRD-\d+/.exec(page.url())![0];
    expect(copyId).not.toBe(id);
    await page.goto(`/supplier/products/${copyId}`);
    await page.getByTestId("product-actions").getByRole("button", { name: "Delete Draft" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete Draft" }).click();
    await expect(page).toHaveURL(/\/supplier\/products$/);
    expect((await page.request.get(`/api/v1/supplier/products/${copyId}`)).status()).toBe(404);
    await expectNoAxeViolations(page);
  });

  // S3 (QA M1): field comments use the labels the moderator picked from (WF-064), not the API keys.
  test("@WF-039 a changes-requested product shows the moderator's field comments with field labels", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const s = await createSupplier({ tag: "pdetail-comments", level: "verified" });
    await signInFresh(page, s.owner.email);
    const { sub } = await jutebagsCategory();
    const id = await apiCreateCompleteProduct(page, sub.id, "Commented Jute Tote (fictional)");
    const sent = await page.request.post(`/api/v1/supplier/products/${id}/submit`, { headers: originHeader(page), data: {} });
    expect(sent.status(), await sent.text()).toBe(200);
    // The decision as MOD-03 records it (product-moderation.ts decisionAfter): status + audit row with fieldComments.
    const p = await db.product.findUniqueOrThrow({ where: { publicId: id } });
    await db.product.update({ where: { id: p.id }, data: { status: "changes_requested", version: { increment: 1 } } });
    await db.auditLog.create({
      data: {
        id: randomUUID(),
        actorId: null,
        actorRole: "staff:moderator",
        action: "product.changes_requested",
        entityType: "Product",
        entityId: p.id,
        entityPublicId: p.publicId,
        before: { status: p.status },
        after: {
          fieldComments: {
            description: "Add the fabric weight (fictional e2e).",
            priceMin: "Check the lowest price (fictional e2e).",
          },
          note: null,
        },
      },
    });
    await page.goto(`/supplier/products/${id}`);
    const card = page.getByTestId("product-moderation");
    await expect(card).toBeVisible();
    const items = card.getByRole("listitem");
    await expect(items.filter({ hasText: "Add the fabric weight" })).toContainText("Description:");
    await expect(items.filter({ hasText: "Check the lowest price" })).toContainText("Minimum price:");
    await expect(card).not.toContainText("description:");
    await expect(card).not.toContainText("priceMin");
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });

  test("@WF-039 buyers are denied", async ({ page }) => {
    await signIn(page, BUYER_OWNER);
    await page.goto("/supplier/products/PRD-6302");
    await expect(page.getByTestId("product-detail")).toHaveCount(0);
    expect((await page.request.get("/api/v1/supplier/products/PRD-6302")).status()).toBe(403);
  });
});
