// T3-09 / ADR-008: the trade-state module's primitives against the real database (the endpoints that call them land in
// T3-10..T3-17). Covers: one audit row per move in the same transaction (and none on rollback), 409 with
// details.entity / details.effectiveStatus, flag-gated (proposed) rows refused while off, the lock order and two parallel
// transactions on one RFQ, lock_timeout → 409 concurrent_update, the status guard, effective expiry at the BR-QT-13 /
// BR-RFQ-05 boundaries, and notifications written in the transaction (rolled back with it, BR-NOT-20 gated).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { InvalidTransitionError, type MachineFlags } from "@tenzen/shared";
import { SYSTEM_ACTOR } from "../../apps/web/src/server/audit";
import { ApiError, toApiError } from "../../apps/web/src/server/http/errors";
import {
  TRADE_SIDE_EFFECTS,
  applySideEffect,
  lockInquiry,
  lockQuotation,
  lockQuotationGraph,
  lockQuotations,
  lockRfq,
  move,
  runTradeTransaction,
  type TradeContext,
} from "../../apps/web/src/server/services/trade-state";
import { notifyTrade } from "../../apps/web/src/server/services/trade-notify";
import { createUser, db, uniqueEmail } from "./_helpers";

afterAll(async () => db.$disconnect());

const OFF: MachineFlags = {};
const buyerActor = (id: string) => ({ id, role: "buyer:owner" });
let buyerUserId: string;
let buyerCompanyId: string;
let supplierA: string;
let supplierB: string;
let supplierUserId: string;

beforeAll(async () => {
  const bu = await createUser({ email: uniqueEmail("trade-buyer") });
  const su = await createUser({ email: uniqueEmail("trade-supplier") });
  buyerUserId = bu.id;
  supplierUserId = su.id;
  buyerCompanyId = randomUUID();
  await db.buyerCompany.create({
    data: { id: buyerCompanyId, name: "Trade State GmbH (fictional)", businessType: "importer", country: "DE", city: "Berlin" },
  });
  await db.membership.create({
    data: { id: randomUUID(), userId: bu.id, companyKind: "buyer", buyerCompanyId, role: "owner" },
  });
  [supplierA, supplierB] = [randomUUID(), randomUUID()];
  for (const id of [supplierA, supplierB]) {
    await db.supplierCompany.create({
      data: {
        id,
        legalName: `Trade State ${id.slice(0, 6)} Ltd (fictional)`,
        slug: `trade-state-${id.slice(0, 8)}`,
        companyType: "manufacturer",
        status: "active",
        verificationLevel: "verified",
      },
    });
  }
  await db.membership.create({
    data: { id: randomUUID(), userId: su.id, companyKind: "supplier", supplierCompanyId: supplierA, role: "owner" },
  });
});

async function makeRfq(status: "published" | "quotes_received" | "shortlisted" | "awarded" = "quotes_received", deadline = new Date(Date.now() + 10 * 86_400_000)) {
  return db.rfq.create({
    data: {
      id: randomUUID(),
      buyerCompanyId,
      createdById: buyerUserId,
      title: "Jute tote bags (fictional)",
      description: "Natural jute, 40 x 35 cm",
      quantity: 1000,
      unit: "pcs",
      deadline,
      status,
      publishedAt: new Date(),
    },
  });
}

async function makeQuotation(o: {
  rfqId?: string | null;
  inquiryId?: string | null;
  supplierId?: string;
  status?: "draft" | "submitted" | "revision_requested" | "revised";
  validUntil?: Date | null;
}) {
  return db.quotation.create({
    data: {
      id: randomUUID(),
      supplierId: o.supplierId ?? supplierA,
      buyerCompanyId,
      rfqId: o.rfqId ?? null,
      inquiryId: o.inquiryId ?? null,
      quantity: 1000,
      unit: "pcs",
      unitPriceMinor: 120n,
      totalMinor: 120_000n,
      currency: "USD",
      validUntil: o.validUntil === undefined ? new Date("2099-12-31") : o.validUntil,
      status: o.status ?? "submitted",
      submittedAt: o.status === "draft" ? null : new Date(),
    },
  });
}

async function makeInquiry(status: "sent" | "awaiting_supplier" | "replied" | "quoted" | "closed" = "sent") {
  return db.inquiry.create({
    data: { id: randomUUID(), buyerCompanyId, supplierId: supplierA, createdById: buyerUserId, status },
  });
}

const auditFor = (entityId: string) => db.auditLog.findMany({ where: { entityId }, orderBy: { createdAt: "asc" } });
const run = <T>(fn: (t: TradeContext) => Promise<T>, flags: MachineFlags = OFF, at?: Date) =>
  runTradeTransaction(fn, { flags, at });
const failure = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error("expected the trade transaction to fail");
};

describe("moves write exactly one audit row each, in the same transaction", () => {
  it("RFQ quotation submit → RFQ quotes_received, shortlist, award: one row per move, model-name entity types, version tokens bumped", async () => {
    const rfq = await makeRfq("published");
    const qt = await makeQuotation({ rfqId: rfq.id, status: "draft" });
    await run(async (t) => {
      const g = (await lockQuotationGraph(t, qt.id))!;
      await move(t, "quotation", g.quotation, { to: "submitted", action: "submit", actor: { id: supplierUserId, role: "supplier:owner" } });
      expect(await applySideEffect(t, TRADE_SIDE_EFFECTS.rfqOnQuotationSubmitted, g.rfq!, { actor: SYSTEM_ACTOR })).toBe("applied");
    });
    await run(async (t) => {
      const g = (await lockQuotationGraph(t, qt.id))!;
      // A second submit-side effect on an RFQ already in quotes_received changes nothing and writes nothing.
      expect(await applySideEffect(t, TRADE_SIDE_EFFECTS.rfqOnQuotationSubmitted, g.rfq!, { actor: SYSTEM_ACTOR })).toBe("unchanged");
      expect(await applySideEffect(t, TRADE_SIDE_EFFECTS.rfqOnShortlist, g.rfq!, { actor: buyerActor(buyerUserId) })).toBe("applied");
    });
    await run(async (t) => {
      const r = await lockRfq(t, rfq.id);
      const q = await lockQuotation(t, qt.id);
      await move(t, "rfq", r, { to: "awarded", action: "award", actor: buyerActor(buyerUserId), data: { awardedQuotationId: q.id } });
      await move(t, "quotation", q, { to: "accepted", action: "accept", actor: buyerActor(buyerUserId), data: { decidedAt: t.at, decidedById: buyerUserId } });
    });
    const rfqRows = await auditFor(rfq.id);
    expect(rfqRows.map((r) => [r.action, r.entityType, r.entityPublicId])).toEqual([
      ["rfq.quotes_received", "Rfq", rfq.publicId],
      ["rfq.shortlisted", "Rfq", rfq.publicId],
      ["rfq.awarded", "Rfq", rfq.publicId],
    ]);
    expect(rfqRows[0]).toMatchObject({ actorRole: "system", before: { status: "published" }, after: { status: "quotes_received" } });
    const qtRows = await auditFor(qt.id);
    expect(qtRows.map((r) => [r.action, r.entityType])).toEqual([
      ["quotation.submitted", "Quotation"],
      ["quotation.accepted", "Quotation"],
    ]);
    const after = await db.rfq.findUniqueOrThrow({ where: { id: rfq.id } });
    expect(after).toMatchObject({ status: "awarded", awardedQuotationId: qt.id, version: rfq.version + 3 });
    expect((await db.quotation.findUniqueOrThrow({ where: { id: qt.id } })).editVersion).toBe(qt.editVersion + 2);
  });

  it("inquiry moves: quotation sent → quoted (Inquiry rows), reply side effect unchanged on quoted", async () => {
    const inq = await makeInquiry("replied");
    const qt = await makeQuotation({ inquiryId: inq.id, status: "draft" });
    await run(async (t) => {
      const g = (await lockQuotationGraph(t, qt.id))!;
      expect(g.rfq).toBeNull();
      await move(t, "quotation", g.quotation, { to: "submitted", action: "submit", actor: { id: supplierUserId, role: "supplier:owner" } });
      expect(await applySideEffect(t, TRADE_SIDE_EFFECTS.inquiryOnQuotationSubmitted, g.inquiry!, { actor: SYSTEM_ACTOR })).toBe("applied");
      expect(await applySideEffect(t, TRADE_SIDE_EFFECTS.inquiryOnSupplierReply, g.inquiry!, { actor: SYSTEM_ACTOR })).toBe("unchanged");
    });
    expect((await auditFor(inq.id)).map((r) => [r.action, r.entityType])).toEqual([["inquiry.quoted", "Inquiry"]]);
    expect((await db.inquiry.findUniqueOrThrow({ where: { id: inq.id } })).status).toBe("quoted");
  });

  it("a failure after a move rolls back the status AND its audit row", async () => {
    const rfq = await makeRfq("quotes_received");
    const err = await failure(
      run(async (t) => {
        const r = await lockRfq(t, rfq.id);
        await move(t, "rfq", r, { to: "shortlisted", action: "shortlist", actor: buyerActor(buyerUserId) });
        throw new Error("boom after the move");
      }),
    );
    expect((err as Error).message).toBe("boom after the move");
    expect((await db.rfq.findUniqueOrThrow({ where: { id: rfq.id } })).status).toBe("quotes_received");
    expect(await auditFor(rfq.id)).toHaveLength(0);
  });

  it("moves need the row locked in this transaction and never touch revision snapshots", async () => {
    const rfq = await makeRfq();
    await expect(
      run(async (t) => move(t, "rfq", { id: rfq.id, publicId: rfq.publicId, status: "quotes_received", deadline: rfq.deadline, buyerCompanyId, heldAt: null, deletedAt: null }, { to: "shortlisted", action: "shortlist", actor: SYSTEM_ACTOR })),
    ).rejects.toThrow(/must be locked/);
    const head = await makeQuotation({ rfqId: rfq.id });
    const snap = await db.quotation.create({
      data: {
        id: randomUUID(), publicId: `${head.publicId}-v1`, parentQuotationId: head.id, version: 1, supplierId: supplierA, buyerCompanyId,
        rfqId: rfq.id, quantity: 1000, unit: "pcs", unitPriceMinor: 120n, totalMinor: 120_000n, status: "submitted",
      },
    });
    await expect(
      run(async (t) => {
        const [s] = await lockQuotations(t, [snap.id]);
        await move(t, "quotation", s!, { to: "rejected", action: "reject", actor: SYSTEM_ACTOR });
      }),
    ).rejects.toThrow(/snapshots are immutable/);
    expect(await auditFor(snap.id)).toHaveLength(0);
  });
});

describe("illegal moves → 409 invalid_state_transition with details.entity", () => {
  it("a move not in the machine names the record; nothing is written", async () => {
    const qt = await makeQuotation({ status: "draft", rfqId: (await makeRfq()).id });
    const err = await failure(
      run(async (t) => {
        const q = await lockQuotation(t, qt.id);
        await move(t, "quotation", q, { to: "accepted", action: "accept", actor: buyerActor(buyerUserId) });
      }),
    );
    expect(err).toBeInstanceOf(InvalidTransitionError);
    const api = toApiError(err);
    expect(api.status).toBe(409);
    expect(api.details).toMatchObject({ reason: "invalid_state_transition", entity: "quotation", currentStatus: "draft", attemptedAction: "accept" });
    expect(api.details).not.toHaveProperty("effectiveStatus");
    expect(await auditFor(qt.id)).toHaveLength(0);
  });

  it("an illegal side effect fails the WHOLE operation with the side record's entity (RFQ already awarded)", async () => {
    const rfq = await makeRfq("awarded");
    const qt = await makeQuotation({ rfqId: rfq.id, status: "draft", supplierId: supplierB });
    const err = await failure(
      run(async (t) => {
        const g = (await lockQuotationGraph(t, qt.id))!;
        await move(t, "quotation", g.quotation, { to: "submitted", action: "submit", actor: SYSTEM_ACTOR });
        await applySideEffect(t, TRADE_SIDE_EFFECTS.rfqOnQuotationSubmitted, g.rfq!, { actor: SYSTEM_ACTOR });
      }),
    );
    expect(toApiError(err).details).toMatchObject({ reason: "invalid_state_transition", entity: "rfq", currentStatus: "awarded" });
    expect((await db.quotation.findUniqueOrThrow({ where: { id: qt.id } })).status).toBe("draft");
    expect(await auditFor(qt.id)).toHaveLength(0);
    expect(await auditFor(rfq.id)).toHaveLength(0);
  });

  it("a closed inquiry refuses the quoted side effect (entity inquiry)", async () => {
    const inq = await makeInquiry("closed");
    const err = await failure(
      run(async (t) => applySideEffect(t, TRADE_SIDE_EFFECTS.inquiryOnQuotationSubmitted, await lockInquiry(t, inq.id), { actor: SYSTEM_ACTOR })),
    );
    expect(toApiError(err).details).toMatchObject({ entity: "inquiry", currentStatus: "closed" });
  });

  it("the status guard turns a stale row into a 409, never a double write", async () => {
    const rfq = await makeRfq("quotes_received");
    const err = await failure(
      run(async (t) => {
        const r = await lockRfq(t, rfq.id);
        // Another writer slipped past the module (what the guard protects against): the row is no longer quotes_received.
        await t.tx.$executeRaw`UPDATE rfqs SET status = 'shortlisted' WHERE id = ${rfq.id}::uuid`;
        await move(t, "rfq", r, { to: "shortlisted", action: "shortlist", actor: SYSTEM_ACTOR });
      }),
    );
    expect(toApiError(err).status).toBe(409);
    expect(await auditFor(rfq.id)).toHaveLength(0);
    expect((await db.rfq.findUniqueOrThrow({ where: { id: rfq.id } })).status).toBe("quotes_received");
  });
});

describe("flag-gated (proposed) transitions are refused while their flag is off", () => {
  it("RFQ un-shortlist (FF_QUOTATION_REASON_CODES, B-74)", async () => {
    const rfq = await makeRfq("shortlisted");
    const shortlistBack = (flags: MachineFlags) =>
      run(async (t) => move(t, "rfq", await lockRfq(t, rfq.id), { to: "quotes_received", action: "unshortlist", actor: buyerActor(buyerUserId) }), flags);
    const err = await failure(shortlistBack(OFF));
    expect(toApiError(err).details).toMatchObject({ reason: "invalid_state_transition", entity: "rfq", attemptedAction: "unshortlist" });
    expect(await auditFor(rfq.id)).toHaveLength(0);
    expect(await shortlistBack({ FF_QUOTATION_REASON_CODES: true })).toBe("rfq.unshortlisted");
    expect((await auditFor(rfq.id)).map((r) => r.action)).toEqual(["rfq.unshortlisted"]);
  });

  it("RFQ close before award and system close on order accepted (FF_RFQ_CLOSE_RULES, B-07)", async () => {
    const live = await makeRfq("published");
    const err = await failure(
      run(async (t) => move(t, "rfq", await lockRfq(t, live.id), { to: "cancelled", action: "close_before_award", actor: buyerActor(buyerUserId) })),
    );
    expect(toApiError(err).status).toBe(409);
    const awarded = await makeRfq("awarded");
    await expect(
      run(async (t) => move(t, "rfq", await lockRfq(t, awarded.id), { to: "closed", action: "order_accepted", actor: SYSTEM_ACTOR })),
    ).rejects.toBeInstanceOf(InvalidTransitionError);
    expect(
      await run(async (t) => move(t, "rfq", await lockRfq(t, live.id), { to: "cancelled", action: "close_before_award", actor: buyerActor(buyerUserId), data: { cancelReason: "No longer needed" } }), { FF_RFQ_CLOSE_RULES: true }),
    ).toBe("rfq.cancelled");
  });

  it("inquiry close_held (FF_TRADE_HOLD, B-70) and the optional B-05 side effects stay unchanged while off", async () => {
    const inq = await makeInquiry("replied");
    await expect(
      run(async (t) => move(t, "inquiry", await lockInquiry(t, inq.id), { to: "closed", action: "close_held", actor: { id: null, role: "staff:operations" } })),
    ).rejects.toBeInstanceOf(InvalidTransitionError);
    expect(await run(async (t) => applySideEffect(t, TRADE_SIDE_EFFECTS.inquiryOnBuyerMessage, await lockInquiry(t, inq.id), { actor: buyerActor(buyerUserId) }))).toBe("unchanged");
    expect(await auditFor(inq.id)).toHaveLength(0);
    expect(
      await run(
        async (t) => applySideEffect(t, TRADE_SIDE_EFFECTS.inquiryOnBuyerMessage, await lockInquiry(t, inq.id), { actor: buyerActor(buyerUserId) }),
        { FF_INQUIRY_STATUS_AUTOMATION: true },
      ),
    ).toBe("applied");
    expect((await auditFor(inq.id)).map((r) => r.action)).toEqual(["inquiry.awaiting_supplier"]);
  });

  it("RFQ ended → open quotations stay open while FF_RFQ_CLOSE_RULES is off, Not Selected when on", async () => {
    const rfq = await makeRfq("quotes_received");
    const q1 = await makeQuotation({ rfqId: rfq.id });
    const endIt = (flags: MachineFlags) =>
      run(async (t) => applySideEffect(t, TRADE_SIDE_EFFECTS.quotationOnRfqEnded, await lockQuotation(t, q1.id), { actor: SYSTEM_ACTOR }), flags);
    expect(await endIt(OFF)).toBe("unchanged");
    expect(await endIt({ FF_RFQ_CLOSE_RULES: true })).toBe("applied");
    expect((await auditFor(q1.id)).map((r) => r.action)).toEqual(["quotation.not_selected"]);
  });

  it("BR-SUP-03: supplier suspension withdraws a Submitted quotation too (machine fix)", async () => {
    const rfq = await makeRfq();
    const q = await makeQuotation({ rfqId: rfq.id, status: "submitted" });
    expect(
      await run(async (t) =>
        applySideEffect(t, TRADE_SIDE_EFFECTS.quotationOnSupplierSuspended, await lockQuotation(t, q.id), {
          actor: SYSTEM_ACTOR,
          data: { withdrawReason: "Supplier suspended", withdrawnAt: t.at },
        }),
      ),
    ).toBe("applied");
    expect(await db.quotation.findUniqueOrThrow({ where: { id: q.id } })).toMatchObject({ status: "withdrawn", withdrawReason: "Supplier suspended" });
  });
});

describe("lock order and concurrency (ADR-008 item 5)", () => {
  it("refuses a lock out of the global order before taking it", async () => {
    const rfq = await makeRfq();
    const q = await makeQuotation({ rfqId: rfq.id });
    await expect(
      run(async (t) => {
        await lockQuotation(t, q.id);
        await lockRfq(t, rfq.id);
      }),
    ).rejects.toThrow(/lock order violation/);
  });

  it("two parallel accept-shaped transactions on one RFQ: one wins, the other waits and gets 409 (currentStatus awarded)", async () => {
    const rfq = await makeRfq("quotes_received");
    const qa = await makeQuotation({ rfqId: rfq.id, supplierId: supplierA });
    const qb = await makeQuotation({ rfqId: rfq.id, supplierId: supplierB });
    const accept = (mine: string) =>
      run(async (t) => {
        const r = await lockRfq(t, rfq.id);
        const qs = await lockQuotations(t, [qa.id, qb.id]);
        // Hold the RFQ lock long enough that the other transaction is already waiting on it.
        await t.tx.$executeRaw`SELECT pg_sleep(0.3)`;
        await move(t, "rfq", r, { to: "awarded", action: "award", actor: buyerActor(buyerUserId), data: { awardedQuotationId: mine } });
        for (const q of qs) {
          if (q.id === mine) await move(t, "quotation", q, { to: "accepted", action: "accept", actor: buyerActor(buyerUserId) });
          else
            await applySideEffect(t, TRADE_SIDE_EFFECTS.siblingOnOtherAccepted, q, {
              actor: SYSTEM_ACTOR,
              metadata: { triggeredBy: buyerUserId, acceptedQuotationId: mine },
            });
        }
        return mine;
      });
    const results = await Promise.allSettled([accept(qa.id), accept(qb.id)]);
    const ok = results.filter((r) => r.status === "fulfilled");
    const bad = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(ok).toHaveLength(1);
    expect(bad).toHaveLength(1);
    expect(toApiError(bad[0]!.reason).details).toMatchObject({ reason: "invalid_state_transition", entity: "rfq", currentStatus: "awarded" });
    const winner = (ok[0] as PromiseFulfilledResult<string>).value;
    expect(await db.auditLog.count({ where: { entityId: rfq.id, action: "rfq.awarded" } })).toBe(1);
    const final = await db.quotation.findMany({ where: { rfqId: rfq.id }, orderBy: { id: "asc" } });
    expect(final.map((q) => q.status).sort()).toEqual(["accepted", "not_selected"]);
    expect(final.find((q) => q.status === "accepted")!.id).toBe(winner);
    const loserRow = (await db.auditLog.findMany({ where: { action: "quotation.not_selected", entityId: { in: [qa.id, qb.id] } } }))[0]!;
    expect(loserRow).toMatchObject({ actorRole: "system", metadata: { triggeredBy: buyerUserId, acceptedQuotationId: winner } });
  });

  it("a lock wait past lock_timeout (5 s) answers 409 concurrent_update, never 500", async () => {
    const rfq = await makeRfq("quotes_received");
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    const holder = run(async (t) => {
      await lockRfq(t, rfq.id);
      locked();
      await held;
    });
    await isLocked;
    const started = Date.now();
    const err = await failure(run(async (t) => lockRfq(t, rfq.id)));
    release();
    await holder;
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(409);
    expect((err as ApiError).details).toMatchObject({ reason: "concurrent_update" });
    expect(Date.now() - started).toBeGreaterThanOrEqual(4_500);
  }, 30_000);

  it("the transaction runs with SET LOCAL lock_timeout 5s and statement_timeout 10s, and they do not leak", async () => {
    const inside = await run(async (t) => (await t.tx.$queryRaw<{ l: string; s: string }[]>`SELECT current_setting('lock_timeout') AS l, current_setting('statement_timeout') AS s`)[0]);
    expect(inside).toEqual({ l: "5s", s: "10s" });
  });

  it("jobs: skipLocked leaves a row another transaction holds", async () => {
    const rfq = await makeRfq();
    const q = await makeQuotation({ rfqId: rfq.id });
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    const holder = run(async (t) => {
      await lockQuotation(t, q.id);
      locked();
      await held;
    });
    await isLocked;
    const got = await run(async (t) => lockQuotations(t, [q.id], { skipLocked: true }));
    release();
    await holder;
    expect(got).toEqual([]);
  });
});

describe("expiry on write (ADR-008 item 6)", () => {
  const validUntil = new Date("2027-03-10T00:00:00.000Z");
  it("BR-QT-13: valid through 23:59:59.999 UTC of valid_until; from 00:00 UTC the next day any move but expire is 409 effectiveStatus expired", async () => {
    const rfq = await makeRfq("quotes_received", new Date("2027-06-01T00:00:00Z"));
    const ok = await makeQuotation({ rfqId: rfq.id, validUntil });
    const late = await makeQuotation({ rfqId: rfq.id, validUntil });
    const requestRevision = (id: string, at: Date) =>
      run(async (t) => move(t, "quotation", await lockQuotation(t, id), { to: "revision_requested", action: "request_revision", actor: buyerActor(buyerUserId) }), OFF, at);
    expect(await requestRevision(ok.id, new Date("2027-03-10T23:59:59.999Z"))).toBe("quotation.revision_requested");
    const err = await failure(requestRevision(late.id, new Date("2027-03-11T00:00:00.000Z")));
    expect(toApiError(err).details).toMatchObject({ reason: "invalid_state_transition", entity: "quotation", currentStatus: "submitted", effectiveStatus: "expired" });
    expect(await auditFor(late.id)).toHaveLength(0);
    expect((await db.quotation.findUniqueOrThrow({ where: { id: late.id } })).status).toBe("submitted");
    // The job (CRON-02) writes it down.
    expect(
      await run(async (t) => move(t, "quotation", await lockQuotation(t, late.id), { to: "expired", action: "expire", actor: SYSTEM_ACTOR }), OFF, new Date("2027-03-11T00:00:00.000Z")),
    ).toBe("quotation.expired");
  });

  it("BR-RFQ-05: a live RFQ is expired at deadline ≤ at; the submit side effect names the RFQ with effectiveStatus", async () => {
    const deadline = new Date("2027-04-01T12:00:00.000Z");
    const rfq = await makeRfq("published", deadline);
    const qt = await makeQuotation({ rfqId: rfq.id, status: "draft" });
    const submit = (at: Date) =>
      run(async (t) => {
        const g = (await lockQuotationGraph(t, qt.id))!;
        await move(t, "quotation", g.quotation, { to: "submitted", action: "submit", actor: SYSTEM_ACTOR });
        return applySideEffect(t, TRADE_SIDE_EFFECTS.rfqOnQuotationSubmitted, g.rfq!, { actor: SYSTEM_ACTOR });
      }, OFF, at);
    const err = await failure(submit(deadline));
    expect(toApiError(err).details).toMatchObject({ entity: "rfq", currentStatus: "published", effectiveStatus: "expired" });
    expect((await db.quotation.findUniqueOrThrow({ where: { id: qt.id } })).status).toBe("draft");
    expect(await submit(new Date(deadline.getTime() - 1))).toBe("applied");
  });

  it("sibling system moves skip a quotation time already ended (left for CRON-02) instead of failing the accept", async () => {
    const rfq = await makeRfq("quotes_received", new Date("2027-06-01T00:00:00Z"));
    const overdue = await makeQuotation({ rfqId: rfq.id, validUntil: new Date("2027-01-01") });
    expect(
      await run(async (t) => applySideEffect(t, TRADE_SIDE_EFFECTS.siblingOnOtherAccepted, await lockQuotation(t, overdue.id), { actor: SYSTEM_ACTOR }), OFF, new Date("2027-02-01T00:00:00Z")),
    ).toBe("unchanged");
    expect(await auditFor(overdue.id)).toHaveLength(0);
  });
});

describe("trade notifications (scope §7): in-app inside the transaction, gated proposed notices", () => {
  it("BR-NOT-05 notice commits with the move; a rollback leaves no notification; BR-NOT-20 is off by default", async () => {
    const rfq = await makeRfq();
    const q = await makeQuotation({ rfqId: rfq.id });
    const before = await db.notification.count({ where: { userId: supplierUserId } });
    await failure(
      run(async (t) => {
        const row = await lockQuotation(t, q.id);
        await move(t, "quotation", row, { to: "rejected", action: "reject", actor: buyerActor(buyerUserId), data: { rejectReason: "Price" } });
        await notifyTrade(t, "quotation.rejected", { kind: "supplier", companyId: supplierA, permission: "supplier.quotations.view" }, { quotationPublicId: row.publicId, source: { kind: "rfq", publicId: rfq.publicId }, buyerCompanyName: null, note: "Price" });
        throw new Error("rollback");
      }),
    );
    expect(await db.notification.count({ where: { userId: supplierUserId } })).toBe(before);
    const sent = await run(async (t) => {
      const row = await lockQuotation(t, q.id);
      await move(t, "quotation", row, { to: "rejected", action: "reject", actor: buyerActor(buyerUserId), data: { rejectReason: "Price" } });
      const n = await notifyTrade(t, "quotation.rejected", { kind: "supplier", companyId: supplierA, permission: "supplier.quotations.view" }, { quotationPublicId: row.publicId, source: { kind: "rfq", publicId: rfq.publicId }, buyerCompanyName: null, note: "Price" });
      const gated = await notifyTrade(t, "quotation.not_selected", { kind: "supplier", companyId: supplierA, permission: "supplier.quotations.view" }, { quotationPublicId: row.publicId, source: { kind: "rfq", publicId: rfq.publicId } });
      return { n, gated };
    });
    expect(sent).toEqual({ n: 1, gated: 0 });
    const rows = await db.notification.findMany({ where: { userId: supplierUserId, type: { in: ["quotation.rejected", "quotation.not_selected"] } } });
    expect(rows.map((r) => [r.type, r.title, r.link])).toEqual([["quotation.rejected", `Quotation ${q.publicId} rejected`, `/supplier/quotations/${q.publicId}`]]);
    expect(rows[0]!.data).toMatchObject({ event: "quotation.decision", workspace: "supplier", category: "quotations" });
  });

  it("BR-NOT-21 (FF_NOTIFY_INQUIRY_MESSAGES): off → no supplier notice; on → one; a held item is never notified", async () => {
    const inq = await makeInquiry("replied");
    const audience = { kind: "supplier", companyId: supplierA, permission: "supplier.inquiries.view" } as const;
    const params = { inquiryPublicId: inq.publicId, companyName: "Trade State GmbH" };
    expect(await run((t) => notifyTrade(t, "inquiry.buyer_message", audience, params))).toBe(0);
    expect(await run((t) => notifyTrade(t, "inquiry.buyer_message", audience, params, { held: true }), { FF_NOTIFY_INQUIRY_MESSAGES: true })).toBe(0);
    expect(await run((t) => notifyTrade(t, "inquiry.buyer_message", audience, params), { FF_NOTIFY_INQUIRY_MESSAGES: true })).toBe(1);
    expect(await db.notification.count({ where: { userId: supplierUserId, type: "inquiry.buyer_message", link: `/supplier/inquiries/${inq.publicId}` } })).toBe(1);
  });
});
