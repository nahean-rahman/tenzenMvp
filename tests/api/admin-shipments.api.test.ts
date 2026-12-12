// T4-21 ASHP-01…07 (WF-070 / WF-098; BR-ORD-15, BR-SHP-02/08/09, BR-NOT-07/22, CTO D2 / D3 / D4, ADR-010 sign-off 1 and
// 3). Real route handlers against the real database; responses parsed with the shared contract schemas (strict).
// Rows use dates relative to now; list assertions are scoped to this file's buyer company (`buyerId`).
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  adminShipmentPageSchema,
  roleGrants,
  orderNoteResultSchema,
  reminderResultSchema,
  shipmentEventResultSchema,
  shipmentExceptionSchema,
  shipmentSchema,
  type OrderStatus,
  type ShipmentStatus,
  type StaffRole,
} from "@tenzen/shared";
import { GET as listRoute } from "../../apps/web/src/app/api/v1/admin/shipments/route";
import { GET as detailRoute } from "../../apps/web/src/app/api/v1/admin/shipments/[shipmentId]/route";
import { POST as nudgeRoute } from "../../apps/web/src/app/api/v1/admin/shipments/[shipmentId]/nudge/route";
import { POST as noteRoute } from "../../apps/web/src/app/api/v1/admin/shipments/[shipmentId]/notes/route";
import { POST as deliverRoute } from "../../apps/web/src/app/api/v1/admin/shipments/[shipmentId]/mark-delivered/route";
import { POST as openExcRoute } from "../../apps/web/src/app/api/v1/admin/shipments/[shipmentId]/exceptions/route";
import { PATCH as updateExcRoute } from "../../apps/web/src/app/api/v1/admin/shipments/[shipmentId]/exceptions/[exceptionId]/route";
import { GET as contentRoute } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/content/route";
import { resetFlagCache } from "../../apps/web/src/server/flags";
import { isoWeekOf } from "../../apps/web/src/server/services/admin-shipments";
import { call, db, json, type Jar } from "./_helpers";
import { buyerMemberOf, makeBuyerCompany } from "./_buyer";
import { supplier as makeSupplier } from "./_catalog";
import { memberOf } from "./_supplier";
import { auditActions, staffWith2fa } from "./_staff";
import { withFlag } from "./_verification";

afterEach(() => resetFlagCache());
afterAll(async () => db.$disconnect());

const DAY = 86_400_000;
const ROLES: StaffRole[] = ["super_admin", "verification", "moderator", "operations", "finance", "disputes", "support"];
type Staff = Awaited<ReturnType<typeof staffWith2fa>>;
const staff: Partial<Record<StaffRole, Staff>> = {};
const S = (r: StaffRole) => staff[r]!;
let buyerCo: { id: string; publicId: string };
let buyer: Awaited<ReturnType<typeof buyerMemberOf>>;
let viewer: Awaited<ReturnType<typeof buyerMemberOf>>;
let sup: { id: string; publicId: string };
let supOwner: Awaited<ReturnType<typeof memberOf>>;

beforeAll(async () => {
  for (const r of ROLES) staff[r] = await staffWith2fa([r], `ashp-${r}`);
  const tag = randomUUID().slice(0, 6);
  buyerCo = await makeBuyerCompany(`ashp-${tag}`);
  buyer = await buyerMemberOf(buyerCo.id, "owner", `ashp-o-${tag}`);
  viewer = await buyerMemberOf(buyerCo.id, "viewer", `ashp-v-${tag}`);
  sup = await makeSupplier({ legalName: `ASHP Supplier ${tag} Ltd (fictional)` });
  supOwner = await memberOf(sup.id, "owner", `ashp-s-${tag}`);
}, 120_000);

// ---- fixtures -----------------------------------------------------------------------------------------------------
async function makeOrder(status: OrderStatus, o: { onHoldFromStatus?: OrderStatus; deliveryConfirmedAt?: Date } = {}) {
  const at = new Date();
  const delivered = status === "delivered";
  return db.order.create({
    data: {
      id: randomUUID(),
      buyerCompanyId: buyerCo.id,
      supplierId: sup.id,
      createdById: buyer.id,
      placedByUserId: buyer.id,
      status,
      subtotalMinor: 100_000n,
      totalMinor: 100_000n,
      currency: "USD",
      submittedAt: at,
      acceptanceDeadline: new Date(at.getTime() + 5 * DAY),
      acceptedAt: at,
      onHoldFromStatus: status === "on_hold" ? (o.onHoldFromStatus ?? "ready_for_shipment") : null,
      onHoldAt: status === "on_hold" ? at : null,
      deliveredAt: delivered ? at : null,
      autoConfirmDueAt: delivered ? new Date(at.getTime() + 7 * DAY) : null,
      deliveryConfirmedAt: o.deliveryConfirmedAt ?? null,
      items: { create: { position: 0, name: "Cotton towels (fictional)", quantity: 1000, unit: "pcs", unitPriceMinor: 100n, lineTotalMinor: 100_000n } },
    },
  });
}
async function withShipment(orderStatus: OrderStatus, status: ShipmentStatus, o: { tracking?: string | null; delayed?: boolean; delayReason?: string | null; onHoldFromStatus?: OrderStatus; confirmed?: boolean } = {}) {
  const order = await makeOrder(orderStatus, { onHoldFromStatus: o.onHoldFromStatus, deliveryConfirmedAt: o.confirmed ? new Date() : undefined });
  const shipment = await db.shipment.create({
    data: {
      id: randomUUID(),
      orderId: order.id,
      method: "sea_fcl",
      status,
      trackingNumber: o.tracking === undefined ? "MSKU7654321" : o.tracking,
      delayed: o.delayed ?? false,
      delayedAt: o.delayed ? new Date() : null,
      delayReason: o.delayed ? (o.delayReason === undefined ? "vessel_delay" : o.delayReason) : null,
      deliveredAt: status === "delivered" ? new Date() : null,
    },
  });
  await db.shipmentEvent.create({ data: { shipmentId: shipment.id, status, occurredAt: new Date(), source: "supplier", createdById: supOwner.id } });
  return { order, shipment };
}
async function evidence(ownerId: string, purpose = "delivery_evidence") {
  const id = randomUUID();
  return db.fileObject.create({
    data: {
      id,
      storageKey: `private/${purpose}/${id}.pdf`,
      driver: "local",
      visibility: "private",
      mime: "application/pdf",
      sizeBytes: 2048,
      sha256: id.replace(/-/g, "").padEnd(64, "0"),
      originalName: "proof-of-delivery.pdf",
      purpose,
      status: "ready",
      ownerId,
    },
  });
}

const p = (shipmentId: string, extra: Record<string, string> = {}) => ({ shipmentId, ...extra });
const post = (h: typeof nudgeRoute, jar: Jar, path: string, params: Record<string, string>, body?: unknown, headers: Record<string, string> = {}) =>
  call(h, path, { jar, method: "POST", params, body: body ?? {}, headers });
const detail = (jar: Jar, id: string) => call(detailRoute, `/api/v1/admin/shipments/${id}`, { jar, params: p(id) });
const list = (jar: Jar, q = "") => call(listRoute, `/api/v1/admin/shipments?buyerId=${buyerCo.publicId}&limit=100${q}`, { jar });
const noticesOf = (userId: string, type: string) => db.notification.findMany({ where: { userId, type } });
const reason = "Courier confirmed delivery by phone";

// ---- access -------------------------------------------------------------------------------------------------------
describe("access", () => {
  it("view: Super Admin, Operations, Finance, Disputes, Support; Verification and Moderator 403; manage: Super Admin and Operations", async () => {
    const { shipment } = await withShipment("in_transit", "in_transit");
    for (const r of ROLES) {
      const viewOk = !["verification", "moderator"].includes(r);
      expect((await list(S(r).jar)).status, r).toBe(viewOk ? 200 : 403);
      expect((await detail(S(r).jar, shipment.publicId)).status, r).toBe(viewOk ? 200 : 403);
      const manage = ["super_admin", "operations"].includes(r);
      const n = await post(noteRoute, S(r).jar, `/api/v1/admin/shipments/${shipment.publicId}/notes`, p(shipment.publicId), { body: `Note by ${r}` });
      expect(n.status, r).toBe(manage ? 201 : 403);
      if (manage) expect(orderNoteResultSchema.parse(await json(n)).note.author.role).toBe(r);
    }
    expect((await list(buyer.jar)).status).toBe(403);
    expect((await detail(S("support").jar, "SHP-99999999")).status).toBe(404);
    expect((await detail(S("support").jar, "bogus")).status).toBe(404);
  });
});

// ---- ASHP-01 / 02 -------------------------------------------------------------------------------------------------
describe("ASHP-01 tabs and ASHP-02 detail", () => {
  it("06 §10 tabs with counts; filters; detail with events, notes, buyer identity; incidents listed with FF_SHIPMENT_INCIDENTS on, null with it off", async () => {
    const transit = await withShipment("in_transit", "in_transit");
    const missing = await withShipment("in_transit", "departed", { tracking: null });
    const delayed = await withShipment("shipped", "departed", { delayed: true });
    const awaiting = await withShipment("delivered", "delivered");
    const confirmed = await withShipment("delivered", "delivered", { confirmed: true });
    const jar = S("finance").jar;
    const tab = async (t: string) => adminShipmentPageSchema.parse(await json(await list(jar, `&tab=${t}`)));
    const all = await tab("all");
    const ids = (pg: { items: { id: string }[] }) => pg.items.map((i) => i.id);
    for (const x of [transit, missing, delayed, awaiting, confirmed]) expect(ids(all)).toContain(x.shipment.publicId);
    expect(ids(await tab("in_transit"))).toEqual(expect.arrayContaining([transit.shipment.publicId, missing.shipment.publicId, delayed.shipment.publicId]));
    expect(ids(await tab("missing_tracking"))).toEqual([missing.shipment.publicId]);
    expect(ids(await tab("delayed"))).toEqual([delayed.shipment.publicId]);
    expect(ids(await tab("delivered")).sort()).toEqual([awaiting.shipment.publicId, confirmed.shipment.publicId].sort());
    expect(ids(await tab("awaiting_confirmation"))).toEqual([awaiting.shipment.publicId]);
    expect(all.counts).toMatchObject({ missing_tracking: 1, delayed: 1, awaiting_confirmation: 1 });
    expect(all.counts.all).toBe(all.items.length);
    const row = all.items.find((i) => i.id === missing.shipment.publicId)!;
    expect(row).toMatchObject({ missingTracking: true, orderId: missing.order.publicId, buyer: { id: buyerCo.publicId }, supplier: { id: sup.publicId }, exception: null });
    expect(ids(adminShipmentPageSchema.parse(await json(await list(jar, `&q=${transit.order.publicId}`))))).toEqual([transit.shipment.publicId]);
    expect((await list(jar, "&tab=bogus")).status).toBe(422);

    await post(noteRoute, S("operations").jar, `/api/v1/admin/shipments/${transit.shipment.publicId}/notes`, p(transit.shipment.publicId), { body: "Vessel re-routed via Colombo" });
    const d = shipmentSchema.parse(await json(await detail(S("support").jar, transit.shipment.publicId)));
    expect(d.events.map((e) => e.status)).toEqual(["in_transit"]);
    expect(d.notes!.map((n) => n.body)).toEqual(["Vessel re-routed via Colombo"]);
    // FF_SHIPMENT_INCIDENTS (approved D-31) on by default: the incident list is present (none recorded yet).
    expect(d.incidents).toEqual([]);
    // Off branch (production keeps the flag off): no incident list at all.
    await withFlag("FF_SHIPMENT_INCIDENTS", false, async () => {
      const off = shipmentSchema.parse(await json(await detail(S("support").jar, transit.shipment.publicId)));
      expect(off.incidents).toBeNull();
    });
    expect(d.buyerInfo?.company.id).toBe(buyerCo.publicId);
    expect(d.actions).toMatchObject({ nudge: false, addNote: false, markDelivered: false });
    const opsView = shipmentSchema.parse(await json(await detail(S("operations").jar, transit.shipment.publicId)));
    expect(opsView.actions).toMatchObject({ nudge: true, addNote: true, markDelivered: true });
    expect(await auditActions(transit.shipment.id)).toEqual(["shipment.note_added"]);
  });
});

// ---- T4-35b: ASHP-01 exceptionCauses, ASHP-02 action flags ---------------------------------------------------------
describe("T4-35b ASHP-01 exception causes and ASHP-02 hold / nudge flags", () => {
  it("exceptionCauses counts supplier-reported delays per reason over the filters (all tabs), largest first; others excluded", async () => {
    const tag = randomUUID().slice(0, 6);
    const own = await makeBuyerCompany(`ashp-causes-${tag}`);
    const ownBuyer = await buyerMemberOf(own.id, "owner", `ashp-c-${tag}`);
    const mk = async (status: ShipmentStatus, o: { delayed?: boolean; delayReason?: string | null } = {}) => {
      const order = await db.order.create({
        data: {
          id: randomUUID(), buyerCompanyId: own.id, supplierId: sup.id, createdById: ownBuyer.id, placedByUserId: ownBuyer.id,
          status: status === "delivered" ? "delivered" : "in_transit", subtotalMinor: 1000n, totalMinor: 1000n, currency: "USD",
          submittedAt: new Date(), acceptedAt: new Date(), deliveredAt: status === "delivered" ? new Date() : null,
          items: { create: { position: 0, name: "Towels (fictional)", quantity: 10, unit: "pcs", unitPriceMinor: 100n, lineTotalMinor: 1000n } },
        },
      });
      return db.shipment.create({
        data: {
          id: randomUUID(), orderId: order.id, method: "air", status, trackingNumber: `TRK${randomUUID().slice(0, 6)}`,
          delayed: o.delayed ?? false, delayedAt: o.delayed ? new Date() : null, delayReason: o.delayed ? (o.delayReason ?? null) : null,
        },
      });
    };
    await mk("in_transit", { delayed: true, delayReason: "customs" });
    await mk("departed", { delayed: true, delayReason: "customs" });
    const weather = await mk("in_transit", { delayed: true, delayReason: "weather" });
    await mk("in_transit", { delayed: true, delayReason: null }); // no reason → other
    await mk("in_transit", { delayed: true, delayReason: "legacy_reason" }); // unknown → other
    await mk("in_transit"); // not delayed: not counted
    const pageOf = async (q: string) =>
      adminShipmentPageSchema.parse(await json(await call(listRoute, `/api/v1/admin/shipments?buyerId=${own.publicId}&limit=1${q}`, { jar: S("finance").jar })));
    const all = await pageOf("");
    expect(all.exceptionCauses).toEqual([
      { reason: "customs", count: 2 },
      { reason: "other", count: 2 },
      { reason: "weather", count: 1 },
    ]);
    // The tab and the page size do not change the counts; the search filter does.
    expect((await pageOf("&tab=delivered")).exceptionCauses).toEqual(all.exceptionCauses);
    expect((await pageOf(`&q=${weather.trackingNumber}`)).exceptionCauses).toEqual([{ reason: "weather", count: 1 }]);
    const none = await makeBuyerCompany(`ashp-none-${tag}`);
    expect(adminShipmentPageSchema.parse(await json(await call(listRoute, `/api/v1/admin/shipments?buyerId=${none.publicId}`, { jar: S("support").jar }))).exceptionCauses).toEqual([]);
  });

  it("D-31 onTimePerformance (WF-070, BR-ADM-08): null while FF_SUPPLIER_METRICS is off; on: 4 ISO weeks, ETA-day boundary, filters apply", async () => {
    const tag = randomUUID().slice(0, 6);
    const own = await makeBuyerCompany(`ashp-ontime-${tag}`);
    const ownBuyer = await buyerMemberOf(own.id, "owner", `ashp-t-${tag}`);
    const C = isoWeekOf(new Date()).start.getTime();
    const dayIso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
    const mk = async (deliveredAt: number, eta: number | null) => {
      const order = await db.order.create({
        data: {
          id: randomUUID(), buyerCompanyId: own.id, supplierId: sup.id, createdById: ownBuyer.id, placedByUserId: ownBuyer.id,
          status: "delivered", subtotalMinor: 1000n, totalMinor: 1000n, currency: "USD", deliveredAt: new Date(deliveredAt),
        },
      });
      await db.shipment.create({
        data: {
          id: randomUUID(), orderId: order.id, method: "air", status: "delivered", trackingNumber: `TRK${randomUUID().slice(0, 6)}`,
          deliveredAt: new Date(deliveredAt), eta: eta === null ? null : new Date(`${dayIso(eta)}T00:00:00Z`),
        },
      });
    };
    await mk(C, C - DAY); // this week, Monday 00:00, ETA was Sunday → delayed (the ETA day ended at 00:00)
    await mk(C - 6 * DAY - 1, C - 6 * DAY - DAY); // last week, last instant of the ETA day → on time
    await mk(C - 5 * DAY, C - 7 * DAY); // last week, 2 days late → delayed
    await mk(C - 6 * DAY, null); // no ETA → not counted
    await mk(C - 21 * DAY, C - 20 * DAY); // 3 weeks ago, early → on time
    await mk(C - 21 * DAY - 1, C - 20 * DAY); // the week before the window → not counted
    await mk(Date.now() + 2 * DAY, Date.now() + 3 * DAY); // stamped after the clock → not counted
    const pageOf = async () =>
      adminShipmentPageSchema.parse(await json(await call(listRoute, `/api/v1/admin/shipments?buyerId=${own.publicId}&limit=1`, { jar: S("finance").jar })));
    await withFlag("FF_SUPPLIER_METRICS", false, async () => {
      expect((await pageOf()).onTimePerformance).toBeNull();
    });
    await withFlag("FF_SUPPLIER_METRICS", true, async () => {
      const week = (k: number) => ({ weekStart: dayIso(C - k * 7 * DAY), label: isoWeekOf(new Date(C - k * 7 * DAY)).label });
      expect((await pageOf()).onTimePerformance).toEqual([
        { ...week(3), onTime: 1, delayed: 0 },
        { ...week(2), onTime: 0, delayed: 0 },
        { ...week(1), onTime: 1, delayed: 1 },
        { ...week(0), onTime: 0, delayed: 1 },
      ]);
      const none = await makeBuyerCompany(`ashp-ontime-none-${tag}`);
      const empty = adminShipmentPageSchema.parse(await json(await call(listRoute, `/api/v1/admin/shipments?buyerId=${none.publicId}`, { jar: S("support").jar })));
      expect(empty.onTimePerformance!.map((w) => w.onTime + w.delayed)).toEqual([0, 0, 0, 0]);
    });
  });

  it("isoWeekOf: Monday start (UTC) and ISO week numbers across a year boundary", () => {
    expect(isoWeekOf(new Date("2026-11-19T12:00:00Z"))).toEqual({ start: new Date("2026-11-16T00:00:00Z"), label: "W47" });
    expect(isoWeekOf(new Date("2026-11-16T00:00:00Z")).start).toEqual(new Date("2026-11-16T00:00:00Z"));
    expect(isoWeekOf(new Date("2026-11-15T23:59:59Z")).start).toEqual(new Date("2026-11-09T00:00:00Z"));
    expect(isoWeekOf(new Date("2027-01-01T00:00:00Z")).label).toBe("W53"); // Fri 1 Jan 2027 is in 2026-W53
    expect(isoWeekOf(new Date("2025-12-29T00:00:00Z")).label).toBe("W1"); // Mon 29 Dec 2025 starts 2026-W01
  });

  it("actions.hold follows admin.orders.hold and the order status; nudgeSupplier / nudgeBuyer follow the ASHP-03 targets", async () => {
    const transit = await withShipment("in_transit", "in_transit");
    const awaiting = await withShipment("delivered", "delivered");
    const confirmed = await withShipment("delivered", "delivered", { confirmed: true });
    const held = await withShipment("on_hold", "in_transit", { onHoldFromStatus: "in_transit" });
    for (const r of ["super_admin", "operations", "finance", "disputes", "support"] as const) {
      const hold = roleGrants(`staff.${r}`, "admin.orders.hold");
      const manage = roleGrants(`staff.${r}`, "admin.shipments.manage");
      const a = async (id: string) => shipmentSchema.parse(await json(await detail(S(r).jar, id))).actions;
      expect([r, await a(transit.shipment.publicId)]).toEqual([r, expect.objectContaining({ hold, nudgeSupplier: manage, nudgeBuyer: false })]);
      expect([r, await a(awaiting.shipment.publicId)]).toEqual([r, expect.objectContaining({ hold, nudgeSupplier: false, nudgeBuyer: manage })]);
      expect([r, await a(confirmed.shipment.publicId)]).toEqual([r, expect.objectContaining({ nudgeSupplier: false, nudgeBuyer: false })]);
      // An order already On Hold cannot be held again (AORD-06 has no on_hold → on_hold row).
      expect([r, (await a(held.shipment.publicId)).hold]).toEqual([r, false]);
    }
    // Disputes holds orders without managing shipments (spec 06 §10); Finance and Support do neither.
    expect(roleGrants("staff.disputes", "admin.orders.hold")).toBe(true);
    expect(shipmentSchema.parse(await json(await detail(S("disputes").jar, transit.shipment.publicId))).actions).toMatchObject({ hold: true, nudge: false, nudgeSupplier: false });
    expect(shipmentSchema.parse(await json(await detail(S("finance").jar, transit.shipment.publicId))).actions.hold).toBe(false);
    // The flags match what the endpoints accept: a nudge the flag forbids is refused.
    expect((await post(nudgeRoute, S("operations").jar, `/api/v1/admin/shipments/${transit.shipment.publicId}/nudge`, p(transit.shipment.publicId), { target: "buyer" })).status).toBe(409);
  });
});

// ---- ASHP-03 ------------------------------------------------------------------------------------------------------
describe("ASHP-03 nudge", () => {
  it("supplier: any undelivered shipment; buyer: only Delivered and unconfirmed; staff-only timeline; FF_REMINDER_LIMITS 429", async () => {
    const live = await withShipment("in_transit", "in_transit");
    const done = await withShipment("delivered", "delivered");
    const path = (id: string) => `/api/v1/admin/shipments/${id}/nudge`;
    expect((await post(nudgeRoute, S("finance").jar, path(live.shipment.publicId), p(live.shipment.publicId), { target: "supplier" })).status).toBe(403);
    const r = await post(nudgeRoute, S("operations").jar, path(live.shipment.publicId), p(live.shipment.publicId), { target: "supplier", message: "Please add the B/L" });
    expect(r.status).toBe(200);
    const res = reminderResultSchema.parse(await json(r));
    expect(res.recipientCount).toBe(1);
    // B-89 approved (D-31): FF_REMINDER_LIMITS is on by default, so the result names the next allowed time.
    expect(res.nextAllowedAt).toEqual(expect.any(String));
    expect(await noticesOf(supOwner.id, "shipment.nudge_supplier")).toHaveLength(1);
    const bad = await post(nudgeRoute, S("operations").jar, path(live.shipment.publicId), p(live.shipment.publicId), { target: "buyer" });
    expect(bad.status).toBe(409);
    expect((await json(bad)).error.details.attemptedAction).toBe("nudge_buyer");
    expect((await post(nudgeRoute, S("operations").jar, path(done.shipment.publicId), p(done.shipment.publicId), { target: "supplier" })).status).toBe(409);
    const b = reminderResultSchema.parse(await json(await post(nudgeRoute, S("operations").jar, path(done.shipment.publicId), p(done.shipment.publicId), { target: "buyer" })));
    expect(b.recipientCount).toBe(1); // the owner; the viewer has no buyer.orders.confirm_delivery
    expect(await noticesOf(buyer.id, "shipment.nudge_buyer")).toHaveLength(1);
    expect(await noticesOf(viewer.id, "shipment.nudge_buyer")).toHaveLength(0);
    const ev = await db.orderEvent.findMany({ where: { orderId: live.order.id, kind: "nudge" } });
    expect(ev.map((e) => [e.visibility, e.note])).toEqual([["staff", "Please add the B/L"]]);
    expect(await auditActions(live.shipment.id)).toEqual(["shipment.reminded"]);
    expect((await db.shipment.findUniqueOrThrow({ where: { id: live.shipment.id } })).lastStaffNudgeAt).not.toBeNull();

    const again = await post(nudgeRoute, S("operations").jar, path(live.shipment.publicId), p(live.shipment.publicId), { target: "supplier" });
    expect(again.status).toBe(429);
    expect((await json(again)).error.details.reason).toBe("reminder_too_soon");
    // The other side of another order is not limited.
    const fresh = await withShipment("in_transit", "in_transit");
    const ok = reminderResultSchema.parse(await json(await post(nudgeRoute, S("operations").jar, path(fresh.shipment.publicId), p(fresh.shipment.publicId), { target: "supplier" })));
    expect(ok.nextAllowedAt).toEqual(expect.any(String));

    // Off branch (production keeps FF_REMINDER_LIMITS off): no per-order limit and no next allowed time.
    const sentBefore = (await noticesOf(supOwner.id, "shipment.nudge_supplier")).length;
    await withFlag("FF_REMINDER_LIMITS", false, async () => {
      const repeat = await post(nudgeRoute, S("operations").jar, path(live.shipment.publicId), p(live.shipment.publicId), { target: "supplier" });
      expect(repeat.status).toBe(200);
      expect(reminderResultSchema.parse(await json(repeat)).nextAllowedAt).toBeNull();
      expect(await noticesOf(supOwner.id, "shipment.nudge_supplier")).toHaveLength(sentBefore + 1);
    });
  });
});

// ---- ASHP-05 ------------------------------------------------------------------------------------------------------
describe("ASHP-05 mark delivered (BR-ORD-15)", () => {
  it("evidence required; steps Ready for Shipment → Shipped → In Transit → Delivered; evidence staff-only; auto-confirm window starts", async () => {
    const { order, shipment } = await withShipment("ready_for_shipment", "ready");
    const path = `/api/v1/admin/shipments/${shipment.publicId}/mark-delivered`;
    const params = p(shipment.publicId);
    const ops = S("operations");
    const ev = await evidence(ops.id);
    expect((await post(deliverRoute, S("finance").jar, path, params, { evidenceUploadIds: [ev.id], reason })).status).toBe(403);
    expect((await post(deliverRoute, ops.jar, path, params, { evidenceUploadIds: [], reason })).status).toBe(422);
    expect((await post(deliverRoute, ops.jar, path, params, { reason })).status).toBe(422);
    const foreign = await evidence(S("super_admin").id);
    const notMine = await post(deliverRoute, ops.jar, path, params, { evidenceUploadIds: [foreign.id], reason });
    expect(notMine.status).toBe(422);
    expect((await json(notMine)).error.details.issues[0].code).toBe("invalid_upload");
    const wrongPurpose = await evidence(ops.id, "order_document");
    expect((await post(deliverRoute, ops.jar, path, params, { evidenceUploadIds: [wrongPurpose.id], reason })).status).toBe(422);
    expect((await post(deliverRoute, ops.jar, path, params, { evidenceUploadIds: [ev.id], reason, deliveredAt: new Date(Date.now() + DAY).toISOString() })).status).toBe(422);

    const r = await post(deliverRoute, ops.jar, path, params, { evidenceUploadIds: [ev.id], reason });
    expect(r.status).toBe(200);
    const body = shipmentEventResultSchema.parse(await json(r));
    expect(body.order).toEqual({ id: order.publicId, status: "delivered", steps: ["shipped", "in_transit", "delivered"] });
    expect(body.shipment.status).toBe("delivered");
    expect(body.shipment.events.at(-1)).toMatchObject({ status: "delivered", source: "admin", note: reason });
    const row = await db.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(row.deliveryConfirmedAt).toBeNull(); // not a confirmation
    expect(row.autoConfirmDueAt!.getTime()).toBe(row.deliveredAt!.getTime() + 7 * DAY);
    expect(await auditActions(order.id)).toEqual(["order.shipped", "order.in_transit", "order.delivered"]);
    expect(await auditActions(shipment.id)).toEqual(["shipment.delivered"]);
    const sh = await db.shipment.findUniqueOrThrow({ where: { id: shipment.id } });
    expect(sh.deliveryEvidenceFileIds).toEqual([ev.id]);
    expect(await db.fileObject.findUniqueOrThrow({ where: { id: ev.id } })).toMatchObject({ status: "attached", attachedType: "Shipment", attachedId: shipment.id });
    expect((await db.notification.findMany({ where: { userId: buyer.id, type: "shipment.status", data: { path: ["shipmentId"], equals: shipment.publicId } } })).length).toBe(1);
    // Evidence is staff-only (UPL-05): Support reads it, the buyer and the supplier get 404.
    const read = (jar: Jar) => call(contentRoute, `/api/v1/uploads/${ev.id}/content`, { jar, params: { uploadId: ev.id } });
    expect((await read(S("support").jar)).status).toBe(302);
    expect((await read(buyer.jar)).status).toBe(404);
    expect((await read(supOwner.jar)).status).toBe(404);

    const twice = await post(deliverRoute, ops.jar, path, params, { evidenceUploadIds: [(await evidence(ops.id)).id], reason });
    expect(twice.status).toBe(409);
    expect((await json(twice)).error.details).toMatchObject({ entity: "shipment", attemptedAction: "deliver" });
    // A used upload cannot be attached again.
    const other = await withShipment("in_transit", "in_transit");
    const reuse = await post(deliverRoute, ops.jar, `/api/v1/admin/shipments/${other.shipment.publicId}/mark-delivered`, p(other.shipment.publicId), { evidenceUploadIds: [ev.id], reason });
    expect(reuse.status).toBe(409);
  });

  it("an order On Hold refuses the whole action (409, entity order) and nothing is written", async () => {
    const { order, shipment } = await withShipment("on_hold", "in_transit", { onHoldFromStatus: "in_transit" });
    const ev = await evidence(S("super_admin").id);
    const r = await post(deliverRoute, S("super_admin").jar, `/api/v1/admin/shipments/${shipment.publicId}/mark-delivered`, p(shipment.publicId), { evidenceUploadIds: [ev.id], reason });
    expect(r.status).toBe(409);
    expect((await json(r)).error.details.entity).toBe("order");
    expect((await db.shipment.findUniqueOrThrow({ where: { id: shipment.id } })).status).toBe("in_transit");
    expect((await db.fileObject.findUniqueOrThrow({ where: { id: ev.id } })).status).toBe("ready");
    expect(await auditActions(order.id)).toEqual([]);
  });
});

// ---- ASHP-06 / 07 (proposed) --------------------------------------------------------------------------------------
describe("ASHP-06 / ASHP-07 exceptions (FF_ORDER_EXCEPTION_RULES / FF_SHIPMENT_INCIDENTS)", () => {
  const open = (jar: Jar, id: string, body: unknown) => post(openExcRoute, jar, `/api/v1/admin/shipments/${id}/exceptions`, p(id), body);
  const patch = (jar: Jar, id: string, exc: string, body: unknown) =>
    call(updateExcRoute, `/api/v1/admin/shipments/${id}/exceptions/${exc}`, { jar, method: "PATCH", params: p(id, { exceptionId: exc }), body });

  it("404 while both flags are off", async () => {
    const { shipment } = await withShipment("in_transit", "in_transit");
    await withFlag("FF_ORDER_EXCEPTION_RULES", false, async () => {
      await withFlag("FF_SHIPMENT_INCIDENTS", false, async () => {
        expect((await open(S("operations").jar, shipment.publicId, { type: "customs_hold", note: "Held at Hamburg customs" })).status).toBe(404);
        expect((await patch(S("operations").jar, shipment.publicId, "current", { status: "resolved" })).status).toBe(404);
        const d = shipmentSchema.parse(await json(await detail(S("operations").jar, shipment.publicId)));
        expect(d.actions).toMatchObject({ openException: false, resolveException: false });
        expect(d.exceptionFlag).toBeNull();
      });
    });
  });

  it("FF_ORDER_EXCEPTION_RULES: flag-only exception, one at a time, resolve via `current`, signal shown", async () => {
    const { shipment } = await withShipment("in_transit", "in_transit");
    await withFlag("FF_SHIPMENT_INCIDENTS", false, async () => {
    await withFlag("FF_ORDER_EXCEPTION_RULES", true, async () => {
      // WF-098 actions: Operations may set the flag; Finance (view only) may not.
      expect(shipmentSchema.parse(await json(await detail(S("operations").jar, shipment.publicId))).actions).toMatchObject({ openException: true, resolveException: false });
      expect(shipmentSchema.parse(await json(await detail(S("finance").jar, shipment.publicId))).actions).toMatchObject({ openException: false, resolveException: false });
      // Incident fields need FF_SHIPMENT_INCIDENTS (422 incidents_off), nothing written.
      const off = await open(S("operations").jar, shipment.publicId, { type: "customs_hold", note: "Held at Hamburg customs", impact: "ETA +3 days" });
      expect(off.status).toBe(422);
      expect((await json(off)).error.details.issues[0]).toMatchObject({ path: "impact", code: "incidents_off" });
      expect(await auditActions(shipment.id)).toEqual([]);
      expect((await open(S("finance").jar, shipment.publicId, { type: "customs_hold", note: "Held at Hamburg customs" })).status).toBe(403);
      const r = await open(S("operations").jar, shipment.publicId, { type: "customs_hold", note: "Held at Hamburg customs" });
      expect(r.status).toBe(201);
      expect(shipmentExceptionSchema.parse(await json(r))).toMatchObject({ id: null, type: "customs_hold", status: "open" });
      expect((await open(S("operations").jar, shipment.publicId, { type: "lost", note: "Container missing" })).status).toBe(409);
      const flagged = shipmentSchema.parse(await json(await detail(S("support").jar, shipment.publicId)));
      expect(flagged.exception).toBe("customs_hold");
      expect(flagged.exceptionFlag).toMatchObject({ id: null, type: "customs_hold", status: "open", note: "Held at Hamburg customs" });
      expect(shipmentSchema.parse(await json(await detail(S("operations").jar, shipment.publicId))).actions).toMatchObject({ openException: false, resolveException: true });
      expect((await patch(S("operations").jar, shipment.publicId, "current", { comment: "Broker called" })).status).toBe(422);
      expect((await patch(S("operations").jar, shipment.publicId, "current", { note: "Broker contacted" })).status).toBe(200);
      const res = await patch(S("operations").jar, shipment.publicId, "current", { status: "resolved", resolutionNote: "Released by customs" });
      expect(res.status).toBe(200);
      expect(shipmentExceptionSchema.parse(await json(res))).toMatchObject({ status: "resolved", resolutionNote: "Released by customs" });
      expect((await patch(S("operations").jar, shipment.publicId, "current", { status: "resolved" })).status).toBe(409);
      expect((await patch(S("operations").jar, shipment.publicId, "EXC-1001", { status: "resolved" })).status).toBe(404);
      expect(await auditActions(shipment.id)).toEqual(["shipment.exception_opened", "shipment.exception_updated", "shipment.exception_updated"]);
      expect(shipmentSchema.parse(await json(await detail(S("operations").jar, shipment.publicId))).exceptionFlag).toBeNull();
    });
    });
  });

  it("FF_SHIPMENT_INCIDENTS (B-32): type, severity, impact, evidence and a timeline (opened, updated, comment, resolved)", async () => {
    const { shipment } = await withShipment("in_transit", "in_transit");
    await withFlag("FF_SHIPMENT_INCIDENTS", true, async () => {
      const r = await open(S("operations").jar, shipment.publicId, { type: "customs_hold", note: "Held for inspection at Hamburg", severity: "high", impact: "ETA 03 → 06 Dec (+3 days)" });
      expect(r.status).toBe(201);
      const exc = shipmentExceptionSchema.parse(await json(r));
      expect(exc).toMatchObject({ type: "customs_hold", severity: "high", impact: "ETA 03 → 06 Dec (+3 days)", status: "open" });
      expect(exc.timeline!.map((e) => [e.kind, e.note])).toEqual([["opened", "Held for inspection at Hamburg"]]);
      expect(exc.timeline![0]!.actor).toMatchObject({ id: S("operations").id, kind: "staff" });
      // Defaults: severity medium, no impact.
      const u1 = await patch(S("operations").jar, shipment.publicId, exc.id!, { severity: "medium", impact: "ETA +2 days" });
      expect(u1.status).toBe(200);
      const u2 = await patch(S("operations").jar, shipment.publicId, exc.id!, { comment: "Carrier notice received" });
      expect(u2.status).toBe(200);
      expect((await patch(S("finance").jar, shipment.publicId, exc.id!, { comment: "Not allowed" })).status).toBe(403);
      const d = shipmentSchema.parse(await json(await detail(S("operations").jar, shipment.publicId)));
      expect(d.incidents![0]).toMatchObject({ id: exc.id, severity: "medium", impact: "ETA +2 days" });
      expect(d.incidents![0]!.timeline!.map((e) => e.kind)).toEqual(["opened", "updated", "comment"]);
      expect(d.actions).toMatchObject({ openException: false, resolveException: true });
      const res = await patch(S("operations").jar, shipment.publicId, exc.id!, { status: "resolved", resolutionNote: "Released by customs" });
      const done = shipmentExceptionSchema.parse(await json(res));
      expect(done.timeline!.map((e) => [e.kind, e.note])).toEqual([
        ["opened", "Held for inspection at Hamburg"],
        ["updated", "Changed impact, severity."],
        ["comment", "Carrier notice received"],
        ["resolved", "Released by customs"],
      ]);
      expect(await db.shipmentExceptionEvent.count({ where: { exception: { publicId: exc.id! } } })).toBe(4);
      expect(shipmentSchema.parse(await json(await detail(S("operations").jar, shipment.publicId))).actions).toMatchObject({ openException: true, resolveException: false });
      // Resolving through `current` resolves the open incident too, with its timeline row.
      const again = shipmentExceptionSchema.parse(await json(await open(S("operations").jar, shipment.publicId, { type: "lost", note: "Container not found at port" })));
      expect(again.severity).toBe("medium");
      expect((await patch(S("operations").jar, shipment.publicId, "current", { status: "resolved", resolutionNote: "Found at the depot" })).status).toBe(200);
      const inc = await db.shipmentException.findFirstOrThrow({ where: { publicId: again.id! }, include: { events: true } });
      expect(inc.status).toBe("resolved");
      expect(inc.events.map((e) => e.kind).sort()).toEqual(["opened", "resolved"]);
    });
  });

  it("FF_SHIPMENT_INCIDENTS: an EXC- incident with evidence, listed on the detail, resolved by id", async () => {
    const { shipment } = await withShipment("in_transit", "in_transit");
    await withFlag("FF_SHIPMENT_INCIDENTS", true, async () => {
      const ev = await evidence(S("operations").id);
      const r = await open(S("operations").jar, shipment.publicId, { type: "damaged", note: "Cartons crushed on arrival", evidenceUploadIds: [ev.id] });
      expect(r.status).toBe(201);
      const exc = shipmentExceptionSchema.parse(await json(r));
      expect(exc.id).toMatch(/^EXC-\d+$/);
      expect(exc.evidence!.map((e) => e.uploadId)).toEqual([ev.id]);
      const d = shipmentSchema.parse(await json(await detail(S("operations").jar, shipment.publicId)));
      expect(d.incidents!.map((i) => i.id)).toEqual([exc.id]);
      const res = await patch(S("operations").jar, shipment.publicId, exc.id!, { status: "resolved", resolutionNote: "Insurance claim filed" });
      expect(res.status).toBe(200);
      expect(shipmentExceptionSchema.parse(await json(res)).status).toBe("resolved");
      expect((await db.shipment.findUniqueOrThrow({ where: { id: shipment.id } })).exceptionType).toBeNull();
      expect((await patch(S("operations").jar, shipment.publicId, exc.id!, { note: "late edit" })).status).toBe(409);
    });
  });
});

