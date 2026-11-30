// Fixtures for the verification console journeys (WF-085, WF-062, WF-086, WF-088). Each mutating test works on its
// own fictional supplier company and case created in the run's throwaway database, with REAL document bytes on the
// local storage driver (so the inline viewer fetches them through UPL-05 exactly as in production), so viewport
// projects never touch each other's data. The seeded cases SUP-1015..1021 are only read.
import { randomUUID, createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { db } from "../auth/helpers";

const ROOT = process.cwd();
const UPLOAD_ROOT = path.join(ROOT, ".local", "uploads");
const SAMPLE_PDF = path.join(ROOT, "database", "seed", "assets", "sample-document.pdf");
/** 64x48 PNG (valid image bytes, fictional scan stand-in). */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAEAAAAAwCAIAAAAuKetIAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAfklEQVRoge2SwQ0AQRCC7L883vehkyvDTNaEAsAYPk+TugELsL4iu5B3Sd2ABVhfkV3Iu6RuwAKsr8gu5F1SN2AB1ldkF/IuqRuwAOsrsgt5l9QNWID1FdmFvEvqBizA+orsQt4ldQMWYH1FdiHvkroBC7C+IruQd0ndgMcDft8ItcNn1uyrAAAAAElFTkSuQmCC",
  "base64",
);

type DocStatus = "pending_review" | "approved" | "rejected" | "info_requested" | "expiring" | "expired";
type CaseStatus = "submitted" | "resubmitted" | "in_review" | "info_requested" | "escalated" | "approved" | "rejected";

export interface CaseFixture {
  companyId: string;
  supplierId: string; // SUP-…
  legalName: string;
  caseId: string;
  documentIds: Record<string, string>;
  uploadIds: Record<string, string>;
}

async function storedFile(kind: "pdf" | "png", companyId: string, ownerId: string) {
  const id = randomUUID();
  const bytes = kind === "pdf" ? await readFile(SAMPLE_PDF) : PNG;
  const storageKey = `private/verification_document/${id}.${kind}`;
  await mkdir(path.join(UPLOAD_ROOT, "private", "verification_document"), { recursive: true });
  await writeFile(path.join(UPLOAD_ROOT, storageKey), bytes);
  return db.fileObject.create({
    data: {
      id,
      storageKey,
      driver: "local",
      visibility: "private",
      mime: kind === "pdf" ? "application/pdf" : "image/png",
      sizeBytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      originalName: `${kind === "pdf" ? "scan" : "photo"}-${id.slice(0, 6)}.${kind}`,
      purpose: "verification_document",
      status: "ready",
      ownerId,
      companyKind: "supplier",
      companyId,
    },
  });
}

/**
 * A supplier company with a verification case for `verified` and the four documents BR-VER-03 requires, each with a
 * stored file (trade licence and ownership as PDFs, TIN/BIN and factory evidence as PNG images).
 */
export async function makeCase(opts: {
  tag: string;
  status: CaseStatus;
  docStatus?: DocStatus;
  /** Approved earlier at `verified`, with legal changes held for re-review (BR-VER-08). */
  pendingChanges?: Record<string, { from: unknown; to: unknown }>;
  registrationNo?: string;
  assigneeUserId?: string | null;
}): Promise<CaseFixture> {
  const tag = `${opts.tag}-${randomUUID().slice(0, 6)}`;
  const legalName = `E2E Verify ${tag} Ltd (fictional)`;
  const approvedBefore = Boolean(opts.pendingChanges);
  const company = await db.supplierCompany.create({
    data: {
      id: randomUUID(),
      legalName,
      slug: `e2e-verify-${tag}`.toLowerCase(),
      companyType: "manufacturer",
      status: approvedBefore ? "active" : "pending",
      verificationLevel: approvedBefore ? "verified" : "unverified",
      division: "Dhaka",
      district: "Gazipur",
      onboardingStep: 8,
      onboardingCompletedAt: new Date(),
      ...(opts.registrationNo ? { registrationNo: opts.registrationNo } : {}),
    },
  });
  const owner = await db.user.create({
    data: { id: randomUUID(), email: `owner.${tag}@example.test`.toLowerCase(), name: `Owner ${tag}`, emailVerified: true, status: "active" },
  });
  await db.membership.create({
    data: { id: randomUUID(), userId: owner.id, companyKind: "supplier", supplierCompanyId: company.id, role: "owner" },
  });
  const submittedAt = new Date(Date.now() - 4 * 86_400_000);
  const vcase = await db.verificationCase.create({
    data: {
      id: randomUUID(),
      supplierId: company.id,
      levelRequested: "verified",
      status: opts.status,
      submittedAt,
      ...(opts.assigneeUserId ? { assignedToId: opts.assigneeUserId } : {}),
      ...(approvedBefore ? { levelGranted: "verified", pendingChanges: opts.pendingChanges as never } : {}),
    },
  });
  const documentIds: Record<string, string> = {};
  const uploadIds: Record<string, string> = {};
  const kinds: [string, "pdf" | "png", string][] = [
    ["trade_license", "pdf", `TL-${tag}`],
    ["tin_bin", "png", `TIN-${tag}`],
    ["ownership", "pdf", ""],
    ["factory_evidence", "png", ""],
  ];
  for (const [kind, fileKind, number] of kinds) {
    const f = await storedFile(fileKind, company.id, owner.id);
    const id = randomUUID();
    await db.document.create({
      data: {
        id,
        ownerType: "supplier_company",
        ownerId: company.id,
        verificationCaseId: vcase.id,
        kind: kind as never,
        fileObjectId: f.id,
        fileName: f.originalName,
        sizeBytes: f.sizeBytes,
        status: (opts.docStatus ?? "pending_review") as never,
        uploadedById: owner.id,
        ...(number ? { number, issuer: "Gazipur City Corporation (fictional)" } : {}),
      },
    });
    await db.fileObject.update({ where: { id: f.id }, data: { attachedType: "Document", attachedId: id, status: "attached" } });
    documentIds[kind] = id;
    uploadIds[kind] = f.id;
  }
  return { companyId: company.id, supplierId: company.publicId, legalName, caseId: vcase.id, documentIds, uploadIds };
}

/** VCASE-02 lookup of a seeded case by its SUP id (read-only use of the seed). */
export async function seededCaseId(page: Page, supplierId: string): Promise<string> {
  const res = await page.request.get(`/api/v1/admin/verification/cases?q=${encodeURIComponent(supplierId)}&limit=5`);
  expect(res.status(), `VCASE-02 for ${supplierId}`).toBe(200);
  const body = (await res.json()) as { items: { id: string; supplier: { id: string } }[] };
  const hit = body.items.find((i) => i.supplier.id === supplierId);
  expect(hit, `seeded case of ${supplierId}`).toBeTruthy();
  return hit!.id;
}

/** Waits until the case workspace has loaded its data (skeleton gone, title shown). */
export async function caseReady(page: Page) {
  await expect(page.getByTestId("case-title")).toBeVisible();
}

/** The rendered copy of a DataTable cell (the table and its mobile card list are both in the DOM; one is hidden). */
export const shown = (l: Locator) => l.filter({ visible: true }).first();

/**
 * A state-changing API call as the browser would send it (same Origin, so the CSRF check passes and the response
 * shows the PERMISSION decision, not an origin refusal).
 */
export async function apiPost(page: Page, url: string, data: unknown) {
  const origin = new URL(test.info().project.use.baseURL!).origin;
  return page.request.post(url, { data, headers: { origin } });
}
