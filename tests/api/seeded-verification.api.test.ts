// The seeded verification cases work end to end (WF-062 / WF-086 against the real seed, not test fixtures):
// - every seeded verification document has its own stored file that UPL-05 serves after the permission check
//   (Verification staff and the owning company: 302 to a short-lived URL that answers 200 with the bytes;
//   another supplier and staff without admin.verification.view: 404, the IDOR negative);
// - SUP-1021's held legal changes (VC-318, BR-VER-08) are stored in the SUP-02 format, so VCASE-07 approve
//   actually changes the live profile.
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { GET as getCase } from "../../apps/web/src/app/api/v1/admin/verification/cases/[caseId]/route";
import { POST as approve } from "../../apps/web/src/app/api/v1/admin/verification/cases/[caseId]/approve/route";
import { POST as decide } from "../../apps/web/src/app/api/v1/admin/verification/cases/[caseId]/documents/[documentId]/decision/route";
import { GET as uploadContent } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/content/route";
import { GET as localContent } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/local-content/route";
import { SAMPLE_DOC_ID } from "../../packages/db/seed/catalog";
import { uid } from "../../packages/db/seed/helpers";
import { call, createSupplier, db, json, type Jar } from "./_helpers";
import { memberOf } from "./_supplier";
import { runSeed } from "./db/_helpers";
import { staff } from "./_verification";

afterAll(async () => db.$disconnect());

let reviewer: Awaited<ReturnType<typeof staff>>;
let finance: Awaited<ReturnType<typeof staff>>;

beforeAll(async () => {
  runSeed(); // the real seed into this run's database (idempotent; APP_ENV=test -> local storage driver)
  [reviewer, finance] = await Promise.all([staff("verification", "Seeded Reviewer"), staff("finance")]);
}, 180_000);

const content = (id: string, jar: Jar) =>
  call(uploadContent, `/api/v1/uploads/${id}/content`, { jar, params: { uploadId: id } });

async function follow(res: Response): Promise<Response> {
  const loc = new URL(res.headers.get("location")!, "http://localhost:3000");
  const id = loc.pathname.split("/")[4]!;
  return call(localContent, `${loc.pathname}${loc.search}`, { params: { uploadId: id } });
}

describe("seeded verification documents are openable (UPL-05, WF-086 viewer)", () => {
  it("no seeded verification document is left on the shared sample file; each has its own attached private file", async () => {
    const docs = await db.document.findMany({
      where: { ownerType: "supplier_company", verificationCaseId: { not: null }, status: { not: "not_uploaded" }, id: { in: seedDocIds() } },
      include: { fileObject: true },
    });
    expect(docs.length).toBeGreaterThan(20);
    for (const d of docs) {
      expect(d.fileObjectId, d.id).not.toBe(SAMPLE_DOC_ID);
      expect(d.fileObject).toMatchObject({
        attachedType: "Document",
        attachedId: d.id,
        status: "attached",
        visibility: "private",
        purpose: "verification_document",
        driver: "local",
        companyId: d.ownerId,
      });
    }
  });

  it("Verification staff: 302 then 200 with the PDF / PNG bytes; owning company member too; other supplier and Finance: 404", async () => {
    const pdfDoc = await db.document.findUniqueOrThrow({ where: { id: uid("doc:SUP-1021:trade_license") } });
    const pngDoc = await db.document.findUniqueOrThrow({ where: { id: uid("doc:SUP-1021:factory_evidence") } });

    const r = await content(pdfDoc.fileObjectId!, reviewer.jar);
    expect(r.status).toBe(302);
    const bytes = await follow(r);
    expect(bytes.status).toBe(200);
    expect(bytes.headers.get("content-type")).toBe("application/pdf");
    expect(Buffer.from(await bytes.arrayBuffer()).subarray(0, 5).toString("latin1")).toBe("%PDF-");

    const img = await follow(await content(pngDoc.fileObjectId!, reviewer.jar));
    expect(img.status).toBe(200);
    expect(img.headers.get("content-type")).toBe("image/png");
    expect([...new Uint8Array(await img.arrayBuffer()).subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);

    // The owning company (supplier.verification.view) may open its own document.
    const member = await memberOf(uid("SUP-1021"), "viewer", "seeded-viewer");
    expect((await content(pdfDoc.fileObjectId!, member.jar)).status).toBe(302);

    // Cross-tenant (IDOR) and missing staff permission: 404, nothing about the file is revealed.
    const other = await createSupplier("seeded-other");
    expect((await content(pdfDoc.fileObjectId!, other.jar)).status).toBe(404);
    expect((await content(pdfDoc.fileObjectId!, finance.jar)).status).toBe(404);
    // The old shared sample row stays unservable to everyone.
    expect((await content(SAMPLE_DOC_ID, reviewer.jar)).status).toBe(404);
  });
});

describe("SUP-1021 re-review (VC-318): approving applies the seeded held legal changes (BR-VER-08)", () => {
  it("VCASE-03 shows pendingChanges in SUP-02 format; VCASE-07 approve writes them to the live profile", async () => {
    const caseId = uid("VC-318");
    const companyId = uid("SUP-1021");
    const detail = await call(getCase, `/api/v1/admin/verification/cases/${caseId}`, { jar: reviewer.jar, params: { caseId } });
    expect(detail.status).toBe(200);
    const body = await json(detail);
    expect(body.status).toBe("in_review");
    expect(body.pendingChanges).toEqual({
      "legal.registrationNumber": { from: "C-119021", to: "C-119021/2026" },
      "legal.tradeLicense": {
        from: { number: "TL-2012-5530", issuingAuthority: "Feni Pourashava", expiresAt: "2027-06-30" },
        to: { number: "TL-2026-0417", issuingAuthority: "Feni Pourashava", expiresAt: "2028-06-30" },
      },
    });
    // `from` is what the live profile holds now.
    expect(body.supplier.legal).toMatchObject({
      registrationNumber: "C-119021",
      tradeLicense: { number: "TL-2012-5530", issuingAuthority: "Feni Pourashava", expiresAt: "2027-06-30" },
    });

    // The re-submitted trade licence is the one document still pending review (BR-VER-04 needs it approved).
    const tl = uid("doc:SUP-1021:trade_license");
    const d = await call(decide, `/api/v1/admin/verification/cases/${caseId}/documents/${tl}/decision`, {
      jar: reviewer.jar,
      params: { caseId, documentId: tl },
      body: { decision: "approve" },
    });
    expect(d.status).toBe(200);

    const res = await call(approve, `/api/v1/admin/verification/cases/${caseId}/approve`, {
      jar: reviewer.jar,
      params: { caseId },
      body: { level: "verified", note: "New registration and licence numbers match the documents." },
    });
    expect(res.status).toBe(200);
    const after = await json(res);
    expect(after.status).toBe("approved");
    expect(after.pendingChanges).toBeNull();
    expect(after.supplier.legal).toMatchObject({
      registrationNumber: "C-119021/2026",
      tradeLicense: { number: "TL-2026-0417", issuingAuthority: "Feni Pourashava", expiresAt: "2028-06-30" },
    });
    expect((await db.supplierCompany.findUniqueOrThrow({ where: { id: companyId } })).registrationNo).toBe("C-119021/2026");
    const applied = await db.auditLog.findFirstOrThrow({
      where: { entityId: companyId, action: "supplier_company.legal_updated" },
      orderBy: { createdAt: "desc" },
    });
    expect(applied.metadata).toMatchObject({ appliedFromReview: true, caseId });
    expect(applied.after).toMatchObject({ "legal.registrationNumber": "C-119021/2026" });
  });
});

function seedDocIds(): string[] {
  const suppliers = Array.from({ length: 21 }, (_, i) => `SUP-${1001 + i}`);
  const kinds = ["trade_license", "tin_bin", "erc", "irc", "audit_report", "ownership", "factory_evidence"];
  return suppliers.flatMap((s) => kinds.map((k) => uid(`doc:${s}:${k}`)));
}
