// T3-14b flagged quotation extras against the real route handlers and database:
// - SQT-09…12 quotation templates (FF_QUOTATION_TEMPLATES, BR-QT-11 proposed, B-08): flag off → 404 for every caller;
//   on: CRUD with audit rows, name unique per company case-insensitive (409), ADR-005 version (409 stale_version),
//   terms merge (omitted keeps, null clears), freight currency = template currency (422), cursor pages, roles
//   (supplier.quotations.write only), another company 404, suspended company 403 on writes, Idempotency-Key replay.
// - BQT-08/09 + SQT-13/14 quotation-thread messages (FF_RFQ_MESSAGES, BR-RFQ-18 proposed, B-71): flag off → 404; on:
//   both parties post and page one thread, sides / isMine / BR-RFQ-13 (the supplier never sees the buyer person),
//   audit `quotation.message_sent`, no notification, inquiry quotation / draft / other company → 404, roles, suspended
//   supplier 403, impersonation 403, Idempotency-Key, attachments (BR-FILE-03: 422 / 409), D-09 message rules (flag;
//   with FF_TRADE_HOLD hold → returned to neither party), `actions.message` on SQT-03 / BQT-02 (RFQ quotations only),
//   and UPL-05 for quotation-thread files (ADR-009 amendment, D-31): both parties' quotation readers and staff; a held
//   message's files only the sender's side and staff.
// Fixtures carry 16-letter random tokens; nothing relies on seed rows or test order.
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import type { FlagKey } from "@tenzen/shared";
import { GET as listTemplates, POST as createTemplate } from "../../apps/web/src/app/api/v1/supplier/quotation-templates/route";
import { DELETE as deleteTemplate, PATCH as patchTemplate } from "../../apps/web/src/app/api/v1/supplier/quotation-templates/[templateId]/route";
import { GET as supMessages, POST as supPost } from "../../apps/web/src/app/api/v1/supplier/quotations/[quotationId]/messages/route";
import { GET as buyMessages, POST as buyPost } from "../../apps/web/src/app/api/v1/buyer/quotations/[quotationId]/messages/route";
import { GET as supDetail } from "../../apps/web/src/app/api/v1/supplier/quotations/[quotationId]/route";
import { GET as buyDetail } from "../../apps/web/src/app/api/v1/buyer/quotations/[quotationId]/route";
import { GET as content } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/content/route";
import { POST as startImp } from "../../apps/web/src/app/api/v1/admin/impersonation/route";
import { resetFlagCache } from "../../apps/web/src/server/flags";
import { call, db, json, type Jar, type Json } from "./_helpers";
import { buyerMemberOf, buyerTeam, makeBuyerCompany } from "./_buyer";
import { supplier } from "./_catalog";
import { withFlag } from "./_products";
import { memberOf } from "./_supplier";
import { staffWith2fa } from "./_staff";

afterEach(() => resetFlagCache());
afterAll(async () => db.$disconnect());

const token16 = () => Array.from(randomBytes(16), (b) => String.fromCharCode(97 + (b % 26))).join("");
const T = token16();

async function on(flags: Partial<Record<FlagKey, boolean>>, fn: () => Promise<void>): Promise<void> {
  const entries = Object.entries(flags) as [FlagKey, boolean][];
  const run = async (i: number): Promise<void> => (i === entries.length ? fn() : withFlag(entries[i]![0], entries[i]![1], () => run(i + 1)));
  await run(0);
}

async function world() {
  const sup = await supplier({ legalName: `Quote extras ${T} ${token16()} Ltd (fictional)` });
  const [supOwner, supSales, supFinance, supViewer, supLogistics] = await Promise.all([
    memberOf(sup.id, "owner"),
    memberOf(sup.id, "sales"),
    memberOf(sup.id, "finance"),
    memberOf(sup.id, "viewer"),
    memberOf(sup.id, "logistics"),
  ]);
  const team = await buyerTeam();
  return { sup, supOwner, supSales, supFinance, supViewer, supLogistics, ...team };
}
type World = Awaited<ReturnType<typeof world>>;

async function makeRfq(w: World, buyerCompanyId = w.company.id, createdById = w.owner.id) {
  return db.rfq.create({
    data: {
      id: randomUUID(),
      buyerCompanyId,
      createdById,
      title: `Jute bags ${token16()} (fictional)`,
      description: "Natural jute, printed logo",
      quantity: 1000,
      unit: "pcs",
      incoterm: "FOB",
      currency: "USD",
      deadline: new Date("2099-06-30T00:00:00Z"),
      status: "quotes_received",
      publishedAt: new Date(),
    },
  });
}

async function makeQuotation(w: World, o: { rfqId?: string | null; inquiryId?: string | null; status?: "draft" | "submitted" | "withdrawn"; buyerCompanyId?: string; supplierId?: string } = {}) {
  return db.quotation.create({
    data: {
      id: randomUUID(),
      supplierId: o.supplierId ?? w.sup.id,
      buyerCompanyId: o.buyerCompanyId ?? w.company.id,
      rfqId: o.rfqId ?? null,
      inquiryId: o.inquiryId ?? null,
      quantity: 1000,
      unit: "pcs",
      unitPriceMinor: 250n,
      totalMinor: 250_000n,
      currency: "USD",
      validUntil: new Date("2099-12-31"),
      status: o.status ?? "submitted",
      submittedAt: o.status === "draft" ? null : new Date(),
      ...(o.status === "withdrawn" ? { withdrawReason: "Capacity", withdrawnAt: new Date() } : {}),
    },
  });
}

async function rfqQuotation(w: World, status: "draft" | "submitted" | "withdrawn" = "submitted") {
  const rfq = await makeRfq(w);
  return makeQuotation(w, { rfqId: rfq.id, status });
}

async function messageUpload(ownerId: string) {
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
    },
  });
}

const TP = "/api/v1/supplier/quotation-templates";
const tList = (jar: Jar | undefined, qs = "") => call(listTemplates, `${TP}${qs}`, { jar });
const tCreate = (jar: Jar | undefined, body: unknown, headers: Record<string, string> = {}) => call(createTemplate, TP, { jar, body, headers });
const tPatch = (jar: Jar | undefined, id: string, body: unknown) =>
  call(patchTemplate, `${TP}/${id}`, { jar, method: "PATCH", body, params: { templateId: id } });
const tDelete = (jar: Jar | undefined, id: string) => call(deleteTemplate, `${TP}/${id}`, { jar, method: "DELETE", params: { templateId: id } });

const sPath = (id: string) => `/api/v1/supplier/quotations/${id}/messages`;
const bPath = (id: string) => `/api/v1/buyer/quotations/${id}/messages`;
const sList = (jar: Jar | undefined, id: string, qs = "") => call(supMessages, `${sPath(id)}${qs}`, { jar, params: { quotationId: id } });
const bList = (jar: Jar | undefined, id: string, qs = "") => call(buyMessages, `${bPath(id)}${qs}`, { jar, params: { quotationId: id } });
const sSend = (jar: Jar | undefined, id: string, body: unknown, headers: Record<string, string> = {}) =>
  call(supPost, sPath(id), { jar, method: "POST", body, params: { quotationId: id }, headers });
const bSend = (jar: Jar | undefined, id: string, body: unknown, headers: Record<string, string> = {}) =>
  call(buyPost, bPath(id), { jar, method: "POST", body, params: { quotationId: id }, headers });
const readFile = async (jar: Jar, id: string) => (await call(content, `/api/v1/uploads/${id}/content`, { jar, params: { uploadId: id } })).status;
const auditRows = (entityId: string) => db.auditLog.findMany({ where: { entityId }, orderBy: { createdAt: "asc" } });
const ids = (page: Json) => (page.items as Json[]).map((m) => m.id);

// ---- Flags off ----------------------------------------------------------------------------------------------------

describe("T3-14b flags off (as today)", () => {
  it("FF_QUOTATION_TEMPLATES off: SQT-09…12 are 404 for every caller, even guests", async () => {
    const w = await world();
    const tpl = await db.quotationTemplate.create({ data: { supplierId: w.sup.id, name: `Off ${T}`, terms: {} } });
    await withFlag("FF_QUOTATION_TEMPLATES", false, async () => {
      for (const jar of [undefined, w.supOwner.jar]) {
        expect((await tList(jar)).status).toBe(404);
        expect((await tCreate(jar, { name: "x", terms: {} })).status).toBe(404);
        expect((await tPatch(jar, tpl.id, { version: 1, name: "y" })).status).toBe(404);
        expect((await tDelete(jar, tpl.id)).status).toBe(404);
      }
    });
    expect(await db.quotationTemplate.count({ where: { id: tpl.id } })).toBe(1);
  });

  it("FF_RFQ_MESSAGES off: BQT-08/09 and SQT-13/14 are 404 for every caller; SQT-03 / BQT-02 offer no `message`", async () => {
    const w = await world();
    const q = await rfqQuotation(w);
    await withFlag("FF_RFQ_MESSAGES", false, async () => {
      for (const jar of [undefined, w.supOwner.jar, w.owner.jar]) {
        expect((await sList(jar, q.publicId)).status).toBe(404);
        expect((await sSend(jar, q.publicId, { body: "hi" })).status).toBe(404);
        expect((await bList(jar, q.publicId)).status).toBe(404);
        expect((await bSend(jar, q.publicId, { body: "hi" })).status).toBe(404);
      }
      const s = await json(await call(supDetail, `/api/v1/supplier/quotations/${q.publicId}`, { jar: w.supOwner.jar, params: { quotationId: q.publicId } }));
      expect(s.actions.message).toBe(false);
      const b = await json(await call(buyDetail, `/api/v1/buyer/quotations/${q.publicId}`, { jar: w.owner.jar, params: { quotationId: q.publicId } }));
      expect(b.actions.message).toBe(false);
    });
    expect(await db.message.count({ where: { threadType: "quotation", threadId: q.id } })).toBe(0);
  });
});

// ---- SQT-09…12 ----------------------------------------------------------------------------------------------------

describe("SQT-09…12 quotation templates (FF_QUOTATION_TEMPLATES on)", () => {
  it("create / list / edit / delete with audit; terms merge; freight; name 409; stale 409; idempotent create", async () => {
    const w = await world();
    await withFlag("FF_QUOTATION_TEMPLATES", true, async () => {
      const terms = {
        unit: "pcs",
        moq: 500,
        leadTimeDays: 30,
        incoterm: "FOB",
        port: "Chattogram",
        paymentTerms: "30% deposit",
        validityDays: 14,
        currency: "USD",
        freight: { amountMinor: 12_500, currency: "USD" },
      };
      const key = `sqt10-${randomUUID()}`;
      const c = await tCreate(w.supSales.jar, { name: `Standard FOB ${T}`, terms }, { "idempotency-key": key });
      expect(c.status).toBe(201);
      const created = await json(c);
      expect(created).toMatchObject({
        name: `Standard FOB ${T}`,
        version: 1,
        createdBy: { id: w.supSales.id },
        terms: { ...terms, sampleTerms: null, notes: null },
      });
      const replay = await tCreate(w.supSales.jar, { name: `Standard FOB ${T}`, terms }, { "idempotency-key": key });
      expect(replay.headers.get("idempotent-replayed")).toBe("true");
      expect((await json(replay)).id).toBe(created.id);
      expect(await db.quotationTemplate.count({ where: { supplierId: w.sup.id } })).toBe(1);

      // Name unique per company, case-insensitive.
      const dup = await tCreate(w.supOwner.jar, { name: `standard fob ${T.toUpperCase()}`, terms: {} });
      expect(dup.status).toBe(409);
      expect((await json(dup)).error.details.reason).toBe("already_exists");
      // Freight in another currency than the template's → 422.
      const mismatch = await tCreate(w.supOwner.jar, { name: `EUR ${T}`, terms: { currency: "EUR", freight: { amountMinor: 1, currency: "USD" } } });
      expect(mismatch.status).toBe(422);
      // Template terms never carry quantity or unit price (strict schema).
      expect((await tCreate(w.supOwner.jar, { name: `Qty ${T}`, terms: { quantity: 5 } })).status).toBe(422);

      const second = await json(await tCreate(w.supOwner.jar, { name: `CIF ${T}`, terms: { incoterm: "CIF" } }));
      const p1 = await json(await tList(w.supSales.jar, "?limit=1"));
      expect(ids(p1)).toEqual([second.id]); // most recently updated first
      expect(p1.nextCursor).toEqual(expect.any(String));
      const p2 = await json(await tList(w.supSales.jar, `?limit=1&cursor=${p1.nextCursor}`));
      expect(ids(p2)).toEqual([created.id]);
      expect(p2.nextCursor).toBeNull();

      // PATCH: omitted keeps, null clears; rename to a taken name → 409; stale version → 409.
      const p = await tPatch(w.supOwner.jar, created.id, { version: 1, terms: { port: null, notes: `Notes ${T}` } });
      expect(p.status).toBe(200);
      const patched = await json(p);
      expect(patched).toMatchObject({ version: 2, name: `Standard FOB ${T}`, terms: { port: null, notes: `Notes ${T}`, moq: 500, freight: { amountMinor: 12_500, currency: "USD" } } });
      const taken = await tPatch(w.supOwner.jar, created.id, { version: 2, name: `cif ${T}` });
      expect(taken.status).toBe(409);
      expect((await json(taken)).error.details.reason).toBe("already_exists");
      expect((await json(await tPatch(w.supOwner.jar, created.id, { version: 2, name: `Renamed ${T}` }))).name).toBe(`Renamed ${T}`);
      const stale = await tPatch(w.supOwner.jar, created.id, { version: 1, name: `Late ${T}` });
      expect(stale.status).toBe(409);
      expect((await json(stale)).error.details).toMatchObject({ reason: "stale_version", currentVersion: 3 });

      const d = await tDelete(w.supSales.jar, created.id);
      expect(d.status).toBe(204);
      expect((await tDelete(w.supSales.jar, created.id)).status).toBe(404);
      expect((await auditRows(created.id)).map((a) => a.action)).toEqual([
        "quotation_template.created",
        "quotation_template.updated",
        "quotation_template.updated",
        "quotation_template.deleted",
      ]);
      expect((await auditRows(created.id))[0]!.entityType).toBe("QuotationTemplate");
    });
  });

  it("roles: supplier.quotations.write only; another company 404; malformed id 404; suspended company 403 on writes", async () => {
    const w = await world();
    await withFlag("FF_QUOTATION_TEMPLATES", true, async () => {
      const tpl = await json(await tCreate(w.supOwner.jar, { name: `Mine ${T}`, terms: {} }));
      for (const m of [w.supFinance, w.supViewer, w.supLogistics, w.owner]) {
        expect((await tList(m.jar)).status).toBe(403);
        expect((await tCreate(m.jar, { name: `No ${token16()}`, terms: {} })).status).toBe(403);
        expect((await tPatch(m.jar, tpl.id, { version: 1, name: "x" })).status).toBe(403);
        expect((await tDelete(m.jar, tpl.id)).status).toBe(403);
      }
      expect((await tList(undefined)).status).toBe(401);

      const other = await supplier();
      const outsider = await memberOf(other.id, "owner");
      expect(ids(await json(await tList(outsider.jar)))).toEqual([]);
      expect((await tPatch(outsider.jar, tpl.id, { version: 1, name: "x" })).status).toBe(404);
      expect((await tDelete(outsider.jar, tpl.id)).status).toBe(404);
      // The same name is free in another company.
      expect((await tCreate(outsider.jar, { name: `Mine ${T}`, terms: {} })).status).toBe(201);
      expect((await tPatch(w.supOwner.jar, "not-a-uuid", { version: 1, name: "x" })).status).toBe(404);

      await db.supplierCompany.update({ where: { id: w.sup.id }, data: { status: "suspended" } });
      const s = await tCreate(w.supSales.jar, { name: `Susp ${T}`, terms: {} });
      expect(s.status).toBe(403);
      expect((await json(s)).error.details.reason).toBe("supplier_suspended");
      expect((await tPatch(w.supSales.jar, tpl.id, { version: 1, name: "x" })).status).toBe(403);
      expect((await tDelete(w.supSales.jar, tpl.id)).status).toBe(403);
      expect(ids(await json(await tList(w.supSales.jar)))).toEqual([tpl.id]);
    });
  });
});

// ---- BQT-08/09, SQT-13/14 -----------------------------------------------------------------------------------------

describe("BQT-08/09 + SQT-13/14 quotation thread (FF_RFQ_MESSAGES on)", () => {
  it("both parties post and page one thread; sides, isMine, BR-RFQ-13; audit; no notification; actions.message", async () => {
    const w = await world();
    const q = await rfqQuotation(w);
    await withFlag("FF_RFQ_MESSAGES", true, async () => {
      const notesBefore = await db.notification.count({ where: { userId: { in: [w.owner.id, w.viewer.id, w.supOwner.id, w.supViewer.id] } } });
      const b1 = await bSend(w.manager.jar, q.publicId, { body: `Can you do 1200 pcs? ${T}` });
      expect(b1.status).toBe(201);
      const b1j = await json(b1);
      expect(b1j).toMatchObject({ quotationId: q.publicId, message: { side: "buyer", isMine: true, isInternal: false, readAt: null, sender: { id: w.manager.id } } });
      const s1 = await json(await sSend(w.supSales.jar, q.publicId, { body: `Yes, same price ${T}` }));
      expect(s1.message).toMatchObject({ side: "supplier", isMine: true, sender: { id: w.supSales.id } });
      const b2 = await json(await bSend(w.owner.jar, q.publicId, { body: `Great ${T}` }));

      // Supplier view (any reader role): buyer senders stay anonymous (BR-RFQ-13).
      for (const m of [w.supViewer, w.supFinance]) {
        const page = await json(await sList(m.jar, q.publicId));
        expect(ids(page)).toEqual([b1j.message.id, s1.message.id, b2.message.id]);
        expect(page.items[0]).toMatchObject({ side: "buyer", isMine: false, sender: { id: null, name: "Buyer" }, readAt: null });
        expect(page.items[1]).toMatchObject({ side: "supplier", sender: { id: w.supSales.id } });
      }
      // Buyer view (viewer reads): supplier sender by name, own side with id.
      const bp = await json(await bList(w.viewer.jar, q.publicId));
      expect(ids(bp)).toEqual([b1j.message.id, s1.message.id, b2.message.id]);
      expect(bp.items[1]).toMatchObject({ side: "supplier", isMine: false, sender: { id: null, name: "Member sales" } });
      expect(bp.items[0]).toMatchObject({ side: "buyer", sender: { id: w.manager.id } });

      // Paging as INQ-04: newest page first, items oldest first, nextCursor = older.
      const newest = await json(await bList(w.owner.jar, q.publicId, "?limit=2"));
      expect(ids(newest)).toEqual([s1.message.id, b2.message.id]);
      const older = await json(await bList(w.owner.jar, q.publicId, `?limit=2&cursor=${newest.nextCursor}`));
      expect(ids(older)).toEqual([b1j.message.id]);
      expect(older.nextCursor).toBeNull();
      expect((await bList(w.owner.jar, q.publicId, "?cursor=garbage")).status).toBe(422);

      const rows = await auditRows(q.id);
      expect(rows.filter((r) => r.action === "quotation.message_sent")).toHaveLength(3);
      expect(rows.find((r) => r.action === "quotation.message_sent")).toMatchObject({ entityType: "Quotation", entityPublicId: q.publicId });
      // No notification (08 §L has no such event; B-71 adds none).
      expect(await db.notification.count({ where: { userId: { in: [w.owner.id, w.viewer.id, w.supOwner.id, w.supViewer.id] } } })).toBe(notesBefore);

      const sd = await json(await call(supDetail, `/api/v1/supplier/quotations/${q.publicId}`, { jar: w.supSales.jar, params: { quotationId: q.publicId } }));
      expect(sd.actions.message).toBe(true);
      const bd = await json(await call(buyDetail, `/api/v1/buyer/quotations/${q.publicId}`, { jar: w.owner.jar, params: { quotationId: q.publicId } }));
      expect(bd.actions.message).toBe(true);
    });
  });

  it("404: inquiry quotation, draft, snapshot-style id, another buyer, another supplier; withdrawn stays usable (no status limit)", async () => {
    const w = await world();
    const inquiry = await db.inquiry.create({ data: { id: randomUUID(), buyerCompanyId: w.company.id, supplierId: w.sup.id, createdById: w.owner.id, status: "quoted" } });
    const inqQ = await makeQuotation(w, { inquiryId: inquiry.id });
    const draft = await rfqQuotation(w, "draft");
    const withdrawn = await rfqQuotation(w, "withdrawn");
    const live = await rfqQuotation(w);
    const otherBuyer = await makeBuyerCompany(token16());
    const otherBuyerOwner = await buyerMemberOf(otherBuyer.id, "owner", `qx-${T.slice(0, 6)}`);
    const otherSup = await supplier();
    const otherSupOwner = await memberOf(otherSup.id, "owner");
    await withFlag("FF_RFQ_MESSAGES", true, async () => {
      for (const id of [inqQ.publicId, draft.publicId]) {
        expect((await sList(w.supOwner.jar, id)).status).toBe(404);
        expect((await sSend(w.supOwner.jar, id, { body: "x" })).status).toBe(404);
        expect((await bList(w.owner.jar, id)).status).toBe(404);
        expect((await bSend(w.owner.jar, id, { body: "x" })).status).toBe(404);
      }
      const sd = await json(await call(supDetail, `/api/v1/supplier/quotations/${inqQ.publicId}`, { jar: w.supOwner.jar, params: { quotationId: inqQ.publicId } }));
      expect(sd.actions.message).toBe(false);
      expect((await sList(w.supOwner.jar, `${live.publicId}-v1`)).status).toBe(404);
      expect((await bList(otherBuyerOwner.jar, live.publicId)).status).toBe(404);
      expect((await bSend(otherBuyerOwner.jar, live.publicId, { body: "x" })).status).toBe(404);
      expect((await sList(otherSupOwner.jar, live.publicId)).status).toBe(404);
      expect((await sSend(otherSupOwner.jar, live.publicId, { body: "x" })).status).toBe(404);
      expect((await bSend(w.owner.jar, withdrawn.publicId, { body: `After withdrawal ${T}` })).status).toBe(201);
      expect(await db.message.count({ where: { threadType: "quotation", threadId: { in: [inqQ.id, draft.id, live.id] } } })).toBe(0);
    });
  });

  it("roles, suspended supplier, impersonation, Idempotency-Key, body validation", async () => {
    const w = await world();
    const q = await rfqQuotation(w);
    await withFlag("FF_RFQ_MESSAGES", true, async () => {
      // Readers: buyer owner/manager/viewer, supplier owner…viewer; logistics none. Writers: buyer owner/manager,
      // supplier owner/manager/sales.
      expect((await bList(w.viewer.jar, q.publicId)).status).toBe(200);
      expect((await bSend(w.viewer.jar, q.publicId, { body: "x" })).status).toBe(403);
      for (const m of [w.supFinance, w.supViewer]) {
        expect((await sList(m.jar, q.publicId)).status).toBe(200);
        expect((await sSend(m.jar, q.publicId, { body: "x" })).status).toBe(403);
      }
      expect((await sList(w.supLogistics.jar, q.publicId)).status).toBe(403);
      expect((await sList(w.owner.jar, q.publicId)).status).toBe(403); // a buyer on the supplier endpoint
      expect((await bList(w.supOwner.jar, q.publicId)).status).toBe(403); // a supplier on the buyer endpoint
      expect((await bList(undefined, q.publicId)).status).toBe(401);
      expect((await bSend(w.owner.jar, q.publicId, { body: "" })).status).toBe(422);
      expect((await bSend(w.owner.jar, q.publicId, { body: "x", extra: 1 })).status).toBe(422);

      const key = `bqt09-${randomUUID()}`;
      const first = await json(await bSend(w.owner.jar, q.publicId, { body: `idem ${T}` }, { "idempotency-key": key }));
      const again = await bSend(w.owner.jar, q.publicId, { body: `idem ${T}` }, { "idempotency-key": key });
      expect(again.headers.get("idempotent-replayed")).toBe("true");
      expect((await json(again)).message.id).toBe(first.message.id);
      expect(await db.message.count({ where: { threadType: "quotation", threadId: q.id, body: `idem ${T}` } })).toBe(1);

      const sa = await staffWith2fa(["super_admin"]);
      expect((await call(startImp, "/api/v1/admin/impersonation", { jar: sa.jar, body: { targetUserId: w.supSales.id, reason: `Fictional case ${T}` } })).status).toBe(201);
      expect((await sList(sa.jar, q.publicId)).status).toBe(200);
      const imp = await sSend(sa.jar, q.publicId, { body: "x" });
      expect(imp.status).toBe(403);
      expect((await json(imp)).error.details.reason).toBe("impersonation_read_only");

      await db.supplierCompany.update({ where: { id: w.sup.id }, data: { status: "suspended" } });
      const s = await sSend(w.supSales.jar, q.publicId, { body: "x" });
      expect(s.status).toBe(403);
      expect((await json(s)).error.details.reason).toBe("supplier_suspended");
      expect((await sList(w.supSales.jar, q.publicId)).status).toBe(200);
    });
  });

  it("attachments (BR-FILE-03) and UPL-05 (ADR-009 amendment): quotation readers of both parties and staff read thread files; logistics and other companies 404", async () => {
    const w = await world();
    const q = await rfqQuotation(w);
    await withFlag("FF_RFQ_MESSAGES", true, async () => {
      const file = await messageUpload(w.supSales.id);
      const sent = await sSend(w.supSales.jar, q.publicId, { body: `Spec attached ${T}`, attachmentUploadIds: [file.id] });
      expect(sent.status).toBe(201);
      const msg = (await json(sent)).message;
      expect(msg.attachments).toEqual([expect.objectContaining({ uploadId: file.id, contentUrl: `/api/v1/uploads/${file.id}/content` })]);
      expect(await db.fileObject.findUniqueOrThrow({ where: { id: file.id } })).toMatchObject({ status: "attached", attachedType: "Message", attachedId: msg.id });

      // Reused upload → 409; someone else's upload / wrong purpose → 422.
      expect((await sSend(w.supSales.jar, q.publicId, { body: "again", attachmentUploadIds: [file.id] })).status).toBe(409);
      const foreign = await messageUpload(w.owner.id);
      expect((await sSend(w.supSales.jar, q.publicId, { body: "foreign", attachmentUploadIds: [foreign.id] })).status).toBe(422);
      const wrong = await messageUpload(w.supSales.id);
      await db.fileObject.update({ where: { id: wrong.id }, data: { purpose: "quotation_attachment" } });
      expect((await sSend(w.supSales.jar, q.publicId, { body: "wrong", attachmentUploadIds: [wrong.id] })).status).toBe(422);

      // ADR-009 amendment (D-31, B-71): trade-access quotationMessageReadVia decides. The addressed buyer's quotation
      // readers, the quoting supplier's quotation readers and staff (admin.trade.view) read it; supplier logistics (no
      // supplier.quotations.view) and another supplier do not.
      const support = await staffWith2fa(["support"]);
      for (const jar of [w.owner.jar, w.viewer.jar, support.jar, w.supViewer.jar, w.supOwner.jar, w.supSales.jar]) {
        expect(await readFile(jar, file.id)).toBe(302);
      }
      expect(await readFile(w.supLogistics.jar, file.id)).toBe(404);
      const other = await world();
      expect(await readFile(other.supOwner.jar, file.id)).toBe(404);
      expect(await readFile(other.owner.jar, file.id)).toBe(404);

      const buyerFile = await messageUpload(w.manager.id);
      expect((await bSend(w.manager.jar, q.publicId, { body: `PO draft ${T}`, attachmentUploadIds: [buyerFile.id] })).status).toBe(201);
      for (const jar of [w.supSales.jar, w.supOwner.jar, support.jar, w.owner.jar]) expect(await readFile(jar, buyerFile.id)).toBe(302);
      expect(await readFile(w.supLogistics.jar, buyerFile.id)).toBe(404);
    });
  });

  it("D-09 message rules: off-hold → flag hit, delivered; FF_TRADE_HOLD on → held, returned to neither party", async () => {
    const w = await world();
    const q = await rfqQuotation(w);
    const kw = `qtkw${token16()}`;
    const rule = await db.flagRule.create({
      data: { name: `Quote msg hold ${kw}`, target: "message", action: "hold", conditions: { matchType: "keyword_any", config: { keywords: [kw] } }, severity: "high" },
    });
    try {
      await on({ FF_RFQ_MESSAGES: true }, async () => {
        // FF_TRADE_HOLD off branch (B-70), kept on purpose: production keeps the flag off.
        await withFlag("FF_TRADE_HOLD", false, async () => {
          const off = await json(await bSend(w.owner.jar, q.publicId, { body: `call me ${kw}` }));
          const offHit = await db.flagHit.findFirstOrThrow({ where: { ruleId: rule.id, targetId: off.message.id } });
          expect(offHit).toMatchObject({ targetType: "message", action: "flag", status: "open" });
          expect(offHit.details).toMatchObject({ quotationId: q.publicId, messageId: off.message.id });
          expect((await db.message.findUniqueOrThrow({ where: { id: off.message.id } })).heldAt).toBeNull();
          expect(ids(await json(await sList(w.supSales.jar, q.publicId)))).toContain(off.message.id);
        });

        await withFlag("FF_TRADE_HOLD", true, async () => {
          const held = await sSend(w.supSales.jar, q.publicId, { body: `wire to ${kw}` });
          expect(held.status).toBe(201);
          const hj = await json(held);
          expect((await db.flagHit.findFirstOrThrow({ where: { ruleId: rule.id, targetId: hj.message.id } })).action).toBe("hold");
          expect((await db.message.findUniqueOrThrow({ where: { id: hj.message.id } })).heldAt).not.toBeNull();
          expect(ids(await json(await bList(w.owner.jar, q.publicId)))).not.toContain(hj.message.id);
          expect(ids(await json(await sList(w.supSales.jar, q.publicId)))).not.toContain(hj.message.id);
          // A held message's files: the sender's side and staff only, until ATRD-13 releases it.
          const file = await messageUpload(w.supSales.id);
          const withFile = await json(await sSend(w.supSales.jar, q.publicId, { body: `see ${kw}`, attachmentUploadIds: [file.id] }));
          expect((await db.message.findUniqueOrThrow({ where: { id: withFile.message.id } })).heldAt).not.toBeNull();
          expect(await readFile(w.owner.jar, file.id)).toBe(404);
          expect(await readFile(w.supOwner.jar, file.id)).toBe(302);
          expect(await readFile((await staffWith2fa(["support"])).jar, file.id)).toBe(302);
          const a = (await auditRows(q.id)).filter((r) => r.action === "quotation.message_sent");
          expect(a.find((r) => (r.after as Json).messageId === hj.message.id)!.after).toMatchObject({ messageId: hj.message.id, held: true });
        });
      });
    } finally {
      await db.flagRule.update({ where: { id: rule.id }, data: { enabled: false } });
    }
  });
});
