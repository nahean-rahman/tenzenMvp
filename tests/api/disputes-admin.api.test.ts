// T5-10 admin dispute console against the real database: ADSP-01 list / board (filters, statusCounts, masking per
// `admin.finance.amounts.view`), ADSP-02 detail (evidence from both sides, full timeline, actions per role), ADSP-03
// assign (not_assignable, no-op), ADSP-04…06 / 08 / 09 status moves through dispute-state (409 on illegal moves, 403 for
// view-only roles), ADSP-05 request info naming the party (notices), ADSP-07 escalate (non-status, once, B-96 off),
// ADSP-08 resolve (BR-DSP-09 decision rules, refund ≤ order total, dispute-hold release on the last open dispute, Finance
// hold untouched, BR-DSP-11), ADSP-10 / ADSP-11 thread with internal notes (BR-DSP-07), ADSP-12 staff evidence, ADSP-13
// 404 (FF_DISPUTE_MEDIATION off) and the staff 2FA gate.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminDisputePageSchema, adminDisputeSchema, disputeEvidenceResultSchema, disputeMessagePageSchema, disputeMessageSchema, partyDisputeSchema } from "@tenzen/shared";
import { POST as openBuyer } from "../../apps/web/src/app/api/v1/buyer/orders/[orderId]/disputes/route";
import { POST as openSupplier } from "../../apps/web/src/app/api/v1/supplier/orders/[orderId]/disputes/route";
import { GET as getBuyer } from "../../apps/web/src/app/api/v1/buyer/disputes/[disputeId]/route";
import { POST as supplierEvidence } from "../../apps/web/src/app/api/v1/supplier/disputes/[disputeId]/evidence/route";
import { GET as listRoute } from "../../apps/web/src/app/api/v1/admin/disputes/route";
import { GET as detailRoute } from "../../apps/web/src/app/api/v1/admin/disputes/[disputeId]/route";
import { POST as assignRoute } from "../../apps/web/src/app/api/v1/admin/disputes/[disputeId]/assign/route";
import { POST as startRoute } from "../../apps/web/src/app/api/v1/admin/disputes/[disputeId]/start-investigation/route";
import { POST as requestInfoRoute } from "../../apps/web/src/app/api/v1/admin/disputes/[disputeId]/request-info/route";
import { POST as resumeRoute } from "../../apps/web/src/app/api/v1/admin/disputes/[disputeId]/resume/route";
import { POST as escalateRoute } from "../../apps/web/src/app/api/v1/admin/disputes/[disputeId]/escalate/route";
import { POST as resolveRoute } from "../../apps/web/src/app/api/v1/admin/disputes/[disputeId]/resolve/route";
import { POST as closeRoute } from "../../apps/web/src/app/api/v1/admin/disputes/[disputeId]/close/route";
import { GET as listMsgRoute, POST as postMsgRoute } from "../../apps/web/src/app/api/v1/admin/disputes/[disputeId]/messages/route";
import { POST as evidenceRoute } from "../../apps/web/src/app/api/v1/admin/disputes/[disputeId]/evidence/route";
import { POST as proposalsRoute } from "../../apps/web/src/app/api/v1/admin/disputes/[disputeId]/proposals/route";
import { POST as priorityRoute } from "../../apps/web/src/app/api/v1/admin/disputes/[disputeId]/priority/route";
import { getFlags } from "../../apps/web/src/server/flags";
import { POST as confirmRoute } from "../../apps/web/src/app/api/v1/buyer/orders/[orderId]/confirm-delivery/route";
import { POST as clearRoute } from "../../apps/web/src/app/api/v1/admin/finance/payments/[paymentId]/clear/route";
import { resetClock, setClock } from "../../apps/web/src/server/clock";
import { call, db, json, type Jar } from "./_helpers";
import { staffWithout2fa } from "./_staff";
import { withFlag } from "./_verification";
import { auditOf, disputeRow, evidenceUpload, makeOrder, makePayment, makeWorld, noticesOf, type World } from "./_disputes";

let w: World;
beforeAll(async () => {
  w = await makeWorld();
}, 120_000);
afterAll(async () => db.$disconnect());

type Handler = typeof startRoute;
const post = (h: Handler, path: string, jar: Jar, id: string, b: unknown = {}) => call(h, `/api/v1/admin/disputes/${id}/${path}`, { jar, body: b, params: { disputeId: id } });
const detail = (jar: Jar, id: string) => call(detailRoute, `/api/v1/admin/disputes/${id}`, { jar, params: { disputeId: id } });
const list = (jar: Jar, qs = "") => call(listRoute, `/api/v1/admin/disputes${qs}`, { jar });
const start = (jar: Jar, id: string, b: unknown = {}) => post(startRoute, "start-investigation", jar, id, b);
const resolve = (jar: Jar, id: string, b: unknown) => post(resolveRoute, "resolve", jar, id, b);
const rejected = { decision: "claim_rejected", notes: "No evidence of transit damage (fictional)." };

async function openCase(o: { claim?: number; payment?: "pending_clearance" | "received" | "none"; orderId?: string } = {}) {
  let order = o.orderId ? await db.order.findUniqueOrThrow({ where: { id: o.orderId } }) : await makeOrder(w, "delivered");
  const payment = o.orderId || o.payment === "none" ? null : await makePayment(order.id, o.payment ?? "pending_clearance");
  const res = await call(openBuyer, `/api/v1/buyer/orders/${order.publicId}/disputes`, {
    jar: w.buyer.owner.jar,
    body: { category: "short_shipment", description: "Two of twelve pallets missing (fictional).", ...(o.claim ? { amountClaimedMinor: o.claim } : {}) },
    params: { orderId: order.publicId },
  });
  expect(res.status).toBe(201);
  const d = partyDisputeSchema.parse(await json(res));
  order = await db.order.findUniqueOrThrow({ where: { id: order.id } });
  return { order, payment, id: d.id, row: await disputeRow(d.id) };
}

describe("ADSP-01 list / board", () => {
  it("every reader role lists; moderator, verification and parties 403; masking per amounts key; filters and statusCounts", async () => {
    const a = await openCase({ claim: 300_000 });
    const b = await openCase();
    await start(w.staff.disputes.jar, b.id);
    for (const role of ["super_admin", "disputes", "operations", "finance", "support"] as const) {
      const res = await list(w.staff[role].jar, `?orderId=${a.order.publicId}`);
      expect(res.status, role).toBe(200);
      const page = adminDisputePageSchema.parse(await json(res));
      expect(page.items.map((i) => i.id), role).toEqual([a.id]);
      const masked = role === "operations" || role === "support";
      expect(page.items[0]!.masked, role).toBe(masked);
      expect(page.items[0]!.amountAtStake, role).toEqual(masked ? null : { amountMinor: 300_000, currency: "USD" });
      // BR-DSP-14 (B-31, approved D-31): priority and the 48 h first-response target are ungated (FF_DISPUTE_MEDIATION
      // stays off and gates only the mediation channels and proposals).
      expect(page.items[0]).toMatchObject({ priority: "medium" });
      expect(page.items[0]!.firstResponseDue).toBeTruthy();
    }
    for (const m of [w.staff.moderator, w.staff.verification, w.buyer.owner, w.sup.owner]) expect((await list(m.jar)).status).toBe(403);

    const byBuyer = adminDisputePageSchema.parse(await json(await list(w.staff.disputes.jar, `?buyerId=${w.buyerA.publicId}&status=investigating`)));
    expect(byBuyer.items.map((i) => i.id)).toContain(b.id);
    expect(byBuyer.items.every((i) => i.status === "investigating")).toBe(true);
    expect(byBuyer.statusCounts.open).toBeGreaterThanOrEqual(1);
    expect(byBuyer.statusCounts.investigating).toBe(byBuyer.items.length);
    const q = adminDisputePageSchema.parse(await json(await list(w.staff.disputes.jar, `?q=${a.id}`)));
    expect(q.items.map((i) => i.id)).toEqual([a.id]);
    const bySupplier = adminDisputePageSchema.parse(await json(await list(w.staff.disputes.jar, `?supplierId=${w.supplierB.publicId}`)));
    expect(bySupplier.items).toEqual([]);
    const desc = adminDisputePageSchema.parse(await json(await list(w.staff.disputes.jar, `?buyerId=${w.buyerA.publicId}&sort=created_desc&limit=1`)));
    expect(desc.items).toHaveLength(1);
    expect(desc.nextCursor).toBeTruthy();
    expect((await list(w.staff.disputes.jar, "?status=bogus")).status).toBe(422);
    expect((await list(w.staff.disputes.jar, "?cursor=zzz")).status).toBe(422);
  });

  it("a staff session without 2FA is 403 two_factor_required", async () => {
    const s = await staffWithout2fa(["disputes"]);
    const res = await list(s.jar);
    expect(res.status).toBe(403);
    expect((await json(res)).error.details.reason).toBe("two_factor_required");
  });
});

describe("ADSP-02 detail", () => {
  it("order context, payment with dispute hold, evidence from both sides, full timeline, actions per role; unknown 404", async () => {
    const c = await openCase({ claim: 100_000 });
    const sEv = await evidenceUpload(w.sup.sales.id);
    await call(supplierEvidence, `/api/v1/supplier/disputes/${c.id}/evidence`, {
      jar: w.sup.sales.jar,
      body: { uploadIds: [sEv.id] },
      params: { disputeId: c.id },
    });
    const res = await detail(w.staff.finance.jar, c.id);
    expect(res.status).toBe(200);
    const d = adminDisputeSchema.parse(await json(res));
    expect(d.orderContext).toMatchObject({ id: c.order.publicId, hasOpenDispute: true, buyer: { id: w.buyerA.publicId }, supplier: { id: w.supplierA.publicId } });
    expect(d.payment).toMatchObject({ status: "on_hold", masked: false, amount: { amountMinor: 1_050_000 }, hold: { source: "dispute", fromStatus: "pending_clearance", disputeIds: [c.id] } });
    expect(d.clearanceHeld).toEqual({ amountMinor: 1_050_000, currency: "USD" });
    expect(d.evidence.map((e) => e.side)).toEqual(["supplier"]);
    expect(d.evidence[0]!.uploadedBy).toMatchObject({ kind: "supplier", name: expect.stringContaining("sales") });
    expect(d.actions).toEqual({ assign: false, startInvestigation: false, requestInfo: false, resume: false, escalate: false, resolve: false, close: false, message: false, addEvidence: false });
    const dm = adminDisputeSchema.parse(await json(await detail(w.staff.disputes.jar, c.id)));
    expect(dm.actions).toMatchObject({ assign: true, startInvestigation: true, resolve: false, close: false, escalate: true });
    const ops = adminDisputeSchema.parse(await json(await detail(w.staff.operations.jar, c.id)));
    expect(ops).toMatchObject({ masked: true, amountAtStake: null, clearanceHeld: null, payment: { masked: true, amount: null } });
    expect((await detail(w.staff.disputes.jar, "DSP-99999999")).status).toBe(404);
    expect((await detail(w.staff.moderator.jar, c.id)).status).toBe(403);
    expect((await detail(w.buyer.owner.jar, c.id)).status).toBe(403);
  });
});

describe("ADSP-03…09 case actions", () => {
  it("full lifecycle: assign → start → request info → resume → resolve (hold released) → close; audit and timeline rows", async () => {
    const c = await openCase({ claim: 500_000 });
    // ADSP-03: assignee must hold admin.disputes.manage.
    const bad = await post(assignRoute, "assign", w.staff.disputes.jar, c.id, { ownerId: w.staff.operations.id });
    expect(bad.status).toBe(422);
    expect((await json(bad)).error.details.issues[0]).toMatchObject({ path: "ownerId", code: "not_assignable" });
    expect((await post(assignRoute, "assign", w.staff.disputes.jar, c.id, { ownerId: w.buyer.owner.id })).status).toBe(422);
    const a1 = await post(assignRoute, "assign", w.staff.disputes.jar, c.id, { ownerId: w.disputes2.id });
    expect(a1.status).toBe(200);
    expect(adminDisputeSchema.parse(await json(a1)).owner).toMatchObject({ id: w.disputes2.id, kind: "staff" });
    // Same owner again: 200, no second audit row.
    expect((await post(assignRoute, "assign", w.staff.disputes.jar, c.id, { ownerId: w.disputes2.id })).status).toBe(200);
    expect((await auditOf(c.row.id)).filter((x) => x === "dispute.assigned")).toHaveLength(1);
    // The assigned event is staff-only.
    expect((await db.disputeEvent.findFirstOrThrow({ where: { disputeId: c.row.id, kind: "assigned" } })).visibility).toBe("staff");

    // Illegal moves are 409 and write nothing.
    const early = await resolve(w.staff.disputes.jar, c.id, rejected);
    expect(early.status).toBe(409);
    expect((await json(early)).error.details).toMatchObject({ reason: "invalid_state_transition", entity: "dispute", currentStatus: "open" });
    expect((await post(closeRoute, "close", w.staff.disputes.jar, c.id)).status).toBe(409);
    expect((await post(resumeRoute, "resume", w.staff.disputes.jar, c.id)).status).toBe(409);

    // ADSP-04 (view-only roles 403).
    expect((await start(w.staff.operations.jar, c.id)).status).toBe(403);
    expect((await start(w.staff.support.jar, c.id)).status).toBe(403);
    const s = adminDisputeSchema.parse(await json(await start(w.staff.disputes.jar, c.id, { note: "Carrier report requested" })));
    expect(s).toMatchObject({ status: "investigating", owner: { id: w.disputes2.id } });
    expect(s.investigationStartedAt).toBeTruthy();
    expect((await start(w.staff.disputes.jar, c.id)).status).toBe(409);

    // ADSP-05 request info from the supplier: message on the thread, notices (named party e-mail, other in-app).
    expect((await post(requestInfoRoute, "request-info", w.staff.disputes.jar, c.id, { from: "carrier", message: "x" })).status).toBe(422);
    const ri = adminDisputeSchema.parse(await json(await post(requestInfoRoute, "request-info", w.staff.disputes.jar, c.id, { from: "supplier", message: "Please send the loading tally sheet." })));
    expect(ri).toMatchObject({ status: "waiting_info", infoRequestedFrom: "supplier" });
    expect(ri.timeline.map((e) => e.kind)).toContain("info_requested");
    const party = partyDisputeSchema.parse(await json(await call(getBuyer, `/api/v1/buyer/disputes/${c.id}`, { jar: w.buyer.owner.jar, params: { disputeId: c.id } })));
    expect(party).toMatchObject({ status: "waiting_info", infoRequestedFrom: "supplier" });
    expect(party.messages.map((m) => m.body)).toContain("Please send the loading tally sheet.");
    const supplierNotices = (await noticesOf(c.id, w.sup.owner.id)).filter((n) => n.type === "dispute.updated_supplier");
    expect(supplierNotices.length).toBeGreaterThan(0);

    // ADSP-06 resume.
    const r = adminDisputeSchema.parse(await json(await post(resumeRoute, "resume", w.staff.disputes.jar, c.id, { note: "Tally received" })));
    expect(r).toMatchObject({ status: "investigating", infoRequestedFrom: null });

    // ADSP-08 resolve rules (BR-DSP-09).
    const missing = await resolve(w.staff.disputes.jar, c.id, { decision: "partial_refund", notes: "Two pallets short (fictional)." });
    expect(missing.status).toBe(422);
    expect((await json(missing)).error.details.issues[0]).toMatchObject({ path: "refundAmountMinor", code: "required" });
    expect((await resolve(w.staff.disputes.jar, c.id, { ...rejected, refundAmountMinor: 10 })).status).toBe(422);
    const over = await resolve(w.staff.disputes.jar, c.id, { decision: "full_refund", notes: "Refund all (fictional).", refundAmountMinor: 1_050_001 });
    expect(over.status).toBe(422);
    expect((await json(over)).error.details.issues[0]).toMatchObject({ code: "exceeds_order_total" });
    expect((await resolve(w.staff.operations.jar, c.id, rejected)).status).toBe(403);
    const resolved = adminDisputeSchema.parse(await json(await resolve(w.staff.disputes.jar, c.id, { decision: "partial_refund", notes: "Two pallets short (fictional).", refundAmountMinor: 175_000 })));
    expect(resolved).toMatchObject({ status: "resolved", decision: "partial_refund", refundAmount: { amountMinor: 175_000 }, decidedBy: { id: w.staff.disputes.id } });
    expect((await db.order.findUniqueOrThrow({ where: { id: c.order.id } })).hasOpenDispute).toBe(false);
    expect(await db.payment.findUniqueOrThrow({ where: { id: c.payment!.id } })).toMatchObject({ status: "pending_clearance", holdSource: null });
    expect(await auditOf(c.payment!.id)).toEqual(["payment.on_hold", "payment.released"]);
    expect((await noticesOf(c.id, w.buyer.manager.id)).some((n) => n.type === "dispute.resolved_buyer")).toBe(true);

    // ADSP-09 close.
    const closed = adminDisputeSchema.parse(await json(await post(closeRoute, "close", w.staff.disputes.jar, c.id)));
    expect(closed.status).toBe("closed");
    expect(closed.closedAt).toBeTruthy();
    expect(await auditOf(c.row.id)).toEqual([
      "dispute.opened",
      "dispute.assigned",
      "dispute.investigation_started",
      "dispute.info_requested",
      "dispute.resumed",
      "dispute.resolved",
      "dispute.closed",
    ]);
    const statuses = await db.disputeEvent.findMany({ where: { disputeId: c.row.id, kind: "status_changed" }, orderBy: { occurredAt: "asc" } });
    expect(statuses.map((e) => e.toStatus)).toEqual(["open", "investigating", "waiting_info", "investigating", "resolved", "closed"]);
    expect((await post(assignRoute, "assign", w.staff.disputes.jar, c.id, { ownerId: w.staff.disputes.id })).status).toBe(409);
  });

  it("start on an unassigned case makes the caller the owner", async () => {
    const c = await openCase();
    const s = adminDisputeSchema.parse(await json(await start(w.staff.super_admin.jar, c.id)));
    expect(s.owner).toMatchObject({ id: w.staff.super_admin.id });
  });

  it("BR-DSP-11: two open disputes on one order keep the hold until the last one ends; a Finance hold survives", async () => {
    // Two open disputes on one order exist only with FF_DISPUTE_WINDOW_EXTENDED off (BR-DSP-05 allows one, B-11 / D-31);
    // production keeps the flag off until launch, so the multi-dispute hold rule still matters there.
    let first!: Awaited<ReturnType<typeof openCase>>;
    let second!: Awaited<ReturnType<typeof openCase>>;
    await withFlag("FF_DISPUTE_WINDOW_EXTENDED", false, async () => {
      first = await openCase();
      second = await openCase({ orderId: first.order.id });
    });
    for (const c of [first, second]) await start(w.staff.disputes.jar, c.id);
    await resolve(w.staff.disputes.jar, first.id, rejected);
    expect((await db.order.findUniqueOrThrow({ where: { id: first.order.id } })).hasOpenDispute).toBe(true);
    expect((await db.payment.findUniqueOrThrow({ where: { id: first.payment!.id } })).status).toBe("on_hold");
    const d1 = adminDisputeSchema.parse(await json(await detail(w.staff.disputes.jar, first.id)));
    expect(d1.otherOpenDisputeIds).toEqual([second.id]);
    await resolve(w.staff.disputes.jar, second.id, rejected);
    expect((await db.order.findUniqueOrThrow({ where: { id: first.order.id } })).hasOpenDispute).toBe(false);
    expect((await db.payment.findUniqueOrThrow({ where: { id: first.payment!.id } })).status).toBe("pending_clearance");

    // Finance hold: untouched by the dispute resolve.
    const order = await makeOrder(w, "delivered");
    const held = await makePayment(order.id, "on_hold", { holdSource: "finance", heldById: w.staff.finance.id });
    const f = await openCase({ orderId: order.id });
    await start(w.staff.disputes.jar, f.id);
    await resolve(w.staff.disputes.jar, f.id, rejected);
    expect(await db.payment.findUniqueOrThrow({ where: { id: held.id } })).toMatchObject({ status: "on_hold", holdSource: "finance" });
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).hasOpenDispute).toBe(false);
  });

  it("T5-28 R1: a dispute hold from Received survives delivery confirmation; resolve releases into Pending Clearance (+3 d) → clear → Payment Cleared", async () => {
    const order = await makeOrder(w, "delivered");
    await db.order.update({ where: { id: order.id }, data: { deliveryConfirmedAt: null } });
    const p = await makePayment(order.id, "received");
    await db.payment.update({ where: { id: p.id }, data: { clearanceEligibleAt: null } });
    const c = await openCase({ orderId: order.id });
    expect(await db.payment.findUniqueOrThrow({ where: { id: p.id } })).toMatchObject({ status: "on_hold", holdSource: "dispute", onHoldFromStatus: "received" });
    // The buyer confirms (an open dispute does not block a buyer confirmation) 3 days + 1 minute ago.
    const t0 = new Date(Date.now() - 3 * 86_400_000 - 60_000);
    setClock(t0);
    const conf = await call(confirmRoute, `/api/v1/buyer/orders/${order.publicId}/confirm-delivery`, {
      jar: w.buyer.owner.jar,
      body: { condition: "good" },
      params: { orderId: order.publicId },
    });
    resetClock();
    expect(conf.status).toBe(200);
    const held = await db.payment.findUniqueOrThrow({ where: { id: p.id } });
    expect(held).toMatchObject({ status: "on_hold", holdSource: "dispute", onHoldFromStatus: "pending_clearance" });
    expect(held.clearanceEligibleAt!.getTime()).toBe(t0.getTime() + 3 * 86_400_000);
    await start(w.staff.disputes.jar, c.id);
    expect((await resolve(w.staff.disputes.jar, c.id, rejected)).status).toBe(200);
    expect(await db.payment.findUniqueOrThrow({ where: { id: p.id } })).toMatchObject({ status: "pending_clearance", holdSource: null, onHoldFromStatus: null });
    const cl = await call(clearRoute, `/api/v1/admin/finance/payments/${p.id}/clear`, {
      jar: w.staff.finance.jar,
      body: {},
      params: { paymentId: p.id },
      headers: { "idempotency-key": `k-${p.id}` },
    });
    expect(cl.status).toBe(200);
    // FF_COMPLETE_ON_SETTLEMENT on (B-12, D-31): Completed waits for the settlement that includes the payment.
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("payment_cleared");
    expect(await auditOf(p.id)).toEqual(["payment.on_hold", "payment.hold_from_status_changed", "payment.released", "payment.cleared"]);
  });

  it("ADSP-07 escalate: reason required, once, not on resolved; B-96 routing (D-31): a Super Admin target becomes owner and is alerted; off: no target; staff-only timeline row", async () => {
    // Approved default FF_ESCALATION_ROUTING (on outside production): the escalator picks a Super Admin.
    const c = await openCase();
    const sa = { reason: "High value buyer, legal risk", escalateToId: w.staff.super_admin.id };
    expect((await post(escalateRoute, "escalate", w.staff.disputes.jar, c.id, { ...sa, reason: "" })).status).toBe(422);
    const untargeted = await post(escalateRoute, "escalate", w.staff.disputes.jar, c.id, { reason: "High value" });
    expect(untargeted.status).toBe(422);
    expect((await json(untargeted)).error.details.issues[0]).toMatchObject({ path: "escalateToId", code: "required" });
    const notSuper = await post(escalateRoute, "escalate", w.staff.disputes.jar, c.id, { reason: "High value", escalateToId: w.staff.disputes.id });
    expect(notSuper.status).toBe(422);
    expect((await json(notSuper)).error.details.issues[0]).toMatchObject({ path: "escalateToId" });
    expect((await post(escalateRoute, "escalate", w.staff.operations.jar, c.id, sa)).status).toBe(403);
    const e = adminDisputeSchema.parse(await json(await post(escalateRoute, "escalate", w.staff.disputes.jar, c.id, sa)));
    expect(e).toMatchObject({
      escalated: true,
      status: "open",
      escalation: { reason: "High value buyer, legal risk", by: { id: w.staff.disputes.id }, to: { id: w.staff.super_admin.id } },
      owner: { id: w.staff.super_admin.id },
    });
    expect(await auditOf(c.row.id)).toContain("dispute.escalated");
    const again = await post(escalateRoute, "escalate", w.staff.disputes.jar, c.id, { ...sa, reason: "Again" });
    expect(again.status).toBe(409);
    expect((await json(again)).error.details).toMatchObject({ reason: "invalid_state_transition", attemptedAction: "escalate" });
    // Every Super Admin is alerted in-app.
    expect((await noticesOf(c.id, w.staff.super_admin.id)).filter((n) => n.type === "dispute.escalated_staff")).toHaveLength(1);
    // Parties never see escalation details.
    const party = await call(getBuyer, `/api/v1/buyer/disputes/${c.id}`, { jar: w.buyer.owner.jar, params: { disputeId: c.id } });
    expect(JSON.stringify(await json(party))).not.toContain("legal risk");
    const filtered = adminDisputePageSchema.parse(await json(await list(w.staff.disputes.jar, `?escalated=true&orderId=${c.order.publicId}`)));
    expect(filtered.items.map((i) => i.id)).toEqual([c.id]);

    const r = await openCase();
    await start(w.staff.disputes.jar, r.id);
    await resolve(w.staff.disputes.jar, r.id, rejected);
    expect((await post(escalateRoute, "escalate", w.staff.disputes.jar, r.id, { ...sa, reason: "Late" })).status).toBe(409);

    // Production keeps the flag off until launch: the escalation is recorded only (no target, no owner change, no alert).
    await withFlag("FF_ESCALATION_ROUTING", false, async () => {
      const o = await openCase();
      const routed = await post(escalateRoute, "escalate", w.staff.disputes.jar, o.id, sa);
      expect(routed.status).toBe(422);
      expect((await json(routed)).error.details.issues[0]).toMatchObject({ path: "escalateToId" });
      const off = adminDisputeSchema.parse(await json(await post(escalateRoute, "escalate", w.staff.disputes.jar, o.id, { reason: "High value buyer, legal risk" })));
      expect(off).toMatchObject({ escalated: true, status: "open", escalation: { reason: "High value buyer, legal risk", by: { id: w.staff.disputes.id }, to: null }, owner: null });
      expect((await noticesOf(o.id, w.staff.super_admin.id)).filter((n) => n.type === "dispute.escalated_staff")).toHaveLength(0);
    });
  });
});

describe("ADSP-10 / ADSP-11 thread and ADSP-12 staff evidence", () => {
  it("messages to both parties notify; internal notes are staff-only and notify nobody; closed → 409", async () => {
    const c = await openCase();
    const before = (await noticesOf(c.id, w.buyer.owner.id)).length;
    const up = await evidenceUpload(w.staff.disputes.id);
    const m = await post(postMsgRoute, "messages", w.staff.disputes.jar, c.id, { body: "We are reviewing both sides.", attachmentUploadIds: [up.id] });
    expect(m.status).toBe(201);
    expect(disputeMessageSchema.parse(await json(m))).toMatchObject({ side: "staff", internal: false, author: { kind: "staff", name: expect.stringContaining("Staff") } });
    expect((await noticesOf(c.id, w.buyer.owner.id)).length).toBe(before + 1);
    const n = await post(postMsgRoute, "messages", w.staff.disputes.jar, c.id, { body: "Supplier has two prior short-shipment cases.", internal: true });
    expect(n.status).toBe(201);
    expect(disputeMessageSchema.parse(await json(n)).internal).toBe(true);
    expect((await noticesOf(c.id, w.buyer.owner.id)).length).toBe(before + 1);
    expect(await auditOf(c.row.id)).toEqual(["dispute.opened", "dispute.message_posted", "dispute.internal_note_added"]);
    expect((await db.disputeEvent.findFirstOrThrow({ where: { disputeId: c.row.id, kind: "internal_note" } })).visibility).toBe("staff");
    expect((await post(postMsgRoute, "messages", w.staff.operations.jar, c.id, { body: "x" })).status).toBe(403);

    for (const role of ["operations", "support", "disputes"] as const) {
      const page = disputeMessagePageSchema.parse(await json(await call(listMsgRoute, `/api/v1/admin/disputes/${c.id}/messages`, { jar: w.staff[role].jar, params: { disputeId: c.id } })));
      expect(page.items.map((x) => x.internal), role).toEqual([false, true]);
    }
    const paged = disputeMessagePageSchema.parse(await json(await call(listMsgRoute, `/api/v1/admin/disputes/${c.id}/messages?limit=1`, { jar: w.staff.disputes.jar, params: { disputeId: c.id } })));
    expect(paged.items).toHaveLength(1);
    expect(paged.nextCursor).toBeTruthy();
    const party = partyDisputeSchema.parse(await json(await call(getBuyer, `/api/v1/buyer/disputes/${c.id}`, { jar: w.buyer.owner.jar, params: { disputeId: c.id } })));
    expect(party.messages.map((x) => x.body)).toEqual(["We are reviewing both sides."]);

    const ev = await evidenceUpload(w.staff.disputes.id);
    const er = await post(evidenceRoute, "evidence", w.staff.disputes.jar, c.id, { uploadIds: [ev.id], note: "Carrier photos" });
    expect(er.status).toBe(201);
    expect(disputeEvidenceResultSchema.parse(await json(er)).items[0]).toMatchObject({ side: "staff", note: "Carrier photos" });
    const pv = partyDisputeSchema.parse(await json(await call(getBuyer, `/api/v1/buyer/disputes/${c.id}`, { jar: w.buyer.owner.jar, params: { disputeId: c.id } })));
    expect(pv.evidence.find((x) => x.side === "staff")?.uploadedBy).toMatchObject({ kind: "staff", name: "Tenzen" });

    await start(w.staff.disputes.jar, c.id);
    await resolve(w.staff.disputes.jar, c.id, rejected);
    const lateEv = await evidenceUpload(w.staff.disputes.id);
    expect((await post(evidenceRoute, "evidence", w.staff.disputes.jar, c.id, { uploadIds: [lateEv.id] })).status).toBe(409);
    await post(closeRoute, "close", w.staff.disputes.jar, c.id);
    expect((await post(postMsgRoute, "messages", w.staff.disputes.jar, c.id, { body: "after close", internal: true })).status).toBe(409);
  });
});

describe("ADSP-14 priority and the 48 h first-response target (BR-DSP-14, B-31 approved D-31, ungated)", () => {
  it("every dispute opens Medium with a first response due 48 h after opening, while FF_DISPUTE_MEDIATION stays off", async () => {
    expect((await getFlags()).FF_DISPUTE_MEDIATION).toBe(false);
    const c = await openCase({ payment: "none" });
    const row = await db.dispute.findUniqueOrThrow({ where: { id: c.row.id } });
    expect(row.priority).toBe("medium");
    expect(row.firstResponseDue!.getTime() - row.createdAt.getTime()).toBeGreaterThanOrEqual(48 * 3_600_000 - 5_000);
    expect(row.firstResponseDue!.getTime() - row.createdAt.getTime()).toBeLessThanOrEqual(48 * 3_600_000 + 5_000);
    const d = adminDisputeSchema.parse(await json(await detail(w.staff.disputes.jar, c.id)));
    expect(d).toMatchObject({ priority: "medium", firstResponseDue: row.firstResponseDue!.toISOString() });
  });

  it("Disputes staff set Low / Medium / High (audited, staff timeline); same value is a no-op; readers 403; closed 409; 422 bad value", async () => {
    const c = await openCase({ payment: "none" });
    const r = await post(priorityRoute, "priority", w.staff.disputes.jar, c.id, { priority: "high" });
    expect(r.status).toBe(200);
    expect(adminDisputeSchema.parse(await json(r))).toMatchObject({ priority: "high" });
    expect((await post(priorityRoute, "priority", w.staff.super_admin.jar, c.id, { priority: "high" })).status).toBe(200);
    expect((await auditOf(c.row.id)).filter((a) => a === "dispute.priority_changed")).toHaveLength(1);
    const audit = await db.auditLog.findFirstOrThrow({ where: { entityId: c.row.id, action: "dispute.priority_changed" } });
    expect(audit).toMatchObject({ actorId: w.staff.disputes.id, before: { priority: "medium" }, after: { priority: "high" } });
    expect(await db.disputeEvent.count({ where: { disputeId: c.row.id, kind: "priority_changed", visibility: "staff" } })).toBe(1);
    expect((await post(priorityRoute, "priority", w.staff.disputes.jar, c.id, { priority: "low" })).status).toBe(200);
    expect((await db.dispute.findUniqueOrThrow({ where: { id: c.row.id } })).priority).toBe("low");
    for (const role of ["operations", "finance", "support", "moderator"] as const) {
      expect((await post(priorityRoute, "priority", w.staff[role].jar, c.id, { priority: "high" })).status, role).toBe(403);
    }
    expect((await post(priorityRoute, "priority", w.buyer.owner.jar, c.id, { priority: "high" })).status).toBe(403);
    expect((await post(priorityRoute, "priority", w.staff.disputes.jar, c.id, { priority: "urgent" })).status).toBe(422);
    await start(w.staff.disputes.jar, c.id);
    await resolve(w.staff.disputes.jar, c.id, rejected);
    await post(closeRoute, "close", w.staff.disputes.jar, c.id);
    const closed = await post(priorityRoute, "priority", w.staff.disputes.jar, c.id, { priority: "high" });
    expect(closed.status).toBe(409);
    expect((await json(closed)).error.details).toMatchObject({ reason: "invalid_state_transition", entity: "dispute" });
  });
});

describe("ADSP-13 proposals and cross-tenant reach", () => {
  it("ADSP-13 is 404 while FF_DISPUTE_MEDIATION is off", async () => {
    const c = await openCase({ payment: "none" });
    const res = await post(proposalsRoute, "proposals", w.staff.disputes.jar, c.id, { kind: "share", decision: "replacement", terms: "Ship two pallets" });
    expect(res.status).toBe(404);
  });

  it("a supplier dispute of another supplier's order is visible to staff (cross-tenant console) but not to that other supplier", async () => {
    const order = await makeOrder(w, "processing", { supplier: w.supplierB.id });
    const res = await call(openSupplier, `/api/v1/supplier/orders/${order.publicId}/disputes`, {
      jar: w.otherSupplier.jar,
      body: { category: "payment_issue", description: "Advance payment not received (fictional)." },
      params: { orderId: order.publicId },
    });
    expect(res.status).toBe(201);
    const id = partyDisputeSchema.parse(await json(res)).id;
    expect((await detail(w.staff.support.jar, id)).status).toBe(200);
    expect((await call(getBuyer, `/api/v1/buyer/disputes/${id}`, { jar: w.otherBuyer.jar, params: { disputeId: id } })).status).toBe(404);
  });
});
