// Security review M3 fixes (T3-37) against the real route handlers and database.
// M-1: BR-RFQ-13 / SQT-03 contract: on an RFQ quotation the supplier never sees the buyer's company name or user
// names, in SQT-03 (and the SQT-04/05/07 responses built from it), the SQT-01 list or the supplier notices (in-app and
// e-mail) for request revision, reject, accept and order created. Inquiry quotations keep the buyer (known by design).
// L-1: an Idempotency-Key is bound to its target (route + resource id + user/workspace): reusing it on another
// quotation is 409 idempotency_key_reused (API_REFERENCE "Idempotency"), never a replay of the first quotation.
// Fixtures are unique per run (16-letter random tokens): order- and shuffle-safe.
import { randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as revisionRoute from "../../apps/web/src/app/api/v1/buyer/quotations/[quotationId]/request-revision/route";
import * as rejectRoute from "../../apps/web/src/app/api/v1/buyer/quotations/[quotationId]/reject/route";
import * as acceptRoute from "../../apps/web/src/app/api/v1/buyer/quotations/[quotationId]/accept/route";
import * as sqtList from "../../apps/web/src/app/api/v1/supplier/quotations/route";
import * as sqtItem from "../../apps/web/src/app/api/v1/supplier/quotations/[quotationId]/route";
import { Jar, call, createUser, db, freshIp, json, signIn, uniqueEmail, type Json } from "./_helpers";
import { buyerMemberOf, makeBuyerCompany } from "./_buyer";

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
async function makeInquiry() {
  return db.inquiry.create({
    data: { id: randomUUID(), buyerCompanyId: buyer.id, supplierId: sup.id, createdById: bo.id, status: "quoted" as never },
  });
}
async function makeQuotation(o: { rfqId?: string; inquiryId?: string }) {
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
      status: "submitted",
      submittedAt: new Date(),
    },
  });
}

const params = (id: string) => ({ quotationId: id });
const requestRevision = (id: string) =>
  call(revisionRoute.POST, `${P}/${id}/request-revision`, { jar: bo.jar, body: { note: "Please quote CIF Hamburg" }, params: params(id) });
const reject = (id: string) => call(rejectRoute.POST, `${P}/${id}/reject`, { jar: bo.jar, body: { reason: "too expensive" }, params: params(id) });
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
    expect(d.decision.rejectReason).toBe("too expensive");
    expectNoBuyerIdentity(JSON.stringify(d));

    const n = await supplierNotices(q.publicId);
    expect(n.notes.map((x) => x.type)).toContain("quotation.rejected");
    expect(n.notes.find((x) => x.type === "quotation.rejected")?.body).toBe("Reason: “too expensive”");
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
