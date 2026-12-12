import { expect, test } from "@playwright/test";
import { isolateClient, db } from "../auth/helpers";
import { NEEDS_DB, REMOTE } from "../remote";
import {
  BUYER_OWNER,
  STATE_OWNERS,
  SUP1001,
  SUPPLIER_OWNER,
  apiAddDocument,
  createSupplier,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  pdfFile,
  requestInfo,
  signIn,
  signInFresh,
  uploadInChecklist,
} from "./helpers";

// Own client IP per test (QA, M2 regression): the per-IP rate classes otherwise couple parallel tests.
test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

test.describe("@WF-034 verification center (seed states)", () => {
  test("@WF-034 a submitted case: status, locked documents, history", async ({ page }) => {
    await signIn(page, STATE_OWNERS.submitted);
    await page.goto("/supplier/verification");
    const vc = page.getByTestId("verification-center");
    await expect(vc.getByRole("heading", { level: 1, name: "Verification Center" })).toBeVisible();
    await expect(vc).toHaveAttribute("data-case-status", "submitted");
    await expect(vc.getByTestId("verification-case-status")).toHaveText("Submitted");
    await expect(vc.getByText("Documents are locked while our team reviews them")).toBeVisible();
    const checklist = vc.getByTestId("verification-checklist");
    await expect(checklist.getByRole("list", { name: "Verification documents" })).toBeVisible();
    await expect(checklist.locator('li[data-doc="trade_license"]')).toHaveAttribute(
      "data-status",
      "pending_review",
    );
    // Under review: nothing can be uploaded or replaced.
    await expect(checklist.getByRole("button", { name: /^(Upload|Replace) / })).toHaveCount(0);
    await expect(vc.getByRole("list", { name: "Status history" })).toContainText(
      "Submitted for review",
    );
    await expect(
      vc.getByRole("list", { name: "Verification levels" }).locator('[aria-current="step"]'),
    ).toContainText("Unverified");
    await expect(vc.getByTestId("verification-submit-panel")).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });

  test("@WF-034 a rejected case shows the decision and the reviewer notes", async ({ page }) => {
    await signIn(page, STATE_OWNERS.rejected);
    await page.goto("/supplier/verification");
    const vc = page.getByTestId("verification-center");
    await expect(vc.getByTestId("verification-case-status")).toHaveText("Rejected");
    await expect(vc.getByText("Verification was not approved")).toBeVisible();
    await expect(vc.locator('li[data-status="rejected"]').first()).toContainText("Reviewer note:");
    await expectNoAxeViolations(page);
  });

  test("@WF-034 a verified supplier keeps its level; viewers see the read-only center", async ({
    page,
  }) => {
    await signIn(page, SUP1001.viewer);
    await page.goto("/supplier/verification");
    const vc = page.getByTestId("verification-center");
    await expect(
      vc.getByText("Keep documents current to keep your Verified Exporter (ERC) badge."),
    ).toBeVisible();
    await expect(vc.getByTestId("verification-read-only")).toBeVisible();
    await expect(
      vc.getByTestId("verification-checklist").getByRole("button", { name: /^(Upload|Replace) / }),
    ).toHaveCount(0);
    await expectNoAxeViolations(page);
  });

  test("@WF-034 a buyer without a supplier company is offered supplier registration", async ({
    page,
  }) => {
    await signIn(page, BUYER_OWNER);
    await page.goto("/supplier/verification");
    await expect(page.getByRole("link", { name: "Set Up a Supplier Account" })).toHaveAttribute(
      "href",
      "/onboarding/supplier",
    );
    await expect(page.getByTestId("verification-center")).toHaveCount(0);
  });

  test("@WF-034 loading skeleton, then an error with reference and Try Again", async ({ page }) => {
    await signIn(page, SUPPLIER_OWNER);
    let fail = true;
    await page.route("**/api/v1/supplier/verification", async (route) => {
      await new Promise((r) => setTimeout(r, 600));
      if (fail) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            error: { code: "INTERNAL_ERROR", message: "x", requestId: "req-e2e-ver" },
          }),
        });
      } else {
        await route.continue();
      }
    });
    await page.goto("/supplier/verification");
    await expect(
      page.getByRole("status").filter({ hasText: "Loading the verification center" }),
    ).toBeVisible();
    const err = page.getByTestId("load-error");
    await expect(
      err.getByRole("heading", { level: 1, name: "We couldn't load the verification center" }),
    ).toBeVisible();
    await expect(err).toContainText("req-e2e-ver");
    await expectNoAxeViolations(page);
    fail = false;
    await err.getByRole("button", { name: "Try Again" }).click();
    await expect(page.getByTestId("verification-center")).toBeVisible();
  });

  test("@WF-087 nothing to resubmit unless the team asked for information", async ({ page }) => {
    await signIn(page, STATE_OWNERS.submitted);
    await page.goto("/supplier/verification/resubmit");
    const empty = page.getByTestId("resubmit-empty");
    await expect(empty.getByRole("heading", { name: "Nothing to resubmit" })).toBeVisible();
    await expect(empty.getByRole("link", { name: "Go to Verification Center" })).toHaveAttribute(
      "href",
      "/supplier/verification",
    );
    await expectNoAxeViolations(page);
  });
});

test.describe("@WF-034 @WF-087 verification journeys", () => {
  test.skip(REMOTE, NEEDS_DB);

  test("@WF-034 the Owner uploads documents and submits for review (VER-02, VER-05)", async ({
    page,
  }) => {
    const s = await createSupplier({ tag: "vc-submit", members: ["manager", "sales"] });
    await signInFresh(page, s.owner.email);
    await page.goto("/supplier/verification");
    const vc = page.getByTestId("verification-center");
    await expect(vc.getByTestId("verification-case-status")).toHaveText("Not Started");
    await expect(vc.getByRole("list", { name: "Status history" })).toHaveCount(0);
    await expect(vc.getByText("Nothing submitted yet")).toBeVisible();
    const row = await uploadInChecklist(page, "verification-checklist", "trade_license", pdfFile());
    await expect(row).toHaveAttribute("data-status", "pending_review");
    await expect(row.getByTestId("doc-view-trade_license")).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    await vc.getByRole("radio", { name: "Verified Exporter (ERC)" }).click();
    // FF_VERIFICATION_SUBMIT_CHECK (B-49 (a) approved, BR-VER-19): every document the level needs must be uploaded
    // first; the panel lists the missing ones and nothing is submitted.
    await vc.getByTestId("verification-submit").click();
    const missing = vc.getByTestId("verification-submit-panel").getByRole("listitem");
    await expect(missing).toHaveText([
      "Upload the TIN / BIN certificate.",
      "Upload the Ownership proof.",
      "Upload the Factory evidence (photos or lease).",
      "Upload the Export Registration Certificate (ERC).",
    ]);
    await expect(vc.getByTestId("verification-case-status")).toHaveText("Not Started");
    expect((await db.verificationCase.findUniqueOrThrow({ where: { id: s.caseId } })).status).toBe(
      "not_started",
    );
    for (const kind of ["tin_bin", "ownership", "factory_evidence", "erc"]) {
      const r = await uploadInChecklist(page, "verification-checklist", kind, pdfFile(`${kind}.pdf`));
      await expect(r).toHaveAttribute("data-status", "pending_review");
    }
    await vc.getByTestId("verification-submit").click();
    await expect(vc.getByTestId("verification-case-status")).toHaveText("Submitted");
    await expect(vc.getByRole("list", { name: "Status history" })).toContainText(
      "Submitted for review",
    );
    await expect(vc.getByTestId("verification-submit-panel")).toHaveCount(0);
    const vcase = await db.verificationCase.findUniqueOrThrow({ where: { id: s.caseId } });
    expect(vcase.status).toBe("submitted");
    expect(vcase.levelRequested).toBe("verified_exporter");
  });

  test("@WF-034 role boundaries: Manager uploads but can't submit; Sales only views", async ({
    page,
    browser,
  }) => {
    const s = await createSupplier({ tag: "vc-roles", members: ["manager", "sales"] });
    await signInFresh(page, s.members.manager!.email);
    await page.goto("/supplier/verification");
    const vc = page.getByTestId("verification-center");
    const row = await uploadInChecklist(
      page,
      "verification-checklist",
      "tin_bin",
      pdfFile("tin.pdf"),
    );
    await expect(row).toHaveAttribute("data-status", "pending_review");
    const submit = vc.getByTestId("verification-submit");
    await expect(submit).toHaveAttribute("aria-disabled", "true");
    await submit.focus();
    await expect(
      page.getByText("Only the company Owner can submit for review.").first(),
    ).toBeAttached();
    // The API refuses it too (server-side permission, not just the hidden button).
    const origin = new URL(page.url()).origin;
    const api = await page.request.post("/api/v1/supplier/verification/submit", {
      headers: { origin },
      data: { levelRequested: "verified" },
    });
    expect(api.status()).toBe(403);

    const ctx = await browser.newContext({ viewport: page.viewportSize()! });
    const sales = await ctx.newPage();
    await signInFresh(sales, s.members.sales!.email);
    await sales.goto("/supplier/verification");
    await expect(sales.getByTestId("verification-read-only")).toBeVisible();
    await expect(sales.getByRole("button", { name: /^(Upload|Replace) / })).toHaveCount(0);
    await ctx.close();
  });

  test("@WF-034 @WF-087 info requested: resubmit the corrected document with a note", async ({
    page,
  }) => {
    const s = await createSupplier({ tag: "vc-resub", caseStatus: "submitted" });
    await signInFresh(page, s.owner.email);
    await page.goto("/supplier");
    // A submitted "Verified" case holds the level's documents (FF_VERIFICATION_SUBMIT_CHECK, B-49 (a) approved: a
    // resubmission is checked too).
    for (const kind of ["trade_license", "tin_bin", "ownership", "factory_evidence"])
      await apiAddDocument(page, kind, pdfFile(`${kind}.pdf`));
    const doc = await apiAddDocument(page, "erc", pdfFile("erc-cropped.pdf"));
    await requestInfo(s.caseId, doc.id, "ERC copy is cropped. Please upload all pages.");

    await page.goto("/supplier/verification");
    const vc = page.getByTestId("verification-center");
    await expect(vc.getByTestId("verification-case-status")).toHaveText("Info Requested");
    await expect(vc.getByTestId("verification-info-request")).toContainText(
      "ERC copy is cropped. Please upload all pages.",
    );
    await vc.getByTestId("verification-resubmit-link").click();

    await expect(page).toHaveURL(/\/supplier\/verification\/resubmit$/);
    const form = page.getByTestId("resubmit-page");
    await expect(
      form.getByRole("heading", { level: 1, name: "Verification Resubmission" }),
    ).toBeVisible();
    await expect(form.getByTestId("resubmit-request")).toContainText("ERC copy is cropped");
    const erc = form.getByTestId("resubmit-documents").locator('li[data-doc="erc"]');
    await expect(erc).toHaveAttribute("data-status", "info_requested");
    await expect(erc).toContainText("Reviewer note:");
    await expect(form.getByTestId("resubmit-still-open")).toContainText(
      "Export Registration Certificate (ERC)",
    );
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    await uploadInChecklist(page, "resubmit-documents", "erc", pdfFile("erc-all-pages.pdf"));
    await expect(erc).toHaveAttribute("data-status", "pending_review");
    await form.getByLabel("Note to verification team").fill("Uploaded the full 3-page ERC scan.");
    await form.getByTestId("resubmit-submit").click();

    await expect(page).toHaveURL(/\/supplier\/verification\?submitted=1$/);
    await expect(page.getByTestId("verification-case-status")).toHaveText("Resubmitted");
    await expect(page.getByText("Submitted for review").first()).toBeVisible();
    const vcase = await db.verificationCase.findUniqueOrThrow({ where: { id: s.caseId } });
    expect(vcase.status).toBe("resubmitted");
    expect(vcase.resubmissionNote).toBe("Uploaded the full 3-page ERC scan.");
  });

  test("@WF-087 a session that ended shows sign-in again instead of losing the note silently", async ({
    page,
  }) => {
    const s = await createSupplier({ tag: "vc-expired", caseStatus: "submitted" });
    await signInFresh(page, s.owner.email);
    await page.goto("/supplier");
    const doc = await apiAddDocument(page, "trade_license", pdfFile());
    await requestInfo(s.caseId, doc.id, "Upload the renewed licence.");
    await page.goto("/supplier/verification/resubmit");
    await page.getByLabel("Note to verification team").fill("Renewed licence attached.");
    await page.context().clearCookies();
    await page.getByTestId("resubmit-submit").click();
    const expired = page.getByTestId("session-expired");
    await expect(expired).toContainText("Your session has ended");
    await expect(expired.getByRole("link", { name: "Sign In Again" })).toHaveAttribute(
      "href",
      /\/auth\/sign-in\?next=%2Fsupplier%2Fverification%2Fresubmit/,
    );
  });
});
