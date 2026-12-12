// Verification console journeys (T1-29): WF-085 dashboard, WF-062 case detail, WF-086 compliance review with the
// inline document viewer, WF-088 cross-supplier audit trail. Real app, real API, real database; staff sessions are
// 2FA-enrolled through the real Better Auth endpoints. Mutating tests use their own fixture case (helpers.ts), so the
// five viewport projects never share data; the seeded SUP-1015..1021 cases are only read.
import { expect, test, type Page } from "@playwright/test";
import { NEEDS_DB, NEEDS_STAFF_FIXTURE, REMOTE, STAFF_FIXTURE_AVAILABLE } from "../remote";
import { db, isolateClient } from "../auth/helpers";
import { enrolledStaffSession, releaseStaffFixtures } from "../auth/staff-api";
import { expectNoAxeViolations, expectNoHorizontalOverflow, flagEnabled, hydrated } from "../shell/helpers";
import { apiPost, caseReady, makeCase, seededCaseId, shown } from "./helpers";

// T6-17: TSUP-04 removes this worker's staff fixture namespaces (no-op without the test-support API).
test.afterAll(async () => releaseStaffFixtures());

test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);

test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

async function reviewer(page: Page, tag: string) {
  return enrolledStaffSession(page, ["verification"], tag);
}

/** Picks an option of a labelled Radix Select. */
async function choose(page: Page, label: string | RegExp, option: string | RegExp, scope = page.locator("body")) {
  await scope.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", typeof option === "string" ? { name: option, exact: true } : { name: option }).click();
}

/** Opens the decision confirm (WF-118) and confirms it. */
async function confirmDecision(page: Page, confirmLabel: string) {
  await page.getByTestId("decision-submit").click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: confirmLabel }).click();
  await expect(dialog).toHaveCount(0);
}

test.describe("@WF-085 verification dashboard", () => {
  test("@WF-085 KPIs, queue tabs over the seeded cases, filtered-empty and expiring documents", async ({ page }) => {
    await reviewer(page, "dash");
    // The figures shown are the VCASE-01 response the page itself received (other tests change counts meanwhile).
    const dashResponse = page.waitForResponse((r) => r.url().endsWith("/api/v1/admin/verification/dashboard"));
    await page.goto("/admin/verification");
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1, name: "Verification Dashboard" })).toBeVisible();
    for (const k of ["kpi-pending", "kpi-decision-time", "kpi-info-requested", "kpi-expiring"]) {
      await expect(page.getByTestId(`${k}-value`)).toBeVisible();
    }
    const dash = (await (await dashResponse).json()) as {
      counts: { new: number; inReview: number; escalated: number; expiringDocs: number };
    };
    await expect(page.getByTestId("kpi-pending-value")).toHaveText(String(dash.counts.new + dash.counts.inReview + dash.counts.escalated));
    await expect(page.getByTestId("kpi-expiring-value")).toHaveText(String(dash.counts.expiringDocs));

    const queue = page.getByTestId("queue");
    // New = submitted + resubmitted (SUP-1016, SUP-1018), oldest first.
    await expect(queue).toHaveAttribute("data-tab", "new");
    await expect(shown(queue.getByText("SUP-1016", { exact: true }))).toBeVisible();
    await expect(shown(queue.getByText("SUP-1018", { exact: true }))).toBeVisible();
    await expect(shown(queue.getByTestId("queue-age"))).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    for (const [tab, sup] of [
      ["in_review", "SUP-1017"],
      ["escalated", "SUP-1020"],
      ["completed", "SUP-1019"],
    ] as const) {
      await page.getByTestId(`queue-tab-${tab}`).click();
      await expect(page).toHaveURL(new RegExp(`tab=${tab}`));
      await expect(page.getByTestId("queue")).toHaveAttribute("data-tab", tab);
      if (tab === "completed") {
        // Completed is newest first (sort=submitted_desc) with 20 rows a page, and every fixture case other tests
        // approve or reject in the shared run database was submitted after the seeded SUP-1019, so it is not on page
        // 1 once 20 of them exist. Look the seeded case up in this tab by its SUP ID instead.
        await page.getByTestId("queue-search").fill(sup);
        await page.getByTestId("queue-search").press("Enter");
        await expect(page).toHaveURL(new RegExp(`tab=completed.*q=${sup}|q=${sup}.*tab=completed`));
        await expect(page.getByTestId("queue")).toHaveAttribute("data-tab", "completed");
      }
      await expect(shown(page.getByTestId("queue").getByText(sup, { exact: true }))).toBeVisible();
    }

    // Search narrows to one supplier; nothing matching shows the filtered-empty state with Clear Filters.
    await page.getByTestId("queue-tab-in_review").click();
    await expect(page.getByTestId("queue")).toHaveAttribute("data-tab", "in_review");
    await page.getByTestId("queue-search").fill("SUP-1021");
    await page.getByTestId("queue-search").press("Enter");
    await expect(page).toHaveURL(/q=SUP-1021/);
    await expect(shown(page.getByTestId("queue").getByText("SUP-1021", { exact: true }))).toBeVisible();
    await expect(page.getByTestId("queue").getByText("SUP-1017", { exact: true }).filter({ visible: true })).toHaveCount(0);
    await page.getByTestId("queue-search").fill("no-such-supplier-zz");
    await page.getByTestId("queue-search").press("Enter");
    await expect(shown(page.getByRole("heading", { name: "No cases match these filters" }))).toBeVisible();
    await expectNoAxeViolations(page);
    await shown(page.getByTestId("queue-clear-filters")).click();
    await expect(page).not.toHaveURL(/q=/);
    await expect(shown(page.getByTestId("queue").getByText("SUP-1017", { exact: true }))).toBeVisible();

    // Expiring Docs tab (VCASE-12) renders its list or its empty state, never an error.
    await page.getByTestId("queue-tab-expiring").click();
    await expect(page.getByTestId("expiring-docs")).toBeVisible();
    await expect(page.getByTestId("load-error")).toHaveCount(0);

    // Review opens WF-062 for the row.
    await page.getByTestId("queue-tab-escalated").click();
    await expect(page.getByTestId("queue")).toHaveAttribute("data-tab", "escalated");
    await shown(page.getByTestId("queue").getByRole("link", { name: /Review Barishal Coir/ })).click();
    await expect(page).toHaveURL(/\/admin\/verification\/[0-9a-f-]{36}$/);
    await caseReady(page);
    await expect(page.getByTestId("case-status")).toHaveText("Escalated");
  });
});

test.describe("@WF-062 @WF-086 seeded cases (read-only)", () => {
  test("@WF-062 @WF-086 states of the seeded cases: closed, escalated and a legal-field re-review", async ({ page }) => {
    await reviewer(page, "seeded");
    const rejected = await seededCaseId(page, "SUP-1019");
    await page.goto(`/admin/verification/${rejected}`);
    await caseReady(page);
    await expect(page.getByTestId("case-status")).toHaveText("Rejected");
    await expect(page.getByTestId("decision-unavailable")).toContainText("This case is closed");

    const rereview = await seededCaseId(page, "SUP-1021");
    await page.goto(`/admin/verification/${rereview}/review`);
    await caseReady(page);
    await expect(page.getByRole("heading", { level: 1, name: "Company Verification Review" })).toBeVisible();
    await expect(page.getByTestId("pending-changes")).toBeVisible();
    await expect(page.getByTestId("pending-changes").locator("[data-changed]")).not.toHaveCount(0);
    await expect(page.getByTestId("data-match")).toBeVisible();
    await expect(page.getByTestId("case-history")).toBeVisible();
    // Seeded documents point at the shared sample file, which UPL-05 does not serve to staff: the viewer shows its
    // error state with the download fallback instead of breaking the page.
    await expect(page.getByTestId("doc-preview")).not.toHaveAttribute("data-state", "loading");
    await expect(page.getByTestId("doc-download")).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });
});

test.describe("@WF-062 case detail: triage", () => {
  test("@WF-062 inline PDF and image viewer, start review, then request more information", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const me = await reviewer(page, "triage");
    const c = await makeCase({ tag: "triage", status: "submitted" });
    await page.goto(`/admin/verification/${c.caseId}`);
    await hydrated(page);
    await caseReady(page);
    await expect(page.getByTestId("case-title")).toHaveText(`Verification Review — ${c.supplierId}`);
    await expect(page.getByTestId("case-status")).toHaveText("Submitted");

    // L-2: the PDF is fetched and shown from a blob: URL in the page (never the attachment URL itself).
    const preview = page.getByTestId("doc-preview");
    await expect(preview).toHaveAttribute("data-state", "ready");
    // The PDF is an <object> (UX-7): a browser without a PDF viewer (headless Chromium) shows "Preview unavailable"
    // with a download instead of a blank box.
    await expect(page.getByTestId("doc-preview-pdf")).toHaveAttribute("data", /^blob:/);
    if (!(await page.evaluate(() => navigator.pdfViewerEnabled))) {
      await expect(page.getByTestId("doc-preview-unavailable")).toBeVisible();
      await expect(page.getByTestId("doc-preview-unavailable").getByRole("link", { name: /^Download/ })).toHaveAttribute(
        "href",
        /^blob:/,
      );
    }
    await expect(page.getByTestId("doc-download")).toHaveAttribute("href", /^blob:/);
    await expect(page.getByTestId("doc-viewer-position")).toHaveText(/1 \/ 4/);
    // Next document is an image scan: rendered as <img> from a blob, with zoom and rotate.
    const next = page.getByRole("button", { name: "Next document" });
    await next.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("doc-viewer")).toHaveAttribute("data-doc-kind", "tin_bin");
    // A11Y-01: the navigation bar stays mounted, so focus stays on Next and the position is announced.
    await expect(next).toBeFocused();
    await expect(page.getByTestId("doc-viewer-position")).toHaveText(/2 \/ 4/);
    await expect(page.getByTestId("doc-preview-image")).toHaveAttribute("src", /^blob:/);
    await page.getByRole("button", { name: "Zoom In" }).click();
    await page.getByTestId("doc-rotate").click();
    await expect(page.getByTestId("doc-preview-image")).toHaveAttribute("style", /scale\(1\.25\) rotate\(90deg\)/);
    // The checklist selects a document in the viewer.
    await page.getByTestId("checklist-view-ownership").click();
    await expect(page.getByTestId("doc-viewer")).toHaveAttribute("data-doc-kind", "ownership");

    // Documents can't be decided before the review starts.
    await expect(page.getByTestId("doc-approve")).toHaveAttribute("aria-disabled", "true");
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    await page.getByTestId("assign-me").click();
    await expect(page.getByTestId("case-status")).toHaveText("In Review");
    await expect(page.getByTestId("case-assignee")).toHaveText(/Staff|Test User/);
    const row = await db.verificationCase.findUniqueOrThrow({ where: { id: c.caseId } });
    expect(row.status).toBe("in_review");
    expect(row.assignedToId).toBe(me.id);

    // Request more information: the message is required (validation), a template fills it, a document is named.
    await page.getByRole("radio", { name: "Request more information" }).click();
    await page.getByTestId("decision-note").fill("");
    await page.getByTestId("decision-submit").click();
    await expect(page.getByTestId("decision-panel").getByRole("alert").first()).toBeVisible();
    // A11Y-08: focus moves to the first invalid control (the message), not left on Continue.
    await expect(page.getByTestId("decision-note")).toBeFocused();
    await choose(page, "Template", "Document unclear or cut off");
    await expect(page.getByTestId("decision-note")).not.toHaveValue("");
    await page.getByRole("checkbox", { name: "Ownership proof" }).click();
    await confirmDecision(page, "Send Request");
    await expect(page.getByTestId("case-status")).toHaveText("Info Requested");
    // Waiting on the supplier: only escalation (and notes) remain (VCASE-09 allows info_requested → escalated).
    await expect(page.getByRole("radio", { name: "Escalate" })).toBeVisible();
    await expect(page.getByRole("radio", { name: /^Approve/ })).toHaveCount(0);
    const after = await db.verificationCase.findUniqueOrThrow({ where: { id: c.caseId } });
    expect(after.status).toBe("info_requested");
    const own = await db.document.findUniqueOrThrow({ where: { id: c.documentIds.ownership! } });
    expect(own.status).toBe("info_requested");
  });

  test("@WF-062 escalate needs a reason and an assignee", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const me = await reviewer(page, "escalate");
    const c = await makeCase({ tag: "escalate", status: "in_review", assigneeUserId: me.id });
    await page.goto(`/admin/verification/${c.caseId}`);
    await hydrated(page);
    await caseReady(page);
    await page.getByRole("radio", { name: "Escalate" }).click();
    await page.getByTestId("decision-submit").click();
    await expect(page.getByText("Choose who takes the escalated case.")).toBeVisible();
    await choose(page, "Escalate to", /\(you\)$/);
    await page.getByTestId("decision-note").fill("Ownership deed and licence disagree; second reviewer needed.");
    await confirmDecision(page, "Escalate Case");
    await expect(page.getByTestId("case-status")).toHaveText("Escalated");
    const row = await db.verificationCase.findUniqueOrThrow({ where: { id: c.caseId } });
    expect(row.status).toBe("escalated");
    expect(row.escalationReason).toContain("second reviewer");
  });
});

test.describe("@WF-086 compliance review", () => {
  test("@WF-086 approve: every required document, then the level (badge granted)", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const me = await reviewer(page, "approve");
    const c = await makeCase({ tag: "approve", status: "in_review", assigneeUserId: me.id });
    await page.goto(`/admin/verification/${c.caseId}/review`);
    await hydrated(page);
    await caseReady(page);
    await expect(page.getByTestId("doc-preview")).toHaveAttribute("data-state", "ready");
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    // Approving the level before the documents is refused by BR-VER-04 and explained.
    await page.getByRole("radio", { name: /^Approve — Verified/ }).click();
    await confirmDecision(page, "Approve Level");
    await expect(page.getByTestId("decision-form-error")).toContainText("Approve every required document first");

    for (const kind of ["trade_license", "tin_bin", "ownership", "factory_evidence"]) {
      await page.getByTestId(`checklist-view-${kind}`).click();
      await expect(page.getByTestId("doc-viewer")).toHaveAttribute("data-doc-kind", kind);
      await page.getByTestId("doc-approve").click();
      await expect(page.getByTestId("doc-status")).toHaveText("Approved");
    }
    await page.getByRole("radio", { name: /^Approve — Verified/ }).click();
    await page.getByTestId("decision-note").fill("All documents valid.");
    await confirmDecision(page, "Approve Level");
    await expect(page.getByTestId("case-status")).toHaveText("Approved");
    const company = await db.supplierCompany.findUniqueOrThrow({ where: { id: c.companyId } });
    expect(company.verificationLevel).toBe("verified");
    expect(company.status).toBe("active");
    // The decision is in the case history.
    await expect(page.getByTestId("case-history")).toContainText("Approved");
  });

  test("@WF-086 Data Match: the reviewer types the document value and marks Match / Check (B-22, VCASE-15)", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const me = await reviewer(page, "datamatch");
    const c = await makeCase({ tag: "datamatch", status: "in_review", assigneeUserId: me.id, registrationNo: "C-889911" });
    await page.goto(`/admin/verification/${c.caseId}/review`);
    await hydrated(page);
    await caseReady(page);
    const panel = page.getByTestId("data-match");
    const legal = panel.locator('[data-testid="data-match-row"][data-field="legal_name"]');
    // Supplier-entered value beside an empty reviewer field: nothing is compared automatically.
    await expect(legal.getByTestId("data-match-submitted")).toContainText("E2E Verify datamatch");
    await expect(legal).toHaveAttribute("data-match", "unmarked");
    await legal.getByTestId("data-match-document-input").fill("E2E Verify Datamatch Ltd");
    await legal.getByTestId("data-match-mark-check").click();
    await expect(legal).toHaveAttribute("data-match", "check");
    await expect(legal.getByTestId("data-match-mark-check")).toHaveAttribute("aria-pressed", "true");
    await expect(legal.getByTestId("data-match-marked-by")).toBeVisible();
    const reg = panel.locator('[data-testid="data-match-row"][data-field="registration_number"]');
    await reg.getByTestId("data-match-document-input").fill("C-889911");
    await reg.getByTestId("data-match-mark-match").click();
    await expect(reg).toHaveAttribute("data-match", "match");
    const row = await db.verificationCase.findUniqueOrThrow({ where: { id: c.caseId } });
    expect(row.dataMatch).toMatchObject({
      legal_name: { documentValue: "E2E Verify Datamatch Ltd", mark: "check", markedById: me.id },
      registration_number: { documentValue: "C-889911", mark: "match" },
    });
    await expect(page.getByTestId("case-history")).toContainText("Data match updated");
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });

  test("@WF-086 reject with a reason code and a comment; compliance note", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const me = await reviewer(page, "reject");
    const c = await makeCase({ tag: "reject", status: "in_review", assigneeUserId: me.id });
    await page.goto(`/admin/verification/${c.caseId}/review`);
    await hydrated(page);
    await caseReady(page);

    await page.getByTestId("note-body").fill("Called the licensing office; licence number not found.");
    await page.getByTestId("note-save").click();
    await expect(page.getByTestId("note-item").first()).toContainText("licence number not found");

    // A document rejection needs a reason.
    await page.getByTestId("doc-reject").click();
    const docDialog = page.getByRole("dialog");
    await docDialog.getByTestId("doc-decision-confirm").click();
    await expect(docDialog.getByRole("alert").first()).toBeVisible();
    await docDialog.getByRole("radio", { name: "Suspected tampering" }).click();
    await docDialog.getByTestId("doc-decision-confirm").click();
    await expect(docDialog).toHaveCount(0);
    await expect(page.getByTestId("doc-status")).toHaveText("Rejected");

    await page.getByRole("radio", { name: "Reject" }).click();
    await page.getByTestId("decision-submit").click();
    await expect(page.getByText("Choose a reason.")).toBeVisible();
    await choose(page, "Reason", "Name mismatch", page.getByTestId("decision-panel"));
    await page.getByTestId("decision-note").fill("The licence is issued to a different business name.");
    await confirmDecision(page, "Reject Case");
    await expect(page.getByTestId("case-status")).toHaveText("Rejected");
    const row = await db.verificationCase.findUniqueOrThrow({ where: { id: c.caseId } });
    expect(row.status).toBe("rejected");
    expect(row.decisionReason).toContain("name_mismatch");
  });

  test("@WF-086 legal-field re-review: approving applies the held changes to the live profile", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const me = await reviewer(page, "rereview");
    const c = await makeCase({
      tag: "rereview",
      status: "in_review",
      docStatus: "approved",
      assigneeUserId: me.id,
      registrationNo: "C-100",
      pendingChanges: { "legal.registrationNumber": { from: "C-100", to: "C-100/2026" } },
    });
    await page.goto(`/admin/verification/${c.caseId}/review`);
    await hydrated(page);
    await caseReady(page);
    const diff = page.getByTestId("pending-changes");
    await expect(diff).toContainText("Registration number");
    await expect(diff.locator("del")).toContainText("C-100");
    await expect(diff.locator("ins")).toContainText("C-100/2026");
    // The live profile still has the approved value while the review is open (BR-VER-09 keeps the level too).
    expect((await db.supplierCompany.findUniqueOrThrow({ where: { id: c.companyId } })).registrationNo).toBe("C-100");
    await expectNoAxeViolations(page);

    await page.getByRole("radio", { name: /^Approve — Verified/ }).click();
    await page.getByTestId("decision-submit").click();
    await expect(page.getByRole("alertdialog")).toContainText("held legal changes are applied");
    await page.getByRole("alertdialog").getByRole("button", { name: "Approve Level" }).click();
    await expect(page.getByTestId("case-status")).toHaveText("Approved");
    await expect(page.getByTestId("pending-changes")).toHaveCount(0);
    const company = await db.supplierCompany.findUniqueOrThrow({ where: { id: c.companyId } });
    expect(company.registrationNo).toBe("C-100/2026");
    expect(company.verificationLevel).toBe("verified");
  });
});

test.describe("@WF-088 verification audit trail", () => {
  test("@WF-088 cross-supplier trail with search, event, reviewer and date filters", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const me = await reviewer(page, "audit");
    const c = await makeCase({ tag: "audit", status: "submitted" });
    // A real decision through the API, so the trail has an event for this supplier.
    const assign = await apiPost(page, `/api/v1/admin/verification/cases/${c.caseId}/assign`, { assigneeUserId: me.id });
    expect(assign.status()).toBe(200);

    await page.goto("/admin/verification/audit");
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1, name: "Verification Audit Trail" })).toBeVisible();
    // Export CSV (VCASE-14) shows only while FF_EXTRA_EXPORTS is on (the route is 404 otherwise).
    await expect(page.getByTestId("audit-export")).toHaveCount((await flagEnabled(page, "FF_EXTRA_EXPORTS")) ? 1 : 0);
    await expect(shown(page.getByTestId("audit-event"))).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    await page.getByTestId("audit-search").fill(c.supplierId);
    await page.getByTestId("audit-apply").click();
    await expect(page).toHaveURL(new RegExp(`q=${c.supplierId}`));
    await expect(shown(page.getByText(c.supplierId, { exact: true }))).toBeVisible();
    await expect(shown(page.locator('[data-testid="audit-event"][data-action="verification_case.assigned"]'))).toBeVisible();

    await choose(page, "Event", "Approved");
    await expect(page).toHaveURL(/action=verification_case\.approved/);
    await expect(shown(page.getByRole("heading", { name: "No events match these filters" }))).toBeVisible();
    await choose(page, "Event", "Assigned");
    await expect(shown(page.locator('[data-testid="audit-event"][data-action="verification_case.assigned"]'))).toBeVisible();

    // Date range: an end before the start is a validation error, not a request.
    await page.getByTestId("audit-from").fill("2026-12-31");
    await page.getByTestId("audit-to").fill("2026-01-01");
    await page.getByTestId("audit-apply").click();
    await expect(page.getByText("The end date can't be before the start date.").first()).toBeVisible();
    await page.getByTestId("audit-clear").click();
    await expect(page).toHaveURL(/\/admin\/verification\/audit$/);

    // Linked from a case: only that case's events.
    await page.goto(`/admin/verification/audit?caseId=${c.caseId}`);
    await expect(page.getByTestId("audit-active-filters")).toContainText("One case only");
    await expect(shown(page.getByText(c.supplierId, { exact: true }))).toBeVisible();
  });
});
