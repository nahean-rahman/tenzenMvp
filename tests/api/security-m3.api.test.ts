// Security review M3 fixes (T3-37) against the real route handlers and database.
// M-1: BR-RFQ-13 / SQT-03 contract: on an RFQ quotation the supplier never sees the buyer's company name or user
// names, in SQT-03 (and the SQT-04/05/07 responses built from it), the SQT-01 list or the supplier notices (in-app and
// e-mail) for request revision, reject, accept and order created. Inquiry quotations keep the buyer (known by design).
// L-1: an Idempotency-Key is bound to its target (route + resource id + acting user): reusing it on another
// quotation is 409 idempotency_key_reused (API_REFERENCE "Idempotency"), never a replay of the first quotation.
// L-2: negative freight is 422; a total above MONEY_MINOR_MAX (2^53 - 1) is 422, never a 500 or an inexact number.
// L-3: one live order per quotation is a database guarantee (`orders_one_live_per_quotation`, already in
// 20261129020000_v1_rules); BQT-06 maps a violation to 409 concurrent_update and rolls back.
// L-4: SQT-02 from an inquiry goes through the shared supplier read predicate: a held inquiry is 404 (no buyer company
// in any response); SQT-05 on a draft whose inquiry is held is refused.
// Fixtures are unique per run (16-letter random tokens): order- and shuffle-safe.
import { randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as revisionRoute from "../../apps/web/src/app/api/v1/buyer/quotations/[quotationId]/request-revision/route";
import * as rejectRoute from "../../apps/web/src/app/api/v1/buyer/quotations/[quotationId]/reject/route";
import * as acceptRoute from "../../apps/web/src/app/api/v1/buyer/quotations/[quotationId]/accept/route";
import * as sqtList from "../../apps/web/src/app/api/v1/supplier/quotations/route";
import * as sqtItem from "../../apps/web/src/app/api/v1/supplier/quotations/[quotationId]/route";
import * as sqtSubmit from "../../apps/web/src/app/api/v1/supplier/quotations/[quotationId]/submit/route";
import * as templatesRoute from "../../apps/web/src/app/api/v1/supplier/quotation-templates/route";
import { Jar, call, createUser, db, freshIp, json, signIn, uniqueEmail, type Json } from "./_helpers";
import { buyerMemberOf, makeBuyerCompany } from "./_buyer";
import { withFlag } from "./_products";

afterAll(async () => db.$disconnect());

const token = () => Array.from({ length: 16 }, () => String.fromCharCode(97 + randomInt(26))).join("");
const RUN = token();
const key = () => `sec-${token()}`;
const P = "/api/v1/buyer/quotations";
const S = "/api/v1/supplier/quotations";

type Member = { id: string; email: string; jar: Jar };
let buyer: Awaited<ReturnType<typeof makeBuyerCompany>>;
let bo: Awaited<ReturnType<typeof buyerMemberOf>>;
let buyerUserName: string;
let sup: { id: string };
let so: Member;

beforeAll(async () => {
  buyer = await makeBuyerCompany(RUN);
  bo = await buyerMemberOf(buyer.id, "owner", `own-${RUN.slice(0, 6)}`);
  buyerUserName = (await db.user.findUniqueOrThrow({ where: { id: bo.id }, select: { name: true } })).name;
  const tag = token();
  sup = await db.supplierCompany.create({
    data: {
      id: randomUUID(),
      legalName: `Sec ${tag} Ltd (fictional)`,
      brandName: `Sec ${tag}`,
      slug: `sec-${tag}`,
      companyType: "manufacturer",
      status: "active",
      verificationLevel: "verified",
    },
  });
  const u = await createUser({ email: uniqueEmail(`sec-sup-${RUN.slice(0, 6)}`), name: "Sec Supplier" });
  await db.membership.create({ data: { id: randomUUID(), userId: u.id, companyKind: "supplier", supplierCompanyId: sup.id, role: "owner" } });
  so = { id: u.id, email: u.email, jar: (await signIn(u.email, undefined, new Jar(freshIp()))).jar };
});

async function makeRfq() {
  return db.rfq.create({
    data: {
      id: randomUUID(),
      buyerCompanyId: buyer.id,
      createdById: bo.id,
      title: `Jute bags ${token()} (fictional)`,
      description: "Natural jute",
      quantity: 1000,
      unit: "pcs",
      incoterm: "FOB",
      currency: "USD",
      deadline: new Date("2099-06-30T00:00:00Z"),
      status: "quotes_received" as never,
      publishedAt: new Date(),
    },
  });
}
async function makeInquiry(o: { status?: string; heldAt?: Date | null } = {}) {
  return db.inquiry.create({
    data: {
      id: randomUUID(),
      buyerCompanyId: buyer.id,
      supplierId: sup.id,
      createdById: bo.id,
      status: (o.status ?? "quoted") as never,
      heldAt: o.heldAt ?? null,
    },
  });
}
async function makeQuotation(o: { rfqId?: string; inquiryId?: string; status?: "draft" | "submitted" }) {
  return db.quotation.create({
    data: {
      id: randomUUID(),
      supplierId: sup.id,
      buyerCompanyId: buyer.id,
      rfqId: o.rfqId ?? null,
      inquiryId: o.inquiryId ?? null,
      quantity: 1000,
      unit: "pcs",
      unitPriceMinor: 250n,
      totalMinor: 250_000n,
      currency: "USD",
      incoterm: "FOB",
      paymentTerms: "30% deposit",
      validUntil: new Date("2099-12-31"),
      status: o.status ?? "submitted",
      submittedAt: o.status === "draft" ? null : new Date(),
    },
  });
}

const params = (id: string) => ({ quotationId: id });
const requestRevision = (id: string) =>
  call(revisionRoute.POST, `${P}/${id}/request-revision`, { jar: bo.jar, body: { note: "Please quote CIF Hamburg" }, params: params(id) });
// B-74 approved (FF_QUOTATION_REASON_CODES on): a reject names a reason code plus an optional note.
const reject = (id: string) =>
  call(rejectRoute.POST, `${P}/${id}/reject`, { jar: bo.jar, body: { reasonCode: "price_too_high", note: "too expensive" }, params: params(id) });
const accept = (id: string, k = key()) =>
  call(acceptRoute.POST, `${P}/${id}/accept`, { jar: bo.jar, method: "POST", params: params(id), headers: { "idempotency-key": k } });
const supplierDetail = async (id: string) => json(await call(sqtItem.GET, `${S}/${id}`, { jar: so.jar, params: params(id) }));

/** Supplier in-app notices and e-mails about one quotation, as one string. */
async function supplierNotices(quotationPublicId: string) {
  const notes = await db.notification.findMany({ where: { userId: so.id }, select: { type: true, title: true, body: true, data: true } });
  const mine = notes.filter((n) => JSON.stringify(n.data ?? {}).includes(quotationPublicId));
  const mails = await db.emailOutbox.findMany({ where: { toEmail: so.email, subject: { contains: quotationPublicId } } });
  return { notes: mine, mails, text: JSON.stringify([mine, mails.map((m) => [m.subject, m.text, m.html])]) };
}

function expectNoBuyerIdentity(text: string) {
  expect(text).not.toContain(buyer.name);
  expect(text).not.toContain(buyerUserName);
  expect(text).not.toContain(bo.id);
}

describe("M-1 BR-RFQ-13: no buyer identity to the supplier on RFQ quotations", () => {
  it("request revision: SQT-03 revisionRequest.requestedBy is the neutral Buyer actor; notice and e-mail omit the buyer company", async () => {
    const rfq = await makeRfq();
    const q = await makeQuotation({ rfqId: rfq.id });
    expect((await requestRevision(q.publicId)).status).toBe(200);

    const d = await supplierDetail(q.publicId);
    expect(d.status).toBe("revision_requested");
    expect(d.revisionRequest.requestedBy).toEqual({ id: null, name: "Buyer", kind: "user", role: null });
    expect(d.versions.at(-1).revisionRequest.requestedBy).toEqual({ id: null, name: "Buyer", kind: "user", role: null });
    expect(d.decision.decidedBy).toEqual({ id: null, name: "Buyer", kind: "user", role: null });
    expect(d.buyer.kind).toBe("rfq_summary");
    expectNoBuyerIdentity(JSON.stringify(d));

    const n = await supplierNotices(q.publicId);
    expect(n.notes.map((x) => x.type)).toContain("quotation.revision_requested");
    expect(n.mails.length).toBeGreaterThan(0);
    expectNoBuyerIdentity(n.text);
  });

  it("reject: SQT-03 decision.decidedBy is the neutral Buyer actor; notice and e-mail omit the buyer company; SQT-01 list has no buyer name", async () => {
    const rfq = await makeRfq();
    const q = await makeQuotation({ rfqId: rfq.id });
    expect((await reject(q.publicId)).status).toBe(200);

    const d = await supplierDetail(q.publicId);
    expect(d.status).toBe("rejected");
    expect(d.decision.decidedBy).toEqual({ id: null, name: "Buyer", kind: "user", role: null });
    expect(d.decision).toMatchObject({ rejectReason: null, rejectReasonCode: "price_too_high", rejectNote: "too expensive" });
    expectNoBuyerIdentity(JSON.stringify(d));

    const n = await supplierNotices(q.publicId);
    expect(n.notes.map((x) => x.type)).toContain("quotation.rejected");
    expect(n.notes.find((x) => x.type === "quotation.rejected")?.body).toBe("Reason: “Price too high — too expensive”");
    expect(n.mails.length).toBeGreaterThan(0);
    expectNoBuyerIdentity(n.text);

    const list = await json(await call(sqtList.GET, `${S}?rfqId=${rfq.publicId}`, { jar: so.jar }));
    expect((list.items as Json[]).map((i) => i.id)).toContain(q.publicId);
    expectNoBuyerIdentity(JSON.stringify(list));
  });

  it("accept → order: SQT-03, quotation.accepted and order.created_supplier (in-app and e-mail) omit the buyer", async () => {
    const rfq = await makeRfq();
    const q = await makeQuotation({ rfqId: rfq.id });
    expect((await accept(q.publicId)).status).toBe(200);

    const d = await supplierDetail(q.publicId);
    expect(d.status).toBe("accepted");
    expect(d.decision.decidedBy).toEqual({ id: null, name: "Buyer", kind: "user", role: null });
    expectNoBuyerIdentity(JSON.stringify(d));

    const n = await supplierNotices(q.publicId);
    expect(n.notes.map((x) => x.type).sort()).toEqual(["order.created_supplier", "quotation.accepted"]);
    expect(n.mails.length).toBeGreaterThan(0);
    expectNoBuyerIdentity(n.text);
  });

  it("inquiry quotations keep the buyer (known to the supplier by design): decidedBy and the reject notice name them", async () => {
    const inq = await makeInquiry();
    const q = await makeQuotation({ inquiryId: inq.id });
    expect((await reject(q.publicId)).status).toBe(200);
    const d = await supplierDetail(q.publicId);
    expect(d.buyer.inquiryBuyer.companyName).toBe(buyer.name);
    expect(d.decision.decidedBy).toMatchObject({ id: bo.id, name: buyerUserName });
    const n = await supplierNotices(q.publicId);
    expect(n.notes.find((x) => x.type === "quotation.rejected")?.body).toContain(buyer.name);
  });
});

describe("L-1 idempotency key scoped to the request target", () => {
  it("BQT-06: the same key on another quotation is 409 idempotency_key_reused; nothing replayed or written; same target still replays", async () => {
    const [r1, r2] = [await makeRfq(), await makeRfq()];
    const q1 = await makeQuotation({ rfqId: r1.id });
    const q2 = await makeQuotation({ rfqId: r2.id });
    const k = key();
    const first = await accept(q1.publicId, k);
    expect(first.status).toBe(200);
    const firstBody = await json(first);

    const other = await accept(q2.publicId, k);
    expect(other.status).toBe(409);
    expect(other.headers.get("idempotent-replayed")).toBeNull();
    expect((await json(other)).error.details.reason).toBe("idempotency_key_reused");
    expect((await db.quotation.findUniqueOrThrow({ where: { id: q2.id } })).status).toBe("submitted");
    expect(await db.order.count({ where: { quotationId: q2.id } })).toBe(0);

    const again = await accept(q1.publicId, k);
    expect(again.status).toBe(200);
    expect(again.headers.get("idempotent-replayed")).toBe("true");
    expect((await json(again)).order.id).toBe(firstBody.order.id);
  });
});

describe("L-2 money bounds on quotation terms", () => {
  const patch = (id: string, body: unknown) => call(sqtItem.PATCH, `${S}/${id}`, { jar: so.jar, method: "PATCH", body, params: params(id) });
  const issue = async (res: Response) => {
    expect(res.status).toBe(422);
    return (await json(res)).error.details.issues as Json[];
  };

  it("SQT-04: negative freight is 422 (FF_QUOTATION_TEMPLATES on); 0 freight is fine; nothing written on refusal", async () => {
    const rfq = await makeRfq();
    const q = await makeQuotation({ rfqId: rfq.id, status: "draft" });
    await withFlag("FF_QUOTATION_TEMPLATES", true, async () => {
      const bad = await patch(q.publicId, { editVersion: 1, freight: { amountMinor: -10_000, currency: "USD" } });
      expect((await issue(bad)).map((i) => [i.path, i.code])).toContainEqual(["freight.amountMinor", "too_small"]);
      expect((await db.quotation.findUniqueOrThrow({ where: { id: q.id } })).freightMinor).toBe(0n);
      const ok = await patch(q.publicId, { editVersion: 1, freight: { amountMinor: 0, currency: "USD" } });
      expect(ok.status).toBe(200);
    });
  });

  it("SQT-04: a total above 2^53 - 1 is 422 (not a 500, not a rounded total); the largest safe total is accepted exactly", async () => {
    const rfq = await makeRfq();
    const q = await makeQuotation({ rfqId: rfq.id, status: "draft" });
    const bad = await patch(q.publicId, { editVersion: 1, quantity: 99_999_999, unitPrice: { amountMinor: 100_000_001, currency: "USD" } });
    expect((await issue(bad)).map((i) => [i.path, i.code])).toContainEqual(["total", "too_big"]);
    const row = await db.quotation.findUniqueOrThrow({ where: { id: q.id } });
    expect([row.quantity, row.totalMinor, row.editVersion]).toEqual([1000, 250_000n, 1]);

    // 1 x (2^53 - 1) is the largest total: stored and returned as the same number.
    const max = Number.MAX_SAFE_INTEGER;
    const ok = await patch(q.publicId, { editVersion: 1, quantity: 1, unitPrice: { amountMinor: max, currency: "USD" } });
    expect(ok.status).toBe(200);
    expect((await json(ok)).total).toEqual({ amountMinor: max, currency: "USD" });
    expect((await db.quotation.findUniqueOrThrow({ where: { id: q.id } })).totalMinor).toBe(BigInt(max));
  });

  it("SQT-10: a quotation template with negative freight is 422 and is not stored", async () => {
    await withFlag("FF_QUOTATION_TEMPLATES", true, async () => {
      const name = `Neg freight ${token()}`;
      const res = await call(templatesRoute.POST, "/api/v1/supplier/quotation-templates", {
        jar: so.jar,
        body: { name, terms: { currency: "USD", freight: { amountMinor: -1, currency: "USD" } } },
      });
      expect((await issue(res)).map((i) => [i.path, i.code])).toContainEqual(["terms.freight.amountMinor", "too_small"]);
      expect(await db.quotationTemplate.count({ where: { supplierId: sup.id, name } })).toBe(0);
    });
  });
});

describe("L-3 one live order per quotation (database guarantee)", () => {
  it("the partial unique index exists and excludes cancelled / rejected orders", async () => {
    const rows = await db.$queryRaw<{ indexdef: string }[]>`SELECT indexdef FROM pg_indexes WHERE tablename = 'orders' AND indexname = 'orders_one_live_per_quotation'`;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.indexdef).toMatch(/CREATE UNIQUE INDEX .* \(quotation_id\) WHERE \(\(quotation_id IS NOT NULL\) AND/);
    expect(rows[0]!.indexdef).toMatch(/cancelled.*rejected/);
  });

  it("BQT-06 on a quotation that already has a live order (another path inserted it) is 409 concurrent_update; nothing written", async () => {
    const rfq = await makeRfq();
    const q = await makeQuotation({ rfqId: rfq.id });
    await db.order.create({
      data: { buyerCompanyId: buyer.id, supplierId: sup.id, quotationId: q.id, createdById: bo.id, subtotalMinor: 250_000n, totalMinor: 250_000n },
    });
    const res = await accept(q.publicId);
    expect(res.status).toBe(409);
    expect((await json(res)).error.details.reason).toBe("concurrent_update");
    expect((await db.quotation.findUniqueOrThrow({ where: { id: q.id } })).status).toBe("submitted");
    expect((await db.rfq.findUniqueOrThrow({ where: { id: rfq.id } })).status).toBe("quotes_received");
    expect(await db.order.count({ where: { quotationId: q.id } })).toBe(1);
    expect(await db.auditLog.count({ where: { entityId: q.id } })).toBe(0);
  });
});

describe("L-4 SQT-02 / SQT-05 on a held inquiry (shared supplier read predicate)", () => {
  const create = (body: unknown) => call(sqtList.POST, S, { jar: so.jar, body, headers: { "idempotency-key": key() } });

  it("SQT-02 from a held inquiry is 404 without the buyer company; the same inquiry unheld is 201", async () => {
    const inq = await makeInquiry({ status: "awaiting_supplier", heldAt: new Date() });
    const res = await create({ inquiryId: inq.publicId });
    expect(res.status).toBe(404);
    expectNoBuyerIdentity(JSON.stringify(await json(res)));
    expect(await db.quotation.count({ where: { inquiryId: inq.id } })).toBe(0);

    await db.inquiry.update({ where: { id: inq.id }, data: { heldAt: null } });
    const ok = await create({ inquiryId: inq.publicId });
    expect(ok.status).toBe(201);
    expect((await json(ok)).buyer.inquiryBuyer.companyName).toBe(buyer.name);
  });

  it("SQT-05 submit of a draft whose inquiry became held is refused (409 entity inquiry); nothing written", async () => {
    const inq = await makeInquiry({ status: "awaiting_supplier" });
    const q = await makeQuotation({ inquiryId: inq.id, status: "draft" });
    await db.inquiry.update({ where: { id: inq.id }, data: { heldAt: new Date() } });
    const res = await call(sqtSubmit.POST, `${S}/${q.publicId}/submit`, { jar: so.jar, method: "POST", params: params(q.publicId), headers: { "idempotency-key": key() } });
    expect(res.status).toBe(409);
    expect((await json(res)).error.details).toMatchObject({ reason: "invalid_state_transition", entity: "inquiry" });
    expect((await db.quotation.findUniqueOrThrow({ where: { id: q.id } })).status).toBe("draft");
  });
});
