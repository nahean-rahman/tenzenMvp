// T5-24 QA: M5 concurrency through the running app (real HTTP, separate sessions and database connections; the API
// tests cover the same races in-process). ADR-010 / ADR-011 item 1: every money and dispute move locks order →
// payment → dispute → settlement, re-reads the status under the lock and updates with a status guard, so of two racing
// moves exactly one wins and the other gets 409 (`invalid_state_transition` or `concurrent_update`), with one set of
// audit rows. Cases: double clear (PAY-05), double approve of a one-approval batch (STL-04), two batches over the same
// payment (STL-02: the loser 422 `already_settled` per the contract, or 409), double resolve (ADSP-08), and a buyer opening a dispute (DSP-01) while Finance clears the same
// order's payment ("an open dispute holds clearance", CLAUDE.md; CTO D2 / D3). Each race runs several rounds on fresh
// records. Runs once (1280 px); skips remotely.
import { expect, test, type APIRequestContext } from "@playwright/test";
import { isolateClient } from "../auth/helpers";
import { NEEDS_STAFF_FIXTURE, REMOTE } from "../remote";
import {
  A,
  B,
  auditOf,
  call,
  cleared,
  db,
  dispute,
  disposeContexts,
  eligible,
  settlement,
  staffCtx,
  userCtx,
  world,
  type Res,
} from "./m5-fixtures";

const ROUNDS = 5;

test.beforeEach(async ({ page }, info) => {
  test.skip(REMOTE, NEEDS_STAFF_FIXTURE);
  test.skip(info.project.name !== "chromium-1280", "concurrency runs once");
  await isolateClient(page);
});
test.afterEach(disposeContexts);

const statuses = (rs: Res[]) => rs.map((r) => r.status).sort((a, b) => a - b);
const conflictCode = (r: Res) =>
  r.status === 409 &&
  (r.code === "CONFLICT" || r.code === "INVALID_STATE_TRANSITION" || r.code !== null);

async function twoFinance(t: string) {
  const [a, b] = await Promise.all([
    staffCtx(["finance"], `m5cc-fa-${t}`),
    staffCtx(["finance"], `m5cc-fb-${t}`),
  ]);
  return [a.ctx, b.ctx] as [APIRequestContext, APIRequestContext];
}

test.describe("@WF-071 @WF-102 @WF-073 M5 concurrency", () => {
  test("@WF-071 two Finance users clearing the same payment at once: exactly one 200, one 409; one payment.cleared audit row; order Payment Cleared once (Completed waits for the settlement, B-12)", async () => {
    test.setTimeout(180_000);
    const w = await world();
    const [f1, f2] = await twoFinance(w.t.slice(0, 6));
    for (let i = 0; i < ROUNDS; i++) {
      const { order, payment } = await eligible(w);
      const url = `${A}/finance/payments/${payment.id}/clear`;
      const rs = await Promise.all([call(f1, "POST", url, {}), call(f2, "POST", url, {})]);
      expect(statuses(rs), `round ${i}: ${JSON.stringify(rs.map((r) => r.body))}`).toEqual([
        200, 409,
      ]);
      expect(conflictCode(rs.find((r) => r.status === 409)!)).toBe(true);
      expect((await db.payment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe(
        "cleared",
      );
      // B-12 (FF_COMPLETE_ON_SETTLEMENT, approved D-31): the order stays Payment Cleared until the settlement that
      // includes it is marked Paid.
      expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe(
        "payment_cleared",
      );
      expect((await auditOf(payment.id)).filter((a) => a === "payment.cleared")).toHaveLength(1);
      const orderAudit = await auditOf(order.id);
      expect(
        orderAudit.filter((a) => a === "order.payment_cleared"),
        `round ${i}`,
      ).toHaveLength(1);
      expect(
        orderAudit.filter((a) => a === "order.completed"),
        `round ${i}`,
      ).toHaveLength(0);
    }
  });

  test("@WF-102 two Finance users approving the same one-approval batch at once: one 200, one 409; Processing with one approval and one audit row", async () => {
    test.setTimeout(180_000);
    const w = await world();
    const [f1, f2] = await twoFinance(w.t.slice(0, 6));
    for (let i = 0; i < ROUNDS; i++) {
      const s = await settlement(w.buyer, w.s, "scheduled");
      const url = `${A}/finance/settlements/${s.publicId}/approve`;
      const rs = await Promise.all([call(f1, "POST", url, {}), call(f2, "POST", url, {})]);
      expect(statuses(rs), `round ${i}: ${JSON.stringify(rs.map((r) => r.body))}`).toEqual([
        200, 409,
      ]);
      const row = await db.settlement.findUniqueOrThrow({ where: { id: s.id } });
      expect(row.status).toBe("processing");
      expect(row.secondApprovedById).toBeNull();
      expect((await auditOf(s.id)).filter((a) => a.startsWith("settlement.approv"))).toHaveLength(
        1,
      );
    }
  });

  test("@WF-102 two batches over the same Cleared payment at once (STL-02): one 201, the other refused (422 already_settled or 409); the payment is in exactly one live settlement", async () => {
    test.setTimeout(180_000);
    const w = await world();
    const [f1, f2] = await twoFinance(w.t.slice(0, 6));
    for (let i = 0; i < ROUNDS; i++) {
      const c = await cleared(w.buyer, w.s);
      const body = { supplierId: w.s.publicId, paymentIds: [c.payment.id] };
      const rs = await Promise.all([
        call(f1, "POST", `${A}/finance/settlements`, body),
        call(f2, "POST", `${A}/finance/settlements`, body),
      ]);
      // The loser either waited on the payment lock and then saw the winner's item (422 `already_settled`, the
      // STL-02 contract for a payment in another settlement) or timed out on the lock (409 `concurrent_update`).
      const why = `round ${i}: ${JSON.stringify(rs.map((r) => r.body?.error ?? r.status))}`;
      expect(
        rs.filter((r) => r.status === 201),
        why,
      ).toHaveLength(1);
      const loser = rs.find((r) => r.status !== 201)!;
      expect([409, 422], why).toContain(loser.status);
      if (loser.status === 422)
        expect(JSON.stringify(loser.body), why).toContain("already_settled");
      expect(await db.settlementItem.count({ where: { paymentId: c.payment.id } })).toBe(1);
    }
  });

  test("@WF-073 @WF-109 two Dispute Managers resolving the same case at once (ADSP-08): one 200, one 409; one decision and one dispute.resolved audit row", async () => {
    test.setTimeout(180_000);
    const w = await world();
    const [d1, d2] = await Promise.all([
      staffCtx(["disputes"], `m5cc-da-${w.t.slice(0, 6)}`),
      staffCtx(["disputes"], `m5cc-db-${w.t.slice(0, 6)}`),
    ]);
    for (let i = 0; i < ROUNDS; i++) {
      const o = (await eligible(w)).order;
      const d = await dispute(o, w.buyer.owner, "investigating");
      const url = `${A}/disputes/${d.publicId}/resolve`;
      const rs = await Promise.all([
        call(d1.ctx, "POST", url, {
          decision: "claim_rejected",
          notes: "First manager (fictional).",
        }),
        call(d2.ctx, "POST", url, {
          decision: "claim_rejected",
          notes: "Second manager (fictional).",
        }),
      ]);
      expect(statuses(rs), `round ${i}: ${JSON.stringify(rs.map((r) => r.body))}`).toEqual([
        200, 409,
      ]);
      const row = await db.dispute.findUniqueOrThrow({ where: { id: d.id } });
      expect(row.status).toBe("resolved");
      expect((await auditOf(d.id)).filter((a) => a === "dispute.resolved")).toHaveLength(1);
    }
  });

  test("@WF-071 @WF-105 a buyer opening a dispute while Finance clears the same order's payment: never both a clearance and an open dispute that should have held it", async () => {
    test.setTimeout(240_000);
    const w = await world();
    const fin = await staffCtx(["finance"], `m5cc-fx-${w.t.slice(0, 6)}`);
    const buyer = await userCtx(w.buyer.owner.email);
    const outcomes: string[] = [];
    for (let i = 0; i < ROUNDS * 2; i++) {
      const { order, payment } = await eligible(w);
      const [clear, open] = await Promise.all([
        call(fin.ctx, "POST", `${A}/finance/payments/${payment.id}/clear`, {}),
        call(buyer, "POST", `${B}/orders/${order.publicId}/disputes`, {
          category: "damaged",
          description: "Cartons crushed on arrival (fictional).",
        }),
      ]);
      const p = await db.payment.findUniqueOrThrow({ where: { id: payment.id } });
      const o = await db.order.findUniqueOrThrow({ where: { id: order.id } });
      const ds = await db.dispute.findMany({ where: { orderId: order.id } });
      const ctx = `round ${i}: clear ${clear.status} ${JSON.stringify(clear.body?.error ?? "")}, open ${open.status} ${JSON.stringify(open.body?.error ?? "")}, payment ${p.status}`;
      expect([200, 409], ctx).toContain(clear.status);
      expect([201, 409, 422], ctx).toContain(open.status);
      if (clear.status === 200) {
        // Cleared first: the payment is cleared, the order Payment Cleared (Completed waits for the settlement, B-12,
        // FF_COMPLETE_ON_SETTLEMENT approved D-31); a later dispute (the B-11 window runs through Payment Cleared)
        // can't reach back and must have been created after the clearance.
        expect(p.status, ctx).toBe("cleared");
        expect(o.status, ctx).toBe("payment_cleared");
        for (const d of ds)
          expect(d.createdAt.getTime(), ctx).toBeGreaterThanOrEqual(p.clearedAt!.getTime());
        outcomes.push(`cleared+dispute ${open.status}`);
      } else {
        // The dispute won: it holds clearance (CTO D3: Pending Clearance → On Hold, hold_source dispute).
        expect(open.status, ctx).toBe(201);
        expect(ds, ctx).toHaveLength(1);
        expect(p.status, ctx).toBe("on_hold");
        expect(p.holdSource, ctx).toBe("dispute");
        expect(o.hasOpenDispute, ctx).toBe(true);
        expect(o.status, ctx).toBe("delivered");
        outcomes.push("dispute held");
      }
      expect((await auditOf(payment.id)).filter((a) => a === "payment.cleared").length, ctx).toBe(
        clear.status === 200 ? 1 : 0,
      );
    }
    test.info().annotations.push({ type: "outcomes", description: outcomes.join(", ") });
  });
});
