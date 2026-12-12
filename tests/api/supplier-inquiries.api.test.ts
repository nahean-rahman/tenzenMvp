// SINQ-01…07 supplier inquiries and SINQ-09…12 saved replies (T3-11; WF-044, WF-045). Real route handlers, real
// PostgreSQL. Covers: roles × endpoints (supplier.inquiries.view / .write, Finance none), cross-company IDOR → 404,
// held inquiries hidden from the supplier, the 24 h indicator (BR-INQ-11), reply → replied (BR-INQ-03) with
// first_replied_at, `inquiry.replied` to the buyer (BR-NOT-02), internal notes (BR-INQ-09) never visible to the buyer in
// any response, count or notification (INQ-02/03/04/06), assign (same company only, 422 otherwise), close, read
// receipts (B-76 audit, FF_INQUIRY_STATUS_AUTOMATION), suspended company read-only (B-25), impersonation read-only,
// Idempotency-Key, the 60/min write limit (C11), FF_SAVED_REPLIES off → 404 / on CRUD, and the ADR-009 UPL-05 gate:
// an internal-note file is readable by the supplier team only.
// Every fixture carries a 16-letter random token; nothing relies on seed rows.
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { GET as list } from "../../apps/web/src/app/api/v1/supplier/inquiries/route";
import { GET as detail } from "../../apps/web/src/app/api/v1/supplier/inquiries/[inquiryId]/route";
import { GET as messages, POST as postMessage } from "../../apps/web/src/app/api/v1/supplier/inquiries/[inquiryId]/messages/route";
import { POST as markRead } from "../../apps/web/src/app/api/v1/supplier/inquiries/[inquiryId]/read/route";
import { POST as assign } from "../../apps/web/src/app/api/v1/supplier/inquiries/[inquiryId]/assign/route";
import { POST as closeInq } from "../../apps/web/src/app/api/v1/supplier/inquiries/[inquiryId]/close/route";
import { GET as listReplies, POST as createReply } from "../../apps/web/src/app/api/v1/supplier/saved-replies/route";
import { DELETE as deleteReply, PATCH as patchReply } from "../../apps/web/src/app/api/v1/supplier/saved-replies/[savedReplyId]/route";
import { GET as buyerList } from "../../apps/web/src/app/api/v1/buyer/inquiries/route";
import { GET as buyerDetail } from "../../apps/web/src/app/api/v1/buyer/inquiries/[inquiryId]/route";
import { GET as buyerMessages } from "../../apps/web/src/app/api/v1/buyer/inquiries/[inquiryId]/messages/route";
import { POST as buyerRead } from "../../apps/web/src/app/api/v1/buyer/inquiries/[inquiryId]/read/route";
import { GET as content } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/content/route";
import { POST as startImp } from "../../apps/web/src/app/api/v1/admin/impersonation/route";
import { resetFlagCache } from "../../apps/web/src/server/flags";
import { call, createBuyer, db, json, type Jar, type Json } from "./_helpers";
import { buyerTeam } from "./_buyer";
import { category, product, supplier } from "./_catalog";
import { withFlag } from "./_products";
import { memberOf } from "./_supplier";
import { staffWith2fa } from "./_staff";

afterEach(() => resetFlagCache());
afterAll(async () => db.$disconnect());

/** 16 random lowercase letters (unique fixture names, keywords and search terms). */
const token16 = () => Array.from(randomBytes(16), (b) => String.fromCharCode(97 + (b % 26))).join("");
const T = token16();
const BASE = "/api/v1/supplier/inquiries";
const HOUR = 3_600_000;

type Status = "sent" | "awaiting_supplier" | "replied" | "quoted" | "closed" | "converted_rfq" | "converted_order";

async function world() {
  const cat = await category();
  const sup = await supplier({ legalName: `Supplier ${T} ${token16()} Ltd (fictional)` });
  const prod = await product(sup.id, cat.id, { name: `Tote ${T} ${token16()}` });
  const [supOwner, supManager, supSales, supLogistics, supFinance, supViewer] = await Promise.all([
    memberOf(sup.id, "owner"),
    memberOf(sup.id, "manager"),
    memberOf(sup.id, "sales"),
    memberOf(sup.id, "logistics"),
    memberOf(sup.id, "finance"),
    memberOf(sup.id, "viewer"),
  ]);
  const team = await buyerTeam();
  return { cat, sup, prod, supOwner, supManager, supSales, supLogistics, supFinance, supViewer, ...team };
}
type World = Awaited<ReturnType<typeof world>>;

/** An inquiry as INQ-01 leaves it (first buyer message), then set to `status` by fixture setup. */
async function makeInquiry(w: World, o: { status?: Status; body?: string; shareCard?: boolean; createdAt?: Date; supplierId?: string } = {}) {
  const id = randomUUID();
  const created = o.createdAt ?? new Date(Date.now() - 60_000);
  const inq = await db.inquiry.create({
    data: {
      id,
      buyerCompanyId: w.company.id,
      supplierId: o.supplierId ?? w.sup.id,
      productId: w.prod.id,
      createdById: w.owner.id,
      quantity: 2000,
      unit: "pcs",
      status: o.status ?? "sent",
      shareBusinessCard: o.shareCard ?? false,
      lastMessageAt: created,
      createdAt: created,
    },
  });
  await db.message.create({
    data: { id: randomUUID(), threadType: "inquiry", threadId: id, senderId: w.owner.id, body: o.body ?? `First message ${T}`, attachmentFileIds: [], createdAt: created },
  });
  return inq;
}

async function buyerMessage(w: World, inquiryId: string, at = new Date()) {
  return db.message.create({
    data: { id: randomUUID(), threadType: "inquiry", threadId: inquiryId, senderId: w.manager.id, body: `Buyer says ${token16()}`, attachmentFileIds: [], createdAt: at },
  });
}

async function inquiryUpload(ownerId: string, o: { company?: { kind: "supplier" | "buyer"; id: string } } = {}) {
  const id = randomUUID();
  return db.fileObject.create({
    data: {
      id,
      storageKey: `private/inquiry_attachment/${id}.pdf`,
      driver: "local",
      visibility: "private",
      mime: "application/pdf",
      sizeBytes: 2048,
      sha256: id.replace(/-/g, "").padEnd(64, "0"),
      originalName: `spec-${T}.pdf`,
      purpose: "inquiry_attachment",
      status: "ready",
      ownerId,
      companyKind: o.company?.kind ?? null,
      companyId: o.company?.id ?? null,
    },
  });
}

const path = (id: string, suffix = "") => `${BASE}/${id}${suffix}`;
const get = (h: typeof detail, jar: Jar | undefined, id: string, suffix = "", query = "") =>
  call(h, `${path(id, suffix)}${query}`, { jar, params: { inquiryId: id } });
const post = (h: typeof postMessage, jar: Jar | undefined, id: string, suffix: string, body?: unknown, headers: Record<string, string> = {}) =>
  call(h, path(id, suffix), { jar, method: "POST", body: body ?? {}, params: { inquiryId: id }, headers });
const bGet = (h: typeof buyerDetail, jar: Jar, id: string, suffix = "") =>
  call(h, `/api/v1/buyer/inquiries/${id}${suffix}`, { jar, params: { inquiryId: id } });
const auditRows = (entityId: string) => db.auditLog.findMany({ where: { entityId }, orderBy: { createdAt: "asc" } });
const notesOf = (userId: string, type?: string) => db.notification.findMany({ where: { userId, ...(type ? { type } : {}) } });
const readFile = async (jar: Jar, id: string) => (await call(content, `/api/v1/uploads/${id}/content`, { jar, params: { uploadId: id } })).status;

// ---- SINQ-01 --------------------------------------------------------------------------------------------------------

describe("SINQ-01 list", () => {
  it("roles: guest 401, buyer 403, Finance 403, staff 403; owner…viewer 200 with the company's rows only (held excluded)", async () => {
    const w = await world();
    const mine = await makeInquiry(w);
    const held = await makeInquiry(w);
    await db.inquiry.update({ where: { id: held.id }, data: { heldAt: new Date() } });
    const otherSup = await supplier();
    const stranger = await memberOf(otherSup.id, "owner");
    const support = await staffWith2fa(["support"]);
    expect((await call(list, BASE)).status).toBe(401);
    expect((await call(list, BASE, { jar: w.owner.jar })).status).toBe(403);
    expect((await call(list, BASE, { jar: w.supFinance.jar })).status).toBe(403);
    expect((await call(list, BASE, { jar: support.jar })).status).toBe(403);
    for (const m of [w.supOwner, w.supManager, w.supSales, w.supLogistics, w.supViewer]) {
      const r = await call(list, BASE, { jar: m.jar });
      expect(r.status).toBe(200);
      expect((await json(r)).items.map((i: { id: string }) => i.id)).toEqual([mine.publicId]);
    }
    const r = await json(await call(list, BASE, { jar: stranger.jar }));
    expect(r.items).toEqual([]);
    expect(r.counts.all).toBe(0);
  });

  it("24 h indicator, tabs, counts, unread (buyer messages only), assignee filter, search, paging and responseRate behind FF_SUPPLIER_METRICS", async () => {
    const w = await world();
    const received = new Date(Date.now() - 9 * HOUR);
    const sent = await makeInquiry(w, { status: "sent", createdAt: received });
    const replied = await makeInquiry(w, { status: "replied" });
    const firstReply = new Date(Date.now() - 30_000);
    await db.inquiry.update({ where: { id: replied.id }, data: { firstRepliedAt: firstReply, assignedToId: w.supSales.id } });
    const closed = await makeInquiry(w, { status: "closed" });
    await db.message.updateMany({ where: { threadId: replied.id }, data: { readAt: new Date() } });
    await db.message.updateMany({ where: { threadId: closed.id }, data: { readAt: new Date() } });
    // An internal note is never "the last message" and never unread.
    await db.message.create({
      data: { id: randomUUID(), threadType: "inquiry", threadId: replied.id, senderId: w.supSales.id, body: `note ${T}`, isInternal: true, attachmentFileIds: [] },
    });

    const r = await json(await call(list, BASE, { jar: w.supViewer.jar }));
    expect(r.counts).toEqual({ all: 3, unread: 1, awaiting_supplier: 1, replied: 1, closed: 1 });
    expect(r.responseRate).toBeNull();
    const byId = new Map<string, Json>(r.items.map((i: Json) => [i.id as string, i]));
    const s = byId.get(sent.publicId)!;
    expect(s.timing).toEqual({
      receivedAt: received.toISOString(),
      firstRepliedAt: null,
      replyDueAt: new Date(received.getTime() + 24 * HOUR).toISOString(),
    });
    expect(s.unreadCount).toBe(1);
    expect(s.buyer).toEqual({ id: w.company.publicId, companyName: w.company.name, country: "DE" });
    expect(s.assignedTo).toBeNull();
    const rp = byId.get(replied.publicId)!;
    expect(rp.timing).toMatchObject({ firstRepliedAt: firstReply.toISOString(), replyDueAt: null });
    expect(rp.unreadCount).toBe(0);
    expect(rp.lastMessage.side).toBe("buyer");
    expect(rp.lastMessage.preview).not.toContain(`note ${T}`);
    expect(rp.assignedTo).toEqual({ id: w.supSales.id, name: "Member sales" });

    const ids = async (q: string, jar = w.supViewer.jar) =>
      (await json(await call(list, `${BASE}?${q}`, { jar }))).items.map((i: { id: string }) => i.id).sort();
    expect(await ids("tab=unread")).toEqual([sent.publicId]);
    expect(await ids("tab=awaiting_supplier")).toEqual([sent.publicId]);
    expect(await ids("tab=replied")).toEqual([replied.publicId]);
    expect(await ids("tab=closed")).toEqual([closed.publicId]);
    expect(await ids("status=closed&status=sent")).toEqual([closed.publicId, sent.publicId].sort());
    expect(await ids("assignee=me", w.supSales.jar)).toEqual([replied.publicId]);
    expect(await ids("assignee=me")).toEqual([]);
    expect(await ids(`assignee=${w.supSales.id}`)).toEqual([replied.publicId]);
    expect(await ids("assignee=unassigned")).toEqual([closed.publicId, sent.publicId].sort());
    expect(await ids(`q=${closed.publicId}`)).toEqual([closed.publicId]);
    expect((await ids(`q=${encodeURIComponent(w.company.name)}`)).length).toBe(3);
    expect(await ids("q=%25%25")).toEqual([]);
    const p1 = await json(await call(list, `${BASE}?limit=2`, { jar: w.supViewer.jar }));
    const p2 = await json(await call(list, `${BASE}?limit=2&cursor=${p1.nextCursor}`, { jar: w.supViewer.jar }));
    expect(p2.nextCursor).toBeNull();
    expect(new Set([...p1.items, ...p2.items].map((i: { id: string }) => i.id)).size).toBe(3);
    expect((await call(list, `${BASE}?assignee=someone`, { jar: w.supViewer.jar })).status).toBe(422);

    await db.supplierCompany.update({ where: { id: w.sup.id }, data: { responseRate: 87.5 } });
    await withFlag("FF_SUPPLIER_METRICS", true, async () => {
      expect((await json(await call(list, BASE, { jar: w.supViewer.jar }))).responseRate).toBe(87.5);
    });
  });
});

// ---- SINQ-02 --------------------------------------------------------------------------------------------------------

describe("SINQ-02 detail", () => {
  it("buyer info (business card only when shared), quotations incl. drafts, attachments incl. note files, actions per role", async () => {
    const w = await world();
    const inq = await makeInquiry(w, { body: `We need totes ${T}` });
    const mk = (status: "draft" | "submitted", supplierId = w.sup.id) =>
      db.quotation.create({
        data: {
          id: randomUUID(), supplierId, buyerCompanyId: w.company.id, inquiryId: inq.id, quantity: 2000, unit: "pcs",
          unitPriceMinor: 150n, totalMinor: 300_000n, currency: "USD", validUntil: new Date("2099-12-31"), status,
          submittedAt: status === "draft" ? null : new Date(),
        },
      });
    const draft = await mk("draft");
    const submitted = await mk("submitted");
    const noteFile = await inquiryUpload(w.supSales.id);
    const note = await db.message.create({
      data: { id: randomUUID(), threadType: "inquiry", threadId: inq.id, senderId: w.supSales.id, body: "n", isInternal: true, attachmentFileIds: [noteFile.id] },
    });
    await db.fileObject.update({ where: { id: noteFile.id }, data: { status: "attached", attachedType: "Message", attachedId: note.id } });

    const v = await json(await get(detail, w.supViewer.jar, inq.publicId));
    expect(v).toMatchObject({ id: inq.publicId, status: "sent", requirements: `We need totes ${T}`, responseRate: null, closedAt: null });
    expect(v.buyerInfo).toMatchObject({
      id: w.company.publicId, companyName: w.company.name, country: "DE", businessType: "importer", pastOrdersWithYou: 0, contact: null, phoneVerified: null,
    });
    expect(v.buyerInfo.memberSince).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(v.quotations.map((q: { id: string }) => q.id).sort()).toEqual([draft.publicId, submitted.publicId].sort());
    expect(v.attachments.map((a: { uploadId: string }) => a.uploadId)).toEqual([noteFile.id]);
    expect(v.actions).toEqual({ reply: false, note: false, sendQuotation: false, assign: false, close: false, convertToOrder: false });
    const o = await json(await get(detail, w.supSales.jar, inq.publicId));
    expect(o.actions).toEqual({ reply: true, note: true, sendQuotation: true, assign: true, close: true, convertToOrder: true });

    await db.inquiry.update({ where: { id: inq.id }, data: { shareBusinessCard: true } });
    expect((await json(await get(detail, w.supOwner.jar, inq.publicId))).buyerInfo.contact).toMatchObject({ name: "Buyer owner", email: w.owner.email });

    // B-09 approved (FF_UNVERIFIED_SUPPLIER_LISTING on): an Unverified supplier may quote an inquiry. The off branch is
    // kept on purpose because production keeps the flag off.
    await db.supplierCompany.update({ where: { id: w.sup.id }, data: { verificationLevel: "unverified" } });
    expect((await json(await get(detail, w.supSales.jar, inq.publicId))).actions.sendQuotation).toBe(true);
    await withFlag("FF_UNVERIFIED_SUPPLIER_LISTING", false, async () => {
      expect((await json(await get(detail, w.supSales.jar, inq.publicId))).actions.sendQuotation).toBe(false);
    });
    await db.supplierCompany.update({ where: { id: w.sup.id }, data: { status: "suspended", verificationLevel: "verified" } });
    expect((await json(await get(detail, w.supOwner.jar, inq.publicId))).actions).toEqual({
      reply: false, note: false, sendQuotation: false, assign: false, close: false, convertToOrder: false,
    });
  });

  it("review M4 R-1: pastOrdersWithYou counts only orders the supplier may see (no buyer cart Draft, no deleted Draft)", async () => {
    const w = await world();
    const inq = await makeInquiry(w);
    const past = async () => (await json(await get(detail, w.supOwner.jar, inq.publicId))).buyerInfo.pastOrdersWithYou;
    const base = { buyerCompanyId: w.company.id, supplierId: w.sup.id, createdById: w.owner.id, subtotalMinor: 100n, shippingCostMinor: 0n, totalMinor: 100n, currency: "USD" };
    expect(await past()).toBe(0);
    // The buyer's private cart Draft (D6) and a soft-deleted Draft are not the supplier's business.
    const cart = await db.order.create({ data: { id: randomUUID(), ...base, status: "draft" } });
    await db.order.create({ data: { id: randomUUID(), ...base, status: "draft", deletedAt: new Date(), reorderedFromId: cart.id } });
    expect(await past()).toBe(0);
    // A placed order counts; a Convert-to-order Draft is the supplier's own (D7) and counts too.
    await db.order.create({ data: { id: randomUUID(), ...base, status: "accepted", submittedAt: new Date() } });
    const conv = await makeInquiry(w);
    await db.order.create({ data: { id: randomUUID(), ...base, status: "draft", inquiryId: conv.id } });
    expect(await past()).toBe(2);
  });

  it("IDOR: another supplier, held, soft-deleted, unknown and malformed ids are 404; buyer and Finance 403", async () => {
    const w = await world();
    const inq = await makeInquiry(w);
    const otherSup = await supplier();
    const stranger = await memberOf(otherSup.id, "owner");
    expect((await get(detail, stranger.jar, inq.publicId)).status).toBe(404);
    expect((await get(messages, stranger.jar, inq.publicId, "/messages")).status).toBe(404);
    expect((await get(detail, w.owner.jar, inq.publicId)).status).toBe(403);
    expect((await get(detail, w.supFinance.jar, inq.publicId)).status).toBe(403);
    expect((await get(detail, w.supOwner.jar, "INQ-99999999")).status).toBe(404);
    expect((await get(detail, w.supOwner.jar, "nope")).status).toBe(404);
    await db.inquiry.update({ where: { id: inq.id }, data: { heldAt: new Date() } });
    expect((await get(detail, w.supOwner.jar, inq.publicId)).status).toBe(404);
    expect((await post(postMessage, w.supOwner.jar, inq.publicId, "/messages", { body: "x" })).status).toBe(404);
    await db.inquiry.update({ where: { id: inq.id }, data: { heldAt: null, deletedAt: new Date() } });
    expect((await get(detail, w.supOwner.jar, inq.publicId)).status).toBe(404);
  });
});

// ---- SINQ-03 / SINQ-04 ----------------------------------------------------------------------------------------------

describe("SINQ-03 thread", () => {
  it("includes the team's internal notes; buyer senders shown by company name unless the business card is shared", async () => {
    const w = await world();
    const inq = await makeInquiry(w);
    const note = await post(postMessage, w.supSales.jar, inq.publicId, "/messages", { body: `note ${T}`, internal: true });
    expect(note.status).toBe(201);
    const t = await json(await get(messages, w.supViewer.jar, inq.publicId, "/messages"));
    expect(t.items).toHaveLength(2);
    expect(t.items[0]).toMatchObject({ side: "buyer", isInternal: false, sender: { id: null, name: w.company.name } });
    expect(t.items[1]).toMatchObject({ side: "supplier", isInternal: true, isMine: false, readAt: null, sender: { id: w.supSales.id } });
    await db.inquiry.update({ where: { id: inq.id }, data: { shareBusinessCard: true } });
    const t2 = await json(await get(messages, w.supViewer.jar, inq.publicId, "/messages", "?limit=1"));
    expect(t2.items).toHaveLength(1);
    expect(t2.nextCursor).not.toBeNull();
    const t3 = await json(await get(messages, w.supViewer.jar, inq.publicId, "/messages", `?limit=1&cursor=${t2.nextCursor}`));
    expect(t3.items[0].sender).toEqual({ id: null, name: "Buyer owner" });
  });
});

describe("SINQ-04 reply", () => {
  it("sent → replied with first_replied_at, audit rows, `inquiry.replied` to buyer members; second reply changes no status", async () => {
    const w = await world();
    const inq = await makeInquiry(w);
    const r = await post(postMessage, w.supSales.jar, inq.publicId, "/messages", { body: `Hello ${T}` });
    expect(r.status).toBe(201);
    const out = await json(r);
    expect(out.message).toMatchObject({ body: `Hello ${T}`, side: "supplier", isMine: true, isInternal: false });
    expect(out.inquiry).toMatchObject({ id: inq.publicId, status: "replied" });
    expect(out.inquiry.firstRepliedAt).not.toBeNull();
    expect(out.inquiry.lastMessageAt).toBe(out.inquiry.firstRepliedAt);
    const audits = await auditRows(inq.id);
    expect(audits.map((a) => a.action)).toEqual(["inquiry.message_sent", "inquiry.replied"]);
    expect(audits[1]).toMatchObject({ before: { status: "sent" }, after: { status: "replied" }, actorRole: "supplier:sales" });
    for (const b of [w.owner, w.manager, w.viewer]) {
      const n = await notesOf(b.id, "inquiry.replied");
      expect(n).toHaveLength(1);
      expect(n[0]!.link).toBe(`/buyer/inquiries/${inq.publicId}`);
    }
    for (const s of [w.supOwner, w.supSales]) expect(await notesOf(s.id, "inquiry.replied")).toHaveLength(0);

    const again = await json(await post(postMessage, w.supOwner.jar, inq.publicId, "/messages", { body: `More ${T}` }));
    expect(again.inquiry.status).toBe("replied");
    expect(again.inquiry.firstRepliedAt).toBe(out.inquiry.firstRepliedAt);
    expect((await auditRows(inq.id)).map((a) => a.action)).toEqual(["inquiry.message_sent", "inquiry.replied", "inquiry.message_sent"]);
    expect(await notesOf(w.owner.id, "inquiry.replied")).toHaveLength(2);

    // quoted and converted keep their status; awaiting_supplier → replied.
    for (const [from, to] of [["quoted", "quoted"], ["converted_rfq", "converted_rfq"], ["awaiting_supplier", "replied"]] as const) {
      const x = await makeInquiry(w, { status: from });
      expect((await json(await post(postMessage, w.supManager.jar, x.publicId, "/messages", { body: `r ${T}` }))).inquiry.status).toBe(to);
    }
  });

  it("permissions and states: logistics/viewer/Finance 403, buyer 403, other company 404, closed 409, suspended 403, empty body 422", async () => {
    const w = await world();
    const inq = await makeInquiry(w);
    for (const m of [w.supLogistics, w.supViewer, w.supFinance, w.owner]) {
      expect((await post(postMessage, m.jar, inq.publicId, "/messages", { body: "x" })).status).toBe(403);
    }
    const otherSup = await supplier();
    const stranger = await memberOf(otherSup.id, "sales");
    expect((await post(postMessage, stranger.jar, inq.publicId, "/messages", { body: "x" })).status).toBe(404);
    expect((await post(postMessage, w.supSales.jar, inq.publicId, "/messages", { body: "" })).status).toBe(422);
    expect((await post(postMessage, w.supSales.jar, inq.publicId, "/messages", { body: "x", extra: 1 })).status).toBe(422);

    const closed = await makeInquiry(w, { status: "closed" });
    for (const internal of [false, true]) {
      const c = await post(postMessage, w.supSales.jar, closed.publicId, "/messages", { body: `late ${T}`, internal });
      expect(c.status).toBe(409);
      expect((await json(c)).error.details).toMatchObject({ reason: "invalid_state_transition", currentStatus: "closed", attemptedAction: "message", entity: "inquiry" });
    }
    expect(await db.message.count({ where: { threadId: closed.id } })).toBe(1);

    await db.supplierCompany.update({ where: { id: w.sup.id }, data: { status: "suspended" } });
    const s = await post(postMessage, w.supOwner.jar, inq.publicId, "/messages", { body: `x ${T}` });
    expect(s.status).toBe(403);
    expect((await json(s)).error.details.reason).toBe("supplier_suspended");
    // Read-only still works (B-25 off-behaviour).
    expect((await get(detail, w.supOwner.jar, inq.publicId)).status).toBe(200);
    expect((await post(markRead, w.supOwner.jar, inq.publicId, "/read")).status).toBe(200);
    // Nothing but, with B-05 approved (FF_INQUIRY_STATUS_AUTOMATION on), the system's Sent → Awaiting Supplier move on
    // first open (the read receipt itself is not audited, BR-GEN-24); no refused write left a row.
    expect(await auditRows(inq.id).then((a) => a.map((x) => [x.action, x.actorRole]))).toEqual([
      ["inquiry.awaiting_supplier", "system"],
    ]);
  });

  it("attachments: own ready upload attaches; foreign → 422; reused → 409", async () => {
    const w = await world();
    const inq = await makeInquiry(w);
    const ok = await inquiryUpload(w.supSales.id);
    const out = await json(await post(postMessage, w.supSales.jar, inq.publicId, "/messages", { body: `file ${T}`, attachmentUploadIds: [ok.id] }));
    expect(out.message.attachments).toEqual([
      { uploadId: ok.id, fileName: `spec-${T}.pdf`, contentType: "application/pdf", sizeBytes: 2048, contentUrl: `/api/v1/uploads/${ok.id}/content` },
    ]);
    expect(await db.fileObject.findUniqueOrThrow({ where: { id: ok.id } })).toMatchObject({ status: "attached", attachedType: "Message", attachedId: out.message.id });
    const foreign = await inquiryUpload(w.supOwner.id);
    const bad = await post(postMessage, w.supSales.jar, inq.publicId, "/messages", { body: "x", attachmentUploadIds: [foreign.id] });
    expect(bad.status).toBe(422);
    expect((await json(bad)).error.details.issues[0]).toMatchObject({ path: "attachmentUploadIds.0", code: "invalid_upload" });
    const reused = await post(postMessage, w.supSales.jar, inq.publicId, "/messages", { body: "x", attachmentUploadIds: [ok.id] });
    expect(reused.status).toBe(409);
    expect((await json(reused)).error.details.reason).toBe("upload_in_use");
    // The buyer reads the reply's file (both parties, ADR-009).
    expect(await readFile(w.viewer.jar, ok.id)).toBe(302);
  });

  it("D-09 message rules: flag while FF_TRADE_HOLD is off; held reply (flag on) is not delivered: no status, no notice", async () => {
    const w = await world();
    const kw = token16();
    const rule = await db.flagRule.create({
      data: { name: `Reply hold ${kw}`, target: "message", action: "hold", conditions: { matchType: "keyword_any", config: { keywords: [kw] } }, severity: "high" },
    });
    try {
      // Off branch kept on purpose: FF_TRADE_HOLD (B-70) is approved but production keeps it off.
      await withFlag("FF_TRADE_HOLD", false, async () => {
        const a = await makeInquiry(w);
        const off = await json(await post(postMessage, w.supSales.jar, a.publicId, "/messages", { body: `wire to ${kw}` }));
        expect((await db.flagHit.findFirstOrThrow({ where: { ruleId: rule.id, targetId: off.message.id } })).action).toBe("flag");
        expect(off.inquiry.status).toBe("replied");
      });

      await withFlag("FF_TRADE_HOLD", true, async () => {
        const b = await makeInquiry(w);
        const on = await json(await post(postMessage, w.supSales.jar, b.publicId, "/messages", { body: `wire to ${kw}` }));
        expect((await db.flagHit.findFirstOrThrow({ where: { ruleId: rule.id, targetId: on.message.id } })).action).toBe("hold");
        expect(on.inquiry).toMatchObject({ status: "sent", firstRepliedAt: null });
        expect(await notesOf(w.owner.id, "inquiry.replied")).toHaveLength(1); // only the first, unheld reply
        const bt = await json(await bGet(buyerMessages, w.viewer.jar, b.publicId, "/messages"));
        expect(bt.items.map((m: { id: string }) => m.id)).not.toContain(on.message.id);
        // The supplier team still sees its held reply.
        const st = await json(await get(messages, w.supViewer.jar, b.publicId, "/messages"));
        expect(st.items.map((m: { id: string }) => m.id)).toContain(on.message.id);
      });
    } finally {
      await db.flagRule.update({ where: { id: rule.id }, data: { enabled: false } });
    }
  });

  it("Idempotency-Key replays; impersonation is read-only (403); 60/min write limit → 429", async () => {
    const w = await world();
    const inq = await makeInquiry(w);
    const key = `sinq04-${randomUUID()}`;
    const first = await json(await post(postMessage, w.supSales.jar, inq.publicId, "/messages", { body: `idem ${T}` }, { "idempotency-key": key }));
    const again = await post(postMessage, w.supSales.jar, inq.publicId, "/messages", { body: `idem ${T}` }, { "idempotency-key": key });
    expect(again.headers.get("idempotent-replayed")).toBe("true");
    expect((await json(again)).message.id).toBe(first.message.id);
    expect(await db.message.count({ where: { threadId: inq.id, body: `idem ${T}` } })).toBe(1);

    const sa = await staffWith2fa(["super_admin"]);
    expect((await call(startImp, "/api/v1/admin/impersonation", { jar: sa.jar, body: { targetUserId: w.supManager.id, reason: `Fictional case ${T}` } })).status).toBe(201);
    expect((await get(detail, sa.jar, inq.publicId)).status).toBe(200);
    for (const [h, s, b] of [[postMessage, "/messages", { body: "x" }], [markRead, "/read", {}], [assign, "/assign", { assigneeUserId: null }], [closeInq, "/close", {}]] as const) {
      const r = await post(h, sa.jar, inq.publicId, s, b);
      expect(r.status).toBe(403);
      expect((await json(r)).error.details.reason).toBe("impersonation_read_only");
    }

    const rateUser = await memberOf(w.sup.id, "sales", "rate");
    let last = 0;
    for (let i = 0; i < 61; i++) last = (await post(postMessage, rateUser.jar, inq.publicId, "/messages", {})).status;
    expect(last).toBe(429);
  });
});

// ---- BR-INQ-09 leakage ----------------------------------------------------------------------------------------------

describe("SINQ-04 internal notes (BR-INQ-09)", () => {
  it("no status, last_message_at, first_replied_at, D-09 hit or notification; audit internal_note_added; never visible to the buyer", async () => {
    const w = await world();
    const inq = await makeInquiry(w);
    const before = await db.inquiry.findUniqueOrThrow({ where: { id: inq.id } });
    const kw = token16();
    const rule = await db.flagRule.create({
      data: { name: `Note rule ${kw}`, target: "message", action: "flag", conditions: { matchType: "keyword_any", config: { keywords: [kw] } }, severity: "low" },
    });
    const file = await inquiryUpload(w.supSales.id, { company: { kind: "supplier", id: w.sup.id } });
    const secret = `secret ${kw} ${T}`;
    try {
      const r = await post(postMessage, w.supSales.jar, inq.publicId, "/messages", { body: secret, internal: true, attachmentUploadIds: [file.id] });
      expect(r.status).toBe(201);
      const out = await json(r);
      expect(out.message).toMatchObject({ isInternal: true, side: "supplier", readAt: null });
      expect(out.inquiry).toMatchObject({ status: "sent", firstRepliedAt: null, lastMessageAt: before.lastMessageAt!.toISOString() });
      expect(await db.flagHit.count({ where: { ruleId: rule.id } })).toBe(0);
      expect((await auditRows(inq.id)).map((a) => a.action)).toEqual(["inquiry.internal_note_added"]);
      const after = await db.inquiry.findUniqueOrThrow({ where: { id: inq.id } });
      expect(after).toMatchObject({ status: "sent", firstRepliedAt: null, lastMessageAt: before.lastMessageAt });
      for (const u of [w.owner, w.manager, w.viewer, w.supOwner, w.supManager]) expect(await notesOf(u.id)).toHaveLength(0);

      // Every buyer-facing INQ endpoint: list (counts, unread, last message), detail (attachments), thread, read receipt.
      const bl = await call(buyerList, "/api/v1/buyer/inquiries", { jar: w.viewer.jar });
      const bd = await bGet(buyerDetail, w.viewer.jar, inq.publicId);
      const bm = await bGet(buyerMessages, w.viewer.jar, inq.publicId, "/messages");
      for (const res of [bl, bd, bm]) {
        const text = JSON.stringify(await json(res));
        expect(text).not.toContain(secret);
        expect(text).not.toContain(out.message.id);
        expect(text).not.toContain(file.id);
        expect(text).not.toContain('"isInternal":true');
      }
      const blJson = await json(await call(buyerList, "/api/v1/buyer/inquiries", { jar: w.viewer.jar }));
      const row = blJson.items.find((i: { id: string }) => i.id === inq.publicId);
      expect(row.unreadCount).toBe(0);
      expect(row.lastMessage.side).toBe("buyer");
      expect(blJson.counts.unread).toBe(0);
      expect((await bGet(buyerMessages, w.viewer.jar, inq.publicId, "/messages").then(json)).items).toHaveLength(1);
      const rd = await json(await call(buyerRead, `/api/v1/buyer/inquiries/${inq.publicId}/read`, { jar: w.viewer.jar, method: "POST", body: {}, params: { inquiryId: inq.publicId } }));
      expect(rd.markedCount).toBe(0);
      expect((await db.message.findUniqueOrThrow({ where: { id: out.message.id } })).readAt).toBeNull();
      // The supplier list does not count the note as the last message either.
      const sl = await json(await call(list, BASE, { jar: w.supViewer.jar }));
      expect(sl.items[0].lastMessage.side).toBe("buyer");
    } finally {
      await db.flagRule.update({ where: { id: rule.id }, data: { enabled: false } });
    }
  });
});

// ---- UPL-05 gate (ADR-009, T3-18 must-fix closed here) -------------------------------------------------------------

describe("UPL-05 inquiry message files (ADR-009 item 2)", () => {
  it("internal-note file: buyer 404, staff 404, supplier teammate with supplier.inquiries.view 302; file must be listed on the message", async () => {
    const w = await world();
    const inq = await makeInquiry(w);
    // No company on the upload: the teammate's read must come from the attached-entity predicate, not ownership.
    const noteFile = await inquiryUpload(w.supSales.id);
    const note = await json(await post(postMessage, w.supSales.jar, inq.publicId, "/messages", { body: `n ${T}`, internal: true, attachmentUploadIds: [noteFile.id] }));
    expect(note.message.isInternal).toBe(true);
    const support = await staffWith2fa(["support"]);
    const otherSup = await supplier();
    const stranger = await memberOf(otherSup.id, "owner");
    for (const jar of [w.owner.jar, w.manager.jar, w.viewer.jar, support.jar, stranger.jar]) expect(await readFile(jar, noteFile.id)).toBe(404);
    for (const jar of [w.supSales.jar, w.supViewer.jar, w.supLogistics.jar]) expect(await readFile(jar, noteFile.id)).toBe(302);

    // Reply file: both parties and staff with admin.trade.view.
    const replyFile = await inquiryUpload(w.supSales.id);
    await post(postMessage, w.supSales.jar, inq.publicId, "/messages", { body: `r ${T}`, attachmentUploadIds: [replyFile.id] });
    for (const jar of [w.viewer.jar, support.jar, w.supViewer.jar]) expect(await readFile(jar, replyFile.id)).toBe(302);
    expect(await readFile(stranger.jar, replyFile.id)).toBe(404);

    // A file pointing at a message that does not list it (forged attachment) is not readable through that message.
    const forged = await inquiryUpload(w.supSales.id);
    await db.fileObject.update({ where: { id: forged.id }, data: { status: "attached", attachedType: "Message", attachedId: note.message.id } });
    const plain = await db.message.findFirstOrThrow({ where: { threadId: inq.id, isInternal: false, senderId: w.supSales.id } });
    await db.fileObject.update({ where: { id: forged.id }, data: { attachedId: plain.id } });
    expect(await readFile(w.viewer.jar, forged.id)).toBe(404);

    // FF_TRADE_HOLD held message file: the buyer (other party) 404 before release.
    const heldFile = await inquiryUpload(w.supSales.id);
    const held = await db.message.create({
      data: { id: randomUUID(), threadType: "inquiry", threadId: inq.id, senderId: w.supSales.id, body: "h", heldAt: new Date(), attachmentFileIds: [heldFile.id] },
    });
    await db.fileObject.update({ where: { id: heldFile.id }, data: { status: "attached", attachedType: "Message", attachedId: held.id } });
    expect(await readFile(w.viewer.jar, heldFile.id)).toBe(404);
    expect(await readFile(support.jar, heldFile.id)).toBe(302);
    await db.message.update({ where: { id: held.id }, data: { heldAt: null } });
    expect(await readFile(w.viewer.jar, heldFile.id)).toBe(302);
  });
});

// ---- SINQ-05 --------------------------------------------------------------------------------------------------------

describe("SINQ-05 read receipts", () => {
  it("viewer marks buyer messages read (audit), repeat no-op; FF_INQUIRY_STATUS_AUTOMATION on → awaiting_supplier (system)", async () => {
    const w = await world();
    const inq = await makeInquiry(w);
    await buyerMessage(w, inq.id);
    await db.message.create({ data: { id: randomUUID(), threadType: "inquiry", threadId: inq.id, senderId: w.supSales.id, body: "r", attachmentFileIds: [] } });
    // Off branch kept on purpose: production keeps FF_INQUIRY_STATUS_AUTOMATION off (B-05 approved outside production
    // only), so the status stays Sent here; the approved (on) move is asserted on `auto` below.
    await withFlag("FF_INQUIRY_STATUS_AUTOMATION", false, async () => {
      const r = await post(markRead, w.supViewer.jar, inq.publicId, "/read");
      expect(r.status).toBe(200);
      expect(await json(r)).toEqual({ inquiryId: inq.publicId, markedCount: 2, status: "sent" });
      expect(await db.message.count({ where: { threadId: inq.id, senderId: w.supSales.id, readAt: { not: null } } })).toBe(0);
      expect((await json(await post(markRead, w.supViewer.jar, inq.publicId, "/read"))).markedCount).toBe(0);
    });
    // BR-GEN-24 (B-76, approved D-31): read receipts write no audit row.
    expect(await auditRows(inq.id)).toEqual([]);
    const bm = await json(await bGet(buyerMessages, w.owner.jar, inq.publicId, "/messages"));
    expect(bm.items.filter((m: { side: string; readAt: string | null }) => m.side === "buyer" && m.readAt)).toHaveLength(2);

    expect((await post(markRead, w.supFinance.jar, inq.publicId, "/read")).status).toBe(403);
    expect((await post(markRead, w.owner.jar, inq.publicId, "/read")).status).toBe(403);
    const otherSup = await supplier();
    expect((await post(markRead, (await memberOf(otherSup.id, "viewer")).jar, inq.publicId, "/read")).status).toBe(404);

    const auto = await makeInquiry(w);
    await withFlag("FF_INQUIRY_STATUS_AUTOMATION", true, async () => {
      expect((await json(await post(markRead, w.supLogistics.jar, auto.publicId, "/read"))).status).toBe("awaiting_supplier");
      expect((await json(await post(markRead, w.supLogistics.jar, auto.publicId, "/read"))).status).toBe("awaiting_supplier");
    });
    const autoAudits = await auditRows(auto.id);
    expect(autoAudits.map((a) => a.action)).toEqual(["inquiry.awaiting_supplier"]);
    expect(autoAudits[0]!.actorRole).toBe("system");
  });
});

// ---- SINQ-06 --------------------------------------------------------------------------------------------------------

describe("SINQ-06 assign", () => {
  it("assign to any active teammate (audit), same value no-op, unassign; another company's user 422; viewer 403; IDOR 404", async () => {
    const w = await world();
    const inq = await makeInquiry(w, { status: "closed" }); // allowed in every status
    const r = await post(assign, w.supManager.jar, inq.publicId, "/assign", { assigneeUserId: w.supFinance.id });
    expect(r.status).toBe(200);
    expect((await json(r)).assignedTo).toEqual({ id: w.supFinance.id, name: "Member finance" });
    expect((await post(assign, w.supManager.jar, inq.publicId, "/assign", { assigneeUserId: w.supFinance.id })).status).toBe(200);
    const un = await json(await post(assign, w.supSales.jar, inq.publicId, "/assign", { assigneeUserId: null }));
    expect(un.assignedTo).toBeNull();
    const audits = await auditRows(inq.id);
    expect(audits.map((a) => a.action)).toEqual(["inquiry.assigned", "inquiry.unassigned"]);
    expect(audits[0]).toMatchObject({ before: { assignedToId: null }, after: { assignedToId: w.supFinance.id } });

    const otherSup = await supplier();
    const outsider = await memberOf(otherSup.id, "sales");
    for (const target of [outsider.id, w.owner.id, randomUUID()]) {
      const bad = await post(assign, w.supManager.jar, inq.publicId, "/assign", { assigneeUserId: target });
      expect(bad.status).toBe(422);
      expect((await json(bad)).error.details.issues[0]).toMatchObject({ path: "assigneeUserId", code: "unavailable" });
    }
    await db.user.update({ where: { id: w.supLogistics.id }, data: { status: "suspended" } });
    expect((await post(assign, w.supManager.jar, inq.publicId, "/assign", { assigneeUserId: w.supLogistics.id })).status).toBe(422);
    expect((await db.inquiry.findUniqueOrThrow({ where: { id: inq.id } })).assignedToId).toBeNull();
    expect((await post(assign, w.supManager.jar, inq.publicId, "/assign", {})).status).toBe(422);

    expect((await post(assign, w.supViewer.jar, inq.publicId, "/assign", { assigneeUserId: null })).status).toBe(403);
    expect((await post(assign, w.supFinance.jar, inq.publicId, "/assign", { assigneeUserId: null })).status).toBe(403);
    expect((await post(assign, outsider.jar, inq.publicId, "/assign", { assigneeUserId: outsider.id })).status).toBe(404);
    expect(await notesOf(w.supFinance.id)).toHaveLength(0); // no notification (08 §L)
  });
});

// ---- SINQ-07 --------------------------------------------------------------------------------------------------------

describe("SINQ-07 close", () => {
  it("open → closed with closedAt/closedBy and one audit row; repeat 409; buyer told only with FF_NOTIFY_TRADE_EVENTS", async () => {
    const w = await world();
    const inq = await makeInquiry(w, { status: "replied" });
    const r = await post(closeInq, w.supSales.jar, inq.publicId, "/close");
    expect(r.status).toBe(200);
    const out = await json(r);
    expect(out).toMatchObject({ id: inq.publicId, status: "closed" });
    expect(out.closedAt).not.toBeNull();
    expect(out.actions).toMatchObject({ close: false, reply: false, note: false, assign: true });
    expect((await db.inquiry.findUniqueOrThrow({ where: { id: inq.id } })).closedById).toBe(w.supSales.id);
    const audits = await auditRows(inq.id);
    expect(audits.map((a) => a.action)).toEqual(["inquiry.closed"]);
    expect(audits[0]).toMatchObject({ before: { status: "replied" }, after: { status: "closed" }, actorRole: "supplier:sales" });
    // B-68 approved (FF_NOTIFY_TRADE_EVENTS on): the buyer team hears inquiry.closed_buyer; the closing side does not.
    expect(await notesOf(w.owner.id, "inquiry.closed_buyer")).toHaveLength(1);
    expect(await notesOf(w.viewer.id, "inquiry.closed_buyer")).toHaveLength(1);
    expect(await notesOf(w.supSales.id, "inquiry.closed_buyer")).toHaveLength(0);

    const again = await post(closeInq, w.supSales.jar, inq.publicId, "/close");
    expect(again.status).toBe(409);
    expect((await json(again)).error.details).toMatchObject({ reason: "invalid_state_transition", currentStatus: "closed", attemptedAction: "close", entity: "inquiry" });
    expect(await auditRows(inq.id)).toHaveLength(1);

    const other = await makeInquiry(w);
    expect((await post(closeInq, w.supLogistics.jar, other.publicId, "/close")).status).toBe(403);
    const otherSup = await supplier();
    expect((await post(closeInq, (await memberOf(otherSup.id, "owner")).jar, other.publicId, "/close")).status).toBe(404);
    expect((await db.inquiry.findUniqueOrThrow({ where: { id: other.id } })).status).toBe("sent");

    // Off branch kept on purpose: production keeps FF_NOTIFY_TRADE_EVENTS off, and then nobody is told.
    await withFlag("FF_NOTIFY_TRADE_EVENTS", false, async () => {
      expect((await post(closeInq, w.supOwner.jar, other.publicId, "/close")).status).toBe(200);
    });
    expect(await notesOf(w.owner.id, "inquiry.closed_buyer")).toHaveLength(1);
    expect(await notesOf(w.viewer.id, "inquiry.closed_buyer")).toHaveLength(1);
  });
});

// ---- SINQ-09…12 -----------------------------------------------------------------------------------------------------

describe("SINQ-09…12 saved replies (FF_SAVED_REPLIES)", () => {
  const RP = "/api/v1/supplier/saved-replies";
  const one = (id: string) => `${RP}/${id}`;

  it("flag off: every operation is 404, even for guests", async () => {
    const w = await world();
    await withFlag("FF_SAVED_REPLIES", false, async () => {
      const id = randomUUID();
      for (const jar of [undefined, w.supOwner.jar]) {
        expect((await call(listReplies, RP, { jar })).status).toBe(404);
        expect((await call(createReply, RP, { jar, body: { body: "Hi" } })).status).toBe(404);
        expect((await call(patchReply, one(id), { jar, method: "PATCH", body: { body: "x", version: 1 }, params: { savedReplyId: id } })).status).toBe(404);
        expect((await call(deleteReply, one(id), { jar, method: "DELETE", params: { savedReplyId: id } })).status).toBe(404);
      }
    });
  });

  it("flag on: create/list/edit/delete with audit; 21st → 409; stale version 409; other company 404; viewer/logistics/Finance 403; suspended 403", async () => {
    const w = await world();
    await withFlag("FF_SAVED_REPLIES", true, async () => {
      const c = await call(createReply, RP, { jar: w.supSales.jar, body: { body: `Thanks ${T}` } });
      expect(c.status).toBe(201);
      const created = await json(c);
      expect(created).toMatchObject({ body: `Thanks ${T}`, version: 1, createdBy: { id: w.supSales.id } });
      const l = await json(await call(listReplies, RP, { jar: w.supManager.jar }));
      expect(l.max).toBe(20);
      expect(l.items.map((i: { id: string }) => i.id)).toEqual([created.id]);

      const p = await call(patchReply, one(created.id), { jar: w.supOwner.jar, method: "PATCH", body: { body: `Edited ${T}`, version: 1 }, params: { savedReplyId: created.id } });
      expect(p.status).toBe(200);
      expect(await json(p)).toMatchObject({ body: `Edited ${T}`, version: 2 });
      const stale = await call(patchReply, one(created.id), { jar: w.supOwner.jar, method: "PATCH", body: { body: "x", version: 1 }, params: { savedReplyId: created.id } });
      expect(stale.status).toBe(409);
      expect((await json(stale)).error.details).toMatchObject({ reason: "stale_version", currentVersion: 2 });

      const otherSup = await supplier();
      const outsider = await memberOf(otherSup.id, "owner");
      expect((await call(patchReply, one(created.id), { jar: outsider.jar, method: "PATCH", body: { body: "x", version: 2 }, params: { savedReplyId: created.id } })).status).toBe(404);
      expect((await call(deleteReply, one(created.id), { jar: outsider.jar, method: "DELETE", params: { savedReplyId: created.id } })).status).toBe(404);
      expect((await json(await call(listReplies, RP, { jar: outsider.jar }))).items).toEqual([]);
      for (const m of [w.supViewer, w.supLogistics, w.supFinance, w.owner]) {
        expect((await call(listReplies, RP, { jar: m.jar })).status).toBe(403);
        expect((await call(createReply, RP, { jar: m.jar, body: { body: "x" } })).status).toBe(403);
      }
      expect((await call(createReply, RP, { jar: w.supSales.jar, body: { body: "x".repeat(1001) } })).status).toBe(422);

      const d = await call(deleteReply, one(created.id), { jar: w.supManager.jar, method: "DELETE", params: { savedReplyId: created.id } });
      expect(d.status).toBe(204);
      expect((await call(deleteReply, one(created.id), { jar: w.supManager.jar, method: "DELETE", params: { savedReplyId: created.id } })).status).toBe(404);
      expect((await auditRows(created.id)).map((a) => a.action)).toEqual(["saved_reply.created", "saved_reply.updated", "saved_reply.deleted"]);

      await db.savedReply.createMany({ data: Array.from({ length: 20 }, (_, i) => ({ supplierId: w.sup.id, body: `Reply ${i} ${T}` })) });
      const full = await call(createReply, RP, { jar: w.supSales.jar, body: { body: "one too many" } });
      expect(full.status).toBe(409);
      expect((await json(full)).error.details.reason).toBe("limit_reached");

      await db.supplierCompany.update({ where: { id: w.sup.id }, data: { status: "suspended" } });
      const s = await call(createReply, RP, { jar: w.supSales.jar, body: { body: "x" } });
      expect(s.status).toBe(403);
      expect((await json(s)).error.details.reason).toBe("supplier_suspended");
      expect((await call(listReplies, RP, { jar: w.supSales.jar })).status).toBe(200);
    });
  });
});

// A buyer-only account on the supplier endpoints (collection-level permission check).
describe("cross-workspace", () => {
  it("a buyer-only account gets 403 on every supplier inquiry endpoint", async () => {
    const w = await world();
    const inq = await makeInquiry(w);
    const b = await createBuyer("sinq-buyer");
    expect((await get(detail, b.jar, inq.publicId)).status).toBe(403);
    expect((await get(messages, b.jar, inq.publicId, "/messages")).status).toBe(403);
    expect((await post(closeInq, b.jar, inq.publicId, "/close")).status).toBe(403);
    expect((await post(assign, b.jar, inq.publicId, "/assign", { assigneeUserId: null })).status).toBe(403);
  });
});
