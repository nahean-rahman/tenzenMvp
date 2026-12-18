// T3-15 BQT-01…07 against the real route handlers and database: list / detail (never drafts, BR-QT-09), the permission
// matrix (owner, manager, viewer, another buyer company, a supplier), cross-company IDOR → 404, invalid transitions →
// 409 with details, one audit row per change, and accept per ADR-008 item 4: exactly one order with the copied money
// (minor units, total = quotation total), siblings Not Selected, RFQ Awarded, idempotent replay, two concurrent accepts
// on one RFQ → one 200 and one 409, inquiry quotations (no siblings), the BR-QT-13 validity boundary, a missing FX rate
// (409, nothing written), BR-QT-14 / B-79 and BR-ORD-32 / B-69 flag on and off, and the BR-NOT-05/06 notices (order
// notices link to the order pages, ADR-008 item 4.7; unconditional since the M4 orders release switch was removed in T5-00). Fixtures are unique per run (16-letter random tokens): order- and shuffle-safe.
import { randomInt, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { orderShipToSchema, shipToSnapshotFrom, type FlagKey, type MembershipRole } from "@tenzen/shared";
import * as listRoute from "../../apps/web/src/app/api/v1/buyer/quotations/route";
import * as itemRoute from "../../apps/web/src/app/api/v1/buyer/quotations/[quotationId]/route";
import * as shortlistRoute from "../../apps/web/src/app/api/v1/buyer/quotations/[quotationId]/shortlist/route";
import * as revisionRoute from "../../apps/web/src/app/api/v1/buyer/quotations/[quotationId]/request-revision/route";
import * as rejectRoute from "../../apps/web/src/app/api/v1/buyer/quotations/[quotationId]/reject/route";
import * as acceptRoute from "../../apps/web/src/app/api/v1/buyer/quotations/[quotationId]/accept/route";
import * as rfqQuotationsRoute from "../../apps/web/src/app/api/v1/buyer/rfqs/[rfqId]/quotations/route";
import { resetClock, setClock } from "../../apps/web/src/server/clock";
import { resetFxCache } from "../../apps/web/src/server/catalog/fx";
import { Jar, call, createUser, db, freshIp, json, signIn, uniqueEmail, type Json } from "./_helpers";
import { buyerMemberOf, makeBuyerCompany } from "./_buyer";
import { withFlag } from "./_products";

afterAll(async () => db.$disconnect());
afterEach(() => {
  resetClock();
  resetFxCache();
});

const token = () => Array.from({ length: 16 }, () => String.fromCharCode(97 + randomInt(26))).join("");
const RUN = token();
const key = () => `bqt-${token()}`;
const DAY = 86_400_000;
const P = "/api/v1/buyer/quotations";

type Member = { id: string; jar: Jar };
async function supplierCo(status: "active" | "suspended" = "active") {
  const tag = token();
  return db.supplierCompany.create({
    data: {
      id: randomUUID(),
      legalName: `Accept ${tag} Ltd (fictional)`,
      brandName: `Accept ${tag}`,
      slug: `accept-${tag}`,
      companyType: "manufacturer",
      status,
      verificationLevel: "verified",
    },
  });
}
async function supplierMember(companyId: string, role: MembershipRole = "owner"): Promise<Member> {
  const user = await createUser({ email: uniqueEmail(`bqt-sup-${RUN.slice(0, 6)}`), name: `Supplier ${role}` });
  await db.membership.create({ data: { id: randomUUID(), userId: user.id, companyKind: "supplier", supplierCompanyId: companyId, role } });
  const { jar } = await signIn(user.email, undefined, new Jar(freshIp()));
  return { id: user.id, jar };
}

let buyer: Awaited<ReturnType<typeof makeBuyerCompany>>;
let otherBuyer: Awaited<ReturnType<typeof makeBuyerCompany>>;
const b: Record<"owner" | "manager" | "viewer" | "other", Member> = {} as never;
let s1: Awaited<ReturnType<typeof supplierCo>>;
let s2: Awaited<ReturnType<typeof supplierCo>>;
let s3: Awaited<ReturnType<typeof supplierCo>>;
let s1Owner: Member;
let s2Owner: Member;

beforeAll(async () => {
  buyer = await makeBuyerCompany(RUN);
  otherBuyer = await makeBuyerCompany(token());
  b.owner = await buyerMemberOf(buyer.id, "owner", `own-${RUN.slice(0, 6)}`);
  b.manager = await buyerMemberOf(buyer.id, "manager", `man-${RUN.slice(0, 6)}`);
  b.viewer = await buyerMemberOf(buyer.id, "viewer", `vie-${RUN.slice(0, 6)}`);
  b.other = await buyerMemberOf(otherBuyer.id, "owner", `oth-${RUN.slice(0, 6)}`);
  [s1, s2, s3] = [await supplierCo(), await supplierCo(), await supplierCo()];
  s1Owner = await supplierMember(s1.id);
  s2Owner = await supplierMember(s2.id);
});

async function makeRfq(o: { status?: string; deadline?: Date; buyerCompanyId?: string; currency?: string; destinationCountry?: string | null } = {}) {
  return db.rfq.create({
    data: {
      id: randomUUID(),
      buyerCompanyId: o.buyerCompanyId ?? buyer.id,
      createdById: b.owner.id,
      title: `Jute shopping bags ${token()} (fictional)`,
      description: "Natural jute, 40 x 35 cm, printed logo",
      quantity: 1000,
      unit: "pcs",
      incoterm: "FOB",
      currency: o.currency ?? "USD",
      destinationCountry: o.destinationCountry === undefined ? "DE" : o.destinationCountry,
      destinationPort: "Hamburg",
      deadline: o.deadline ?? new Date("2099-06-30T00:00:00Z"),
      status: (o.status ?? "quotes_received") as never,
      publishedAt: new Date(),
    },
  });
}

async function makeInquiry(o: { status?: string; supplierId?: string } = {}) {
  return db.inquiry.create({
    data: { id: randomUUID(), buyerCompanyId: buyer.id, supplierId: o.supplierId ?? s1.id, createdById: b.owner.id, status: (o.status ?? "quoted") as never },
  });
}

async function makeQuotation(o: {
  rfqId?: string | null;
  inquiryId?: string | null;
  supplierId?: string;
  buyerCompanyId?: string;
  status?: "draft" | "submitted" | "revision_requested" | "revised" | "withdrawn";
  validUntil?: Date | null;
  currency?: string;
  unitPriceMinor?: bigint;
  quantity?: number;
  shortlisted?: boolean;
}) {
  const quantity = o.quantity ?? 1000;
  const unitPriceMinor = o.unitPriceMinor ?? 250n;
  return db.quotation.create({
    data: {
      id: randomUUID(),
      supplierId: o.supplierId ?? s1.id,
      buyerCompanyId: o.buyerCompanyId ?? buyer.id,
      rfqId: o.rfqId ?? null,
      inquiryId: o.inquiryId ?? null,
      quantity,
      unit: "pcs",
      unitPriceMinor,
      totalMinor: BigInt(quantity) * unitPriceMinor,
      currency: o.currency ?? "USD",
      moq: 500,
      leadTimeDays: 30,
      incoterm: "FOB",
      port: "Chattogram",
      paymentTerms: "30% deposit, 70% before shipment",
      validUntil: o.validUntil === undefined ? new Date("2099-12-31") : o.validUntil,
      status: o.status ?? "submitted",
      shortlisted: o.shortlisted ?? false,
      submittedAt: o.status === "draft" ? null : new Date(),
      ...(o.status === "withdrawn" ? { withdrawReason: "Capacity", withdrawnAt: new Date() } : {}),
    },
  });
}

const params = (id: string) => ({ quotationId: id });
const list = (jar: Jar, qs = "") => call(listRoute.GET, `${P}${qs}`, { jar });
const getOne = (jar: Jar, id: string) => call(itemRoute.GET, `${P}/${id}`, { jar, params: params(id) });
const shortlist = (jar: Jar, id: string) => call(shortlistRoute.POST, `${P}/${id}/shortlist`, { jar, method: "POST", params: params(id) });
const unshortlist = (jar: Jar, id: string) => call(shortlistRoute.DELETE, `${P}/${id}/shortlist`, { jar, method: "DELETE", params: params(id) });
const requestRevision = (jar: Jar, id: string, body: unknown) =>
  call(revisionRoute.POST, `${P}/${id}/request-revision`, { jar, body, params: params(id) });
const reject = (jar: Jar, id: string, body: unknown) => call(rejectRoute.POST, `${P}/${id}/reject`, { jar, body, params: params(id) });
const accept = (jar: Jar, id: string, k: string | null = key()) =>
  call(acceptRoute.POST, `${P}/${id}/accept`, { jar, method: "POST", params: params(id), headers: k ? { "idempotency-key": k } : {} });

const auditFor = (entityId: string) => db.auditLog.findMany({ where: { entityId }, orderBy: { createdAt: "asc" } });
const actions = async (entityId: string) => (await auditFor(entityId)).map((a) => a.action);
const ordersFor = (quotationIds: string[]) => db.order.findMany({ where: { quotationId: { in: quotationIds } }, include: { items: true } });
const noticesFor = (userId: string, type: string) => db.notification.findMany({ where: { userId, type } });
async function expectConflict(res: Response, details: Json, reason = "invalid_state_transition") {
  expect(res.status).toBe(409);
  const body = await json(res);
  expect(body.error.details.reason).toBe(reason);
  expect(body.error.details).toMatchObject(details);
}
async function on<T>(flags: Partial<Record<FlagKey, boolean>>, fn: () => Promise<T>): Promise<T> {
  const entries = Object.entries(flags) as [FlagKey, boolean][];
  let out!: T;
  const run = async (i: number): Promise<void> => {
    if (i === entries.length) {
      out = await fn();
      return;
    }
    await withFlag(entries[i]![0], entries[i]![1], () => run(i + 1));
  };
  await run(0);
  return out;
}

// ---- BQT-01 / BQT-02 --------------------------------------------------------------------------------------------
describe("BQT-01 list and BQT-02 detail (never drafts, BR-QT-09; IDOR → 404)", () => {
  it("lists only the caller company's non-draft head quotations, with effective statuses and filters", async () => {
    const rfq = await makeRfq();
    const live = await makeQuotation({ rfqId: rfq.id });
    const draft = await makeQuotation({ rfqId: rfq.id, supplierId: s2.id, status: "draft" });
    const overdue = await makeQuotation({ rfqId: rfq.id, supplierId: s3.id, validUntil: new Date(Date.now() - 3 * DAY) });
    const foreignRfq = await makeRfq({ buyerCompanyId: otherBuyer.id });
    const foreign = await makeQuotation({ rfqId: foreignRfq.id, buyerCompanyId: otherBuyer.id });

    const res = await list(b.viewer.jar, `?rfqId=${rfq.publicId}&limit=50`);
    expect(res.status).toBe(200);
    const items = (await json(res)).items as Json[];
    const ids = items.map((i) => i.id);
    expect(ids).toContain(live.publicId);
    expect(ids).toContain(overdue.publicId);
    expect(ids).not.toContain(draft.publicId);
    expect(ids).not.toContain(foreign.publicId);
    const row = items.find((i) => i.id === live.publicId)!;
    expect(row).toMatchObject({
      status: "submitted",
      source: { kind: "rfq", rfq: { id: rfq.publicId, status: "quotes_received" }, inquiry: null },
      supplier: { id: s1.publicId, name: s1.brandName },
      unitPrice: { amountMinor: 250, currency: "USD" },
      total: { amountMinor: 250_000, currency: "USD" },
      order: null,
    });
    expect(items.find((i) => i.id === overdue.publicId)!.status).toBe("expired");

    const expired = (await json(await list(b.owner.jar, `?rfqId=${rfq.publicId}&status=expired`))).items as Json[];
    expect(expired.map((i) => i.id)).toEqual([overdue.publicId]);
    const drafts = (await json(await list(b.owner.jar, `?rfqId=${rfq.publicId}&status=draft`))).items as Json[];
    expect(drafts).toEqual([]);
    const byQ = (await json(await list(b.owner.jar, `?q=${live.publicId}`))).items as Json[];
    expect(byQ.map((i) => i.id)).toEqual([live.publicId]);
    const inquiries = (await json(await list(b.owner.jar, `?rfqId=${rfq.publicId}&source=inquiry`))).items as Json[];
    expect(inquiries).toEqual([]);
  });

  it("detail: owner and viewer read it (viewer gets no actions); draft, snapshot id, other company and unknown → 404; suppliers → 403", async () => {
    const rfq = await makeRfq();
    const q = await makeQuotation({ rfqId: rfq.id, supplierId: s2.id });
    const draft = await makeQuotation({ rfqId: rfq.id, supplierId: s3.id, status: "draft" });

    const owner = await json(await getOne(b.owner.jar, q.publicId));
    expect(owner).toMatchObject({ id: q.publicId, status: "submitted", versions: [{ version: 1, isCurrent: true }], diff: null });
    // B-71 approved (FF_RFQ_MESSAGES on): the owner may message the supplier on a submitted RFQ quotation.
    expect(owner.actions).toEqual({ shortlist: true, unshortlist: false, requestRevision: true, reject: true, accept: true, message: true });
    // Off branch kept on purpose (production keeps FF_RFQ_MESSAGES off): no message action.
    await withFlag("FF_RFQ_MESSAGES", false, async () => {
      expect((await json(await getOne(b.owner.jar, q.publicId))).actions.message).toBe(false);
    });
    const viewer = await json(await getOne(b.viewer.jar, q.publicId));
    expect(viewer.actions).toEqual({ shortlist: false, unshortlist: false, requestRevision: false, reject: false, accept: false, message: false });

    expect((await getOne(b.owner.jar, draft.publicId)).status).toBe(404);
    expect((await getOne(b.owner.jar, `${q.publicId}-v1`)).status).toBe(404);
    expect((await getOne(b.other.jar, q.publicId)).status).toBe(404);
    expect((await getOne(b.owner.jar, "QT-99999999")).status).toBe(404);
    expect((await getOne(s2Owner.jar, q.publicId)).status).toBe(403);
    expect((await list(s2Owner.jar)).status).toBe(403);
  });

  it("detail shows the version history and the BR-QT-05 diff from the frozen snapshot", async () => {
    const rfq = await makeRfq();
    const head = await makeQuotation({ rfqId: rfq.id, status: "revised", unitPriceMinor: 230n });
    await db.quotation.update({ where: { id: head.id }, data: { version: 2 } });
    await db.quotation.create({
      data: {
        publicId: `${head.publicId}-v1`,
        parentQuotationId: head.id,
        version: 1,
        status: "revision_requested",
        supplierId: s1.id,
        buyerCompanyId: buyer.id,
        rfqId: rfq.id,
        quantity: 1000,
        unit: "pcs",
        unitPriceMinor: 250n,
        totalMinor: 250_000n,
        currency: "USD",
        validUntil: new Date("2099-12-31"),
        revisionRequestNote: "Please lower the unit price",
        submittedAt: new Date(),
      },
    });
    const d = await json(await getOne(b.owner.jar, head.publicId));
    expect(d.versions.map((v: Json) => [v.versionId, v.isCurrent])).toEqual([
      [`${head.publicId}-v1`, false],
      [head.publicId, true],
    ]);
    expect(d.versions[0].revisionRequest).toMatchObject({ note: "Please lower the unit price" });
    expect(d.diff).toMatchObject({ fromVersion: 1, toVersion: 2 });
    expect(d.diff.changes.map((c: Json) => c.field)).toContain("unitPrice");
  });

  it("RFQ-06 row actions come from the same rule table (an overdue quotation offers only nothing; a live one all four)", async () => {
    const rfq = await makeRfq();
    const live = await makeQuotation({ rfqId: rfq.id });
    const overdue = await makeQuotation({ rfqId: rfq.id, supplierId: s2.id, validUntil: new Date(Date.now() - 2 * DAY) });
    const res = await call(rfqQuotationsRoute.GET, `/api/v1/buyer/rfqs/${rfq.publicId}/quotations`, { jar: b.manager.jar, params: { rfqId: rfq.publicId } });
    const items = (await json(res)).items as Json[];
    expect(items.find((i) => i.id === live.publicId)!.actions).toEqual({ view: true, shortlist: true, requestRevision: true, reject: true, accept: true });
    expect(items.find((i) => i.id === overdue.publicId)!.actions).toEqual({ view: true, shortlist: false, requestRevision: false, reject: false, accept: false });
  });
});

// ---- BQT-03 / BQT-07 --------------------------------------------------------------------------------------------
describe("BQT-03 shortlist and BQT-07 unshortlist", () => {
  it("shortlist sets the flag and moves the RFQ to shortlisted once; a repeat is 409; audit rows per change", async () => {
    const rfq = await makeRfq();
    const a = await makeQuotation({ rfqId: rfq.id });
    const c = await makeQuotation({ rfqId: rfq.id, supplierId: s2.id });

    const res = await shortlist(b.manager.jar, a.publicId);
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.quotation).toMatchObject({ id: a.publicId, shortlisted: true });
    expect(body.rfq).toEqual({ id: rfq.publicId, status: "shortlisted" });
    expect(await actions(a.id)).toEqual(["quotation.shortlisted"]);
    expect(await actions(rfq.id)).toEqual(["rfq.shortlisted"]);

    await expectConflict(await shortlist(b.owner.jar, a.publicId), { entity: "quotation", currentStatus: "submitted", attemptedAction: "shortlist" });
    expect((await shortlist(b.owner.jar, c.publicId)).status).toBe(200);
    // The RFQ was already shortlisted: no second RFQ audit row.
    expect(await actions(rfq.id)).toEqual(["rfq.shortlisted"]);
    expect((await db.rfq.findUniqueOrThrow({ where: { id: rfq.id } })).status).toBe("shortlisted");
  });

  it("refuses inquiry quotations (409 quotation), a dead RFQ (409 rfq, effectiveStatus past the deadline); viewer 403, other company 404", async () => {
    const inq = await makeInquiry();
    const iq = await makeQuotation({ inquiryId: inq.id });
    await expectConflict(await shortlist(b.owner.jar, iq.publicId), { entity: "quotation", attemptedAction: "shortlist" });

    const past = await makeRfq({ deadline: new Date(Date.now() - 60_000) });
    const pq = await makeQuotation({ rfqId: past.id });
    await expectConflict(await shortlist(b.owner.jar, pq.publicId), { entity: "rfq", currentStatus: "quotes_received", effectiveStatus: "expired" });
    expect(await actions(pq.id)).toEqual([]);

    const rfq = await makeRfq();
    const q = await makeQuotation({ rfqId: rfq.id });
    expect((await shortlist(b.viewer.jar, q.publicId)).status).toBe(403);
    expect((await shortlist(b.other.jar, q.publicId)).status).toBe(404);
    expect((await db.quotation.findUniqueOrThrow({ where: { id: q.id } })).shortlisted).toBe(false);
  });

  it("FF_RFQ_LIMITS on: a fourth shortlisted quotation is 409 limit_reached", async () => {
    const rfq = await makeRfq({ status: "shortlisted" });
    for (const s of [s1, s2, s3]) await makeQuotation({ rfqId: rfq.id, supplierId: s.id, shortlisted: true });
    const fourth = await makeQuotation({ rfqId: rfq.id, supplierId: (await supplierCo()).id });
    await on({ FF_RFQ_LIMITS: true }, async () => {
      await expectConflict(await shortlist(b.owner.jar, fourth.publicId), {}, "limit_reached");
    });
    await on({ FF_RFQ_LIMITS: false }, async () => {
      expect((await shortlist(b.owner.jar, fourth.publicId)).status).toBe(200);
    });
  });

  it("unshortlist is 404 while FF_QUOTATION_REASON_CODES is off; on, the last one returns the RFQ to quotes_received", async () => {
    const rfq = await makeRfq();
    const q = await makeQuotation({ rfqId: rfq.id });
    expect((await shortlist(b.owner.jar, q.publicId)).status).toBe(200);
    await on({ FF_QUOTATION_REASON_CODES: false }, async () => {
      expect((await unshortlist(b.owner.jar, q.publicId)).status).toBe(404);
    });
    await on({ FF_QUOTATION_REASON_CODES: true }, async () => {
      const res = await unshortlist(b.owner.jar, q.publicId);
      expect(res.status).toBe(200);
      expect((await json(res)).rfq).toEqual({ id: rfq.publicId, status: "quotes_received" });
      await expectConflict(await unshortlist(b.owner.jar, q.publicId), { entity: "quotation", attemptedAction: "unshortlist" });
    });
    expect(await actions(q.id)).toEqual(["quotation.shortlisted", "quotation.unshortlisted"]);
    expect(await actions(rfq.id)).toEqual(["rfq.shortlisted", "rfq.unshortlisted"]);
  });
});

// ---- BQT-04 / BQT-05 --------------------------------------------------------------------------------------------
describe("BQT-04 request revision and BQT-05 reject", () => {
  it("request revision: revision_requested with note, decided_at / decided_by_id, audit, supplier notice; repeat 409", async () => {
    const rfq = await makeRfq();
    const q = await makeQuotation({ rfqId: rfq.id });
    const res = await requestRevision(b.manager.jar, q.publicId, { note: "Please quote CIF Hamburg" });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.quotation.status).toBe("revision_requested");
    expect(body.quotation.revisionRequest).toMatchObject({ note: "Please quote CIF Hamburg", fields: [], requestedBy: { id: b.manager.id } });
    const row = await db.quotation.findUniqueOrThrow({ where: { id: q.id } });
    expect(row).toMatchObject({ status: "revision_requested", revisionRequestNote: "Please quote CIF Hamburg", decidedById: b.manager.id });
    expect(row.decidedAt).toBeInstanceOf(Date);
    const audits = await auditFor(q.id);
    expect(audits.map((a) => [a.action, a.actorId])).toEqual([["quotation.revision_requested", b.manager.id]]);
    const notes = await noticesFor(s1Owner.id, "quotation.revision_requested");
    expect(notes.some((n) => n.link === `/supplier/quotations/${q.publicId}`)).toBe(true);

    await expectConflict(await requestRevision(b.owner.jar, q.publicId, { note: "Again please" }), {
      entity: "quotation",
      currentStatus: "revision_requested",
      attemptedAction: "request_revision",
    });
  });

  it("fields: 422 not_available while FF_QUOTATION_REASON_CODES is off, stored while on; an overdue quotation is 409 (effectiveStatus) and nothing is written", async () => {
    const inq = await makeInquiry();
    const q = await makeQuotation({ inquiryId: inq.id });
    await on({ FF_QUOTATION_REASON_CODES: false }, async () => {
      const res = await requestRevision(b.owner.jar, q.publicId, { note: "Change the price", fields: ["unit_price"] });
      expect(res.status).toBe(422);
      expect((await json(res)).error.details.issues[0]).toMatchObject({ path: "fields", code: "not_available" });
    });
    await on({ FF_QUOTATION_REASON_CODES: true }, async () => {
      expect((await requestRevision(b.owner.jar, q.publicId, { note: "Change the price", fields: ["unit_price", "lead_time"] })).status).toBe(200);
    });
    expect((await db.quotation.findUniqueOrThrow({ where: { id: q.id } })).revisionRequestFields).toEqual(["unit_price", "lead_time"]);

    const overdue = await makeQuotation({ inquiryId: inq.id, validUntil: new Date(Date.now() - 2 * DAY) });
    await expectConflict(await requestRevision(b.owner.jar, overdue.publicId, { note: "Change it" }), {
      entity: "quotation",
      currentStatus: "submitted",
      effectiveStatus: "expired",
    });
    expect(await actions(overdue.id)).toEqual([]);
    expect((await requestRevision(b.viewer.jar, q.publicId, { note: "x y z" })).status).toBe(403);
    expect((await requestRevision(b.other.jar, q.publicId, { note: "x y z" })).status).toBe(404);
  });

  it("T3-18: an inquiry quotation whose inquiry is closed refuses request revision (409 entity inquiry), nothing written; detail offers no requestRevision", async () => {
    const inq = await makeInquiry({ status: "closed" });
    const q = await makeQuotation({ inquiryId: inq.id });
    const noticesBefore = (await noticesFor(s1Owner.id, "quotation.revision_requested")).length;
    await expectConflict(await requestRevision(b.owner.jar, q.publicId, { note: "Please change the price" }), {
      entity: "inquiry",
      currentStatus: "closed",
      attemptedAction: "request_revision",
    });
    const row = await db.quotation.findUniqueOrThrow({ where: { id: q.id } });
    expect(row.status).toBe("submitted");
    expect(row.revisionRequestNote).toBeNull();
    expect(await actions(q.id)).toEqual([]);
    expect((await noticesFor(s1Owner.id, "quotation.revision_requested")).length).toBe(noticesBefore);
    const detail = await json(await getOne(b.owner.jar, q.publicId));
    expect(detail.actions.requestRevision).toBe(false);
    // Reject is still possible on a closed inquiry.
    expect(detail.actions.reject).toBe(true);
  });

  it("reject (flag off): free-text reason required, reasonCode 422; rejected with decided_by, audit and notice; RFQ unchanged; repeat 409", async () => {
    const rfq = await makeRfq({ status: "cancelled" });
    const q = await makeQuotation({ rfqId: rfq.id, status: "revision_requested" });
    await on({ FF_QUOTATION_REASON_CODES: false }, async () => {
      expect((await reject(b.owner.jar, q.publicId, {})).status).toBe(422);
      const code = await reject(b.owner.jar, q.publicId, { reasonCode: "price_too_high" });
      expect((await json(code)).error.details.issues[0]).toMatchObject({ path: "reasonCode", code: "not_available" });

      // The RFQ need not be live to reject (BQT-05).
      const res = await reject(b.owner.jar, q.publicId, { reason: "Price too high for us", note: "Thanks anyway" });
      expect(res.status).toBe(200);
      const body = await json(res);
      expect(body.quotation.status).toBe("rejected");
      expect(body.quotation.decision).toMatchObject({ rejectReason: "Price too high for us", rejectReasonCode: null, rejectNote: "Thanks anyway", decidedBy: { id: b.owner.id } });
      expect(body.rfq).toEqual({ id: rfq.publicId, status: "cancelled" });
      await expectConflict(await reject(b.owner.jar, q.publicId, { reason: "Again please" }), { entity: "quotation", currentStatus: "rejected", attemptedAction: "reject" });
    });
    expect(await actions(q.id)).toEqual(["quotation.rejected"]);
    expect(await actions(rfq.id)).toEqual([]);
    expect((await noticesFor(s1Owner.id, "quotation.rejected")).some((n) => n.link === `/supplier/quotations/${q.publicId}`)).toBe(true);
  });

  it("reject (FF_QUOTATION_REASON_CODES on): reasonCode required and returned as the code", async () => {
    const rfq = await makeRfq();
    const q = await makeQuotation({ rfqId: rfq.id });
    await on({ FF_QUOTATION_REASON_CODES: true }, async () => {
      expect((await reject(b.owner.jar, q.publicId, { reason: "Too expensive" })).status).toBe(422);
      const res = await reject(b.owner.jar, q.publicId, { reasonCode: "lead_time_too_long" });
      expect(res.status).toBe(200);
      expect((await json(res)).quotation.decision).toMatchObject({ rejectReason: null, rejectReasonCode: "lead_time_too_long" });
    });
  });
});

// ---- BQT-06 accept → order --------------------------------------------------------------------------------------
describe("BQT-06 accept (ADR-008 item 4)", () => {
  it("one transaction: quotation accepted, RFQ awarded, open siblings not selected, exactly one order with copied money, audit rows, notices", async () => {
    const at = new Date("2026-12-10T09:30:00.000Z");
    setClock(at);
    const rfq = await makeRfq();
    const s4 = await supplierCo();
    const q1 = await makeQuotation({ rfqId: rfq.id, unitPriceMinor: 275n, quantity: 1200 });
    const q2 = await makeQuotation({ rfqId: rfq.id, supplierId: s2.id, status: "revised" });
    const q3 = await makeQuotation({ rfqId: rfq.id, supplierId: s3.id, status: "revision_requested" });
    const draft = await makeQuotation({ rfqId: rfq.id, supplierId: s4.id, status: "draft" });
    const withdrawn = await makeQuotation({ rfqId: rfq.id, supplierId: (await supplierCo()).id, status: "withdrawn" });

    const res = await accept(b.manager.jar, q1.publicId);
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.quotation).toMatchObject({ id: q1.publicId, status: "accepted", order: { status: "pending_supplier_acceptance" } });
    expect(body.rfq).toEqual({ id: rfq.publicId, status: "awarded", awardedQuotationId: q1.publicId });
    expect(body.inquiry).toBeNull();
    expect([...body.notSelectedQuotationIds].sort()).toEqual([q2.publicId, q3.publicId].sort());
    expect(body.order).toMatchObject({
      status: "pending_supplier_acceptance",
      currency: "USD",
      subtotal: { amountMinor: 330_000, currency: "USD" },
      shippingCost: { amountMinor: 0, currency: "USD" },
      total: { amountMinor: 330_000, currency: "USD" },
      fxRateToUsd: "1",
      incoterm: "FOB",
      paymentTerms: "30% deposit, 70% before shipment",
      acceptanceDeadline: new Date(at.getTime() + 5 * DAY).toISOString(),
      quotationId: q1.publicId,
      quotationVersion: 1,
      supplier: { id: s1.publicId },
      // B-69 approved (FF_ACCEPT_SHIP_TO on): no default ship-to address here, so the RFQ destination is snapshotted.
      // The flag-off branch (ship_to null) is covered by the BR-ORD-32 test below.
      shipTo: { source: "rfq_destination", country: "DE", port: "Hamburg" },
    });
    expect(body.order.id).toMatch(/^ORD-/);

    const orders = await ordersFor([q1.id, q2.id, q3.id, draft.id, withdrawn.id]);
    expect(orders).toHaveLength(1);
    const o = orders[0]!;
    expect(o).toMatchObject({
      publicId: body.order.id,
      status: "pending_supplier_acceptance",
      buyerCompanyId: buyer.id,
      supplierId: s1.id,
      quotationId: q1.id,
      createdById: b.manager.id,
      // The accepting buyer is the order's placer, so the supplier sees the buyer contact (SORD-02, D5).
      placedByUserId: b.manager.id,
      subtotalMinor: 330_000n,
      shippingCostMinor: 0n,
      totalMinor: q1.totalMinor,
      currency: "USD",
      incoterm: "FOB",
      paymentTerms: "30% deposit, 70% before shipment",
      shipTo: { source: "rfq_destination", country: "DE", port: "Hamburg" },
    });
    expect(o.fxRateToUsd.toString()).toBe("1");
    expect(o.acceptanceDeadline!.toISOString()).toBe(new Date(at.getTime() + 5 * DAY).toISOString());
    expect(o.submittedAt!.toISOString()).toBe(at.toISOString());
    expect(o.items).toHaveLength(1);
    expect(o.items[0]).toMatchObject({ name: rfq.title, quantity: 1200, unit: "pcs", unitPriceMinor: 275n, lineTotalMinor: 330_000n });
    expect(o.items[0]!.specs).toMatchObject({ quotationId: q1.publicId, quotationVersion: 1 });

    const state = async (id: string) => (await db.quotation.findUniqueOrThrow({ where: { id } })).status;
    expect(await state(q1.id)).toBe("accepted");
    expect(await state(q2.id)).toBe("not_selected");
    expect(await state(q3.id)).toBe("not_selected");
    expect(await state(draft.id)).toBe("draft");
    expect(await state(withdrawn.id)).toBe("withdrawn");
    const q1row = await db.quotation.findUniqueOrThrow({ where: { id: q1.id } });
    expect(q1row.decidedById).toBe(b.manager.id);
    expect(q1row.decidedAt!.toISOString()).toBe(at.toISOString());
    const rfqRow = await db.rfq.findUniqueOrThrow({ where: { id: rfq.id } });
    expect(rfqRow).toMatchObject({ status: "awarded", awardedQuotationId: q1.id });

    const q1Audit = await auditFor(q1.id);
    expect(q1Audit.map((a) => [a.action, a.actorId])).toEqual([["quotation.accepted", b.manager.id]]);
    expect((await auditFor(rfq.id)).map((a) => [a.action, a.actorId])).toEqual([["rfq.awarded", b.manager.id]]);
    for (const s of [q2, q3]) {
      const rows = await auditFor(s.id);
      expect(rows.map((a) => [a.action, a.actorId, a.actorRole])).toEqual([["quotation.not_selected", null, "system"]]);
      expect(rows[0]!.metadata).toMatchObject({ triggeredBy: b.manager.id, acceptedQuotationId: q1.publicId });
    }
    expect(await actions(draft.id)).toEqual([]);
    const orderAudit = await auditFor(o.id);
    expect(orderAudit.map((a) => [a.action, a.entityType, a.actorId])).toEqual([["order.created", "Order", b.manager.id]]);
    expect(orderAudit[0]!.after).toMatchObject({ status: "pending_supplier_acceptance", quotationId: q1.publicId, quotationVersion: 1, totalMinor: 330_000, currency: "USD" });

    // BR-NOT-05 / BR-NOT-06. ADR-008 item 4.7 / CTO D11: the order notices link to the order pages (no release switch
    // since T5-00, M5 D1); the quotation decision notice still links to the quotation.
    expect((await noticesFor(s1Owner.id, "quotation.accepted")).filter((n) => n.link === `/supplier/quotations/${q1.publicId}`)).toHaveLength(1);
    const supOrder = (await noticesFor(s1Owner.id, "order.created_supplier")).filter((n) => n.title.includes(o.publicId));
    expect(supOrder.map((n) => n.link)).toEqual([`/supplier/orders/${o.publicId}`]);
    for (const m of [b.owner, b.manager, b.viewer]) {
      const n = (await noticesFor(m.id, "order.created_buyer")).filter((x) => x.title.includes(o.publicId));
      expect(n.map((x) => x.link)).toEqual([`/buyer/orders/${o.publicId}`]);
    }
    // BR-NOT-20 (B-68, approved: FF_NOTIFY_TRADE_EVENTS on): the sibling supplier hears Not Selected once.
    expect((await noticesFor(s2Owner.id, "quotation.not_selected")).filter((n) => n.title.includes(q2.publicId))).toHaveLength(1);

    // A later accept of a sibling is 409 (RFQ awarded / quotation not selected), and no second order.
    await expectConflict(await accept(b.owner.jar, q2.publicId), { entity: "quotation", currentStatus: "not_selected", attemptedAction: "accept" });
    expect(await ordersFor([q1.id, q2.id, q3.id])).toHaveLength(1);
  });

  it("idempotent replay: the same key returns the same result and creates no second order; a key is required", async () => {
    const rfq = await makeRfq();
    const q = await makeQuotation({ rfqId: rfq.id });
    const k = key();
    const first = await accept(b.owner.jar, q.publicId, k);
    expect(first.status).toBe(200);
    const firstBody = await json(first);
    const again = await accept(b.owner.jar, q.publicId, k);
    expect(again.status).toBe(200);
    expect(await json(again)).toEqual(firstBody);
    expect(await ordersFor([q.id])).toHaveLength(1);
    expect(await actions(q.id)).toEqual(["quotation.accepted"]);

    const q2 = await makeQuotation({ rfqId: (await makeRfq()).id });
    const noKey = await accept(b.owner.jar, q2.publicId, null);
    expect([400, 422]).toContain(noKey.status);
    expect(await ordersFor([q2.id])).toHaveLength(0);
  });

  it("two concurrent accepts on one RFQ: one 200, one 409 (RFQ awarded), exactly one order and one rfq.awarded row", async () => {
    const rfq = await makeRfq({ status: "shortlisted" });
    const qa = await makeQuotation({ rfqId: rfq.id, shortlisted: true });
    const qb = await makeQuotation({ rfqId: rfq.id, supplierId: s2.id, shortlisted: true });
    const results = await Promise.all([accept(b.owner.jar, qa.publicId), accept(b.manager.jar, qb.publicId)]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 409]);
    const loser = results.find((r) => r.status === 409)!;
    expect((await json(loser)).error.details.reason).toBe("invalid_state_transition");
    expect(await ordersFor([qa.id, qb.id])).toHaveLength(1);
    expect((await auditFor(rfq.id)).filter((a) => a.action === "rfq.awarded")).toHaveLength(1);
    const states = (await db.quotation.findMany({ where: { id: { in: [qa.id, qb.id] } } })).map((q) => q.status).sort();
    expect(states).toEqual(["accepted", "not_selected"]);
  });

  it("inquiry quotation: no siblings change, the inquiry stays quoted (FF_INQUIRY_STATUS_AUTOMATION off) and moves to converted_order with it on", async () => {
    const inq = await makeInquiry();
    const qa = await makeQuotation({ inquiryId: inq.id });
    const qb = await makeQuotation({ inquiryId: inq.id });
    await on({ FF_INQUIRY_STATUS_AUTOMATION: false }, async () => {
      const res = await accept(b.owner.jar, qa.publicId);
      expect(res.status).toBe(200);
      const body = await json(res);
      expect(body).toMatchObject({ rfq: null, inquiry: { id: inq.publicId, status: "quoted" }, notSelectedQuotationIds: [] });
      expect(body.quotation.source).toMatchObject({ kind: "inquiry", inquiry: { id: inq.publicId } });
    });
    expect((await db.quotation.findUniqueOrThrow({ where: { id: qb.id } })).status).toBe("submitted");
    const [o] = await ordersFor([qa.id]);
    expect(o!.items[0]!.name).toBe(`Quotation ${qa.publicId}`);
    // ADR-008 item 4.7 / CTO D11: the order page, not the inquiry (unconditional since T5-00, M5 D1).
    expect((await noticesFor(b.owner.id, "order.created_buyer")).filter((n) => n.title.includes(o!.publicId)).map((n) => n.link)).toEqual([
      `/buyer/orders/${o!.publicId}`,
    ]);
    expect(await actions(inq.id)).toEqual([]);

    // A second accept on the same inquiry is allowed (no rule limits a buyer to one order per inquiry, ADR-008 4.5).
    await on({ FF_INQUIRY_STATUS_AUTOMATION: true }, async () => {
      const res = await accept(b.owner.jar, qb.publicId);
      expect(res.status).toBe(200);
      expect((await json(res)).inquiry).toEqual({ id: inq.publicId, status: "converted_order" });
    });
    expect(await actions(inq.id)).toEqual(["inquiry.converted_to_order"]);
    expect(await ordersFor([qa.id, qb.id])).toHaveLength(2);
  });

  it("BR-QT-13 boundary: valid through the valid_until UTC day; from 00:00 UTC the next day accept is 409 (effectiveStatus expired), nothing written", async () => {
    const validUntil = new Date("2026-12-20T00:00:00.000Z");
    const rfq1 = await makeRfq();
    const onLastDay = await makeQuotation({ rfqId: rfq1.id, validUntil });
    setClock(new Date("2026-12-20T23:59:59.000Z"));
    expect((await accept(b.owner.jar, onLastDay.publicId)).status).toBe(200);

    const rfq2 = await makeRfq();
    const dayAfter = await makeQuotation({ rfqId: rfq2.id, validUntil });
    setClock(new Date("2026-12-21T00:00:00.000Z"));
    await expectConflict(await accept(b.owner.jar, dayAfter.publicId), {
      entity: "quotation",
      currentStatus: "submitted",
      effectiveStatus: "expired",
      attemptedAction: "accept",
    });
    expect(await ordersFor([dayAfter.id])).toHaveLength(0);
    expect(await actions(dayAfter.id)).toEqual([]);
    expect(await actions(rfq2.id)).toEqual([]);
    expect((await db.rfq.findUniqueOrThrow({ where: { id: rfq2.id } })).status).toBe("quotes_received");
  });

  it("an RFQ past its deadline or no longer live refuses accept with details.entity = rfq", async () => {
    const past = await makeRfq({ deadline: new Date(Date.now() - 60_000) });
    const q = await makeQuotation({ rfqId: past.id });
    await expectConflict(await accept(b.owner.jar, q.publicId), { entity: "rfq", currentStatus: "quotes_received", effectiveStatus: "expired" });
    const cancelled = await makeRfq({ status: "cancelled" });
    const q2 = await makeQuotation({ rfqId: cancelled.id });
    await expectConflict(await accept(b.owner.jar, q2.publicId), { entity: "rfq", currentStatus: "cancelled", attemptedAction: "accept" });
    expect(await ordersFor([q.id, q2.id])).toHaveLength(0);
  });

  it("FX (BR-GEN-04): a missing rate is 409 fx_rate_unavailable with nothing written; with a rate the order records it", async () => {
    // 1975: no FX row is in force (every test or seed rate is later), so BDT has no rate to USD.
    setClock(new Date(Date.UTC(1975, 0, 1 + randomInt(300))));
    const rfq = await makeRfq({ currency: "BDT" });
    const q = await makeQuotation({ rfqId: rfq.id, currency: "BDT" });
    const sib = await makeQuotation({ rfqId: rfq.id, supplierId: s2.id, currency: "BDT" });
    await expectConflict(await accept(b.owner.jar, q.publicId), { currency: "BDT" }, "fx_rate_unavailable");
    expect(await ordersFor([q.id, sib.id])).toHaveLength(0);
    for (const id of [q.id, sib.id, rfq.id]) expect(await actions(id)).toEqual([]);
    expect((await db.quotation.findMany({ where: { id: { in: [q.id, sib.id] } } })).map((r) => r.status)).toEqual(["submitted", "submitted"]);
    expect((await db.rfq.findUniqueOrThrow({ where: { id: rfq.id } })).status).toBe("quotes_received");
    expect((await noticesFor(s1Owner.id, "quotation.accepted")).filter((n) => n.title.includes(q.publicId))).toHaveLength(0);

    // A unique future instant with this test's own USD→BDT rate in force: BDT→USD = 1 / 125 = 0.008.
    const at = new Date(Date.UTC(2090, 0, 1 + randomInt(3000)));
    setClock(at);
    // The row is future-dated (2090+), so it would sort first in every later file's FX history (FX-02 orders by
    // effective time): remove it, so this file leaves the FX table as it found it.
    const rate = await db.fxRate.create({ data: { base: "USD", quote: "BDT", rate: "125.00000000", effectiveAt: new Date(at.getTime() - 1000), source: "test" } });
    resetFxCache();
    try {
      const res = await accept(b.owner.jar, q.publicId);
      expect(res.status).toBe(200);
      const body = await json(res);
      expect(body.order).toMatchObject({ currency: "BDT", fxRateToUsd: "0.00800000", total: { amountMinor: 250_000, currency: "BDT" } });
      const [o] = await ordersFor([q.id]);
      expect(o!.fxRateToUsd.toString()).toBe("0.008");
      expect(o!.totalMinor).toBe(250_000n);
    } finally {
      await db.fxRate.delete({ where: { id: rate.id } });
      resetFxCache();
    }
  });

  it("BR-QT-14 (B-79): inquiry quotation of a suspended supplier — accepted with FF_SUSPENDED_SUPPLIER_QUOTES off, 409 supplier_suspended with it on", async () => {
    const suspended = await supplierCo("suspended");
    const inq = await makeInquiry({ supplierId: suspended.id });
    const qOn = await makeQuotation({ inquiryId: inq.id, supplierId: suspended.id });
    const qOff = await makeQuotation({ inquiryId: inq.id, supplierId: suspended.id });
    await on({ FF_SUSPENDED_SUPPLIER_QUOTES: true }, async () => {
      expect((await json(await getOne(b.owner.jar, qOn.publicId))).actions.accept).toBe(false);
      await expectConflict(await accept(b.owner.jar, qOn.publicId), {}, "supplier_suspended");
    });
    expect(await ordersFor([qOn.id])).toHaveLength(0);
    expect(await actions(qOn.id)).toEqual([]);
    await on({ FF_SUSPENDED_SUPPLIER_QUOTES: false }, async () => {
      expect((await accept(b.owner.jar, qOff.publicId)).status).toBe(200);
    });
    expect(await ordersFor([qOff.id])).toHaveLength(1);
  });

  it("BR-ORD-32 (B-69): ship_to null while FF_ACCEPT_SHIP_TO is off; on → the default ship-to address, else the RFQ destination", async () => {
    const company = await makeBuyerCompany(token());
    const owner = await buyerMemberOf(company.id, "owner", `ship-${token().slice(0, 6)}`);
    const mk = async (destinationCountry: string | null) => {
      const rfq = await makeRfq({ buyerCompanyId: company.id, destinationCountry });
      return makeQuotation({ rfqId: rfq.id, buyerCompanyId: company.id });
    };
    await on({ FF_ACCEPT_SHIP_TO: true }, async () => {
      const q1 = await mk("NL");
      const r1 = await json(await accept(owner.jar, q1.publicId));
      expect(r1.order.shipTo).toEqual({ source: "rfq_destination", country: "NL", port: "Hamburg" });
      // Both snapshot shapes are valid OrderShipTo (the order screens read them), and equal the shared rule the accept
      // modal shows before the buyer confirms (WF-017, shipToSnapshotFrom).
      expect(orderShipToSchema.safeParse(r1.order.shipTo).success).toBe(true);
      expect(r1.order.shipTo).toEqual(shipToSnapshotFrom(null, { destinationCountry: "NL", destinationPort: "Hamburg" }));
      await db.address.create({
        data: { buyerCompanyId: company.id, type: "ship_to", label: "Warehouse", line1: "Kai 1", city: "Hamburg", country: "DE", isDefault: true },
      });
      const q2 = await mk("NL");
      const r2 = await json(await accept(owner.jar, q2.publicId));
      expect(r2.order.shipTo).toMatchObject({ source: "default_address", label: "Warehouse", line1: "Kai 1", city: "Hamburg", country: "DE" });
      expect(orderShipToSchema.safeParse(r2.order.shipTo).success).toBe(true);
      const [o2] = await ordersFor([q2.id]);
      expect(o2!.shipTo).toMatchObject({ source: "default_address", country: "DE" });
    });
    await on({ FF_ACCEPT_SHIP_TO: false }, async () => {
      const q3 = await mk("NL");
      expect((await json(await accept(owner.jar, q3.publicId))).order.shipTo).toBeNull();
      const [o3] = await ordersFor([q3.id]);
      expect(o3!.shipTo).toBeNull();
    });
  });

  it("FF_NOTIFY_TRADE_EVENTS on: Not Selected suppliers get the BR-NOT-20 notice", async () => {
    const rfq = await makeRfq();
    const q = await makeQuotation({ rfqId: rfq.id });
    const sib = await makeQuotation({ rfqId: rfq.id, supplierId: s2.id });
    await on({ FF_NOTIFY_TRADE_EVENTS: true }, async () => {
      expect((await accept(b.owner.jar, q.publicId)).status).toBe(200);
    });
    const n = (await noticesFor(s2Owner.id, "quotation.not_selected")).filter((x) => x.title.includes(sib.publicId));
    expect(n.map((x) => x.link)).toEqual([`/supplier/quotations/${sib.publicId}`]);
  });

  it("permissions: viewer 403, supplier 403, other buyer company 404, draft 404, unverified email 403; nothing written", async () => {
    const rfq = await makeRfq();
    const q = await makeQuotation({ rfqId: rfq.id });
    const draft = await makeQuotation({ rfqId: rfq.id, supplierId: s2.id, status: "draft" });
    expect((await accept(b.viewer.jar, q.publicId)).status).toBe(403);
    expect((await accept(s1Owner.jar, q.publicId)).status).toBe(403);
    expect((await accept(b.other.jar, q.publicId)).status).toBe(404);
    expect((await accept(b.owner.jar, draft.publicId)).status).toBe(404);

    const unverified = await buyerMemberOf(buyer.id, "manager", `unv-${token().slice(0, 6)}`);
    await db.user.update({ where: { id: unverified.id }, data: { emailVerified: false } });
    const res = await accept(unverified.jar, q.publicId);
    expect(res.status).toBe(403);
    expect((await json(res)).error.details.reason).toBe("email_not_verified");

    expect(await ordersFor([q.id, draft.id])).toHaveLength(0);
    expect(await actions(q.id)).toEqual([]);
    expect((await db.quotation.findUniqueOrThrow({ where: { id: q.id } })).status).toBe("submitted");
  });
});

// ---- B-95 / BR-ORD-38 (proposed, FF_BLOCK_SELF_ORDERS; T4-43) --------------------------------------------------------
describe("BQT-06 accept: self-orders (B-95)", () => {
  it("a buyer owner who also belongs to the quoting supplier: 403 self_order with the flag on (no order), allowed with it off", async () => {
    const own = await makeBuyerCompany(token());
    const both = await buyerMemberOf(own.id, "owner", `self-${token().slice(0, 6)}`);
    await db.membership.create({ data: { id: randomUUID(), userId: both.id, companyKind: "supplier", supplierCompanyId: s3.id, role: "sales" } });
    const mk = async () => {
      const inq = await db.inquiry.create({ data: { id: randomUUID(), buyerCompanyId: own.id, supplierId: s3.id, createdById: both.id, status: "quoted" as never } });
      return makeQuotation({ inquiryId: inq.id, supplierId: s3.id, buyerCompanyId: own.id });
    };
    const q = await mk();
    await withFlag("FF_BLOCK_SELF_ORDERS", true, async () => {
      const r = await accept(both.jar, q.publicId);
      expect(r.status).toBe(403);
      expect((await json(r)).error.details.reason).toBe("self_order");
    });
    expect(await ordersFor([q.id])).toEqual([]);
    expect((await db.quotation.findUniqueOrThrow({ where: { id: q.id } })).status).toBe("submitted");
    // Off branch kept on purpose: production keeps FF_BLOCK_SELF_ORDERS off, and then the accept goes through.
    await withFlag("FF_BLOCK_SELF_ORDERS", false, async () => {
      expect((await accept(both.jar, q.publicId)).status).toBe(200);
    });
    expect(await ordersFor([q.id])).toHaveLength(1);
  });
});
