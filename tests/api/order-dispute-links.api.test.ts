// T5-19 contract gap (WF-026, WF-050, WF-069): the parties could not find a dispute id for an order. ORD-06 and SORD-02
// now return `disputes` (the order's cases the caller may read, dispute-access) and the intake actions
// `reportProblem` / `reportIssue` say exactly when DSP-01 / DSP-02 would accept an intake (BR-DSP-03 keys, BR-DSP-04
// window, BR-IMP-02 view-as). AORD-02 `linkedDisputes` / `linkedTickets` list only what the caller may open. The
// dispute notices deep-link to the case (`?case=`).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminOrderSchema, buyerOrderSchema, partyDisputeSchema, supplierOrderSchema } from "@tenzen/shared";
import { GET as getBuyerOrder } from "../../apps/web/src/app/api/v1/buyer/orders/[orderId]/route";
import { GET as getSupplierOrder } from "../../apps/web/src/app/api/v1/supplier/orders/[orderId]/route";
import { GET as getAdminOrder } from "../../apps/web/src/app/api/v1/admin/orders/[orderId]/route";
import { POST as openBuyer } from "../../apps/web/src/app/api/v1/buyer/orders/[orderId]/disputes/route";
import { POST as startImp } from "../../apps/web/src/app/api/v1/admin/impersonation/route";
import { call, db, json, type Jar } from "./_helpers";
import { staffWith2fa } from "./_staff";
import { makeTicket } from "./_support";
import { withFlag } from "./_verification";
import { makeOrder, makePayment, makeWorld, noticesOf, token, type World } from "./_disputes";

let w: World;
beforeAll(async () => {
  w = await makeWorld();
}, 120_000);
afterAll(async () => db.$disconnect());

const body = { category: "damaged", description: "Twelve cartons arrived crushed and wet (fictional)." };
const buyerOrder = async (jar: Jar, id: string) => {
  const r = await call(getBuyerOrder, `/api/v1/buyer/orders/${id}`, { jar, params: { orderId: id } });
  expect(r.status).toBe(200);
  return buyerOrderSchema.parse(await json(r));
};
const supplierOrder = async (jar: Jar, id: string) => {
  const r = await call(getSupplierOrder, `/api/v1/supplier/orders/${id}`, { jar, params: { orderId: id } });
  expect(r.status).toBe(200);
  return supplierOrderSchema.parse(await json(r));
};
const adminOrder = async (jar: Jar, id: string) => {
  const r = await call(getAdminOrder, `/api/v1/admin/orders/${id}`, { jar, params: { orderId: id } });
  expect(r.status).toBe(200);
  return adminOrderSchema.parse(await json(r));
};

describe("ORD-06 / SORD-02 `disputes` and the intake actions (T5-19, BR-DSP-03/04)", () => {
  it("lists the order's cases to readers only, oldest first; empty for roles without a dispute key", async () => {
    const order = await makeOrder(w, "delivered");
    await makePayment(order.id, "pending_clearance");
    expect((await buyerOrder(w.buyer.owner.jar, order.publicId)).disputes).toEqual([]);
    const first = partyDisputeSchema.parse(
      await json(await call(openBuyer, `/api/v1/buyer/orders/${order.publicId}/disputes`, { jar: w.buyer.owner.jar, body, params: { orderId: order.publicId } })),
    );
    // BR-DSP-05 (FF_DISPUTE_WINDOW_EXTENDED on, B-11 / D-31): one open dispute per order.
    const refused = await call(openBuyer, `/api/v1/buyer/orders/${order.publicId}/disputes`, { jar: w.buyer.manager.jar, body, params: { orderId: order.publicId } });
    expect(refused.status).toBe(409);
    expect((await buyerOrder(w.buyer.owner.jar, order.publicId)).disputes).toEqual([{ id: first.id, status: "open" }]);
    // Several open cases on one order exist with the flag off (production until launch, CTO D7): listed oldest first.
    let second!: ReturnType<typeof partyDisputeSchema.parse>;
    await withFlag("FF_DISPUTE_WINDOW_EXTENDED", false, async () => {
      second = partyDisputeSchema.parse(
        await json(await call(openBuyer, `/api/v1/buyer/orders/${order.publicId}/disputes`, { jar: w.buyer.manager.jar, body, params: { orderId: order.publicId } })),
      );
    });
    const expected = [
      { id: first.id, status: "open" },
      { id: second.id, status: "open" },
    ];
    expect((await buyerOrder(w.buyer.owner.jar, order.publicId)).disputes).toEqual(expected);
    expect((await buyerOrder(w.buyer.manager.jar, order.publicId)).disputes).toEqual(expected);
    // Buyer viewers hold no dispute key (12 Buyer Viewer "—"): only the Disputed badge.
    const viewer = await buyerOrder(w.buyer.viewer.jar, order.publicId);
    expect(viewer.disputes).toEqual([]);
    expect(viewer.hasOpenDispute).toBe(true);
    // Supplier side reads with supplier.disputes.view (owner, manager, sales, logistics, finance), not the viewer.
    for (const role of ["owner", "manager", "sales", "logistics", "finance"] as const)
      expect((await supplierOrder(w.sup[role].jar, order.publicId)).disputes, role).toEqual(expected);
    expect((await supplierOrder(w.sup.viewer.jar, order.publicId)).disputes).toEqual([]);
  });

  it("reportProblem: buyer owner / manager from Accepted through Payment Cleared (BR-DSP-05, D-31; off: In Transit / Delivered only); viewer never", async () => {
    // Approved default FF_DISPUTE_WINDOW_EXTENDED (on outside production).
    for (const status of ["accepted", "processing", "in_transit", "delivered", "payment_cleared"] as const) {
      const o = await makeOrder(w, status);
      expect((await buyerOrder(w.buyer.owner.jar, o.publicId)).actions.reportProblem, status).toBe(true);
      expect((await buyerOrder(w.buyer.manager.jar, o.publicId)).actions.reportProblem, status).toBe(true);
      expect((await buyerOrder(w.buyer.viewer.jar, o.publicId)).actions.reportProblem, status).toBe(false);
    }
    for (const status of ["pending_supplier_acceptance", "completed", "cancelled"] as const) {
      const o = await makeOrder(w, status);
      expect((await buyerOrder(w.buyer.owner.jar, o.publicId)).actions.reportProblem, status).toBe(false);
    }
    // Production keeps the flag off until launch: the approved minimum BR-DSP-04.
    await withFlag("FF_DISPUTE_WINDOW_EXTENDED", false, async () => {
      for (const status of ["in_transit", "delivered"] as const) {
        const o = await makeOrder(w, status);
        expect((await buyerOrder(w.buyer.owner.jar, o.publicId)).actions.reportProblem, status).toBe(true);
        expect((await buyerOrder(w.buyer.manager.jar, o.publicId)).actions.reportProblem, status).toBe(true);
        expect((await buyerOrder(w.buyer.viewer.jar, o.publicId)).actions.reportProblem, status).toBe(false);
      }
      for (const status of ["accepted", "processing", "completed", "cancelled"] as const) {
        const o = await makeOrder(w, status);
        expect((await buyerOrder(w.buyer.owner.jar, o.publicId)).actions.reportProblem, status).toBe(false);
      }
    });
  });

  it("reportIssue: supplier owner / manager from Accepted through Payment Cleared (BR-DSP-17, B-104); other roles never", async () => {
    for (const status of ["accepted", "processing", "delivered"] as const) {
      const o = await makeOrder(w, status);
      expect((await supplierOrder(w.sup.owner.jar, o.publicId)).actions.reportIssue, status).toBe(true);
      expect((await supplierOrder(w.sup.manager.jar, o.publicId)).actions.reportIssue, status).toBe(true);
      for (const role of ["sales", "logistics", "finance", "viewer"] as const)
        expect((await supplierOrder(w.sup[role].jar, o.publicId)).actions.reportIssue, `${role} ${status}`).toBe(false);
    }
    for (const status of ["pending_supplier_acceptance", "completed", "cancelled", "rejected"] as const) {
      const o = await makeOrder(w, status);
      expect((await supplierOrder(w.sup.owner.jar, o.publicId)).actions.reportIssue, status).toBe(false);
    }
  });

  it("a view-as session reads the cases but is never offered an intake (BR-IMP-02)", async () => {
    const order = await makeOrder(w, "delivered");
    await makePayment(order.id, "pending_clearance");
    const opened = partyDisputeSchema.parse(
      await json(await call(openBuyer, `/api/v1/buyer/orders/${order.publicId}/disputes`, { jar: w.buyer.owner.jar, body, params: { orderId: order.publicId } })),
    );
    const viewer = await staffWith2fa(["support"], `odl-imp-${token().slice(0, 5)}`);
    const started = await call(startImp, "/api/v1/admin/impersonation", { jar: viewer.jar, body: { targetUserId: w.buyer.owner.id, reason: "Fictional order check" } });
    expect(started.status).toBe(201);
    const seen = await buyerOrder(viewer.jar, order.publicId);
    expect(seen.disputes).toEqual([{ id: opened.id, status: "open" }]);
    expect(seen.actions.reportProblem).toBe(false);
  });

  it("the dispute notices link to the case itself (`?case=`), not the intake", async () => {
    const order = await makeOrder(w, "delivered");
    await makePayment(order.id, "pending_clearance");
    const opened = partyDisputeSchema.parse(
      await json(await call(openBuyer, `/api/v1/buyer/orders/${order.publicId}/disputes`, { jar: w.buyer.owner.jar, body, params: { orderId: order.publicId } })),
    );
    const supplierNotices = await noticesOf(opened.id, w.sup.owner.id);
    expect(supplierNotices.length).toBeGreaterThan(0);
    for (const n of supplierNotices) expect(n.link).toBe(`/supplier/orders/${order.publicId}/dispute?case=${opened.id}`);
    const staffNotices = await noticesOf(opened.id, w.staff.disputes.id);
    for (const n of staffNotices) expect(n.link).toBe(`/admin/disputes/${opened.id}`);
  });
});

describe("AORD-02 linkedDisputes / linkedTickets (T5-19, WF-069)", () => {
  it("lists the order's disputes to admin.disputes.view holders and its tickets to staff who read them", async () => {
    const order = await makeOrder(w, "delivered");
    await makePayment(order.id, "pending_clearance");
    const opened = partyDisputeSchema.parse(
      await json(await call(openBuyer, `/api/v1/buyer/orders/${order.publicId}/disputes`, { jar: w.buyer.owner.jar, body, params: { orderId: order.publicId } })),
    );
    const orderTicket = await makeTicket({ requesterId: w.buyer.owner.id, companyKind: "buyer", buyerCompanyId: w.buyerA.id, category: "order", relatedOrderId: order.id });
    const verificationTicket = await makeTicket({ requesterId: w.buyer.owner.id, companyKind: "buyer", buyerCompanyId: w.buyerA.id, category: "verification", relatedOrderId: order.id });
    const both = [
      { id: orderTicket.publicId, status: "open" },
      { id: verificationTicket.publicId, status: "open" },
    ];
    for (const role of ["super_admin", "operations", "finance", "disputes", "support"] as const) {
      const d = await adminOrder(w.staff[role].jar, order.publicId);
      expect(d.linkedDisputes, role).toEqual([{ id: opened.id, status: "open" }]);
      expect(d.linkedTickets, role).toEqual(both);
    }
    // Verification and Moderator hold no admin.disputes.view; their ticket scope is one category (spec 12 `Y*`).
    const ver = await adminOrder(w.staff.verification.jar, order.publicId);
    expect(ver.linkedDisputes).toEqual([]);
    expect(ver.linkedTickets).toEqual([{ id: verificationTicket.publicId, status: "open" }]);
    const mod = await adminOrder(w.staff.moderator.jar, order.publicId);
    expect(mod.linkedDisputes).toEqual([]);
    expect(mod.linkedTickets).toEqual([]);
  });
});
