// M1 review round 2 (docs/reviews/M1/reviewer.md NF-2..NF-6). Real handlers, real Better Auth sessions and a real
// PostgreSQL database; fictional @example.test data only. Each block covers the allowed caller, a denied role and a
// cross-tenant (IDOR) negative.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PATCH as saveStep, POST as startOnboarding } from "../../apps/web/src/app/api/v1/onboarding/supplier/route";
import { POST as completeOnboarding } from "../../apps/web/src/app/api/v1/onboarding/supplier/complete/route";
import { PATCH as patchCompany } from "../../apps/web/src/app/api/v1/supplier/company/route";
import { GET as dashboard } from "../../apps/web/src/app/api/v1/supplier/dashboard/route";
import { PUT as setLevel } from "../../apps/web/src/app/api/v1/admin/suppliers/[supplierId]/verification-level/route";
import { POST as approveCase } from "../../apps/web/src/app/api/v1/admin/verification/cases/[caseId]/approve/route";
import { POST as rejectCase } from "../../apps/web/src/app/api/v1/admin/verification/cases/[caseId]/reject/route";
import { POST as createProduct } from "../../apps/web/src/app/api/v1/supplier/products/route";
import { GET as getProduct, PATCH as patchProduct } from "../../apps/web/src/app/api/v1/supplier/products/[productId]/route";
import { POST as submitProduct } from "../../apps/web/src/app/api/v1/supplier/products/[productId]/submit/route";
import { POST as archiveProduct } from "../../apps/web/src/app/api/v1/supplier/products/[productId]/archive/route";
import { POST as modApprove } from "../../apps/web/src/app/api/v1/admin/moderation/products/[productId]/approve/route";
import { GET as publicFile } from "../../apps/web/src/app/api/v1/files/[uploadId]/route";
import { call, createBuyer, createUser, db, json, signIn, uniqueEmail, type Json } from "./_helpers";
import { makeCategory, makeSupplierCompany, memberOf } from "./_supplier";
import { approveVerifiedSet, factoryPhotos, makeDoc, withFlag } from "./_verification";
import { categoryWithAttributes, completeProductBody, productUpload, staff, verifiedSupplier } from "./_products";

afterAll(async () => db.$disconnect());

type Staff = Awaited<ReturnType<typeof staff>>;
let reviewer: Staff;
let sa: Staff;
let moderator: Staff;
let category: Awaited<ReturnType<typeof categoryWithAttributes>>;
let mainCategoryId: string;

beforeAll(async () => {
  [reviewer, sa, moderator] = await Promise.all([staff("verification"), staff("super_admin"), staff("moderator")]);
  category = await categoryWithAttributes();
  mainCategoryId = (await makeCategory()).id;
});

const ONB = "/api/v1/onboarding/supplier";
const COMPANY = "/api/v1/supplier/company";
const DASH = "/api/v1/supplier/dashboard";
const VC = (id: string, tail = "") => ({ path: `/api/v1/admin/verification/cases/${id}${tail}`, params: { caseId: id } });
const companyVersion = async (id: string) => (await db.supplierCompany.findUniqueOrThrow({ where: { id } })).version;
const servedPublicly = async (id: string) => (await call(publicFile, `/api/v1/files/${id}`, { params: { uploadId: id } })).status;
const upgrade = (publicId: string, level: string) =>
  call(setLevel, `/api/v1/admin/suppliers/${publicId}/verification-level`, {
    method: "PUT",
    jar: sa.jar,
    params: { supplierId: publicId },
    body: { level, reason: "Documents checked offline (fictional)" },
  });

// ---- NF-2: a company verified before finishing registration can complete the legal_bank step ----------------------

describe("NF-2: SONB-02 legal_bank for a company verified before registration (ASUP-05) is held, and the step advances", () => {
  async function verifiedMidRegistration(tag: string) {
    const u = await createUser({ email: uniqueEmail(tag) });
    const { jar } = await signIn(u.email);
    const started = await call(startOnboarding, ONB, {
      jar,
      body: {
        companyType: "manufacturer",
        legalName: `Midway Jute ${randomUUID().slice(0, 6)} Ltd (fictional)`,
        address: { division: "Khulna", district: "Khulna", postcode: "9100" },
        contactPerson: { name: "Karim Test", phone: "+8801712345678", email: "karim.midway@example.test" },
        mainCategoryIds: [mainCategoryId],
        mainProducts: ["jute bags"],
        exportMarkets: ["EU"],
      },
    });
    expect(started.status).toBe(201);
    const body = await json(started);
    const company = await db.supplierCompany.findUniqueOrThrow({ where: { publicId: body.company.id } });
    await approveVerifiedSet(company.id);
    expect((await upgrade(company.publicId, "verified")).status).toBe(200);
    return { owner: { ...u, jar }, company: await db.supplierCompany.findUniqueOrThrow({ where: { id: company.id } }) };
  }

  const legalBank = (version: number) => ({
    step: "legal_bank",
    version,
    data: {
      legal: {
        registrationNumber: "C-777001",
        tradeLicense: { number: "TRAD/KCC/7001/2026", issuingAuthority: "KCC", expiresAt: "2028-06-30" },
      },
      bankAccount: {
        accountName: "Midway Jute Ltd",
        accountNumber: "9876543210123",
        bankName: "Fictional Bank PLC",
        branchName: "Khulna",
        swiftCode: "FICTBDDH",
      },
    },
  });

  it("legal changes go to re-review (live values kept, case in_review, audited, Verification notified); registration completes", async () => {
    const { owner, company } = await verifiedMidRegistration("nf2-owner");
    expect(company.verificationLevel).toBe("verified");
    const res = await call(saveStep, ONB, { method: "PATCH", jar: owner.jar, body: legalBank(company.version) });
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
    const body = await json(res);
    expect(body.completedSteps).toEqual(["company", "legal_bank"]);
    expect(body.bankAccount).toMatchObject({ last4: "0123" });
    // Held: the live profile does not carry the new legal values yet.
    expect(body.company.legal.registrationNumber).toBeUndefined();
    const vcase = await db.verificationCase.findFirstOrThrow({ where: { supplierId: company.id }, orderBy: { createdAt: "desc" } });
    expect(vcase).toMatchObject({ status: "in_review", levelRequested: "verified", assignedToId: null });
    expect(Object.keys(vcase.pendingChanges as Json).sort()).toEqual(["legal.registrationNumber", "legal.tradeLicense"]);
    const held = await db.auditLog.findFirstOrThrow({ where: { entityId: company.id, action: "supplier_company.legal_updated" } });
    expect(held.metadata).toMatchObject({ heldForReview: true, step: "legal_bank" });
    expect(await db.auditLog.count({ where: { entityId: vcase.id, action: "verification_case.reopened" } })).toBe(1);
    expect(
      await db.notification.count({ where: { userId: reviewer.id, type: "verification.case_reopened", data: { path: ["caseId"], equals: vcase.id } } }),
    ).toBe(1);

    // FF_PRODUCT_LIFECYCLE_EXT on (approved B-39, D-31): registration needs 4 factory photos (WF-033).
    await factoryPhotos(company.id, owner.id);
    const done = await call(completeOnboarding, `${ONB}/complete`, {
      method: "POST",
      jar: owner.jar,
      body: { acceptSupplierAgreement: true, acceptProhibitedItemsPolicy: true, acceptDataProcessing: true },
    });
    expect(done.status, JSON.stringify(await done.clone().json())).toBe(200);

    // Approving the re-review applies the held values and keeps the level.
    const ok = await call(approveCase, VC(vcase.id, "/approve").path, { jar: reviewer.jar, params: VC(vcase.id).params, body: { level: "verified" } });
    expect(ok.status).toBe(200);
    const after = await db.supplierCompany.findUniqueOrThrow({ where: { id: company.id } });
    expect(after).toMatchObject({ registrationNo: "C-777001", verificationLevel: "verified" });
  });

  it("unchanged legal values save without a re-review; a Manager is refused (403); another tenant's owner only changes their own company", async () => {
    const { owner, company } = await verifiedMidRegistration("nf2-same");
    const manager = await memberOf(company.id, "manager", "nf2-mgr");
    const same = { step: "legal_bank", version: company.version, data: { legal: {} } };
    expect((await call(saveStep, ONB, { method: "PATCH", jar: manager.jar, body: same })).status).toBe(403);
    const res = await call(saveStep, ONB, { method: "PATCH", jar: owner.jar, body: same });
    expect(res.status).toBe(200);
    expect((await json(res)).completedSteps).toEqual(["company", "legal_bank"]);
    expect((await db.verificationCase.findFirstOrThrow({ where: { supplierId: company.id }, orderBy: { createdAt: "desc" } })).status).toBe("not_started");

    // IDOR: another supplier's owner saving legal_bank writes only to their own company.
    const other = await verifiedMidRegistration("nf2-other");
    const before = await db.supplierCompany.findUniqueOrThrow({ where: { id: company.id } });
    expect((await call(saveStep, ONB, { method: "PATCH", jar: other.owner.jar, body: legalBank(other.company.version) })).status).toBe(200);
    const untouched = await db.supplierCompany.findUniqueOrThrow({ where: { id: company.id } });
    expect(untouched.version).toBe(before.version);
    expect(await db.auditLog.count({ where: { entityId: company.id, action: "supplier_company.legal_updated" } })).toBe(0);
  });
});

// ---- NF-3: product files the product no longer uses are released --------------------------------------------------

describe("NF-3: product file attachments follow the product's state", () => {
  async function approvedProduct() {
    const A = await verifiedSupplier();
    const body = await completeProductBody(A.owner.id, A.company.id, category.id);
    const created = await call(createProduct, "/api/v1/supplier/products", { jar: A.owner.jar, body });
    expect(created.status).toBe(201);
    const p = await json(created);
    expect((await call(submitProduct, `/api/v1/supplier/products/${p.id}/submit`, { jar: A.owner.jar, params: { productId: p.id } })).status).toBe(200);
    expect((await call(modApprove, `/api/v1/admin/moderation/products/${p.id}/approve`, { jar: moderator.jar, params: { productId: p.id }, body: {} })).status).toBe(200);
    const row = await db.product.findFirstOrThrow({ where: { publicId: p.id } });
    return { A, p, row };
  }
  const live = async (jar: Json, id: string) => json(await call(getProduct, `/api/v1/supplier/products/${id}`, { jar: jar as never, params: { productId: id } }));
  const patch = (jar: Json, id: string, body: Json) =>
    call(patchProduct, `/api/v1/supplier/products/${id}`, { method: "PATCH", jar: jar as never, params: { productId: id }, body });

  it("an approved revision that drops an image releases it (public route 404); the kept images stay attached", async () => {
    const { A, p, row } = await approvedProduct();
    const images = (await live(A.owner.jar, p.id)).images as Json[];
    expect(images.length).toBeGreaterThanOrEqual(3);
    const dropped = images[images.length - 1]!.uploadId as string;
    // The revision swaps the last image for a new one (PRD-05 still needs 3 images).
    const swapped = await productUpload(A.owner.id, A.company.id);
    const kept = [...images.slice(0, -1).map((i) => ({ uploadId: i.uploadId, alt: i.alt })), { uploadId: swapped.id, alt: "New angle" }];
    const edit = await patch(A.owner.jar, p.id, { version: row.version, images: kept });
    expect(edit.status).toBe(200);
    expect((await call(submitProduct, `/api/v1/supplier/products/${p.id}/submit`, { jar: A.owner.jar, params: { productId: p.id } })).status).toBe(200);
    // Until the decision the live product still uses (and attaches) the image.
    expect(await db.fileObject.findUniqueOrThrow({ where: { id: dropped } })).toMatchObject({ attachedType: "Product", attachedId: row.id });
    expect((await call(modApprove, `/api/v1/admin/moderation/products/${p.id}/approve`, { jar: moderator.jar, params: { productId: p.id }, body: {} })).status).toBe(200);

    expect(await db.fileObject.findUniqueOrThrow({ where: { id: dropped } })).toMatchObject({ attachedType: null, attachedId: null, status: "ready" });
    expect(await servedPublicly(dropped)).toBe(404);
    for (const k of kept) {
      expect(await db.fileObject.findUniqueOrThrow({ where: { id: k.uploadId as string } })).toMatchObject({ attachedType: "Product", attachedId: row.id });
    }
  });

  it("a draft edit that drops an image releases it; another supplier can't edit the product (404, nothing released)", async () => {
    const A = await verifiedSupplier();
    const B = await verifiedSupplier();
    const created = await call(createProduct, "/api/v1/supplier/products", { jar: A.owner.jar, body: await completeProductBody(A.owner.id, A.company.id, category.id) });
    const p = await json(created);
    const row = await db.product.findFirstOrThrow({ where: { publicId: p.id } });
    const images = p.images as Json[];
    const dropped = images[0]!.uploadId as string;
    const rest = images.slice(1).map((i) => ({ uploadId: i.uploadId, alt: i.alt }));

    expect((await patch(B.owner.jar, p.id, { version: row.version, images: rest })).status).toBe(404);
    expect(await db.fileObject.findUniqueOrThrow({ where: { id: dropped } })).toMatchObject({ attachedType: "Product", attachedId: row.id });

    expect((await patch(A.owner.jar, p.id, { version: row.version, images: rest })).status).toBe(200);
    expect(await db.fileObject.findUniqueOrThrow({ where: { id: dropped } })).toMatchObject({ attachedType: null, attachedId: null, status: "ready" });
  });

  it("archiving with an unsubmitted revision releases the revision's own files before deleting it", async () => {
    const { A, p, row } = await approvedProduct();
    const extra = await productUpload(A.owner.id, A.company.id);
    const images = ((await live(A.owner.jar, p.id)).images as Json[]).map((i) => ({ uploadId: i.uploadId, alt: i.alt }));
    expect((await patch(A.owner.jar, p.id, { version: row.version, images: [...images, { uploadId: extra.id, alt: "New angle" }] })).status).toBe(200);
    const rev = await db.productRevision.findFirstOrThrow({ where: { productId: row.id } });
    expect(await db.fileObject.findUniqueOrThrow({ where: { id: extra.id } })).toMatchObject({ attachedType: "ProductRevision", attachedId: rev.id });

    const archived = await call(archiveProduct, `/api/v1/supplier/products/${p.id}/archive`, { jar: A.owner.jar, params: { productId: p.id }, body: {} });
    expect(archived.status).toBe(200);
    expect(await db.productRevision.count({ where: { id: rev.id } })).toBe(0);
    expect(await db.fileObject.findUniqueOrThrow({ where: { id: extra.id } })).toMatchObject({ attachedType: null, attachedId: null, status: "ready" });
    expect(await db.fileObject.count({ where: { attachedType: "ProductRevision", attachedId: rev.id } })).toBe(0);
  });
});

// ---- NF-4 / NF-5: re-review notifications ----------------------------------------------------------------------------

describe("NF-4 / NF-5: re-review decisions tell the supplier about the legal changes and the level they keep", () => {
  async function approvedSupplier() {
    const { company, vcase } = await makeSupplierCompany({ caseStatus: "approved", verificationLevel: "verified" });
    await db.verificationCase.update({ where: { id: vcase.id }, data: { levelGranted: "verified", decidedAt: new Date(Date.now() - 86_400_000) } });
    await approveVerifiedSet(company.id, vcase.id);
    const owner = await memberOf(company.id, "owner", "nf45-owner");
    return { company, vcase, owner };
  }
  const rename = (jar: Json, version: number, legalName: string) =>
    call(patchCompany, COMPANY, { method: "PATCH", jar: jar as never, body: { version, legalName } });

  it("NF-4 flag off: rejecting a re-review sends the re-review wording, not 'Verification was not approved'", () =>
    // Off branch kept for production (approved flags stay off there, D-31).
    withFlag("FF_VERIFICATION_REREVIEW_RESTORE", false, async () => {
      const { company, vcase, owner } = await approvedSupplier();
      expect((await rename(owner.jar, company.version, "Rejected Rename Ltd (fictional)")).status).toBe(200);
      const r = await call(rejectCase, VC(vcase.id, "/reject").path, {
        jar: reviewer.jar,
        params: VC(vcase.id).params,
        body: { reasonCode: "name_mismatch", comment: "The new name does not match the licence." },
      });
      expect(r.status).toBe(200);
      expect((await db.verificationCase.findUniqueOrThrow({ where: { id: vcase.id } })).status).toBe("rejected");
      expect((await db.supplierCompany.findUniqueOrThrow({ where: { id: company.id } })).verificationLevel).toBe("verified");
      const n = await db.notification.findFirstOrThrow({ where: { userId: owner.id, type: "verification.re_review_rejected" } });
      expect(n.title).toBe("Your legal detail changes were not approved");
      expect(n.data).toMatchObject({ fields: ["legalName"] });
      expect(await db.notification.count({ where: { userId: owner.id, type: "verification.rejected" } })).toBe(0);
    }));

  it("NF-5: after an ASUP-05 upgrade the re-review is for the current level; approval keeps it and says so", async () => {
    const { company, vcase, owner } = await approvedSupplier();
    await makeDoc(company.id, "erc", { caseId: vcase.id });
    expect((await upgrade(company.publicId, "verified_exporter")).status).toBe(200);
    expect((await rename(owner.jar, await companyVersion(company.id), "Exporter Rename Ltd (fictional)")).status).toBe(200);
    const reopened = await db.verificationCase.findUniqueOrThrow({ where: { id: vcase.id } });
    expect(reopened).toMatchObject({ status: "in_review", levelRequested: "verified_exporter" });

    // A Moderator can't decide verification (403); the case is untouched.
    expect((await call(approveCase, VC(vcase.id, "/approve").path, { jar: moderator.jar, params: VC(vcase.id).params, body: { level: "verified_exporter" } })).status).toBe(403);
    const ok = await call(approveCase, VC(vcase.id, "/approve").path, { jar: reviewer.jar, params: VC(vcase.id).params, body: { level: "verified_exporter" } });
    expect(ok.status, JSON.stringify(await ok.clone().json())).toBe(200);
    expect(await db.supplierCompany.findUniqueOrThrow({ where: { id: company.id } })).toMatchObject({
      legalName: "Exporter Rename Ltd (fictional)",
      verificationLevel: "verified_exporter",
    });
    const n = await db.notification.findFirstOrThrow({ where: { userId: owner.id, type: "verification.approved" }, orderBy: { createdAt: "desc" } });
    expect(n.title).toBe("Your legal detail changes were approved");
    expect(n.body).toBe("Your legal details are updated. Your company stays Verified Exporter.");
    expect(n.data).toMatchObject({ level: "verified_exporter", reReview: true });
  });
});

// ---- NF-6: dashboard document tasks come from the server --------------------------------------------------------------

describe("NF-6 / UX-9: SUP-05 lists missing, expiring and expired required documents as tasks", () => {
  const tasks = async (jar: Json) => {
    const res = await call(dashboard, DASH, { jar: jar as never });
    expect(res.status).toBe(200);
    return (await json(res)).todos as Json[];
  };

  it("missing documents are a task in any case status; expiring and expired documents are tasks with the expiry as due date", async () => {
    const { company, vcase } = await makeSupplierCompany({ caseStatus: "in_review" });
    const owner = await memberOf(company.id, "owner", "nf6-owner");
    const viewer = await memberOf(company.id, "viewer", "nf6-viewer");
    const soon = new Date(Date.now() + 10 * 86_400_000);
    soon.setUTCHours(0, 0, 0, 0);
    const past = new Date(Date.now() - 3 * 86_400_000);
    past.setUTCHours(0, 0, 0, 0);
    await makeDoc(company.id, "trade_license", { caseId: vcase.id, expiresAt: soon });
    await makeDoc(company.id, "tin_bin", { caseId: vcase.id, expiresAt: past });
    await makeDoc(company.id, "ownership", { caseId: vcase.id, expiresAt: new Date(Date.now() + 365 * 86_400_000) });

    const t = await tasks(owner.jar);
    expect(t.find((x) => x.type === "verification_documents")).toMatchObject({
      label: "Provide 1 required verification document",
      link: "/supplier/verification",
      dueAt: null,
    });
    expect(t.find((x) => x.type === "verification_document_expiring")).toMatchObject({
      label: "Renew your Trade License",
      dueAt: soon.toISOString(),
    });
    expect(t.find((x) => x.type === "verification_document_expired")).toMatchObject({
      label: "Replace your expired TIN / BIN certificate",
      dueAt: past.toISOString(),
      priority: 1,
    });
    expect(t.filter((x) => x.type.startsWith("verification_document_"))).toHaveLength(2);
    // Every supplier role that can open the dashboard sees the same tasks.
    expect((await tasks(viewer.jar)).map((x) => x.type)).toEqual(t.map((x) => x.type));

    // IDOR: another supplier's dashboard never lists this company's documents.
    const other = await verifiedSupplier();
    await approveVerifiedSet(other.company.id);
    const theirs = await tasks(other.owner.jar);
    expect(theirs.some((x) => x.type.startsWith("verification_document"))).toBe(false);
    // Without a supplier membership there is no dashboard (403); without a session 401.
    expect((await call(dashboard, DASH, { jar: (await createBuyer("nf6-buyer")).jar })).status).toBe(403);
    expect((await call(dashboard, DASH)).status).toBe(401);
  });
});
