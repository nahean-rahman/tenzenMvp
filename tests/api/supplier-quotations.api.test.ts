// T3-14 SQT-01…08 against the real route handlers and database: happy paths, the role matrix (incl. Logistics and
// Finance), cross-company IDOR → 404, edit_version conflicts, invalid transitions → 409 with details, one audit row per
// change, revision snapshot + diff (ADR-008 item 7), RFQ / inquiry side effects (BR-RFQ-06, BR-INQ-04), the BR-QT-13
// expiry boundary (effective status, ADR-008 item 6), BR-VER-13 (Unverified cannot quote) and attach-time upload rules
// (ADR-009 item 4). Fixtures are unique per run (random tokens), so the file is order- and parallel-safe.
import { randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { MembershipRole } from "@tenzen/shared";
import * as listRoute from "../../apps/web/src/app/api/v1/supplier/quotations/route";
import * as itemRoute from "../../apps/web/src/app/api/v1/supplier/quotations/[quotationId]/route";
import * as submitRoute from "../../apps/web/src/app/api/v1/supplier/quotations/[quotationId]/submit/route";
import * as withdrawRoute from "../../apps/web/src/app/api/v1/supplier/quotations/[quotationId]/withdraw/route";
import * as reviseRoute from "../../apps/web/src/app/api/v1/supplier/quotations/[quotationId]/revise/route";
import { lockQuotationGraph, move, runTradeTransaction } from "../../apps/web/src/server/services/trade-state";
import { Jar, call, createUser, db, freshIp, json, signIn, uniqueEmail, type Json } from "./_helpers";
import { buyerMemberOf, makeBuyerCompany } from "./_buyer";
import { staffWith2fa } from "./_staff";
import { makeUpload } from "./_supplier";
import { withFlag } from "./_products";

afterAll(async () => db.$disconnect());

const token = () => Array.from({ length: 16 }, () => String.fromCharCode(97 + randomInt(26))).join("");
const RUN = token();
const key = () => `sqt-${token()}`;
const DAY = 86_400_000;
const utcDay = (d: Date) => d.toISOString().slice(0, 10);

type Level = "unverified" | "verified" | "verified_exporter" | "audited";
async function supplierCo(level: Level, status: "active" | "pending" | "suspended" = "active") {
  const tag = token();
  return db.supplierCompany.create({
    data: {
      id: randomUUID(),
      legalName: `Quote ${tag} Ltd (fictional)`,
      slug: `quote-${tag}`,
      companyType: "manufacturer",
      status,
      verificationLevel: level,
    },
  });
}
async function member(companyId: string, role: MembershipRole) {
  const user = await createUser({ email: uniqueEmail(`sqt-${role}-${RUN.slice(0, 6)}`), name: `Member ${role}` });
  await db.membership.create({ data: { id: randomUUID(), userId: user.id, companyKind: "supplier", supplierCompanyId: companyId, role } });
  const { jar } = await signIn(user.email, undefined, new Jar(freshIp()));
  return { ...user, jar };
}

let buyer: Awaited<ReturnType<typeof makeBuyerCompany>>;
let buyerOwner: Awaited<ReturnType<typeof buyerMemberOf>>;
let sup: Awaited<ReturnType<typeof supplierCo>>;
let other: Awaited<ReturnType<typeof supplierCo>>;
const m: Record<string, { id: string; jar: Jar }> = {};

beforeAll(async () => {
  buyer = await makeBuyerCompany(RUN);
  buyerOwner = await buyerMemberOf(buyer.id, "owner", `own-${RUN.slice(0, 6)}`);
  sup = await supplierCo("verified");
  other = await supplierCo("verified");
  for (const role of ["owner", "manager", "sales", "finance", "viewer", "logistics"] as const) m[role] = await member(sup.id, role);
  m.other = await member(other.id, "owner");
});

async function makeRfq(o: { status?: string; visibility?: "all_verified" | "exporters_only" | "invited"; deadline?: Date } = {}) {
  return db.rfq.create({
    data: {
      id: randomUUID(),
      buyerCompanyId: buyer.id,
      createdById: buyerOwner.id,
      title: `Cotton tote bags ${token()} (fictional)`,
      description: "Natural cotton, 38 x 42 cm",
      quantity: 2000,
      unit: "pcs",
      incoterm: "FOB",
      currency: "USD",
      visibility: o.visibility ?? "all_verified",
      deadline: o.deadline ?? new Date(Date.now() + 10 * DAY),
      status: (o.status ?? "published") as never,
      publishedAt: o.status === "draft" ? null : new Date(),
    },
  });
}
async function makeInquiry(supplierId: string, status = "sent") {
  return db.inquiry.create({
    data: { id: randomUUID(), buyerCompanyId: buyer.id, supplierId, createdById: buyerOwner.id, status: status as never, quantity: 500, unit: "pcs" },
  });
}

const post = (jar: Jar, body: unknown, idem: string | null = key()) =>
  call(listRoute.POST, "/api/v1/supplier/quotations", { jar, body, headers: idem ? { "idempotency-key": idem } : {} });
const getOne = (jar: Jar, id: string) => call(itemRoute.GET, `/api/v1/supplier/quotations/${id}`, { jar, params: { quotationId: id } });
const patch = (jar: Jar, id: string, body: unknown) =>
  call(itemRoute.PATCH, `/api/v1/supplier/quotations/${id}`, { jar, method: "PATCH", body, params: { quotationId: id } });
const del = (jar: Jar, id: string) =>
  call(itemRoute.DELETE, `/api/v1/supplier/quotations/${id}`, { jar, method: "DELETE", params: { quotationId: id } });
const submit = (jar: Jar, id: string) =>
  call(submitRoute.POST, `/api/v1/supplier/quotations/${id}/submit`, { jar, method: "POST", params: { quotationId: id } });
const withdraw = (jar: Jar, id: string, body: unknown = { reason: "Raw material prices changed" }) =>
  call(withdrawRoute.POST, `/api/v1/supplier/quotations/${id}/withdraw`, { jar, body, params: { quotationId: id } });
const revise = (jar: Jar, id: string, body: unknown, idem = key()) =>
  call(reviseRoute.POST, `/api/v1/supplier/quotations/${id}/revise`, {
    jar,
    body,
    params: { quotationId: id },
    headers: { "idempotency-key": idem },
  });
const list = (jar: Jar, qs = "") => call(listRoute.GET, `/api/v1/supplier/quotations${qs}`, { jar });

const price = (amountMinor: number) => ({ amountMinor, currency: "USD" });
const headRow = (publicId: string) => db.quotation.findUniqueOrThrow({ where: { publicId } });
const audits = (entityId: string, action?: string) =>
  db.auditLog.findMany({ where: { entityId, ...(action ? { action } : {}) }, orderBy: { createdAt: "asc" } });

/** A submitted RFQ quotation of `jar`'s company, through the API. */
async function submittedOnRfq(jar: Jar, rfqId: string, unitPrice = 150) {
  const c = await post(jar, { rfqId, unitPrice: price(unitPrice) });
  expect(c.status).toBe(201);
  const id = (await json(c)).id as string;
  const s = await submit(jar, id);
  expect(s.status, JSON.stringify(await s.clone().json())).toBe(200);
  return id;
}

/** BQT-04 is T3-15: move the head to revision_requested through the trade-state module, as the buyer would. */
async function requestRevision(publicId: string, note = "Please lower the unit price") {
  const q = await headRow(publicId);
  await runTradeTransaction(
    async (t) => {
      const g = (await lockQuotationGraph(t, q.id))!;
      await move(t, "quotation", g.quotation, {
        to: "revision_requested",
        action: "request_revision",
        actor: { id: buyerOwner.id, role: "buyer:owner" },
        data: { revisionRequestNote: note, decidedAt: t.at, decidedById: buyerOwner.id },
      });
    },
    { flags: {} },
  );
}

describe("SQT-02 create draft", () => {
  it("from an RFQ: 201 draft v1, prefilled from the RFQ, server total = qty × unit price (BR-QT-08), audited, no notice", async () => {
    const rfq = await makeRfq();
    const res = await post(m.sales!.jar, { rfqId: rfq.publicId, unitPrice: price(125) });
    expect(res.status).toBe(201);
    const b = await json(res);
    expect(b).toMatchObject({
      status: "draft",
      version: 1,
      editVersion: 1,
      quantity: 2000,
      unit: "pcs",
      incoterm: "FOB",
      unitPrice: price(125),
      total: price(250_000),
      validUntil: null,
      source: { kind: "rfq", rfq: { id: rfq.publicId, status: "published" }, inquiry: null },
      buyer: { kind: "rfq_summary", rfqBuyer: { country: "DE", businessType: "importer" } },
    });
    expect(JSON.stringify(b.buyer)).not.toContain(buyer.name);
    expect(b.actions).toMatchObject({ edit: true, delete: true, submit: true, withdraw: false, revise: false });
    const row = await headRow(b.id);
    expect(row.totalMinor).toBe(250_000n);
    expect((await audits(row.id)).map((a) => a.action)).toEqual(["quotation.created"]);
    expect(await db.notification.count({ where: { userId: buyerOwner.id, data: { path: ["quotationId"], equals: b.id } } })).toBe(0);
  });

  it("the total ignores a client-sent total and stays null until quantity and price are known", async () => {
    const rfq = await makeRfq();
    const res = await post(m.owner!.jar, { rfqId: rfq.publicId, quantity: null });
    const b = await json(res);
    expect(res.status).toBe(201);
    expect(b.total).toBeNull();
    expect((await post(m.owner!.jar, { rfqId: rfq.publicId, total: price(1) })).status).toBe(422);
  });

  it("needs an Idempotency-Key; exactly one of rfqId / inquiryId", async () => {
    const rfq = await makeRfq();
    expect((await post(m.sales!.jar, { rfqId: rfq.publicId }, null)).status).toBe(422);
    expect((await post(m.sales!.jar, {})).status).toBe(422);
    const inq = await makeInquiry(sup.id);
    expect((await post(m.sales!.jar, { rfqId: rfq.publicId, inquiryId: inq.publicId })).status).toBe(422);
  });

  it("freight is 422 not_available while FF_QUOTATION_TEMPLATES is off", async () => {
    // Off branch kept on purpose: B-08 is approved (flag on outside production; the ON freight line is covered by the
    // BR-QT-11 tests below) but production keeps FF_QUOTATION_TEMPLATES off.
    await withFlag("FF_QUOTATION_TEMPLATES", false, async () => {
      const rfq = await makeRfq();
      const res = await post(m.sales!.jar, { rfqId: rfq.publicId, freight: price(100) });
      expect(res.status).toBe(422);
      expect((await json(res)).error.details.issues[0]).toMatchObject({ path: "freight", code: "not_available" });
    });
  });

  it("permission matrix: owner / manager / sales create; finance, viewer, logistics, buyers and staff get 403", async () => {
    const rfq = await makeRfq();
    // One RFQ per creating role: FF_RFQ_LIMITS (B-06, approved) allows one non-terminal quotation per supplier per RFQ.
    for (const role of ["owner", "manager"] as const) expect((await post(m[role]!.jar, { rfqId: (await makeRfq()).publicId })).status, role).toBe(201);
    for (const role of ["finance", "viewer", "logistics"] as const) {
      const res = await post(m[role]!.jar, { rfqId: rfq.publicId });
      expect(res.status, role).toBe(403);
    }
    expect((await post(buyerOwner.jar, { rfqId: rfq.publicId })).status).toBe(403);
    const staff = await staffWith2fa(["support"], `sqt-${RUN.slice(0, 5)}`);
    expect((await post(staff.jar, { rfqId: rfq.publicId })).status).toBe(403);
    expect((await list(staff.jar)).status).toBe(403);
  });

  it("BR-VER-13: an Unverified supplier sees an all_verified RFQ but cannot quote (403 supplier_not_verified)", async () => {
    const unv = await supplierCo("unverified");
    const u = await member(unv.id, "owner");
    const rfq = await makeRfq();
    const res = await post(u.jar, { rfqId: rfq.publicId });
    expect(res.status).toBe(403);
    expect((await json(res)).error.details.reason).toBe("supplier_not_verified");
    expect(await db.quotation.count({ where: { supplierId: unv.id } })).toBe(0);
  });

  it("B-81: a pending company that finished registration reads an all_verified RFQ but cannot quote (403 supplier_not_verified)", async () => {
    const pend = await supplierCo("unverified", "pending");
    await db.supplierCompany.update({ where: { id: pend.id }, data: { onboardingCompletedAt: new Date() } });
    const u = await member(pend.id, "owner");
    const rfq = await makeRfq();
    const res = await post(u.jar, { rfqId: rfq.publicId });
    expect(res.status).toBe(403);
    expect((await json(res)).error.details.reason).toBe("supplier_not_verified");
    expect(await db.quotation.count({ where: { supplierId: pend.id } })).toBe(0);
  });

  it("inquiry quotes need ≥ Verified while FF_UNVERIFIED_SUPPLIER_LISTING is off; on, Unverified may quote", async () => {
    const unv = await supplierCo("unverified");
    const u = await member(unv.id, "owner");
    const inq = await makeInquiry(unv.id);
    // Off branch kept on purpose: production keeps FF_UNVERIFIED_SUPPLIER_LISTING off (B-09 approved outside production only).
    await withFlag("FF_UNVERIFIED_SUPPLIER_LISTING", false, async () => {
      const res = await post(u.jar, { inquiryId: inq.publicId });
      expect(res.status).toBe(403);
      expect((await json(res)).error.details.reason).toBe("supplier_not_verified");
    });
    await withFlag("FF_UNVERIFIED_SUPPLIER_LISTING", true, async () => {
      expect((await post(u.jar, { inquiryId: inq.publicId })).status).toBe(201);
    });
  });

  it("RFQ_VISIBLE: exporters_only hidden from Verified (404), quotable for Verified Exporter; invite-only hidden; draft hidden", async () => {
    const ex = await makeRfq({ visibility: "exporters_only" });
    expect((await post(m.sales!.jar, { rfqId: ex.publicId })).status).toBe(404);
    const exporter = await supplierCo("verified_exporter");
    const e = await member(exporter.id, "sales");
    expect((await post(e.jar, { rfqId: ex.publicId })).status).toBe(201);

    const inv = await makeRfq({ visibility: "invited" });
    expect((await post(m.sales!.jar, { rfqId: inv.publicId })).status).toBe(404);
    await db.rfqInvite.create({ data: { id: randomUUID(), rfqId: inv.id, supplierId: sup.id } });
    expect((await post(m.sales!.jar, { rfqId: inv.publicId })).status).toBe(201);

    const draft = await makeRfq({ status: "draft" });
    expect((await post(m.sales!.jar, { rfqId: draft.publicId })).status).toBe(404);
  });

  it("an RFQ past its deadline is 409 invalid_state_transition with entity rfq and effectiveStatus expired", async () => {
    const rfq = await makeRfq({ deadline: new Date(Date.now() - 1000) });
    const res = await post(m.sales!.jar, { rfqId: rfq.publicId });
    expect(res.status).toBe(409);
    expect((await json(res)).error.details).toMatchObject({
      reason: "invalid_state_transition",
      entity: "rfq",
      currentStatus: "published",
      effectiveStatus: "expired",
    });
  });

  it("a member of a suspended supplier gets 403 supplier_suspended", async () => {
    const susp = await supplierCo("verified", "suspended");
    const s = await member(susp.id, "owner");
    const inq = await makeInquiry(susp.id);
    const res = await post(s.jar, { inquiryId: inq.publicId });
    expect(res.status).toBe(403);
    expect((await json(res)).error.details.reason).toBe("supplier_suspended");
  });

  it("inquiry: another supplier's inquiry is 404, a closed inquiry 409 (entity inquiry); prefill from the inquiry", async () => {
    const mine = await makeInquiry(sup.id);
    const ok = await post(m.sales!.jar, { inquiryId: mine.publicId });
    expect(ok.status).toBe(201);
    expect(await json(ok)).toMatchObject({
      quantity: 500,
      unit: "pcs",
      source: { kind: "inquiry", inquiry: { id: mine.publicId, status: "sent" } },
      buyer: { kind: "inquiry_buyer", inquiryBuyer: { id: buyer.publicId, companyName: buyer.name } },
    });
    const theirs = await makeInquiry(other.id);
    expect((await post(m.sales!.jar, { inquiryId: theirs.publicId })).status).toBe(404);
    const closed = await makeInquiry(sup.id, "closed");
    const res = await post(m.sales!.jar, { inquiryId: closed.publicId });
    expect(res.status).toBe(409);
    expect((await json(res)).error.details).toMatchObject({ entity: "inquiry", currentStatus: "closed" });
  });

  it("attach-time rules (ADR-009 item 4): own ready quotation_attachment only", async () => {
    const rfq = await makeRfq();
    const mine = await makeUpload(m.sales!.id, "quotation_attachment", sup.id);
    const res = await post(m.sales!.jar, { rfqId: rfq.publicId, attachmentUploadIds: [mine.id] });
    expect(res.status).toBe(201);
    const b = await json(res);
    expect(b.attachments).toEqual([
      expect.objectContaining({ uploadId: mine.id, contentUrl: `/api/v1/uploads/${mine.id}/content` }),
    ]);
    const f = await db.fileObject.findUniqueOrThrow({ where: { id: mine.id } });
    expect(f).toMatchObject({ status: "attached", attachedType: "Quotation" });
    // Already attached → 409 upload_in_use; a teammate's upload or a wrong purpose → 422. Each try uses a fresh RFQ:
    // FF_RFQ_LIMITS (B-06, approved) would otherwise refuse a second open quotation on the same RFQ first.
    const reused = await post(m.sales!.jar, { rfqId: (await makeRfq()).publicId, attachmentUploadIds: [mine.id] });
    expect(reused.status).toBe(409);
    expect((await json(reused)).error.details.reason).toBe("upload_in_use");
    const teammate = await makeUpload(m.owner!.id, "quotation_attachment", sup.id);
    expect((await post(m.sales!.jar, { rfqId: (await makeRfq()).publicId, attachmentUploadIds: [teammate.id] })).status).toBe(422);
    const wrong = await makeUpload(m.sales!.id, "rfq_attachment", sup.id);
    expect((await post(m.sales!.jar, { rfqId: (await makeRfq()).publicId, attachmentUploadIds: [wrong.id] })).status).toBe(422);
  });
});

describe("SQT-03 / SQT-04 / SQT-08 drafts", () => {
  const ds = {} as { s: { id: string; jar: Jar } };
  beforeAll(async () => {
    ds.s = await member(sup.id, "sales");
  });

  it("SQT-03: finance and viewer read; logistics 403; another company and a snapshot id 404", async () => {
    const rfq = await makeRfq();
    const id = (await json(await post(ds.s.jar, { rfqId: rfq.publicId }))).id as string;
    for (const role of ["owner", "manager", "sales", "finance", "viewer"] as const) {
      const r = await getOne(m[role]!.jar, id);
      expect(r.status, role).toBe(200);
    }
    expect((await getOne(m.finance!.jar, id).then(json)).actions).toMatchObject({ edit: false, submit: false });
    expect((await getOne(m.logistics!.jar, id)).status).toBe(403);
    expect((await getOne(m.other!.jar, id)).status).toBe(404);
    expect((await getOne(ds.s.jar, `${id}-v1`)).status).toBe(404);
    expect((await getOne(buyerOwner.jar, id)).status).toBe(403);
  });

  it("SQT-04: edit_version concurrency, recomputed total, audit with changed fields only, IDOR 404, non-draft 409", async () => {
    const rfq = await makeRfq();
    const id = (await json(await post(ds.s.jar, { rfqId: rfq.publicId, unitPrice: price(100) }))).id as string;
    const ok = await patch(m.manager!.jar, id, { editVersion: 1, quantity: 3000, notes: "Includes printing" });
    expect(ok.status).toBe(200);
    expect(await json(ok)).toMatchObject({ editVersion: 2, quantity: 3000, total: price(300_000), notes: "Includes printing" });
    const stale = await patch(ds.s.jar, id, { editVersion: 1, quantity: 10 });
    expect(stale.status).toBe(409);
    expect((await json(stale)).error.details).toMatchObject({ reason: "stale_version", currentVersion: 2 });
    const row = await headRow(id);
    const upd = await audits(row.id, "quotation.updated");
    expect(upd).toHaveLength(1);
    expect(upd[0]!.before).toEqual({ quantity: 2000, total: price(200_000), notes: null, editVersion: 1 });
    expect(upd[0]!.after).toEqual({ quantity: 3000, total: price(300_000), notes: "Includes printing", editVersion: 2 });
    expect((await patch(m.other!.jar, id, { editVersion: 2, quantity: 1 })).status).toBe(404);
    expect((await patch(m.viewer!.jar, id, { editVersion: 2, quantity: 1 })).status).toBe(403);
    expect((await submit(ds.s.jar, id)).status).toBe(200);
    const late = await patch(ds.s.jar, id, { editVersion: 3, quantity: 1 });
    expect(late.status).toBe(409);
    expect((await json(late)).error.details).toMatchObject({ reason: "invalid_state_transition", currentStatus: "submitted", attemptedAction: "edit" });
  });

  it("SQT-04: a validUntil before today is 422; dropped draft files are released", async () => {
    const rfq = await makeRfq();
    const f = await makeUpload(ds.s.id, "quotation_attachment", sup.id);
    const id = (await json(await post(ds.s.jar, { rfqId: rfq.publicId, attachmentUploadIds: [f.id] }))).id as string;
    const yesterday = utcDay(new Date(Date.now() - DAY));
    expect((await patch(ds.s.jar, id, { editVersion: 1, validUntil: yesterday })).status).toBe(422);
    const res = await patch(ds.s.jar, id, { editVersion: 1, attachmentUploadIds: [] });
    expect(res.status).toBe(200);
    expect(await db.fileObject.findUniqueOrThrow({ where: { id: f.id } })).toMatchObject({ status: "ready", attachedId: null });
  });

  it("SQT-08: deletes a draft (204, audit, files released); a submitted quotation is 409; a repeat 404", async () => {
    const rfq = await makeRfq();
    const f = await makeUpload(ds.s.id, "quotation_attachment", sup.id);
    const id = (await json(await post(ds.s.jar, { rfqId: rfq.publicId, attachmentUploadIds: [f.id] }))).id as string;
    const row = await headRow(id);
    expect((await del(m.other!.jar, id)).status).toBe(404);
    expect((await del(m.finance!.jar, id)).status).toBe(403);
    expect((await del(ds.s.jar, id)).status).toBe(204);
    expect(await db.quotation.findUnique({ where: { id: row.id } })).toBeNull();
    expect((await audits(row.id)).map((a) => a.action)).toEqual(["quotation.created", "quotation.deleted"]);
    expect(await db.fileObject.findUniqueOrThrow({ where: { id: f.id } })).toMatchObject({ status: "ready", attachedId: null });
    expect((await del(ds.s.jar, id)).status).toBe(404);
    const sub = await submittedOnRfq(ds.s.jar, rfq.publicId);
    const r = await del(ds.s.jar, sub);
    expect(r.status).toBe(409);
    expect((await json(r)).error.details).toMatchObject({ attemptedAction: "delete", currentStatus: "submitted" });
  });
});

describe("SQT-05 submit", () => {
  const ds = {} as { s: { id: string; jar: Jar } };
  beforeAll(async () => {
    ds.s = await member(sup.id, "sales");
  });

  it("completeness 422; then Submitted with +14 d validity, RFQ Quotes Received once, quote_count, audits, buyer notice", async () => {
    const rfq = await makeRfq();
    const id = (await json(await post(ds.s.jar, { rfqId: rfq.publicId }))).id as string;
    const bad = await submit(ds.s.jar, id);
    expect(bad.status).toBe(422);
    expect((await json(bad)).error.details.issues.map((i: Json) => i.path)).toEqual(["unitPrice"]);
    await patch(ds.s.jar, id, { editVersion: 1, unitPrice: price(140) });

    const res = await submit(ds.s.jar, id);
    expect(res.status).toBe(200);
    const b = await json(res);
    expect(b).toMatchObject({ status: "submitted", source: { rfq: { status: "quotes_received" } } });
    expect(b.validUntil).toBe(utcDay(new Date(Date.now() + 14 * DAY)));
    expect(b.actions).toMatchObject({ withdraw: true, edit: false, submit: false });
    const q = await headRow(id);
    expect(q.submittedAt).not.toBeNull();
    expect((await audits(q.id)).map((a) => a.action)).toEqual(["quotation.created", "quotation.updated", "quotation.submitted"]);
    const r1 = await db.rfq.findUniqueOrThrow({ where: { id: rfq.id } });
    expect(r1).toMatchObject({ status: "quotes_received", quoteCount: 1 });
    expect((await audits(rfq.id)).map((a) => a.action)).toEqual(["rfq.quotes_received"]);
    const notes = await db.notification.findMany({ where: { userId: buyerOwner.id, type: "quotation.received" } });
    expect(notes.some((n) => n.title.includes(id) && n.link === `/buyer/rfqs/${rfq.publicId}`)).toBe(true);

    // A second supplier: RFQ unchanged (already quotes_received), count 2, no second RFQ audit row.
    await submittedOnRfq(m.other!.jar, rfq.publicId, 130);
    expect(await db.rfq.findUniqueOrThrow({ where: { id: rfq.id } })).toMatchObject({ status: "quotes_received", quoteCount: 2 });
    expect(await audits(rfq.id, "rfq.quotes_received")).toHaveLength(1);

    // Repeat submit → 409 with details.
    const again = await submit(ds.s.jar, id);
    expect(again.status).toBe(409);
    expect((await json(again)).error.details).toMatchObject({
      reason: "invalid_state_transition",
      entity: "quotation",
      currentStatus: "submitted",
      attemptedAction: "submit",
    });
  });

  it("inquiry quotation: inquiry → Quoted (BR-INQ-04) with its audit row; a closed inquiry refuses (409 entity inquiry)", async () => {
    const inq = await makeInquiry(sup.id, "replied");
    const id = (await json(await post(ds.s.jar, { inquiryId: inq.publicId, unitPrice: price(90) }))).id as string;
    const res = await submit(ds.s.jar, id);
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ status: "submitted", total: price(45_000), source: { inquiry: { status: "quoted" } } });
    expect((await audits(inq.id)).map((a) => a.action)).toEqual(["inquiry.quoted"]);

    const inq2 = await makeInquiry(sup.id);
    const id2 = (await json(await post(ds.s.jar, { inquiryId: inq2.publicId, unitPrice: price(90) }))).id as string;
    await db.inquiry.update({ where: { id: inq2.id }, data: { status: "closed" } });
    const closed = await submit(ds.s.jar, id2);
    expect(closed.status).toBe(409);
    expect((await json(closed)).error.details).toMatchObject({ entity: "inquiry", currentStatus: "closed" });
    expect((await headRow(id2)).status).toBe("draft");
  });

  it("RFQ deadline passed between draft and submit → 409 entity rfq, effectiveStatus expired, nothing written", async () => {
    const rfq = await makeRfq();
    const id = (await json(await post(ds.s.jar, { rfqId: rfq.publicId, unitPrice: price(100) }))).id as string;
    await db.rfq.update({ where: { id: rfq.id }, data: { deadline: new Date(Date.now() - 1000) } });
    const res = await submit(ds.s.jar, id);
    expect(res.status).toBe(409);
    expect((await json(res)).error.details).toMatchObject({ entity: "rfq", effectiveStatus: "expired" });
    expect((await headRow(id)).status).toBe("draft");
    expect(await audits(rfq.id)).toHaveLength(0);
  });

  it("a supplier downgraded to Unverified after drafting cannot submit (403); IDOR 404; finance 403", async () => {
    const co = await supplierCo("verified");
    const s = await member(co.id, "owner");
    const rfq = await makeRfq();
    const id = (await json(await post(s.jar, { rfqId: rfq.publicId, unitPrice: price(100) }))).id as string;
    expect((await submit(m.other!.jar, id)).status).toBe(404);
    expect((await submit(m.finance!.jar, id)).status).toBe(403);
    await db.supplierCompany.update({ where: { id: co.id }, data: { verificationLevel: "unverified" } });
    const res = await submit(s.jar, id);
    expect(res.status).toBe(403);
    expect((await json(res)).error.details.reason).toBe("supplier_not_verified");
    expect((await getOne(s.jar, id).then(json)).quoteLock).toMatchObject({ reason: "supplier_not_verified" });
  });
});

describe("SQT-06 withdraw and the BR-QT-13 expiry boundary", () => {
  const ds = {} as { s: { id: string; jar: Jar } };
  beforeAll(async () => {
    ds.s = await member(sup.id, "sales");
  });

  it("withdraws with a reason (audit, RFQ unchanged); reason required; draft and repeat 409", async () => {
    const rfq = await makeRfq();
    const id = await submittedOnRfq(ds.s.jar, rfq.publicId);
    expect((await withdraw(ds.s.jar, id, {})).status).toBe(422);
    expect((await withdraw(ds.s.jar, id, { reason: "x" })).status).toBe(422);
    expect((await withdraw(m.other!.jar, id)).status).toBe(404);
    expect((await withdraw(m.viewer!.jar, id)).status).toBe(403);
    const res = await withdraw(ds.s.jar, id);
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ status: "withdrawn", decision: { withdrawReason: "Raw material prices changed" } });
    const q = await headRow(id);
    const w = await audits(q.id, "quotation.withdrawn");
    expect(w).toHaveLength(1);
    expect(w[0]!.after).toMatchObject({ status: "withdrawn", withdrawReason: "Raw material prices changed" });
    expect(await db.rfq.findUniqueOrThrow({ where: { id: rfq.id } })).toMatchObject({ status: "quotes_received", quoteCount: 1 });
    // BR-NOT-20 approved (B-68, FF_NOTIFY_TRADE_EVENTS on): the buyer hears quotation.withdrawn once.
    expect(await db.notification.count({ where: { userId: buyerOwner.id, type: "quotation.withdrawn", title: { contains: id } } })).toBe(1);
    const again = await withdraw(ds.s.jar, id);
    expect(again.status).toBe(409);
    expect((await json(again)).error.details).toMatchObject({ currentStatus: "withdrawn", attemptedAction: "withdraw" });
    const draft = (await json(await post(ds.s.jar, { rfqId: rfq.publicId }))).id as string;
    expect((await withdraw(ds.s.jar, draft)).status).toBe(409);
  });

  it("valid through the end of valid_until (UTC): today still withdrawable; yesterday counts as expired (409, nothing written)", async () => {
    const rfq = await makeRfq();
    const today = await submittedOnRfq(ds.s.jar, rfq.publicId);
    await db.quotation.update({ where: { publicId: today }, data: { validUntil: new Date(`${utcDay(new Date())}T00:00:00Z`) } });
    expect((await withdraw(ds.s.jar, today)).status).toBe(200);

    const rfq2 = await makeRfq();
    const past = await submittedOnRfq(ds.s.jar, rfq2.publicId);
    await db.quotation.update({ where: { publicId: past }, data: { validUntil: new Date(`${utcDay(new Date(Date.now() - DAY))}T00:00:00Z`) } });
    const before = (await audits((await headRow(past)).id)).length;
    const res = await withdraw(ds.s.jar, past);
    expect(res.status).toBe(409);
    expect((await json(res)).error.details).toMatchObject({
      reason: "invalid_state_transition",
      entity: "quotation",
      currentStatus: "submitted",
      effectiveStatus: "expired",
    });
    expect((await headRow(past)).status).toBe("submitted");
    expect(await audits((await headRow(past)).id)).toHaveLength(before);
    const detail = await json(await getOne(ds.s.jar, past));
    expect(detail.status).toBe("expired");
    expect(detail.actions.withdraw).toBe(false);
  });
});

describe("SQT-07 revise", () => {
  const ds = {} as { s: { id: string; jar: Jar } };
  beforeAll(async () => {
    ds.s = await member(sup.id, "sales");
  });

  it("revision_requested → revised: snapshot QT-…-v1 frozen, head v2, diff, audit before/after versions, buyer notice", async () => {
    const rfq = await makeRfq();
    const f1 = await makeUpload(ds.s.id, "quotation_attachment", sup.id);
    const c = await post(ds.s.jar, { rfqId: rfq.publicId, unitPrice: price(150), attachmentUploadIds: [f1.id] });
    const id = (await json(c)).id as string;
    expect((await submit(ds.s.jar, id)).status).toBe(200);
    // Revise is only from revision_requested.
    const early = await revise(ds.s.jar, id, { unitPrice: price(140) });
    expect(early.status).toBe(409);
    expect((await json(early)).error.details).toMatchObject({ currentStatus: "submitted", attemptedAction: "submit_revision" });

    await requestRevision(id);
    const detailBefore = await json(await getOne(ds.s.jar, id));
    expect(detailBefore.revisionRequest).toMatchObject({ note: "Please lower the unit price" });
    expect(detailBefore.actions.revise).toBe(true);

    const f2 = await makeUpload(ds.s.id, "quotation_attachment", sup.id);
    const idem = key();
    const res = await revise(ds.s.jar, id, { unitPrice: price(140), leadTimeDays: 30, attachmentUploadIds: [f2.id] }, idem);
    expect(res.status).toBe(200);
    const b = await json(res);
    expect(b.quotation).toMatchObject({ id, status: "revised", version: 2, total: price(280_000) });
    expect(b.diff.fromVersion).toBe(1);
    expect(b.diff.toVersion).toBe(2);
    const fields = b.diff.changes.map((x: Json) => x.field).sort();
    expect(fields).toEqual(["attachments", "leadTimeDays", "unitPrice"]);
    expect(b.diff.changes.find((x: Json) => x.field === "unitPrice")).toEqual({ field: "unitPrice", before: price(150), after: price(140) });
    expect(b.quotation.versions.map((v: Json) => [v.versionId, v.version, v.status, v.isCurrent])).toEqual([
      [`${id}-v1`, 1, "revision_requested", false],
      [id, 2, "revised", true],
    ]);
    expect(b.quotation.versions[0].revisionRequest).toMatchObject({ note: "Please lower the unit price" });
    expect(b.quotation.diff).toEqual(b.diff);

    const head = await headRow(id);
    const snap = await db.quotation.findUniqueOrThrow({ where: { publicId: `${id}-v1` } });
    expect(snap).toMatchObject({ parentQuotationId: head.id, version: 1, status: "revision_requested", unitPriceMinor: 150n, totalMinor: 300_000n });
    expect(snap.attachmentFileIds).toEqual([f1.id]);
    expect(head).toMatchObject({ version: 2, status: "revised", unitPriceMinor: 140n, leadTimeDays: 30 });
    // The dropped file stays attached (the snapshot keeps it); the new one attaches to the head.
    expect(await db.fileObject.findUniqueOrThrow({ where: { id: f1.id } })).toMatchObject({ status: "attached", attachedId: head.id });
    expect(await db.fileObject.findUniqueOrThrow({ where: { id: f2.id } })).toMatchObject({ status: "attached", attachedId: head.id });

    const rev = await audits(head.id, "quotation.revised");
    expect(rev).toHaveLength(1);
    expect(rev[0]!.before).toMatchObject({ status: "revision_requested", version: 1, unitPrice: price(150) });
    expect(rev[0]!.after).toMatchObject({ status: "revised", version: 2, unitPrice: price(140) });
    expect(await audits(snap.id)).toHaveLength(0);
    const notes = await db.notification.findMany({ where: { userId: buyerOwner.id, type: "quotation.received" } });
    expect(notes.some((n) => n.title.includes(`${id} revised (version 2)`))).toBe(true);

    // Same key and body replays; no second snapshot.
    const replay = await revise(ds.s.jar, id, { unitPrice: price(140), leadTimeDays: 30, attachmentUploadIds: [f2.id] }, idem);
    expect(replay.status).toBe(200);
    expect(replay.headers.get("Idempotent-Replayed")).toBe("true");
    expect(await db.quotation.count({ where: { parentQuotationId: head.id } })).toBe(1);

    // Snapshots are never listed.
    const page = await json(await list(ds.s.jar, `?rfqId=${rfq.publicId}`));
    expect(page.items.map((i: Json) => i.id)).toEqual([id]);
  });

  it("revise: IDOR 404, logistics 403, incomplete 422, past-validity 409 effectiveStatus expired", async () => {
    const rfq = await makeRfq();
    const id = await submittedOnRfq(ds.s.jar, rfq.publicId);
    await requestRevision(id);
    expect((await revise(m.other!.jar, id, { unitPrice: price(1) })).status).toBe(404);
    expect((await revise(m.logistics!.jar, id, { unitPrice: price(1) })).status).toBe(403);
    expect((await revise(ds.s.jar, id, { unitPrice: null })).status).toBe(422);
    await db.quotation.update({ where: { publicId: id }, data: { validUntil: new Date(`${utcDay(new Date(Date.now() - DAY))}T00:00:00Z`) } });
    const res = await revise(ds.s.jar, id, { unitPrice: price(120) });
    expect(res.status).toBe(409);
    expect((await json(res)).error.details).toMatchObject({ effectiveStatus: "expired", entity: "quotation" });
    expect(await db.quotation.count({ where: { publicId: `${id}-v1` } })).toBe(0);
  });
});

describe("SQT-01 list (CTO D5 tabs, effective status)", () => {
  const ds = {} as { s: { id: string; jar: Jar } };
  beforeAll(async () => {
    ds.s = await member(sup.id, "sales");
  });

  it("tabs and counts follow the effective status; Finance and Viewer read; logistics 403; other companies never listed", async () => {
    const co = await supplierCo("verified");
    const s = await member(co.id, "owner");
    const fin = await member(co.id, "finance");
    const log = await member(co.id, "logistics");
    const rfq = await makeRfq();
    const draft = (await json(await post(s.jar, { rfqId: rfq.publicId }))).id as string;
    const sub = await submittedOnRfq(s.jar, (await makeRfq()).publicId);
    const exp = await submittedOnRfq(s.jar, (await makeRfq()).publicId);
    await db.quotation.update({ where: { publicId: exp }, data: { validUntil: new Date(`${utcDay(new Date(Date.now() - DAY))}T00:00:00Z`) } });
    const wd = await submittedOnRfq(s.jar, (await makeRfq()).publicId);
    await withdraw(s.jar, wd);
    const rr = await submittedOnRfq(s.jar, (await makeRfq()).publicId);
    await requestRevision(rr);

    const all = await json(await list(fin.jar));
    expect(all.items.map((i: Json) => i.id).sort()).toEqual([draft, sub, exp, wd, rr].sort());
    expect(all.counts).toEqual({ draft: 1, submitted: 1, revision_requested: 1, accepted: 0, rejected: 0, expired: 1, withdrawn: 1 });
    expect(all.items.find((i: Json) => i.id === exp).status).toBe("expired");
    expect((await json(await list(s.jar, "?tab=submitted"))).items.map((i: Json) => i.id)).toEqual([sub]);
    expect((await json(await list(s.jar, "?tab=expired"))).items.map((i: Json) => i.id)).toEqual([exp]);
    expect((await json(await list(s.jar, `?q=${sub}`))).items.map((i: Json) => i.id)).toEqual([sub]);
    expect((await json(await list(s.jar, "?source=inquiry"))).items).toHaveLength(0);
    const page1 = await json(await list(s.jar, "?limit=2"));
    expect(page1.items).toHaveLength(2);
    const page2 = await json(await list(s.jar, `?limit=2&cursor=${page1.nextCursor}`));
    expect(page2.items.map((i: Json) => i.id)).not.toContain(page1.items[0].id);
    expect((await list(log.jar)).status).toBe(403);
    expect((await json(await list(m.other!.jar))).items.map((i: Json) => i.id)).not.toContain(sub);
  });
});

describe("C11 write limit", () => {
  it("SQT-02 and SQT-05 share the 60/min `write` class per user: the 61st write is 429", async () => {
    const s = await member(sup.id, "sales");
    for (let i = 0; i < 60; i++) expect((await post(s.jar, {})).status).toBe(422);
    const res = await submit(s.jar, "QT-99999999");
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).not.toBeNull();
  });
});

describe("BR-RFQ-11 one open quotation per supplier per RFQ (FF_RFQ_LIMITS, B-06)", () => {
  const ds = {} as { s: { id: string; jar: Jar }; o: { id: string; jar: Jar } };
  beforeAll(async () => {
    ds.s = await member(sup.id, "sales");
    ds.o = await member(other.id, "sales");
  });

  it("FF_RFQ_LIMITS on: a second non-terminal quotation is 409 already_exists on create and on submit; other companies, revisions and a withdrawn one do not count", async () => {
    const rfq = await makeRfq();
    await withFlag("FF_RFQ_LIMITS", true, async () => {
      const a = await post(ds.s.jar, { rfqId: rfq.publicId, unitPrice: price(150) });
      expect(a.status).toBe(201);
      const aId = (await json(a)).id as string;

      // A draft is non-terminal: a second draft on the same RFQ is refused, nothing written.
      const before = await db.quotation.count({ where: { rfqId: rfq.id, supplierId: sup.id } });
      const dup = await post(ds.s.jar, { rfqId: rfq.publicId, unitPrice: price(140) });
      expect(dup.status).toBe(409);
      expect((await json(dup)).error.details.reason).toBe("already_exists");
      expect(await db.quotation.count({ where: { rfqId: rfq.id, supplierId: sup.id } })).toBe(before);

      // Another company quotes the same RFQ freely.
      await submittedOnRfq(ds.o.jar, rfq.publicId, 145);

      // Submitted (open): still the company's one quotation.
      expect((await submit(ds.s.jar, aId)).status).toBe(200);
      const dup2 = await post(ds.s.jar, { rfqId: rfq.publicId, unitPrice: price(130) });
      expect(dup2.status).toBe(409);
      expect((await json(dup2)).error.details.reason).toBe("already_exists");

      // Revisions are versions of the same quotation (B-06), not a second one.
      await requestRevision(aId);
      expect((await revise(ds.s.jar, aId, { unitPrice: price(135) })).status).toBe(200);
      expect(await db.quotation.count({ where: { rfqId: rfq.id, supplierId: sup.id, parentQuotationId: null } })).toBe(1);

      // Withdrawn is terminal: the company may quote again.
      expect((await withdraw(ds.s.jar, aId)).status).toBe(200);
      const again = await post(ds.s.jar, { rfqId: rfq.publicId, unitPrice: price(130) });
      expect(again.status).toBe(201);
      expect((await submit(ds.s.jar, (await json(again)).id as string)).status).toBe(200);
    });
  });

  it("FF_RFQ_LIMITS on: of two drafts made while it was off, the second open one is 409 at submit until the other is deleted", async () => {
    const rfq = await makeRfq();
    let first = "";
    let second = "";
    await withFlag("FF_RFQ_LIMITS", false, async () => {
      first = (await json(await post(ds.s.jar, { rfqId: rfq.publicId, unitPrice: price(150) }))).id as string;
      second = (await json(await post(ds.s.jar, { rfqId: rfq.publicId, unitPrice: price(149) }))).id as string;
    });
    await withFlag("FF_RFQ_LIMITS", true, async () => {
      const res = await submit(ds.s.jar, first);
      expect(res.status).toBe(409);
      expect((await json(res)).error.details.reason).toBe("already_exists");
      expect((await headRow(first)).status).toBe("draft");
      expect(await audits((await headRow(first)).id, "quotation.submitted")).toHaveLength(0);
      expect((await db.rfq.findUniqueOrThrow({ where: { id: rfq.id } })).quoteCount).toBe(0);
      expect((await del(ds.s.jar, second)).status).toBe(204);
      expect((await submit(ds.s.jar, first)).status).toBe(200);
    });
  });

  it("FF_RFQ_LIMITS off: not enforced, a company may hold several open quotations on one RFQ", async () => {
    const rfq = await makeRfq();
    await withFlag("FF_RFQ_LIMITS", false, async () => {
      const a = await submittedOnRfq(ds.s.jar, rfq.publicId, 150);
      const b = await submittedOnRfq(ds.s.jar, rfq.publicId, 140);
      expect(a).not.toBe(b);
      const d = await post(ds.s.jar, { rfqId: rfq.publicId, unitPrice: price(130) });
      expect(d.status).toBe(201);
    });
    expect(await db.quotation.count({ where: { rfqId: rfq.id, supplierId: sup.id, status: "submitted" } })).toBe(2);
    expect((await db.rfq.findUniqueOrThrow({ where: { id: rfq.id } })).quoteCount).toBe(2);
  });
});

describe("BR-QT-11 freight line: server total = qty × unit price + freight (FF_QUOTATION_TEMPLATES, B-08)", () => {
  const ds = {} as { s: { id: string; jar: Jar } };
  beforeAll(async () => {
    ds.s = await member(sup.id, "sales");
  });

  it("FF_QUOTATION_TEMPLATES on: create, edit and submit keep total = quantity × unitPrice + freight in minor units; a client total is refused", async () => {
    const rfq = await makeRfq(); // quantity 2000, USD
    await withFlag("FF_QUOTATION_TEMPLATES", true, async () => {
      const c = await post(ds.s.jar, { rfqId: rfq.publicId, unitPrice: price(125), freight: price(12_500) });
      expect(c.status).toBe(201);
      const b = await json(c);
      // 2000 × 125 + 12_500 = 262_500 minor units (USD 2,625.00).
      expect(b).toMatchObject({ quantity: 2000, unitPrice: price(125), freight: price(12_500), total: price(262_500) });
      const row = await headRow(b.id);
      expect(row).toMatchObject({ freightMinor: 12_500n, totalMinor: 262_500n, currency: "USD" });

      // Quantity and freight change: the server recomputes.
      const p = await patch(ds.s.jar, b.id, { editVersion: 1, quantity: 3000, freight: price(40_000) });
      expect(p.status).toBe(200);
      expect(await json(p)).toMatchObject({ quantity: 3000, freight: price(40_000), total: price(415_000) });
      expect((await headRow(b.id)).totalMinor).toBe(415_000n);

      // Clearing freight (null) stores 0 and drops it from the total.
      const cleared = await patch(ds.s.jar, b.id, { editVersion: 2, freight: null });
      expect(await json(cleared)).toMatchObject({ freight: price(0), total: price(375_000) });
      const back = await patch(ds.s.jar, b.id, { editVersion: 3, freight: price(40_000) });
      expect(await json(back)).toMatchObject({ total: price(415_000) });

      // A client-sent total is never accepted.
      expect((await patch(ds.s.jar, b.id, { editVersion: 4, total: price(1) })).status).toBe(422);
      expect((await post(ds.s.jar, { rfqId: rfq.publicId, unitPrice: price(1), freight: price(1), total: price(1) })).status).toBe(422);

      const s = await submit(ds.s.jar, b.id);
      expect(s.status).toBe(200);
      expect(await json(s)).toMatchObject({ status: "submitted", freight: price(40_000), total: price(415_000) });
      expect((await headRow(b.id)).totalMinor).toBe(415_000n);
    });
  });
});

describe("BR-NOT-20 a supplier's own withdrawal (SQT-06) tells the buyer (FF_NOTIFY_TRADE_EVENTS, B-68)", () => {
  const ds = {} as { s: { id: string; jar: Jar } };
  beforeAll(async () => {
    ds.s = await member(sup.id, "sales");
  });
  const withdrawnNotices = (userId: string, quotationPublicId: string) =>
    db.notification.findMany({ where: { userId, type: "quotation.withdrawn", title: { contains: quotationPublicId } } });

  it("FF_NOTIFY_TRADE_EVENTS on: the buyer's members get one `quotation.withdrawn` notice with the reason; the supplier team gets none", async () => {
    const rfq = await makeRfq();
    const viewer = await buyerMemberOf(buyer.id, "viewer", `wd-${token().slice(0, 6)}`);
    const id = await submittedOnRfq(ds.s.jar, rfq.publicId);
    await withFlag("FF_NOTIFY_TRADE_EVENTS", true, async () => {
      const res = await withdraw(ds.s.jar, id, { reason: "Cotton prices rose this week" });
      expect(res.status).toBe(200);
      expect((await json(res)).status).toBe("withdrawn");
    });
    for (const u of [buyerOwner, viewer]) {
      const notes = await withdrawnNotices(u.id, id);
      expect(notes, u.id).toHaveLength(1);
      expect(notes[0]!.body).toContain("Cotton prices rose this week");
      expect(notes[0]!.data).toMatchObject({ quotationId: id });
    }
    for (const sm of [ds.s, m.owner!]) expect(await withdrawnNotices(sm.id, id)).toHaveLength(0);
  });
});
