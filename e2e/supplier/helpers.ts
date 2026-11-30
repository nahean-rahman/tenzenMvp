// Helpers for the supplier screens (WF-031..036, WF-087, WF-089).
// Read-only checks use the seed accounts (docs/DATABASE_SCHEMA.md "Seed accounts", one supplier per verification
// state, SUP-1015..1021), so they also run against staging. Journeys that change data create their own fictional
// supplier in the run's throwaway database and skip themselves remotely (NEEDS_DB, ../remote.ts).
import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { TEST_PASSWORD, createUser, db, isolateClient } from "../auth/helpers";

export {
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  isMobile,
} from "../design-system/helpers";
export { BUYER_OWNER, SUPPLIER_OWNER, signIn } from "../shell/helpers";

/** SUP-1001 team (seed) and the M1 verification-state owners. */
export const SUP1001 = {
  manager: "nabila.sultana@example.test",
  sales: "tariq.aziz@example.test",
  finance: "rehana.parvin@example.test",
  viewer: "mizanur.rahman@example.test",
};
export const STATE_OWNERS = {
  notStarted: "rafiqul.bari@example.test", // SUP-1015, registration not finished
  submitted: "anwar.chowdhury@example.test", // SUP-1016
  inReview: "jahangir.alam@example.test", // SUP-1017
  resubmitted: "shirin.akhter@example.test", // SUP-1018
  rejected: "abdul.mannan@example.test", // SUP-1019
  escalated: "mostafa.kamal@example.test", // SUP-1020
  approvedLegalChange: "nurul.amin@example.test", // SUP-1021
};

export const PDF_BYTES = Buffer.from(
  "%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n",
);
/** A valid 1x1 PNG. */
export const PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
export const pdfFile = (name = "trade-license.pdf") => ({
  name,
  mimeType: "application/pdf",
  buffer: PDF_BYTES,
});
export const pngFile = (name = "factory-floor.png") => ({
  name,
  mimeType: "image/png",
  buffer: PNG_BYTES,
});

/** Signs a freshly created account in on this page (own client IP, so the auth rate limit never couples tests). */
export async function signInFresh(page: Page, email: string) {
  await isolateClient(page);
  const res = await page.request.post("/api/auth/sign-in/email", {
    data: { email, password: TEST_PASSWORD },
  });
  expect(res.status(), `sign-in for ${email}`).toBe(200);
}

export type SupplierRole = "owner" | "manager" | "sales" | "logistics" | "finance" | "viewer";

/**
 * A fictional supplier company in the run's database with an owner (and optional teammates), its verification case
 * and, unless `registered: false`, a finished registration. Returns the accounts and ids.
 */
export async function createSupplier(opts: {
  tag: string;
  registered?: boolean;
  caseStatus?: "not_started" | "submitted" | "in_review" | "info_requested" | "approved";
  level?: "unverified" | "verified" | "verified_exporter";
  members?: Exclude<SupplierRole, "owner">[];
}) {
  const owner = await createUser({ tag: `${opts.tag}-owner`, name: "Rahim Uddin (fictional)" });
  const category = await db.category.findFirstOrThrow({
    where: { status: "active", visibility: "public", parentId: null },
    orderBy: { position: "asc" },
  });
  const suffix = randomUUID().slice(0, 8);
  const company = await db.supplierCompany.create({
    data: {
      id: randomUUID(),
      legalName: `Meghna Test Textiles ${suffix} Ltd. (fictional)`,
      brandName: `Meghna Test ${suffix}`,
      slug: `meghna-test-${suffix}`,
      companyType: "manufacturer",
      division: "Dhaka",
      district: "Narayanganj",
      contactName: "Rahim Uddin (fictional)",
      contactPhone: "+8801711000000",
      contactEmail: owner.email,
      mainCategories: [category.id],
      onboardingStep: opts.registered === false ? 1 : 3,
      onboardingCompletedAt: opts.registered === false ? null : new Date(),
      verificationLevel: opts.level ?? "unverified",
      status: opts.level && opts.level !== "unverified" ? "active" : "pending",
    },
  });
  await db.membership.create({
    data: {
      id: randomUUID(),
      userId: owner.id,
      companyKind: "supplier",
      supplierCompanyId: company.id,
      role: "owner",
    },
  });
  const vcase = await db.verificationCase.create({
    data: {
      id: randomUUID(),
      supplierId: company.id,
      levelRequested: "verified",
      status: opts.caseStatus ?? "not_started",
      ...(opts.caseStatus && opts.caseStatus !== "not_started" ? { submittedAt: new Date() } : {}),
    },
  });
  const members: Partial<Record<SupplierRole, { email: string; id: string }>> = {};
  for (const role of opts.members ?? []) {
    const u = await createUser({ tag: `${opts.tag}-${role}`, name: `${role} member (fictional)` });
    await db.membership.create({
      data: {
        id: randomUUID(),
        userId: u.id,
        companyKind: "supplier",
        supplierCompanyId: company.id,
        role,
      },
    });
    members[role] = { email: u.email, id: u.id };
  }
  return {
    owner,
    members,
    companyId: company.id,
    publicId: company.publicId,
    companyName: company.brandName!,
    caseId: vcase.id,
    categoryId: category.id,
  };
}

/** Uploads a verification document through the real API (UPL-01 → local PUT → UPL-02 → VER-02). */
export async function apiAddDocument(
  page: Page,
  kind: string,
  file: { name: string; mimeType: string; buffer: Buffer },
) {
  const origin = new URL(page.url() === "about:blank" ? "http://localhost:3100" : page.url())
    .origin;
  const base = process.env.PLAYWRIGHT_BASE_URL
    ? new URL(process.env.PLAYWRIGHT_BASE_URL).origin
    : origin;
  const headers = { origin: base };
  const intent = await page.request.post("/api/v1/uploads", {
    headers,
    data: {
      purpose: "verification_document",
      fileName: file.name,
      contentType: file.mimeType,
      sizeBytes: file.buffer.byteLength,
    },
  });
  expect(intent.status(), await intent.text()).toBe(201);
  const i = (await intent.json()) as { uploadId: string; clientToken: string; uploadUrl: string };
  const put = await page.request.put(i.uploadUrl, {
    headers: { authorization: `Bearer ${i.clientToken}`, "content-type": file.mimeType },
    data: file.buffer,
  });
  expect(put.status()).toBe(200);
  const done = await page.request.post(`/api/v1/uploads/${i.uploadId}/complete`, {
    headers,
    data: {},
  });
  expect(done.status(), await done.text()).toBe(200);
  const doc = await page.request.post("/api/v1/supplier/verification/documents", {
    headers,
    data: { kind, uploadId: i.uploadId },
  });
  expect(doc.status(), await doc.text()).toBe(201);
  return (await doc.json()) as { id: string; status: string };
}

/** Puts a case into Info Requested with one document sent back, as a reviewer would (VCASE request-info). */
export async function requestInfo(caseId: string, documentId: string, message: string) {
  await db.document.update({
    where: { id: documentId },
    data: {
      status: "info_requested",
      comment: "The scan is cropped. Upload all pages.",
      rejectReasonCode: "illegible",
    },
  });
  await db.verificationCase.update({
    where: { id: caseId },
    data: { status: "info_requested", infoRequestedAt: new Date(), infoRequestMessage: message },
  });
}

/** Opens the upload panel of one checklist row and attaches a file to it. */
export async function uploadInChecklist(
  page: Page,
  scopeTestId: string,
  kind: string,
  file: { name: string; mimeType: string; buffer: Buffer },
) {
  const row = page.getByTestId(scopeTestId).locator(`li[data-doc="${kind}"]`);
  await row.getByRole("button", { name: /^(Upload|Replace) / }).click();
  await row.locator('input[type="file"]').setInputFiles(file);
  return row;
}
