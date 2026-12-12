// T5-10 party dispute endpoints against the real database: DSP-01 / DSP-02 intake (BR-DSP-03 keys, BR-DSP-04 window,
// BR-DSP-06 category, evidence attach rules, BR-PAY-04 dispute hold, BR-DSP-02 flag, several open disputes while B-11 is
// off), DSP-03 / DSP-04 case view (masking, internal notes and staff names hidden, cross-company 404), DSP-05 / DSP-06
// replies (BR-DSP-07, party resume only with FF_DISPUTE_PARTY_RESUME), DSP-07 / DSP-08 evidence, DSP-09 / DSP-10 appeal
// (404 while FF_DISPUTE_APPEAL is off; 7-day window with it on), impersonation read-only (BR-IMP-02) and BR-NOT-12 notices.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { partyDisputeSchema, disputeMessageResultSchema, disputeEvidenceResultSchema } from "@tenzen/shared";
import { POST as openBuyer } from "../../apps/web/src/app/api/v1/buyer/orders/[orderId]/disputes/route";
import { POST as openSupplier } from "../../apps/web/src/app/api/v1/supplier/orders/[orderId]/disputes/route";
import { GET as getBuyer } from "../../apps/web/src/app/api/v1/buyer/disputes/[disputeId]/route";
import { GET as getSupplier } from "../../apps/web/src/app/api/v1/supplier/disputes/[disputeId]/route";
import { POST as msgBuyer } from "../../apps/web/src/app/api/v1/buyer/disputes/[disputeId]/messages/route";
import { POST as msgSupplier } from "../../apps/web/src/app/api/v1/supplier/disputes/[disputeId]/messages/route";
import { POST as evBuyer } from "../../apps/web/src/app/api/v1/buyer/disputes/[disputeId]/evidence/route";
import { POST as evSupplier } from "../../apps/web/src/app/api/v1/supplier/disputes/[disputeId]/evidence/route";
import { POST as appealBuyer } from "../../apps/web/src/app/api/v1/buyer/disputes/[disputeId]/appeal/route";
import { POST as appealSupplier } from "../../apps/web/src/app/api/v1/supplier/disputes/[disputeId]/appeal/route";
import { POST as staffMsg } from "../../apps/web/src/app/api/v1/admin/disputes/[disputeId]/messages/route";
import { POST as startRoute } from "../../apps/web/src/app/api/v1/admin/disputes/[disputeId]/start-investigation/route";
import { POST as requestInfoRoute } from "../../apps/web/src/app/api/v1/admin/disputes/[disputeId]/request-info/route";
import { POST as resolveRoute } from "../../apps/web/src/app/api/v1/admin/disputes/[disputeId]/resolve/route";
import { POST as closeRoute } from "../../apps/web/src/app/api/v1/admin/disputes/[disputeId]/close/route";
import { POST as startImp } from "../../apps/web/src/app/api/v1/admin/impersonation/route";
import { call, db, json, type Jar } from "./_helpers";
import { withFlag } from "./_verification";
import { staffWith2fa } from "./_staff";
import { DAY, auditOf, disputeRow, evidenceUpload, makeOrder, makePayment, makeWorld, noticesOf, token, type World } from "./_disputes";

let w: World;
beforeAll(async () => {
  w = await makeWorld();
}, 120_000);
afterAll(async () => db.$disconnect());

const body = { category: "damaged", description: "Twelve cartons arrived crushed and wet (fictional)." };
const open = (side: "buyer" | "supplier", jar: Jar, orderId: string, b: unknown = body) =>
  call(side === "buyer" ? openBuyer : openSupplier, `/api/v1/${side}/orders/${orderId}/disputes`, { jar, body: b, params: { orderId } });
const get = (side: "buyer" | "supplier", jar: Jar, id: string) =>
  call(side === "buyer" ? getBuyer : getSupplier, `/api/v1/${side}/disputes/${id}`, { jar, params: { disputeId: id } });
const msg = (side: "buyer" | "supplier", jar: Jar, id: string, b: unknown) =>
  call(side === "buyer" ? msgBuyer : msgSupplier, `/api/v1/${side}/disputes/${id}/messages`, { jar, body: b, params: { disputeId: id } });
const ev = (side: "buyer" | "supplier", jar: Jar, id: string, b: unknown) =>
  call(side === "buyer" ? evBuyer : evSupplier, `/api/v1/${side}/disputes/${id}/evidence`, { jar, body: b, params: { disputeId: id } });
const appeal = (side: "buyer" | "supplier", jar: Jar, id: string) =>
  call(side === "buyer" ? appealBuyer : appealSupplier, `/api/v1/${side}/disputes/${id}/appeal`, { jar, body: { reason: "The decision ignored our photos (fictional)." }, params: { disputeId: id } });
const admin = (handler: typeof startRoute, path: string, jar: Jar, id: string, b: unknown = {}) =>
  call(handler, `/api/v1/admin/disputes/${id}/${path}`, { jar, body: b, params: { disputeId: id } });

/** Opens a buyer dispute on a fresh delivered order with a pending-clearance payment. */
async function openedByBuyer() {
  const order = await makeOrder(w, "delivered");
  const payment = await makePayment(order.id, "pending_clearance");
  const res = await open("buyer", w.buyer.owner.jar, order.publicId);
  expect(res.status).toBe(201);
  const d = partyDisputeSchema.parse(await json(res));
  return { order, payment, d, row: await disputeRow(d.id) };
}

describe("DSP-01 buyer intake", () => {
  it("opens on a delivered order: 201 PartyDispute, Disputed flag, dispute hold, audit, timeline, evidence, notices", async () => {
    const order = await makeOrder(w, "delivered");
    const payment = await makePayment(order.id, "pending_clearance");
    const up = await evidenceUpload(w.buyer.manager.id, { company: { kind: "buyer", id: w.buyerA.id } });
    const res = await open("buyer", w.buyer.manager.jar, order.publicId, { ...body, amountClaimedMinor: 250_000, evidenceUploadIds: [up.id], evidenceNote: "Photos at unloading" });
    expect(res.status).toBe(201);
    const d = partyDisputeSchema.parse(await json(res));
    expect(d).toMatchObject({ status: "open", category: "damaged", openedBy: { side: "buyer" }, masked: false, amountClaimed: { amountMinor: 250_000, currency: "USD" } });
    expect(d.order).toMatchObject({ id: order.publicId, hasOpenDispute: true, total: { amountMinor: 1_050_000 } });
    expect(d.evidence).toHaveLength(1);
    expect(d.evidence[0]).toMatchObject({ side: "buyer", note: "Photos at unloading", file: { uploadId: up.id } });
    expect(d.timeline.map((e) => e.kind)).toEqual(["status_changed"]);
    expect(d.actions).toEqual({ reply: true, addEvidence: true, appeal: false });

    const row = await disputeRow(d.id);
    // The opening event records the evidence filed with it (T5-13).
    const ev0 = await db.evidence.findFirstOrThrow({ where: { disputeId: row.id } });
    const opening = await db.disputeEvent.findFirstOrThrow({ where: { disputeId: row.id, kind: "status_changed", toStatus: "open" } });
    expect(opening.metadata).toMatchObject({ action: "open", orderId: order.publicId, evidenceIds: [ev0.id] });
    expect(row.openedByKind).toBe("buyer");
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).hasOpenDispute).toBe(true);
    expect(await db.payment.findUniqueOrThrow({ where: { id: payment.id } })).toMatchObject({ status: "on_hold", holdSource: "dispute", onHoldFromStatus: "pending_clearance" });
    expect(await auditOf(row.id)).toEqual(["dispute.opened"]);
    expect(await auditOf(payment.id)).toContain("payment.on_hold");
    expect(await db.fileObject.findUniqueOrThrow({ where: { id: up.id } })).toMatchObject({ status: "attached", attachedType: "Dispute", attachedId: row.id });
    // BR-NOT-12: supplier members with a dispute key and Disputes staff; the buyer viewer holds no dispute key.
    expect((await noticesOf(d.id, w.sup.sales.id)).length).toBeGreaterThan(0);
    expect((await noticesOf(d.id, w.staff.disputes.id)).length).toBeGreaterThan(0);
    expect(await noticesOf(d.id, w.buyer.viewer.id)).toHaveLength(0);
    expect(await noticesOf(d.id, w.sup.viewer.id)).toHaveLength(0);
  });

  it("BR-DSP-05 (FF_DISPUTE_WINDOW_EXTENDED, B-11, D-31): the buyer opens from Accepted through Payment Cleared; outside 409 invalid_state_transition; off: BR-DSP-04 In Transit / Delivered only", async () => {
    // Approved default (on outside production).
    for (const status of ["pending_supplier_acceptance", "completed", "cancelled"] as const) {
      const order = await makeOrder(w, status);
      const res = await open("buyer", w.buyer.owner.jar, order.publicId);
      expect(res.status, status).toBe(409);
      expect((await json(res)).error.details).toMatchObject({ reason: "invalid_state_transition", entity: "order", attemptedAction: "open_dispute" });
      expect(await db.dispute.count({ where: { orderId: order.id } })).toBe(0);
    }
    for (const status of ["accepted", "processing", "payment_cleared"] as const) {
      const order = await makeOrder(w, status);
      expect((await open("buyer", w.buyer.owner.jar, order.publicId)).status, status).toBe(201);
    }
    // Production keeps the flag off until launch: the approved minimum BR-DSP-04 (In Transit / Delivered).
    await withFlag("FF_DISPUTE_WINDOW_EXTENDED", false, async () => {
      for (const status of ["processing", "completed", "accepted"] as const) {
        const order = await makeOrder(w, status);
        const res = await open("buyer", w.buyer.owner.jar, order.publicId);
        expect(res.status, status).toBe(409);
        expect((await json(res)).error.details).toMatchObject({ reason: "invalid_state_transition", entity: "order", attemptedAction: "open_dispute" });
        expect(await db.dispute.count({ where: { orderId: order.id } })).toBe(0);
      }
      const inTransit = await makeOrder(w, "in_transit");
      expect((await open("buyer", w.buyer.owner.jar, inTransit.publicId)).status).toBe(201);
    });
  });

  it("BR-DSP-05 (B-11, D-31): a second open dispute on the same order is 409 already_exists; off (CTO D7): allowed", async () => {
    const { order } = await openedByBuyer();
    // Approved default (on outside production).
    const again = await open("buyer", w.buyer.owner.jar, order.publicId);
    expect(again.status).toBe(409);
    expect((await json(again)).error.details.reason).toBe("already_exists");
    expect(await db.dispute.count({ where: { orderId: order.id } })).toBe(1);
    // Production keeps the flag off until launch: several open disputes per order (CTO D7).
    await withFlag("FF_DISPUTE_WINDOW_EXTENDED", false, async () => {
      expect((await open("buyer", w.buyer.owner.jar, order.publicId)).status).toBe(201);
      expect(await db.dispute.count({ where: { orderId: order.id } })).toBe(2);
    });
  });

  it("B-105: a claimed amount above the order total is 422 exceeds_order_total on DSP-01 and DSP-02; nothing written; equal to the total opens", async () => {
    // makeOrder totals 1,050,000 minor units (see the 201 test above).
    for (const side of ["buyer", "supplier"] as const) {
      const order = await makeOrder(w, "delivered");
      const jar = side === "buyer" ? w.buyer.owner.jar : w.sup.owner.jar;
      const over = await open(side, jar, order.publicId, { ...body, amountClaimedMinor: 1_050_001 });
      expect(over.status, side).toBe(422);
      const err = (await json(over)).error;
      expect(err.details.reason, side).toBe("exceeds_order_total");
      expect(err.details.issues[0]).toMatchObject({ path: "amountClaimedMinor", code: "exceeds_order_total" });
      expect(await db.dispute.count({ where: { orderId: order.id } })).toBe(0);
      expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).hasOpenDispute).toBe(false);
      const equal = await open(side, jar, order.publicId, { ...body, amountClaimedMinor: 1_050_000 });
      expect(equal.status, side).toBe(201);
    }
  });

  it("roles and tenancy: buyer viewer 403, supplier member 403 (no buyer key), another buyer company 404, unknown order 404", async () => {
    const order = await makeOrder(w, "delivered");
    expect((await open("buyer", w.buyer.viewer.jar, order.publicId)).status).toBe(403);
    expect((await open("buyer", w.sup.owner.jar, order.publicId)).status).toBe(403);
    expect((await open("buyer", w.otherBuyer.jar, order.publicId)).status).toBe(404);
    expect((await open("buyer", w.buyer.owner.jar, "ORD-99999999")).status).toBe(404);
    expect((await open("buyer", w.buyer.owner.jar, "not-an-id")).status).toBe(404);
    expect(await db.dispute.count({ where: { orderId: order.id } })).toBe(0);
  });

  it("validation and evidence attach rules: bad category 422, someone else's upload 422, wrong purpose 422, attached upload 409", async () => {
    const order = await makeOrder(w, "delivered");
    expect((await open("buyer", w.buyer.owner.jar, order.publicId, { ...body, category: "other" })).status).toBe(422);
    expect((await open("buyer", w.buyer.owner.jar, order.publicId, { ...body, description: "short" })).status).toBe(422);
    const foreign = await evidenceUpload(w.buyer.manager.id);
    const r1 = await open("buyer", w.buyer.owner.jar, order.publicId, { ...body, evidenceUploadIds: [foreign.id] });
    expect(r1.status).toBe(422);
    expect((await json(r1)).error.details.issues[0]).toMatchObject({ path: "evidenceUploadIds.0", code: "invalid_upload" });
    const wrong = await evidenceUpload(w.buyer.owner.id, { purpose: "ticket_attachment" });
    expect((await open("buyer", w.buyer.owner.jar, order.publicId, { ...body, evidenceUploadIds: [wrong.id] })).status).toBe(422);
    const used = await evidenceUpload(w.buyer.owner.id, { status: "attached" });
    expect((await open("buyer", w.buyer.owner.jar, order.publicId, { ...body, evidenceUploadIds: [used.id] })).status).toBe(409);
    expect(await db.dispute.count({ where: { orderId: order.id } })).toBe(0);
  });

  it("an awaiting payment keeps its status and a Finance hold stays as it is (ADR-011 item 3)", async () => {
    const o1 = await makeOrder(w, "in_transit");
    const p1 = await makePayment(o1.id, "awaiting");
    expect((await open("buyer", w.buyer.owner.jar, o1.publicId)).status).toBe(201);
    expect((await db.payment.findUniqueOrThrow({ where: { id: p1.id } })).status).toBe("awaiting");
    const o2 = await makeOrder(w, "delivered");
    const p2 = await makePayment(o2.id, "on_hold", { holdSource: "finance", heldById: w.staff.finance.id });
    expect((await open("buyer", w.buyer.owner.jar, o2.publicId)).status).toBe(201);
    expect(await db.payment.findUniqueOrThrow({ where: { id: p2.id } })).toMatchObject({ status: "on_hold", holdSource: "finance" });
  });
});

describe("DSP-02 supplier intake", () => {
  it("owner and manager open from Accepted through Payment Cleared (BR-DSP-17, B-104); sales / logistics / finance 403; Pending / On Hold / terminal 409; Draft and other supplier 404", async () => {
    const processing = await makeOrder(w, "processing");
    const r = await open("supplier", w.sup.manager.jar, processing.publicId, { category: "payment_issue", description: "Deposit not received after 10 days (fictional)." });
    expect(r.status).toBe(201);
    const d = partyDisputeSchema.parse(await json(r));
    expect(d.openedBy.side).toBe("supplier");
    expect(await auditOf((await disputeRow(d.id)).id)).toEqual(["dispute.opened"]);
    // The buyer side is notified (owner and manager hold buyer.disputes.manage).
    expect((await noticesOf(d.id, w.buyer.owner.id)).length).toBeGreaterThan(0);

    // B-104 (approved D-31, no flag): the supplier window starts at Accepted, with FF_DISPUTE_WINDOW_EXTENDED on or off.
    for (const extended of [false, true]) {
      await withFlag("FF_DISPUTE_WINDOW_EXTENDED", extended, async () => {
        const pending = await makeOrder(w, "pending_supplier_acceptance");
        const refused = await open("supplier", w.sup.owner.jar, pending.publicId);
        expect(refused.status, `pending, extended ${extended}`).toBe(409);
        expect((await json(refused)).error.details).toMatchObject({ reason: "invalid_state_transition", entity: "order", attemptedAction: "open_dispute", currentStatus: "pending_supplier_acceptance" });
        expect(await db.dispute.count({ where: { orderId: pending.id } })).toBe(0);
        const accepted = await makeOrder(w, "accepted");
        expect((await open("supplier", w.sup.owner.jar, accepted.publicId)).status, `accepted, extended ${extended}`).toBe(201);
      });
    }
    for (const role of ["sales", "logistics", "finance", "viewer"] as const) {
      expect((await open("supplier", w.sup[role].jar, processing.publicId)).status, role).toBe(403);
    }
    // A Draft is the buyer's alone: the supplier can't read it (404), so it never reaches the window check.
    const draft = await makeOrder(w, "draft");
    expect((await open("supplier", w.sup.owner.jar, draft.publicId)).status).toBe(404);
    for (const status of ["completed", "cancelled", "rejected"] as const) {
      const o = await makeOrder(w, status);
      const res = await open("supplier", w.sup.owner.jar, o.publicId);
      expect(res.status, status).toBe(409);
      expect((await json(res)).error.details).toMatchObject({ entity: "order", attemptedAction: "open_dispute", currentStatus: status });
    }
    // BR-DSP-17: On Hold is outside Accepted … Payment Cleared, so it is refused too.
    const held = await makeOrder(w, "processing");
    await db.order.update({ where: { id: held.id }, data: { status: "on_hold", onHoldFromStatus: "processing", onHoldAt: new Date(), onHoldReason: "Inspection pending (fictional)" } });
    expect((await open("supplier", w.sup.owner.jar, held.publicId)).status).toBe(409);
    expect((await open("supplier", w.otherSupplier.jar, processing.publicId)).status).toBe(404);
    expect((await open("supplier", w.buyer.owner.jar, processing.publicId)).status).toBe(403);
  });
});

describe("DSP-03 / DSP-04 case view", () => {
  it("both parties read the case; masking per finance key; internal notes and staff names never reach parties", async () => {
    const { d } = await openedByBuyer();
    // Staff start, post an internal note and a message to both parties.
    expect((await admin(startRoute, "start-investigation", w.staff.disputes.jar, d.id, { note: "Checking the carrier report first" })).status).toBe(200);
    expect((await admin(staffMsg, "messages", w.staff.disputes.jar, d.id, { body: "Internal: carrier likely at fault", internal: true })).status).toBe(201);
    expect((await admin(staffMsg, "messages", w.staff.disputes.jar, d.id, { body: "Please share the bill of lading." })).status).toBe(201);

    for (const [side, m, masked] of [
      ["buyer", w.buyer.owner, false],
      ["buyer", w.buyer.manager, false],
      ["supplier", w.sup.sales, true],
      ["supplier", w.sup.logistics, true],
      ["supplier", w.sup.finance, false],
      ["supplier", w.sup.owner, false],
    ] as const) {
      const res = await get(side, m.jar, d.id);
      expect(res.status, `${side}`).toBe(200);
      const v = partyDisputeSchema.parse(await json(res));
      expect(v.masked).toBe(masked);
      if (masked) expect(v.amountClaimed).toBeNull();
      expect(v.messages.map((x) => x.body)).toEqual(["Please share the bill of lading."]);
      expect(v.messages[0]!.author).toMatchObject({ kind: "staff", name: "Tenzen" });
      expect(v.timeline.every((e) => e.visibility === "parties")).toBe(true);
      expect(v.timeline.some((e) => e.kind === "internal_note")).toBe(false);
      expect(JSON.stringify(v)).not.toContain("carrier likely at fault");
      expect(JSON.stringify(v)).not.toContain("Checking the carrier report");
      expect(JSON.stringify(v)).not.toContain(w.staff.disputes.email);
    }
    // Supplier finance reads but may not reply (no respond key).
    expect(partyDisputeSchema.parse(await json(await get("supplier", w.sup.finance.jar, d.id))).actions.reply).toBe(false);
  });

  it("buyer viewer 403, supplier viewer 403, other companies 404, wrong side 404, unknown id 404", async () => {
    const { d } = await openedByBuyer();
    expect((await get("buyer", w.buyer.viewer.jar, d.id)).status).toBe(403);
    expect((await get("supplier", w.sup.viewer.jar, d.id)).status).toBe(403);
    expect((await get("buyer", w.otherBuyer.jar, d.id)).status).toBe(404);
    expect((await get("supplier", w.otherSupplier.jar, d.id)).status).toBe(404);
    expect((await get("buyer", w.buyer.owner.jar, "DSP-99999999")).status).toBe(404);
    expect((await get("buyer", w.buyer.owner.jar, "ORD-1001")).status).toBe(404);
    // A staff session is not a party: 403 on the party route (no party key).
    expect((await get("buyer", w.staff.disputes.jar, d.id)).status).toBe(403);
  });
});

describe("DSP-05 / DSP-06 replies", () => {
  it("both sides post to the 3-way thread with attachments; audit, timeline and 'updated' notices; status unchanged while B-31 is off", async () => {
    const { d, row } = await openedByBuyer();
    const up = await evidenceUpload(w.sup.sales.id);
    const r1 = await msg("supplier", w.sup.sales.jar, d.id, { body: "Cartons left our warehouse intact; see the photo.", attachmentUploadIds: [up.id] });
    expect(r1.status).toBe(201);
    const m1 = disputeMessageResultSchema.parse(await json(r1));
    expect(m1).toMatchObject({ status: "open", message: { side: "supplier", internal: false, author: { kind: "supplier" }, attachments: [{ uploadId: up.id }] } });
    expect(await db.fileObject.findUniqueOrThrow({ where: { id: up.id } })).toMatchObject({ attachedType: "Message", attachedId: m1.message.id });
    const r2 = await msg("buyer", w.buyer.owner.jar, d.id, { body: "Our receiving report says otherwise." });
    expect(r2.status).toBe(201);
    expect(disputeMessageResultSchema.parse(await json(r2)).message.side).toBe("buyer");
    expect(await auditOf(row.id)).toEqual(["dispute.opened", "dispute.message_posted", "dispute.message_posted"]);
    expect(await db.disputeEvent.count({ where: { disputeId: row.id, kind: "message_posted" } })).toBe(2);
    expect((await noticesOf(d.id, w.buyer.manager.id)).some((n) => n.type === "dispute.updated_buyer")).toBe(true);
    // The other side reads both messages.
    const view = partyDisputeSchema.parse(await json(await get("buyer", w.buyer.owner.jar, d.id)));
    expect(view.messages.map((m) => m.side)).toEqual(["supplier", "buyer"]);
  });

  it("supplier finance and viewer 403; other company 404; closed dispute 409", async () => {
    const { d } = await openedByBuyer();
    expect((await msg("supplier", w.sup.finance.jar, d.id, { body: "x" })).status).toBe(403);
    expect((await msg("supplier", w.sup.viewer.jar, d.id, { body: "x" })).status).toBe(403);
    expect((await msg("buyer", w.buyer.viewer.jar, d.id, { body: "x" })).status).toBe(403);
    expect((await msg("supplier", w.otherSupplier.jar, d.id, { body: "x" })).status).toBe(404);
    expect((await msg("buyer", w.otherBuyer.jar, d.id, { body: "x" })).status).toBe(404);
    expect((await msg("buyer", w.buyer.owner.jar, d.id, { body: "" })).status).toBe(422);
    await admin(startRoute, "start-investigation", w.staff.disputes.jar, d.id);
    await admin(resolveRoute, "resolve", w.staff.disputes.jar, d.id, { decision: "claim_rejected", notes: "Damage after delivery (fictional)." });
    // Resolved still takes replies; closed does not.
    expect((await msg("buyer", w.buyer.owner.jar, d.id, { body: "Noted." })).status).toBe(201);
    await admin(closeRoute, "close", w.staff.disputes.jar, d.id);
    const res = await msg("buyer", w.buyer.owner.jar, d.id, { body: "One more thing" });
    expect(res.status).toBe(409);
    expect((await json(res)).error.details).toMatchObject({ reason: "invalid_state_transition", entity: "dispute", currentStatus: "closed" });
  });

  it("FF_DISPUTE_PARTY_RESUME (B-31, D-31): a reply from the named party moves Waiting for Information → Investigating (dispute.resumed); off: unchanged", async () => {
    const { d, row } = await openedByBuyer();
    await admin(startRoute, "start-investigation", w.staff.disputes.jar, d.id);
    expect((await admin(requestInfoRoute, "request-info", w.staff.disputes.jar, d.id, { from: "supplier", message: "Send the packing list please." })).status).toBe(200);
    // Production keeps the flag off until launch: Disputes staff move the status manually.
    await withFlag("FF_DISPUTE_PARTY_RESUME", false, async () => {
      await msg("supplier", w.sup.sales.jar, d.id, { body: "Attached shortly." });
      expect((await disputeRow(d.id)).status).toBe("waiting_info");
    });
    // Approved default (on outside production). The other party's reply does not resume.
    const b = await msg("buyer", w.buyer.owner.jar, d.id, { body: "Waiting on them too." });
    expect(disputeMessageResultSchema.parse(await json(b)).status).toBe("waiting_info");
    const s = await msg("supplier", w.sup.logistics.jar, d.id, { body: "Here is the packing list." });
    expect(disputeMessageResultSchema.parse(await json(s)).status).toBe("investigating");
    expect(await disputeRow(d.id)).toMatchObject({ status: "investigating", infoRequestedFrom: null, infoRequestedAt: null });
    expect(await auditOf(row.id)).toContain("dispute.resumed");
  });
});

describe("DSP-07 / DSP-08 evidence", () => {
  it("both sides add evidence rows (audit, timeline, notice); resolved → 409; roles and tenancy", async () => {
    const { d, row } = await openedByBuyer();
    const a = await evidenceUpload(w.sup.logistics.id);
    const b = await evidenceUpload(w.sup.logistics.id);
    const r = await ev("supplier", w.sup.logistics.jar, d.id, { uploadIds: [a.id, b.id], note: "Loading photos" });
    expect(r.status).toBe(201);
    const items = disputeEvidenceResultSchema.parse(await json(r)).items;
    expect(items.map((x) => x.side)).toEqual(["supplier", "supplier"]);
    expect(await auditOf(row.id)).toContain("dispute.evidence_added");
    expect(await db.disputeEvent.count({ where: { disputeId: row.id, kind: "evidence_added" } })).toBe(1);
    expect((await noticesOf(d.id, w.buyer.owner.id)).some((n) => n.type === "dispute.updated_buyer")).toBe(true);
    const c = await evidenceUpload(w.buyer.owner.id);
    expect((await ev("buyer", w.buyer.owner.jar, d.id, { uploadIds: [c.id] })).status).toBe(201);
    const view = partyDisputeSchema.parse(await json(await get("buyer", w.buyer.owner.jar, d.id)));
    expect(view.evidence.map((x) => x.side).sort()).toEqual(["buyer", "supplier", "supplier"]);

    const x = await evidenceUpload(w.sup.finance.id);
    expect((await ev("supplier", w.sup.finance.jar, d.id, { uploadIds: [x.id] })).status).toBe(403);
    const y = await evidenceUpload(w.otherSupplier.id);
    expect((await ev("supplier", w.otherSupplier.jar, d.id, { uploadIds: [y.id] })).status).toBe(404);
    expect((await ev("buyer", w.buyer.owner.jar, d.id, { uploadIds: [] })).status).toBe(422);
    // Re-using an attached upload is 409.
    expect((await ev("buyer", w.buyer.owner.jar, d.id, { uploadIds: [c.id] })).status).toBe(409);

    await admin(startRoute, "start-investigation", w.staff.disputes.jar, d.id);
    await admin(resolveRoute, "resolve", w.staff.disputes.jar, d.id, { decision: "replacement", notes: "Supplier ships replacements (fictional)." });
    const late = await evidenceUpload(w.buyer.owner.id);
    const res = await ev("buyer", w.buyer.owner.jar, d.id, { uploadIds: [late.id] });
    expect(res.status).toBe(409);
    expect((await json(res)).error.details).toMatchObject({ reason: "invalid_state_transition", currentStatus: "resolved", attemptedAction: "add_evidence" });
  });
});

describe("DSP-09 / DSP-10 appeal (FF_DISPUTE_APPEAL, B-31)", () => {
  it("404 while the flag is off (production keeps it off until launch, D-31)", async () => {
    const { d } = await openedByBuyer();
    await withFlag("FF_DISPUTE_APPEAL", false, async () => {
      expect((await appeal("buyer", w.buyer.owner.jar, d.id)).status).toBe(404);
      expect((await appeal("supplier", w.sup.sales.jar, d.id)).status).toBe(404);
    });
  });

  it("flag on: within 7 days of resolved_at → Investigating and the dispute hold returns; later → 409", async () => {
    const { d, payment, order } = await openedByBuyer();
    await admin(startRoute, "start-investigation", w.staff.disputes.jar, d.id);
    await admin(resolveRoute, "resolve", w.staff.disputes.jar, d.id, { decision: "claim_rejected", notes: "Not supported (fictional)." });
    expect((await db.payment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe("pending_clearance");
    await withFlag("FF_DISPUTE_APPEAL", true, async () => {
      const view = partyDisputeSchema.parse(await json(await get("supplier", w.sup.sales.jar, d.id)));
      expect(view.actions.appeal).toBe(true);
      expect(view.appealUntil).toBeTruthy();
      const updatedCount = async (userId: string) => (await noticesOf(d.id, userId)).filter((n) => n.type.startsWith("dispute.updated_")).length;
      const before = { buyer: await updatedCount(w.buyer.owner.id), supplier: await updatedCount(w.sup.sales.id), staff: await updatedCount(w.staff.disputes.id) };
      const res = await appeal("supplier", w.sup.sales.jar, d.id);
      expect(res.status).toBe(200);
      expect(partyDisputeSchema.parse(await json(res)).status).toBe("investigating");
      // The decision stays on the row until a new resolve (T5-13); only the status time clears.
      expect(await disputeRow(d.id)).toMatchObject({ status: "investigating", decision: "claim_rejected", resolutionNotes: "Not supported (fictional).", decidedById: w.staff.disputes.id, resolvedAt: null });
      // Notices: the other party (buyer) and Disputes staff; the appellant's side (supplier) hears nothing.
      expect(await updatedCount(w.buyer.owner.id)).toBe(before.buyer + 1);
      expect(await updatedCount(w.staff.disputes.id)).toBe(before.staff + 1);
      expect(await updatedCount(w.sup.sales.id)).toBe(before.supplier);
      expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).hasOpenDispute).toBe(true);
      expect(await db.payment.findUniqueOrThrow({ where: { id: payment.id } })).toMatchObject({ status: "on_hold", holdSource: "dispute" });
      expect(await auditOf((await disputeRow(d.id)).id)).toContain("dispute.appealed");

      const other = await openedByBuyer();
      await admin(startRoute, "start-investigation", w.staff.disputes.jar, other.d.id);
      await admin(resolveRoute, "resolve", w.staff.disputes.jar, other.d.id, { decision: "claim_rejected", notes: "Not supported (fictional)." });
      await db.dispute.update({ where: { id: other.row.id }, data: { resolvedAt: new Date(Date.now() - 8 * DAY) } });
      const late = await appeal("buyer", w.buyer.owner.jar, other.d.id);
      expect(late.status).toBe(409);
      expect((await appeal("buyer", w.buyer.viewer.jar, other.d.id)).status).toBe(403);
    });
  });
});

describe("impersonation is read-only (BR-IMP-02, ADR-011 item 10)", () => {
  it("Support viewing as the buyer owner: every dispute write is 403 + impersonation.write_refused, nothing written", async () => {
    const { d } = await openedByBuyer();
    const order = await makeOrder(w, "delivered");
    const viewer = await staffWith2fa(["support"], `dsp-imp-${token().slice(0, 5)}`);
    const started = await call(startImp, "/api/v1/admin/impersonation", { jar: viewer.jar, body: { targetUserId: w.buyer.owner.id, reason: "Fictional dispute check" } });
    expect(started.status).toBe(201);
    const impId = (await db.impersonationSession.findFirstOrThrow({ where: { staffId: viewer.id, endedAt: null } })).id;
    // DSP-03/04 read path (T5-13): the buyer case view is keyed on `buyer.disputes.manage`, the buyer side's only dispute
    // key, so the view-as overlay reads it (IMPERSONATION_READ_KEYS) with every action off.
    const read = await get("buyer", viewer.jar, d.id);
    expect(read.status).toBe(200);
    expect(partyDisputeSchema.parse(await json(read))).toMatchObject({ id: d.id, actions: { reply: false, addEvidence: false, appeal: false } });
    // Ownership still holds: another buyer company's dispute is 404 to the overlay.
    const foreignOrder = await makeOrder(w, "delivered", { buyer: w.buyerB.id });
    const foreignRes = await open("buyer", w.otherBuyer.jar, foreignOrder.publicId);
    expect(foreignRes.status).toBe(201);
    const foreign = partyDisputeSchema.parse(await json(foreignRes));
    expect((await get("buyer", viewer.jar, foreign.id)).status).toBe(404);
    for (const res of [
      await open("buyer", viewer.jar, order.publicId),
      await msg("buyer", viewer.jar, d.id, { body: "Should be refused" }),
      await ev("buyer", viewer.jar, d.id, { uploadIds: [(await evidenceUpload(w.buyer.owner.id)).id] }),
    ]) {
      expect(res.status).toBe(403);
      expect((await json(res)).error.details.reason).toBe("impersonation_read_only");
    }
    expect(await db.auditLog.count({ where: { entityId: impId, action: "impersonation.write_refused" } })).toBe(3);
    expect(await db.dispute.count({ where: { orderId: order.id } })).toBe(0);
  });

  it("D13: Support viewing as the supplier Finance member reads the case (supplier.disputes.view) with amounts masked", async () => {
    const { d } = await openedByBuyer();
    const viewer = await staffWith2fa(["support"], `dsp-imp2-${token().slice(0, 5)}`);
    expect((await call(startImp, "/api/v1/admin/impersonation", { jar: viewer.jar, body: { targetUserId: w.sup.finance.id, reason: "Fictional dispute check" } })).status).toBe(201);
    const res = await get("supplier", viewer.jar, d.id);
    expect(res.status).toBe(200);
    const v = partyDisputeSchema.parse(await json(res));
    expect(v).toMatchObject({ masked: true, amountClaimed: null, actions: { reply: false, addEvidence: false, appeal: false } });
    // The supplier Finance member itself sees the amounts.
    expect(partyDisputeSchema.parse(await json(await get("supplier", w.sup.finance.jar, d.id))).masked).toBe(false);
  });
});
