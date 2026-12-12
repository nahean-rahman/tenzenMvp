// VCASE-01..14: verification console (WF-085, WF-062, WF-086, WF-088). Staff need TOTP in the session; the
// cross-tenant console's ownership rule is "case / document exists and the document belongs to the case's supplier".
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as dashboard } from "../../apps/web/src/app/api/v1/admin/verification/dashboard/route";
import { GET as listCases } from "../../apps/web/src/app/api/v1/admin/verification/cases/route";
import { GET as getCase } from "../../apps/web/src/app/api/v1/admin/verification/cases/[caseId]/route";
import { POST as assign } from "../../apps/web/src/app/api/v1/admin/verification/cases/[caseId]/assign/route";
import { POST as decide } from "../../apps/web/src/app/api/v1/admin/verification/cases/[caseId]/documents/[documentId]/decision/route";
import { POST as requestInfo } from "../../apps/web/src/app/api/v1/admin/verification/cases/[caseId]/request-info/route";
import { POST as approve } from "../../apps/web/src/app/api/v1/admin/verification/cases/[caseId]/approve/route";
import { POST as reject } from "../../apps/web/src/app/api/v1/admin/verification/cases/[caseId]/reject/route";
import { POST as escalate } from "../../apps/web/src/app/api/v1/admin/verification/cases/[caseId]/escalate/route";
import { POST as addNote } from "../../apps/web/src/app/api/v1/admin/verification/cases/[caseId]/notes/route";
import { PUT as dataMatch } from "../../apps/web/src/app/api/v1/admin/verification/cases/[caseId]/data-match/route";
import { GET as history } from "../../apps/web/src/app/api/v1/admin/verification/cases/[caseId]/history/route";
import { GET as expiring } from "../../apps/web/src/app/api/v1/admin/verification/documents/route";
import { GET as auditTrail } from "../../apps/web/src/app/api/v1/admin/verification/audit/route";
import { GET as auditExport } from "../../apps/web/src/app/api/v1/admin/verification/audit/export/route";
import { GET as uploadContent } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/content/route";
import { PATCH as patchCompany } from "../../apps/web/src/app/api/v1/supplier/company/route";
import { call, createSupplier, db, json, type Jar } from "./_helpers";
import { makeSupplierCompany, memberOf } from "./_supplier";
import { approveVerifiedSet, makeDoc, staff, staffWithout2fa, withFlag } from "./_verification";

afterAll(async () => db.$disconnect());

const BASE = "/api/v1/admin/verification";
const C = (id: string, tail = "") => ({ path: `${BASE}/cases/${id}${tail}`, params: { caseId: id } });
let reviewer: Awaited<ReturnType<typeof staff>>;
let sa: Awaited<ReturnType<typeof staff>>;
let moderator: Awaited<ReturnType<typeof staff>>;
let finance: Awaited<ReturnType<typeof staff>>;

beforeAll(async () => {
  [reviewer, sa, moderator, finance] = await Promise.all([
    staff("verification", "Rita Reviewer"),
    staff("super_admin", "Sam Admin"),
    staff("moderator"),
    staff("finance"),
  ]);
});

async function caseIn(status: "submitted" | "in_review" | "info_requested" | "escalated" | "approved" | "rejected" | "not_started", level = "verified") {
  const { company, vcase } = await makeSupplierCompany({ caseStatus: status === "escalated" || status === "info_requested" ? "in_review" : status });
  await db.verificationCase.update({
    where: { id: vcase.id },
    data: { status, levelRequested: level as never, submittedAt: status === "not_started" ? null : new Date(Date.now() - 5 * 3_600_000) },
  });
  const owner = await memberOf(company.id, "owner");
  return { company, vcase, owner };
}

const post = (h: typeof assign, id: string, tail: string, jar: Jar, body: unknown) => call(h, C(id, tail).path, { jar, params: C(id).params, body });

describe("authorization for the whole console", () => {
  it("401 anonymous; 403 suppliers, Finance (no admin.verification.view) and staff without 2FA; Moderator may view", async () => {
    expect((await call(dashboard, `${BASE}/dashboard`)).status).toBe(401);
    const sup = await createSupplier("vc-sup");
    expect((await call(dashboard, `${BASE}/dashboard`, { jar: sup.jar })).status).toBe(403);
    expect((await call(dashboard, `${BASE}/dashboard`, { jar: finance.jar })).status).toBe(403);
    const no2fa = await staffWithout2fa("verification");
    const r = await call(dashboard, `${BASE}/dashboard`, { jar: no2fa.jar });
    expect(r.status).toBe(403);
    expect((await json(r)).error.details.reason).toBe("two_factor_required");
    expect((await call(dashboard, `${BASE}/dashboard`, { jar: moderator.jar })).status).toBe(200);
  });
});

describe("VCASE-01 dashboard", () => {
  it("counts cases by queue and the caller's open assignments", async () => {
    const { vcase } = await caseIn("submitted");
    await db.verificationCase.update({ where: { id: vcase.id }, data: { assignedToId: reviewer.id } });
    const body = await json(await call(dashboard, `${BASE}/dashboard`, { jar: reviewer.jar }));
    expect(body.counts.new).toBeGreaterThanOrEqual(1);
    expect(body.myAssigned).toBeGreaterThanOrEqual(1);
    expect(body.oldestOpenAgeHours).toBeGreaterThanOrEqual(5);
    expect(Object.keys(body.counts).sort()).toEqual(["completed30d", "escalated", "expiringDocs", "inReview", "infoRequested", "new"]);
  });
});

describe("VCASE-02 queue", () => {
  it("filters by tab, assignee and supplier search; pages with a cursor; 422 for a bad tab", async () => {
    const a = await caseIn("submitted");
    const b = await caseIn("submitted");
    await db.verificationCase.update({ where: { id: b.vcase.id }, data: { assignedToId: reviewer.id } });
    const all = await json(await call(listCases, `${BASE}/cases?tab=new&limit=100`, { jar: moderator.jar }));
    expect(all.items.map((i: { id: string }) => i.id)).toEqual(expect.arrayContaining([a.vcase.id, b.vcase.id]));
    expect(all.items.find((i: { id: string }) => i.id === a.vcase.id)).toMatchObject({ status: "submitted", supplier: { id: a.company.publicId }, docsCount: 0 });
    const mine = await json(await call(listCases, `${BASE}/cases?assignee=me&limit=100`, { jar: reviewer.jar }));
    expect(mine.items.map((i: { id: string }) => i.id)).toContain(b.vcase.id);
    expect(mine.items.map((i: { id: string }) => i.id)).not.toContain(a.vcase.id);
    const q = await json(await call(listCases, `${BASE}/cases?q=${a.company.publicId}`, { jar: reviewer.jar }));
    expect(q.items.map((i: { id: string }) => i.id)).toEqual([a.vcase.id]);
    const p1 = await json(await call(listCases, `${BASE}/cases?tab=new&limit=1`, { jar: reviewer.jar }));
    expect(p1.items).toHaveLength(1);
    const p2 = await json(await call(listCases, `${BASE}/cases?tab=new&limit=1&cursor=${p1.nextCursor}`, { jar: reviewer.jar }));
    expect(p2.items[0].id).not.toBe(p1.items[0].id);
    expect((await call(listCases, `${BASE}/cases?tab=nope`, { jar: reviewer.jar })).status).toBe(422);
    expect((await call(listCases, `${BASE}/cases?cursor=bogus`, { jar: reviewer.jar })).status).toBe(422);
  });
});

describe("VCASE-03 case detail", () => {
  it("returns supplier, checklist, documents, notes and allowedActions by role; 404 unknown or malformed id", async () => {
    const { company, vcase } = await caseIn("in_review");
    await makeDoc(company.id, "trade_license", { status: "pending_review", caseId: vcase.id });
    const res = await call(getCase, C(vcase.id).path, { jar: reviewer.jar, params: C(vcase.id).params });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body).toMatchObject({ id: vcase.id, status: "in_review", supplier: { id: company.publicId }, notes: [] });
    expect(body.documents).toHaveLength(1);
    expect(body.allowedActions).toEqual(["assign", "approve", "reject", "request_info", "escalate", "data_match", "note"]);
    expect(body.dataMatch).toEqual({});
    expect(body.supplier.bankAccount).toBeNull();
    expect((await json(await call(getCase, C(vcase.id).path, { jar: moderator.jar, params: C(vcase.id).params }))).allowedActions).toEqual([]);
    const missing = randomUUID();
    expect((await call(getCase, C(missing).path, { jar: reviewer.jar, params: C(missing).params })).status).toBe(404);
    expect((await call(getCase, `${BASE}/cases/x`, { jar: reviewer.jar, params: { caseId: "x" } })).status).toBe(404);
  });
});

describe("VCASE-04 assign", () => {
  it("submitted → in_review on assignment (audited, assignee notified); reassigning keeps the status", async () => {
    const { vcase } = await caseIn("submitted");
    const res = await post(assign, vcase.id, "/assign", sa.jar, { assigneeUserId: reviewer.id });
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ status: "in_review", assignee: { id: reviewer.id, name: "Rita Reviewer" } });
    expect(await db.auditLog.count({ where: { entityId: vcase.id, action: "verification_case.assigned" } })).toBe(1);
    expect(await db.notification.count({ where: { userId: reviewer.id, type: "verification.case_assigned", data: { path: ["caseId"], equals: vcase.id } } })).toBe(1);
    const again = await post(assign, vcase.id, "/assign", reviewer.jar, { assigneeUserId: sa.id });
    expect(await json(again)).toMatchObject({ status: "in_review", assignee: { id: sa.id } });
  });

  it("422 when the assignee is not Super Admin / Verification; 409 on a decided case; 403 Moderator; 404 unknown", async () => {
    const { vcase } = await caseIn("submitted");
    expect((await post(assign, vcase.id, "/assign", reviewer.jar, { assigneeUserId: moderator.id })).status).toBe(422);
    const done = await caseIn("approved");
    const r = await post(assign, done.vcase.id, "/assign", reviewer.jar, { assigneeUserId: reviewer.id });
    expect(r.status).toBe(409);
    expect((await json(r)).error.details).toMatchObject({ reason: "invalid_state_transition", currentStatus: "approved" });
    expect((await post(assign, vcase.id, "/assign", moderator.jar, { assigneeUserId: reviewer.id })).status).toBe(403);
    expect((await post(assign, randomUUID(), "/assign", reviewer.jar, { assigneeUserId: reviewer.id })).status).toBe(404);
    expect((await db.verificationCase.findUniqueOrThrow({ where: { id: vcase.id } })).status).toBe("submitted");
  });
});

describe("VCASE-05 document decision", () => {
  it("approves / rejects (reason code) / requests info on the case supplier's documents", async () => {
    const { company, vcase } = await caseIn("in_review");
    const d1 = await makeDoc(company.id, "trade_license", { status: "pending_review" });
    const d2 = await makeDoc(company.id, "tin_bin", { status: "pending_review" });
    const path = (d: string) => ({ path: `${BASE}/cases/${vcase.id}/documents/${d}/decision`, params: { caseId: vcase.id, documentId: d } });
    const ok = await call(decide, path(d1.id).path, { jar: reviewer.jar, params: path(d1.id).params, body: { decision: "approve" } });
    expect(ok.status).toBe(200);
    expect(await json(ok)).toMatchObject({ id: d1.id, status: "approved" });
    expect((await call(decide, path(d2.id).path, { jar: reviewer.jar, params: path(d2.id).params, body: { decision: "reject" } })).status).toBe(422);
    const rej = await call(decide, path(d2.id).path, { jar: reviewer.jar, params: path(d2.id).params, body: { decision: "reject", reasonCode: "illegible" } });
    expect(await json(rej)).toMatchObject({ status: "rejected", rejectReasonCode: "illegible" });
    expect(await db.auditLog.count({ where: { entityId: d2.id, action: "verification_document.rejected" } })).toBe(1);
    // already decided → 409 from the document machine
    const twice = await call(decide, path(d1.id).path, { jar: reviewer.jar, params: path(d1.id).params, body: { decision: "approve" } });
    expect(twice.status).toBe(409);
  });

  it("404 for a document of another supplier; 409 while the case is not in review; 403 Moderator", async () => {
    const { company, vcase } = await caseIn("in_review");
    const other = await makeSupplierCompany();
    const foreign = await makeDoc(other.company.id, "trade_license", { status: "pending_review" });
    const p = { path: `${BASE}/cases/${vcase.id}/documents/${foreign.id}/decision`, params: { caseId: vcase.id, documentId: foreign.id } };
    expect((await call(decide, p.path, { jar: reviewer.jar, params: p.params, body: { decision: "approve" } })).status).toBe(404);
    expect((await db.document.findUniqueOrThrow({ where: { id: foreign.id } })).status).toBe("pending_review");
    const sub = await caseIn("submitted");
    const d = await makeDoc(sub.company.id, "tin_bin", { status: "pending_review" });
    const q = { path: `${BASE}/cases/${sub.vcase.id}/documents/${d.id}/decision`, params: { caseId: sub.vcase.id, documentId: d.id } };
    expect((await call(decide, q.path, { jar: reviewer.jar, params: q.params, body: { decision: "approve" } })).status).toBe(409);
    const own = await makeDoc(company.id, "ownership", { status: "pending_review" });
    const r = { path: `${BASE}/cases/${vcase.id}/documents/${own.id}/decision`, params: { caseId: vcase.id, documentId: own.id } };
    expect((await call(decide, r.path, { jar: moderator.jar, params: r.params, body: { decision: "approve" } })).status).toBe(403);
  });
});

describe("VCASE-06 request info", () => {
  it("in_review → info_requested; named pending documents follow; the supplier is notified in-app and by e-mail", async () => {
    const { company, vcase, owner } = await caseIn("in_review");
    const d = await makeDoc(company.id, "tin_bin", { status: "pending_review" });
    const res = await post(requestInfo, vcase.id, "/request-info", reviewer.jar, { message: "Upload a clearer TIN certificate.", documentKinds: ["tin_bin"] });
    expect(res.status).toBe(200);
    expect((await json(res)).status).toBe("info_requested");
    expect((await db.document.findUniqueOrThrow({ where: { id: d.id } })).status).toBe("info_requested");
    expect(await db.notification.count({ where: { userId: owner.id, type: "verification.info_requested" } })).toBe(1);
    expect(await db.emailOutbox.count({ where: { toEmail: owner.email, subject: "Verification needs more information" } })).toBe(1);
    const view = await db.verificationCase.findUniqueOrThrow({ where: { id: vcase.id } });
    expect(view.infoRequestMessage).toBe("Upload a clearer TIN certificate.");
  });

  it("409 from submitted; 422 for a too-short message", async () => {
    const { vcase } = await caseIn("submitted");
    expect((await post(requestInfo, vcase.id, "/request-info", reviewer.jar, { message: "Need more." })).status).toBe(409);
    expect((await post(requestInfo, vcase.id, "/request-info", reviewer.jar, { message: "x" })).status).toBe(422);
  });
});

describe("VCASE-07 approve", () => {
  it("BR-VER-04: 409 requirements_not_met with missingKinds; then approved, company Verified + active, supplier notified", async () => {
    const { company, vcase, owner } = await caseIn("in_review");
    await makeDoc(company.id, "trade_license");
    const blocked = await post(approve, vcase.id, "/approve", reviewer.jar, { level: "verified" });
    expect(blocked.status).toBe(409);
    expect((await json(blocked)).error.details).toMatchObject({ reason: "requirements_not_met", missingKinds: ["tin_bin", "ownership", "factory_evidence"] });
    await approveVerifiedSet(company.id, vcase.id);
    const res = await post(approve, vcase.id, "/approve", reviewer.jar, { level: "verified", note: "All documents match." });
    expect(res.status).toBe(200);
    expect((await json(res)).status).toBe("approved");
    const co = await db.supplierCompany.findUniqueOrThrow({ where: { id: company.id } });
    expect(co).toMatchObject({ verificationLevel: "verified", status: "active" });
    expect(await db.auditLog.count({ where: { entityId: vcase.id, action: "verification_case.approved" } })).toBe(1);
    const lv = await db.auditLog.findFirstOrThrow({ where: { entityId: company.id, action: "supplier_company.level_changed" } });
    expect(lv.before).toMatchObject({ status: "pending", verificationLevel: "unverified" });
    expect(lv.after).toMatchObject({ status: "active", verificationLevel: "verified" });
    expect(await db.notification.count({ where: { userId: owner.id, type: "verification.approved" } })).toBe(1);
    expect(await db.emailOutbox.count({ where: { toEmail: owner.email } })).toBeGreaterThanOrEqual(1);
  });

  it("an expired required document blocks approval; FF_VERIFICATION_PARTIAL_APPROVE off → 422 for another level, on → lower level with a note", async () => {
    const { company, vcase } = await caseIn("in_review", "verified_exporter");
    await approveVerifiedSet(company.id, vcase.id);
    await makeDoc(company.id, "erc", { expiresAt: new Date(Date.now() - 2 * 86_400_000) });
    expect((await post(approve, vcase.id, "/approve", reviewer.jar, { level: "verified_exporter" })).status).toBe(409);
    expect((await post(approve, vcase.id, "/approve", reviewer.jar, { level: "verified" })).status).toBe(422);
    await withFlag("FF_VERIFICATION_PARTIAL_APPROVE", true, async () => {
      expect((await post(approve, vcase.id, "/approve", reviewer.jar, { level: "verified" })).status).toBe(422);
      const ok = await post(approve, vcase.id, "/approve", reviewer.jar, { level: "verified", note: "ERC expired; Verified granted." });
      expect(ok.status).toBe(200);
    });
    expect((await db.verificationCase.findUniqueOrThrow({ where: { id: vcase.id } })).levelGranted).toBe("verified");
  });

  it("approving a re-review applies the held legal changes to the profile (T1-09 carry-over, BR-VER-08)", async () => {
    const { company, vcase } = await makeSupplierCompany({ caseStatus: "approved", verificationLevel: "verified" });
    const owner = await memberOf(company.id, "owner");
    await approveVerifiedSet(company.id, vcase.id);
    const p = await call(patchCompany, "/api/v1/supplier/company", {
      method: "PATCH",
      jar: owner.jar,
      body: { version: 1, legalName: "Renamed Verified Ltd (fictional)", legal: { tinBin: "TIN-7788" } },
    });
    expect(p.status).toBe(200);
    expect((await json(p)).legalName).toBe(company.legalName); // held, not live
    const held = await db.verificationCase.findUniqueOrThrow({ where: { id: vcase.id } });
    expect(held.status).toBe("in_review");
    const res = await post(approve, vcase.id, "/approve", reviewer.jar, { level: "verified" });
    expect(res.status).toBe(200);
    const co = await db.supplierCompany.findUniqueOrThrow({ where: { id: company.id } });
    expect(co.legalName).toBe("Renamed Verified Ltd (fictional)");
    expect(co.version).toBeGreaterThan(2);
    const tin = await db.document.findFirstOrThrow({ where: { ownerId: company.id, kind: "tin_bin", deletedAt: null }, orderBy: { createdAt: "desc" } });
    expect(tin.number).toBe("TIN-7788");
    expect((await db.verificationCase.findUniqueOrThrow({ where: { id: vcase.id } })).pendingChanges).toBeNull();
    const a = await db.auditLog.findFirstOrThrow({ where: { entityId: company.id, action: "supplier_company.legal_updated", metadata: { path: ["appliedFromReview"], equals: true } } });
    expect(a.after).toMatchObject({ legalName: "Renamed Verified Ltd (fictional)", "legal.tinBin": "TIN-7788" });
  });

  it("409 from submitted (invalid transition); 403 Moderator", async () => {
    const { vcase } = await caseIn("submitted");
    const r = await post(approve, vcase.id, "/approve", reviewer.jar, { level: "verified" });
    expect(r.status).toBe(409);
    expect((await json(r)).error.details.reason).toBe("invalid_state_transition");
    expect((await post(approve, vcase.id, "/approve", moderator.jar, { level: "verified" })).status).toBe(403);
  });
});

describe("VCASE-08 reject", () => {
  it("in_review → rejected with reason; supplier notified; 422 without comment; 409 once decided", async () => {
    const { vcase, owner } = await caseIn("in_review");
    expect((await post(reject, vcase.id, "/reject", reviewer.jar, { reasonCode: "name_mismatch" })).status).toBe(422);
    const res = await post(reject, vcase.id, "/reject", reviewer.jar, { reasonCode: "name_mismatch", comment: "Legal name differs from the trade licence." });
    expect(res.status).toBe(200);
    expect((await json(res)).status).toBe("rejected");
    expect(await db.notification.count({ where: { userId: owner.id, type: "verification.rejected" } })).toBe(1);
    expect((await post(reject, vcase.id, "/reject", reviewer.jar, { reasonCode: "other", comment: "Again please" })).status).toBe(409);
  });
});

describe("VCASE-09 escalate", () => {
  it("in_review → escalated to a chosen reviewer (both audit rows); an escalated case can then be decided", async () => {
    const { company, vcase } = await caseIn("in_review");
    expect((await post(escalate, vcase.id, "/escalate", reviewer.jar, { reason: "Possible duplicate company", assigneeUserId: moderator.id })).status).toBe(422);
    const res = await post(escalate, vcase.id, "/escalate", reviewer.jar, { reason: "Possible duplicate company", assigneeUserId: sa.id });
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ status: "escalated", assignee: { id: sa.id }, allowedActions: ["assign", "approve", "reject", "data_match", "note"] });
    expect(await db.auditLog.count({ where: { entityId: vcase.id, action: { in: ["verification_case.escalated", "verification_case.assigned"] } } })).toBe(2);
    await approveVerifiedSet(company.id, vcase.id);
    expect((await post(approve, vcase.id, "/approve", sa.jar, { level: "verified" })).status).toBe(200);
  });

  it("409 from submitted; 422 without a reason", async () => {
    const { vcase } = await caseIn("submitted");
    expect((await post(escalate, vcase.id, "/escalate", reviewer.jar, { reason: "Check", assigneeUserId: sa.id })).status).toBe(409);
    expect((await post(escalate, vcase.id, "/escalate", reviewer.jar, { assigneeUserId: sa.id })).status).toBe(422);
  });
});

describe("VCASE-10 compliance note", () => {
  it("201; the audit row never carries the note body; 403 Moderator; 404 unknown case; 422 empty", async () => {
    const { vcase } = await caseIn("in_review");
    const res = await post(addNote, vcase.id, "/notes", reviewer.jar, { body: "Called the factory; address confirmed." });
    expect(res.status).toBe(201);
    const note = await json(res);
    expect(note).toMatchObject({ body: "Called the factory; address confirmed.", author: { id: reviewer.id, kind: "staff" } });
    const a = await db.auditLog.findFirstOrThrow({ where: { entityId: note.id, action: "internal_note.created" } });
    expect(JSON.stringify(a)).not.toContain("address confirmed");
    expect((await json(await call(getCase, C(vcase.id).path, { jar: moderator.jar, params: C(vcase.id).params }))).notes).toHaveLength(1);
    expect((await post(addNote, vcase.id, "/notes", moderator.jar, { body: "x" })).status).toBe(403);
    expect((await post(addNote, randomUUID(), "/notes", reviewer.jar, { body: "x" })).status).toBe(404);
    expect((await post(addNote, vcase.id, "/notes", reviewer.jar, { body: "" })).status).toBe(422);
  });
});

describe("VCASE-11 case history", () => {
  it("newest first, this case only; 404 unknown case", async () => {
    const { vcase } = await caseIn("submitted");
    const other = await caseIn("submitted");
    await post(assign, vcase.id, "/assign", reviewer.jar, { assigneeUserId: reviewer.id });
    await post(addNote, vcase.id, "/notes", reviewer.jar, { body: "Started." });
    await post(assign, other.vcase.id, "/assign", reviewer.jar, { assigneeUserId: reviewer.id });
    const body = await json(await call(history, C(vcase.id, "/history").path, { jar: moderator.jar, params: C(vcase.id).params }));
    expect(body.items.map((i: { action: string }) => i.action)).toEqual(["internal_note.created", "verification_case.assigned"]);
    expect(body.items[1]).toMatchObject({ actor: { id: reviewer.id, name: "Rita Reviewer", kind: "staff" }, entityId: vcase.publicId });
    const missing = randomUUID();
    expect((await call(history, C(missing, "/history").path, { jar: reviewer.jar, params: C(missing).params })).status).toBe(404);
  });
});

describe("VCASE-12 expiring / expired documents", () => {
  it("lists by status with days left; 422 without a status", async () => {
    const { company } = await makeSupplierCompany();
    const d = await makeDoc(company.id, "trade_license", { status: "expiring", expiresAt: new Date(Date.now() + 10 * 86_400_000) });
    const body = await json(await call(expiring, `${BASE}/documents?status=expiring&limit=100`, { jar: moderator.jar }));
    const item = body.items.find((i: { documentId: string }) => i.documentId === d.id);
    expect(item).toMatchObject({ kind: "trade_license", status: "expiring", supplier: { id: company.publicId } });
    expect(item.daysLeft).toBeGreaterThanOrEqual(9);
    expect((await call(expiring, `${BASE}/documents`, { jar: reviewer.jar })).status).toBe(422);
  });
});

describe("VCASE-13 cross-supplier audit trail", () => {
  it("filters by supplier and action; entries carry the supplier; notes appear without body; 422 bad supplier id", async () => {
    const a = await caseIn("submitted");
    const b = await caseIn("submitted");
    await post(assign, a.vcase.id, "/assign", reviewer.jar, { assigneeUserId: reviewer.id });
    await post(addNote, a.vcase.id, "/notes", reviewer.jar, { body: "Private remark." });
    await post(assign, b.vcase.id, "/assign", reviewer.jar, { assigneeUserId: reviewer.id });
    const body = await json(await call(auditTrail, `${BASE}/audit?supplierId=${a.company.publicId}`, { jar: moderator.jar }));
    expect(body.items.map((i: { action: string }) => i.action)).toEqual(["internal_note.created", "verification_case.assigned"]);
    for (const i of body.items) expect(i.supplier).toEqual({ id: a.company.publicId, name: a.company.legalName });
    expect(body.items[1].caseId).toBe(a.vcase.id);
    expect(JSON.stringify(body)).not.toContain("Private remark");
    const byAction = await json(await call(auditTrail, `${BASE}/audit?action=verification_case.assigned&q=${b.company.publicId}`, { jar: reviewer.jar }));
    expect(byAction.items.map((i: { caseId: string }) => i.caseId)).toEqual([b.vcase.id]);
    expect((await call(auditTrail, `${BASE}/audit?supplierId=BUY-1`, { jar: reviewer.jar })).status).toBe(422);
    expect((await call(auditTrail, `${BASE}/audit`, { jar: finance.jar })).status).toBe(403);
  });
});

describe("VCASE-14 audit export (FF_EXTRA_EXPORTS, approved D-31)", () => {
  it("404 with the flag off (production, even for Super Admin); on: Super Admin gets CSV (audited), Verification 403", async () => {
    // Off branch (production keeps FF_EXTRA_EXPORTS off).
    await withFlag("FF_EXTRA_EXPORTS", false, async () => {
      expect((await call(auditExport, `${BASE}/audit/export`, { jar: sa.jar })).status).toBe(404);
      expect((await call(auditExport, `${BASE}/audit/export`)).status).toBe(404);
    });
    const a = await caseIn("submitted");
    await post(assign, a.vcase.id, "/assign", reviewer.jar, { assigneeUserId: reviewer.id });
    // Approved default (D-31): FF_EXTRA_EXPORTS is on outside production.
    expect((await call(auditExport, `${BASE}/audit/export`, { jar: reviewer.jar })).status).toBe(403);
    const res = await call(auditExport, `${BASE}/audit/export?supplierId=${a.company.publicId}`, { jar: sa.jar });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    const csv = await res.text();
    expect(csv.split("\r\n")[0]).toBe("at,supplier_id,supplier_name,case_id,action,entity_type,entity_id,actor,actor_role,changed_fields");
    expect(csv).toContain("verification_case.assigned");
    expect(await db.auditLog.count({ where: { actorId: sa.id, action: "audit_log.exported" } })).toBe(1);
  });
});

describe("UPL-05 for verification documents", () => {
  it("Verification staff and the owning supplier may read the file; another supplier may not", async () => {
    const { company } = await makeSupplierCompany();
    const d = await makeDoc(company.id, "trade_license", { status: "pending_review" });
    const path = `/api/v1/uploads/${d.fileObjectId}/content`;
    const params = { uploadId: d.fileObjectId! };
    expect([302, 303, 307]).toContain((await call(uploadContent, path, { jar: reviewer.jar, params })).status);
    const viewer = await memberOf(company.id, "viewer");
    expect([302, 303, 307]).toContain((await call(uploadContent, path, { jar: viewer.jar, params })).status);
    const stranger = await createSupplier("vc-stranger");
    expect((await call(uploadContent, path, { jar: stranger.jar, params })).status).toBe(404);
    expect((await call(uploadContent, path, { jar: finance.jar, params })).status).toBe(404);
  });
});

describe("VCASE-15 Data Match (WF-086, B-22 / BR-VER-17, approved D-31)", () => {
  const put = (id: string, jar: Jar, body: unknown) => call(dataMatch, C(id, "/data-match").path, { method: "PUT", jar, params: C(id).params, body });

  it("the reviewer records the document value and Match / Check per field; one audit row per change; the case detail returns it", async () => {
    const { vcase } = await caseIn("in_review");
    const first = await put(vcase.id, reviewer.jar, { field: "erc_number", documentValue: "ERC 260 441 210 RP", mark: "match" });
    expect(first.status).toBe(200);
    const body = await json(first);
    expect(body.dataMatch.erc_number).toMatchObject({
      documentValue: "ERC 260 441 210 RP",
      mark: "match",
      markedBy: { id: reviewer.id, name: "Rita Reviewer" },
    });
    // Nothing is compared automatically: a different value marked Match stays Match, the reviewer decides.
    const addr = await json(await put(vcase.id, sa.jar, { field: "address", documentValue: "Mahigonj, Rangpur", mark: "check" }));
    expect(addr.dataMatch.address).toMatchObject({ documentValue: "Mahigonj, Rangpur", mark: "check", markedBy: { id: sa.id } });
    expect(addr.dataMatch.erc_number.mark).toBe("match");
    // Changing only the mark keeps the value; the same values again write nothing.
    const remark = await json(await put(vcase.id, reviewer.jar, { field: "address", mark: "match" }));
    expect(remark.dataMatch.address).toMatchObject({ documentValue: "Mahigonj, Rangpur", mark: "match" });
    expect((await put(vcase.id, reviewer.jar, { field: "address", mark: "match" })).status).toBe(200);
    const rows = await db.auditLog.findMany({ where: { entityId: vcase.id, action: "verification_case.data_match_updated" }, orderBy: { createdAt: "asc" } });
    expect(rows).toHaveLength(3);
    expect(rows[2]).toMatchObject({ before: { field: "address", mark: "check" }, after: { field: "address", mark: "match", documentValue: "Mahigonj, Rangpur" } });
    // Clearing the mark.
    expect((await json(await put(vcase.id, reviewer.jar, { field: "address", mark: null }))).dataMatch.address.mark).toBeNull();
    const detail = await json(await call(getCase, C(vcase.id).path, { jar: moderator.jar, params: C(vcase.id).params }));
    expect(Object.keys(detail.dataMatch).sort()).toEqual(["address", "erc_number"]);
    expect(detail.allowedActions).not.toContain("data_match");
  });

  it("409 when the case is not in review; 403 for view-only staff; 422 on an unknown field or an empty change; 404 unknown case", async () => {
    for (const status of ["submitted", "approved", "rejected", "not_started"] as const) {
      const { vcase } = await caseIn(status);
      const r = await put(vcase.id, reviewer.jar, { field: "tin_bin", mark: "check" });
      expect(r.status, status).toBe(409);
      expect((await json(r)).error.details.reason).toBe("invalid_state_transition");
    }
    const { vcase } = await caseIn("escalated");
    expect((await put(vcase.id, moderator.jar, { field: "tin_bin", mark: "check" })).status).toBe(403);
    expect((await put(vcase.id, finance.jar, { field: "tin_bin", mark: "check" })).status).toBe(403);
    expect((await put(vcase.id, reviewer.jar, { field: "ocr_value", mark: "check" })).status).toBe(422);
    expect((await put(vcase.id, reviewer.jar, { field: "tin_bin" })).status).toBe(422);
    expect((await put(vcase.id, reviewer.jar, { field: "tin_bin", mark: "maybe" })).status).toBe(422);
    const missing = randomUUID();
    expect((await put(missing, reviewer.jar, { field: "tin_bin", mark: "check" })).status).toBe(404);
    expect(await db.auditLog.count({ where: { entityId: vcase.id, action: "verification_case.data_match_updated" } })).toBe(0);
    expect((await put(vcase.id, reviewer.jar, { field: "tin_bin", documentValue: "123456789012", mark: "check" })).status).toBe(200);
  });
});
