// VER-01..05: supplier verification center (WF-034, WF-087, WF-032). Real route handlers, real database.
import { randomUUID } from "node:crypto";
import { requiredDocumentKinds, type VerificationLevelValue } from "@tenzen/shared";
import { afterAll, describe, expect, it } from "vitest";
import { GET as getVerification } from "../../apps/web/src/app/api/v1/supplier/verification/route";
import { POST as addDoc } from "../../apps/web/src/app/api/v1/supplier/verification/documents/route";
import { DELETE as deleteDoc, PUT as replaceDoc } from "../../apps/web/src/app/api/v1/supplier/verification/documents/[documentId]/route";
import { POST as submit } from "../../apps/web/src/app/api/v1/supplier/verification/submit/route";
import { PATCH as patchCompany } from "../../apps/web/src/app/api/v1/supplier/company/route";
import { call, createBuyer, db, json } from "./_helpers";
import { makeSupplierCompany, memberOf } from "./_supplier";
import { makeDoc, pdfUpload, staff, withFlag } from "./_verification";

afterAll(async () => db.$disconnect());

const V = "/api/v1/supplier/verification";
const DOCS = `${V}/documents`;
const doc = (id: string) => ({ path: `${DOCS}/${id}`, params: { documentId: id } });

/** BR-VER-19 (B-49 (a), approved D-31): Submit needs every document the requested level requires, uploaded. */
async function uploadRequired(companyId: string, level: VerificationLevelValue, caseId?: string) {
  for (const kind of requiredDocumentKinds(level)) await makeDoc(companyId, kind, { status: "pending_review", caseId: caseId ?? null });
}

async function supplierWith(role: "owner" | "manager" = "owner", caseStatus?: "not_started" | "submitted" | "in_review" | "approved" | "rejected") {
  const { company, vcase } = await makeSupplierCompany({ caseStatus });
  const m = await memberOf(company.id, role);
  return { company, vcase, m };
}

describe("VER-01 verification center", () => {
  it("every supplier role reads its own case, BR-VER-03 checklist and documents; other tenants' documents never show", async () => {
    const { company, vcase } = await makeSupplierCompany();
    const other = await makeSupplierCompany();
    await makeDoc(company.id, "trade_license", { status: "pending_review", caseId: vcase.id });
    await makeDoc(other.company.id, "tin_bin", { status: "pending_review" });
    for (const role of ["owner", "manager", "sales", "logistics", "finance", "viewer"] as const) {
      const m = await memberOf(company.id, role);
      const res = await call(getVerification, V, { jar: m.jar });
      expect(res.status, role).toBe(200);
      const body = await json(res);
      expect(body).toMatchObject({ caseId: vcase.id, status: "not_started", currentLevel: "unverified", levelRequested: "verified" });
      expect(body.checklist.map((c: { kind: string }) => c.kind)).toEqual(["trade_license", "tin_bin", "ownership", "factory_evidence", "irc", "certification"]);
      expect(body.checklist[0]).toMatchObject({ kind: "trade_license", requiredFor: "verified", status: "pending_review" });
      expect(body.checklist[4]).toMatchObject({ kind: "irc", requiredFor: "optional", status: "not_uploaded", documentId: null });
      expect(body.documents.map((d: { kind: string }) => d.kind)).toEqual(["trade_license"]);
    }
  });

  it("401 without a session; 403 for a buyer and for staff without a supplier membership", async () => {
    expect((await call(getVerification, V)).status).toBe(401);
    const buyer = await createBuyer("verbuyer");
    expect((await call(getVerification, V, { jar: buyer.jar })).status).toBe(403);
    const s = await staff("verification");
    expect((await call(getVerification, V, { jar: s.jar })).status).toBe(403);
  });
});

describe("VER-02 add a verification document", () => {
  it("a Manager attaches an upload: 201 pending_review, file attached, audit row", async () => {
    const { company, vcase, m } = await supplierWith("manager");
    const f = await pdfUpload(m.id, company.id);
    const res = await call(addDoc, DOCS, {
      jar: m.jar,
      body: { kind: "ownership", uploadId: f.id, number: "OWN-1", issuedAt: "2025-01-10", expiresAt: "2030-01-10", note: "Deed" },
    });
    expect(res.status).toBe(201);
    const body = await json(res);
    expect(body).toMatchObject({ kind: "ownership", uploadId: f.id, status: "pending_review", number: "OWN-1", expiresAt: "2030-01-10", supplierNote: "Deed" });
    expect(body.contentUrl).toBe(`/api/v1/uploads/${f.id}/content`);
    const row = await db.document.findUniqueOrThrow({ where: { id: body.id } });
    expect(row.verificationCaseId).toBe(vcase.id);
    expect(await db.fileObject.findUniqueOrThrow({ where: { id: f.id } })).toMatchObject({ status: "attached", attachedType: "Document", attachedId: body.id });
    const a = await db.auditLog.findFirstOrThrow({ where: { entityId: body.id, action: "verification_document.uploaded" } });
    expect(a.actorRole).toBe("supplier:manager");
  });

  it("updates the legal block's not_uploaded licence row instead of inserting a second one (T1-09 carry-over)", async () => {
    const { company, m } = await supplierWith("owner");
    const p = await call(patchCompany, "/api/v1/supplier/company", {
      method: "PATCH",
      jar: m.jar,
      body: { version: 1, legal: { tradeLicense: { number: "TRAD/DSCC/2026/1", issuingAuthority: "DSCC", expiresAt: "2031-06-30" } } },
    });
    expect(p.status).toBe(200);
    const placeholder = await db.document.findFirstOrThrow({ where: { ownerId: company.id, kind: "trade_license", deletedAt: null } });
    expect(placeholder.status).toBe("not_uploaded");
    const f = await pdfUpload(m.id, company.id);
    const res = await call(addDoc, DOCS, { jar: m.jar, body: { kind: "trade_license", uploadId: f.id } });
    expect(res.status).toBe(201);
    const body = await json(res);
    expect(body.id).toBe(placeholder.id);
    expect(body).toMatchObject({ status: "pending_review", number: "TRAD/DSCC/2026/1", issuer: "DSCC", expiresAt: "2031-06-30" });
    expect(await db.document.count({ where: { ownerId: company.id, kind: "trade_license", deletedAt: null } })).toBe(1);
    const a = await db.auditLog.findFirstOrThrow({ where: { entityId: placeholder.id, action: "verification_document.uploaded" } });
    expect(a.before).toMatchObject({ status: "not_uploaded" });
    expect(a.after).toMatchObject({ status: "pending_review" });
  });

  it("422 for a non-verification kind, an expired date, a missing field and another tenant's upload", async () => {
    const { company, m } = await supplierWith("owner");
    const f = await pdfUpload(m.id, company.id);
    expect((await call(addDoc, DOCS, { jar: m.jar, body: { kind: "pi", uploadId: f.id } })).status).toBe(422);
    expect((await call(addDoc, DOCS, { jar: m.jar, body: { kind: "erc", uploadId: f.id, expiresAt: "2020-01-01" } })).status).toBe(422);
    expect((await call(addDoc, DOCS, { jar: m.jar, body: { kind: "erc" } })).status).toBe(422);
    const other = await supplierWith("owner");
    const foreign = await pdfUpload(other.m.id, other.company.id);
    const res = await call(addDoc, DOCS, { jar: m.jar, body: { kind: "erc", uploadId: foreign.id } });
    expect(res.status).toBe(422);
    expect((await json(res)).error.details.issues[0]).toMatchObject({ path: "uploadId", code: "invalid_upload" });
    expect(await db.document.count({ where: { ownerId: company.id } })).toBe(0);
  });

  it("409 when the upload is already attached, or the case is in review and the kind is present", async () => {
    const { company, vcase, m } = await supplierWith("owner");
    const f = await pdfUpload(m.id, company.id);
    expect((await call(addDoc, DOCS, { jar: m.jar, body: { kind: "tin_bin", uploadId: f.id } })).status).toBe(201);
    const again = await call(addDoc, DOCS, { jar: m.jar, body: { kind: "ownership", uploadId: f.id } });
    expect(again.status).toBe(409);
    expect((await json(again)).error.details.reason).toBe("upload_in_use");
    await db.verificationCase.update({ where: { id: vcase.id }, data: { status: "in_review" } });
    const f2 = await pdfUpload(m.id, company.id);
    const present = await call(addDoc, DOCS, { jar: m.jar, body: { kind: "tin_bin", uploadId: f2.id } });
    expect(present.status).toBe(409);
    expect((await json(present)).error.details.reason).toBe("kind_present");
  });

  it("401 without a session; 403 for Sales and Viewer", async () => {
    const { company } = await makeSupplierCompany();
    expect((await call(addDoc, DOCS, { body: { kind: "erc", uploadId: randomUUID() } })).status).toBe(401);
    for (const role of ["sales", "viewer"] as const) {
      const m = await memberOf(company.id, role);
      const f = await pdfUpload(m.id, company.id);
      expect((await call(addDoc, DOCS, { jar: m.jar, body: { kind: "erc", uploadId: f.id } })).status, role).toBe(403);
    }
  });
});

describe("VER-03 replace a document", () => {
  it("a rejected document returns to pending_review with the new file; the old file is detached; audited as replaced", async () => {
    const { company, m } = await supplierWith("manager");
    const d = await makeDoc(company.id, "tin_bin", { status: "rejected" });
    await db.document.update({ where: { id: d.id }, data: { rejectReasonCode: "illegible", comment: "Blurry" } });
    const f = await pdfUpload(m.id, company.id);
    const res = await call(replaceDoc, doc(d.id).path, { method: "PUT", jar: m.jar, params: doc(d.id).params, body: { uploadId: f.id, note: "Sharper scan" } });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body).toMatchObject({ id: d.id, uploadId: f.id, status: "pending_review", rejectReasonCode: null, adminComment: null, supplierNote: "Sharper scan" });
    expect((await db.fileObject.findUniqueOrThrow({ where: { id: d.fileObjectId! } })).attachedId).toBeNull();
    const a = await db.auditLog.findFirstOrThrow({ where: { entityId: d.id, action: "verification_document.replaced" } });
    expect(a.before).toMatchObject({ status: "rejected" });
  });

  it("409 for an approved document; 404 for another tenant's document and a malformed id; 422 without uploadId", async () => {
    const { company, m } = await supplierWith("owner");
    const approved = await makeDoc(company.id, "ownership");
    const f = await pdfUpload(m.id, company.id);
    const res = await call(replaceDoc, doc(approved.id).path, { method: "PUT", jar: m.jar, params: doc(approved.id).params, body: { uploadId: f.id } });
    expect(res.status).toBe(409);
    expect((await json(res)).error.details).toMatchObject({ reason: "invalid_state_transition", currentStatus: "approved" });
    const other = await makeSupplierCompany();
    const foreign = await makeDoc(other.company.id, "ownership", { status: "rejected" });
    expect((await call(replaceDoc, doc(foreign.id).path, { method: "PUT", jar: m.jar, params: doc(foreign.id).params, body: { uploadId: f.id } })).status).toBe(404);
    expect((await db.document.findUniqueOrThrow({ where: { id: foreign.id } })).status).toBe("rejected");
    expect((await call(replaceDoc, `${DOCS}/x`, { method: "PUT", jar: m.jar, params: { documentId: "x" }, body: { uploadId: f.id } })).status).toBe(404);
    expect((await call(replaceDoc, doc(approved.id).path, { method: "PUT", jar: m.jar, params: doc(approved.id).params, body: {} })).status).toBe(422);
  });
});

describe("VER-04 remove a document", () => {
  it("removes a pending document (204, audited); a licence keeps its typed number on a fresh not_uploaded row", async () => {
    const { company, m } = await supplierWith("owner");
    const d = await makeDoc(company.id, "erc", { status: "pending_review" });
    await db.document.update({ where: { id: d.id }, data: { number: "ERC-9" } });
    const res = await call(deleteDoc, doc(d.id).path, { method: "DELETE", jar: m.jar, params: doc(d.id).params });
    expect(res.status).toBe(204);
    expect((await db.document.findUniqueOrThrow({ where: { id: d.id } })).deletedAt).not.toBeNull();
    const placeholder = await db.document.findFirstOrThrow({ where: { ownerId: company.id, kind: "erc", deletedAt: null } });
    expect(placeholder).toMatchObject({ status: "not_uploaded", number: "ERC-9", fileObjectId: null });
    expect(await db.auditLog.count({ where: { entityId: d.id, action: "verification_document.deleted" } })).toBe(1);
  });

  it("409 for an approved document and while the case is in review; 404 other tenant; 403 Sales", async () => {
    const { company, vcase, m } = await supplierWith("owner");
    const approved = await makeDoc(company.id, "ownership");
    expect((await call(deleteDoc, doc(approved.id).path, { method: "DELETE", jar: m.jar, params: doc(approved.id).params })).status).toBe(409);
    const pending = await makeDoc(company.id, "tin_bin", { status: "pending_review" });
    await db.verificationCase.update({ where: { id: vcase.id }, data: { status: "submitted" } });
    const r = await call(deleteDoc, doc(pending.id).path, { method: "DELETE", jar: m.jar, params: doc(pending.id).params });
    expect(r.status).toBe(409);
    expect((await json(r)).error.details.reason).toBe("case_in_review");
    const other = await makeSupplierCompany();
    const foreign = await makeDoc(other.company.id, "tin_bin", { status: "pending_review" });
    expect((await call(deleteDoc, doc(foreign.id).path, { method: "DELETE", jar: m.jar, params: doc(foreign.id).params })).status).toBe(404);
    const sales = await memberOf(company.id, "sales");
    expect((await call(deleteDoc, doc(pending.id).path, { method: "DELETE", jar: sales.jar, params: doc(pending.id).params })).status).toBe(403);
  });
});

describe("VER-05 submit / resubmit", () => {
  it("the Owner submits (not_started → submitted, audited, Verification notified); a second submit is 409", async () => {
    const reviewer = await staff("verification");
    const { company, vcase, m } = await supplierWith("owner");
    const other = await makeSupplierCompany();
    await uploadRequired(company.id, "verified_exporter", vcase.id);
    const res = await call(submit, `${V}/submit`, { jar: m.jar, body: { levelRequested: "verified_exporter" } });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body).toMatchObject({ caseId: vcase.id, status: "submitted", levelRequested: "verified_exporter" });
    expect(body.checklist.map((c: { kind: string }) => c.kind)).toContain("erc");
    expect(body.timeline.at(-1)).toMatchObject({ type: "submitted" });
    expect(await db.auditLog.count({ where: { entityId: vcase.id, action: "verification_case.submitted" } })).toBe(1);
    expect(await db.notification.count({ where: { userId: reviewer.id, type: "verification.case_submitted" } })).toBe(1);
    expect((await db.verificationCase.findUniqueOrThrow({ where: { id: other.vcase.id } })).status).toBe("not_started");
    const again = await call(submit, `${V}/submit`, { jar: m.jar, body: { levelRequested: "verified" } });
    expect(again.status).toBe(409);
    expect((await json(again)).error.details).toMatchObject({ reason: "invalid_state_transition", currentStatus: "submitted" });
    expect(company.id).toBeTruthy();
  });

  it("only the Owner may submit (403 Manager); 401 anonymous; 422 bad level", async () => {
    const { company, m } = await supplierWith("owner");
    const manager = await memberOf(company.id, "manager");
    expect((await call(submit, `${V}/submit`, { jar: manager.jar, body: { levelRequested: "verified" } })).status).toBe(403);
    expect((await call(submit, `${V}/submit`, { body: { levelRequested: "verified" } })).status).toBe(401);
    expect((await call(submit, `${V}/submit`, { jar: m.jar, body: { levelRequested: "unverified" } })).status).toBe(422);
  });

  it("info_requested → resubmitted with a note; the level can't change on a resubmission (422)", async () => {
    const { company, vcase, m } = await supplierWith("owner");
    await uploadRequired(company.id, "verified", vcase.id);
    await db.verificationCase.update({ where: { id: vcase.id }, data: { status: "info_requested", infoRequestedAt: new Date(), infoRequestMessage: "Clearer TIN" } });
    expect((await call(submit, `${V}/submit`, { jar: m.jar, body: { levelRequested: "audited" } })).status).toBe(422);
    const res = await call(submit, `${V}/submit`, { jar: m.jar, body: { levelRequested: "verified", note: "New TIN uploaded" } });
    expect(res.status).toBe(200);
    const row = await db.verificationCase.findUniqueOrThrow({ where: { id: vcase.id } });
    expect(row).toMatchObject({ status: "resubmitted", resubmissionNote: "New TIN uploaded" });
    expect(await db.auditLog.count({ where: { entityId: vcase.id, action: "verification_case.resubmitted" } })).toBe(1);
  });

  it("FF_VERIFICATION_NEW_CASE off: submitting after a decision is 409; on: a new case is opened and submitted", async () => {
    const { company, vcase, m } = await supplierWith("owner", "rejected");
    await uploadRequired(company.id, "verified");
    // The off branch is what production keeps (approved flags stay off there, D-31): a rejected case is final.
    await withFlag("FF_VERIFICATION_NEW_CASE", false, async () => {
      const off = await call(submit, `${V}/submit`, { jar: m.jar, body: { levelRequested: "verified" } });
      expect(off.status).toBe(409);
      expect((await json(off)).error.details.currentStatus).toBe("rejected");
    });
    // On (the default outside production since D-31): a new case is opened and submitted.
    await withFlag("FF_VERIFICATION_NEW_CASE", true, async () => {
      const on = await call(submit, `${V}/submit`, { jar: m.jar, body: { levelRequested: "verified" } });
      expect(on.status).toBe(200);
      const body = await json(on);
      expect(body.caseId).not.toBe(vcase.id);
      expect(body.status).toBe("submitted");
      expect(await db.verificationCase.count({ where: { supplierId: company.id } })).toBe(2);
      expect(await db.auditLog.count({ where: { entityId: body.caseId, action: { in: ["verification_case.created", "verification_case.submitted"] } } })).toBe(2);
    });
  });

  it("FF_VERIFICATION_SUBMIT_CHECK off: submit with no documents; on: 422 listing the missing kinds", async () => {
    const a = await supplierWith("owner");
    // The off branch is what production keeps (approved flags stay off there, D-31): Submit is unrestricted.
    await withFlag("FF_VERIFICATION_SUBMIT_CHECK", false, async () => {
      expect((await call(submit, `${V}/submit`, { jar: a.m.jar, body: { levelRequested: "verified" } })).status).toBe(200);
    });
    const b = await supplierWith("owner");
    await makeDoc(b.company.id, "trade_license", { status: "pending_review" });
    await withFlag("FF_VERIFICATION_SUBMIT_CHECK", true, async () => {
      const res = await call(submit, `${V}/submit`, { jar: b.m.jar, body: { levelRequested: "verified" } });
      expect(res.status).toBe(422);
      expect((await json(res)).error.details.issues.map((i: { path: string }) => i.path)).toEqual([
        "documents.tin_bin",
        "documents.ownership",
        "documents.factory_evidence",
      ]);
    });
    expect((await db.verificationCase.findUniqueOrThrow({ where: { id: b.vcase.id } })).status).toBe("not_started");
  });
});
