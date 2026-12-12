// INQ-02…10 buyer inquiries (T3-10; WF-019). Real route handlers, real PostgreSQL. Covers: roles × endpoints
// (buyer.inquiries.view / .write), cross-company IDOR → 404, internal notes never returned or counted (BR-INQ-09), held
// messages (FF_TRADE_HOLD, B-70), 409 invalid_state_transition with details, one audit row per state change, read
// receipts audit (B-76 default), notifications incl. flag-off behaviour (BR-NOT-21 / FF_NOTIFY_INQUIRY_MESSAGES,
// BR-NOT-20 / FF_NOTIFY_TRADE_EVENTS), FF_INQUIRY_STATUS_AUTOMATION off/on, attachments (BR-FILE-03, ADR-009 item 4),
// D-09 message rules and the INQ-01 hold on delivery, impersonation read-only, Idempotency-Key and the 60/min write limit.
// Every fixture carries a 16-letter random token; nothing relies on seed rows.
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { GET as list, POST as send } from "../../apps/web/src/app/api/v1/buyer/inquiries/route";
import { GET as detail } from "../../apps/web/src/app/api/v1/buyer/inquiries/[inquiryId]/route";
import { GET as messages, POST as postMessage } from "../../apps/web/src/app/api/v1/buyer/inquiries/[inquiryId]/messages/route";
import { POST as markRead } from "../../apps/web/src/app/api/v1/buyer/inquiries/[inquiryId]/read/route";
import { POST as requestQuote } from "../../apps/web/src/app/api/v1/buyer/inquiries/[inquiryId]/request-quotation/route";
import { POST as closeInq } from "../../apps/web/src/app/api/v1/buyer/inquiries/[inquiryId]/close/route";
import { POST as report } from "../../apps/web/src/app/api/v1/buyer/inquiries/[inquiryId]/report/route";
import { POST as convert } from "../../apps/web/src/app/api/v1/buyer/inquiries/[inquiryId]/convert-to-rfq/route";
import { POST as startImp } from "../../apps/web/src/app/api/v1/admin/impersonation/route";
import { resetFlagCache } from "../../apps/web/src/server/flags";
import { call, createBuyer, db, json, type Jar, type Json } from "./_helpers";
import { buyerMemberOf, buyerTeam, makeBuyerCompany } from "./_buyer";
import { category, product, supplier } from "./_catalog";
import { staff, withFlag } from "./_products";
import { memberOf } from "./_supplier";
import { staffWith2fa } from "./_staff";

afterEach(() => resetFlagCache());
afterAll(async () => db.$disconnect());

/** 16 random lowercase letters (unique fixture names, keywords and search terms). */
const token16 = () => Array.from(randomBytes(16), (b) => String.fromCharCode(97 + (b % 26))).join("");
const T = token16();
const BASE = "/api/v1/buyer/inquiries";

type Status = "sent" | "awaiting_supplier" | "replied" | "quoted" | "closed" | "converted_rfq" | "converted_order";

async function world() {
  const cat = await category();
  const sup = await supplier({ legalName: `Supplier ${T} ${token16()} Ltd (fictional)` });
  const prod = await product(sup.id, cat.id, { name: `Tote ${T} ${token16()}` });
  const [supOwner, supSales, supFinance] = await Promise.all([
    memberOf(sup.id, "owner"),
    memberOf(sup.id, "sales"),
    memberOf(sup.id, "finance"),
  ]);
  const team = await buyerTeam();
  return { cat, sup, prod, supOwner, supSales, supFinance, ...team };
}
type World = Awaited<ReturnType<typeof world>>;

/** An inquiry as INQ-01 leaves it (first buyer message), then moved to `status` by fixture setup. */
async function makeInquiry(w: World, o: { status?: Status; body?: string; productId?: string | null; by?: string } = {}) {
  const id = randomUUID();
  const by = o.by ?? w.owner.id;
  const created = new Date(Date.now() - 60_000);
  const inq = await db.inquiry.create({
    data: {
      id,
      buyerCompanyId: w.company.id,
      supplierId: w.sup.id,
      productId: o.productId === undefined ? w.prod.id : o.productId,
      createdById: by,
      quantity: 2000,
      unit: "pcs",
      status: o.status ?? "sent",
      lastMessageAt: created,
      createdAt: created,
    },
  });
  await db.message.create({
    data: { id: randomUUID(), threadType: "inquiry", threadId: id, senderId: by, body: o.body ?? `First message ${T}`, attachmentFileIds: [], createdAt: created },
  });
  return inq;
}

async function supplierMessage(inquiryId: string, senderId: string, o: { internal?: boolean; held?: boolean; body?: string; files?: string[]; at?: Date } = {}) {
  return db.message.create({
    data: {
      id: randomUUID(),
      threadType: "inquiry",
      threadId: inquiryId,
      senderId,
      body: o.body ?? `Supplier says ${token16()}`,
      isInternal: o.internal ?? false,
      heldAt: o.held ? new Date() : null,
      attachmentFileIds: o.files ?? [],
      createdAt: o.at ?? new Date(),
    },
  });
}

async function inquiryUpload(ownerId: string, o: { purpose?: string; status?: string; attachedTo?: string } = {}) {
  const id = randomUUID();
  return db.fileObject.create({
    data: {
      id,
      storageKey: `private/${o.purpose ?? "inquiry_attachment"}/${id}.pdf`,
      driver: "local",
      visibility: "private",
      mime: "application/pdf",
      sizeBytes: 2048,
      sha256: id.replace(/-/g, "").padEnd(64, "0"),
      originalName: `spec-${T}.pdf`,
      purpose: o.purpose ?? "inquiry_attachment",
      status: o.attachedTo ? "attached" : (o.status ?? "ready"),
      attachedType: o.attachedTo ? "Message" : null,
      attachedId: o.attachedTo ?? null,
      ownerId,
    },
  });
}

const path = (id: string, suffix = "") => `${BASE}/${id}${suffix}`;
const get = (h: typeof detail, jar: Jar | undefined, id: string, suffix = "", query = "") =>
  call(h, `${path(id, suffix)}${query}`, { jar, params: { inquiryId: id } });
const post = (h: typeof postMessage, jar: Jar | undefined, id: string, suffix: string, body?: unknown, headers: Record<string, string> = {}) =>
  call(h, path(id, suffix), { jar, method: "POST", body: body ?? {}, params: { inquiryId: id }, headers });
const auditRows = (entityId: string) => db.auditLog.findMany({ where: { entityId }, orderBy: { createdAt: "asc" } });
const notesOf = (userId: string, type: string) => db.notification.findMany({ where: { userId, type } });

// ---- INQ-02 ---------------------------------------------------------------------------------------------------------

describe("INQ-02 list", () => {
  it("roles: guest 401, supplier-only 403, staff 403, buyer owner/manager/viewer 200 with the company's rows only", async () => {
    const w = await world();
    const mine = await makeInquiry(w);
    const otherCo = await makeBuyerCompany();
    const stranger = await buyerMemberOf(otherCo.id, "owner");
    const ops = await staff("operations");
    expect((await call(list, BASE)).status).toBe(401);
    expect((await call(list, BASE, { jar: w.supOwner.jar })).status).toBe(403);
    expect((await call(list, BASE, { jar: ops.jar })).status).toBe(403);
    for (const m of [w.owner, w.manager, w.viewer]) {
      const r = await call(list, BASE, { jar: m.jar });
      expect(r.status).toBe(200);
      expect((await json(r)).items.map((i: { id: string }) => i.id)).toEqual([mine.publicId]);
    }
    const r = await json(await call(list, BASE, { jar: stranger.jar }));
    expect(r.items).toEqual([]);
    expect(r.counts.all).toBe(0);
  });

  it("tabs, counts, status filter, search and paging; internal notes and held messages never count as unread", async () => {
    const w = await world();
    const sent = await makeInquiry(w, { status: "sent" });
    const replied = await makeInquiry(w, { status: "replied" });
    const quoted = await makeInquiry(w, { status: "quoted" });
    const closed = await makeInquiry(w, { status: "closed" });
    const converted = await makeInquiry(w, { status: "converted_rfq" });
    await supplierMessage(replied.id, w.supSales.id); // unread supplier reply
    await supplierMessage(quoted.id, w.supSales.id, { internal: true }); // internal note: never counts
    await supplierMessage(sent.id, w.supSales.id, { held: true }); // held: hidden from the buyer
    const r = await json(await call(list, BASE, { jar: w.viewer.jar }));
    expect(r.counts).toEqual({ all: 5, unread: 1, awaiting_supplier: 1, replied: 2, closed: 2 });
    const byId = new Map(r.items.map((i: { id: string }) => [i.id, i]));
    expect((byId.get(replied.publicId) as { unreadCount: number }).unreadCount).toBe(1);
    expect((byId.get(quoted.publicId) as { unreadCount: number }).unreadCount).toBe(0);
    expect((byId.get(sent.publicId) as { lastMessage: { side: string } }).lastMessage.side).toBe("buyer");
    const item = byId.get(replied.publicId) as Json;
    expect(item.supplier).toMatchObject({ id: w.sup.publicId, verificationLevel: "verified" });
    expect(item.product).toMatchObject({ id: w.prod.publicId, public: true });
    expect(item.lastMessage.side).toBe("supplier");

    const tab = async (q: string) => (await json(await call(list, `${BASE}?${q}`, { jar: w.viewer.jar }))).items.map((i: { id: string }) => i.id).sort();
    expect(await tab("tab=unread")).toEqual([replied.publicId]);
    expect(await tab("tab=awaiting_supplier")).toEqual([sent.publicId]);
    expect(await tab("tab=replied")).toEqual([replied.publicId, quoted.publicId].sort());
    expect(await tab("tab=closed")).toEqual([closed.publicId, converted.publicId].sort());
    expect(await tab("status=closed&status=quoted")).toEqual([closed.publicId, quoted.publicId].sort());
    expect(await tab(`q=${closed.publicId}`)).toEqual([closed.publicId]);
    expect((await tab(`q=${encodeURIComponent(w.sup.legalName.slice(0, 30))}`)).length).toBe(5);
    expect(await tab("q=%25%25")).toEqual([]); // LIKE wildcards are literal

    const p1 = await json(await call(list, `${BASE}?limit=2`, { jar: w.viewer.jar }));
    expect(p1.items).toHaveLength(2);
    const p2 = await json(await call(list, `${BASE}?limit=2&cursor=${p1.nextCursor}`, { jar: w.viewer.jar }));
    const p3 = await json(await call(list, `${BASE}?limit=2&cursor=${p2.nextCursor}`, { jar: w.viewer.jar }));
    expect(p3.nextCursor).toBeNull();
    expect(new Set([...p1.items, ...p2.items, ...p3.items].map((i: { id: string }) => i.id)).size).toBe(5);
    expect((await call(list, `${BASE}?tab=nope`, { jar: w.viewer.jar })).status).toBe(422);
    expect((await call(list, `${BASE}?cursor=garbage`, { jar: w.viewer.jar })).status).toBe(422);
  });
});

// ---- INQ-03 ---------------------------------------------------------------------------------------------------------

describe("INQ-03 detail", () => {
  it("context panel: requirements, attachments without internal-note files, quotation cards without drafts, RFQ, actions per role", async () => {
    const w = await world();
    const inq = await makeInquiry(w, { status: "quoted", body: `We need 2,000 totes ${T}` });
    const pub = await inquiryUpload(w.supSales.id);
    const internalFile = await inquiryUpload(w.supSales.id);
    const pubMsg = await supplierMessage(inq.id, w.supSales.id, { files: [pub.id] });
    await supplierMessage(inq.id, w.supSales.id, { internal: true, files: [internalFile.id] });
    await db.fileObject.update({ where: { id: pub.id }, data: { attachedType: "Message", attachedId: pubMsg.id, status: "attached" } });
    const mk = (status: "draft" | "submitted") =>
      db.quotation.create({
        data: {
          id: randomUUID(), supplierId: w.sup.id, buyerCompanyId: w.company.id, inquiryId: inq.id, quantity: 2000, unit: "pcs",
          unitPriceMinor: 150n, totalMinor: 300_000n, currency: "USD", validUntil: new Date("2099-12-31"), status,
          submittedAt: status === "draft" ? null : new Date(),
        },
      });
    const submitted = await mk("submitted");
    await mk("draft");
    const rfq = await db.rfq.create({
      data: { id: randomUUID(), buyerCompanyId: w.company.id, createdById: w.owner.id, title: `From ${inq.publicId}`, sourceInquiryId: inq.id },
    });

    const v = await json(await get(detail, w.viewer.jar, inq.publicId));
    expect(v.id).toBe(inq.publicId);
    expect(v.requirements).toBe(`We need 2,000 totes ${T}`);
    expect(v.attachments.map((a: { uploadId: string }) => a.uploadId)).toEqual([pub.id]);
    expect(v.attachments[0].contentUrl).toBe(`/api/v1/uploads/${pub.id}/content`);
    expect(v.quotations).toHaveLength(1);
    expect(v.quotations[0]).toMatchObject({ id: submitted.publicId, status: "submitted", total: { amountMinor: 300000, currency: "USD" }, validUntil: "2099-12-31" });
    expect(v.rfq).toEqual({ id: rfq.publicId, status: "draft" });
    expect(v.order).toBeNull();
    expect(v.actions).toEqual({ message: false, requestQuotation: false, convertToRfq: false, close: false, report: false });
    const o = await json(await get(detail, w.owner.jar, inq.publicId));
    expect(o.actions).toEqual({ message: true, requestQuotation: true, convertToRfq: true, close: true, report: true });

    await db.inquiry.update({ where: { id: inq.id }, data: { status: "converted_rfq" } });
    const c = await json(await get(detail, w.manager.jar, inq.publicId));
    expect(c.actions).toEqual({ message: true, requestQuotation: false, convertToRfq: false, close: false, report: true });
  });

  it("IDOR and unknown ids: another company, soft-deleted, unknown and malformed ids are 404; supplier member 403", async () => {
    const w = await world();
    const inq = await makeInquiry(w);
    const otherCo = await makeBuyerCompany();
    const stranger = await buyerMemberOf(otherCo.id, "owner");
    expect((await get(detail, stranger.jar, inq.publicId)).status).toBe(404);
    expect((await get(detail, w.supOwner.jar, inq.publicId)).status).toBe(403);
    expect((await get(detail, w.owner.jar, "INQ-99999999")).status).toBe(404);
    expect((await get(detail, w.owner.jar, "not-an-id")).status).toBe(404);
    await db.inquiry.update({ where: { id: inq.id }, data: { deletedAt: new Date() } });
    expect((await get(detail, w.owner.jar, inq.publicId)).status).toBe(404);
  });
});

// ---- INQ-04 ---------------------------------------------------------------------------------------------------------

describe("INQ-04 messages", () => {
  it("never returns internal notes or held supplier messages; newest page first, oldest first within a page", async () => {
    const w = await world();
    const inq = await makeInquiry(w);
    const base = Date.now();
    const a = await supplierMessage(inq.id, w.supSales.id, { body: `reply A ${T}`, at: new Date(base + 1000) });
    const note = await supplierMessage(inq.id, w.supSales.id, { internal: true, body: `secret ${T}`, at: new Date(base + 2000) });
    const held = await supplierMessage(inq.id, w.supSales.id, { held: true, body: `held ${T}`, at: new Date(base + 3000) });
    const b = await supplierMessage(inq.id, w.supOwner.id, { body: `reply B ${T}`, at: new Date(base + 4000) });

    const all = await json(await get(messages, w.viewer.jar, inq.publicId, "/messages"));
    const ids = all.items.map((m: { id: string }) => m.id);
    expect(ids).not.toContain(note.id);
    expect(ids).not.toContain(held.id);
    expect(JSON.stringify(all)).not.toContain(`secret ${T}`);
    expect(ids.slice(-2)).toEqual([a.id, b.id]);
    expect(all.items[0]).toMatchObject({ side: "buyer", isInternal: false });
    expect(all.items[0].sender).toMatchObject({ id: w.owner.id });
    const last = all.items[all.items.length - 1];
    expect(last).toMatchObject({ side: "supplier", isMine: false, isInternal: false, readAt: null });
    expect(last.sender.id).toBeNull();

    const p1 = await json(await get(messages, w.viewer.jar, inq.publicId, "/messages", "?limit=2"));
    expect(p1.items.map((m: { id: string }) => m.id)).toEqual([a.id, b.id]);
    const p2 = await json(await get(messages, w.viewer.jar, inq.publicId, "/messages", `?limit=2&cursor=${p1.nextCursor}`));
    expect(p2.items).toHaveLength(1);
    expect(p2.nextCursor).toBeNull();

    const otherCo = await makeBuyerCompany();
    const stranger = await buyerMemberOf(otherCo.id, "viewer");
    expect((await get(messages, stranger.jar, inq.publicId, "/messages")).status).toBe(404);
  });
});

// ---- INQ-05 ---------------------------------------------------------------------------------------------------------

describe("INQ-05 send message", () => {
  it("owner/manager 201 with an audit row; viewer 403; other company 404; closed 409; converted allowed", async () => {
    const w = await world();
    const inq = await makeInquiry(w, { status: "replied" });
    const r = await post(postMessage, w.manager.jar, inq.publicId, "/messages", { body: `Follow-up ${T}` });
    expect(r.status).toBe(201);
    const out = await json(r);
    expect(out.message).toMatchObject({ body: `Follow-up ${T}`, side: "buyer", isMine: true, isInternal: false });
    // B-05 approved (FF_INQUIRY_STATUS_AUTOMATION on): a buyer message after Replied → Awaiting Supplier, audited as
    // the sender's move.
    expect(out.inquiry).toMatchObject({ id: inq.publicId, status: "awaiting_supplier" });
    const audits = await auditRows(inq.id);
    expect(audits.map((a) => [a.action, a.actorRole])).toEqual([
      ["inquiry.message_sent", "buyer:manager"],
      ["inquiry.awaiting_supplier", "buyer:manager"],
    ]);

    expect((await post(postMessage, w.viewer.jar, inq.publicId, "/messages", { body: "x" })).status).toBe(403);
    const stranger = await createBuyer("inq-stranger");
    expect((await post(postMessage, stranger.jar, inq.publicId, "/messages", { body: "x" })).status).toBe(404);
    expect((await post(postMessage, w.owner.jar, inq.publicId, "/messages", { body: "" })).status).toBe(422);

    const closed = await makeInquiry(w, { status: "closed" });
    const c = await post(postMessage, w.owner.jar, closed.publicId, "/messages", { body: `late ${T}` });
    expect(c.status).toBe(409);
    expect((await json(c)).error.details).toMatchObject({ reason: "invalid_state_transition", currentStatus: "closed", attemptedAction: "message", entity: "inquiry" });
    expect(await db.message.count({ where: { threadId: closed.id } })).toBe(1);

    const converted = await makeInquiry(w, { status: "converted_rfq" });
    expect((await post(postMessage, w.owner.jar, converted.publicId, "/messages", { body: `still here ${T}` })).status).toBe(201);
  });

  it("BR-NOT-21: FF_NOTIFY_INQUIRY_MESSAGES off → no supplier notice; on → supplier members with supplier.inquiries.view", async () => {
    const w = await world();
    const inq = await makeInquiry(w);
    await withFlag("FF_NOTIFY_INQUIRY_MESSAGES", false, async () => {
      expect((await post(postMessage, w.owner.jar, inq.publicId, "/messages", { body: `off ${T}` })).status).toBe(201);
    });
    for (const u of [w.supOwner, w.supSales, w.supFinance]) expect(await notesOf(u.id, "inquiry.buyer_message")).toHaveLength(0);
    await withFlag("FF_NOTIFY_INQUIRY_MESSAGES", true, async () => {
      expect((await post(postMessage, w.owner.jar, inq.publicId, "/messages", { body: `on ${T}` })).status).toBe(201);
    });
    expect(await notesOf(w.supOwner.id, "inquiry.buyer_message")).toHaveLength(1);
    expect(await notesOf(w.supSales.id, "inquiry.buyer_message")).toHaveLength(1);
    expect(await notesOf(w.supFinance.id, "inquiry.buyer_message")).toHaveLength(0); // Finance: no supplier.inquiries.view
    expect((await notesOf(w.supSales.id, "inquiry.buyer_message"))[0]!.link).toBe(`/supplier/inquiries/${inq.publicId}`);
  });

  it("FF_INQUIRY_STATUS_AUTOMATION on (B-05): a message on a replied inquiry → awaiting_supplier with one audit row", async () => {
    const w = await world();
    const inq = await makeInquiry(w, { status: "replied" });
    const sent = await makeInquiry(w, { status: "sent" });
    await withFlag("FF_INQUIRY_STATUS_AUTOMATION", true, async () => {
      const out = await json(await post(postMessage, w.owner.jar, inq.publicId, "/messages", { body: `auto ${T}` }));
      expect(out.inquiry.status).toBe("awaiting_supplier");
      expect((await json(await post(postMessage, w.owner.jar, sent.publicId, "/messages", { body: `auto2 ${T}` }))).inquiry.status).toBe("sent");
    });
    const actions = (await auditRows(inq.id)).map((a) => a.action);
    expect(actions).toEqual(["inquiry.message_sent", "inquiry.awaiting_supplier"]);
    expect((await auditRows(sent.id)).map((a) => a.action)).toEqual(["inquiry.message_sent"]);

    // Off branch kept on purpose: production keeps FF_INQUIRY_STATUS_AUTOMATION off, and then the status is unchanged.
    const offInq = await makeInquiry(w, { status: "replied" });
    await withFlag("FF_INQUIRY_STATUS_AUTOMATION", false, async () => {
      expect((await json(await post(postMessage, w.owner.jar, offInq.publicId, "/messages", { body: `off ${T}` }))).inquiry.status).toBe("replied");
    });
    expect((await auditRows(offInq.id)).map((a) => a.action)).toEqual(["inquiry.message_sent"]);
  });

  it("attachments: own ready inquiry_attachment attaches; foreign, wrong purpose, pending → 422; attached elsewhere → 409", async () => {
    const w = await world();
    const inq = await makeInquiry(w);
    const ok = await inquiryUpload(w.owner.id);
    const r = await post(postMessage, w.owner.jar, inq.publicId, "/messages", { body: `file ${T}`, attachmentUploadIds: [ok.id] });
    expect(r.status).toBe(201);
    const out = await json(r);
    expect(out.message.attachments).toEqual([
      { uploadId: ok.id, fileName: `spec-${T}.pdf`, contentType: "application/pdf", sizeBytes: 2048, contentUrl: `/api/v1/uploads/${ok.id}/content` },
    ]);
    expect(await db.fileObject.findUniqueOrThrow({ where: { id: ok.id } })).toMatchObject({ status: "attached", attachedType: "Message", attachedId: out.message.id });

    const foreign = await inquiryUpload(w.manager.id);
    const wrongPurpose = await inquiryUpload(w.owner.id, { purpose: "ticket_attachment" });
    const pending = await inquiryUpload(w.owner.id, { status: "pending" });
    for (const f of [foreign, wrongPurpose, pending]) {
      const bad = await post(postMessage, w.owner.jar, inq.publicId, "/messages", { body: `bad ${T}`, attachmentUploadIds: [f.id] });
      expect(bad.status).toBe(422);
      expect((await json(bad)).error.details.issues[0]).toMatchObject({ path: "attachmentUploadIds.0", code: "invalid_upload" });
    }
    const reused = await post(postMessage, w.owner.jar, inq.publicId, "/messages", { body: `again ${T}`, attachmentUploadIds: [ok.id] });
    expect(reused.status).toBe(409);
    expect((await json(reused)).error.details.reason).toBe("upload_in_use");
    expect(await db.message.count({ where: { threadId: inq.id } })).toBe(2);
  });

  it("D-09 message rules: hold recorded as flag and delivered while FF_TRADE_HOLD is off; held and not notified when on", async () => {
    const w = await world();
    const inq = await makeInquiry(w);
    const kw = token16();
    const rule = await db.flagRule.create({
      data: { name: `Message hold ${kw}`, target: "message", action: "hold", conditions: { matchType: "keyword_any", config: { keywords: [kw] } }, severity: "high" },
    });
    try {
      await withFlag("FF_NOTIFY_INQUIRY_MESSAGES", true, async () => {
        // Off branch kept on purpose: FF_TRADE_HOLD (B-70) is approved but production keeps it off.
        await withFlag("FF_TRADE_HOLD", false, async () => {
          const off = await json(await post(postMessage, w.owner.jar, inq.publicId, "/messages", { body: `pay me at ${kw}` }));
          const offHit = await db.flagHit.findFirstOrThrow({ where: { ruleId: rule.id, targetId: off.message.id } });
          expect(offHit).toMatchObject({ targetType: "message", action: "flag", status: "open" });
          expect((await db.message.findUniqueOrThrow({ where: { id: off.message.id } })).heldAt).toBeNull();
          expect(await notesOf(w.supSales.id, "inquiry.buyer_message")).toHaveLength(1);
        });

        // B-70 approved (FF_TRADE_HOLD on): the message is held and not notified.
        const on = await json(await post(postMessage, w.owner.jar, inq.publicId, "/messages", { body: `again ${kw}` }));
        const m = await db.message.findUniqueOrThrow({ where: { id: on.message.id } });
        const hit = await db.flagHit.findFirstOrThrow({ where: { ruleId: rule.id, targetId: on.message.id } });
        expect(hit.action).toBe("hold");
        expect(m.heldAt).not.toBeNull();
        expect(m.holdFlagHitId).toBe(hit.id);
        expect(await notesOf(w.supSales.id, "inquiry.buyer_message")).toHaveLength(1); // no second notice
        // The sender's company still sees its held message.
        const thread = await json(await get(messages, w.viewer.jar, inq.publicId, "/messages"));
        expect(thread.items.map((x: { id: string }) => x.id)).toContain(on.message.id);
      });
    } finally {
      await db.flagRule.update({ where: { id: rule.id }, data: { enabled: false } });
    }
  });

  it("Idempotency-Key replays the first response; impersonation is read-only (403); 60/min write limit → 429", async () => {
    const w = await world();
    const inq = await makeInquiry(w);
    const key = `inq05-${randomUUID()}`;
    const first = await json(await post(postMessage, w.owner.jar, inq.publicId, "/messages", { body: `idem ${T}` }, { "idempotency-key": key }));
    const again = await post(postMessage, w.owner.jar, inq.publicId, "/messages", { body: `idem ${T}` }, { "idempotency-key": key });
    expect(again.headers.get("idempotent-replayed")).toBe("true");
    expect((await json(again)).message.id).toBe(first.message.id);
    expect(await db.message.count({ where: { threadId: inq.id, body: `idem ${T}` } })).toBe(1);

    const sa = await staffWith2fa(["super_admin"]);
    expect((await call(startImp, "/api/v1/admin/impersonation", { jar: sa.jar, body: { targetUserId: w.manager.id, reason: `Fictional case ${T}` } })).status).toBe(201);
    expect((await get(detail, sa.jar, inq.publicId)).status).toBe(200); // reads as the buyer
    const imp = await post(postMessage, sa.jar, inq.publicId, "/messages", { body: `as buyer ${T}` });
    expect(imp.status).toBe(403);
    expect((await json(imp)).error.details.reason).toBe("impersonation_read_only");
    for (const [h, s] of [[markRead, "/read"], [requestQuote, "/request-quotation"], [closeInq, "/close"]] as const) {
      expect((await post(h, sa.jar, inq.publicId, s)).status).toBe(403);
    }
    expect((await post(report, sa.jar, inq.publicId, "/report", { reason: "spam" })).status).toBe(403);

    const b = await createBuyer("inq05-rate");
    let last = 0;
    for (let i = 0; i < 61; i++) last = (await post(postMessage, b.jar, inq.publicId, "/messages", {})).status;
    expect(last).toBe(429);
  });
});

// ---- INQ-06 ---------------------------------------------------------------------------------------------------------

describe("INQ-06 read receipts", () => {
  it("viewer marks supplier messages read (audit row), repeat is a no-op, internal notes and held messages untouched", async () => {
    const w = await world();
    const inq = await makeInquiry(w);
    const s1 = await supplierMessage(inq.id, w.supSales.id);
    const s2 = await supplierMessage(inq.id, w.supOwner.id);
    const note = await supplierMessage(inq.id, w.supSales.id, { internal: true });
    const held = await supplierMessage(inq.id, w.supSales.id, { held: true });
    const r = await post(markRead, w.viewer.jar, inq.publicId, "/read");
    expect(r.status).toBe(200);
    expect(await json(r)).toEqual({ inquiryId: inq.publicId, markedCount: 2, status: "sent" });
    for (const id of [s1.id, s2.id]) expect((await db.message.findUniqueOrThrow({ where: { id } })).readAt).not.toBeNull();
    for (const id of [note.id, held.id]) expect((await db.message.findUniqueOrThrow({ where: { id } })).readAt).toBeNull();
    // The buyer's own first message stays unread for the supplier.
    expect(await db.message.count({ where: { threadId: inq.id, senderId: w.owner.id, readAt: { not: null } } })).toBe(0);
    expect((await json(await post(markRead, w.viewer.jar, inq.publicId, "/read"))).markedCount).toBe(0);
    // BR-GEN-24 (B-76, approved D-31): read receipts are per-user UI state, so no audit row is written.
    expect(await auditRows(inq.id)).toEqual([]);
    const msgs = await json(await get(messages, w.owner.jar, inq.publicId, "/messages"));
    expect(msgs.items.filter((m: { side: string; readAt: string | null }) => m.side === "supplier" && m.readAt)).toHaveLength(2);

    const stranger = await createBuyer("inq06-stranger");
    expect((await post(markRead, stranger.jar, inq.publicId, "/read")).status).toBe(404);
    expect((await post(markRead, w.supOwner.jar, inq.publicId, "/read")).status).toBe(403);
  });
});

// ---- INQ-07 ---------------------------------------------------------------------------------------------------------

describe("INQ-07 request quotation", () => {
  it("open inquiry: marker set, status unchanged, audit row, supplier members notified; closed 409; viewer 403; IDOR 404", async () => {
    const w = await world();
    const inq = await makeInquiry(w, { status: "replied" });
    const r = await post(requestQuote, w.owner.jar, inq.publicId, "/request-quotation");
    expect(r.status).toBe(200);
    const out = await json(r);
    expect(out).toMatchObject({ id: inq.publicId, status: "replied", quoteRequested: true });
    expect((await auditRows(inq.id)).map((a) => a.action)).toEqual(["inquiry.quotation_requested"]);
    expect(await notesOf(w.supOwner.id, "inquiry.quotation_requested")).toHaveLength(1);
    expect(await notesOf(w.supSales.id, "inquiry.quotation_requested")).toHaveLength(1);
    expect(await notesOf(w.supFinance.id, "inquiry.quotation_requested")).toHaveLength(0);

    expect((await post(requestQuote, w.viewer.jar, inq.publicId, "/request-quotation")).status).toBe(403);
    const stranger = await createBuyer("inq07-stranger");
    expect((await post(requestQuote, stranger.jar, inq.publicId, "/request-quotation")).status).toBe(404);
    for (const status of ["closed", "converted_rfq"] as const) {
      const done = await makeInquiry(w, { status });
      const c = await post(requestQuote, w.owner.jar, done.publicId, "/request-quotation");
      expect(c.status).toBe(409);
      expect((await json(c)).error.details).toMatchObject({ currentStatus: status, attemptedAction: "request_quotation", entity: "inquiry" });
      expect(await auditRows(done.id)).toHaveLength(0);
    }
  });
});

// ---- INQ-09 ---------------------------------------------------------------------------------------------------------

describe("INQ-09 close", () => {
  it("open → closed with closedAt/closedBy and exactly one audit row; repeat 409; supplier told (FF_NOTIFY_TRADE_EVENTS, B-68)", async () => {
    const w = await world();
    const inq = await makeInquiry(w, { status: "quoted" });
    const r = await post(closeInq, w.manager.jar, inq.publicId, "/close");
    expect(r.status).toBe(200);
    const out = await json(r);
    expect(out).toMatchObject({ id: inq.publicId, status: "closed" });
    expect(out.closedAt).not.toBeNull();
    expect(out.actions).toMatchObject({ close: false, message: false, convertToRfq: false, report: true });
    const row = await db.inquiry.findUniqueOrThrow({ where: { id: inq.id } });
    expect(row.closedById).toBe(w.manager.id);
    const audits = await auditRows(inq.id);
    expect(audits.map((a) => a.action)).toEqual(["inquiry.closed"]);
    expect(audits[0]!.before).toMatchObject({ status: "quoted" });
    expect(audits[0]!.after).toMatchObject({ status: "closed" });
    expect(await notesOf(w.supSales.id, "inquiry.closed_supplier")).toHaveLength(1);

    const again = await post(closeInq, w.manager.jar, inq.publicId, "/close");
    expect(again.status).toBe(409);
    expect((await json(again)).error.details).toMatchObject({ reason: "invalid_state_transition", currentStatus: "closed", attemptedAction: "close", entity: "inquiry" });
    expect(await auditRows(inq.id)).toHaveLength(1);

    expect((await post(closeInq, w.viewer.jar, inq.publicId, "/close")).status).toBe(403);
    const stranger = await createBuyer("inq09-stranger");
    const other = await makeInquiry(w);
    expect((await post(closeInq, stranger.jar, other.publicId, "/close")).status).toBe(404);
    expect((await db.inquiry.findUniqueOrThrow({ where: { id: other.id } })).status).toBe("sent");
  });

  it("FF_NOTIFY_TRADE_EVENTS on (BR-NOT-20): the supplier members are told", async () => {
    const w = await world();
    const inq = await makeInquiry(w);
    await withFlag("FF_NOTIFY_TRADE_EVENTS", true, async () => {
      expect((await post(closeInq, w.owner.jar, inq.publicId, "/close")).status).toBe(200);
    });
    expect(await notesOf(w.supSales.id, "inquiry.closed_supplier")).toHaveLength(1);
    expect(await notesOf(w.supFinance.id, "inquiry.closed_supplier")).toHaveLength(0);

    // Off branch kept on purpose: production keeps FF_NOTIFY_TRADE_EVENTS off, and then nobody is told.
    const quiet = await makeInquiry(w);
    await withFlag("FF_NOTIFY_TRADE_EVENTS", false, async () => {
      expect((await post(closeInq, w.owner.jar, quiet.publicId, "/close")).status).toBe(200);
    });
    expect(await notesOf(w.supSales.id, "inquiry.closed_supplier")).toHaveLength(1);
  });
});

// ---- INQ-10 ---------------------------------------------------------------------------------------------------------

describe("INQ-10 report", () => {
  it("records a manual flag hit with an audit row; one open report per buyer company; again after staff clear it", async () => {
    const w = await world();
    const inq = await makeInquiry(w, { status: "closed" });
    const r = await post(report, w.owner.jar, inq.publicId, "/report", { reason: "off_platform_payment", note: `Asked to pay by wire ${T}` });
    expect(r.status).toBe(201);
    const out = await json(r);
    expect(out).toMatchObject({ reason: "off_platform_payment", status: "open" });
    const hit = await db.flagHit.findUniqueOrThrow({ where: { id: out.id } });
    expect(hit).toMatchObject({ targetType: "inquiry", targetId: inq.id, ruleId: null, reasonCode: "off_platform_payment", createdById: w.owner.id, reason: `Asked to pay by wire ${T}` });
    expect((await auditRows(inq.id)).map((a) => a.action)).toEqual(["inquiry.reported"]);
    // The supplier is not told.
    expect(await db.notification.count({ where: { userId: { in: [w.supOwner.id, w.supSales.id] } } })).toBe(0);

    const dup = await post(report, w.manager.jar, inq.publicId, "/report", { reason: "spam" });
    expect(dup.status).toBe(409);
    expect((await json(dup)).error.details.reason).toBe("already_exists");
    await db.flagHit.update({ where: { id: out.id }, data: { status: "dismissed", resolvedAt: new Date() } });
    expect((await post(report, w.manager.jar, inq.publicId, "/report", { reason: "spam" })).status).toBe(201);

    expect((await post(report, w.viewer.jar, inq.publicId, "/report", { reason: "spam" })).status).toBe(403);
    expect((await post(report, w.owner.jar, inq.publicId, "/report", { reason: "rude" })).status).toBe(422);
    const stranger = await createBuyer("inq10-stranger");
    expect((await post(report, stranger.jar, inq.publicId, "/report", { reason: "spam" })).status).toBe(404);
  });
});

// ---- INQ-01 hold on delivery (T3-09 hand-off) -----------------------------------------------------------------------

describe("INQ-01 D-09 inquiry hold (FF_TRADE_HOLD, B-70)", () => {
  it("off: a stored hold rule is recorded as flag and the supplier is notified; on: the inquiry is held and not notified", async () => {
    const w = await world();
    const kw = token16();
    const rule = await db.flagRule.create({
      data: { name: `Inquiry hold ${kw}`, target: "inquiry", action: "hold", conditions: { matchType: "keyword_any", config: { keywords: [kw] } }, severity: "high" },
    });
    const sendOne = async () => {
      const r = await call(send, BASE, { jar: w.owner.jar, body: { supplierId: w.sup.publicId, message: `Please reply on ${kw}` } });
      expect(r.status).toBe(201);
      return db.inquiry.findUniqueOrThrow({ where: { publicId: (await json(r)).id } });
    };
    try {
      const before = (await notesOf(w.supSales.id, "inquiry.received")).length;
      // Off branch kept on purpose: FF_TRADE_HOLD (B-70) is approved but production keeps it off.
      await withFlag("FF_TRADE_HOLD", false, async () => {
        const off = await sendOne();
        expect(off.heldAt).toBeNull();
        expect((await db.flagHit.findFirstOrThrow({ where: { ruleId: rule.id, targetId: off.id } })).action).toBe("flag");
        expect(await notesOf(w.supSales.id, "inquiry.received")).toHaveLength(before + 1);
      });

      // B-70 approved (FF_TRADE_HOLD on): the inquiry is held and the supplier is not notified.
      const on = await sendOne();
      const hit = await db.flagHit.findFirstOrThrow({ where: { ruleId: rule.id, targetId: on.id } });
      expect(hit.action).toBe("hold");
      expect(on.heldAt).not.toBeNull();
      expect(on.holdFlagHitId).toBe(hit.id);
      expect(await notesOf(w.supSales.id, "inquiry.received")).toHaveLength(before + 1);
      // The buyer still sees the held inquiry it sent.
      expect((await get(detail, w.viewer.jar, on.publicId)).status).toBe(200);
    } finally {
      await db.flagRule.update({ where: { id: rule.id }, data: { enabled: false } });
    }
  });
});

// ---- INQ-08 ---------------------------------------------------------------------------------------------------------

describe("INQ-08 convert to RFQ", () => {
  it("open inquiry → Draft RFQ prefilled (source_inquiry_id) and inquiry converted_rfq, two audit rows; repeat 409", async () => {
    const w = await world();
    const inq = await makeInquiry(w, { status: "replied", body: `Line one <b>${T}</b>\nline two\n\nSecond paragraph` });
    const file = await inquiryUpload(w.owner.id);
    await supplierMessage(inq.id, w.supSales.id, { files: [file.id] });
    const r = await post(convert, w.manager.jar, inq.publicId, "/convert-to-rfq");
    expect(r.status).toBe(201);
    const out = await json(r);
    expect(out.inquiry).toEqual({ id: inq.publicId, status: "converted_rfq" });
    expect(out.rfq).toMatchObject({ status: "draft", title: w.prod.name, sourceInquiryId: inq.publicId, attachments: [] });
    const rfq = await db.rfq.findUniqueOrThrow({ where: { publicId: out.rfq.id } });
    expect(rfq).toMatchObject({
      buyerCompanyId: w.company.id, createdById: w.manager.id, sourceInquiryId: inq.id, categoryId: w.cat.id,
      quantity: 2000, unit: "pcs", status: "draft", visibility: "all_verified", deadline: null, attachmentFileIds: [],
    });
    expect(rfq.description).toBe(`<p>Line one &lt;b&gt;${T}&lt;/b&gt;<br>line two</p><p>Second paragraph</p>`);
    expect((await auditRows(inq.id)).map((a) => a.action)).toEqual(["inquiry.converted_to_rfq"]);
    expect((await auditRows(rfq.id)).map((a) => a.action)).toEqual(["rfq.created"]);
    expect((await json(await get(detail, w.viewer.jar, inq.publicId))).rfq).toEqual({ id: rfq.publicId, status: "draft" });

    const again = await post(convert, w.manager.jar, inq.publicId, "/convert-to-rfq");
    expect(again.status).toBe(409);
    expect((await json(again)).error.details).toMatchObject({ currentStatus: "converted_rfq", attemptedAction: "convert_to_rfq", entity: "inquiry" });
    expect(await db.rfq.count({ where: { sourceInquiryId: inq.id } })).toBe(1);
  });

  it("closed 409 with nothing written; no product → title from the inquiry id and no category; viewer 403; IDOR 404", async () => {
    const w = await world();
    const closed = await makeInquiry(w, { status: "closed" });
    const c = await post(convert, w.owner.jar, closed.publicId, "/convert-to-rfq");
    expect(c.status).toBe(409);
    expect((await json(c)).error.details).toMatchObject({ currentStatus: "closed", attemptedAction: "convert_to_rfq" });
    expect(await db.rfq.count({ where: { sourceInquiryId: closed.id } })).toBe(0);
    expect(await auditRows(closed.id)).toHaveLength(0);

    const bare = await makeInquiry(w, { productId: null });
    const out = await json(await post(convert, w.owner.jar, bare.publicId, "/convert-to-rfq"));
    expect(out.rfq).toMatchObject({ title: `Inquiry ${bare.publicId}`, status: "draft" });
    expect((await db.rfq.findUniqueOrThrow({ where: { publicId: out.rfq.id } })).categoryId).toBeNull();

    const open = await makeInquiry(w);
    expect((await post(convert, w.viewer.jar, open.publicId, "/convert-to-rfq")).status).toBe(403);
    const stranger = await createBuyer("inq08-stranger");
    expect((await post(convert, stranger.jar, open.publicId, "/convert-to-rfq")).status).toBe(404);
    expect((await db.inquiry.findUniqueOrThrow({ where: { id: open.id } })).status).toBe("sent");
  });
});
