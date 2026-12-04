// CRON-08 disputes auto-close (BR-DSP-10, BR-DSP-11; T5-10) against the real database with the injectable clock (`now`,
// development/test only): Resolved → Closed at exactly resolved_at + 7 days (not 1 ms earlier), actor `system`, audit
// `dispute.closed` and a timeline row, the hold release check, idempotent re-runs, batching past the batch size, rows
// another request holds are skipped, and a 401 without the cron secret.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as cron } from "../../apps/web/src/app/api/cron/disputes-auto-close/route";
import { DEV_ONLY_CRON_SECRET } from "../../apps/web/src/env";
import { runDisputesAutoClose } from "../../apps/web/src/server/services/disputes";
import { closeDispute } from "../../apps/web/src/server/services/dispute-state";
import { applyDisputeOpened, lockDisputeGraph, systemCaller } from "../../apps/web/src/server/services/order-state";
import { runTradeTransaction } from "../../apps/web/src/server/services/trade-state";
import { call, db, json } from "./_helpers";
import { DAY, auditOf, makeOrder, makePayment, makeWorld, type World } from "./_disputes";

let w: World;
beforeAll(async () => {
  w = await makeWorld();
}, 120_000);
afterAll(async () => db.$disconnect());

const auth = { authorization: `Bearer ${DEV_ONLY_CRON_SECRET}` };
const run = async (at: Date) => {
  const res = await call(cron, `/api/cron/disputes-auto-close?now=${at.toISOString()}`, { headers: auth });
  expect(res.status).toBe(200);
  return (await json(res)) as { job: string; processed: number; affected: number; affectedIds: string[] };
};

/** A Resolved dispute (resolved at `resolvedAt`) on a delivered order whose payment is on a dispute hold. */
async function resolvedDispute(resolvedAt: Date, o: { hold?: boolean } = {}) {
  const order = await makeOrder(w, "delivered");
  const payment = await makePayment(order.id, "pending_clearance");
  const d = await db.dispute.create({
    data: {
      orderId: order.id,
      openedById: w.buyer.owner.id,
      openedByKind: "buyer",
      category: "damaged",
      description: "Crushed cartons (fictional).",
      currency: "USD",
      status: "resolved",
      decision: "claim_rejected",
      resolutionNotes: "Not supported (fictional).",
      resolvedAt,
      createdAt: new Date(resolvedAt.getTime() - DAY),
    },
  });
  if (o.hold !== false) {
    // Put the payment on a dispute hold the way DSP-01 does (order-state), keeping the order flag set.
    await runTradeTransaction(
      async (t) => {
        const g = (await lockDisputeGraph(t, d.id))!;
        await applyDisputeOpened(t, g.order, g.payments, systemCaller(), g.dispute);
      },
      { flags: {} },
    );
  }
  return { order, payment, d };
}

describe("CRON-08 disputes-auto-close", () => {
  it("401 without or with a wrong secret", async () => {
    expect((await call(cron, "/api/cron/disputes-auto-close")).status).toBe(401);
    expect((await call(cron, "/api/cron/disputes-auto-close", { headers: { authorization: "Bearer nope" } })).status).toBe(401);
  });

  it("closes at exactly resolved_at + 7 d (not 1 ms before), releases the dispute hold, audits as system; re-run is a no-op", async () => {
    const resolvedAt = new Date(Date.now() - 30 * DAY);
    const { d, order, payment } = await resolvedDispute(resolvedAt);
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).hasOpenDispute).toBe(true);
    const due = new Date(resolvedAt.getTime() + 7 * DAY);

    const early = await run(new Date(due.getTime() - 1));
    expect(early.affectedIds).not.toContain(d.publicId);
    expect((await db.dispute.findUniqueOrThrow({ where: { id: d.id } })).status).toBe("resolved");

    const r = await run(due);
    expect(r.job).toBe("disputes-auto-close");
    expect(r.affectedIds).toContain(d.publicId);
    const row = await db.dispute.findUniqueOrThrow({ where: { id: d.id } });
    expect(row.status).toBe("closed");
    expect(row.closedAt?.toISOString()).toBe(due.toISOString());
    const closedAudit = await db.auditLog.findFirstOrThrow({ where: { entityId: d.id, action: "dispute.closed" } });
    expect(closedAudit.actorId).toBeNull();
    const ev = await db.disputeEvent.findFirstOrThrow({ where: { disputeId: d.id, kind: "status_changed", toStatus: "closed" } });
    expect(ev).toMatchObject({ actorKind: "system", fromStatus: "resolved", visibility: "parties" });
    // BR-DSP-11: the last open dispute ended → flag cleared, dispute hold released to the stored status.
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).hasOpenDispute).toBe(false);
    expect(await db.payment.findUniqueOrThrow({ where: { id: payment.id } })).toMatchObject({ status: "pending_clearance", holdSource: null });
    expect(await auditOf(payment.id)).toEqual(["payment.on_hold", "payment.released"]);
    // No notice for the auto-close.
    expect(await db.notification.count({ where: { data: { path: ["disputeId"], equals: d.publicId } } })).toBe(0);

    const again = await run(new Date(due.getTime() + DAY));
    expect(again.affectedIds).not.toContain(d.publicId);
    expect(await auditOf(d.id)).toEqual(["dispute.closed"]);
  });

  it("an open dispute on the same order keeps the hold; open / investigating disputes are never closed", async () => {
    const resolvedAt = new Date(Date.now() - 20 * DAY);
    const { d, order, payment } = await resolvedDispute(resolvedAt);
    const open = await db.dispute.create({
      data: { orderId: order.id, openedById: w.sup.owner.id, openedByKind: "supplier", category: "payment_issue", description: "Still unpaid (fictional).", currency: "USD", status: "investigating" },
    });
    await run(new Date(resolvedAt.getTime() + 8 * DAY));
    expect((await db.dispute.findUniqueOrThrow({ where: { id: d.id } })).status).toBe("closed");
    expect((await db.dispute.findUniqueOrThrow({ where: { id: open.id } })).status).toBe("investigating");
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).hasOpenDispute).toBe(true);
    expect((await db.payment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe("on_hold");
  });

  it("batches past the batch size; a row another transaction holds is skipped and closed on the next run", async () => {
    const resolvedAt = new Date(Date.now() - 60 * DAY);
    const items = [];
    for (let i = 0; i < 5; i += 1) items.push(await resolvedDispute(resolvedAt, { hold: false }));
    const at = new Date(resolvedAt.getTime() + 7 * DAY);
    const r = await runDisputesAutoClose(at, { batchSize: 2 });
    for (const it of items) expect(r.affectedIds).toContain(it.d.publicId);

    // Held row: lock one dispute graph in a parallel transaction while the job runs.
    const held = await resolvedDispute(resolvedAt, { hold: false });
    let release!: () => void;
    const gate = new Promise<void>((res) => (release = res));
    let locked!: () => void;
    const isLocked = new Promise<void>((res) => (locked = res));
    const holder = runTradeTransaction(
      async (t) => {
        await lockDisputeGraph(t, held.d.id);
        locked();
        await gate;
      },
      { flags: {} },
    );
    await isLocked;
    const skipped = await runDisputesAutoClose(at);
    release();
    await holder;
    expect(skipped.affectedIds).not.toContain(held.d.publicId);
    expect((await db.dispute.findUniqueOrThrow({ where: { id: held.d.id } })).status).toBe("resolved");
    const next = await runDisputesAutoClose(at);
    expect(next.affectedIds).toContain(held.d.publicId);
  });

  it("a dispute closed by staff meanwhile is not touched again", async () => {
    const resolvedAt = new Date(Date.now() - 40 * DAY);
    const { d } = await resolvedDispute(resolvedAt, { hold: false });
    await runTradeTransaction(
      async (t) => {
        const g = (await lockDisputeGraph(t, d.id))!;
        await closeDispute(t, g, systemCaller());
      },
      { flags: {} },
    );
    const r = await runDisputesAutoClose(new Date(resolvedAt.getTime() + 10 * DAY));
    expect(r.affectedIds).not.toContain(d.publicId);
    expect((await auditOf(d.id)).filter((a) => a === "dispute.closed")).toHaveLength(1);
  });
});
