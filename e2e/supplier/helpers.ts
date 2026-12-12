// Helpers for the supplier screens (WF-031..036, WF-087, WF-089).
// Read-only checks use the seed accounts (docs/DATABASE_SCHEMA.md "Seed accounts", one supplier per verification
// state, SUP-1015..1021), so they also run against staging. Journeys that change data create their own fictional
// supplier in the run's throwaway database and skip themselves remotely (NEEDS_DB, ../remote.ts).
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import { expect, type Locator, type Page } from "@playwright/test";
import { TEST_PASSWORD, createUser, db, isolateClient } from "../auth/helpers";
import { harnessHeadersFirstPartyOnly, authPost } from "../remote";

export {
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  isMobile,
} from "../design-system/helpers";
export { BUYER_OWNER, SUPPLIER_OWNER, signIn } from "../shell/helpers";
export { db };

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
/** A valid solid-colour RGB PNG of `width`×`height`, built with zlib only (no image library in the e2e runner). */
export function solidPng(width: number, height: number, rgb: [number, number, number] = [15, 76, 92]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x++) row.set(rgb, 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
/** An 800×800 PNG: the smallest square product image BR-PRD-04 accepts (also valid for every other image purpose). */
export const PNG_BYTES = solidPng(800, 800);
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
  const res = await authPost(page.request, "/api/auth/sign-in/email", {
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
  // Remote: the browser PUTs to the Blob API cross-origin; keep the harness headers off it (see remote.ts).
  await harnessHeadersFirstPartyOnly(page);
  const row = page.getByTestId(scopeTestId).locator(`li[data-doc="${kind}"]`);
  await row.getByRole("button", { name: /^(Upload|Replace) / }).click();
  await row.locator('input[type="file"]').setInputFiles(file);
  return row;
}

// ---- T1-23..T1-25: team, invitations and products ----------------------------------------------------------------

/** Same-origin header for API calls made with page.request (the app checks Origin on writes). */
export function originHeader(page: Page) {
  const fallback = "http://localhost:3100";
  // `||`, not `??`: scripts/verify.sh exports PLAYWRIGHT_BASE_URL="" for local runs (as playwright.config.ts treats it).
  const base = process.env.PLAYWRIGHT_BASE_URL || (page.url().startsWith("http") ? page.url() : fallback);
  return { origin: new URL(base).origin };
}

/** Uploads one file through UPL-01 → local PUT → UPL-02 and returns its upload id. */
export async function apiUpload(
  page: Page,
  purpose: "product_image" | "product_document" | "product_import_csv",
  file: { name: string; mimeType: string; buffer: Buffer },
) {
  const headers = originHeader(page);
  const intent = await page.request.post("/api/v1/uploads", {
    headers,
    data: { purpose, fileName: file.name, contentType: file.mimeType, sizeBytes: file.buffer.byteLength },
  });
  expect(intent.status(), await intent.text()).toBe(201);
  const i = (await intent.json()) as { uploadId: string; clientToken: string; uploadUrl: string };
  const put = await page.request.put(i.uploadUrl, {
    headers: { authorization: `Bearer ${i.clientToken}`, "content-type": file.mimeType },
    data: file.buffer,
  });
  expect(put.status()).toBe(200);
  const done = await page.request.post(`/api/v1/uploads/${i.uploadId}/complete`, { headers, data: {} });
  expect(done.status(), await done.text()).toBe(200);
  return i.uploadId;
}

/** A leaf category in the seed tree (Jute Bags under Jute Products); sub-categories carry no attributes. */
export async function jutebagsCategory() {
  const top = await db.category.findFirstOrThrow({ where: { slug: "jute-products" } });
  const sub = await db.category.findFirstOrThrow({ where: { slug: "jute-bags" } });
  return { top, sub };
}

/** Creates a complete product (3 images) through PRD-02 as the signed-in supplier and returns its id. */
export async function apiCreateCompleteProduct(page: Page, categoryId: string, name: string) {
  const images: string[] = [];
  for (let n = 1; n <= 3; n++) images.push(await apiUpload(page, "product_image", pngFile(`photo-${n}.png`)));
  const res = await page.request.post("/api/v1/supplier/products", {
    headers: originHeader(page),
    data: {
      name,
      categoryId,
      description: "<p>Laminated jute bag with cotton handles (fictional).</p>",
      images: images.map((uploadId, i) => ({ uploadId, alt: `Photo ${i + 1}` })),
      currency: "USD",
      priceType: "range",
      priceMin: { amountMinor: 120, currency: "USD" },
      priceMax: { amountMinor: 165, currency: "USD" },
      moq: 1000,
      unit: "pc",
      leadTimeDays: 30,
      incoterms: ["FOB"],
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

/**
 * Moves a product to a moderation outcome as a moderator would (MOD-02/03; staff 2FA is out of scope here), with the
 * audit row the supplier views read the decision from.
 */
export async function moderate(
  productPublicId: string,
  decision: "approved" | "rejected",
  reasonCode: string | null = null,
  note: string | null = null,
) {
  const p = await db.product.findUniqueOrThrow({ where: { publicId: productPublicId } });
  await db.product.update({
    where: { id: p.id },
    data: { status: decision, version: { increment: 1 }, ...(decision === "approved" ? { publishedAt: new Date() } : {}) },
  });
  await db.auditLog.create({
    data: {
      id: randomUUID(),
      actorId: null,
      actorRole: "staff:moderator",
      action: `product.${decision}`,
      entityType: "Product",
      entityId: p.id,
      entityPublicId: p.publicId,
      before: { status: p.status },
      after: { status: decision, reasonCode, note },
    },
  });
}

/** A team or staff invitation with a known token (the API stores only its SHA-256, BR-ACC-06). */
export async function makeInvitation(opts: {
  invitedById: string;
  supplierCompanyId?: string;
  role?: Exclude<SupplierRole, "owner">;
  staffRole?: "verification" | "support" | "moderator";
  email?: string;
  status?: "pending" | "revoked" | "accepted";
  expiresAt?: Date;
}) {
  const token = randomBytes(32).toString("base64url");
  const email = (opts.email ?? `invitee.${randomUUID().slice(0, 8)}@example.test`).toLowerCase();
  await db.teamInvite.create({
    data: {
      id: randomUUID(),
      ...(opts.staffRole
        ? { companyKind: null, staffRole: opts.staffRole }
        : { companyKind: "supplier", supplierCompanyId: opts.supplierCompanyId!, role: opts.role ?? "sales" }),
      email,
      tokenHash: createHash("sha256").update(token, "utf8").digest("hex"),
      status: opts.status ?? "pending",
      ...(opts.status === "revoked" ? { revokedAt: new Date() } : {}),
      ...(opts.status === "accepted" ? { acceptedAt: new Date() } : {}),
      invitedById: opts.invitedById,
      expiresAt: opts.expiresAt ?? new Date(Date.now() + 7 * 86_400_000),
    },
  });
  return { token, email };
}

/** The `/auth/invite/<token>` path from the latest invitation email to `email` (outbox driver in test). */
export async function invitationPath(email: string): Promise<string> {
  let text = "";
  await expect
    .poll(
      async () => {
        const row = await db.emailOutbox.findFirst({
          where: { toEmail: email, template: "invitation" },
          orderBy: { createdAt: "desc" },
        });
        text = row?.text ?? "";
        return text.length > 0;
      },
      { timeout: 10_000 },
    )
    .toBe(true);
  const m = /\/auth\/invite\/[A-Za-z0-9_-]+/.exec(text);
  if (!m) throw new Error(`no invitation link for ${email}`);
  return m[0];
}

/**
 * Chooses a file in a design-system FileUpload and waits for the app's own upload to finish: UPL-02 `complete` must
 * answer 2xx. Against a deployed app the upload is three remote calls (UPL-01 intent, the Blob PUT, UPL-02), which
 * outlasted the 5 s expect timeout on staging (run 47467515090, m4-fulfilment at 1440), so this waits on the request
 * itself with a timeout sized for remote uploads. The caller still asserts the "<name> uploaded." announcement.
 */
export async function chooseFileAndAwaitUpload(
  page: Page,
  input: Locator,
  file: { name: string; mimeType: string; buffer: Buffer },
) {
  const completed = page.waitForResponse(
    (r) => r.request().method() === "POST" && /\/api\/v1\/uploads\/[^/]+\/complete$/.test(new URL(r.url()).pathname),
    { timeout: 60_000 },
  );
  await input.setInputFiles(file);
  const res = await completed;
  expect(res.status(), `UPL-02 complete for ${file.name}`).toBe(200);
}

/** Picks an option of a design-system Select (Radix) by its trigger's accessible name. */
export async function pickOption(page: Page, trigger: string | RegExp, option: string | RegExp) {
  await page.getByRole("combobox", { name: trigger, exact: typeof trigger === "string" }).click();
  await page.getByRole("option", { name: option, exact: typeof option === "string" }).click();
}

/**
 * The DataTable view on screen. DataTable switches on its own width (container query, UX-21/UX-22), not on the
 * viewport: the product list shows cards until it is 896 px wide, so cards at 375 and 768, the table at 1280.
 */
export const tableView = (page: Page) =>
  page.locator('[data-testid="table-view"]:visible, [data-testid="card-view"]:visible').first();

/**
 * WF-033 step 3 factory evidence. With FF_PRODUCT_LIFECYCLE_EXT on (B-39, approved D-31) registration needs 4 factory
 * photos, added in the multi-photo uploader; off, one file in the "Factory evidence" checklist row is enough.
 */
export async function uploadFactoryEvidence(page: Page) {
  const cfg = (await (await page.request.get("/api/v1/config")).json()) as { features?: Record<string, boolean> };
  if (cfg.features?.FF_PRODUCT_LIFECYCLE_EXT === true) {
    const box = page.getByTestId("registration-factory-photos");
    await expect(box.getByRole("heading", { name: "Factory photos (min. 4)" })).toBeVisible();
    // Before a submit attempt the counter reads "0 of 4 …"; after one it is the inline error.
    await expect(page.getByTestId("registration-factory-photo-count")).toHaveText(
      /^(0 of 4 photos uploaded|Upload at least 4 factory photos \(0 uploaded\)\.)$/,
    );
    await harnessHeadersFirstPartyOnly(page);
    await page
      .getByTestId("registration-factory-photo-list")
      .locator('input[type="file"]')
      .setInputFiles([1, 2, 3, 4].map((n) => pngFile(`factory-${n}.png`)));
    await expect(page.getByTestId("registration-factory-photo-count")).toHaveText("4 of 4 photos uploaded", {
      timeout: 30_000,
    });
    return;
  }
  const row = await uploadInChecklist(page, "registration-factory-documents", "factory_evidence", pngFile());
  await expect(row).toHaveAttribute("data-status", "pending_review");
}
