// M1 review fixes (docs/reviews/M1/reviewer.md R1, R2, S1–S5; docs/reviews/M1/security.md M-1, M-2, M-3, L-2).
// Real database and Better Auth sessions; fictional @example.test data only. Each block covers the allowed roles, the
// denied roles and a cross-tenant (IDOR) 404.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PATCH as patchCompany, GET as getCompany } from "../../apps/web/src/app/api/v1/supplier/company/route";
import { PUT as replaceDoc } from "../../apps/web/src/app/api/v1/supplier/verification/documents/[documentId]/route";
import { POST as approveCase } from "../../apps/web/src/app/api/v1/admin/verification/cases/[caseId]/approve/route";
import { POST as rejectCase } from "../../apps/web/src/app/api/v1/admin/verification/cases/[caseId]/reject/route";
import { POST as decideDoc } from "../../apps/web/src/app/api/v1/admin/verification/cases/[caseId]/documents/[documentId]/decision/route";
import { GET as supplierDetail } from "../../apps/web/src/app/api/v1/admin/suppliers/[supplierId]/route";
import { PUT as setLevel } from "../../apps/web/src/app/api/v1/admin/suppliers/[supplierId]/verification-level/route";
import { PUT as putBank } from "../../apps/web/src/app/api/v1/supplier/company/bank-account/route";
import { POST as createProduct } from "../../apps/web/src/app/api/v1/supplier/products/route";
import { GET as getProduct, PATCH as patchProduct } from "../../apps/web/src/app/api/v1/supplier/products/[productId]/route";
import { POST as submitProduct } from "../../apps/web/src/app/api/v1/supplier/products/[productId]/submit/route";
import { POST as appealProduct } from "../../apps/web/src/app/api/v1/supplier/products/[productId]/appeals/route";
import { GET as modDetail } from "../../apps/web/src/app/api/v1/admin/moderation/products/[productId]/route";
import { POST as modApprove } from "../../apps/web/src/app/api/v1/admin/moderation/products/[productId]/approve/route";
import { POST as modReject } from "../../apps/web/src/app/api/v1/admin/moderation/products/[productId]/reject/route";
import { GET as listAppeals } from "../../apps/web/src/app/api/v1/admin/moderation/appeals/route";
import { GET as content } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/content/route";
import { GET as publicFile } from "../../apps/web/src/app/api/v1/files/[uploadId]/route";
import { DELETE as endImp, POST as startImp } from "../../apps/web/src/app/api/v1/admin/impersonation/route";
import { TEST_PASSWORD, call, createBuyer, db, json, type Jar, type Json } from "./_helpers";
import { makeSupplierCompany, makeUpload, memberOf } from "./_supplier";
import { approveVerifiedSet, makeDoc, pdfUpload } from "./_verification";
import { categoryWithAttributes, completeProductBody, productUpload, staff, verifiedSupplier, withFlag } from "./_products";

afterAll(async () => db.$disconnect());

type Staff = Awaited<ReturnType<typeof staff>>;
let reviewer: Staff;
let sa: Staff;
let moderator: Staff;
let finance: Staff;
let support: Staff;
let category: Awaited<ReturnType<typeof categoryWithAttributes>>;

beforeAll(async () => {
  [reviewer, sa, moderator, finance, support] = await Promise.all([
    staff("verification"),
    staff("super_admin"),
    staff("moderator"),
    staff("finance"),
    staff("support"),
  ]);
  category = await categoryWithAttributes();
});

const COMPANY = "/api/v1/supplier/company";
const VC = (id: string, tail = "") => ({ path: `/api/v1/admin/verification/cases/${id}${tail}`, params: { caseId: id } });
const rename = (jar: Jar, version: number, legalName: string) => call(patchCompany, COMPANY, { method: "PATCH", jar, body: { version, legalName } });
const companyVersion = async (id: string) => (await db.supplierCompany.findUniqueOrThrow({ where: { id } })).version;
const reject = (id: string) =>
  call(rejectCase, VC(id, "/reject").path, { jar: reviewer.jar, params: VC(id).params, body: { reasonCode: "name_mismatch", comment: "Name does not match the licence." } });
const readAs = async (jar: Jar | undefined, id: string) => (await call(content, `/api/v1/uploads/${id}/content`, { jar, params: { uploadId: id } })).status;
const servedPublicly = async (id: string) => (await call(publicFile, `/api/v1/files/${id}`, { params: { uploadId: id } })).status;

/** A verified supplier whose case was approved earlier (levelGranted, decidedAt) with the Verified document set. */
async function approvedSupplier() {
  const { company, vcase } = await makeSupplierCompany({ caseStatus: "approved", verificationLevel: "verified" });
  await db.verificationCase.update({ where: { id: vcase.id }, data: { levelGranted: "verified", decidedAt: new Date(Date.now() - 86_400_000), submittedAt: new Date(Date.now() - 10 * 86_400_000), assignedToId: reviewer.id } });
  await approveVerifiedSet(company.id, vcase.id);
  const owner = await memberOf(company.id, "owner");
  return { company, vcase, owner };
}

// ---- R1 / S2: BR-VER-08 holds legal edits on company state ------------------------------------------------------

describe("R1 / S2: legal edits of a verified company are always held for re-review (BR-VER-08)", () => {
  it("re-review reopens unassigned with a fresh queue time and notifies Verification (S2)", async () => {
    const { company, vcase, owner } = await approvedSupplier();
    const before = Date.now();
    const res = await rename(owner.jar, 1, "Renamed Once Ltd (fictional)");
    expect(res.status).toBe(200);
    const c = await db.verificationCase.findUniqueOrThrow({ where: { id: vcase.id } });
    expect(c).toMatchObject({ status: "in_review", assignedToId: null });
    expect(c.submittedAt!.getTime()).toBeGreaterThanOrEqual(before - 1000);
    const n = await db.notification.findFirst({ where: { userId: reviewer.id, type: "verification.case_reopened", data: { path: ["caseId"], equals: vcase.id } } });
    expect(n).not.toBeNull();
    const row = await db.auditLog.findFirstOrThrow({ where: { entityId: vcase.id, action: "verification_case.reopened" } });
    expect(row.after).toMatchObject({ status: "in_review", assigneeUserId: null, fields: ["legalName"] });
    expect((await db.supplierCompany.findUniqueOrThrow({ where: { id: company.id } })).legalName).toBe(company.legalName);
  });

  it("FF_VERIFICATION_REREVIEW_RESTORE off: reject → Rejected, level kept; the next legal edit is held again on a new case", () =>
    // Off branch kept for production (approved flags stay off there, D-31); the on branch is the next test.
    withFlag("FF_VERIFICATION_REREVIEW_RESTORE", false, async () => {
      const { company, vcase, owner } = await approvedSupplier();
      expect((await rename(owner.jar, 1, "First Rename Ltd (fictional)")).status).toBe(200);
      const r = await reject(vcase.id);
      expect(r.status).toBe(200);
      expect((await db.verificationCase.findUniqueOrThrow({ where: { id: vcase.id } })).status).toBe("rejected");
      expect((await db.supplierCompany.findUniqueOrThrow({ where: { id: company.id } })).verificationLevel).toBe("verified");

      const again = await rename(owner.jar, await companyVersion(company.id), "Second Rename Ltd (fictional)");
      expect(again.status).toBe(200);
      const body = await json(again);
      expect(body.legalName).toBe(company.legalName); // held, not live
      expect(body.lockedFields).toEqual(["legalName", "legal"]);
      const cases = await db.verificationCase.findMany({ where: { supplierId: company.id }, orderBy: { createdAt: "asc" } });
      expect(cases).toHaveLength(2);
      expect(cases[1]).toMatchObject({ status: "in_review", levelRequested: "verified", assignedToId: null });
      expect(cases[1]!.pendingChanges).toEqual({ legalName: { from: company.legalName, to: "Second Rename Ltd (fictional)" } });
      const legal = await db.auditLog.findFirstOrThrow({ where: { entityId: company.id, action: "supplier_company.legal_updated" }, orderBy: { createdAt: "desc" } });
      expect(legal.metadata).toMatchObject({ heldForReview: true });
      expect(await db.auditLog.count({ where: { entityId: cases[1]!.id, action: { in: ["verification_case.created", "verification_case.reopened"] } } })).toBe(2);
    }));

  it("FF_VERIFICATION_REREVIEW_RESTORE on: reject → back to Approved, change discarded and audited; edit again → held again", async () => {
    await withFlag("FF_VERIFICATION_REREVIEW_RESTORE", true, async () => {
      const { company, vcase, owner } = await approvedSupplier();
      expect((await rename(owner.jar, 1, "Restore Rename Ltd (fictional)")).status).toBe(200);
      const r = await reject(vcase.id);
      expect(r.status).toBe(200);
      const c = await db.verificationCase.findUniqueOrThrow({ where: { id: vcase.id } });
      expect(c).toMatchObject({ status: "approved", levelGranted: "verified", pendingChanges: null });
      const co = await db.supplierCompany.findUniqueOrThrow({ where: { id: company.id } });
      expect(co).toMatchObject({ verificationLevel: "verified", legalName: company.legalName });
      const row = await db.auditLog.findFirstOrThrow({ where: { entityId: vcase.id, action: "verification_case.re_review_rejected" } });
      expect(row.before).toMatchObject({ status: "in_review" });
      expect(row.after).toMatchObject({ status: "approved", reasonCode: "name_mismatch" });
      expect(row.metadata).toMatchObject({ discardedPendingChanges: ["legalName"] });
      expect(await db.notification.count({ where: { userId: owner.id, type: "verification.re_review_rejected" } })).toBe(1);

      const again = await rename(owner.jar, co.version, "Restore Rename Again Ltd (fictional)");
      expect(again.status).toBe(200);
      expect((await json(again)).legalName).toBe(company.legalName);
      const reopened = await db.verificationCase.findUniqueOrThrow({ where: { id: vcase.id } });
      expect(reopened.status).toBe("in_review");
      expect(reopened.pendingChanges).toEqual({ legalName: { from: company.legalName, to: "Restore Rename Again Ltd (fictional)" } });
      expect(await db.verificationCase.count({ where: { supplierId: company.id } })).toBe(1);
    });
  });

  it("after an ASUP-05 manual upgrade (latest case not approved) a legal edit is held; approving it keeps the level", async () => {
    const { company, vcase } = await makeSupplierCompany();
    const owner = await memberOf(company.id, "owner");
    await approveVerifiedSet(company.id);
    const up = await call(setLevel, `/api/v1/admin/suppliers/${company.publicId}/verification-level`, {
      method: "PUT",
      jar: sa.jar,
      params: { supplierId: company.publicId },
      body: { level: "verified", reason: "Documents checked offline" },
    });
    expect(up.status).toBe(200);
    expect((await db.verificationCase.findUniqueOrThrow({ where: { id: vcase.id } })).status).toBe("not_started");

    const res = await rename(owner.jar, await companyVersion(company.id), "Manual Upgrade Rename Ltd (fictional)");
    expect(res.status).toBe(200);
    expect((await json(res)).legalName).toBe(company.legalName);
    const held = await db.verificationCase.findUniqueOrThrow({ where: { id: vcase.id } });
    expect(held).toMatchObject({ status: "in_review", levelRequested: "verified" });
    expect(held.pendingChanges).toEqual({ legalName: { from: company.legalName, to: "Manual Upgrade Rename Ltd (fictional)" } });

    const ok = await call(approveCase, VC(vcase.id, "/approve").path, { jar: reviewer.jar, params: VC(vcase.id).params, body: { level: "verified" } });
    expect(ok.status).toBe(200);
    expect(await db.supplierCompany.findUniqueOrThrow({ where: { id: company.id } })).toMatchObject({
      legalName: "Manual Upgrade Rename Ltd (fictional)",
      verificationLevel: "verified",
    });
  });

  it("an unverified company that was never approved still edits legal details live; other roles can't (403)", async () => {
    const { company } = await makeSupplierCompany();
    const owner = await memberOf(company.id, "owner");
    const sales = await memberOf(company.id, "sales");
    const res = await rename(owner.jar, 1, "Never Verified Ltd (fictional)");
    expect(res.status).toBe(200);
    expect((await json(res)).legalName).toBe("Never Verified Ltd (fictional)");
    expect((await rename(sales.jar, 2, "Sales Rename Ltd (fictional)")).status).toBe(403);
  });
});

// ---- R2 / M-1: images of non-public owners ------------------------------------------------------------------------

describe("R2 / M-1: product files are served to the people who may see the product", () => {
  async function draftProduct(s: Awaited<ReturnType<typeof verifiedSupplier>>) {
    const body = await completeProductBody(s.owner.id, s.company.id, category.id);
    const res = await call(createProduct, "/api/v1/supplier/products", { jar: s.owner.jar, body });
    expect(res.status).toBe(201);
    return json(res);
  }

  it("draft / pending: authorised URL; owner company, moderators 302; Finance, buyers, other suppliers 404; public 404", async () => {
    const A = await verifiedSupplier();
    const B = await verifiedSupplier();
    const viewer = await memberOf(A.company.id, "viewer", "r2-viewer");
    const buyer = await createBuyer("r2-buyer");
    const p = await draftProduct(A);
    const image = p.images[0] as Json;
    expect(image.url).toBe(`/api/v1/uploads/${image.uploadId}/content`);
    const submitted = await json(await call(submitProduct, `/api/v1/supplier/products/${p.id}/submit`, { jar: A.owner.jar, params: { productId: p.id } }));
    expect(submitted.status).toBe("pending_review");
    const detail = await json(await call(modDetail, `/api/v1/admin/moderation/products/${p.id}`, { jar: moderator.jar, params: { productId: p.id } }));
    expect(detail.submitted.images[0].url).toBe(`/api/v1/uploads/${image.uploadId}/content`);

    expect(await readAs(A.owner.jar, image.uploadId)).toBe(302);
    expect(await readAs(viewer.jar, image.uploadId)).toBe(302);
    expect(await readAs(moderator.jar, image.uploadId)).toBe(302);
    expect(await readAs(support.jar, image.uploadId)).toBe(302);
    expect(await readAs(finance.jar, image.uploadId)).toBe(404);
    expect(await readAs(buyer.jar, image.uploadId)).toBe(404);
    expect(await readAs(B.owner.jar, image.uploadId)).toBe(404); // cross-tenant
    expect(await readAs(undefined, image.uploadId)).toBe(401);
    expect(await servedPublicly(image.uploadId)).toBe(404);

    // Approved and public: the cacheable public URL.
    expect((await call(modApprove, `/api/v1/admin/moderation/products/${p.id}/approve`, { jar: moderator.jar, params: { productId: p.id }, body: {} })).status).toBe(200);
    const live = await json(await call(getProduct, `/api/v1/supplier/products/${p.id}`, { jar: A.owner.jar, params: { productId: p.id } }));
    expect(live.images[0].url).toBe(`/api/v1/files/${image.uploadId}`); // T6-10: root-relative, same origin as the page
  });

  it("M-1: a revision image attaches to the revision (UPL-09 404); approval moves it to the product, rejection releases it", async () => {
    const A = await verifiedSupplier();
    const B = await verifiedSupplier();
    const p = await draftProduct(A);
    await call(submitProduct, `/api/v1/supplier/products/${p.id}/submit`, { jar: A.owner.jar, params: { productId: p.id } });
    await call(modApprove, `/api/v1/admin/moderation/products/${p.id}/approve`, { jar: moderator.jar, params: { productId: p.id }, body: {} });

    const addImage = async (version: number) => {
      const extra = await productUpload(A.owner.id, A.company.id);
      const live = await json(await call(getProduct, `/api/v1/supplier/products/${p.id}`, { jar: A.owner.jar, params: { productId: p.id } }));
      const images = [...live.images.map((i: Json) => ({ uploadId: i.uploadId, alt: i.alt })), { uploadId: extra.id, alt: "New angle" }];
      const res = await call(patchProduct, `/api/v1/supplier/products/${p.id}`, { method: "PATCH", jar: A.owner.jar, params: { productId: p.id }, body: { version, images } });
      expect(res.status).toBe(200);
      return { extra, dto: await json(res) };
    };

    const first = await addImage((await db.product.findFirstOrThrow({ where: { publicId: p.id } })).version);
    const rev = await db.productRevision.findFirstOrThrow({ where: { product: { publicId: p.id } }, orderBy: { createdAt: "desc" } });
    expect(await db.fileObject.findUniqueOrThrow({ where: { id: first.extra.id } })).toMatchObject({ attachedType: "ProductRevision", attachedId: rev.id, status: "attached" });
    expect(await servedPublicly(first.extra.id)).toBe(404);
    expect(await readAs(A.owner.jar, first.extra.id)).toBe(302);
    expect(await readAs(moderator.jar, first.extra.id)).toBe(302);
    expect(await readAs(B.owner.jar, first.extra.id)).toBe(404);
    const snapUrls = (first.dto.pendingRevision.snapshot.images as Json[]).map((i) => i.uploadId);
    expect(snapUrls).toContain(first.extra.id);

    await call(submitProduct, `/api/v1/supplier/products/${p.id}/submit`, { jar: A.owner.jar, params: { productId: p.id } });
    const md = await json(await call(modDetail, `/api/v1/admin/moderation/products/${p.id}`, { jar: moderator.jar, params: { productId: p.id } }));
    expect(md.submitted.images.find((i: Json) => i.uploadId === first.extra.id).url).toBe(`/api/v1/uploads/${first.extra.id}/content`);
    const rej = await call(modReject, `/api/v1/admin/moderation/products/${p.id}/reject`, { jar: moderator.jar, params: { productId: p.id }, body: { reasonCode: "insufficient_images", note: "Blurry new photo." } });
    expect(rej.status).toBe(200);
    expect(await db.fileObject.findUniqueOrThrow({ where: { id: first.extra.id } })).toMatchObject({ attachedType: null, attachedId: null, status: "ready" });
    expect(await servedPublicly(first.extra.id)).toBe(404);

    const second = await addImage((await db.product.findFirstOrThrow({ where: { publicId: p.id } })).version);
    await call(submitProduct, `/api/v1/supplier/products/${p.id}/submit`, { jar: A.owner.jar, params: { productId: p.id } });
    expect((await call(modApprove, `/api/v1/admin/moderation/products/${p.id}/approve`, { jar: moderator.jar, params: { productId: p.id }, body: {} })).status).toBe(200);
    const product = await db.product.findFirstOrThrow({ where: { publicId: p.id } });
    expect(await db.fileObject.findUniqueOrThrow({ where: { id: second.extra.id } })).toMatchObject({ attachedType: "Product", attachedId: product.id });
  });

  it("company images of a pending company: members and supplier / verification staff 302; buyers and other suppliers 404", () =>
    // B-61 (b) off branch, kept for production (D-31): pending-company images stay private; on, they are public (public-files-m2).
    withFlag("FF_UNVERIFIED_PROFILE_MEDIA", false, async () => {
      const { company } = await makeSupplierCompany();
      const other = await makeSupplierCompany();
      const owner = await memberOf(company.id, "owner");
      const viewer = await memberOf(company.id, "viewer", "co-viewer");
      const stranger = await memberOf(other.company.id, "owner", "co-stranger");
      const buyer = await createBuyer("co-buyer");
      const logo = await makeUpload(owner.id, "company_logo", company.id);
      const res = await call(patchCompany, COMPANY, { method: "PATCH", jar: owner.jar, body: { version: 1, logoUploadId: logo.id } });
      expect((await json(res)).logoUrl).toBe(`/api/v1/uploads/${logo.id}/content`);
      for (const [who, jar, status] of [
        ["owner", owner.jar, 302],
        ["viewer", viewer.jar, 302],
        ["verification", reviewer.jar, 302],
        ["finance (admin.suppliers.view)", finance.jar, 302],
        ["moderator", moderator.jar, 302],
        ["buyer", buyer.jar, 404],
        ["other supplier", stranger.jar, 404],
      ] as const)
        expect(await readAs(jar, logo.id), who).toBe(status);
      expect(await servedPublicly(logo.id)).toBe(404);
    }));
});

// ---- S3 / S4: appeals ----------------------------------------------------------------------------------------------

describe("S3 / S4: appeal attachments and suspended suppliers", () => {
  async function rejectedProduct(s: Awaited<ReturnType<typeof verifiedSupplier>>) {
    const body = await completeProductBody(s.owner.id, s.company.id, category.id);
    const p = await json(await call(createProduct, "/api/v1/supplier/products", { jar: s.owner.jar, body }));
    await call(submitProduct, `/api/v1/supplier/products/${p.id}/submit`, { jar: s.owner.jar, params: { productId: p.id } });
    const r = await call(modReject, `/api/v1/admin/moderation/products/${p.id}/reject`, { jar: moderator.jar, params: { productId: p.id }, body: { reasonCode: "ip_concern", note: "Brand logo visible." } });
    expect(r.status).toBe(200);
    return p as Json;
  }

  it("attachments are attached to the appeal, returned in the DTO and readable by moderators and the supplier only", async () => {
    await withFlag("FF_MODERATION_APPEALS", true, async () => {
      const A = await verifiedSupplier();
      const B = await verifiedSupplier();
      const p = await rejectedProduct(A);
      const doc = await productUpload(A.owner.id, A.company.id, "product_document");
      const res = await call(appealProduct, `/api/v1/supplier/products/${p.id}/appeals`, {
        jar: A.owner.jar,
        params: { productId: p.id },
        body: { message: "The logo is our own registered trademark.", uploadIds: [doc.id] },
      });
      expect(res.status).toBe(201);
      const a = await json(res);
      expect(a.attachments).toEqual([
        { uploadId: doc.id, fileName: "spec.pdf", contentType: "application/pdf", sizeBytes: 1000, url: `/api/v1/uploads/${doc.id}/content` },
      ]);
      expect(await db.fileObject.findUniqueOrThrow({ where: { id: doc.id } })).toMatchObject({ attachedType: "ModerationAppeal", attachedId: a.id });
      const listed = await json(await call(listAppeals, "/api/v1/admin/moderation/appeals?status=open&limit=100", { jar: moderator.jar }));
      expect(listed.items.find((x: Json) => x.id === a.id).attachments).toHaveLength(1);
      expect(await readAs(moderator.jar, doc.id)).toBe(302);
      expect(await readAs(A.owner.jar, doc.id)).toBe(302);
      expect(await readAs(finance.jar, doc.id)).toBe(404);
      expect(await readAs(B.owner.jar, doc.id)).toBe(404); // cross-tenant
      expect(await servedPublicly(doc.id)).toBe(404);
    });
  });

  it("a suspended supplier can't appeal (403 supplier_suspended); another tenant's product is 404", async () => {
    await withFlag("FF_MODERATION_APPEALS", true, async () => {
      const A = await verifiedSupplier();
      const B = await verifiedSupplier();
      const p = await rejectedProduct(A);
      expect((await call(appealProduct, `/api/v1/supplier/products/${p.id}/appeals`, { jar: B.owner.jar, params: { productId: p.id }, body: { message: "Not my product at all." } })).status).toBe(404);
      await db.supplierCompany.update({ where: { id: A.company.id }, data: { status: "suspended" } });
      const res = await call(appealProduct, `/api/v1/supplier/products/${p.id}/appeals`, { jar: A.owner.jar, params: { productId: p.id }, body: { message: "Please look at this again." } });
      expect(res.status).toBe(403);
      expect((await json(res)).error.details.reason).toBe("supplier_suspended");
      expect((await db.product.findFirstOrThrow({ where: { publicId: p.id } })).status).toBe("rejected");
      expect(await db.moderationAppeal.count({ where: { product: { publicId: p.id } } })).toBe(0);
    });
  });
});

// ---- S1 / M-3: document replacement --------------------------------------------------------------------------------

describe("M-3 / S1: verification document replacement and decisions", () => {
  const replace = (jar: Jar, documentId: string, uploadId: string) =>
    call(replaceDoc, `/api/v1/supplier/verification/documents/${documentId}`, { method: "PUT", jar, params: { documentId }, body: { uploadId } });

  it("M-3: VER-03 is 409 case_in_review while a reviewer owns the set; VCASE-05 with a stale uploadId is 409 stale_version", async () => {
    const { company, vcase } = await makeSupplierCompany({ caseStatus: "in_review" });
    const owner = await memberOf(company.id, "owner");
    const d = await makeDoc(company.id, "trade_license", { status: "pending_review", caseId: vcase.id, ownerUserId: owner.id });
    const f = await pdfUpload(owner.id, company.id);
    const res = await replace(owner.jar, d.id, f.id);
    expect(res.status).toBe(409);
    expect((await json(res)).error.details).toMatchObject({ reason: "case_in_review", currentStatus: "in_review" });

    const path = VC(vcase.id, `/documents/${d.id}/decision`).path;
    const params = { caseId: vcase.id, documentId: d.id };
    const stale = await call(decideDoc, path, { jar: reviewer.jar, params, body: { decision: "approve", uploadId: f.id } });
    expect(stale.status).toBe(409);
    expect((await json(stale)).error.details.reason).toBe("stale_version");
    expect((await db.document.findUniqueOrThrow({ where: { id: d.id } })).status).toBe("pending_review");
    const ok = await call(decideDoc, path, { jar: reviewer.jar, params, body: { decision: "approve", uploadId: d.fileObjectId } });
    expect(ok.status).toBe(200);
    // Another supplier's document through this case is 404 (IDOR).
    const other = await makeSupplierCompany();
    const foreign = await makeDoc(other.company.id, "trade_license", { status: "pending_review" });
    expect((await call(decideDoc, VC(vcase.id, `/documents/${foreign.id}/decision`).path, { jar: reviewer.jar, params: { caseId: vcase.id, documentId: foreign.id }, body: { decision: "approve" } })).status).toBe(404);
  });

  it("S1 FF_VERIFICATION_DOCUMENT_RENEWAL off: renewing an expiring document on an approved case keeps today's behaviour", () =>
    // Off branch kept for production (approved flags stay off there, D-31); the on branch is the next test.
    withFlag("FF_VERIFICATION_DOCUMENT_RENEWAL", false, async () => {
      const { company, owner } = await approvedSupplier();
      const tl = await db.document.findFirstOrThrow({ where: { ownerId: company.id, kind: "trade_license", deletedAt: null } });
      await db.document.update({ where: { id: tl.id }, data: { status: "expiring" } });
      const f = await pdfUpload(owner.id, company.id);
      const res = await replace(owner.jar, tl.id, f.id);
      expect(res.status).toBe(200);
      expect((await json(res)).id).toBe(tl.id);
      expect(await db.document.count({ where: { ownerId: company.id, kind: "trade_license", deletedAt: null } })).toBe(1);
    }));

  it("S1 flag on: the renewal is a separate document; the old one stays valid until a reviewer approves the renewal", async () => {
    await withFlag("FF_VERIFICATION_DOCUMENT_RENEWAL", true, async () => {
      const { company, vcase, owner } = await approvedSupplier();
      const other = await approvedSupplier();
      const tl = await db.document.findFirstOrThrow({ where: { ownerId: company.id, kind: "trade_license", deletedAt: null } });
      await db.document.update({ where: { id: tl.id }, data: { status: "expiring" } });
      const f = await pdfUpload(owner.id, company.id);
      const res = await replace(owner.jar, tl.id, f.id);
      expect(res.status).toBe(200);
      const renewal = await json(res);
      expect(renewal).toMatchObject({ status: "pending_review", renewalOf: tl.id, uploadId: f.id });
      expect(renewal.id).not.toBe(tl.id);
      expect((await db.document.findUniqueOrThrow({ where: { id: tl.id } })).status).toBe("expiring");
      expect(await db.notification.count({ where: { userId: reviewer.id, type: "verification.document_renewed", data: { path: ["documentId"], equals: renewal.id } } })).toBe(1);
      const f2 = await pdfUpload(owner.id, company.id);
      expect((await replace(owner.jar, tl.id, f2.id)).status).toBe(409); // one open renewal per document

      const path = VC(vcase.id, `/documents/${renewal.id}/decision`).path;
      const params = { caseId: vcase.id, documentId: renewal.id };
      // Another supplier's case can't reach this renewal (IDOR); a moderator can't decide (403).
      expect((await call(decideDoc, VC(other.vcase.id, `/documents/${renewal.id}/decision`).path, { jar: reviewer.jar, params: { caseId: other.vcase.id, documentId: renewal.id }, body: { decision: "approve" } })).status).toBe(404);
      expect((await call(decideDoc, path, { jar: moderator.jar, params, body: { decision: "approve" } })).status).toBe(403);
      const ok = await call(decideDoc, path, { jar: reviewer.jar, params, body: { decision: "approve", uploadId: f.id } });
      expect(ok.status).toBe(200);
      expect((await json(ok)).status).toBe("approved");
      expect((await db.document.findUniqueOrThrow({ where: { id: tl.id } })).deletedAt).not.toBeNull();
      expect(await db.auditLog.count({ where: { entityId: tl.id, action: "verification_document.superseded" } })).toBe(1);
      expect((await db.verificationCase.findUniqueOrThrow({ where: { id: vcase.id } })).status).toBe("approved");
      expect((await db.supplierCompany.findUniqueOrThrow({ where: { id: company.id } })).verificationLevel).toBe("verified");
    });
  });
});

// ---- S5 / M-2: audit during impersonation --------------------------------------------------------------------------

describe("S5 / M-2: read audit rows during a view-as overlay name the staff member", () => {
  it("upload.accessed carries the staff actor, impersonatorId and metadata.impersonationId", async () => {
    const { company, owner } = await approvedSupplier();
    const tl = await db.document.findFirstOrThrow({ where: { ownerId: company.id, kind: "trade_license", deletedAt: null } });
    const started = await call(startImp, "/api/v1/admin/impersonation", { jar: support.jar, body: { targetUserId: owner.id, reason: "Fictional support case 77" } });
    expect(started.status).toBe(201);
    const imp = await json(started);
    expect(await readAs(support.jar, tl.fileObjectId!)).toBe(302);
    await call(endImp, "/x", { method: "DELETE", jar: support.jar });
    const row = await db.auditLog.findFirstOrThrow({ where: { entityId: tl.fileObjectId!, action: "upload.accessed" }, orderBy: { createdAt: "desc" } });
    expect(row).toMatchObject({ actorId: support.id, impersonatorId: support.id });
    expect(row.actorRole).toMatch(/^staff:/);
    expect(row.metadata).toMatchObject({ impersonationId: imp.id, viewingAsUserId: owner.id, purpose: "verification_document" });

    // Without an overlay the owner is the actor and no impersonation metadata is written.
    expect(await readAs(owner.jar, tl.fileObjectId!)).toBe(302);
    const own = await db.auditLog.findFirstOrThrow({ where: { entityId: tl.fileObjectId!, action: "upload.accessed" }, orderBy: { createdAt: "desc" } });
    expect(own).toMatchObject({ actorId: owner.id, impersonatorId: null });
    expect(own.metadata).not.toHaveProperty("impersonationId");
  });
});

// ---- L-2: staff bank DTO ------------------------------------------------------------------------------------------

describe("L-2: staff see bank name and last 4 only (BR-FIN-14)", () => {
  it("Finance gets { bankName, last4, updatedAt }; no holder name, branch or SWIFT", async () => {
    const { company } = await makeSupplierCompany();
    const owner = await memberOf(company.id, "owner");
    expect((await call(putBank, "/api/v1/supplier/company/bank-account", { method: "PUT", jar: owner.jar, body: { accountName: "Test Ltd", accountNumber: "1234567890", bankName: "Fictional Bank", branchName: "Motijheel", swiftCode: "FICTBDDH", currentPassword: TEST_PASSWORD } })).status).toBe(200);
    const d = await json(await call(supplierDetail, `/api/v1/admin/suppliers/${company.publicId}`, { jar: finance.jar, params: { supplierId: company.publicId } }));
    expect(d.company.bankAccount).toEqual({ bankName: "Fictional Bank", last4: "7890", updatedAt: expect.any(String) });
    const own = await json(await call(getCompany, COMPANY, { jar: owner.jar }));
    expect(own.bankAccount).toMatchObject({ accountName: "Test Ltd", branchName: "Motijheel" }); // the Owner keeps the full masked view
  });
});
