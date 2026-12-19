// T5-09 STL-01…10 and FX-02/03 (WF-071 / WF-099 / WF-102 / WF-103; CTO D5, ADR-011 item 5; BR-FIN-01…06, BR-FIN-04
// two-person rule (B-15 strictest), BR-FIN-15, BR-NOT-09/14; BR-FIN-24 behind FF_SETTLEMENT_GUARDS; C5-1 exceptions).
// Real route handlers and database; responses parsed with the strict shared schemas.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  adminFxRatesSchema,
  adminSettlementPageSchema,
  adminSettlementSchema,
  financeExceptionPageSchema,
} from "@tenzen/shared";
import { GET as listRoute, POST as createRoute } from "../../apps/web/src/app/api/v1/admin/finance/settlements/route";
import { GET as detailRoute } from "../../apps/web/src/app/api/v1/admin/finance/settlements/[settlementId]/route";
import { POST as approveRoute } from "../../apps/web/src/app/api/v1/admin/finance/settlements/[settlementId]/approve/route";
import { POST as paidRoute } from "../../apps/web/src/app/api/v1/admin/finance/settlements/[settlementId]/mark-paid/route";
import { POST as failedRoute } from "../../apps/web/src/app/api/v1/admin/finance/settlements/[settlementId]/mark-failed/route";
import { POST as retryRoute } from "../../apps/web/src/app/api/v1/admin/finance/settlements/[settlementId]/retry/route";
import { POST as reconcileRoute } from "../../apps/web/src/app/api/v1/admin/finance/settlements/[settlementId]/reconcile/route";
import { GET as exceptionsRoute } from "../../apps/web/src/app/api/v1/admin/finance/exceptions/route";
import { GET as exportRoute } from "../../apps/web/src/app/api/v1/admin/finance/reports/export/route";
import { GET as fxListRoute } from "../../apps/web/src/app/api/v1/admin/settings/fx-rates/route";
import { PUT as fxSetRoute } from "../../apps/web/src/app/api/v1/admin/settings/fx-rates/[pair]/route";
import { resetEnvCache } from "../../apps/web/src/env";
import { resetFlagCache } from "../../apps/web/src/server/flags";
import { db, json, type Jar } from "./_helpers";
import { staffWith2fa } from "./_staff";
import {
  DAY,
  auditOf,
  bankAccount,
  clearedPayment,
  get,
  makeOrder,
  makePayment,
  makeWorld,
  send,
  supplierCo,
  supplierMember,
  type World,
} from "./_finance";
import { withFlag } from "./_verification";

let w: World;
beforeAll(async () => {
  w = await makeWorld();
  await bankAccount(w.s1.id, "4417");
});
afterEach(() => resetFlagCache());
afterAll(async () => {
  // FX-03 rows written here are newer than every other file's fixtures (CFG-01 / SAVE-01 read the rate in force): remove
  // them, so this file leaves the FX table as it found it.
  await db.fxRate.deleteMany({ where: { createdById: { in: [w.staff.finance.id, w.staff.super_admin.id, w.finance2.id] } } });
  await db.$disconnect();
});

const S = (id: string, action = "") => `/api/v1/admin/finance/settlements/${id}${action ? `/${action}` : ""}`;
const sp = (id: string) => ({ settlementId: id });
const create = (jar: Jar, body: unknown, key?: string | null) => send(createRoute, jar, "/api/v1/admin/finance/settlements", {}, body, { key });
const act = (route: Parameters<typeof send>[0], action: string, jar: Jar, id: string, body: unknown = {}) => send(route, jar, S(id, action), sp(id), body);
const settlementOf = async (r: Response) => adminSettlementSchema.parse(await json(r));
const setRate = (jar: Jar, rate: string) => send(fxSetRoute, jar, "/api/v1/admin/settings/fx-rates/USD-BDT", { pair: "USD-BDT" }, { rate }, { method: "PUT", key: null });

/**
 * A supplier with a payout account (BR-FIN-24, FF_SETTLEMENT_GUARDS on: no account → 422) and no other open batches
 * (BR-FIN-26, FF_SETTLEMENT_AGGREGATE_THRESHOLD on: the supplier's open batches count towards the $50,000 bar), so a test
 * of the per-batch rules is not lifted over the bar by batches other tests left open for `w.s1` (D-31).
 */
async function freshSupplier() {
  const s = await supplierCo();
  await bankAccount(s.id, "5521");
  return s;
}

/** `fxRateToUsd`: the orders' rate frozen at submission (a BDT order stores BDT → USD, e.g. 0.01 at 100 BDT per USD). */
async function batch(supplier: { id: string; publicId: string }, amounts: bigint[], currency = "USD", fxRateToUsd?: string) {
  const ps = [];
  for (const amount of amounts) ps.push((await clearedPayment(w, { supplier: supplier.id, amount, currency, fxRateToUsd })).payment);
  return ps;
}

describe("STL-02 create (CTO D5)", () => {
  it("D-34 payment Model A: SETTLEMENTS_ENABLED=false (the production default) refuses STL-02 with 409 payment_model_a and writes nothing", async () => {
    const saved = process.env.SETTLEMENTS_ENABLED;
    process.env.SETTLEMENTS_ENABLED = "false";
    resetEnvCache();
    try {
      const ps = await batch(w.s1, [100_000n]);
      const before = await db.settlement.count();
      const r = await create(w.staff.finance.jar, { supplierId: w.s1.publicId, paymentIds: ps.map((p) => p.id) });
      expect(r.status).toBe(409);
      expect((await json(r)).error.details.reason).toBe("payment_model_a");
      expect(await db.settlement.count()).toBe(before);
    } finally {
      if (saved === undefined) delete process.env.SETTLEMENTS_ENABLED;
      else process.env.SETTLEMENTS_ENABLED = saved;
      resetEnvCache();
    }
  });

  it("one supplier, Cleared payments, fees 0, bank_last4 snapshot, audit; Idempotency-Key required; replay returns the same batch", async () => {
    const ps = await batch(w.s1, [1_000_000n, 2_500_000n]);
    const body = { supplierId: w.s1.publicId, paymentIds: ps.map((p) => p.id), note: "Weekly batch (fictional)" };
    expect((await create(w.staff.finance.jar, body, null)).status).toBe(422);
    const key = `k-${randomUUID()}`;
    const r = await create(w.staff.finance.jar, body, key);
    expect(r.status).toBe(201);
    const s = await settlementOf(r);
    expect(s).toMatchObject({
      status: "scheduled",
      currency: "USD",
      gross: { amountMinor: 3_500_000, currency: "USD" },
      fees: { amountMinor: 0, currency: "USD" },
      net: { amountMinor: 3_500_000 },
      netUsd: { amountMinor: 3_500_000, currency: "USD" },
      fxRateToUsd: "1.00000000",
      paymentCount: 2,
      requiresSecondApproval: false,
      bankLast4: "4417",
      masked: false,
      actions: { approve: true, markPaid: false, markFailed: false, retry: false },
    });
    expect(s.items.map((i) => i.paymentId).sort()).toEqual(ps.map((p) => p.id).sort());
    const row = await db.settlement.findUniqueOrThrow({ where: { publicId: s.id } });
    expect(await auditOf(row.id)).toEqual(["settlement.created"]);
    const replay = await create(w.staff.finance.jar, body, key);
    expect(replay.status).toBe(201);
    expect(replay.headers.get("idempotent-replayed")).toBe("true");
    expect((await settlementOf(replay)).id).toBe(s.id);
    // The same payments again (new key) → 422 naming paymentIds.N.
    const again = await create(w.staff.finance.jar, body);
    expect(again.status).toBe(422);
    expect((await json(again)).error.details.issues.map((i: { path: string; code: string }) => `${i.path}:${i.code}`)).toEqual([
      "paymentIds.0:already_settled",
      "paymentIds.1:already_settled",
    ]);
  });

  it("refuses non-Cleared, other-supplier and mixed-currency payments (422) and unknown suppliers; non-Finance staff 403", async () => {
    const [ok] = await batch(w.s1, [100_000n]);
    const pend = await makePayment((await makeOrder(w, "delivered")).id, "pending_clearance");
    const [other] = await batch(w.s2, [100_000n]);
    const [bdt] = await batch(w.s1, [100_000n], "BDT");
    const r = await create(w.staff.finance.jar, { supplierId: w.s1.publicId, paymentIds: [ok!.id, pend.id, other!.id, bdt!.id, randomUUID()] });
    expect(r.status).toBe(422);
    expect((await json(r)).error.details.issues.map((i: { code: string }) => i.code)).toEqual(["not_cleared", "other_supplier", "currency_mismatch", "not_found"]);
    expect((await create(w.staff.finance.jar, { supplierId: "SUP-99999999", paymentIds: [ok!.id] })).status).toBe(422);
    for (const role of ["operations", "disputes", "support", "verification", "moderator"] as const)
      expect((await create(w.staff[role].jar, { supplierId: w.s1.publicId, paymentIds: [ok!.id] })).status).toBe(403);
    expect((await create(w.sup.finance.jar, { supplierId: w.s1.publicId, paymentIds: [ok!.id] })).status).toBe(403);
  });

  it("FF_SETTLEMENT_GUARDS on (B-99, D-31): no payout account → 422 bank_account_missing; open-dispute orders → 422; off: allowed with bankLast4 null", async () => {
    // Approved default (on outside production).
    const lone = await supplierCo();
    const [p] = await batch(lone, [100_000n]);
    const r = await create(w.staff.finance.jar, { supplierId: lone.publicId, paymentIds: [p!.id] });
    expect(r.status).toBe(422);
    expect((await json(r)).error.details.reason).toBe("bank_account_missing");
    const disputed = await makeOrder(w, "completed", { hasOpenDispute: true });
    const dp = await makePayment(disputed.id, "cleared");
    const r2 = await create(w.staff.finance.jar, { supplierId: w.s1.publicId, paymentIds: [dp.id] });
    expect(r2.status).toBe(422);
    expect((await json(r2)).error.details.issues[0].code).toBe("open_dispute");
    // Production keeps the flag off until launch: any Cleared payments of one supplier, bank_last4 snapshot empty.
    await withFlag("FF_SETTLEMENT_GUARDS", false, async () => {
      const [p2] = await batch(lone, [100_000n]);
      const off = await create(w.staff.finance.jar, { supplierId: lone.publicId, paymentIds: [p2!.id] });
      expect(off.status).toBe(201);
      expect((await settlementOf(off)).bankLast4).toBeNull();
    });
  });
});

describe("STL-04 two-person rule (BR-FIN-04, B-15) and STL-05…07", () => {
  it("≤ USD 50,000.00 (exactly 5,000,000): one approval → Processing; approve again 409", async () => {
    const sup = await freshSupplier();
    const ps = await batch(sup, [5_000_000n]);
    const s = await settlementOf(await create(w.staff.finance.jar, { supplierId: sup.publicId, paymentIds: ps.map((p) => p.id) }));
    expect(s.requiresSecondApproval).toBe(false);
    const a = await act(approveRoute, "approve", w.staff.finance.jar, s.id);
    expect(a.status).toBe(200);
    expect(await settlementOf(a)).toMatchObject({ status: "processing", firstApprovedBy: { id: w.staff.finance.id } });
    const again = await act(approveRoute, "approve", w.finance2.jar, s.id);
    expect(again.status).toBe(409);
    expect((await json(again)).error.details).toMatchObject({ reason: "invalid_state_transition", entity: "settlement", attemptedAction: "approve" });
  });

  it("> USD 50,000.00 (5,000,001): first approval keeps Scheduled; the same user again → 409 second_approver_required; a different Finance user → Processing", async () => {
    const ps = await batch(w.s1, [5_000_001n]);
    const s = await settlementOf(await create(w.staff.finance.jar, { supplierId: w.s1.publicId, paymentIds: ps.map((p) => p.id) }));
    expect(s.requiresSecondApproval).toBe(true);
    const first = await settlementOf(await act(approveRoute, "approve", w.staff.finance.jar, s.id, { note: "First check" }));
    expect(first).toMatchObject({ status: "scheduled", firstApprovedBy: { id: w.staff.finance.id }, secondApprovedBy: null });
    // The first approver sees no Approve action (two-person banner).
    expect((await settlementOf(await get(detailRoute, w.staff.finance.jar, S(s.id), sp(s.id)))).actions.approve).toBe(false);
    expect((await settlementOf(await get(detailRoute, w.finance2.jar, S(s.id), sp(s.id)))).actions.approve).toBe(true);
    const same = await act(approveRoute, "approve", w.staff.finance.jar, s.id);
    expect(same.status).toBe(409);
    expect((await json(same)).error.details.reason).toBe("second_approver_required");
    const second = await settlementOf(await act(approveRoute, "approve", w.finance2.jar, s.id));
    expect(second).toMatchObject({ status: "processing", secondApprovedBy: { id: w.finance2.id } });
    const row = await db.settlement.findUniqueOrThrow({ where: { publicId: s.id } });
    expect(await auditOf(row.id)).toEqual(["settlement.created", "settlement.first_approved", "settlement.approved"]);
  });

  it("concurrency: two Finance users approving a one-approval batch at once → one 200, one 409", async () => {
    const sup = await freshSupplier();
    const ps = await batch(sup, [700_000n]);
    const s = await settlementOf(await create(w.staff.finance.jar, { supplierId: sup.publicId, paymentIds: ps.map((p) => p.id) }));
    const [a, b] = await Promise.all([act(approveRoute, "approve", w.staff.finance.jar, s.id), act(approveRoute, "approve", w.finance2.jar, s.id)]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const row = await db.settlement.findUniqueOrThrow({ where: { publicId: s.id } });
    expect(await auditOf(row.id)).toEqual(["settlement.created", "settlement.approved"]);
  });

  it("BDT batch: net_usd_minor at the FX-03 rate, threshold on USD (500,000,000 BDT → 5,000,000 USD one approval; +100 → two); rate frozen after a later FX change", async () => {
    expect((await setRate(w.staff.finance.jar, "100")).status).toBe(200);
    // The orders were submitted at the same rate (100 BDT per USD → 0.01 stored on each order, T5-28 S1).
    // Two suppliers: with FF_SETTLEMENT_AGGREGATE_THRESHOLD on, one supplier's open batch would count towards the other's bar.
    const supA = await freshSupplier();
    const supB = await freshSupplier();
    const atBar = await batch(supA, [500_000_000n], "BDT", "0.01");
    const above = await batch(supB, [500_000_100n], "BDT", "0.01");
    const s1 = await settlementOf(await create(w.staff.finance.jar, { supplierId: supA.publicId, paymentIds: atBar.map((p) => p.id) }));
    const s2 = await settlementOf(await create(w.staff.finance.jar, { supplierId: supB.publicId, paymentIds: above.map((p) => p.id) }));
    expect(s1).toMatchObject({ currency: "BDT", netUsd: { amountMinor: 5_000_000, currency: "USD" }, fxRateToUsd: "0.01000000", requiresSecondApproval: false });
    expect(s1.fxRateEffectiveAt).not.toBeNull();
    expect(s2).toMatchObject({ netUsd: { amountMinor: 5_000_001 }, requiresSecondApproval: true });
    // A later rate (USD stronger) would put s1 above the bar; the stored bar is frozen.
    expect((await setRate(w.staff.super_admin.jar, "50")).status).toBe(200);
    expect((await settlementOf(await act(approveRoute, "approve", w.staff.finance.jar, s1.id))).status).toBe("processing");
    expect((await settlementOf(await get(detailRoute, w.staff.finance.jar, S(s1.id), sp(s1.id)))).fxRateToUsd).toBe("0.01000000");
  });

  it("T5-28 S1: the bar uses each order's frozen USD rate: an absurd FX-03 rate cannot lift a > $50,000 BDT batch below it", async () => {
    // Orders submitted at 122.5 BDT per USD (0.00816327). 7,000,000.00 BDT ≈ USD 57,142.89 → two approvals.
    const sup = await freshSupplier();
    const ps = await batch(sup, [700_000_000n], "BDT", "0.00816327");
    // The absurd rate needs FF_FX_RATE_SANITY_BAND off (BR-FIN-25 refuses it when on, D-31). Production keeps the band off
    // until launch, so the frozen-rate defence must hold on its own.
    await withFlag("FF_FX_RATE_SANITY_BAND", false, async () => {
      expect((await setRate(w.staff.finance.jar, "100000")).status).toBe(200);
    });
    const r = await create(w.staff.finance.jar, { supplierId: sup.publicId, paymentIds: ps.map((p) => p.id) });
    expect(r.status).toBe(201);
    const s = await settlementOf(r);
    // The live-rate figure is tiny (USD 70.00) but the frozen order rate decides.
    expect(s).toMatchObject({ currency: "BDT", netUsd: { amountMinor: 7_000 }, requiresSecondApproval: true });
    const row = await db.settlement.findUniqueOrThrow({ where: { publicId: s.id } });
    const created = await db.auditLog.findFirstOrThrow({ where: { entityId: row.id, action: "settlement.created" } });
    expect((created.metadata as { thresholdUsdMinor: number }).thresholdUsdMinor).toBe(5_714_289);
    // One Finance user cannot push it to Processing alone.
    const first = await act(approveRoute, "approve", w.staff.finance.jar, s.id);
    expect((await settlementOf(first)).status).toBe("scheduled");
    expect((await act(approveRoute, "approve", w.staff.finance.jar, s.id)).status).toBe(409);
    expect((await settlementOf(await act(approveRoute, "approve", w.finance2.jar, s.id))).status).toBe("processing");
    await withFlag("FF_FX_RATE_SANITY_BAND", false, async () => {
      expect((await setRate(w.staff.finance.jar, "100")).status).toBe(200);
    });
  });

  it("FF_SETTLEMENT_AGGREGATE_THRESHOLD (B-103, BR-FIN-26, D-31): on → open batches of the supplier count; off → batches under the bar each need one approval", async () => {
    // Approved default (on outside production): USD 30,000 + the open USD 30,000 → USD 60,000, above the bar.
    const sup = await freshSupplier();
    const a = await batch(sup, [3_000_000n]);
    const b = await batch(sup, [3_000_000n]);
    const sa = await settlementOf(await create(w.staff.finance.jar, { supplierId: sup.publicId, paymentIds: a.map((p) => p.id) }));
    const sb = await settlementOf(await create(w.staff.finance.jar, { supplierId: sup.publicId, paymentIds: b.map((p) => p.id) }));
    expect([sa.requiresSecondApproval, sb.requiresSecondApproval]).toEqual([false, true]);
    const row = await db.settlement.findUniqueOrThrow({ where: { publicId: sb.id } });
    const created = await db.auditLog.findFirstOrThrow({ where: { entityId: row.id, action: "settlement.created" } });
    expect(created.metadata).toMatchObject({ openSupplierUsdMinor: 3_000_000 });
    // Production keeps the flag off until launch: the per-batch bar, frozen at creation. Created by finance2 (this file's
    // Finance user is near its write rate limit).
    await withFlag("FF_SETTLEMENT_AGGREGATE_THRESHOLD", false, async () => {
      const lone = await freshSupplier();
      const c = await batch(lone, [3_000_000n]);
      const d = await batch(lone, [3_000_000n]);
      const sc = await settlementOf(await create(w.finance2.jar, { supplierId: lone.publicId, paymentIds: c.map((p) => p.id) }));
      const sd = await settlementOf(await create(w.finance2.jar, { supplierId: lone.publicId, paymentIds: d.map((p) => p.id) }));
      expect([sc.requiresSecondApproval, sd.requiresSecondApproval]).toEqual([false, false]);
    });
  });

  it("STL-05 mark paid: reference required; payments → Settled; audit rows; BR-NOT-09 notices to supplier, buyer, Finance", async () => {
    const sup = await freshSupplier();
    const members = { owner: await supplierMember(sup.id, "owner"), manager: await supplierMember(sup.id, "manager"), finance: await supplierMember(sup.id, "finance") };
    await supplierMember(sup.id, "sales"); // not a BR-NOT-09 recipient
    const ps = await batch(sup, [300_000n, 400_000n]);
    const s = await settlementOf(await create(w.staff.finance.jar, { supplierId: sup.publicId, paymentIds: ps.map((p) => p.id) }));
    expect((await act(paidRoute, "mark-paid", w.staff.finance.jar, s.id, { reference: "BEFTN-001" })).status).toBe(409); // still Scheduled
    await act(approveRoute, "approve", w.staff.finance.jar, s.id);
    expect((await act(paidRoute, "mark-paid", w.staff.finance.jar, s.id, {})).status).toBe(422);
    expect((await act(paidRoute, "mark-paid", w.staff.finance.jar, s.id, { reference: "ab" })).status).toBe(422);
    expect((await act(paidRoute, "mark-paid", w.staff.finance.jar, s.id, { reference: "BEFTN-001", paidAt: new Date(Date.now() + DAY).toISOString() })).status).toBe(422);
    const r = await act(paidRoute, "mark-paid", w.staff.finance.jar, s.id, { reference: "BEFTN-001" });
    expect(r.status).toBe(200);
    expect(await settlementOf(r)).toMatchObject({ status: "paid", payoutReference: "BEFTN-001", actions: { markPaid: false } });
    for (const p of ps) {
      expect((await db.payment.findUniqueOrThrow({ where: { id: p.id } })).status).toBe("settled");
      expect(await auditOf(p.id)).toEqual(["payment.settled"]);
    }
    const row = await db.settlement.findUniqueOrThrow({ where: { publicId: s.id } });
    expect(await auditOf(row.id)).toEqual(["settlement.created", "settlement.approved", "settlement.paid"]);
    const supplierNotes = await db.notification.findMany({ where: { type: "settlement.paid_supplier", data: { path: ["settlementId"], equals: s.id } } });
    expect(supplierNotes.map((n) => n.userId).sort()).toEqual([members.owner.id, members.manager.id, members.finance.id].sort());
    expect(await db.notification.count({ where: { type: "settlement.paid_buyer", userId: w.aOwner.id } })).toBeGreaterThanOrEqual(2);
    expect(await db.notification.count({ where: { type: "settlement.paid_finance", data: { path: ["settlementId"], equals: s.id } } })).toBeGreaterThanOrEqual(2);
    expect((await act(paidRoute, "mark-paid", w.staff.finance.jar, s.id, { reference: "BEFTN-002" })).status).toBe(409);
  });

  it("STL-06 failed (reason, Super Admin alert BR-NOT-14) → STL-07 retry (retry_count + 1, approvals stand) → paid; illegal moves 409", async () => {
    const sup = await freshSupplier();
    const ps = await batch(sup, [200_000n]);
    const s = await settlementOf(await create(w.staff.finance.jar, { supplierId: sup.publicId, paymentIds: ps.map((p) => p.id) }));
    expect((await act(retryRoute, "retry", w.staff.finance.jar, s.id)).status).toBe(409);
    await act(approveRoute, "approve", w.staff.finance.jar, s.id);
    expect((await act(failedRoute, "mark-failed", w.staff.finance.jar, s.id, {})).status).toBe(422);
    const f = await act(failedRoute, "mark-failed", w.staff.finance.jar, s.id, { reason: "Beneficiary bank rejected (fictional)" });
    expect(f.status).toBe(200);
    expect(await settlementOf(f)).toMatchObject({ status: "failed", failedReason: "Beneficiary bank rejected (fictional)", actions: { retry: true } });
    expect(await db.notification.count({ where: { type: "settlement.failed_staff", userId: w.staff.super_admin.id, data: { path: ["settlementId"], equals: s.id } } })).toBe(1);
    expect((await db.payment.findUniqueOrThrow({ where: { id: ps[0]!.id } })).status).toBe("cleared");
    const rt = await act(retryRoute, "retry", w.finance2.jar, s.id, { note: "Corrected account" });
    expect(await settlementOf(rt)).toMatchObject({ status: "processing", retryCount: 1, failedReason: "Beneficiary bank rejected (fictional)" });
    expect((await act(paidRoute, "mark-paid", w.staff.finance.jar, s.id, { reference: "BEFTN-RETRY" })).status).toBe(200);
    const row = await db.settlement.findUniqueOrThrow({ where: { publicId: s.id } });
    expect(await auditOf(row.id)).toEqual(["settlement.created", "settlement.approved", "settlement.failed", "settlement.retried", "settlement.paid"]);
    for (const role of ["operations", "disputes", "support"] as const) expect((await act(retryRoute, "retry", w.staff[role].jar, s.id)).status).toBe(403);
  });
});

describe("STL-01 / STL-03 / STL-08 / STL-09 / STL-10", () => {
  it("STL-01 list with filters and statusCounts; STL-03 unknown / malformed 404; Disputes and parties 403", async () => {
    const sup = await freshSupplier();
    const [p1] = await batch(sup, [100_000n]);
    const [p2] = await batch(sup, [5_100_000n]);
    const a = await settlementOf(await create(w.staff.finance.jar, { supplierId: sup.publicId, paymentIds: [p1!.id] }));
    const b = await settlementOf(await create(w.staff.finance.jar, { supplierId: sup.publicId, paymentIds: [p2!.id] }));
    await act(approveRoute, "approve", w.staff.finance.jar, b.id);
    const list = async (qs: string) => adminSettlementPageSchema.parse(await json(await get(listRoute, w.staff.finance.jar, `/api/v1/admin/finance/settlements?supplierId=${sup.publicId}${qs}`)));
    const all = await list("");
    expect(all.items.map((i) => i.id)).toEqual([b.id, a.id]);
    expect(all.statusCounts).toEqual({ scheduled: 2, processing: 0, paid: 0, failed: 0 });
    expect((await list("&awaitingSecondApproval=true")).items.map((i) => i.id)).toEqual([b.id]);
    expect((await list(`&q=${a.id}`)).items.map((i) => i.id)).toEqual([a.id]);
    expect((await get(listRoute, w.staff.disputes.jar, "/api/v1/admin/finance/settlements")).status).toBe(403);
    expect((await get(listRoute, w.sup.owner.jar, "/api/v1/admin/finance/settlements")).status).toBe(403);
    expect((await get(detailRoute, w.staff.finance.jar, S("STL-99999999"), sp("STL-99999999"))).status).toBe(404);
    expect((await get(detailRoute, w.staff.finance.jar, S("nope"), sp("nope"))).status).toBe(404);
    expect((await get(detailRoute, w.staff.support.jar, S(a.id), sp(a.id))).status).toBe(403);
  });

  it("STL-08 reconcile is 404 with FF_BANK_RECONCILIATION off (production); on (B-18 approved D-31) a Paid batch records settlement.reconciled, others 409", async () => {
    const sup = await freshSupplier();
    const ps = await batch(sup, [150_000n]);
    const s = await settlementOf(await create(w.staff.finance.jar, { supplierId: sup.publicId, paymentIds: ps.map((p) => p.id) }));
    const body = { statementReference: "STMT-2026-11", matchedAmountMinor: 150_000 };
    // Off branch (production keeps FF_BANK_RECONCILIATION off): reconciliation = settlement records only (06 §11).
    await withFlag("FF_BANK_RECONCILIATION", false, async () => {
      expect((await act(reconcileRoute, "reconcile", w.staff.finance.jar, s.id, body)).status).toBe(404);
    });
    // Approved default (B-18, D-31): on outside production.
    expect((await act(reconcileRoute, "reconcile", w.staff.finance.jar, s.id, body)).status).toBe(409);
    await act(approveRoute, "approve", w.staff.finance.jar, s.id);
    await act(paidRoute, "mark-paid", w.staff.finance.jar, s.id, { reference: "BEFTN-REC" });
    expect((await act(reconcileRoute, "reconcile", w.staff.finance.jar, s.id, body)).status).toBe(200);
    const row = await db.settlement.findUniqueOrThrow({ where: { publicId: s.id } });
    expect((await auditOf(row.id)).at(-1)).toBe("settlement.reconciled");
  });

  it("STL-09 exceptions: holds, refunds, C5-1 cancelled-order payments, failed and awaiting-second-approval batches, oldest first", async () => {
    const sup = await freshSupplier();
    const held = await makePayment((await makeOrder(w, "delivered", { supplier: sup.id })).id, "on_hold", { hold: { source: "finance", from: "pending_clearance" } });
    const cancelled = await makePayment((await makeOrder(w, "cancelled", { supplier: sup.id })).id, "awaiting", { eligibleAt: null });
    const refunded = await makePayment((await makeOrder(w, "completed", { supplier: sup.id })).id, "partially_refunded", { receivedAt: new Date(), received: 1_050_000n });
    await db.payment.update({ where: { id: refunded.id }, data: { refundedAmountMinor: 100_000n } });
    const [fp] = await batch(sup, [100_000n]);
    const failed = await settlementOf(await create(w.staff.finance.jar, { supplierId: sup.publicId, paymentIds: [fp!.id] }));
    await act(approveRoute, "approve", w.staff.finance.jar, failed.id);
    await act(failedRoute, "mark-failed", w.staff.finance.jar, failed.id, { reason: "Returned by bank (fictional)" });
    const [bp] = await batch(sup, [6_000_000n]);
    const big = await settlementOf(await create(w.staff.finance.jar, { supplierId: sup.publicId, paymentIds: [bp!.id] }));
    await act(approveRoute, "approve", w.staff.finance.jar, big.id);
    const r = await get(exceptionsRoute, w.staff.finance.jar, `/api/v1/admin/finance/exceptions?supplierId=${sup.publicId}`);
    expect(r.status).toBe(200);
    const page = financeExceptionPageSchema.parse(await json(r));
    const kinds = page.items.map((i) => `${i.kind}:${i.payment?.id ?? i.settlement?.id}`);
    expect(kinds).toEqual(
      expect.arrayContaining([
        `payment_on_hold:${held.id}`,
        `cancelled_order_payment:${cancelled.id}`,
        `payment_partially_refunded:${refunded.id}`,
        `settlement_failed:${failed.id}`,
        `settlement_awaiting_second_approval:${big.id}`,
      ]),
    );
    expect(page.items).toHaveLength(5);
    const since = page.items.map((i) => Date.parse(i.since));
    expect([...since].sort((a, b) => a - b)).toEqual(since);
    expect(page.counts).toMatchObject({ payment_on_hold: 1, cancelled_order_payment: 1, payment_partially_refunded: 1, settlement_failed: 1, settlement_awaiting_second_approval: 1, payment_refunded: 0 });
    const only = financeExceptionPageSchema.parse(await json(await get(exceptionsRoute, w.staff.finance.jar, `/api/v1/admin/finance/exceptions?supplierId=${sup.publicId}&kind=settlement_failed&limit=1`)));
    expect(only.items.map((i) => i.settlement?.id)).toEqual([failed.id]);
    expect((await get(exceptionsRoute, w.staff.operations.jar, "/api/v1/admin/finance/exceptions")).status).toBe(403);
  });

  it("STL-10 export: CSV and XLSX attachments, audited finance.exported; range > 366 days 422; Disputes / Operations 403", async () => {
    const today = new Date().toISOString().slice(0, 10);
    const from = new Date(Date.now() - 2 * DAY).toISOString().slice(0, 10);
    const r = await get(exportRoute, w.staff.finance.jar, `/api/v1/admin/finance/reports/export?report=settlements&from=${from}&to=${today}`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("text/csv");
    expect(r.headers.get("content-disposition")).toContain("attachment;");
    const csv = await r.text();
    expect(csv.split("\r\n")[0]).toContain("settlement_id,supplier_id");
    expect(csv).toContain(w.s1.publicId);
    const x = await get(exportRoute, w.staff.super_admin.jar, `/api/v1/admin/finance/reports/export?report=invoices&from=${from}&to=${today}&format=xlsx`);
    expect(x.status).toBe(200);
    expect(x.headers.get("content-type")).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect(Buffer.from(await x.arrayBuffer()).subarray(0, 2).toString()).toBe("PK");
    const c = await get(exportRoute, w.staff.finance.jar, `/api/v1/admin/finance/reports/export?report=clearances&from=${from}&to=${today}`);
    expect(c.status).toBe(200);
    expect(await db.auditLog.count({ where: { action: "finance.exported", actorId: w.staff.finance.id } })).toBeGreaterThanOrEqual(2);
    expect((await get(exportRoute, w.staff.finance.jar, `/api/v1/admin/finance/reports/export?report=settlements&from=2024-01-01&to=${today}`)).status).toBe(422);
    expect((await get(exportRoute, w.staff.finance.jar, `/api/v1/admin/finance/reports/export?report=settlements&from=${today}&to=${from}`)).status).toBe(422);
    for (const role of ["disputes", "operations", "support"] as const)
      expect((await get(exportRoute, w.staff[role].jar, `/api/v1/admin/finance/reports/export?report=settlements&from=${from}&to=${today}`)).status).toBe(403);
  });
});

describe("FX-02 / FX-03 (WF-103, BR-FIN-15, D-07)", () => {
  it("lists the rate in force, history and BR-PAY-10 methods; PUT records a new row (audited); invalid rate 422; unknown pair 404; Operations 403", async () => {
    const before = await db.fxRate.count();
    const r = await setRate(w.staff.finance.jar, "121.75");
    expect(r.status).toBe(200);
    const body = adminFxRatesSchema.parse(await json(r));
    expect(body.items).toEqual([expect.objectContaining({ pair: "USD-BDT", base: "USD", quote: "BDT", rate: "121.75000000", source: "manual", setBy: expect.objectContaining({ id: w.staff.finance.id }) })]);
    expect(body.history[0]!.rate).toBe("121.75000000");
    expect(body.paymentMethods).toEqual(["tt", "lc_at_sight", "dp", "tt_30_70"]);
    expect(await db.fxRate.count()).toBe(before + 1);
    const audit = await db.auditLog.findFirstOrThrow({ where: { action: "fx_rate.updated", actorId: w.staff.finance.id }, orderBy: { createdAt: "desc" } });
    expect(audit.after).toEqual({ rate: "121.75000000" });
    expect((await setRate(w.staff.finance.jar, "0")).status).toBe(422);
    expect((await setRate(w.staff.finance.jar, "1.123456789")).status).toBe(422);
    expect((await setRate(w.staff.finance.jar, "-5")).status).toBe(422);
    expect((await send(fxSetRoute, w.staff.finance.jar, "/api/v1/admin/settings/fx-rates/EUR-USD", { pair: "EUR-USD" }, { rate: "1.1" }, { method: "PUT", key: null })).status).toBe(404);
    const list = await get(fxListRoute, w.staff.super_admin.jar, "/api/v1/admin/settings/fx-rates");
    expect(adminFxRatesSchema.parse(await json(list)).items[0]!.rate).toBe("121.75000000");
    for (const role of ["operations", "disputes", "support"] as const) {
      expect((await get(fxListRoute, w.staff[role].jar, "/api/v1/admin/settings/fx-rates")).status).toBe(403);
      expect((await setRate(w.staff[role].jar, "120")).status).toBe(403);
    }
  });

  it("FF_FX_RATE_SANITY_BAND (B-102, BR-FIN-25, D-31): on → outside ±50% of the rate in force 422 rate_out_of_band; off → any positive rate", async () => {
    // A fresh Finance user (this file's Finance user is near its write rate limit); its FX rows are removed afterwards.
    const fin = await staffWith2fa(["finance"], `fx-band-${randomUUID().slice(0, 6)}`);
    try {
      // Production keeps the band off until launch: any positive rate.
      await withFlag("FF_FX_RATE_SANITY_BAND", false, async () => {
        expect((await setRate(fin.jar, "100")).status).toBe(200);
        expect((await setRate(fin.jar, "100000")).status).toBe(200);
        expect((await setRate(fin.jar, "100")).status).toBe(200);
      });
      // Approved default (on outside production).
      for (const rate of ["151", "49.99", "100000"]) {
        const r = await setRate(fin.jar, rate);
        expect(r.status, rate).toBe(422);
        expect((await json(r)).error.details.issues[0]).toMatchObject({ path: "rate", code: "rate_out_of_band" });
      }
      expect((await setRate(fin.jar, "150")).status).toBe(200);
      expect((await setRate(fin.jar, "75")).status).toBe(200);
    } finally {
      await db.fxRate.deleteMany({ where: { createdById: fin.id } });
    }
  });
});

describe("FF_SETTLEMENT_GUARDS at approval and payout (18 Dec 2026 review T5, restrict-only B-55)", () => {
  it("an order disputed after the batch was created blocks STL-04 approve and STL-05 mark-paid with 409 open_dispute; off: allowed", async () => {
    const sup = await freshSupplier();
    const ps = await batch(sup, [200_000n]);
    const s = await settlementOf(await create(w.finance2.jar, { supplierId: sup.publicId, paymentIds: ps.map((p) => p.id) }));
    const orderId = (await db.payment.findUniqueOrThrow({ where: { id: ps[0]!.id }, select: { orderId: true } })).orderId;
    const dispute = (open: boolean) => db.order.update({ where: { id: orderId }, data: { hasOpenDispute: open } });

    await dispute(true);
    const blocked = await act(approveRoute, "approve", w.finance2.jar, s.id);
    expect(blocked.status).toBe(409);
    expect((await json(blocked)).error.details.reason).toBe("open_dispute");
    await dispute(false);
    expect((await act(approveRoute, "approve", w.finance2.jar, s.id)).status).toBe(200);

    await dispute(true);
    const unpaid = await act(paidRoute, "mark-paid", w.finance2.jar, s.id, { reference: "BEFTN-777" });
    expect(unpaid.status).toBe(409);
    expect((await json(unpaid)).error.details.reason).toBe("open_dispute");
    expect((await db.settlement.findFirstOrThrow({ where: { publicId: s.id } })).status).toBe("processing");

    await withFlag("FF_SETTLEMENT_GUARDS", false, async () => {
      expect((await act(paidRoute, "mark-paid", w.finance2.jar, s.id, { reference: "BEFTN-777" })).status).toBe(200);
    });
  });
});
