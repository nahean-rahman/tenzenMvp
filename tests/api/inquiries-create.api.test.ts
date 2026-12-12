// INQ-01 send inquiry (T2-13; CTO decisions D1, D11b, D11d; BR-INQ-02, BR-NOT-01/17, BR-FILE-03, BR-DISC-05,
// BR-INQ-16 / FF_PDP_REQUEST_QUOTE, BR-GEN-07 audit). Includes the XLSX inquiry attachment upload (UPL-01/02) and the
// UPL-05 read rule for attachments; cross-tenant (IDOR) negatives on uploads and reads.
import { randomUUID } from "node:crypto";
import { crc32 } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as send } from "../../apps/web/src/app/api/v1/buyer/inquiries/route";
import { POST as createIntent } from "../../apps/web/src/app/api/v1/uploads/route";
import { POST as complete } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/complete/route";
import { GET as localGet, PUT as localPut } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/local-content/route";
import { GET as content } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/content/route";
import { call, createBuyer, createUser, db, json, signIn, type Jar } from "./_helpers";
import { staff, withFlag } from "./_products";
import { memberOf } from "./_supplier";
import { buyerMemberOf, makeBuyerCompany } from "./_buyer";
import { category, product, supplier, token } from "./_catalog";

afterAll(async () => db.$disconnect());

const T = token();
const PATH = "/api/v1/buyer/inquiries";
const MESSAGE = "Please share your best price for 2,000 pieces (fictional).";
const PDF = Buffer.from("%PDF-1.4\n% inquiry attachment fixture\n");

/** A minimal stored (uncompressed) ZIP with the given entries. */
function zip(entries: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(entries)) {
    const data = Buffer.from(text);
    const nameBuf = Buffer.from(name);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(entries).length, 8);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const XLSX = zip({ "[Content_Types].xml": "<Types/>", "_rels/.rels": "<Relationships/>", "xl/workbook.xml": "<workbook/>", "xl/worksheets/sheet1.xml": "<worksheet/>" });
const XLSM = zip({ "[Content_Types].xml": "<Types/>", "xl/workbook.xml": "<workbook/>", "xl/vbaProject.bin": "macro" });

async function upload(jar: Jar, purpose: string, contentType: string, bytes: Buffer, fileName = "file.bin") {
  const intent = await call(createIntent, "/api/v1/uploads", { jar, body: { purpose, fileName, contentType, sizeBytes: bytes.byteLength } });
  const i = await json(intent);
  if (intent.status !== 201) return { status: intent.status, body: i, uploadId: "" };
  await call(localPut, i.uploadUrl, {
    method: "PUT",
    params: { uploadId: i.uploadId },
    rawBody: Uint8Array.from(bytes).buffer,
    origin: null,
    headers: { authorization: `Bearer ${i.clientToken}`, "content-type": contentType },
  });
  const done = await call(complete, `/api/v1/uploads/${i.uploadId}/complete`, { jar, body: {}, params: { uploadId: i.uploadId } });
  return { status: done.status, body: await json(done), uploadId: i.uploadId as string };
}

let cat: Awaited<ReturnType<typeof category>>;
let target: Awaited<ReturnType<typeof supplier>>;
let targetProduct: Awaited<ReturnType<typeof product>>;
let otherSupplier: Awaited<ReturnType<typeof supplier>>;
let otherProduct: Awaited<ReturnType<typeof product>>;
let supOwner: Awaited<ReturnType<typeof memberOf>>;
let supSales: Awaited<ReturnType<typeof memberOf>>;
let supFinance: Awaited<ReturnType<typeof memberOf>>;
let buyer: Awaited<ReturnType<typeof createBuyer>>;

const body = (over: Record<string, unknown> = {}) => ({ supplierId: target.publicId, message: MESSAGE, ...over });
const post = async (jar: Jar | undefined, b: unknown, headers: Record<string, string> = {}) => {
  const res = await call(send, PATH, { jar, body: b, headers });
  return { res, body: await json(res) };
};

beforeAll(async () => {
  cat = await category();
  target = await supplier({ legalName: `Target ${T} Ltd (fictional)`, brandName: `Target ${T}` });
  targetProduct = await product(target.id, cat.id, { name: `Target tote ${T}` });
  otherSupplier = await supplier();
  otherProduct = await product(otherSupplier.id, cat.id);
  supOwner = await memberOf(target.id, "owner");
  supSales = await memberOf(target.id, "sales");
  supFinance = await memberOf(target.id, "finance");
  buyer = await createBuyer("inq");
});

describe("INQ-01 permissions", () => {
  it("guest 401; supplier-only 403; staff 403; buyer viewer 403; owner and manager 201", async () => {
    expect((await post(undefined, body())).res.status).toBe(401);
    expect((await post(supOwner.jar, body())).res.status).toBe(403);
    const ops = await staff("operations");
    expect((await post(ops.jar, body())).res.status).toBe(403);
    const company = await makeBuyerCompany();
    const viewer = await buyerMemberOf(company.id, "viewer");
    const manager = await buyerMemberOf(company.id, "manager");
    const v = await post(viewer.jar, body());
    expect(v.res.status).toBe(403);
    expect(v.body.error.details.reason).toBe("missing_permission");
    const m = await post(manager.jar, body());
    expect(m.res.status).toBe(201);
    const row = await db.inquiry.findUniqueOrThrow({ where: { publicId: m.body.id } });
    expect(row.buyerCompanyId).toBe(company.id);
    // A signed-in user without any company: 403 (no buyer membership).
    const plain = await createUser({});
    expect((await post((await signIn(plain.email)).jar, body())).res.status).toBe(403);
  });

  it("cross-origin POST is refused (CSRF origin check)", async () => {
    const res = await call(send, PATH, { jar: buyer.jar, body: body(), origin: "https://evil.example.test" });
    expect(res.status).toBe(403);
  });
});

describe("INQ-01 send", () => {
  it("creates the inquiry in Sent with the first message, attachments, audit, flag hits and the supplier notification", async () => {
    const pdf = await upload(buyer.jar, "inquiry_attachment", "application/pdf", PDF, "Spec.pdf");
    const xlsx = await upload(buyer.jar, "inquiry_attachment", XLSX_MIME, XLSX, "Quantities.xlsx");
    expect(pdf.status).toBe(200);
    expect(xlsx.status).toBe(200);
    expect(xlsx.body).toMatchObject({ contentType: XLSX_MIME, status: "ready", purpose: "inquiry_attachment" });
    // NPREF: the sales member opted out of in-app (email still on); the finance member lacks supplier.inquiries.view.
    await db.notificationPreference.create({ data: { userId: supSales.id, eventKey: "inquiry.received", inAppEnabled: false, emailEnabled: true } });
    const rule = await db.flagRule.create({
      data: { name: `Off-platform ${T}`, target: "inquiry", conditions: { matchType: "keyword_any", config: { keywords: [`pay-${T}`] } }, severity: "high" },
    });

    const { res, body: out } = await post(
      buyer.jar,
      body({
        productId: targetProduct.publicId,
        quantity: 2000,
        unit: "pieces",
        message: `${MESSAGE} pay-${T}`,
        attachmentUploadIds: [pdf.uploadId, xlsx.uploadId],
        shareBusinessCard: true,
      }),
    );
    expect(res.status).toBe(201);
    expect(out).toMatchObject({
      id: expect.stringMatching(/^INQ-\d+$/),
      status: "sent",
      supplier: { id: target.publicId, slug: target.slug, name: `Target ${T}` },
      product: { id: targetProduct.publicId, slug: targetProduct.slug, name: `Target tote ${T}`, category: { id: cat.id } },
      // The success state links to the buyer's thread (scope C9; unconditional since T5-00 removed the M3 switch).
      threadPath: `/buyer/inquiries/${out.id}`,
    });
    const inq = await db.inquiry.findUniqueOrThrow({ where: { publicId: out.id } });
    expect(inq).toMatchObject({ status: "sent", buyerCompanyId: buyer.company.id, supplierId: target.id, productId: targetProduct.id, createdById: buyer.id, quantity: 2000, unit: "pieces", shareBusinessCard: true, quoteRequested: false });
    expect(inq.lastMessageAt).not.toBeNull();
    const msgs = await db.message.findMany({ where: { threadType: "inquiry", threadId: inq.id } });
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatchObject({ senderId: buyer.id, body: `${MESSAGE} pay-${T}`, attachmentFileIds: [pdf.uploadId, xlsx.uploadId] });
    const files = await db.fileObject.findMany({ where: { id: { in: [pdf.uploadId, xlsx.uploadId] } } });
    for (const f of files) expect(f).toMatchObject({ status: "attached", attachedType: "Message", attachedId: msgs[0]!.id });

    const audit = await db.auditLog.findFirstOrThrow({ where: { action: "inquiry.created", entityId: inq.id } });
    expect(audit).toMatchObject({ actorId: buyer.id, actorRole: "buyer:owner", entityType: "Inquiry", entityPublicId: out.id });
    expect(audit.after).toMatchObject({ status: "sent", supplierId: target.publicId, productId: targetProduct.publicId, attachmentCount: 2, shareBusinessCard: true });
    expect(JSON.stringify(audit.after)).not.toContain(MESSAGE);

    // D11b: the inquiry rule matched and flagged; the inquiry was still delivered.
    const hits = await db.flagHit.findMany({ where: { targetType: "inquiry", targetId: inq.id } });
    expect(hits).toEqual([expect.objectContaining({ ruleId: rule.id, status: "open", matched: `pay-${T}`, productId: null, supplierId: null })]);

    // BR-NOT-01 / BR-NOT-17: owner gets in-app + email; sales opted out of in-app (email only); finance lacks the key.
    const notes = await db.notification.findMany({
      where: { type: "inquiry.received", link: `/supplier/inquiries/${out.id}`, userId: { in: [supOwner.id, supSales.id, supFinance.id] } },
    });
    expect(notes.map((n) => n.userId)).toEqual([supOwner.id]);
    // Security review M2 L-2: fixed text and the public ID in the title (the email subject); the buyer's company name
    // and the product name only in the body, quoted and labelled.
    expect(notes[0]).toMatchObject({
      title: `New inquiry ${out.id}`,
      body: `From: “${buyer.company.name}”\nProduct: “${targetProduct.name}”`,
      link: `/supplier/inquiries/${out.id}`,
    });
    expect(notes[0]!.title).not.toContain(MESSAGE);
    expect(notes[0]!.title).not.toContain(buyer.company.name);
    const mails = await db.emailOutbox.findMany({
      where: { toEmail: { in: [supOwner.email, supSales.email, supFinance.email] }, subject: { contains: out.id } },
    });
    expect(mails.map((m) => m.toEmail).sort()).toEqual([supOwner.email, supSales.email].sort());
    await db.flagRule.update({ where: { id: rule.id }, data: { enabled: false } });

    // UPL-05: the supplier's inquiry viewers may read the attachment; another company may not (IDOR).
    const read = await call(content, `/api/v1/uploads/${xlsx.uploadId}/content`, { jar: supOwner.jar, params: { uploadId: xlsx.uploadId } });
    expect(read.status).toBe(302);
    const outsider = await createBuyer("inq-outsider");
    expect((await call(content, `/api/v1/uploads/${xlsx.uploadId}/content`, { jar: outsider.jar, params: { uploadId: xlsx.uploadId } })).status).toBe(404);
    const otherSup = await memberOf(otherSupplier.id, "owner");
    expect((await call(content, `/api/v1/uploads/${xlsx.uploadId}/content`, { jar: otherSup.jar, params: { uploadId: xlsx.uploadId } })).status).toBe(404);
  });

  it("a legacy inquiry rule stored with hold is recorded as flag and the inquiry is still delivered (reviewer R-4)", async () => {
    const rule = await db.flagRule.create({
      data: { name: `Legacy hold ${T}`, target: "inquiry", action: "hold", conditions: { matchType: "keyword_any", config: { keywords: [`hold-${T}`] } }, severity: "medium" },
    });
    try {
      // This is the FF_TRADE_HOLD off branch (B-70), kept on purpose: production keeps the flag off.
      await withFlag("FF_TRADE_HOLD", false, async () => {
        const { res, body: out } = await post(buyer.jar, body({ message: `${MESSAGE} hold-${T}` }));
        expect(res.status).toBe(201);
        expect(out.status).toBe("sent");
        const inq = await db.inquiry.findUniqueOrThrow({ where: { publicId: out.id } });
        expect(inq.heldAt).toBeNull();
        const hits = await db.flagHit.findMany({ where: { targetType: "inquiry", targetId: inq.id, ruleId: rule.id } });
        expect(hits).toEqual([expect.objectContaining({ action: "flag", status: "open" })]);
      });
      // B-70 approved (FF_TRADE_HOLD on): the same rule holds the inquiry; it keeps its status. A second buyer, so the
      // shared buyer stays under the 5-per-supplier daily limit the other tests rely on.
      const held = await createBuyer("inq-hold-on");
      const { res, body: out } = await post(held.jar, body({ message: `${MESSAGE} hold-${T}` }));
      expect(res.status).toBe(201);
      expect(out.status).toBe("sent");
      const inq = await db.inquiry.findUniqueOrThrow({ where: { publicId: out.id } });
      const hits = await db.flagHit.findMany({ where: { targetType: "inquiry", targetId: inq.id, ruleId: rule.id } });
      expect(hits).toEqual([expect.objectContaining({ action: "hold", status: "open" })]);
      expect(inq.heldAt).not.toBeNull();
      expect(inq.holdFlagHitId).toBe(hits[0]!.id);
    } finally {
      await db.flagRule.update({ where: { id: rule.id }, data: { enabled: false } });
    }
  });

  it("an inquiry without a product or attachments", async () => {
    const { res, body: out } = await post(buyer.jar, body());
    expect(res.status).toBe(201);
    expect(out.product).toBeNull();
  });

  it("422: body schema, unavailable supplier (suspended, unverified, pending, unknown), product not public or of another supplier", async () => {
    for (const b of [
      {},
      body({ message: "too short" }),
      body({ supplierId: "BUY-2001" }),
      body({ quantity: 0 }),
      body({ attachmentUploadIds: [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()] }),
      body({ extra: true }),
    ]) {
      expect((await post(buyer.jar, b)).res.status).toBe(422);
    }
    const suspended = await supplier({ status: "suspended" });
    const unverified = await supplier({ level: "unverified" });
    const pending = await supplier({ status: "pending", level: "unverified" });
    for (const s of [suspended.publicId, unverified.publicId, pending.publicId, "SUP-99999997"]) {
      const r = await post(buyer.jar, body({ supplierId: s }));
      expect(r.res.status, s).toBe(422);
      expect(r.body.error.details.issues[0]).toMatchObject({ path: "supplierId", code: "unavailable" });
    }
    const draft = await product(target.id, cat.id, { status: "draft" });
    for (const p of [otherProduct.publicId, draft.publicId, "PRD-99999997"]) {
      const r = await post(buyer.jar, body({ productId: p }));
      expect(r.res.status, p).toBe(422);
      expect(r.body.error.details.issues[0]).toMatchObject({ path: "productId", code: "unavailable" });
    }
  });

  it("BR-INQ-16: quoteRequested is 422 while FF_PDP_REQUEST_QUOTE is off and stored while it is on", async () => {
    // Off branch kept on purpose: production keeps FF_PDP_REQUEST_QUOTE off (D-31 approves it outside production only).
    await withFlag("FF_PDP_REQUEST_QUOTE", false, async () => {
      const off = await post(buyer.jar, body({ quoteRequested: true }));
      expect(off.res.status).toBe(422);
      expect(off.body.error.details.issues[0]).toMatchObject({ path: "quoteRequested", code: "not_available" });
    });
    await withFlag("FF_PDP_REQUEST_QUOTE", true, async () => {
      const on = await post(buyer.jar, body({ quoteRequested: true }));
      expect(on.res.status).toBe(201);
      expect((await db.inquiry.findUniqueOrThrow({ where: { publicId: on.body.id } })).quoteRequested).toBe(true);
    });
  });

  it("D11d: 409 self_action when the caller belongs to the target supplier", async () => {
    const both = await createUser({});
    const company = await makeBuyerCompany();
    await db.membership.create({ data: { userId: both.id, companyKind: "buyer", buyerCompanyId: company.id, role: "owner" } });
    await db.membership.create({ data: { userId: both.id, companyKind: "supplier", supplierCompanyId: target.id, role: "sales" } });
    const { jar } = await signIn(both.email);
    const r = await post(jar, body());
    expect(r.res.status).toBe(409);
    expect(r.body.error.details.reason).toBe("self_action");
    expect(await db.inquiry.count({ where: { createdById: both.id } })).toBe(0);
  });

  it("attachments: another user's upload (IDOR), wrong purpose or not completed → 422 invalid_upload; already attached → 409 upload_in_use", async () => {
    const other = await createBuyer("inq-other");
    const foreign = await upload(other.jar, "inquiry_attachment", "application/pdf", PDF);
    const r1 = await post(buyer.jar, body({ attachmentUploadIds: [foreign.uploadId] }));
    expect(r1.res.status).toBe(422);
    expect(r1.body.error.details.issues[0]).toMatchObject({ path: "attachmentUploadIds.0", code: "invalid_upload" });
    expect((await db.fileObject.findUniqueOrThrow({ where: { id: foreign.uploadId } })).status).toBe("ready");

    const rfq = await upload(buyer.jar, "rfq_attachment", "application/pdf", PDF);
    expect((await post(buyer.jar, body({ attachmentUploadIds: [rfq.uploadId] }))).res.status).toBe(422);

    const intent = await json(await call(createIntent, "/api/v1/uploads", { jar: buyer.jar, body: { purpose: "inquiry_attachment", fileName: "x.pdf", contentType: "application/pdf", sizeBytes: 10 } }));
    expect((await post(buyer.jar, body({ attachmentUploadIds: [intent.uploadId] }))).res.status).toBe(422);

    const used = await upload(buyer.jar, "inquiry_attachment", "application/pdf", PDF);
    expect((await post(buyer.jar, body({ attachmentUploadIds: [used.uploadId] }))).res.status).toBe(201);
    const again = await post(buyer.jar, body({ attachmentUploadIds: [used.uploadId] }));
    expect(again.res.status).toBe(409);
    expect(again.body.error.details.reason).toBe("upload_in_use");
  });

  it("Idempotency-Key: a repeat replays the first response and creates one inquiry", async () => {
    const key = `inq-${randomUUID()}`;
    const b = body({ message: `${MESSAGE} idem ${T}` });
    // Own buyer: the shared one has already sent this supplier more than B-67's 5 inquiries a day.
    const idemBuyer = await createBuyer("inq-idem");
    const first = await post(idemBuyer.jar, b, { "idempotency-key": key });
    expect(first.res.status).toBe(201);
    const second = await call(send, PATH, { jar: idemBuyer.jar, body: b, headers: { "idempotency-key": key } });
    expect(second.status).toBe(201);
    expect(second.headers.get("idempotent-replayed")).toBe("true");
    expect((await json(second)).id).toBe(first.body.id);
    expect(await db.message.count({ where: { body: `${MESSAGE} idem ${T}` } })).toBe(1);
  });

  it("write rate limit: the 61st request in a minute is 429", async () => {
    const b = await createBuyer("inq-rate");
    let last = 0;
    for (let i = 0; i < 61; i++) last = (await call(send, PATH, { jar: b.jar, body: {} })).status;
    expect(last).toBe(429);
  });
});

describe("BR-FILE-03 XLSX inquiry attachments (UPL-01 / UPL-02)", () => {
  it("XLSX is accepted for inquiry_attachment only; a macro workbook or a mislabelled file is rejected on complete", async () => {
    const ok = await upload(buyer.jar, "inquiry_attachment", XLSX_MIME, XLSX, "Sheet.xlsx");
    expect(ok.status).toBe(200);
    const macro = await upload(buyer.jar, "inquiry_attachment", XLSX_MIME, XLSM, "Macro.xlsx");
    expect(macro.status).toBe(422);
    expect(macro.body.error.details.issues[0]).toMatchObject({ code: "content_mismatch" });
    const fake = await upload(buyer.jar, "inquiry_attachment", XLSX_MIME, PDF, "Fake.xlsx");
    expect(fake.status).toBe(422);
    const wrongPurpose = await upload(buyer.jar, "rfq_attachment", XLSX_MIME, XLSX, "Sheet.xlsx");
    expect(wrongPurpose.status).toBe(422);
    expect(wrongPurpose.body.error.details.issues[0]).toMatchObject({ path: "contentType", code: "content_type_not_allowed" });
  });

  it("security M2 M-1: a VBA project renamed in case or name, or an ActiveX / OLE part, is refused on complete", async () => {
    const vbaRel = '<Relationships><Relationship Id="rId9" Type="http://schemas.microsoft.com/office/2006/relationships/vbaProject" Target="x.bin"/></Relationships>';
    const fixtures = {
      upperCase: zip({ "[Content_Types].xml": "<Types/>", "xl/workbook.xml": "<workbook/>", "xl/VBAPROJECT.BIN": "macro" }),
      renamed: zip({
        "[Content_Types].xml": '<Types><Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/></Types>',
        "xl/workbook.xml": "<workbook/>",
        "xl/_rels/workbook.xml.rels": vbaRel,
        "xl/x.bin": "macro",
      }),
      activeX: zip({ "[Content_Types].xml": "<Types/>", "xl/workbook.xml": "<workbook/>", "xl/activeX/activeX1.xml": "<ax:ocx/>" }),
      ole: zip({
        "[Content_Types].xml": "<Types/>",
        "xl/workbook.xml": "<workbook/>",
        "xl/worksheets/_rels/sheet1.xml.rels":
          '<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/oleObject" Target="../o.dat"/></Relationships>',
        "xl/o.dat": "ole",
      }),
    };
    for (const [label, bytes] of Object.entries(fixtures)) {
      const r = await upload(buyer.jar, "inquiry_attachment", XLSX_MIME, bytes, "Quote.xlsx");
      expect(r.status, label).toBe(422);
      expect(r.body.error.details.issues[0], label).toMatchObject({ code: "content_mismatch" });
      const row = await db.fileObject.findUniqueOrThrow({ where: { id: r.uploadId } });
      expect(row.deletedAt, label).not.toBeNull();
    }
  });

  it("security M2 M-1: the stored and downloaded name carries the verified type's extension (Quote.xlsm → Quote.xlsx)", async () => {
    const r = await upload(buyer.jar, "inquiry_attachment", XLSX_MIME, XLSX, "Quote.xlsm");
    expect(r.status).toBe(200);
    expect(r.body.fileName).toBe("Quote.xlsx");
    expect((await db.fileObject.findUniqueOrThrow({ where: { id: r.uploadId } })).originalName).toBe("Quote.xlsx");
    const pdf = await upload(buyer.jar, "inquiry_attachment", "application/pdf", PDF, "invoice.html");
    expect(pdf.body.fileName).toBe("invoice.pdf");
    // A row stored before the fix keeps its name in the database but is served under the bound name.
    await db.fileObject.update({ where: { id: r.uploadId }, data: { originalName: "Legacy.xlsm" } });
    const read = await call(content, `/api/v1/uploads/${r.uploadId}/content`, { jar: buyer.jar, params: { uploadId: r.uploadId } });
    expect(read.status).toBe(302);
    const local = await call(localGet, read.headers.get("location")!, { params: { uploadId: r.uploadId } });
    expect(local.status).toBe(200);
    expect(local.headers.get("content-disposition")).toContain('filename="Legacy.xlsx"');
  });
});

describe("INQ-01 daily limits (B-67 (b), approved D-31, no flag)", () => {
  /** Inquiries the buyer company sent earlier, written directly (no notifications): `ageHours` ago. */
  async function earlier(buyerCompanyId: string, createdById: string, supplierId: string, n: number, ageHours = 1) {
    const createdAt = new Date(Date.now() - ageHours * 3_600_000);
    await db.inquiry.createMany({
      data: Array.from({ length: n }, () => ({
        id: randomUUID(),
        buyerCompanyId,
        supplierId,
        createdById,
        status: "sent" as const,
        createdAt,
        lastMessageAt: createdAt,
      })),
    });
  }

  it("5 per buyer and supplier in 24 h: the 6th is 429 inquiry_supplier_daily_limit with Retry-After; nothing written", async () => {
    const company = await makeBuyerCompany();
    const owner = await buyerMemberOf(company.id, "owner");
    await earlier(company.id, owner.id, target.id, 4);
    await earlier(company.id, owner.id, target.id, 10, 25); // older than 24 h: not counted
    expect((await post(owner.jar, body())).res.status).toBe(201);
    const before = await db.inquiry.count({ where: { buyerCompanyId: company.id } });
    const sixth = await post(owner.jar, body());
    expect(sixth.res.status).toBe(429);
    expect(sixth.body.error.code).toBe("RATE_LIMITED");
    expect(sixth.body.error.details).toMatchObject({ reason: "inquiry_supplier_daily_limit", limit: 5 });
    expect(sixth.body.error.message).toMatch(/5 inquiries a day to the same supplier/);
    const wait = Number(sixth.res.headers.get("retry-after"));
    expect(wait).toBeGreaterThan(22 * 3600);
    expect(wait).toBeLessThanOrEqual(23 * 3600 + 60);
    expect(await db.inquiry.count({ where: { buyerCompanyId: company.id } })).toBe(before);
    // Another supplier is still fine.
    expect((await post(owner.jar, body({ supplierId: otherSupplier.publicId }))).res.status).toBe(201);
  });

  it("50 per buyer company in 24 h across suppliers and members: the 51st is 429 inquiry_daily_limit", async () => {
    const company = await makeBuyerCompany();
    const owner = await buyerMemberOf(company.id, "owner");
    const manager = await buyerMemberOf(company.id, "manager");
    const fillers = [];
    for (let i = 0; i < 10; i++) fillers.push(await supplier());
    for (const f of fillers) await earlier(company.id, owner.id, f.id, 5);
    const res = await post(manager.jar, body());
    expect(res.res.status).toBe(429);
    expect(res.body.error.details).toMatchObject({ reason: "inquiry_daily_limit", limit: 50 });
    expect(res.res.headers.get("retry-after")).toMatch(/^\d+$/);
  });
});
