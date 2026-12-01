// T3-18 / carry-over C10: ADR-009 UPL-05 reads of the three M3 trade purposes, against the real route handler and
// database. The IDOR table R1–H1 of ADR-009 (Consequences) row by row:
// - `rfq_attachment` (Rfq), `quotation_attachment` (Quotation head + snapshots) and `inquiry_attachment` (Message) are
//   decided only by trade-access (canReadRfq, canReadQuotation, inquiryMessageReadVia); the file must be listed on the
//   attached record and its purpose must match the attached type.
// - The company ownership path needs the purpose's view key (ADR-009 item 3; security M1/M2 L-3), so a supplier Finance
//   member no longer reads a teammate's inquiry file and a Logistics member no longer reads a quotation file.
// - Every 302 carries `Cache-Control: private, no-store` and `Referrer-Policy: no-referrer` and writes one
//   `upload.accessed` row with `metadata.via` (owner | company | entity | staff) and `metadata.attachedType`; every 404
//   has no `Location` and writes no row.
// Fixtures carry a 16-letter random token and every test builds its own rows, so the file is order- and shuffle-safe.
import { randomInt, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { MembershipRole } from "@tenzen/shared";
import { GET as content } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/content/route";
import { POST as startImp } from "../../apps/web/src/app/api/v1/admin/impersonation/route";
import { POST as createRfq } from "../../apps/web/src/app/api/v1/buyer/rfqs/route";
import { GET as buyerRfq } from "../../apps/web/src/app/api/v1/buyer/rfqs/[rfqId]/route";
import { GET as supplierRfq } from "../../apps/web/src/app/api/v1/supplier/rfqs/[rfqId]/route";
import { GET as buyerMessages } from "../../apps/web/src/app/api/v1/buyer/inquiries/[inquiryId]/messages/route";
import { GET as supplierMessages, POST as supplierPost } from "../../apps/web/src/app/api/v1/supplier/inquiries/[inquiryId]/messages/route";
import { GET as buyerQuotation } from "../../apps/web/src/app/api/v1/buyer/quotations/[quotationId]/route";
import { POST as createQuotation } from "../../apps/web/src/app/api/v1/supplier/quotations/route";
import { GET as supplierQuotation } from "../../apps/web/src/app/api/v1/supplier/quotations/[quotationId]/route";
import { resetFlagCache } from "../../apps/web/src/server/flags";
import { servingUrls } from "../../apps/web/src/server/services/uploads";
import { Jar, call, createUser, db, freshIp, json, signIn, uniqueEmail, type Json } from "./_helpers";
import { buyerMemberOf, makeBuyerCompany } from "./_buyer";
import { staffWith2fa } from "./_staff";
import { makeCategory } from "./_supplier";
import { withFlag } from "./_products";

afterEach(() => resetFlagCache());
afterAll(async () => db.$disconnect());

const token = () => Array.from({ length: 16 }, () => String.fromCharCode(97 + randomInt(26))).join("");
const RUN = token();
const DAY = 86_400_000;
type Member = { id: string; jar: Jar };
type Level = "unverified" | "verified" | "verified_exporter" | "audited";
type Via = "owner" | "company" | "entity" | "staff";
type Purpose = "rfq_attachment" | "quotation_attachment" | "inquiry_attachment" | "verification_document";

async function supplierCo(level: Level = "verified") {
  const tag = token();
  return db.supplierCompany.create({
    data: {
      id: randomUUID(),
      legalName: `Files ${tag} Ltd (fictional)`,
      brandName: `Files ${tag}`,
      slug: `files-${tag}`,
      companyType: "manufacturer",
      status: "active",
      verificationLevel: level,
    },
  });
}
async function supplierMember(companyId: string, role: MembershipRole): Promise<Member> {
  const user = await createUser({ email: uniqueEmail(`upl-${role}-${RUN.slice(0, 5)}`), name: `Supplier ${role}` });
  await db.membership.create({ data: { id: randomUUID(), userId: user.id, companyKind: "supplier", supplierCompanyId: companyId, role } });
  const { jar } = await signIn(user.email, undefined, new Jar(freshIp()));
  return { id: user.id, jar };
}

// ---- world ----------------------------------------------------------------------------------------------------------
let buyerA: Awaited<ReturnType<typeof makeBuyerCompany>>;
let buyerB: Awaited<ReturnType<typeof makeBuyerCompany>>;
const A = {} as Record<"owner" | "viewer", Member>;
let bOwner: Member;
let S: Awaited<ReturnType<typeof supplierCo>>;
let S2: Awaited<ReturnType<typeof supplierCo>>;
let SX: Awaited<ReturnType<typeof supplierCo>>;
const s = {} as Record<"owner" | "sales" | "logistics" | "finance" | "viewer", Member>;
let s2Owner: Member;
let sxSales: Member;
let support: Member;
let staffFinance: Member;
let superAdmin: Member;
let category: Awaited<ReturnType<typeof makeCategory>>;

beforeAll(async () => {
  buyerA = await makeBuyerCompany(RUN);
  buyerB = await makeBuyerCompany(token());
  A.owner = await buyerMemberOf(buyerA.id, "owner", `upl-a-own-${RUN.slice(0, 5)}`);
  A.viewer = await buyerMemberOf(buyerA.id, "viewer", `upl-a-vie-${RUN.slice(0, 5)}`);
  bOwner = await buyerMemberOf(buyerB.id, "owner", `upl-b-own-${RUN.slice(0, 5)}`);
  [S, S2, SX] = [await supplierCo("verified"), await supplierCo("verified"), await supplierCo("verified_exporter")];
  for (const role of ["owner", "sales", "logistics", "finance", "viewer"] as const) s[role] = await supplierMember(S.id, role);
  s2Owner = await supplierMember(S2.id, "owner");
  sxSales = await supplierMember(SX.id, "sales");
  support = await staffWith2fa(["support"], `upl-sup-${RUN.slice(0, 5)}`);
  staffFinance = await staffWith2fa(["finance"], `upl-fin-${RUN.slice(0, 5)}`);
  superAdmin = await staffWith2fa(["super_admin"], `upl-sa-${RUN.slice(0, 5)}`);
  category = await makeCategory();
});

// ---- fixtures -------------------------------------------------------------------------------------------------------
async function file(purpose: Purpose, ownerId: string, company: { kind: "buyer" | "supplier"; id: string } | null, o: { status?: "ready" | "pending" } = {}) {
  const id = randomUUID();
  return db.fileObject.create({
    data: {
      id,
      storageKey: `private/${purpose}/${id}.pdf`,
      driver: "local",
      visibility: "private",
      mime: "application/pdf",
      sizeBytes: 2048,
      sha256: id.replace(/-/g, "").padEnd(64, "0"),
      originalName: `file-${RUN}.pdf`,
      purpose,
      status: o.status ?? "ready",
      ownerId,
      companyKind: company?.kind ?? null,
      companyId: company?.id ?? null,
    },
  });
}
const attach = (fileId: string, type: string, entityId: string) =>
  db.fileObject.update({ where: { id: fileId }, data: { status: "attached", attachedType: type, attachedId: entityId } });

/** A buyer A RFQ (all_verified, published) with one file uploaded by A's owner and listed on it. */
async function rfqWithFile(o: { status?: string; visibility?: "all_verified" | "exporters_only" | "invited"; heldAt?: Date; buyer?: "A" | "B" } = {}) {
  const buyerCompanyId = o.buyer === "B" ? buyerB.id : buyerA.id;
  const uploader = o.buyer === "B" ? bOwner : A.owner;
  const f = await file("rfq_attachment", uploader.id, { kind: "buyer", id: buyerCompanyId });
  const rfq = await db.rfq.create({
    data: {
      id: randomUUID(),
      buyerCompanyId,
      createdById: uploader.id,
      title: `Jute bags ${token()} (fictional)`,
      description: "x",
      quantity: 1000,
      unit: "pcs",
      deadline: new Date(Date.now() + 30 * DAY),
      status: (o.status ?? "published") as never,
      visibility: o.visibility ?? "all_verified",
      publishedAt: o.status === "draft" ? null : new Date(),
      heldAt: o.heldAt ?? null,
      attachmentFileIds: [f.id],
    },
  });
  await attach(f.id, "Rfq", rfq.id);
  return { rfq, f };
}

async function quotationRow(o: { supplierId?: string; rfqId?: string | null; inquiryId?: string | null; status?: string; files?: string[]; parent?: { id: string; publicId: string } }) {
  const status = o.status ?? "submitted";
  return db.quotation.create({
    data: {
      id: randomUUID(),
      supplierId: o.supplierId ?? S.id,
      buyerCompanyId: buyerA.id,
      rfqId: o.rfqId ?? null,
      inquiryId: o.inquiryId ?? null,
      parentQuotationId: o.parent?.id ?? null,
      ...(o.parent ? { publicId: `${o.parent.publicId}-v1`, version: 1 } : {}),
      quantity: 1000,
      unit: "pcs",
      unitPriceMinor: 250n,
      totalMinor: 250_000n,
      currency: "USD",
      validUntil: new Date("2099-12-31"),
      status: status as never,
      submittedAt: status === "draft" ? null : new Date(),
      ...(status === "withdrawn" ? { withdrawReason: "Capacity", withdrawnAt: new Date() } : {}),
      attachmentFileIds: o.files ?? [],
    },
  });
}

/** A quotation of S on a fresh RFQ of buyer A, with one file uploaded by S's owner and listed on the head. */
async function quotationWithFile(status = "submitted") {
  const { rfq } = await rfqWithFile({ status: "quotes_received" });
  const f = await file("quotation_attachment", s.owner.id, { kind: "supplier", id: S.id });
  const q = await quotationRow({ rfqId: rfq.id, status, files: [f.id] });
  await attach(f.id, "Quotation", q.id);
  return { rfq, q, f };
}

async function inquiryRow() {
  return db.inquiry.create({
    data: { id: randomUUID(), buyerCompanyId: buyerA.id, supplierId: S.id, createdById: A.owner.id, quantity: 100, unit: "pcs", status: "replied" },
  });
}
/** A message of the inquiry thread with one file, uploaded by `sender` for its company. */
async function messageWithFile(inquiryId: string, sender: Member, company: { kind: "buyer" | "supplier"; id: string }, o: { internal?: boolean; heldAt?: Date } = {}) {
  const f = await file("inquiry_attachment", sender.id, company);
  const m = await db.message.create({
    data: {
      id: randomUUID(),
      threadType: "inquiry",
      threadId: inquiryId,
      senderId: sender.id,
      body: `File ${RUN}`,
      isInternal: o.internal ?? false,
      heldAt: o.heldAt ?? null,
      attachmentFileIds: [f.id],
    },
  });
  await attach(f.id, "Message", m.id);
  return { m, f };
}

// ---- assertions -----------------------------------------------------------------------------------------------------
const read = (jar: Jar, id: string) => call(content, `/api/v1/uploads/${id}/content`, { jar, params: { uploadId: id } });
const accessRows = (id: string) => db.auditLog.findMany({ where: { entityId: id, action: "upload.accessed" }, orderBy: { createdAt: "asc" } });

async function expect302(jar: Jar, id: string, via: Via, label = "") {
  const before = (await accessRows(id)).length;
  const res = await read(jar, id);
  expect(res.status, `${label} expected 302`).toBe(302);
  expect(res.headers.get("Location"), label).toBeTruthy();
  expect(res.headers.get("Cache-Control"), label).toBe("private, no-store");
  expect(res.headers.get("Referrer-Policy"), label).toBe("no-referrer");
  expect(res.headers.get("ETag"), label).toBeNull();
  const rows = await accessRows(id);
  expect(rows.length, `${label} one audit row`).toBe(before + 1);
  const f = await db.fileObject.findUniqueOrThrow({ where: { id } });
  expect(rows[rows.length - 1]!.metadata, label).toMatchObject({ via, attachedType: f.attachedType, purpose: f.purpose });
  return rows[rows.length - 1]!;
}
async function expect404(jar: Jar, id: string, label = "") {
  const before = (await accessRows(id)).length;
  const res = await read(jar, id);
  expect(res.status, `${label} expected 404`).toBe(404);
  expect(res.headers.get("Location"), label).toBeNull();
  expect((await accessRows(id)).length, `${label} no audit row`).toBe(before);
}

// ---- RFQ files ------------------------------------------------------------------------------------------------------
describe("ADR-009 rfq_attachment (R1–R8)", () => {
  it("R1: buyer A owner (uploader) and viewer read A's RFQ file; buyer B 404", async () => {
    const { f } = await rfqWithFile();
    await expect302(A.owner.jar, f.id, "owner", "R1 uploader");
    await expect302(A.viewer.jar, f.id, "company", "R1 viewer");
    await expect404(bOwner.jar, f.id, "R1 buyer B");
  });

  it("R2: an active supplier reads a published all_verified RFQ's file; the same file while the RFQ is draft is 404", async () => {
    const { rfq, f } = await rfqWithFile();
    await expect302(s.sales.jar, f.id, "entity", "R2 published");
    await db.rfq.update({ where: { id: rfq.id }, data: { status: "draft", publishedAt: null } });
    await expect404(s.sales.jar, f.id, "R2 draft");
    await expect302(A.viewer.jar, f.id, "company", "R2 buyer reads its draft");
  });

  it("R3: exporters_only — Verified supplier 404, Verified Exporter 302", async () => {
    const { f } = await rfqWithFile({ visibility: "exporters_only" });
    await expect404(s.sales.jar, f.id, "R3 verified");
    await expect302(sxSales.jar, f.id, "entity", "R3 exporter");
  });

  it("R4: invited — a supplier not invited 404, the invited supplier 302", async () => {
    const { rfq, f } = await rfqWithFile({ visibility: "invited" });
    await expect404(s.sales.jar, f.id, "R4 not invited");
    await db.rfqInvite.create({ data: { id: randomUUID(), rfqId: rfq.id, supplierId: S.id } });
    await expect302(s.sales.jar, f.id, "entity", "R4 invited");
  });

  it("R5: awarded / closed / expired / cancelled — the supplier that quoted 302, one that never quoted 404", async () => {
    for (const status of ["awarded", "closed", "expired", "cancelled"]) {
      const { rfq, f } = await rfqWithFile({ status: "quotes_received" });
      await quotationRow({ rfqId: rfq.id, status: "submitted" });
      await db.rfq.update({ where: { id: rfq.id }, data: { status: status as never } });
      await expect302(s.sales.jar, f.id, "entity", `R5 ${status} quoted`);
      await expect404(s2Owner.jar, f.id, `R5 ${status} never quoted`);
    }
  });

  it("R6: a Finance member of an eligible supplier (no supplier.rfqs.view) 404", async () => {
    const { f } = await rfqWithFile();
    await expect404(s.finance.jar, f.id, "R6");
  });

  it("R7: a file dropped by RFQ-02 (still attached, no longer listed) — eligible supplier 404, buyer teammate 302", async () => {
    const { rfq, f } = await rfqWithFile();
    await db.rfq.update({ where: { id: rfq.id }, data: { attachmentFileIds: [] } });
    await expect404(s.sales.jar, f.id, "R7 supplier");
    await expect302(A.viewer.jar, f.id, "company", "R7 buyer teammate");
  });

  it("R8: FF_TRADE_HOLD on, RFQ held — eligible supplier 404 (staff still reads)", async () => {
    await withFlag("FF_TRADE_HOLD", true, async () => {
      const { f } = await rfqWithFile({ heldAt: new Date() });
      await expect404(s.sales.jar, f.id, "R8 supplier");
      await expect302(support.jar, f.id, "staff", "R8 staff");
    });
  });
});

// ---- Quotation files ------------------------------------------------------------------------------------------------
describe("ADR-009 quotation_attachment (Q1–Q4)", () => {
  it("Q1: quoting supplier's sales 302; another supplier that quoted the same RFQ 404; same-company Logistics (no supplier.quotations.view) 404", async () => {
    const { rfq, f } = await quotationWithFile();
    await quotationRow({ rfqId: rfq.id, supplierId: S2.id, status: "submitted" });
    await expect302(s.owner.jar, f.id, "owner", "Q1 uploader");
    await expect302(s.sales.jar, f.id, "company", "Q1 sales");
    await expect302(s.finance.jar, f.id, "company", "Q1 finance holds supplier.quotations.view");
    await expect404(s2Owner.jar, f.id, "Q1 other supplier");
    await expect404(s.logistics.jar, f.id, "Q1 logistics (L-3)");
  });

  it("Q2: addressed buyer viewer on a submitted quotation 302; the same buyer on a draft 404; another buyer 404", async () => {
    const { q, f } = await quotationWithFile();
    await expect302(A.viewer.jar, f.id, "entity", "Q2 submitted");
    await expect404(bOwner.jar, f.id, "Q2 other buyer");
    await db.quotation.update({ where: { id: q.id }, data: { status: "draft", submittedAt: null } });
    await expect404(A.viewer.jar, f.id, "Q2 draft");
    await expect302(s.sales.jar, f.id, "company", "Q2 supplier still reads its draft");
  });

  it("Q3: a file listed only in revision snapshot v1 (SQT-07) stays readable for the addressed buyer", async () => {
    const { q, f } = await quotationWithFile("revised");
    await db.quotation.update({ where: { id: q.id }, data: { attachmentFileIds: [] } });
    await quotationRow({ rfqId: q.rfqId, status: "revision_requested", files: [f.id], parent: q });
    await expect302(A.viewer.jar, f.id, "entity", "Q3 snapshot");
    // Listed nowhere → 404 even for the buyer.
    await db.quotation.updateMany({ where: { parentQuotationId: q.id }, data: { attachmentFileIds: [] } });
    await expect404(A.viewer.jar, f.id, "Q3 unlisted");
  });

  it("Q4: withdrawn, rejected, not_selected and expired quotations stay readable for the addressed buyer", async () => {
    for (const status of ["withdrawn", "rejected", "not_selected", "expired"]) {
      const { f } = await quotationWithFile(status);
      await expect302(A.viewer.jar, f.id, "entity", `Q4 ${status}`);
    }
  });
});

// ---- Inquiry message files ------------------------------------------------------------------------------------------
describe("ADR-009 inquiry_attachment (I1–I3) and the L-3 company path", () => {
  it("I1: both inquiry parties read; a third buyer and another supplier 404", async () => {
    const inq = await inquiryRow();
    const { f } = await messageWithFile(inq.id, A.owner, { kind: "buyer", id: buyerA.id });
    await expect302(A.viewer.jar, f.id, "company", "I1 buyer teammate");
    await expect302(s.sales.jar, f.id, "entity", "I1 supplier");
    await expect404(bOwner.jar, f.id, "I1 third buyer");
    await expect404(s2Owner.jar, f.id, "I1 other supplier");
    const reply = await messageWithFile(inq.id, s.sales, { kind: "supplier", id: S.id });
    await expect302(A.viewer.jar, reply.f.id, "entity", "I1 buyer reads supplier file");
  });

  it("L-3 (T3-11 note): a supplier Finance member cannot read a teammate's inquiry file through company ownership", async () => {
    const inq = await inquiryRow();
    const { f } = await messageWithFile(inq.id, s.sales, { kind: "supplier", id: S.id });
    await expect404(s.finance.jar, f.id, "L-3 finance");
    await expect302(s.viewer.jar, f.id, "company", "L-3 viewer holds supplier.inquiries.view");
  });

  it("I2: internal-note file — supplier teammate 302; buyer of the thread 404; staff with admin.trade.view 404", async () => {
    const inq = await inquiryRow();
    const { f } = await messageWithFile(inq.id, s.sales, { kind: "supplier", id: S.id }, { internal: true });
    await expect302(s.logistics.jar, f.id, "company", "I2 teammate");
    await expect404(A.viewer.jar, f.id, "I2 buyer");
    await expect404(support.jar, f.id, "I2 staff");
  });

  it("I3: FF_TRADE_HOLD on, held supplier message — buyer 404 before release, 302 after ATRD-13", async () => {
    await withFlag("FF_TRADE_HOLD", true, async () => {
      const inq = await inquiryRow();
      const { m, f } = await messageWithFile(inq.id, s.sales, { kind: "supplier", id: S.id }, { heldAt: new Date() });
      await expect404(A.viewer.jar, f.id, "I3 before release");
      await expect302(s.viewer.jar, f.id, "company", "I3 sender side");
      await db.message.update({ where: { id: m.id }, data: { heldAt: null } });
      await expect302(A.viewer.jar, f.id, "entity", "I3 after release");
    });
  });
});

// ---- Binding, attach time, staff, impersonation ---------------------------------------------------------------------
describe("ADR-009 X1, X2, S1, S2", () => {
  it("X1: purpose / type mismatch is 404 even when the file is listed on the record", async () => {
    const { rfq } = await rfqWithFile();
    const doc = await file("verification_document", bOwner.id, null);
    await db.rfq.update({ where: { id: rfq.id }, data: { attachmentFileIds: { push: doc.id } } });
    await attach(doc.id, "Rfq", rfq.id);
    await expect404(s.sales.jar, doc.id, "X1 verification_document on an RFQ");
    await expect404(support.jar, doc.id, "X1 staff");

    const { q } = await quotationWithFile();
    const crafted = await file("rfq_attachment", s2Owner.id, null);
    await db.quotation.update({ where: { id: q.id }, data: { attachmentFileIds: { push: crafted.id } } });
    await attach(crafted.id, "Quotation", q.id);
    await expect404(A.viewer.jar, crafted.id, "X1 rfq_attachment on a quotation");

    const inq = await inquiryRow();
    const { m } = await messageWithFile(inq.id, s.sales, { kind: "supplier", id: S.id });
    const wrong = await file("quotation_attachment", s2Owner.id, null);
    await db.message.update({ where: { id: m.id }, data: { attachmentFileIds: { push: wrong.id } } });
    await attach(wrong.id, "Message", m.id);
    await expect404(A.viewer.jar, wrong.id, "X1 quotation_attachment on a message");
  });

  it("X2: attach time — another user's upload, wrong purpose or not ready is 422 and an attached one 409 on RFQ-01, SINQ-04 and SQT-02; nothing is attached", async () => {
    const rfqBody = (ids: string[]) => ({ title: `Jute bags ${token()}`, categoryId: category.id, description: "<p>x</p>", quantity: 10, unit: "pcs", attachmentUploadIds: ids });
    const rfqPost = (ids: string[]) => call(createRfq, "/api/v1/buyer/rfqs", { jar: A.owner.jar, body: rfqBody(ids) });
    const inq = await inquiryRow();
    const sinqPost = (ids: string[]) =>
      call(supplierPost, `/api/v1/supplier/inquiries/${inq.publicId}/messages`, { jar: s.sales.jar, method: "POST", body: { body: `x ${RUN}`, attachmentUploadIds: ids }, params: { inquiryId: inq.publicId } });
    const { rfq: openRfq } = await rfqWithFile({ status: "published" });
    const sqtPost = (ids: string[]) =>
      call(createQuotation, "/api/v1/supplier/quotations", { jar: s.sales.jar, body: { rfqId: openRfq.publicId, attachmentUploadIds: ids }, headers: { "idempotency-key": `upl-${token()}` } });

    const cases: [string, (ids: string[]) => Promise<Response>, Purpose, Member, { kind: "buyer" | "supplier"; id: string }][] = [
      ["RFQ-01", rfqPost, "rfq_attachment", A.owner, { kind: "buyer", id: buyerA.id }],
      ["SINQ-04", sinqPost, "inquiry_attachment", s.sales, { kind: "supplier", id: S.id }],
      ["SQT-02", sqtPost, "quotation_attachment", s.sales, { kind: "supplier", id: S.id }],
    ];
    for (const [label, post, purpose, owner, company] of cases) {
      const teammate = label === "RFQ-01" ? A.viewer : s.owner;
      const theirs = await file(purpose, teammate.id, company);
      const wrongPurpose = await file(purpose === "rfq_attachment" ? "inquiry_attachment" : "rfq_attachment", owner.id, company);
      const pending = await file(purpose, owner.id, company, { status: "pending" });
      for (const f of [theirs, wrongPurpose, pending]) {
        const res = await post([f.id]);
        expect(res.status, `${label} ${f.purpose} ${f.status}`).toBe(422);
        expect((await json(res)).error.details.issues[0]).toMatchObject({ code: "invalid_upload" });
        expect((await db.fileObject.findUniqueOrThrow({ where: { id: f.id } })).attachedId, label).toBeNull();
      }
      const used = await file(purpose, owner.id, company);
      await attach(used.id, "Rfq", randomUUID());
      const res = await post([used.id]);
      expect(res.status, `${label} attached elsewhere`).toBe(409);
      expect((await json(res)).error.details.reason).toBe("upload_in_use");
    }
  });

  it("S1: staff with admin.trade.view (support) reads RFQ, quotation and non-internal inquiry files; staff without it (finance) 404", async () => {
    const { f: rf } = await rfqWithFile();
    const { f: qf } = await quotationWithFile();
    const inq = await inquiryRow();
    const { f: mf } = await messageWithFile(inq.id, A.owner, { kind: "buyer", id: buyerA.id });
    for (const [id, label] of [[rf.id, "rfq"], [qf.id, "quotation"], [mf.id, "message"]] as const) {
      await expect302(support.jar, id, "staff", `S1 support ${label}`);
      await expect404(staffFinance.jar, id, `S1 finance ${label}`);
    }
  });

  it("S2: Super Admin \"view as\" the buyer viewer reads exactly what the viewer reads; the audit row names the staff member", async () => {
    const { f: own } = await rfqWithFile();
    const { f: foreign } = await rfqWithFile({ buyer: "B" });
    const { f: qf } = await quotationWithFile();
    const inq = await inquiryRow();
    const { f: note } = await messageWithFile(inq.id, s.sales, { kind: "supplier", id: S.id }, { internal: true });
    const started = await call(startImp, "/api/v1/admin/impersonation", { jar: superAdmin.jar, body: { targetUserId: A.viewer.id, reason: `Fictional case ${RUN}` } });
    expect(started.status).toBe(201);
    const row = await expect302(superAdmin.jar, own.id, "company", "S2 own RFQ file");
    expect(row.actorId).toBe(superAdmin.id);
    expect(row.metadata).toMatchObject({ impersonationId: expect.any(String), viewingAsUserId: A.viewer.id });
    await expect302(superAdmin.jar, qf.id, "entity", "S2 quotation file");
    // No staff key holds during "view as": not the other buyer's file, not the internal note.
    await expect404(superAdmin.jar, foreign.id, "S2 buyer B file");
    await expect404(superAdmin.jar, note.id, "S2 internal note");
  });
});

// ---- H1 -------------------------------------------------------------------------------------------------------------
describe("ADR-009 H1: DTOs carry only the UPL-05 path", () => {
  const SIGNED = /local-content|token=|blob\.vercel|X-Amz|\/api\/v1\/files\//;
  const expectPathOnly = (body: Json, id: string, label: string) => {
    const text = JSON.stringify(body);
    expect(text, label).toContain(`/api/v1/uploads/${id}/content`);
    expect(text, label).not.toMatch(SIGNED);
  };

  it("RFQ-05, SRFQ-02, BQT-02, SQT-03, INQ-04 and SINQ-03; INQ-04 never lists internal-note file IDs; servingUrls never returns a UPL-09 URL", async () => {
    const { rfq, f: rf } = await rfqWithFile();
    expectPathOnly(await json(await call(buyerRfq, `/api/v1/buyer/rfqs/${rfq.publicId}`, { jar: A.viewer.jar, params: { rfqId: rfq.publicId } })), rf.id, "RFQ-05");
    expectPathOnly(await json(await call(supplierRfq, `/api/v1/supplier/rfqs/${rfq.publicId}`, { jar: s.sales.jar, params: { rfqId: rfq.publicId } })), rf.id, "SRFQ-02");

    const { q, f: qf } = await quotationWithFile();
    expectPathOnly(await json(await call(buyerQuotation, `/api/v1/buyer/quotations/${q.publicId}`, { jar: A.viewer.jar, params: { quotationId: q.publicId } })), qf.id, "BQT-02");
    expectPathOnly(await json(await call(supplierQuotation, `/api/v1/supplier/quotations/${q.publicId}`, { jar: s.sales.jar, params: { quotationId: q.publicId } })), qf.id, "SQT-03");

    const inq = await inquiryRow();
    const { f: mf } = await messageWithFile(inq.id, s.sales, { kind: "supplier", id: S.id });
    const { f: note } = await messageWithFile(inq.id, s.sales, { kind: "supplier", id: S.id }, { internal: true });
    const path = `/api/v1/buyer/inquiries/${inq.publicId}/messages`;
    const inq04 = await json(await call(buyerMessages, path, { jar: A.viewer.jar, params: { inquiryId: inq.publicId } }));
    expectPathOnly(inq04, mf.id, "INQ-04");
    expect(JSON.stringify(inq04)).not.toContain(note.id);
    const sinq03 = await json(
      await call(supplierMessages, `/api/v1/supplier/inquiries/${inq.publicId}/messages`, { jar: s.sales.jar, params: { inquiryId: inq.publicId } }),
    );
    expectPathOnly(sinq03, note.id, "SINQ-03");

    const urls = await servingUrls(db, [rf.id, qf.id, mf.id, note.id]);
    for (const id of [rf.id, qf.id, mf.id, note.id]) expect(urls.get(id)).toBe(`/api/v1/uploads/${id}/content`);
  });
});
