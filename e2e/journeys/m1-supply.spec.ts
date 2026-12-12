// T1-33: the M1 half of journeys J3 (supplier lifecycle) and J4 (admin operations), end to end through the real UI with
// four separate sessions (supplier owner, Verification, Moderator, Super Admin):
//   sign up → verify email (outbox code) → register in three steps with documents → submit for verification →
//   Verification starts the review and requests more information → the supplier resubmits → Verification starts the
//   review again, approves every document and the level → the supplier adds a product and submits it → a Moderator
//   requests changes → the supplier fixes and resubmits → the Moderator approves → the listing is live;
//   a Super Admin suspends a user and edits the category tree; the verification audit trail shows the case events.
// Runs at 375, 768 and 1280 px (each width with its own accounts). Locally the records come from the run's throwaway
// database; remotely from the test-support API (./harness.ts) when its secret is configured, else the test skips.
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { TEST_PASSWORD, db, ready as authReady } from "../auth/helpers";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "../design-system/helpers";
import { hydrated } from "../shell/helpers";
import { pdfFile, pngFile, uploadFactoryEvidence, uploadInChecklist } from "../supplier/helpers";
import { REMOTE, authPost } from "../remote";
import {
  JOURNEY_NEEDS_HARNESS,
  JOURNEY_RUNNABLE,
  buyerAccount,
  cleanUp,
  emailCode,
  newNamespace,
  nsEmail,
  rolePage,
  staffInto,
} from "./harness";

const WIDTHS = ["chromium-375", "chromium-768", "chromium-1280"];
const shown = (l: ReturnType<Page["locator"]>) => l.filter({ visible: true }).first();

async function choose(
  page: Page,
  scope: ReturnType<Page["getByTestId"]>,
  label: string | RegExp,
  option: string | RegExp,
) {
  await scope.getByRole("combobox", { name: label }).click();
  await page
    .getByRole(
      "option",
      typeof option === "string" ? { name: option, exact: true } : { name: option },
    )
    .click();
}

/** Opens the verification decision confirm (WF-118) and confirms it. */
async function confirmDecision(page: Page, confirmLabel: string) {
  await page.getByTestId("decision-submit").click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: confirmLabel }).click();
  await expect(dialog).toHaveCount(0);
}

async function adminLoaded(page: Page) {
  await expect(page.getByTestId("page-loading")).toHaveCount(0, { timeout: 15_000 });
}

test.describe("@J3 @J4 M1 supply-side journey", () => {
  test.skip(!JOURNEY_RUNNABLE, JOURNEY_NEEDS_HARNESS);

  test("@J3 @J4 @WF-132 @WF-031 @WF-032 @WF-033 @WF-034 @WF-035 @WF-085 @WF-062 @WF-086 @WF-087 @WF-088 @WF-040 @WF-038 @WF-039 @WF-041 @WF-063 @WF-064 @WF-059 @WF-065 supplier registers, is verified after a resubmission, lists a product through moderation; admin suspends a user and edits the category tree", async ({
    page,
    browser,
  }, info) => {
    test.skip(!WIDTHS.includes(info.project.name), "journey runs at 375, 768 and 1280 px");
    test.setTimeout(300_000);
    const ns = newNamespace("j3m1");
    const namespaces = [ns];
    const email = nsEmail("owner", ns);
    const tradingName = `Journey Jute ${ns.slice(-8)} (fictional)`;
    const legalName = `Journey Jute Mills ${ns.slice(-8)} Ltd. (fictional)`;

    try {
      // ---- 1. Sign up as a supplier and verify the email (WF-132) --------------------------------------------------
      await page.goto("/auth/sign-up?type=supplier");
      await authReady(page);
      const signUp = page.getByTestId("sign-up-card");
      await signUp.getByLabel("Full name").fill("Journey Owner (fictional)");
      await signUp.getByLabel("Work email").fill(email);
      await signUp.getByLabel("Phone").fill("+880 1712 345678");
      await signUp.getByRole("textbox", { name: "Password", exact: true }).fill(TEST_PASSWORD);
      await signUp.getByRole("checkbox", { name: /I agree to the Tenzen/ }).click();
      await signUp.getByRole("button", { name: "Create Supplier Account" }).click();
      await expect(page).toHaveURL(/\/auth\/verify-email\?type=supplier$/);
      const verifyCard = page.getByTestId("verify-email-card");
      await verifyCard.getByLabel("Verification code").fill(await emailCode(page, email));
      await verifyCard.getByRole("button", { name: "Verify Email" }).click();

      // ---- 2. Register in three steps (WF-031..033) ----------------------------------------------------------------
      await expect(page).toHaveURL(/\/onboarding\/supplier$/);
      await authReady(page);
      const card = page.getByTestId("registration-card");
      await expect(card.getByTestId("registration-step")).toHaveAttribute("data-step", "company");
      await card.getByLabel("Legal company name").fill(legalName);
      await card.getByLabel("Trading name").fill(tradingName);
      await choose(page, card, "Business type", "Manufacturer & Exporter");
      await card.getByRole("combobox", { name: "Primary category" }).click();
      await page.getByRole("option", { name: "Jute Products", exact: true }).click();
      await choose(page, card, "Division", "Khulna");
      await card.getByLabel("District").fill("Khulna");
      await card.getByLabel("Postcode").fill("9204");
      await card.getByLabel("Mobile number").fill("+880 1711 223344");
      await card.getByTestId("registration-continue").click();

      await expect(card.getByTestId("registration-step")).toHaveAttribute(
        "data-step",
        "legal_bank",
      );
      await card.getByLabel("Trade License number").fill("KCC-TRAD-2025-771204");
      await card.getByLabel("Trade License expiry").fill("2031-06-30");
      await card.getByRole("textbox", { name: "TIN / BIN" }).fill("6482 1190 3375");
      for (const [kind, name] of [
        ["trade_license", "trade-license.pdf"],
        ["tin_bin", "tin-certificate.pdf"],
        ["ownership", "ownership-deed-cropped.pdf"],
      ] as const) {
        const row = await uploadInChecklist(
          page,
          "registration-legal-documents",
          kind,
          pdfFile(name),
        );
        await expect(row, kind).toHaveAttribute("data-status", "pending_review");
      }
      await card.getByTestId("registration-continue").click();

      await expect(card.getByTestId("registration-step")).toHaveAttribute(
        "data-step",
        "factory_team",
      );
      await card.getByLabel("Floor area (sq ft)").fill("40,000");
      await card.getByLabel("Monthly capacity").fill("25000");
      await choose(page, card, "Capacity unit", "Pieces");
      await uploadFactoryEvidence(page);
      await card.getByRole("checkbox", { name: /Supplier Terms/ }).click();
      await card.getByRole("checkbox", { name: /Prohibited Items/ }).click();
      await card.getByRole("checkbox", { name: /Privacy Policy/ }).click();
      await card.getByTestId("registration-submit").click();
      const done = page.getByTestId("registration-done");
      await expect(done.getByTestId("registration-case-status")).toHaveText("Submitted for review");

      // ---- 3. Verification Center shows the submitted case (WF-034) ------------------------------------------------
      await done.getByTestId("registration-go-verification").click();
      await expect(page).toHaveURL(/\/supplier\/verification$/);
      await expect(page.getByTestId("verification-case-status")).toHaveText("Submitted");
      const company = await page.request.get("/api/v1/supplier/company");
      expect(company.status()).toBe(200);
      const supplierId = ((await company.json()) as { id: string }).id;
      expect(supplierId).toMatch(/^SUP-\d+$/);

      // ---- 4. Verification finds the case, starts the review and requests more information (WF-085, WF-062) --------
      const verifier = await rolePage(browser);
      const vNs = newNamespace("j3v");
      namespaces.push(vNs);
      await staffInto(verifier, "verification", vNs);
      await verifier.goto("/admin/verification");
      await hydrated(verifier);
      await expect(
        verifier.getByRole("heading", { level: 1, name: "Verification Dashboard" }),
      ).toBeVisible();
      await verifier.getByTestId("queue-search").fill(supplierId);
      await verifier.getByTestId("queue-search").press("Enter");
      await expect(
        shown(verifier.getByTestId("queue").getByText(supplierId, { exact: true })),
      ).toBeVisible();
      // Open this supplier's row (not whichever row is first while the search result is still loading).
      await shown(
        verifier
          .getByTestId("queue")
          .locator("tr, li")
          .filter({ hasText: supplierId })
          .getByTestId("queue-review"),
      ).click();
      await expect(verifier).toHaveURL(/\/admin\/verification\/[0-9a-f-]{36}$/);
      const caseUrl = new URL(verifier.url()).pathname;
      await expect(verifier.getByTestId("case-title")).toHaveText(
        `Verification Review — ${supplierId}`,
      );
      await expect(verifier.getByTestId("case-status")).toHaveText("Submitted");
      await expectNoHorizontalOverflow(verifier);
      await verifier.getByTestId("assign-me").click();
      await expect(verifier.getByTestId("case-status")).toHaveText("In Review");
      await verifier.getByRole("radio", { name: "Request more information" }).click();
      await choose(verifier, verifier.locator("body"), "Template", "Document unclear or cut off");
      await verifier.getByRole("checkbox", { name: "Ownership proof" }).click();
      await confirmDecision(verifier, "Send Request");
      await expect(verifier.getByTestId("case-status")).toHaveText("Info Requested");

      // ---- 5. The supplier reads the request and resubmits (WF-034, WF-087) ---------------------------------------
      await page.reload();
      const vc = page.getByTestId("verification-center");
      await expect(vc.getByTestId("verification-case-status")).toHaveText("Info Requested");
      await expect(vc.getByTestId("verification-info-request")).toBeVisible();
      await vc.getByTestId("verification-resubmit-link").click();
      await expect(page).toHaveURL(/\/supplier\/verification\/resubmit$/);
      const form = page.getByTestId("resubmit-page");
      const own = form.getByTestId("resubmit-documents").locator('li[data-doc="ownership"]');
      await expect(own).toHaveAttribute("data-status", "info_requested");
      await uploadInChecklist(
        page,
        "resubmit-documents",
        "ownership",
        pdfFile("ownership-deed-all-pages.pdf"),
      );
      await expect(own).toHaveAttribute("data-status", "pending_review");
      await form
        .getByLabel("Note to verification team")
        .fill("Uploaded the complete ownership deed (all pages).");
      await expectNoHorizontalOverflow(page);
      await form.getByTestId("resubmit-submit").click();
      await expect(page).toHaveURL(/\/supplier\/verification\?submitted=1$/);
      await expect(page.getByTestId("verification-case-status")).toHaveText("Resubmitted");

      // ---- 6. Verification starts the review again, approves the documents and the level (WF-062, WF-086) ---------
      await verifier.goto(caseUrl);
      await hydrated(verifier);
      await expect(verifier.getByTestId("case-status")).toHaveText("Resubmitted");
      await verifier.getByTestId("assign-me").click();
      await expect(verifier.getByTestId("case-status")).toHaveText("In Review");
      await verifier.goto(`${caseUrl}/review`);
      await hydrated(verifier);
      await expect(
        verifier.getByRole("heading", { level: 1, name: "Company Verification Review" }),
      ).toBeVisible();
      for (const kind of ["trade_license", "tin_bin", "ownership", "factory_evidence"]) {
        await verifier.getByTestId(`checklist-view-${kind}`).click();
        await expect(verifier.getByTestId("doc-viewer")).toHaveAttribute("data-doc-kind", kind);
        await verifier.getByTestId("doc-approve").click();
        await expect(verifier.getByTestId("doc-status"), kind).toHaveText("Approved");
      }
      await verifier.getByRole("radio", { name: /^Approve — Verified/ }).click();
      await verifier
        .getByTestId("decision-note")
        .fill("All documents valid after resubmission (fictional e2e).");
      await confirmDecision(verifier, "Approve Level");
      await expect(verifier.getByTestId("case-status")).toHaveText("Approved");
      await expect(verifier.getByTestId("case-history")).toContainText("Approved");

      // The cross-supplier audit trail lists this case's events (WF-088).
      await verifier.goto(`/admin/verification/audit?q=${encodeURIComponent(supplierId)}`);
      await hydrated(verifier);
      await adminLoaded(verifier);
      await expect(shown(verifier.getByText(supplierId, { exact: true }))).toBeVisible();

      // The supplier is now Verified (WF-034) and the dashboard no longer asks for verification (WF-035).
      await page.goto("/supplier/verification");
      await expect(page.getByTestId("verification-case-status")).toHaveText("Approved");
      await page.goto("/supplier");
      await expect(page.getByTestId("supplier-dashboard")).toBeVisible();

      // ---- 7. The supplier adds a product and submits it (WF-038, WF-040, WF-039) ---------------------------------
      await page.goto("/supplier/products");
      await hydrated(page);
      await shown(page.getByRole("link", { name: /Add (a |your first )?Product/i })).click();
      await expect(page).toHaveURL(/\/supplier\/products\/new$/);
      const pf = page.getByTestId("product-form");
      const productName = `Journey Laminated Jute Bag ${ns.slice(-8)} (fictional)`;
      await pf.getByTestId("pf-name").fill(productName);
      await choose(page, page.locator("body"), /^Category/, "Jute Products");
      await choose(page, page.locator("body"), /^Sub-category/, "Jute Bags");
      await pf.locator('[contenteditable="true"]').fill("Laminated jute bag with cotton handles.");
      await pf.getByTestId("pf-next").click();
      await expect(pf.getByTestId("product-step")).toHaveText("Specifications");
      await pf.getByTestId("pf-next").click();
      await expect(pf.getByTestId("product-step")).toHaveText("Pricing & Units");
      await choose(page, page.locator("body"), "Price type", "Price range");
      await pf.getByTestId("pf-price-min").fill("1.20");
      await pf.getByTestId("pf-price-max").fill("1.65");
      await choose(page, page.locator("body"), "Unit", "pc");
      await pf.getByTestId("pf-moq").fill("1000");
      await pf.getByTestId("pf-next").click();
      await expect(pf.getByTestId("product-step")).toHaveText("Media & Shipping");
      await pf
        .locator('input[type="file"]')
        .first()
        .setInputFiles([pngFile("a.png"), pngFile("b.png"), pngFile("c.png")]);
      await expect(
        pf.getByRole("list", { name: "Product images" }).getByRole("listitem"),
      ).toHaveCount(3);
      await pf.getByTestId("pf-lead-time").fill("30");
      await pf.getByTestId("pf-submit").click();
      await expect(page).toHaveURL(/\/supplier\/products\/PRD-\d+$/);
      const productId = /PRD-\d+/.exec(page.url())![0];
      await expect(page.getByTestId("product-detail")).toHaveAttribute(
        "data-status",
        "pending_review",
      );

      // ---- 8. A Moderator finds it in the queue and requests changes (WF-063, WF-064) -----------------------------
      const moderator = await rolePage(browser);
      const mNs = newNamespace("j3m");
      namespaces.push(mNs);
      await staffInto(moderator, "moderator", mNs);
      await moderator.goto("/admin/moderation");
      await hydrated(moderator);
      await adminLoaded(moderator);
      await moderator.getByTestId("queue-search").fill(productId);
      await moderator.getByRole("button", { name: "Search", exact: true }).click();
      await adminLoaded(moderator);
      await shown(
        moderator.getByTestId("queue-product-link").filter({ hasText: productName }),
      ).click();
      await expect(moderator).toHaveURL(new RegExp(`/admin/moderation/${productId}$`));
      await adminLoaded(moderator);
      await expect(moderator.getByTestId("listing")).toContainText(productName);
      const panel = moderator.getByTestId("action-panel");
      await panel.getByRole("radio", { name: "Request Changes" }).check();
      await moderator
        .getByTestId("field-comment-0")
        .fill("Add the fabric weight and handle length.");
      await moderator.getByTestId("decision-submit").click();
      await expect(moderator.getByText(`Changes requested on ${productId}`)).toBeVisible();

      // ---- 9. The supplier sees the comments, fixes the listing and resubmits (WF-039, WF-041) ---------------------
      await page.reload();
      const detail = page.getByTestId("product-detail");
      await expect(detail).toHaveAttribute("data-status", "changes_requested");
      await expect(detail.getByTestId("product-moderation")).toContainText(
        "Add the fabric weight and handle length.",
      );
      await detail.getByTestId("product-edit").click();
      await expect(page).toHaveURL(new RegExp(`/supplier/products/${productId}/edit$`));
      await expect(pf.getByTestId("pf-name")).toHaveValue(productName);
      await pf
        .locator('[contenteditable="true"]')
        .fill("Laminated jute bag, 10 oz fabric, 60 cm cotton handles (fictional).");
      await pf.getByTestId("pf-submit").click();
      await expect(page).toHaveURL(new RegExp(`/supplier/products/${productId}$`));
      await expect(page.getByTestId("product-detail")).toHaveAttribute(
        "data-status",
        "pending_review",
      );

      // ---- 10. The Moderator approves; the listing is live (WF-064, WF-039) ---------------------------------------
      await moderator.goto(`/admin/moderation/${productId}`);
      await hydrated(moderator);
      await adminLoaded(moderator);
      await expect(moderator.getByTestId("listing")).toContainText("10 oz fabric");
      await moderator.getByTestId("action-panel").getByRole("radio", { name: "Approve Listing" }).check();
      await moderator.getByTestId("decision-note").fill("Thanks for the details (fictional e2e).");
      await moderator.getByTestId("decision-submit").click();
      await expect(moderator.getByText(`${productId} approved`)).toBeVisible();
      await page.reload();
      await expect(page.getByTestId("product-detail")).toHaveAttribute("data-status", "approved");

      // ---- 11. A Super Admin suspends a user (WF-059) and edits the category tree (WF-065) -------------------------
      const admin = await rolePage(browser);
      const aNs = newNamespace("j4a");
      const bNs = newNamespace("j4b");
      namespaces.push(aNs, bNs);
      await staffInto(admin, "super_admin", aNs);
      const buyer = await buyerAccount(admin, bNs);
      await admin.goto(`/admin/users?q=${encodeURIComponent(buyer.email)}`);
      await hydrated(admin);
      await adminLoaded(admin);
      await shown(admin.getByTestId("user-row-menu")).click();
      await admin.getByTestId("user-action-suspend").click();
      const dialog = admin.getByRole("alertdialog");
      await expect(dialog.getByRole("heading", { name: /^Suspend / })).toBeVisible();
      await admin
        .getByTestId("user-action-dialog-reason")
        .fill("Fictional e2e journey: suspicious sign-ups");
      await admin.getByTestId("user-action-dialog-typed").fill(buyer.email);
      await admin.getByTestId("user-action-dialog-confirm").click();
      await expect(dialog).toHaveCount(0);
      await expect(shown(admin.getByText("Suspended", { exact: true }))).toBeVisible();
      // The suspended account can no longer sign in.
      const blocked = await authPost(admin.request, "/api/auth/sign-in/email", {
        headers: {
          origin: new URL(info.project.use.baseURL!).origin,
          "x-forwarded-for": "10.9.9.9",
        },
        data: { email: buyer.email, password: TEST_PASSWORD },
      });
      expect(blocked.status(), "suspended user sign-in").not.toBe(200);

      if (!REMOTE) {
        // Category tree: add a sub-category under a hidden parent of this test, rename it, then archive it. Remotely
        // this step is left to e2e/admin/catalog.spec.ts locally: archived categories are not removed by TSUP-04.
        const parent = await db.category.create({
          data: {
            id: randomUUID(),
            name: `Journey Parent ${ns.slice(-8)}`,
            slug: `journey-parent-${ns.slice(-8)}`,
            status: "active",
            visibility: "hidden",
            position: 9100,
          },
        });
        await admin.goto("/admin/categories");
        await hydrated(admin);
        const tree = admin.getByRole("tree", { name: "Category tree" });
        await tree.getByRole("treeitem", { name: new RegExp(parent.name) }).click();
        await admin.getByRole("button", { name: "Add Child" }).click();
        const child = `Journey Child ${ns.slice(-8)}`;
        await admin
          .getByRole("textbox", { name: new RegExp(`New category under ${parent.name}`) })
          .fill(child);
        await admin.getByRole("button", { name: "Add Category" }).click();
        await tree.getByRole("treeitem", { name: new RegExp(child) }).click();
        await expect(admin.getByTestId("category-name")).toHaveValue(child);
        await admin.getByRole("button", { name: "Rename" }).click();
        await admin
          .getByRole("textbox", { name: new RegExp(`New name for ${child}`) })
          .fill(`${child} Renamed`);
        await admin.getByRole("button", { name: "Save Name" }).click();
        await expect(
          tree.getByRole("treeitem", { name: new RegExp(`${child} Renamed`) }),
        ).toBeVisible();
        // B-52 (FF_CATEGORY_DELETE, approved D-31): a category with no products and no sub-categories is deleted
        // (typed name), not archived; the editor offers Delete instead of Archive for it.
        await expect(admin.getByTestId("category-archive")).toHaveCount(0);
        await admin.getByTestId("category-delete").click();
        const del = admin.getByRole("alertdialog", { name: `Delete ${child} Renamed?` });
        await del.getByLabel(`Type ${child} Renamed to confirm`).fill(`${child} Renamed`);
        await del.getByRole("button", { name: "Delete Category" }).click();
        await expect(admin.getByText(`${child} Renamed deleted`)).toBeVisible();
        await expect(tree.getByRole("treeitem", { name: new RegExp(`${child} Renamed`) })).toHaveCount(0);
        expect(await db.category.count({ where: { name: `${child} Renamed` } })).toBe(0);
        await expectNoAxeViolations(admin);

        // Every state change of the journey wrote an audit row (CLAUDE.md fixed rule).
        const vcase = await db.verificationCase.findFirstOrThrow({
          where: { supplier: { publicId: supplierId } },
        });
        const product = await db.product.findUniqueOrThrow({ where: { publicId: productId } });
        const caseActions = (
          await db.auditLog.findMany({ where: { entityId: vcase.id }, select: { action: true } })
        ).map((a) => a.action);
        const productActions = (
          await db.auditLog.findMany({ where: { entityId: product.id }, select: { action: true } })
        ).map((a) => a.action);
        expect(caseActions.length, `case audit: ${caseActions.join(", ")}`).toBeGreaterThanOrEqual(
          5,
        );
        expect(productActions).toEqual(
          expect.arrayContaining(["product.changes_requested", "product.approved"]),
        );
        expect(product.status).toBe("approved");
        expect((await db.user.findUniqueOrThrow({ where: { id: buyer.id } })).status).toBe(
          "suspended",
        );
      }
    } finally {
      await cleanUp(page, namespaces);
    }
  });
});
