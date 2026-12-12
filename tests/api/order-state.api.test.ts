// T4-09 / ADR-010: the order state service against the real database (the HTTP routes land in T4-16 onwards, so the
// actions are called the way those routes will call them: inside one runTradeTransaction, with the caller's permission
// key). Covers ADR-010 "Tests the backend ships" for T4-09: illegal moves → 409, actor not on the machine row → 403
// (nothing written), stepping writes one audit row and one order_events row per step, confirm twice → 409 with one
// payment move, confirm from In Transit also delivers the shipment, release to another status → 409, P1 with
// FF_PAYMENT_INSTALMENTS off and on, accept → one `awaiting` payment and the D11 RFQ close on / off, parallel accept vs
// the CRON-04 row action and confirm vs the CRON-05 row action (one winner, one audit row), late accept with the job not
// run → 409 `effectiveStatus: cancelled`, force status, idempotent replays and the order notices (T4-11).
//
// Job races run in their own early-2001 window (deadlines and clocks there), so the global due-order lock never touches
// another file's rows; the other tests use dates relative to now.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { MachineFlags, OrderStatus, PaymentStatus, ShipmentStatus } from "@tenzen/shared";
import { toApiError, type ApiError } from "../../apps/web/src/server/http/errors";
import { runTradeTransaction, type TradeContext } from "../../apps/web/src/server/services/trade-state";
import {
  AUTO_CANCEL_REASON,
  acceptOrder,
  autoCancelLockedOrder,
  autoConfirmLockedOrder,
  cancelOrder,
  confirmDelivery,
  convertInquiryToDraft,
  createShipment,
  extendAcceptanceDeadline,
  forceOrderStatus,
  holdOrder,
  lockDueOrders,
  lockPayments,
  markReady,
  markShipmentDelivered,
  recordShipmentEvent,
  rejectOrder,
  releaseOrder,
  startProcessing,
  submitOrder,
  type OrderCaller,
} from "../../apps/web/src/server/services/order-state";
import { createUser, db, uniqueEmail } from "./_helpers";

afterAll(async () => db.$disconnect());

const OFF: MachineFlags = {};
const DAY = 86_400_000;
let buyerCompanyId: string;
let buyerOwner: string;
let buyerViewer: string;
let supplierId: string;
let supplierOwner: string;
let supplierSales: string;
let supplierLogistics: string;
let opsId: string;
let financeId: string;

beforeAll(async () => {
  const tag = randomUUID().slice(0, 8);
  buyerCompanyId = randomUUID();
  await db.buyerCompany.create({
    data: { id: buyerCompanyId, name: `Order State Buyer ${tag} GmbH (fictional)`, businessType: "importer", country: "DE", city: "Hamburg" },
  });
  buyerOwner = (await createUser({ email: uniqueEmail(`os-buyer-${tag}`) })).id;
  buyerViewer = (await createUser({ email: uniqueEmail(`os-bview-${tag}`) })).id;
  await db.membership.create({ data: { id: randomUUID(), userId: buyerOwner, companyKind: "buyer", buyerCompanyId, role: "owner" } });
  await db.membership.create({ data: { id: randomUUID(), userId: buyerViewer, companyKind: "buyer", buyerCompanyId, role: "viewer" } });
  supplierId = randomUUID();
  await db.supplierCompany.create({
    data: {
      id: supplierId,
      legalName: `Order State Supplier ${tag} Ltd (fictional)`,
      slug: `order-state-${tag}`,
      companyType: "manufacturer",
      status: "active",
      verificationLevel: "verified",
    },
  });
  supplierOwner = (await createUser({ email: uniqueEmail(`os-sup-${tag}`) })).id;
  supplierSales = (await createUser({ email: uniqueEmail(`os-sales-${tag}`) })).id;
  supplierLogistics = (await createUser({ email: uniqueEmail(`os-log-${tag}`) })).id;
  for (const [userId, role] of [
    [supplierOwner, "owner"],
    [supplierSales, "sales"],
    [supplierLogistics, "logistics"],
  ] as const) {
    await db.membership.create({ data: { id: randomUUID(), userId, companyKind: "supplier", supplierCompanyId: supplierId, role } });
  }
  opsId = (await createUser({ email: uniqueEmail(`os-ops-${tag}`), staffRoles: ["operations"] })).id;
  financeId = (await createUser({ email: uniqueEmail(`os-fin-${tag}`), staffRoles: ["finance"] })).id;
});

// ---- Callers (what the routes will pass: the permission key they checked) -------------------------------------------
const buyer = (by = "buyer.orders.place", userId = buyerOwner): OrderCaller => ({
  by,
  audit: { id: userId, role: "buyer:owner" },
  party: { kind: "buyer", userId, companyId: buyerCompanyId },
});
const supplier = (by: string, userId = supplierOwner): OrderCaller => ({
  by,
  audit: { id: userId, role: "supplier:owner" },
  party: { kind: "supplier", userId, companyId: supplierId },
});
const ops = (by: string, userId = opsId): OrderCaller => ({
  by,
  audit: { id: userId, role: "staff:operations" },
  party: { kind: "staff", userId, companyId: null },
});

// ---- Fixtures ---------------------------------------------------------------------------------------------------------
async function makeOrder(
  status: OrderStatus,
  over: { acceptanceDeadline?: Date | null; onHoldFromStatus?: OrderStatus; deliveredAt?: Date; autoConfirmDueAt?: Date; quotationId?: string; currency?: string } = {},
) {
  const at = new Date();
  return db.order.create({
    data: {
      id: randomUUID(),
      buyerCompanyId,
      supplierId,
      createdById: buyerOwner,
      quotationId: over.quotationId ?? null,
      status,
      subtotalMinor: 240_000n,
      shippingCostMinor: 10_000n,
      totalMinor: 250_000n,
      currency: over.currency ?? "USD",
      acceptanceDeadline:
        over.acceptanceDeadline !== undefined ? over.acceptanceDeadline : status === "draft" ? null : new Date(at.getTime() + 5 * DAY),
      submittedAt: status === "draft" ? null : at,
      onHoldFromStatus: status === "on_hold" ? (over.onHoldFromStatus ?? "processing") : null,
      onHoldAt: status === "on_hold" ? at : null,
      deliveredAt: over.deliveredAt ?? (status === "delivered" ? at : null),
      autoConfirmDueAt: over.autoConfirmDueAt ?? (status === "delivered" ? new Date(at.getTime() + 7 * DAY) : null),
      items: { create: { position: 0, name: "Jute shopping bags (fictional)", quantity: 2000, unit: "pcs", unitPriceMinor: 120n, lineTotalMinor: 240_000n } },
    },
  });
}
const makeShipment = (orderId: string, status: ShipmentStatus, trackingNumber: string | null = "TRK-1") =>
  db.shipment.create({ data: { id: randomUUID(), orderId, method: "sea_fcl", status, trackingNumber } });
const makePayment = (orderId: string, status: PaymentStatus) =>
  db.payment.create({ data: { id: randomUUID(), orderId, amountMinor: 250_000n, currency: "USD", status } });

const run = <T>(fn: (t: TradeContext) => Promise<T>, flags: MachineFlags = OFF, at?: Date) => runTradeTransaction(fn, { flags, at });
const failure = async (p: Promise<unknown>): Promise<ApiError> => {
  try {
    await p;
  } catch (e) {
    return toApiError(e);
  }
  throw new Error("expected the order transaction to fail");
};
const auditActions = async (entityId: string) =>
  (await db.auditLog.findMany({ where: { entityId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })).map((a) => a.action);
const events = (orderId: string) => db.orderEvent.findMany({ where: { orderId }, orderBy: [{ occurredAt: "asc" }, { id: "asc" }] });
const orderRow = (id: string) => db.order.findUniqueOrThrow({ where: { id } });
const paymentsOf = (orderId: string) => db.payment.findMany({ where: { orderId } });
const noticesOf = (type: string, orderPublicId: string) =>
  db.notification.findMany({ where: { type, data: { path: ["orderId"], equals: orderPublicId } }, select: { userId: true, link: true, title: true } });

// ---- Machine and actor enforcement -----------------------------------------------------------------------------------
describe("illegal moves → 409, wrong actor → 403, nothing written", () => {
  it("a move the machine does not list is 409 invalid_state_transition with details.entity", async () => {
    const o = await makeOrder("pending_supplier_acceptance");
    const err = await failure(run((t) => startProcessing(t, o.id, supplier("supplier.orders.update"))));
    expect(err.status).toBe(409);
    expect(err.details).toMatchObject({ reason: "invalid_state_transition", entity: "order", currentStatus: "pending_supplier_acceptance", attemptedAction: "start_processing" });
    expect(await auditActions(o.id)).toEqual([]);
    expect(await events(o.id)).toEqual([]);
  });

  it("D2: sales (supplier.orders.update) may mark ready but may not accept or ship; logistics may ship", async () => {
    const pending = await makeOrder("pending_supplier_acceptance");
    const e1 = await failure(run((t) => acceptOrder(t, pending.id, supplier("supplier.orders.update", supplierSales))));
    expect(e1.status).toBe(403);
    expect(e1.details?.reason).toBe("forbidden");
    expect((await orderRow(pending.id)).status).toBe("pending_supplier_acceptance");
    expect(await paymentsOf(pending.id)).toEqual([]);
    expect(await auditActions(pending.id)).toEqual([]);

    const processing = await makeOrder("processing");
    await run((t) => markReady(t, processing.id, supplier("supplier.orders.update", supplierSales)));
    expect((await orderRow(processing.id)).status).toBe("ready_for_shipment");

    const { shipment } = await run((t) => createShipment(t, processing.id, supplier("supplier.shipments.write", supplierLogistics), { method: "sea_fcl", trackingNumber: "MSKU1234567" }));
    const e2 = await failure(run((t) => recordShipmentEvent(t, shipment.id, supplier("supplier.orders.update", supplierSales), { status: "picked_up" })));
    expect(e2.status).toBe(403);
    expect((await db.shipment.findUniqueOrThrow({ where: { id: shipment.id } })).status).toBe("ready");
    expect((await orderRow(processing.id)).status).toBe("ready_for_shipment");
    await run((t) => recordShipmentEvent(t, shipment.id, supplier("supplier.shipments.write", supplierLogistics), { status: "picked_up" }));
    expect((await orderRow(processing.id)).status).toBe("shipped");
  });

  it("a buyer key cannot confirm for the supplier side and vice versa; a view-as session is 403 impersonation_read_only before any lock", async () => {
    const o = await makeOrder("in_transit");
    expect((await failure(run((t) => confirmDelivery(t, o.id, supplier("supplier.shipments.write"))))).status).toBe(403);
    const imp = { ...buyer("buyer.orders.confirm_delivery"), impersonation: { id: randomUUID() } };
    const err = await failure(run((t) => confirmDelivery(t, o.id, imp)));
    expect(err.status).toBe(403);
    expect(err.details?.reason).toBe("impersonation_read_only");
    expect((await orderRow(o.id)).status).toBe("in_transit");
    expect(await auditActions(o.id)).toEqual([]);
  });
});

// ---- Suspended supplier (BR-SUP-04; order-access assertSupplierOrderWriteAllowed, T4-10) ------------------------------
describe("suspended supplier writes (B-25 / B-90 off-behaviour and flag on)", () => {
  it("flags off: a suspended supplier still accepts; FF_SUSPENDED_SUPPLIER_ORDERS on: accept is 409 supplier_suspended, nothing written", async () => {
    await db.supplierCompany.update({ where: { id: supplierId }, data: { status: "suspended" } });
    try {
      const off = await makeOrder("pending_supplier_acceptance");
      await run((t) => acceptOrder(t, off.id, supplier("supplier.orders.decide")));
      expect((await orderRow(off.id)).status).toBe("accepted");
      const on = await makeOrder("pending_supplier_acceptance");
      const err = await failure(run((t) => acceptOrder(t, on.id, supplier("supplier.orders.decide")), { FF_SUSPENDED_SUPPLIER_ORDERS: true }));
      expect(err.status).toBe(409);
      expect(err.details?.reason).toBe("supplier_suspended");
      expect((await orderRow(on.id)).status).toBe("pending_supplier_acceptance");
      expect(await paymentsOf(on.id)).toEqual([]);
      // Ops writes are not supplier writes: unaffected.
      await run((t) => holdOrder(t, on.id, ops("admin.orders.hold"), { reason: "Supplier suspended" }), { FF_SUSPENDED_SUPPLIER_ORDERS: true });
    } finally {
      await db.supplierCompany.update({ where: { id: supplierId }, data: { status: "active" } });
    }
  });
});

// ---- Accept (SORD-03): payment record, D11, D12, idempotency ----------------------------------------------------------
describe("accept (D1, D11, D12, item 10)", () => {
  it("creates exactly one awaiting payment record for the order total; a replay is 409 and writes nothing more", async () => {
    const o = await makeOrder("pending_supplier_acceptance");
    const res = await run((t) => acceptOrder(t, o.id, supplier("supplier.orders.decide")));
    expect(res.order.status).toBe("accepted");
    expect(res.rfq).toBeNull();
    const [p] = await paymentsOf(o.id);
    expect(p).toMatchObject({ status: "awaiting", amountMinor: 250_000n, currency: "USD", createdReason: "order_accepted" });
    const row = await orderRow(o.id);
    expect(row.acceptedAt).not.toBeNull();
    expect(row.version).toBe(o.version + 1);
    const again = await failure(run((t) => acceptOrder(t, o.id, supplier("supplier.orders.decide"))));
    expect(again.status).toBe(409);
    expect(again.details?.reason).toBe("invalid_state_transition");
    expect(await paymentsOf(o.id)).toHaveLength(1);
    expect(await auditActions(o.id)).toEqual(["order.accepted"]);
    const pa = await db.auditLog.findMany({ where: { entityId: p!.id } });
    expect(pa.map((a) => [a.action, a.actorRole])).toEqual([["payment.created", "system"]]);
    expect(pa[0]!.metadata).toMatchObject({ orderId: o.publicId, triggeredBy: supplierOwner });
    const ev = await events(o.id);
    expect(ev.map((e) => [e.kind, e.fromStatus, e.toStatus, e.actorKind, e.actorCompanyId])).toEqual([
      ["status_changed", "pending_supplier_acceptance", "accepted", "supplier", supplierId],
    ]);
  });

  it("D12: a late accept (deadline passed, CRON-04 not run) is 409 effectiveStatus cancelled and writes nothing", async () => {
    const o = await makeOrder("pending_supplier_acceptance", { acceptanceDeadline: new Date(Date.now() - 60_000) });
    const err = await failure(run((t) => acceptOrder(t, o.id, supplier("supplier.orders.decide"))));
    expect(err.status).toBe(409);
    expect(err.details).toMatchObject({ reason: "invalid_state_transition", entity: "order", effectiveStatus: "cancelled", currentStatus: "pending_supplier_acceptance" });
    expect((await orderRow(o.id)).status).toBe("pending_supplier_acceptance");
    expect(await paymentsOf(o.id)).toEqual([]);
    expect(await auditActions(o.id)).toEqual([]);
    // Reject, cancel and hold are refused the same way; force status (staff rescue) is not.
    for (const p of [
      () => run((t) => rejectOrder(t, o.id, supplier("supplier.orders.decide"), { reason: "Capacity" })),
      () => run((t) => cancelOrder(t, o.id, buyer(), { reason: "Changed plans" })),
      () => run((t) => holdOrder(t, o.id, ops("admin.orders.hold"), { reason: "Check" })),
      () => run((t) => extendAcceptanceDeadline(t, o.id, ops("admin.orders.intervene"), { newDeadline: new Date(Date.now() + DAY), reason: "Supplier asked" })),
    ]) {
      expect((await failure(p())).details?.effectiveStatus).toBe("cancelled");
    }
    await run((t) => forceOrderStatus(t, o.id, ops("admin.orders.intervene"), { to: "accepted", reason: "Supplier confirmed by phone" }));
    const row = await orderRow(o.id);
    expect(row.status).toBe("accepted");
    expect(row.acceptedAt).not.toBeNull();
    expect(await paymentsOf(o.id)).toEqual([]); // force status has no payment side effect
    expect(await auditActions(o.id)).toEqual(["order.status_forced"]);
    const forced = await db.auditLog.findFirstOrThrow({ where: { entityId: o.id, action: "order.status_forced" } });
    expect(forced).toMatchObject({ before: { status: "pending_supplier_acceptance" }, after: { status: "accepted" }, metadata: { reason: "Supplier confirmed by phone" } });
    expect((await events(o.id)).map((e) => [e.kind, e.toStatus, e.note])).toEqual([["status_changed", "accepted", "Supplier confirmed by phone"]]);
  });

  it("D11: an RFQ order's RFQ stays awarded with FF_RFQ_CLOSE_RULES off and closes (system, triggeredBy) with it on", async () => {
    const make = async () => {
      const rfq = await db.rfq.create({
        data: { id: randomUUID(), buyerCompanyId, createdById: buyerOwner, title: "Canvas totes (fictional)", description: "38 x 42 cm", quantity: 2000, unit: "pcs", deadline: new Date(Date.now() + 10 * DAY), status: "awarded", publishedAt: new Date() },
      });
      const q = await db.quotation.create({
        data: { id: randomUUID(), supplierId, buyerCompanyId, rfqId: rfq.id, quantity: 2000, unit: "pcs", unitPriceMinor: 120n, freightMinor: 10_000n, totalMinor: 250_000n, currency: "USD", validUntil: new Date("2099-12-31"), status: "accepted", submittedAt: new Date() },
      });
      const o = await makeOrder("pending_supplier_acceptance", { quotationId: q.id });
      return { rfq, o };
    };
    const off = await make();
    expect((await run((t) => acceptOrder(t, off.o.id, supplier("supplier.orders.decide")))).rfq).toBe("unchanged");
    expect((await db.rfq.findUniqueOrThrow({ where: { id: off.rfq.id } })).status).toBe("awarded");
    expect(await auditActions(off.rfq.id)).toEqual([]);

    const on = await make();
    expect((await run((t) => acceptOrder(t, on.o.id, supplier("supplier.orders.decide")), { FF_RFQ_CLOSE_RULES: true })).rfq).toBe("closed");
    expect((await db.rfq.findUniqueOrThrow({ where: { id: on.rfq.id } })).status).toBe("closed");
    const closed = await db.auditLog.findFirstOrThrow({ where: { entityId: on.rfq.id } });
    expect(closed).toMatchObject({ action: "rfq.closed", actorRole: "system", metadata: { triggeredBy: supplierOwner, orderId: on.o.publicId } });
    expect(await paymentsOf(on.o.id)).toHaveLength(1);
  });
});

// ---- Shipments and stepping (D2, D4, S3, BR-ORD-13) ------------------------------------------------------------------
describe("shipments: entry state, one per order, stepping", () => {
  it("SSHP-02 creates the shipment in ready only at Ready for Shipment; a second one is 409 shipment_exists (FF_MULTI_SHIPMENT off)", async () => {
    const early = await makeOrder("processing");
    expect((await failure(run((t) => createShipment(t, early.id, supplier("supplier.shipments.write"), { method: "air" })))).status).toBe(409);
    const o = await makeOrder("ready_for_shipment");
    const { shipment } = await run((t) => createShipment(t, o.id, supplier("supplier.shipments.write"), { method: "air" }));
    const s = await db.shipment.findUniqueOrThrow({ where: { id: shipment.id }, include: { events: true } });
    expect(s).toMatchObject({ status: "ready", version: 1, trackingAddedAt: null });
    expect(s.events.map((e) => [e.status, e.source])).toEqual([["ready", "supplier"]]);
    expect(await auditActions(shipment.id)).toEqual(["shipment.created"]);
    expect((await events(o.id)).map((e) => e.kind)).toEqual(["shipment_created"]);
    expect((await orderRow(o.id)).status).toBe("ready_for_shipment");
    const dup = await failure(run((t) => createShipment(t, o.id, supplier("supplier.shipments.write"), { method: "air" })));
    expect(dup.details).toMatchObject({ reason: "shipment_exists", shipmentId: shipment.publicId });
    expect((await failure(run((t) => createShipment(t, o.id, supplier("supplier.orders.update"), { method: "air" })))).status).toBe(403);
  });

  it("BR-SHP-12 (FF_MULTI_SHIPMENT on): several shipments; the order follows the least advanced one; delivery is confirmed once", async () => {
    const ON: MachineFlags = { FF_MULTI_SHIPMENT: true };
    const o = await makeOrder("ready_for_shipment");
    const ship = supplier("supplier.shipments.write", supplierLogistics);
    const a = (await run((t) => createShipment(t, o.id, ship, { method: "sea_fcl" }), ON)).shipment;
    const b = (await run((t) => createShipment(t, o.id, ship, { method: "air" }), ON)).shipment;
    expect(await db.shipment.count({ where: { orderId: o.id } })).toBe(2);
    expect((await events(o.id)).filter((e) => e.kind === "shipment_created")).toHaveLength(2);
    // The first shipment picked up: the second is still Ready, so the order stays Ready for Shipment.
    const r1 = await run((t) => recordShipmentEvent(t, a.id, ship, { status: "picked_up" }), ON);
    expect(r1.orderSteps).toEqual([]);
    expect((await orderRow(o.id)).status).toBe("ready_for_shipment");
    // A booked shipment (no order counterpart) still holds the order at Ready for Shipment.
    await run((t) => recordShipmentEvent(t, b.id, ship, { status: "booked" }), ON);
    expect((await orderRow(o.id)).status).toBe("ready_for_shipment");
    // Both at least Picked Up → Shipped.
    const r2 = await run((t) => recordShipmentEvent(t, b.id, ship, { status: "picked_up" }), ON);
    expect(r2.orderSteps).toEqual(["shipped"]);
    // One delivered, the other departed: the order is Shipped (the least advanced), not Delivered.
    const r3 = await run((t) => recordShipmentEvent(t, a.id, ship, { status: "delivered" }), ON);
    expect(r3.orderSteps).toEqual([]);
    await run((t) => recordShipmentEvent(t, b.id, ship, { status: "departed" }), ON);
    expect((await orderRow(o.id)).status).toBe("shipped");
    const r4 = await run((t) => recordShipmentEvent(t, b.id, ship, { status: "in_transit" }), ON);
    expect(r4.orderSteps).toEqual(["in_transit"]);
    expect((await orderRow(o.id)).status).toBe("in_transit");
    expect(await auditActions(o.id)).toEqual(["order.shipped", "order.in_transit"]);
    // The buyer confirms once per order: from In Transit the remaining shipment is delivered with it.
    await makePayment(o.id, "awaiting");
    await run((t) => confirmDelivery(t, o.id, buyer("buyer.orders.confirm_delivery"), { condition: "good" }), ON);
    expect(await orderRow(o.id)).toMatchObject({ status: "delivered" });
    expect((await orderRow(o.id)).deliveryConfirmedAt).not.toBeNull();
    expect((await db.shipment.findMany({ where: { orderId: o.id } })).map((s) => s.status)).toEqual(["delivered", "delivered"]);
    expect((await failure(run((t) => confirmDelivery(t, o.id, buyer("buyer.orders.confirm_delivery")), ON))).status).toBe(409);
    expect((await events(o.id)).filter((e) => e.kind === "delivery_confirmed")).toHaveLength(1);
    // Ops Mark delivered (ASHP-05) on one of two shipments: the order stays In Transit until the other is delivered.
    const o2 = await makeOrder("in_transit");
    const c = await makeShipment(o2.id, "in_transit");
    const d = await makeShipment(o2.id, "arrived");
    const m1 = await run((t) => markShipmentDelivered(t, c.id, ops("admin.shipments.manage"), { evidenceFileIds: [randomUUID()], reason: "POD from the carrier" }), ON);
    expect(m1.orderSteps).toEqual([]);
    expect((await orderRow(o2.id)).status).toBe("in_transit");
    const m2 = await run((t) => markShipmentDelivered(t, d.id, ops("admin.shipments.manage"), { evidenceFileIds: [randomUUID()], reason: "POD from the carrier" }), ON);
    expect(m2.orderSteps).toEqual(["delivered"]);
  });

  it("S3: ready → delivered in one event steps the order through Shipped, In Transit, Delivered: three audit rows, three events, one buyer notice", async () => {
    const o = await makeOrder("ready_for_shipment");
    const s = await makeShipment(o.id, "ready");
    const res = await run((t) => recordShipmentEvent(t, s.id, supplier("supplier.shipments.write", supplierLogistics), { status: "delivered", location: "Hamburg" }));
    expect(res.orderSteps).toEqual(["shipped", "in_transit", "delivered"]);
    const row = await orderRow(o.id);
    expect(row.status).toBe("delivered");
    expect(row.deliveredAt).not.toBeNull();
    expect(row.autoConfirmDueAt!.getTime() - row.deliveredAt!.getTime()).toBe(7 * DAY);
    expect(row.shippedAt).not.toBeNull();
    expect(row.deliveryConfirmedAt).toBeNull();
    expect(await auditActions(o.id)).toEqual(["order.shipped", "order.in_transit", "order.delivered"]);
    const ev = await events(o.id);
    expect(ev.map((e) => [e.kind, e.fromStatus, e.toStatus])).toEqual([
      ["shipment_status", null, null],
      ["status_changed", "ready_for_shipment", "shipped"],
      ["status_changed", "shipped", "in_transit"],
      ["status_changed", "in_transit", "delivered"],
    ]);
    for (const e of ev) expect(e).toMatchObject({ actorKind: "supplier", actorId: supplierLogistics, shipmentId: s.id });
    const audits = await db.auditLog.findMany({ where: { entityId: o.id } });
    for (const a of audits) expect(a.metadata).toMatchObject({ shipmentId: s.publicId, shipmentStatus: "delivered" });
    expect(await auditActions(s.id)).toEqual(["shipment.delivered"]);
    const notices = await noticesOf("shipment.status", o.publicId);
    expect(notices.map((n) => n.link)).toEqual([`/buyer/shipments/${s.publicId}`, `/buyer/shipments/${s.publicId}`]); // owner + viewer
  });

  it("no order counterpart (booked) or same group leaves the order; same status is 409; Missing Tracking without a tracking number", async () => {
    const o = await makeOrder("ready_for_shipment");
    const s = await makeShipment(o.id, "ready", null);
    expect((await run((t) => recordShipmentEvent(t, s.id, supplier("supplier.shipments.write"), { status: "booked" }))).orderSteps).toEqual([]);
    expect((await orderRow(o.id)).status).toBe("ready_for_shipment");
    expect((await failure(run((t) => recordShipmentEvent(t, s.id, supplier("supplier.shipments.write"), { status: "booked" })))).status).toBe(409);
    await run((t) => recordShipmentEvent(t, s.id, supplier("supplier.shipments.write"), { status: "picked_up" }));
    expect((await db.shipment.findUniqueOrThrow({ where: { id: s.id } })).missingTracking).toBe(true);
    expect((await run((t) => recordShipmentEvent(t, s.id, supplier("supplier.shipments.write"), { status: "departed" }))).orderSteps).toEqual([]);
    expect((await orderRow(o.id)).status).toBe("shipped");
  });

  it("an order on hold refuses the whole shipment event (409) and nothing is written", async () => {
    const o = await makeOrder("on_hold", { onHoldFromStatus: "ready_for_shipment" });
    const s = await makeShipment(o.id, "ready");
    expect((await failure(run((t) => recordShipmentEvent(t, s.id, supplier("supplier.shipments.write"), { status: "picked_up" })))).status).toBe(409);
    expect((await db.shipment.findUniqueOrThrow({ where: { id: s.id } })).status).toBe("ready");
    expect(await auditActions(s.id)).toEqual([]);
  });

  it("ASHP-05 Ops mark delivered from ready steps the order with the Operations actor (sign-off 1) and needs evidence", async () => {
    const o = await makeOrder("ready_for_shipment");
    const s = await makeShipment(o.id, "ready");
    const ev = [randomUUID()];
    expect((await failure(run((t) => markShipmentDelivered(t, s.id, ops("admin.shipments.manage"), { evidenceFileIds: [], reason: "POD" })))).status).toBe(422);
    const res = await run((t) => markShipmentDelivered(t, s.id, ops("admin.shipments.manage"), { evidenceFileIds: ev, reason: "Signed POD from the carrier" }));
    expect(res.orderSteps).toEqual(["shipped", "in_transit", "delivered"]);
    expect((await db.shipment.findUniqueOrThrow({ where: { id: s.id } })).deliveryEvidenceFileIds).toEqual(ev);
    const se = await db.shipmentEvent.findMany({ where: { shipmentId: s.id } });
    expect(se.map((x) => [x.status, x.source, x.createdById])).toEqual([["delivered", "admin", opsId]]);
    for (const e of await events(o.id)) expect(e).toMatchObject({ actorKind: "staff", actorCompanyId: null });
  });
});

// ---- Confirm delivery (ORD-08, O1, D1, BR-PAY-03) and P1 -------------------------------------------------------------
describe("confirm delivery and the payment record", () => {
  it("from In Transit: order → Delivered (buyer), shipment → delivered (system), payment → pending_clearance +3 d; twice → 409, one payment move", async () => {
    const o = await makeOrder("in_transit");
    const s = await makeShipment(o.id, "out_for_delivery");
    const p = await makePayment(o.id, "awaiting");
    const at = new Date();
    await run((t) => confirmDelivery(t, o.id, buyer("buyer.orders.confirm_delivery"), { condition: "good" }), OFF, at);
    const row = await orderRow(o.id);
    expect(row).toMatchObject({ status: "delivered", autoConfirmed: false, deliveryCondition: "good" });
    expect(row.deliveryConfirmedAt!.getTime()).toBe(at.getTime());
    expect(row.clearanceEligibleAt!.getTime()).toBe(at.getTime() + 3 * DAY);
    expect(await auditActions(o.id)).toEqual(["order.delivered", "order.delivery_confirmed"]);
    const sh = await db.shipment.findUniqueOrThrow({ where: { id: s.id }, include: { events: true } });
    expect(sh.status).toBe("delivered");
    expect(sh.events.map((e) => [e.status, e.source, e.createdById])).toEqual([["delivered", "system", null]]);
    const shAudit = await db.auditLog.findFirstOrThrow({ where: { entityId: s.id } });
    expect(shAudit).toMatchObject({ action: "shipment.delivered", actorRole: "system", metadata: { triggeredBy: buyerOwner } });
    const pay = await db.payment.findUniqueOrThrow({ where: { id: p.id } });
    expect(pay.status).toBe("pending_clearance");
    expect(pay.clearanceEligibleAt!.getTime()).toBe(at.getTime() + 3 * DAY);
    expect((await events(o.id)).map((e) => e.kind)).toEqual(["status_changed", "shipment_status", "delivery_confirmed", "payment_status"]);

    const again = await failure(run((t) => confirmDelivery(t, o.id, buyer("buyer.orders.confirm_delivery"))));
    expect(again.status).toBe(409);
    expect(again.details).toMatchObject({ reason: "invalid_state_transition", attemptedAction: "confirm_delivery", deliveryConfirmedAt: at.toISOString() });
    expect(await auditActions(p.id)).toEqual(["payment.pending_clearance"]);
    // BR-NOT-08: supplier members and Finance.
    expect((await noticesOf("order.delivery_confirmed_supplier", o.publicId)).map((n) => n.link)).toEqual([
      `/supplier/orders/${o.publicId}`,
      `/supplier/orders/${o.publicId}`,
      `/supplier/orders/${o.publicId}`,
    ]);
    expect((await noticesOf("order.delivery_confirmed_finance", o.publicId)).map((n) => n.userId)).toContain(financeId);
  });

  it("from Delivered: no status change, only the guarded confirmation; not refused after the auto-confirm due date (D12)", async () => {
    const o = await makeOrder("delivered", { deliveredAt: new Date(Date.now() - 10 * DAY), autoConfirmDueAt: new Date(Date.now() - 3 * DAY) });
    await run((t) => confirmDelivery(t, o.id, buyer("buyer.orders.confirm_delivery")));
    expect(await auditActions(o.id)).toEqual(["order.delivery_confirmed"]);
    expect(await paymentsOf(o.id)).toMatchObject([{ status: "pending_clearance", createdReason: "order_accepted" }]); // forced past Accepted: created, then moved
  });

  it("P1: with FF_PAYMENT_INSTALMENTS on an awaiting record stays awaiting; a received one moves; off → awaiting moves", async () => {
    const PI = { FF_PAYMENT_INSTALMENTS: true };
    const a = await makeOrder("delivered");
    const pa = await makePayment(a.id, "awaiting");
    await run((t) => confirmDelivery(t, a.id, buyer("buyer.orders.confirm_delivery")), PI);
    expect((await db.payment.findUniqueOrThrow({ where: { id: pa.id } })).status).toBe("awaiting");
    expect(await auditActions(pa.id)).toEqual([]);
    expect((await orderRow(a.id)).deliveryConfirmedAt).not.toBeNull();

    // B-13 (approved D-31): "full amount Payment Received". PAY-03 records the received amount (default the payment
    // amount), so a received row carries it; a row received in part stays Received.
    const r = await makeOrder("delivered");
    const pr = await makePayment(r.id, "received");
    await db.payment.update({ where: { id: pr.id }, data: { receivedAmountMinor: pr.amountMinor, receivedAt: new Date() } });
    await run((t) => confirmDelivery(t, r.id, buyer("buyer.orders.confirm_delivery")), PI);
    expect((await db.payment.findUniqueOrThrow({ where: { id: pr.id } })).status).toBe("pending_clearance");

    const part = await makeOrder("delivered");
    const pp = await makePayment(part.id, "received");
    await db.payment.update({ where: { id: pp.id }, data: { receivedAmountMinor: 75_000n, receivedAt: new Date() } });
    await run((t) => confirmDelivery(t, part.id, buyer("buyer.orders.confirm_delivery")), PI);
    expect((await db.payment.findUniqueOrThrow({ where: { id: pp.id } })).status).toBe("received");

    const off = await makeOrder("delivered");
    const po = await makePayment(off.id, "awaiting");
    await run((t) => confirmDelivery(t, off.id, buyer("buyer.orders.confirm_delivery")));
    expect((await db.payment.findUniqueOrThrow({ where: { id: po.id } })).status).toBe("pending_clearance");
  });

  it("confirm from an earlier status is 409", async () => {
    const o = await makeOrder("shipped");
    const err = await failure(run((t) => confirmDelivery(t, o.id, buyer("buyer.orders.confirm_delivery"))));
    expect(err.details).toMatchObject({ reason: "invalid_state_transition", attemptedAction: "confirm_delivery" });
  });
});

// ---- B-88 / BR-ORD-35 (proposed): FF_HOLD_PAUSES_TIMERS refuses party writes on a held order with order_on_hold ----
describe("held order: party writes → 409, reason order_on_hold only with FF_HOLD_PAUSES_TIMERS on", () => {
  const ON: MachineFlags = { FF_HOLD_PAUSES_TIMERS: true };
  type Attempt = [string, (id: string, shipmentId: string) => (t: TradeContext) => Promise<unknown>];
  const attempts: Attempt[] = [
    ["start_processing", (id) => (t) => startProcessing(t, id, supplier("supplier.orders.update"))],
    ["mark_ready", (id) => (t) => markReady(t, id, supplier("supplier.orders.update"))],
    ["create_shipment", (id) => (t) => createShipment(t, id, supplier("supplier.shipments.write"), { method: "air" })],
    ["record_event", (_id, sid) => (t) => recordShipmentEvent(t, sid, supplier("supplier.shipments.write"), { status: "picked_up" })],
    ["cancel", (id) => (t) => cancelOrder(t, id, buyer(), { reason: "No longer needed" })],
    ["confirm_delivery", (id) => (t) => confirmDelivery(t, id, buyer("buyer.orders.confirm_delivery"))],
  ];

  for (const [action, call] of attempts) {
    it(`${action}: flag off → invalid_state_transition, flag on → order_on_hold; nothing written either way`, async () => {
      const o = await makeOrder("on_hold", { onHoldFromStatus: "ready_for_shipment" });
      const s = await makeShipment(o.id, "ready");
      const off = await failure(run(call(o.id, s.id), OFF));
      expect(off.status).toBe(409);
      expect(off.details?.reason).toBe("invalid_state_transition");
      const on = await failure(run(call(o.id, s.id), ON));
      expect(on.status).toBe(409);
      expect(on.details).toMatchObject({ reason: "order_on_hold", entity: "order", currentStatus: "on_hold", attemptedAction: action });
      expect(await orderRow(o.id)).toMatchObject({ status: "on_hold", version: o.version });
      expect((await db.shipment.findUniqueOrThrow({ where: { id: s.id } })).status).toBe("ready");
      expect(await db.shipment.count({ where: { orderId: o.id } })).toBe(1);
      expect(await auditActions(o.id)).toEqual([]);
      expect(await events(o.id)).toEqual([]);
    });
  }

  it("flag on: staff are not refused (release, force status); an order that is not held is unaffected", async () => {
    const held = await makeOrder("on_hold", { onHoldFromStatus: "processing" });
    await run((t) => releaseOrder(t, held.id, ops("admin.orders.hold"), { reason: "Checked" }), ON);
    expect((await orderRow(held.id)).status).toBe("processing");
    const forced = await makeOrder("on_hold", { onHoldFromStatus: "accepted" });
    await run((t) => forceOrderStatus(t, forced.id, ops("admin.orders.intervene"), { to: "processing", reason: "Ops fix" }), ON);
    expect((await orderRow(forced.id)).status).toBe("processing");
    const live = await makeOrder("processing");
    await run((t) => markReady(t, live.id, supplier("supplier.orders.update")), ON);
    expect((await orderRow(live.id)).status).toBe("ready_for_shipment");
  });
});

// ---- Hold / release (O5) ----------------------------------------------------------------------------------------------
describe("hold and release", () => {
  it("hold stores the prior status; release goes back to it; naming another target is 409", async () => {
    const o = await makeOrder("processing");
    await run((t) => holdOrder(t, o.id, ops("admin.orders.hold"), { reason: "Document check" }));
    expect(await orderRow(o.id)).toMatchObject({ status: "on_hold", onHoldFromStatus: "processing", onHoldReason: "Document check" });
    const wrong = await failure(run((t) => releaseOrder(t, o.id, ops("admin.orders.hold"), { reason: "Done", target: "accepted" })));
    expect(wrong.details).toMatchObject({ reason: "invalid_state_transition", attemptedAction: "release" });
    await run((t) => releaseOrder(t, o.id, ops("admin.orders.hold"), { reason: "Documents fine", target: "processing" }));
    expect(await orderRow(o.id)).toMatchObject({ status: "processing", onHoldFromStatus: null, onHoldAt: null, onHoldReason: null });
    expect(await auditActions(o.id)).toEqual(["order.on_hold", "order.released"]);
    expect((await events(o.id)).map((e) => [e.fromStatus, e.toStatus, e.note])).toEqual([
      ["processing", "on_hold", "Document check"],
      ["on_hold", "processing", "Documents fine"],
    ]);
  });

  it("force status to on_hold is refused (use hold); force from On Hold clears the hold columns", async () => {
    const o = await makeOrder("on_hold", { onHoldFromStatus: "accepted" });
    expect((await failure(run((t) => forceOrderStatus(t, o.id, ops("admin.orders.intervene"), { to: "on_hold", reason: "x" })))).status).toBe(409);
    expect((await failure(run((t) => forceOrderStatus(t, o.id, ops("admin.orders.hold"), { to: "processing", reason: "x" })))).status).toBe(403);
    await run((t) => forceOrderStatus(t, o.id, ops("admin.orders.intervene"), { to: "processing", reason: "Ops override" }));
    expect(await orderRow(o.id)).toMatchObject({ status: "processing", onHoldFromStatus: null, onHoldAt: null });
  });
});

// ---- Submit, reject, cancel, convert, notices ------------------------------------------------------------------------
describe("submit, reject, cancel and convert, with their notices (T4-11)", () => {
  it("submit: deadline +5 d, placed_by, stale version 409; BR-NOT-06 to both parties with order-page links", async () => {
    const o = await makeOrder("draft");
    expect((await failure(run((t) => submitOrder(t, o.id, buyer(), { version: o.version + 1 })))).details?.reason).toBe("stale_version");
    const at = new Date();
    await run((t) => submitOrder(t, o.id, buyer(), { version: o.version }), OFF, at);
    const row = await orderRow(o.id);
    expect(row).toMatchObject({ status: "pending_supplier_acceptance", placedByUserId: buyerOwner });
    expect(row.acceptanceDeadline!.getTime()).toBe(at.getTime() + 5 * DAY);
    const b = await noticesOf("order.submitted_buyer", o.publicId);
    expect(b.map((n) => n.link).sort()).toEqual([`/buyer/orders/${o.publicId}`, `/buyer/orders/${o.publicId}`]);
    const s = await noticesOf("order.submitted_supplier", o.publicId);
    expect(s.map((n) => n.userId).sort()).toEqual([supplierOwner, supplierSales, supplierLogistics].sort());
  });

  it("reject: reason stored and on the timeline; buyer, supplier and Operations told (BR-NOT-06)", async () => {
    const o = await makeOrder("pending_supplier_acceptance");
    await run((t) => rejectOrder(t, o.id, supplier("supplier.orders.decide"), { reason: "No capacity in March" }));
    expect(await orderRow(o.id)).toMatchObject({ status: "rejected", rejectReason: "No capacity in March", rejectedById: supplierOwner });
    expect((await noticesOf("order.rejected_staff", o.publicId)).map((n) => [n.userId, n.link])).toContainEqual([opsId, `/admin/orders/${o.publicId}`]);
    expect(await noticesOf("order.rejected_buyer", o.publicId)).toHaveLength(2);
  });

  it("BR-NOT-23 (FF_NOTIFY_ORDER_EVENTS): buyer cancel tells the supplier only with the flag on", async () => {
    const off = await makeOrder("pending_supplier_acceptance");
    await run((t) => cancelOrder(t, off.id, buyer(), { reason: "Ordered elsewhere" }));
    expect(await noticesOf("order.status_changed_supplier", off.publicId)).toEqual([]);
    expect(await noticesOf("order.status_changed_buyer", off.publicId)).toEqual([]);
    const on = await makeOrder("pending_supplier_acceptance");
    await run((t) => cancelOrder(t, on.id, buyer(), { reason: "Ordered elsewhere" }), { FF_NOTIFY_ORDER_EVENTS: true });
    expect(await noticesOf("order.status_changed_supplier", on.publicId)).toHaveLength(3);
    expect(await noticesOf("order.status_changed_buyer", on.publicId)).toEqual([]);
    expect(await orderRow(on.id)).toMatchObject({ status: "cancelled", cancelReason: "Ordered elsewhere", cancelledById: buyerOwner });
  });

  it("SINQ-08: convert moves the inquiry to converted_order, creates the Draft and tells the buyer; a second conversion is 409", async () => {
    const inq = await db.inquiry.create({ data: { id: randomUUID(), buyerCompanyId, supplierId, createdById: buyerOwner, status: "quoted" } });
    const draft = { currency: "USD" as const, lines: [{ productId: null, name: "Jute bags", quantity: 1000, unit: "pcs", unitPriceMinor: 150n }] };
    const order = await run((t) => convertInquiryToDraft(t, inq.id, supplier("supplier.inquiries.write"), draft));
    const row = await db.order.findUniqueOrThrow({ where: { id: order.id }, include: { items: true } });
    expect(row).toMatchObject({ status: "draft", inquiryId: inq.id, createdById: supplierOwner, totalMinor: 150_000n });
    expect(row.items).toHaveLength(1);
    expect((await db.inquiry.findUniqueOrThrow({ where: { id: inq.id } })).status).toBe("converted_order");
    expect(await auditActions(inq.id)).toEqual(["inquiry.converted_to_order"]);
    expect(await auditActions(order.id)).toEqual(["order.created"]);
    expect((await noticesOf("order.draft_created_buyer", order.publicId)).map((n) => n.link)).toEqual([`/buyer/orders/${order.publicId}`, `/buyer/orders/${order.publicId}`]);
    expect((await failure(run((t) => convertInquiryToDraft(t, inq.id, supplier("supplier.inquiries.write"), draft)))).status).toBe(409);
    expect((await failure(run((t) => convertInquiryToDraft(t, inq.id, supplier("supplier.orders.update"), draft)))).status).toBeGreaterThanOrEqual(403);
  });
});

// ---- Races with the job row actions (ADR-010 item 3) ------------------------------------------------------------------
describe("parallel user action vs the job (one winner, one audit row)", () => {
  // Early-2001 window: only this file's rows are due at these clocks.
  const deadline = new Date("2001-06-01T00:00:00.000Z");
  const beforeDeadline = new Date(deadline.getTime() - 1000);
  const afterDeadline = new Date(deadline.getTime() + 1000);

  const cronCancel = (id: string) =>
    run(async (t) => {
      let n = 0;
      for (const r of await lockDueOrders(t, "auto_cancel", { limit: 50 })) if (r.id === id && (await autoCancelLockedOrder(t, r))) n += 1;
      return n;
    }, OFF, afterDeadline);

  it("accept vs CRON-04: exactly one of accepted / cancelled, never both", async () => {
    for (let i = 0; i < 4; i += 1) {
      const o = await makeOrder("pending_supplier_acceptance", { acceptanceDeadline: deadline });
      const [acc, job] = await Promise.allSettled([run((t) => acceptOrder(t, o.id, supplier("supplier.orders.decide")), OFF, beforeDeadline), cronCancel(o.id)]);
      const status = (await orderRow(o.id)).status;
      const actions = (await auditActions(o.id)).filter((a) => a === "order.accepted" || a === "order.cancelled");
      expect(actions).toHaveLength(1);
      if (status === "accepted") {
        expect(acc.status).toBe("fulfilled");
        expect(job.status === "fulfilled" ? job.value : 0).toBe(0);
        expect(await paymentsOf(o.id)).toHaveLength(1);
      } else {
        expect(status).toBe("cancelled");
        expect(acc.status).toBe("rejected");
        expect(toApiError((acc as PromiseRejectedResult).reason).status).toBe(409);
        expect((await orderRow(o.id)).cancelReason).toBe(AUTO_CANCEL_REASON);
        expect(await paymentsOf(o.id)).toEqual([]);
      }
    }
  });

  it("CRON-04 row action: system actor, reason auto, both parties told; a re-run finds nothing", async () => {
    const o = await makeOrder("pending_supplier_acceptance", { acceptanceDeadline: deadline });
    expect(await cronCancel(o.id)).toBe(1);
    expect(await cronCancel(o.id)).toBe(0);
    const a = await db.auditLog.findFirstOrThrow({ where: { entityId: o.id, action: "order.cancelled" } });
    expect(a.actorRole).toBe("system");
    expect((await events(o.id)).map((e) => [e.kind, e.actorKind, e.actorId])).toEqual([["status_changed", "system", null]]);
    expect(await noticesOf("order.auto_cancelled_buyer", o.publicId)).toHaveLength(2);
    expect(await noticesOf("order.auto_cancelled_supplier", o.publicId)).toHaveLength(3);
  });

  it("confirm vs CRON-05: exactly one confirmation (buyer or auto) and one payment move", async () => {
    const due = new Date("2001-07-01T00:00:00.000Z");
    const later = new Date(due.getTime() + 1000);
    const cronConfirm = (id: string) =>
      run(async (t) => {
        const rows = (await lockDueOrders(t, "auto_confirm", { limit: 50 })).filter((r) => r.id === id);
        const pays = await lockPayments(t, (await t.tx.payment.findMany({ where: { orderId: { in: rows.map((r) => r.id) } }, select: { id: true } })).map((p) => p.id));
        let n = 0;
        for (const r of rows) if (await autoConfirmLockedOrder(t, r, pays.filter((p) => p.orderId === r.id))) n += 1;
        return n;
      }, OFF, later);
    for (let i = 0; i < 3; i += 1) {
      const o = await makeOrder("delivered", { deliveredAt: new Date(due.getTime() - 7 * DAY), autoConfirmDueAt: due });
      const p = await makePayment(o.id, "awaiting");
      await Promise.allSettled([run((t) => confirmDelivery(t, o.id, buyer("buyer.orders.confirm_delivery")), OFF, later), cronConfirm(o.id)]);
      const actions = (await auditActions(o.id)).filter((a) => a === "order.delivery_confirmed" || a === "order.auto_confirmed");
      expect(actions).toHaveLength(1);
      expect(await auditActions(p.id)).toEqual(["payment.pending_clearance"]);
      expect((await orderRow(o.id)).autoConfirmed).toBe(actions[0] === "order.auto_confirmed");
    }
    // An open dispute is never auto-confirmed (BR-DSP-02).
    const disputed = await makeOrder("delivered", { deliveredAt: new Date(due.getTime() - 7 * DAY), autoConfirmDueAt: due });
    await db.order.update({ where: { id: disputed.id }, data: { hasOpenDispute: true } });
    expect(await cronConfirm(disputed.id)).toBe(0);
  });
});

// ---- Extend deadline (AORD-05) ----------------------------------------------------------------------------------------
describe("extend the acceptance deadline", () => {
  it("non-status: audit, timeline entry, new deadline; must be later; only admin.orders.intervene", async () => {
    const o = await makeOrder("pending_supplier_acceptance");
    const next = new Date(o.acceptanceDeadline!.getTime() + 2 * DAY);
    expect((await failure(run((t) => extendAcceptanceDeadline(t, o.id, ops("admin.orders.hold"), { newDeadline: next, reason: "Asked" })))).status).toBe(403);
    expect((await failure(run((t) => extendAcceptanceDeadline(t, o.id, ops("admin.orders.intervene"), { newDeadline: new Date(Date.now() - 1000), reason: "Asked" })))).status).toBe(422);
    await run((t) => extendAcceptanceDeadline(t, o.id, ops("admin.orders.intervene"), { newDeadline: next, reason: "Supplier asked for two days" }));
    const row = await orderRow(o.id);
    expect(row).toMatchObject({ status: "pending_supplier_acceptance", deadlineExtendedById: opsId, deadlineExtendedReason: "Supplier asked for two days" });
    expect(row.acceptanceDeadline!.getTime()).toBe(next.getTime());
    expect(await auditActions(o.id)).toEqual(["order.deadline_extended"]);
    expect((await events(o.id)).map((e) => e.kind)).toEqual(["deadline_extended"]);
  });
});

describe("start processing (one more D2 row)", () => {
  it("accepted → processing by the supplier; the timeline keeps the note", async () => {
    const o = await makeOrder("accepted");
    await run((t) => startProcessing(t, o.id, supplier("supplier.orders.update", supplierSales), { note: "Cutting starts Monday" }));
    expect((await events(o.id)).map((e) => [e.toStatus, e.note])).toEqual([["processing", "Cutting starts Monday"]]);
    expect((await orderRow(o.id)).processingStartedAt).not.toBeNull();
  });
});

// ---- T4-43 fix loop (QA S3; security M4 L-1, L-3, L-4) ---------------------------------------------------------------
describe("T4-43: review fixes in the order state service", () => {
  it("QA S3: a buyer cancel whose status changed before the lock (accepted meanwhile) is 409 invalid_state_transition, never 403", async () => {
    const o = await makeOrder("accepted");
    const err = await failure(
      run((t) => cancelOrder(t, o.id, buyer(), { reason: "Plans changed", allowedFrom: ["draft", "pending_supplier_acceptance"] })),
    );
    expect(err.status).toBe(409);
    expect(err.details).toMatchObject({ reason: "invalid_state_transition", currentStatus: "accepted", attemptedAction: "cancel" });
    expect((await orderRow(o.id)).status).toBe("accepted");
    expect(await auditActions(o.id)).toEqual([]);
  });

  it("security L-1: with FF_NOTIFY_ORDER_EVENTS on, hold / release / force / extend notices carry no staff reason (neutral body)", async () => {
    const ON: MachineFlags = { FF_NOTIFY_ORDER_EVENTS: true };
    const secret = `KYC review, suspected fraud ${randomUUID().slice(0, 6)}`;
    const held = await makeOrder("processing");
    await run((t) => holdOrder(t, held.id, ops("admin.orders.hold"), { reason: secret }), ON);
    await run((t) => releaseOrder(t, held.id, ops("admin.orders.hold"), { reason: secret }), ON);
    await run((t) => forceOrderStatus(t, held.id, ops("admin.orders.intervene"), { to: "ready_for_shipment", reason: secret }), ON);
    const pending = await makeOrder("pending_supplier_acceptance");
    await run(
      (t) => extendAcceptanceDeadline(t, pending.id, ops("admin.orders.intervene"), { newDeadline: new Date(pending.acceptanceDeadline!.getTime() + DAY), reason: secret }),
      ON,
    );
    const rows = await db.notification.findMany({
      where: { type: { in: ["order.status_changed_buyer", "order.status_changed_supplier"] }, data: { path: ["orderId"], equals: held.publicId } },
      select: { title: true, body: true, type: true },
    });
    // Three changes × (buyer owner + viewer, supplier owner + sales + logistics).
    expect(rows.length).toBe(15);
    const ext = await db.notification.findMany({ where: { data: { path: ["orderId"], equals: pending.publicId } }, select: { title: true, body: true } });
    expect(ext.length).toBe(5);
    for (const n of [...rows, ...ext]) {
      expect(`${n.title} ${n.body}`).not.toContain(secret);
      expect(n.body).toBe("Tenzen Operations updated this order. Open it to see the current status.");
    }
    const mails = await db.emailOutbox.findMany({ where: { OR: [{ text: { contains: held.publicId } }, { text: { contains: pending.publicId } }] }, select: { text: true, html: true, subject: true } });
    for (const m of mails) expect(`${m.subject} ${m.text} ${m.html}`).not.toContain(secret);
    // The parties' own reasons still reach the other side (buyer cancel → supplier).
    const c = await makeOrder("pending_supplier_acceptance");
    await run((t) => cancelOrder(t, c.id, buyer(), { reason: "Ordered elsewhere" }), ON);
    const cancelled = await db.notification.findMany({ where: { type: "order.status_changed_supplier", data: { path: ["orderId"], equals: c.publicId } }, select: { body: true } });
    expect(cancelled.map((n) => n.body)).toEqual(Array(3).fill(expect.stringContaining("Ordered elsewhere")));
  });

  it("security L-3: force status to payment_cleared or completed is 409 in M4 (M5 Finance clearance); nothing written", async () => {
    for (const to of ["payment_cleared", "completed"] as const) {
      const o = await makeOrder("delivered");
      const err = await failure(run((t) => forceOrderStatus(t, o.id, ops("admin.orders.intervene"), { to, reason: "Skip clearance" })));
      expect(err.status).toBe(409);
      expect(err.details).toMatchObject({ reason: "invalid_state_transition", attemptedAction: "force_status" });
      expect((await orderRow(o.id)).status).toBe("delivered");
      expect(await auditActions(o.id)).toEqual([]);
    }
  });

  it("security L-4: force status that clashes with a unique index (a second cart Draft of the pair) is 409, not 500", async () => {
    const otherBuyer = randomUUID();
    await db.buyerCompany.create({ data: { id: otherBuyer, name: `Force Clash ${otherBuyer.slice(0, 6)} (fictional)`, businessType: "importer", country: "DE", city: "Bonn" } });
    const base = { buyerCompanyId: otherBuyer, supplierId, createdById: buyerOwner, subtotalMinor: 100n, shippingCostMinor: 0n, totalMinor: 100n, currency: "USD" };
    await db.order.create({ data: { id: randomUUID(), ...base, status: "draft" } });
    const cancelled = await db.order.create({ data: { id: randomUUID(), ...base, status: "cancelled", cancelledAt: new Date() } });
    const err = await failure(run((t) => forceOrderStatus(t, cancelled.id, ops("admin.orders.intervene"), { to: "draft", reason: "Reopen" })));
    expect(err.status).toBe(409);
    expect(err.details?.reason).toBe("invalid_state_transition");
    expect((await orderRow(cancelled.id)).status).toBe("cancelled");
    expect(await auditActions(cancelled.id)).toEqual([]);
  });
});
