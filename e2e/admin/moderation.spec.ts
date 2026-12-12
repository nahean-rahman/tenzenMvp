// WF-063 Product moderation queue and WF-064 moderation detail / action panel (T1-28). Each journey moderates its
// own freshly created pending listing, so the viewport projects never decide the same product.
import { expect, test } from "@playwright/test";
import { NEEDS_DB, NEEDS_STAFF_FIXTURE, REMOTE, STAFF_FIXTURE_AVAILABLE } from "../remote";
import { releaseStaffFixtures } from "../auth/staff-api";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "../design-system/helpers";
import { BUYER_OWNER, signIn } from "../shell/helpers";
import { apiPost, auditRows, db, expectSupportConsoleOnly, loaded, makePendingProduct, ready, shown, staffPage } from "./fixtures";

// T6-17: TSUP-04 removes this worker's staff fixture namespaces (no-op without the test-support API).
test.afterAll(async () => releaseStaffFixtures());

test.describe("@WF-063 moderation queue", () => {
  test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);

  test("@WF-063 a moderator finds a pending listing, filters and quick-approves it; axe and no overflow", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    await staffPage(page, ["moderator"]);
    const { product, name } = await makePendingProduct("queue");
    await page.goto("/admin/moderation");
    await ready(page);
    await loaded(page);
    await expect(page.getByRole("heading", { level: 1, name: "Product Moderation Queue" })).toBeVisible();
    for (const t of ["All pending", "New listings", "Edits"]) {
      await expect(page.getByRole("tab", { name: t, exact: true })).toBeVisible();
    }
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    await page.getByTestId("queue-search").fill(product.publicId);
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await loaded(page);
    await expect(shown(page.getByTestId("queue-product-link").filter({ hasText: name }))).toBeVisible();

    await shown(page.getByTestId("quick-approve")).click();
    const confirm = page.getByRole("alertdialog");
    await expect(confirm.getByRole("heading", { name: `Approve ${product.publicId}?` })).toBeVisible();
    await confirm.getByRole("button", { name: "Approve Listing" }).click();
    await expect(page.getByText(`${product.publicId} approved`)).toBeVisible();
    await expect(page.getByRole("heading", { name: "No listings match these filters" })).toBeVisible();
    // A11Y-03: the decided row left the queue; focus lands on the next row's Review link, here (the filtered list
    // is now empty) the page heading, never <body>.
    await expect(page.getByRole("heading", { level: 1, name: "Product Moderation Queue" })).toBeFocused();
    expect((await db.product.findUniqueOrThrow({ where: { id: product.id } })).status).toBe("approved");
    expect(await auditRows("product.approved", { entityId: product.id })).toHaveLength(1);
  });

  test("@WF-063 filtered-empty state clears the filters", async ({ page }) => {
    // B-46 (approved D-31): a support-only user holds no Admin console; Verification views the queue read-only.
    await staffPage(page, ["verification"], "empty");
    await page.goto("/admin/moderation");
    await ready(page);
    await page.getByTestId("queue-search").fill("no-such-listing-zz9");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await loaded(page);
    await expect(page.getByRole("heading", { name: "No listings match these filters" })).toBeVisible();
    // Verification views the queue but has no decisions.
    await expect(page.getByTestId("quick-approve")).toHaveCount(0);
    await shown(page.getByTestId("clear-filters")).click();
    await loaded(page);
    await expect(page.getByTestId("queue-search")).toHaveValue("");
    await expectNoAxeViolations(page);
  });

  test("@WF-063 finance has no moderation access (page and API)", async ({ page }) => {
    await staffPage(page, ["finance"]);
    await page.goto("/admin/moderation");
    await expect(page.getByTestId("page-permission-denied")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "You don't have access" })).toBeVisible();
    expect((await page.request.get("/api/v1/admin/moderation/queue")).status()).toBe(403);
    await expectNoAxeViolations(page);
  });
});

test.describe("@WF-064 moderation detail and action panel", () => {
  test.skip(REMOTE, NEEDS_STAFF_FIXTURE);

  test("@WF-064 a moderator rejects with a policy reason after a named confirmation", async ({ page }) => {
    await staffPage(page, ["moderator"]);
    const { product, name } = await makePendingProduct("reject");
    await page.goto(`/admin/moderation/${product.publicId}`);
    await ready(page);
    await loaded(page);
    await expect(page.getByRole("heading", { level: 1, name: `Moderation — ${product.publicId}` })).toBeVisible();
    await expect(page.getByTestId("listing")).toContainText(name);
    await expect(page.getByTestId("listing")).toContainText("$1.20 – $1.80");
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    const panel = page.getByTestId("action-panel");
    // UX-4: no decision is preselected; submitting without one is a validation error, focused (A11Y-08).
    for (const name of ["Request Changes", "Reject Listing", "Approve Listing"]) {
      await expect(panel.getByRole("radio", { name })).not.toBeChecked();
    }
    await page.getByTestId("decision-submit").click();
    await expect(panel.getByText("Choose a decision.")).toBeVisible();
    await expect(panel.getByRole("radio", { name: "Request Changes" })).toBeFocused();
    await panel.getByRole("radio", { name: "Reject Listing" }).check();
    await page.getByTestId("decision-submit").click();
    await expect(panel.getByText("Choose a reason.")).toBeVisible();
    await expect(panel.getByText("Tell the supplier what to fix (at least 3 characters).")).toBeVisible();
    // A11Y-08: focus goes to the first invalid control, the reason.
    await expect(panel.getByRole("combobox", { name: "Policy reason" })).toBeFocused();
    await panel.getByRole("combobox", { name: "Policy reason" }).click();
    await page.getByRole("option", { name: "Brand or IP concern" }).click();
    await page.getByTestId("decision-note").fill("Remove references to third-party brands (fictional e2e).");
    await page.getByTestId("decision-submit").click();
    const confirm = page.getByRole("alertdialog");
    await expect(confirm.getByRole("heading", { name: `Reject ${product.publicId}?` })).toBeVisible();
    await confirm.getByRole("button", { name: "Reject Listing" }).click();
    await expect(page.getByText(`${product.publicId} rejected`)).toBeVisible();
    await expect(page.getByTestId("action-panel-readonly")).toBeVisible();
    const row = await db.product.findUniqueOrThrow({ where: { id: product.id } });
    expect(row.status).toBe("rejected");
    const audit = await auditRows("product.rejected", { entityId: product.id });
    expect(audit).toHaveLength(1);
    expect((audit[0]!.after as { reasonCode?: string }).reasonCode).toBe("ip_concern");
  });

  test("@WF-064 a moderator requests changes with field comments", async ({ page }) => {
    await staffPage(page, ["moderator"]);
    const { product } = await makePendingProduct("changes");
    await page.goto(`/admin/moderation/${product.publicId}`);
    await ready(page);
    await loaded(page);
    const panel = page.getByTestId("action-panel");
    await panel.getByRole("radio", { name: "Request Changes" }).check();
    await page.getByTestId("decision-submit").click();
    await expect(panel.getByText("Comment on at least one field.")).toBeVisible();
    await page.getByTestId("field-comment-0").fill("Add the fabric weight and handle length (fictional e2e).");
    await expectNoAxeViolations(page);
    await page.getByTestId("decision-submit").click();
    await expect(page.getByText(`Changes requested on ${product.publicId}`)).toBeVisible();
    expect((await db.product.findUniqueOrThrow({ where: { id: product.id } })).status).toBe("changes_requested");
    const audit = await auditRows("product.changes_requested", { entityId: product.id });
    expect((audit[0]!.after as { fieldComments?: Record<string, string> }).fieldComments).toHaveProperty("description");
  });

  test("@WF-064 a moderator approves from the detail page; a second decision shows the conflict", async ({ page }) => {
    await staffPage(page, ["moderator"]);
    const { product } = await makePendingProduct("approve");
    await page.goto(`/admin/moderation/${product.publicId}`);
    await ready(page);
    await loaded(page);
    // Someone else decides first (another moderator via the API).
    await db.product.update({ where: { id: product.id }, data: { status: "approved" } });
    await page.getByTestId("action-panel").getByRole("radio", { name: "Approve Listing" }).check();
    await page.getByTestId("decision-submit").click();
    await expect(page.locator("[data-conflict]")).toBeVisible();
    await expect(page.locator("[data-conflict]")).toContainText(`Someone else changed listing ${product.publicId}`);
    await page.getByRole("button", { name: /Reload/ }).click();
    await expect(page.getByTestId("action-panel-readonly")).toBeVisible();

    const second = await makePendingProduct("approve2");
    await page.goto(`/admin/moderation/${second.product.publicId}`);
    await ready(page);
    await loaded(page);
    await page.getByTestId("action-panel").getByRole("radio", { name: "Approve Listing" }).check();
    await page.getByTestId("decision-note").fill("Looks good (fictional e2e).");
    await page.getByTestId("decision-submit").click();
    await expect(page.getByText(`${second.product.publicId} approved`)).toBeVisible();
    expect((await db.product.findUniqueOrThrow({ where: { id: second.product.id } })).status).toBe("approved");
  });

  test("@WF-064 approving with an open flag warns and asks for confirmation first", async ({ page }) => {
    await staffPage(page, ["moderator"]);
    const { product } = await makePendingProduct("flagged");
    await db.flagHit.create({
      data: {
        targetType: "product",
        targetId: product.id,
        productId: product.id,
        supplierId: product.supplierId,
        severity: "high",
        reason: "Restricted keyword (fictional e2e)",
        matched: "replica",
      },
    });
    await page.goto(`/admin/moderation/${product.publicId}`);
    await ready(page);
    await loaded(page);
    const panel = page.getByTestId("action-panel");
    await panel.getByRole("radio", { name: "Approve Listing" }).check();
    await expect(panel.getByText("1 open flag")).toBeVisible();
    await page.getByTestId("decision-submit").click();
    const confirm = page.getByRole("alertdialog");
    await expect(confirm.getByRole("heading", { name: `Approve ${product.publicId} with 1 open flag?` })).toBeVisible();
    // Cancelling keeps the listing pending.
    await confirm.getByRole("button", { name: "Cancel" }).click();
    expect((await db.product.findUniqueOrThrow({ where: { id: product.id } })).status).toBe("pending_review");
    await page.getByTestId("decision-submit").click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Approve Anyway" }).click();
    await expect(page.getByText(`${product.publicId} approved`)).toBeVisible();
    expect((await db.product.findUniqueOrThrow({ where: { id: product.id } })).status).toBe("approved");
  });

  test("@WF-064 verification views the listing read-only, support has no Admin console (B-46); the API refuses their decisions", async ({ page }) => {
    const { product } = await makePendingProduct("readonly");
    for (const role of ["verification", "support"] as const) {
      await page.context().clearCookies();
      await staffPage(page, [role]);
      await page.goto(`/admin/moderation/${product.publicId}`);
      await ready(page);
      if (role === "support") {
        // B-46 (approved D-31): a support-only user holds no Admin console; the shell denies the page.
        await expectSupportConsoleOnly(page);
      } else {
        await loaded(page);
        await expect(page.getByTestId("action-panel-readonly"), role).toContainText("Super Admins and Moderators decide");
      }
      await expect(page.getByTestId("action-panel"), role).toHaveCount(0);
      expect(await apiPost(page, `/api/v1/admin/moderation/products/${product.publicId}/approve`, {}), role).toEqual({
        status: 403,
        reason: "missing_permission",
      });
    }
    expect((await db.product.findUniqueOrThrow({ where: { id: product.id } })).status).toBe("pending_review");
  });
});

test.describe("@WF-063 @WF-064 customers are denied", () => {
  test("@WF-063 @WF-064 a buyer gets Permission Denied", async ({ page }) => {
    await signIn(page, BUYER_OWNER);
    for (const path of ["/admin/moderation", "/admin/moderation/PRD-1"]) {
      await page.goto(path);
      await expect(page.getByTestId("permission-denied")).toBeVisible();
    }
  });
});
