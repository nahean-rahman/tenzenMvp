// Verification console permission boundaries (spec 12 "Verification queue & documents": F Super Admin and
// Verification; V Moderator, Operations, Disputes, Support; none for Finance; customers never; Support without the
// Admin console under FF_SUPPORT_NO_ADMIN_CONSOLE, B-46). The pages render the
// read-only or denied state AND the server refuses the writes: hiding a button is never the control.
import { expect, test, type Page } from "@playwright/test";
import type { StaffRole } from "@tenzen/shared";
import { REMOTE, NEEDS_STAFF_FIXTURE } from "../remote";
import { isolateClient } from "../auth/helpers";
import { enrolledStaffSession } from "../auth/staff-api";
import { BUYER_OWNER, SUPPLIER_OWNER, expectNoAxeViolations, hydrated, signIn } from "../shell/helpers";
import { apiPost, caseReady, makeCase } from "./helpers";

test.skip(REMOTE, NEEDS_STAFF_FIXTURE);

test.beforeEach(async ({ page }, info) => {
  // Role boundaries do not depend on the viewport: one project runs them (the screens' axe runs at every width).
  test.skip(info.project.name !== "chromium-1280", "Runs once (chromium-1280)");
  await isolateClient(page);
});

async function writesRefused(page: Page, caseId: string, documentId: string) {
  const base = `/api/v1/admin/verification/cases/${caseId}`;
  const writes: [string, unknown][] = [
    [`${base}/approve`, { level: "verified" }],
    [`${base}/reject`, { reasonCode: "other", comment: "not allowed" }],
    [`${base}/request-info`, { message: "not allowed" }],
    [`${base}/escalate`, { reason: "not allowed", assigneeUserId: "00000000-0000-4000-8000-000000000000" }],
    [`${base}/assign`, { assigneeUserId: "00000000-0000-4000-8000-000000000000" }],
    [`${base}/notes`, { body: "not allowed" }],
    [`${base}/documents/${documentId}/decision`, { decision: "approve" }],
  ];
  for (const [url, data] of writes) {
    const res = await apiPost(page, url, data);
    expect(res.status(), url).toBe(403);
    // Refused for the role, not for the origin (apiPost sends the app's Origin).
    expect(((await res.json()) as { error: { details?: { reason?: string } } }).error.details?.reason, url).not.toBe("origin_mismatch");
  }
}

for (const role of ["moderator", "operations", "disputes"] as const satisfies readonly StaffRole[]) {
  test(`@WF-085 @WF-062 @WF-086 @WF-088 ${role} views the console read-only and every write is refused`, async ({ page }) => {
    await enrolledStaffSession(page, [role], `vb-${role}`);
    const c = await makeCase({ tag: `vb-${role}`, status: "in_review" });

    await page.goto("/admin/verification");
    await expect(page.getByRole("heading", { level: 1, name: "Verification Dashboard" })).toBeVisible();
    await page.goto(`/admin/verification/${c.caseId}/review`);
    await hydrated(page);
    await caseReady(page);
    await expect(page.getByTestId("decision-unavailable")).toContainText("can view this case but can't decide");
    await expect(page.getByTestId("assign-me")).toHaveCount(0);
    await expect(page.getByTestId("note-save")).toHaveCount(0);
    await expect(page.getByTestId("doc-approve")).toHaveAttribute("aria-disabled", "true");
    // Reading the private document is allowed (admin.verification.view) and audited by UPL-05.
    await expect(page.getByTestId("doc-preview")).toHaveAttribute("data-state", "ready");
    await page.goto("/admin/verification/audit");
    await expect(page.getByRole("heading", { level: 1, name: "Verification Audit Trail" })).toBeVisible();
    await writesRefused(page, c.caseId, c.documentIds.trade_license!);
  });
}

// FF_SUPPORT_NO_ADMIN_CONSOLE (B-46 approved, BR-ACC-13): a support-only user holds only the Support console, so the
// Admin shell denies every verification page (its read-only lookups go through /support/search). Its spec 12 read key
// (admin.verification.view) is unchanged, so the case API still answers reads; every write stays refused.
test("@WF-085 @WF-062 @WF-086 @WF-088 support has no Admin console: the verification pages are denied and every write is refused", async ({
  page,
}) => {
  await enrolledStaffSession(page, ["support"], "vb-support");
  const c = await makeCase({ tag: "vb-support", status: "in_review" });
  for (const path of ["/admin/verification", `/admin/verification/${c.caseId}/review`, "/admin/verification/audit"]) {
    await page.goto(path);
    const denied = page.getByTestId("permission-denied");
    await expect(denied, path).toBeVisible();
    await expect(denied.getByRole("heading", { level: 1, name: "You don't have access" }), path).toBeVisible();
    await expect(denied.getByRole("link", { name: "Go to Support console" }), path).toHaveAttribute("href", "/support");
    await expect(page.getByTestId("portal-sidebar"), path).toHaveCount(0);
    await expect(page.getByTestId("case-title"), path).toHaveCount(0);
  }
  await expectNoAxeViolations(page);
  for (const url of [
    "/api/v1/admin/verification/dashboard",
    `/api/v1/admin/verification/cases/${c.caseId}`,
    "/api/v1/admin/verification/audit",
  ]) {
    expect((await page.request.get(url)).status(), url).toBe(200);
  }
  await writesRefused(page, c.caseId, c.documentIds.trade_license!);
});

test("@WF-085 @WF-062 @WF-086 @WF-088 finance is denied the verification console (page and API)", async ({ page }) => {
  await enrolledStaffSession(page, ["finance"], "vb-finance");
  const c = await makeCase({ tag: "vb-finance", status: "in_review" });
  for (const path of ["/admin/verification", `/admin/verification/${c.caseId}`, `/admin/verification/${c.caseId}/review`, "/admin/verification/audit"]) {
    await page.goto(path);
    const denied = page.getByTestId("page-permission-denied");
    await expect(denied, path).toBeVisible();
    await expect(denied.getByRole("heading", { name: "You don't have access" })).toBeVisible();
    // T1-00: the exit is the first console page Finance can see (its Admin dashboard), never another denied page.
    await expect(denied.getByRole("link", { name: "Go to your console home" })).toHaveAttribute("href", "/admin");
    await expect(page.getByTestId("case-title")).toHaveCount(0);
  }
  await expectNoAxeViolations(page);
  for (const url of [
    "/api/v1/admin/verification/dashboard",
    "/api/v1/admin/verification/cases",
    `/api/v1/admin/verification/cases/${c.caseId}`,
    `/api/v1/admin/verification/cases/${c.caseId}/history`,
    "/api/v1/admin/verification/audit",
    "/api/v1/admin/verification/documents?status=expiring",
  ]) {
    expect((await page.request.get(url)).status(), url).toBe(403);
  }
  await writesRefused(page, c.caseId, c.documentIds.trade_license!);
});

for (const [who, email] of [
  ["buyer", BUYER_OWNER],
  ["supplier", SUPPLIER_OWNER],
] as const) {
  test(`@WF-085 @WF-062 @WF-088 a ${who} cannot open the verification console or its API`, async ({ page }) => {
    await signIn(page, email);
    const c = await makeCase({ tag: `vb-${who}`, status: "in_review" });
    for (const path of ["/admin/verification", `/admin/verification/${c.caseId}/review`, "/admin/verification/audit"]) {
      await page.goto(path);
      await expect(page.getByTestId("permission-denied"), path).toBeVisible();
      await expect(page.getByTestId("portal-sidebar")).toHaveCount(0);
      await expect(page.getByTestId("case-title")).toHaveCount(0);
    }
    for (const url of ["/api/v1/admin/verification/dashboard", `/api/v1/admin/verification/cases/${c.caseId}`, "/api/v1/admin/verification/audit"]) {
      expect((await page.request.get(url)).status(), url).toBe(403);
    }
    expect((await apiPost(page, `/api/v1/admin/verification/cases/${c.caseId}/approve`, { level: "verified" })).status()).toBe(403);
    // Not even the case's private documents: UPL-05 checks admin.verification.view or company membership (404).
    const doc = await page.request.get(`/api/v1/uploads/${c.uploadIds.trade_license}/content`, { maxRedirects: 0 });
    expect(doc.status()).toBe(404);
  });
}

test("@WF-086 super admin may review (same rights as Verification)", async ({ page }) => {
  await enrolledStaffSession(page, ["super_admin"], "vb-sa");
  const c = await makeCase({ tag: "vb-sa", status: "submitted" });
  await page.goto(`/admin/verification/${c.caseId}`);
  await hydrated(page);
  await caseReady(page);
  await page.getByTestId("assign-me").click();
  await expect(page.getByTestId("case-status")).toHaveText("In Review");
  await expect(page.getByRole("radio", { name: /^Approve — Verified/ })).toBeVisible();
});
