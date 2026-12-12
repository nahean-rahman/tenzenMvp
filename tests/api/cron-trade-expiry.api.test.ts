// CRON-02 quotations-expire and CRON-03 rfqs-expire (T3-17; ADR-008 items 5 and 6; BR-QT-03, BR-QT-13 / B-77,
// BR-RFQ-05, BR-RFQ-12 / B-07, BR-NOT-15, BR-NOT-20 / B-68). Real route handlers against the real database.
//
// The jobs are global, so every fixture here lives in its own early-2000s window (other files' trade rows use 2020+
// dates or dates relative to now) and each test runs the job at a clock inside its own window: a run never touches
// another file's rows, and assertions name this file's rows rather than global counts.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { roleGrants } from "@tenzen/shared";
import { GET as quotationsCron } from "../../apps/web/src/app/api/cron/quotations-expire/route";
import { GET as rfqsCron } from "../../apps/web/src/app/api/cron/rfqs-expire/route";
import { DEV_ONLY_CRON_SECRET } from "../../apps/web/src/env";
import { MAX_EXPIRY_BATCHES } from "../../apps/web/src/server/services/trade-expiry";
import { TRADE_LOCK_BATCH } from "../../apps/web/src/server/services/trade-state";
import { call, createUser, db, json, uniqueEmail, type Json } from "./_helpers";
import { withFlag } from "./_verification";

afterAll(async () => db.$disconnect());

const Q_PATH = "/api/cron/quotations-expire";
const R_PATH = "/api/cron/rfqs-expire";
const auth = { authorization: `Bearer ${DEV_ONLY_CRON_SECRET}` };
const runQ = async (now: string) => {
  const res = await call(quotationsCron, `${Q_PATH}?now=${now}`, { origin: null, headers: auth });
  expect(res.status).toBe(200);
  return json(res);
};
const runR = async (now: string) => {
  const res = await call(rfqsCron, `${R_PATH}?now=${now}`, { origin: null, headers: auth });
  expect(res.status).toBe(200);
  return json(res);
};

interface Party {
  buyerCompanyId: string;
  buyerUserId: string;
  supplierId: string;
  supplierUserId: string;
  /** Supplier finance member: no supplier.rfqs.view (spec 12). */
  supplierFinanceId: string;
}

async function party(): Promise<Party> {
  const tag = randomUUID().slice(0, 8);
  const buyerCompanyId = randomUUID();
  await db.buyerCompany.create({
    data: { id: buyerCompanyId, name: `Expiry Buyer ${tag} GmbH (fictional)`, businessType: "importer", country: "DE", city: "Bremen" },
  });
  const bu = await createUser({ email: uniqueEmail(`exp-buyer-${tag}`) });
  await db.membership.create({ data: { id: randomUUID(), userId: bu.id, companyKind: "buyer", buyerCompanyId, role: "owner" } });
  const supplierId = randomUUID();
  await db.supplierCompany.create({
    data: {
      id: supplierId,
      legalName: `Expiry Supplier ${tag} Ltd (fictional)`,
      slug: `expiry-supplier-${tag}`,
      companyType: "manufacturer",
      status: "active",
      verificationLevel: "verified",
    },
  });
  const su = await createUser({ email: uniqueEmail(`exp-sup-${tag}`) });
  const sf = await createUser({ email: uniqueEmail(`exp-fin-${tag}`) });
  await db.membership.create({ data: { id: randomUUID(), userId: su.id, companyKind: "supplier", supplierCompanyId: supplierId, role: "owner" } });
  await db.membership.create({ data: { id: randomUUID(), userId: sf.id, companyKind: "supplier", supplierCompanyId: supplierId, role: "finance" } });
  return { buyerCompanyId, buyerUserId: bu.id, supplierId, supplierUserId: su.id, supplierFinanceId: sf.id };
}

async function extraSupplier() {
  const tag = randomUUID().slice(0, 8);
  const id = randomUUID();
  await db.supplierCompany.create({
    data: { id, legalName: `Expiry Extra ${tag} Ltd (fictional)`, slug: `expiry-extra-${tag}`, companyType: "manufacturer", status: "active", verificationLevel: "verified" },
  });
  const u = await createUser({ email: uniqueEmail(`exp-extra-${tag}`) });
  await db.membership.create({ data: { id: randomUUID(), userId: u.id, companyKind: "supplier", supplierCompanyId: id, role: "owner" } });
  return { supplierId: id, userId: u.id };
}

type RfqStatusIn = "draft" | "published" | "quotes_received" | "shortlisted" | "awarded" | "closed" | "cancelled";
async function makeRfq(p: Party, status: RfqStatusIn, deadline: Date, over: { deletedAt?: Date; heldAt?: Date } = {}) {
  return db.rfq.create({
    data: {
      id: randomUUID(),
      buyerCompanyId: p.buyerCompanyId,
      createdById: p.buyerUserId,
      title: "Cotton canvas tote bags (fictional)",
      description: "Natural canvas, 38 x 42 cm",
      quantity: 2000,
      unit: "pcs",
      deadline,
      status,
      publishedAt: status === "draft" ? null : new Date(deadline.getTime() - 30 * 86_400_000),
      deletedAt: over.deletedAt ?? null,
      heldAt: over.heldAt ?? null,
    },
  });
}

async function makeInquiry(p: Party) {
  return db.inquiry.create({ data: { id: randomUUID(), buyerCompanyId: p.buyerCompanyId, supplierId: p.supplierId, createdById: p.buyerUserId, status: "quoted" } });
}

type QtStatusIn = "draft" | "submitted" | "revision_requested" | "revised" | "accepted" | "rejected";
function quotationData(
  p: Party,
  o: { rfqId?: string; inquiryId?: string; supplierId?: string; status?: QtStatusIn; validUntil: Date; parentQuotationId?: string; publicId?: string },
) {
  return {
    id: randomUUID(),
    supplierId: o.supplierId ?? p.supplierId,
    buyerCompanyId: p.buyerCompanyId,
    rfqId: o.rfqId ?? null,
    inquiryId: o.inquiryId ?? null,
    parentQuotationId: o.parentQuotationId ?? null,
    ...(o.publicId ? { publicId: o.publicId } : {}),
    quantity: 2000,
    unit: "pcs",
    unitPriceMinor: 95n,
    totalMinor: 190_000n,
    currency: "USD" as const,
    validUntil: o.validUntil,
    status: o.status ?? "submitted",
    submittedAt: o.status === "draft" ? null : new Date(o.validUntil.getTime() - 14 * 86_400_000),
  };
}
const makeQuotation = (p: Party, o: Parameters<typeof quotationData>[1]) => db.quotation.create({ data: quotationData(p, o) });

const statusOf = async (id: string) => (await db.quotation.findUniqueOrThrow({ where: { id } })).status;
const rfqStatusOf = async (id: string) => (await db.rfq.findUniqueOrThrow({ where: { id } })).status;
const auditFor = (entityId: string) => db.auditLog.findMany({ where: { entityId }, orderBy: { createdAt: "asc" } });
const notices = (type: string, key: string, publicId: string) =>
  db.notification.findMany({ where: { type, data: { path: [key], equals: publicId } }, select: { userId: true } });

/** Holds `FOR UPDATE` on one row in a separate transaction until `release()` (a user request in flight). */
async function holdRow(table: "quotations" | "rfqs", id: string) {
  let release!: () => void;
  const released = new Promise<void>((r) => (release = r));
  let ready!: () => void;
  const locked = new Promise<void>((r) => (ready = r));
  const done = db.$transaction(
    async (tx) => {
      if (table === "quotations") await tx.$queryRaw`SELECT id FROM quotations WHERE id = ${id}::uuid FOR UPDATE`;
      else await tx.$queryRaw`SELECT id FROM rfqs WHERE id = ${id}::uuid FOR UPDATE`;
      ready();
      await released;
    },
    { timeout: 25_000, maxWait: 5_000 },
  );
  await locked;
  return { release: async () => (release(), await done) };
}

let p: Party;
beforeAll(async () => {
  p = await party();
});

describe("CRON-02 / CRON-03 authorization", () => {
  it("401 without, with a wrong or a non-Bearer secret on both routes (nothing changes); 422 for a malformed now", async () => {
    const r = await makeRfq(p, "published", new Date("2001-01-10T00:00:00Z"));
    const q = await makeQuotation(p, { rfqId: r.id, validUntil: new Date("2001-01-10") });
    for (const [handler, path] of [
      [quotationsCron, Q_PATH],
      [rfqsCron, R_PATH],
    ] as const) {
      expect((await call(handler, `${path}?now=2001-02-01T00:00:00Z`, { origin: null })).status).toBe(401);
      expect((await call(handler, `${path}?now=2001-02-01T00:00:00Z`, { origin: null, headers: { authorization: "Bearer wrong" } })).status).toBe(401);
      expect((await call(handler, `${path}?now=2001-02-01T00:00:00Z`, { origin: null, headers: { authorization: DEV_ONLY_CRON_SECRET } })).status).toBe(401);
      expect((await call(handler, `${path}?now=yesterday`, { origin: null, headers: auth })).status).toBe(422);
    }
    expect(await statusOf(q.id)).toBe("submitted");
    expect(await rfqStatusOf(r.id)).toBe("published");
    expect(await auditFor(q.id)).toHaveLength(0);
    // Clean up inside this window so no later run meets these rows unexpectedly.
    await runQ("2001-02-01T00:00:00Z");
    await runR("2001-02-01T00:00:00Z");
    expect(await statusOf(q.id)).toBe("expired");
    expect(await rfqStatusOf(r.id)).toBe("expired");
  });
});

describe("CRON-02 quotations-expire", () => {
  it("BR-QT-13 boundary: valid through 23:59:59 UTC on valid_until, expired from 00:00 UTC next day; open statuses only; heads only; system audit; RFQ and inquiry unchanged; idempotent", async () => {
    const rfq = await makeRfq(p, "quotes_received", new Date("2099-01-01T00:00:00Z"));
    const inq = await makeInquiry(p);
    const due = new Date("2002-03-10");
    const submitted = await makeQuotation(p, { rfqId: rfq.id, validUntil: due });
    const revReq = await makeQuotation(p, { rfqId: rfq.id, status: "revision_requested", validUntil: due });
    const revised = await makeQuotation(p, { inquiryId: inq.id, status: "revised", validUntil: due });
    const draft = await makeQuotation(p, { rfqId: rfq.id, status: "draft", validUntil: due });
    const accepted = await makeQuotation(p, { rfqId: rfq.id, status: "accepted", validUntil: due });
    const snapshot = await makeQuotation(p, {
      inquiryId: inq.id,
      status: "revision_requested",
      validUntil: due,
      parentQuotationId: revised.id,
      publicId: `${revised.publicId}-v1`,
    });
    const later = await makeQuotation(p, { rfqId: rfq.id, validUntil: new Date("2002-03-11") });

    const before = await runQ("2002-03-10T23:59:59Z");
    expect(before.affectedIds).not.toContain(submitted.publicId);
    for (const q of [submitted, revReq, revised]) expect(await statusOf(q.id)).not.toBe("expired");

    const body = await runQ("2002-03-11T00:00:00Z");
    expect(body).toMatchObject({ job: "quotations-expire", ranAt: "2002-03-11T00:00:00.000Z" });
    expect(body.affectedIds).toEqual(expect.arrayContaining([submitted.publicId, revReq.publicId, revised.publicId]));
    for (const q of [draft, accepted, snapshot, later]) expect(body.affectedIds).not.toContain(q.publicId);
    for (const q of [submitted, revReq, revised]) expect(await statusOf(q.id)).toBe("expired");
    expect(await statusOf(draft.id)).toBe("draft");
    expect(await statusOf(accepted.id)).toBe("accepted");
    expect(await statusOf(snapshot.id)).toBe("revision_requested");
    expect(await statusOf(later.id)).toBe("submitted");
    expect(await rfqStatusOf(rfq.id)).toBe("quotes_received");
    expect((await db.inquiry.findUniqueOrThrow({ where: { id: inq.id } })).status).toBe("quoted");
    expect((await db.quotation.findUniqueOrThrow({ where: { id: submitted.id } })).editVersion).toBe(submitted.editVersion + 1);

    const rows = await auditFor(revReq.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: "quotation.expired", actorId: null, actorRole: "system", entityPublicId: revReq.publicId });
    expect(rows[0]!.metadata).toMatchObject({ job: "quotations-expire" });
    expect(await auditFor(snapshot.id)).toHaveLength(0);
    expect(await auditFor(rfq.id)).toHaveLength(0);

    // Idempotent: the same clock again finds nothing and writes nothing.
    const auditCount = await db.auditLog.count({ where: { action: "quotation.expired" } });
    const again = await runQ("2002-03-11T00:00:00Z");
    expect(again).toMatchObject({ processed: 0, affected: 0, affectedIds: [] });
    expect(await db.auditLog.count({ where: { action: "quotation.expired" } })).toBe(auditCount);

    await runQ("2002-03-12T00:00:00Z");
    expect(await statusOf(later.id)).toBe("expired");
  });

  it("BR-NOT-20 notices to both parties (members holding the view key) only with FF_NOTIFY_TRADE_EVENTS on; suppressed while the source is held", async () => {
    const rfq = await makeRfq(p, "quotes_received", new Date("2099-01-01T00:00:00Z"));
    const heldRfq = await makeRfq(p, "quotes_received", new Date("2099-01-01T00:00:00Z"), { heldAt: new Date() });
    const off = await makeQuotation(p, { rfqId: rfq.id, validUntil: new Date("2002-06-01") });
    await withFlag("FF_NOTIFY_TRADE_EVENTS", false, async () => {
      await runQ("2002-06-02T00:00:00Z");
    });
    expect(await statusOf(off.id)).toBe("expired");
    expect(await db.notification.count({ where: { data: { path: ["quotationId"], equals: off.publicId } } })).toBe(0);

    const on = await makeQuotation(p, { rfqId: rfq.id, validUntil: new Date("2002-07-01") });
    const held = await makeQuotation(p, { rfqId: heldRfq.id, validUntil: new Date("2002-07-01") });
    await withFlag("FF_NOTIFY_TRADE_EVENTS", true, async () => {
      await runQ("2002-07-02T00:00:00Z");
    });
    expect(await statusOf(on.id)).toBe("expired");
    expect((await notices("quotation.expired_buyer", "quotationId", on.publicId)).map((n) => n.userId)).toEqual([p.buyerUserId]);
    // Supplier members whose role holds supplier.quotations.view (spec 12 grants it to finance too).
    const supExpected = [p.supplierUserId, ...(roleGrants("supplier.finance", "supplier.quotations.view") ? [p.supplierFinanceId] : [])].sort();
    expect((await notices("quotation.expired_supplier", "quotationId", on.publicId)).map((n) => n.userId).sort()).toEqual(supExpected);
    const buyerNote = await db.notification.findFirstOrThrow({ where: { type: "quotation.expired_buyer", userId: p.buyerUserId, data: { path: ["quotationId"], equals: on.publicId } } });
    expect(buyerNote.link).toBe(`/buyer/rfqs/${rfq.publicId}`);
    // Held source (ADR-008 item 8): the expiry is written, the notices are not.
    expect(await statusOf(held.id)).toBe("expired");
    expect(await db.notification.count({ where: { data: { path: ["quotationId"], equals: held.publicId } } })).toBe(0);
  });

  it(`more than ${TRADE_LOCK_BATCH} due rows: one run expires them all in bounded batches`, async () => {
    const rfq = await makeRfq(p, "quotes_received", new Date("2099-01-01T00:00:00Z"));
    const n = TRADE_LOCK_BATCH * 2 + 5;
    expect(n).toBeLessThan(TRADE_LOCK_BATCH * MAX_EXPIRY_BATCHES);
    const rows = Array.from({ length: n }, () => quotationData(p, { rfqId: rfq.id, validUntil: new Date("2003-04-01") }));
    await db.quotation.createMany({ data: rows });
    const body = await runQ("2003-04-02T00:00:00Z");
    expect(body.processed).toBeGreaterThanOrEqual(n);
    expect(body.affected).toBeGreaterThanOrEqual(n);
    expect(await db.quotation.count({ where: { id: { in: rows.map((r) => r.id) }, status: "expired" } })).toBe(n);
    expect(await db.auditLog.count({ where: { entityId: { in: rows.map((r) => r.id) }, action: "quotation.expired" } })).toBe(n);
    expect((await runQ("2003-04-02T00:00:00Z")).affected).toBe(0);
  });

  it("a row a user request holds is skipped (SKIP LOCKED) and taken on the next run", async () => {
    const rfq = await makeRfq(p, "quotes_received", new Date("2099-01-01T00:00:00Z"));
    const busy = await makeQuotation(p, { rfqId: rfq.id, validUntil: new Date("2003-08-01") });
    const free = await makeQuotation(p, { rfqId: rfq.id, validUntil: new Date("2003-08-01") });
    const lock = await holdRow("quotations", busy.id);
    let first: Json;
    try {
      first = await runQ("2003-08-02T00:00:00Z");
    } finally {
      await lock.release();
    }
    expect(first.affectedIds).toContain(free.publicId);
    expect(first.affectedIds).not.toContain(busy.publicId);
    expect(await statusOf(busy.id)).toBe("submitted");
    expect(await auditFor(busy.id)).toHaveLength(0);
    const second = await runQ("2003-08-02T00:00:00Z");
    expect(second.affectedIds).toEqual([busy.publicId]);
    expect(await statusOf(busy.id)).toBe("expired");
  });
});

describe("CRON-03 rfqs-expire", () => {
  it("BR-RFQ-05: live RFQs with deadline ≤ at → expired (system audit); awarded, draft, closed, cancelled, deleted untouched; FF_RFQ_CLOSE_RULES off keeps quotations open; BR-NOT-15 to buyer and quoting suppliers; idempotent", async () => {
    const deadline = new Date("2004-05-01T12:00:00Z");
    const published = await makeRfq(p, "published", deadline);
    const received = await makeRfq(p, "quotes_received", deadline);
    const shortlisted = await makeRfq(p, "shortlisted", deadline);
    const awarded = await makeRfq(p, "awarded", deadline);
    const draft = await makeRfq(p, "draft", deadline);
    const closed = await makeRfq(p, "closed", deadline);
    const cancelled = await makeRfq(p, "cancelled", deadline);
    const deleted = await makeRfq(p, "quotes_received", deadline, { deletedAt: new Date() });
    const other = await extraSupplier();
    const drafter = await extraSupplier();
    const open = await makeQuotation(p, { rfqId: received.id, validUntil: new Date("2099-12-31") });
    const otherOpen = await makeQuotation(p, { rfqId: received.id, supplierId: other.supplierId, status: "revised", validUntil: new Date("2099-12-31") });
    const draftOnly = await makeQuotation(p, { rfqId: received.id, supplierId: drafter.supplierId, status: "draft", validUntil: new Date("2099-12-31") });
    const live = [published, received, shortlisted];

    let before: Json = {};
    let body: Json = {};
    await withFlag("FF_RFQ_CLOSE_RULES", false, async () => {
      before = await runR("2004-05-01T11:59:59Z");
    });
    for (const r of live) expect(before.affectedIds).not.toContain(r.publicId);
    for (const r of live) expect(await rfqStatusOf(r.id)).not.toBe("expired");

    await withFlag("FF_RFQ_CLOSE_RULES", false, async () => {
      body = await runR("2004-05-01T12:00:00Z");
    });
    expect(body).toMatchObject({ job: "rfqs-expire", ranAt: "2004-05-01T12:00:00.000Z" });
    expect(body.affectedIds).toEqual(expect.arrayContaining(live.map((r) => r.publicId)));
    for (const r of live) expect(await rfqStatusOf(r.id)).toBe("expired");
    for (const r of [awarded, draft, closed, cancelled, deleted]) {
      expect(body.affectedIds).not.toContain(r.publicId);
      expect(await rfqStatusOf(r.id)).toBe(r.status);
      expect(await auditFor(r.id)).toHaveLength(0);
    }
    const rows = await auditFor(received.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: "rfq.expired", actorId: null, actorRole: "system", entityPublicId: received.publicId });
    expect((await db.rfq.findUniqueOrThrow({ where: { id: received.id } })).version).toBe(received.version + 1);

    // FF_RFQ_CLOSE_RULES off (B-07): open quotations stay open (they expire on validity) and write nothing.
    expect(await statusOf(open.id)).toBe("submitted");
    expect(await statusOf(otherOpen.id)).toBe("revised");
    expect(await auditFor(open.id)).toHaveLength(0);

    // BR-NOT-15: buyer members (buyer.rfqs.view) and members of every supplier with a non-draft quotation.
    expect((await notices("rfq.expired_buyer", "rfqId", received.publicId)).map((n) => n.userId)).toEqual([p.buyerUserId]);
    const sup = (await notices("rfq.expired_supplier", "rfqId", received.publicId)).map((n) => n.userId).sort();
    expect(sup).toEqual([p.supplierUserId, other.userId].sort());
    expect(sup).not.toContain(p.supplierFinanceId);
    expect(sup).not.toContain(drafter.userId);
    const link = await db.notification.findFirstOrThrow({ where: { type: "rfq.expired_supplier", userId: other.userId, data: { path: ["rfqId"], equals: received.publicId } } });
    expect(link.link).toBe(`/supplier/rfqs/${received.publicId}`);
    // An RFQ without quotations notifies the buyer only.
    expect(await notices("rfq.expired_supplier", "rfqId", published.publicId)).toHaveLength(0);
    expect(await notices("rfq.expired_buyer", "rfqId", published.publicId)).toHaveLength(1);
    expect(await statusOf(draftOnly.id)).toBe("draft");

    // Idempotent.
    const notesBefore = await db.notification.count({ where: { type: { in: ["rfq.expired_buyer", "rfq.expired_supplier"] } } });
    const again = await runR("2004-05-01T12:00:00Z");
    expect(again).toMatchObject({ processed: 0, affected: 0, affectedIds: [] });
    expect(await db.notification.count({ where: { type: { in: ["rfq.expired_buyer", "rfq.expired_supplier"] } } })).toBe(notesBefore);
    expect(await auditFor(received.id)).toHaveLength(1);
  });

  it("FF_RFQ_CLOSE_RULES on: open head quotations → not_selected (system audit), terminal ones untouched; BR-NOT-15 is sent with FF_NOTIFY_TRADE_EVENTS off", async () => {
    const r = await makeRfq(p, "shortlisted", new Date("2005-02-01T00:00:00Z"));
    const other = await extraSupplier();
    const a = await makeQuotation(p, { rfqId: r.id, validUntil: new Date("2099-12-31") });
    const b = await makeQuotation(p, { rfqId: r.id, supplierId: other.supplierId, status: "revision_requested", validUntil: new Date("2099-12-31") });
    const rejected = await makeQuotation(p, { rfqId: r.id, status: "rejected", validUntil: new Date("2099-12-31") });
    await withFlag("FF_NOTIFY_TRADE_EVENTS", false, () =>
      withFlag("FF_RFQ_CLOSE_RULES", true, async () => {
        const body = await runR("2005-02-01T00:00:00Z");
        expect(body.affectedIds).toContain(r.publicId);
      }),
    );
    expect(await rfqStatusOf(r.id)).toBe("expired");
    for (const q of [a, b]) {
      expect(await statusOf(q.id)).toBe("not_selected");
      const rows = await auditFor(q.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ action: "quotation.not_selected", actorRole: "system" });
      expect(rows[0]!.metadata).toMatchObject({ job: "rfqs-expire", rfqId: r.publicId });
    }
    expect(await statusOf(rejected.id)).toBe("rejected");
    expect((await notices("rfq.expired_buyer", "rfqId", r.publicId)).map((n) => n.userId)).toEqual([p.buyerUserId]);
    expect((await notices("rfq.expired_supplier", "rfqId", r.publicId)).map((n) => n.userId).sort()).toEqual([p.supplierUserId, other.userId].sort());
  });

  it("B-80: the buyer RFQ-expired notice follows the buyer switch quotation.received (\"Quotations and RFQ deadlines\")", async () => {
    const q = await party();
    // The buyer turns the switch off for both channels; a quotation.decision row (supplier key) no longer matters.
    await db.notificationPreference.create({
      data: { userId: q.buyerUserId, eventKey: "quotation.received", inAppEnabled: false, emailEnabled: false },
    });
    const muted = await makeRfq(q, "published", new Date("2007-03-01T00:00:00Z"));
    expect((await runR("2007-03-01T00:00:00Z")).affectedIds).toContain(muted.publicId);
    expect(await notices("rfq.expired_buyer", "rfqId", muted.publicId)).toHaveLength(0);
    const buyerEmail = (await db.user.findUniqueOrThrow({ where: { id: q.buyerUserId } })).email;
    expect(await db.emailOutbox.count({ where: { toEmail: buyerEmail } })).toBe(0);

    // Switch back on (in-app only): the notice is delivered in-app again.
    await db.notificationPreference.updateMany({ where: { userId: q.buyerUserId, eventKey: "quotation.received" }, data: { inAppEnabled: true } });
    const heard = await makeRfq(q, "published", new Date("2007-04-01T00:00:00Z"));
    await runR("2007-04-01T00:00:00Z");
    expect((await notices("rfq.expired_buyer", "rfqId", heard.publicId)).map((n) => n.userId)).toEqual([q.buyerUserId]);
  });

  it(`more than ${TRADE_LOCK_BATCH} due RFQs in one run; a locked RFQ is skipped and taken on the next run`, async () => {
    const deadline = new Date("2006-09-01T00:00:00Z");
    const n = TRADE_LOCK_BATCH + 5;
    const rows = Array.from({ length: n }, () => ({
      id: randomUUID(),
      buyerCompanyId: p.buyerCompanyId,
      createdById: p.buyerUserId,
      title: "Jute shopping bags (fictional)",
      description: "Laminated jute",
      quantity: 500,
      unit: "pcs",
      deadline,
      status: "published" as const,
      publishedAt: new Date("2006-08-01T00:00:00Z"),
    }));
    await db.rfq.createMany({ data: rows });
    const busy = rows[Math.floor(n / 2)]!;
    const lock = await holdRow("rfqs", busy.id);
    let first: Json;
    try {
      first = await runR("2006-09-01T00:00:00Z");
    } finally {
      await lock.release();
    }
    expect(first.processed).toBeGreaterThanOrEqual(n);
    expect(await db.rfq.count({ where: { id: { in: rows.map((r) => r.id) }, status: "expired" } })).toBe(n - 1);
    expect(await rfqStatusOf(busy.id)).toBe("published");
    expect(await auditFor(busy.id)).toHaveLength(0);
    const busyPublic = (await db.rfq.findUniqueOrThrow({ where: { id: busy.id } })).publicId;
    const second = await runR("2006-09-01T00:00:00Z");
    expect(second.affectedIds).toEqual([busyPublic]);
    expect(await db.rfq.count({ where: { id: { in: rows.map((r) => r.id) }, status: "expired" } })).toBe(n);
    expect(await db.auditLog.count({ where: { entityId: { in: rows.map((r) => r.id) }, action: "rfq.expired" } })).toBe(n);
  });
});
