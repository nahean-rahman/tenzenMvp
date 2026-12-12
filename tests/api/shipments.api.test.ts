// T4-20: BSHP-01..03, SSHP-01..06 and CARR-01 through the real route handlers and the real database. Covers the task's
// acceptance criteria: every endpoint's success and contract errors; role × permission (sales create shipment → 403,
// viewer remind → 403, D2 logistics records events); cross-company 404s (buyer B on buyer A's shipment, another
// supplier); the event sequence with every shipment state → order status, the stepping through intermediate statuses
// with one audit and one order_events row per step; Missing Tracking at Shipped / In Transit without a tracking number;
// the delay notice (buyer + Operations); the reminder with FF_REMINDER_LIMITS off and on; the SSHP-04 version conflict.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  carrierListSchema,
  reminderResultSchema,
  shipmentEventResultSchema,
  shipmentPageSchema,
  shipmentSchema,
  supplierShipmentPageSchema,
  type FlagKey,
  type OrderStatus,
  type ShipmentStatus,
} from "@tenzen/shared";
import * as carriersRoute from "../../apps/web/src/app/api/v1/carriers/route";
import * as buyerList from "../../apps/web/src/app/api/v1/buyer/shipments/route";
import * as buyerDetail from "../../apps/web/src/app/api/v1/buyer/shipments/[shipmentId]/route";
import * as buyerRemind from "../../apps/web/src/app/api/v1/buyer/shipments/[shipmentId]/remind-supplier/route";
import * as supplierList from "../../apps/web/src/app/api/v1/supplier/shipments/route";
import * as supplierDetail from "../../apps/web/src/app/api/v1/supplier/shipments/[shipmentId]/route";
import * as supplierEvents from "../../apps/web/src/app/api/v1/supplier/shipments/[shipmentId]/events/route";
import * as supplierDelay from "../../apps/web/src/app/api/v1/supplier/shipments/[shipmentId]/delay/route";
import * as createRoute from "../../apps/web/src/app/api/v1/supplier/orders/[orderId]/shipments/route";
import { resetFlagCache } from "../../apps/web/src/server/flags";
import { buyerMemberOf, makeBuyerCompany } from "./_buyer";
import { Jar, call, createUser, db, uniqueEmail } from "./_helpers";
import { memberOf } from "./_supplier";

type Member = Awaited<ReturnType<typeof memberOf>>;
type Buyer = Awaited<ReturnType<typeof buyerMemberOf>>;

const DAY = 86_400_000;
// Flag value before this file first touched it (null: no row), restored in afterAll. D-31 approved flags are on in
// the seeded run database, so turning them off here must not leak into later files.
const touched = new Map<FlagKey, boolean | null>();
async function setFlag(key: FlagKey, enabled: boolean) {
  if (!touched.has(key)) touched.set(key, (await db.featureFlag.findUnique({ where: { key } }))?.enabled ?? null);
  await db.featureFlag.upsert({ where: { key }, create: { key, enabled, description: "test" }, update: { enabled } });
  resetFlagCache();
}
async function withFlag(key: FlagKey, enabled: boolean, fn: () => Promise<void>) {
  const before = (await db.featureFlag.findUnique({ where: { key } }))?.enabled ?? null;
  await setFlag(key, enabled);
  try {
    await fn();
  } finally {
    if (before === null) await db.featureFlag.delete({ where: { key } });
    else await db.featureFlag.update({ where: { key }, data: { enabled: before } });
    resetFlagCache();
  }
}

let buyerA: string;
let buyerB: string;
let bOwner: Buyer;
let bManager: Buyer;
let bViewer: Buyer;
let bOther: Buyer;
let supplierId: string;
let otherSupplierId: string;
let sOwner: Member;
let sLogistics: Member;
let sSales: Member;
let sViewer: Member;
let sOther: Member;
let opsId: string;
let carrierLink: { id: string; name: string };
let carrierPlain: { id: string; name: string };
let carrierInactive: { id: string };

async function makeSupplier(tag: string) {
  const id = randomUUID();
  await db.supplierCompany.create({
    data: { id, legalName: `Shipments ${tag} Ltd (fictional)`, slug: `shipments-${tag}-${randomUUID().slice(0, 8)}`, companyType: "manufacturer", status: "active", verificationLevel: "verified" },
  });
  return id;
}

beforeAll(async () => {
  const tag = randomUUID().slice(0, 8);
  buyerA = (await makeBuyerCompany(`shpA-${tag}`)).id;
  buyerB = (await makeBuyerCompany(`shpB-${tag}`)).id;
  [bOwner, bManager, bViewer, bOther] = await Promise.all([
    buyerMemberOf(buyerA, "owner", `shp-owner-${tag}`),
    buyerMemberOf(buyerA, "manager", `shp-manager-${tag}`),
    buyerMemberOf(buyerA, "viewer", `shp-viewer-${tag}`),
    buyerMemberOf(buyerB, "owner", `shp-other-${tag}`),
  ]);
  supplierId = await makeSupplier(`s-${tag}`);
  otherSupplierId = await makeSupplier(`o-${tag}`);
  [sOwner, sLogistics, sSales, sViewer, sOther] = await Promise.all([
    memberOf(supplierId, "owner", `shp-sowner-${tag}`),
    memberOf(supplierId, "logistics", `shp-slog-${tag}`),
    memberOf(supplierId, "sales", `shp-ssales-${tag}`),
    memberOf(supplierId, "viewer", `shp-sview-${tag}`),
    memberOf(otherSupplierId, "owner", `shp-sother-${tag}`),
  ]);
  await memberOf(supplierId, "manager", `shp-smanager-${tag}`);
  opsId = (await createUser({ email: uniqueEmail(`shp-ops-${tag}`), staffRoles: ["operations"] })).id;
  // Names sort first ("!") so the sort assertion sees them; codes are unique per run.
  carrierLink = await db.carrier.create({
    data: { code: `t-link-${tag}`, name: `!Test Line ${tag}`, modes: ["sea_fcl", "sea_lcl"], trackingUrlTemplate: "https://track.example.test/{tracking}" },
    select: { id: true, name: true },
  });
  carrierPlain = await db.carrier.create({
    data: { code: `t-air-${tag}`, name: `!Test Air ${tag}`, modes: ["air"], trackingUrlTemplate: null },
    select: { id: true, name: true },
  });
  carrierInactive = await db.carrier.create({
    data: { code: `t-off-${tag}`, name: `!Test Gone ${tag}`, modes: ["sea_fcl"], active: false },
    select: { id: true },
  });
});

afterAll(async () => {
  for (const [key, enabled] of touched) {
    if (enabled === null) await db.featureFlag.delete({ where: { key } }).catch(() => undefined);
    else await db.featureFlag.update({ where: { key }, data: { enabled } }).catch(() => undefined);
  }
  resetFlagCache();
  await db.$disconnect();
});

// ---- Fixtures ---------------------------------------------------------------------------------------------------------
async function makeOrder(status: OrderStatus, o: { buyer?: string; supplier?: string } = {}) {
  const at = new Date();
  return db.order.create({
    data: {
      id: randomUUID(),
      buyerCompanyId: o.buyer ?? buyerA,
      supplierId: o.supplier ?? supplierId,
      createdById: bOwner.id,
      placedByUserId: bOwner.id,
      status,
      subtotalMinor: 240_000n,
      shippingCostMinor: 10_000n,
      totalMinor: 250_000n,
      currency: "USD",
      submittedAt: at,
      acceptanceDeadline: new Date(at.getTime() + 5 * DAY),
      acceptedAt: at,
      onHoldFromStatus: status === "on_hold" ? "shipped" : null,
      onHoldAt: status === "on_hold" ? at : null,
      shipTo: { city: "Hamburg", country: "DE" },
      items: { create: { position: 0, name: "Jute shopping bags (fictional)", quantity: 2000, unit: "pcs", unitPriceMinor: 120n, lineTotalMinor: 240_000n } },
    },
    select: { id: true, publicId: true },
  });
}
async function makeShipment(orderId: string, status: ShipmentStatus, o: { tracking?: string | null; delayed?: boolean } = {}) {
  const tracking = o.tracking === undefined ? "MSKU1234567" : o.tracking;
  return db.shipment.create({
    data: {
      id: randomUUID(),
      orderId,
      method: "sea_fcl",
      status,
      carrierId: carrierLink.id,
      trackingNumber: tracking,
      trackingAddedAt: tracking ? new Date(Date.now() - DAY) : null,
      missingTracking: !tracking && !["preparing", "ready", "booked", "delivered"].includes(status),
      delayed: o.delayed ?? false,
      delayReason: o.delayed ? "weather" : null,
      delayedAt: o.delayed ? new Date() : null,
      // The event the current status came from (BR-SHP-07), an hour ago.
      events: { create: { status, occurredAt: new Date(Date.now() - 60 * 60_000), source: "supplier" } },
    },
    select: { id: true, publicId: true },
  });
}

interface ErrorBody {
  error: { code: string; details: { reason?: string; issues: { path: string; code?: string }[]; [k: string]: unknown } };
}
const json = async (res: Response) => (await res.json()) as ErrorBody;
const today = (offsetDays = 0) => new Date(Date.now() + offsetDays * DAY).toISOString().slice(0, 10);
const createBody = (over: Record<string, unknown> = {}) => ({ method: "sea_fcl", carrierId: carrierLink.id, pickupDate: today(1), ...over });

const create = (jar: Jar, orderPublicId: string, body: unknown, key: string | null = randomUUID()) =>
  call(createRoute.POST, `/api/v1/supplier/orders/${orderPublicId}/shipments`, {
    jar,
    body,
    params: { orderId: orderPublicId },
    headers: key ? { "idempotency-key": key } : {},
  });
const event = (jar: Jar, shp: string, status: ShipmentStatus, over: Record<string, unknown> = {}) =>
  call(supplierEvents.POST, `/api/v1/supplier/shipments/${shp}/events`, {
    jar,
    body: { status, occurredAt: new Date().toISOString(), ...over },
    params: { shipmentId: shp },
  });
const patch = (jar: Jar, shp: string, body: unknown) =>
  call(supplierDetail.PATCH, `/api/v1/supplier/shipments/${shp}`, { jar, method: "PATCH", body, params: { shipmentId: shp } });
const delay = (jar: Jar, shp: string, body: unknown) =>
  call(supplierDelay.POST, `/api/v1/supplier/shipments/${shp}/delay`, { jar, body, params: { shipmentId: shp } });
const remind = (jar: Jar, shp: string) =>
  call(buyerRemind.POST, `/api/v1/buyer/shipments/${shp}/remind-supplier`, { jar, method: "POST", params: { shipmentId: shp } });
const buyerGet = (jar: Jar, shp: string) => call(buyerDetail.GET, `/api/v1/buyer/shipments/${shp}`, { jar, params: { shipmentId: shp } });
const supplierGet = (jar: Jar, shp: string) =>
  call(supplierDetail.GET, `/api/v1/supplier/shipments/${shp}`, { jar, params: { shipmentId: shp } });

const orderStatus = async (id: string) => (await db.order.findUniqueOrThrow({ where: { id }, select: { status: true } })).status;
const auditActions = async (entityId: string) =>
  (await db.auditLog.findMany({ where: { entityId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })).map((a) => a.action);
const orderEvents = (orderId: string) =>
  db.orderEvent.findMany({ where: { orderId }, orderBy: [{ occurredAt: "asc" }, { createdAt: "asc" }, { id: "asc" }] });
const notices = (type: string, shipmentPublicId: string) =>
  db.notification.findMany({ where: { type, data: { path: ["shipmentId"], equals: shipmentPublicId } }, select: { userId: true, link: true, data: true } });

function expectError(body: ErrorBody, code: string, reason?: string) {
  expect(body.error.code).toBe(code);
  if (reason) expect(body.error.details.reason).toBe(reason);
}

// ---- CARR-01 -----------------------------------------------------------------------------------------------------------
describe("CARR-01 GET /api/v1/carriers", () => {
  it("lists active carriers by name with their templates, cacheable for 5 minutes", async () => {
    const res = await call(carriersRoute.GET, "/api/v1/carriers", { jar: bViewer.jar });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, max-age=300");
    const body = carrierListSchema.parse(await res.json());
    const ids = body.items.map((c) => c.id);
    expect(ids).toContain(carrierLink.id);
    expect(ids).toContain(carrierPlain.id);
    expect(ids).not.toContain(carrierInactive.id);
    const names = body.items.map((c) => c.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "en")));
    // Stored and served with `{tracking}` (carriers_ck; CTO ruling: the contract uses the stored placeholder).
    expect(body.items.find((c) => c.id === carrierLink.id)?.trackingUrlTemplate).toBe("https://track.example.test/{tracking}");
  });

  it("`mode` narrows to carriers serving that method; a bad mode is 422; signed out is 401", async () => {
    const air = carrierListSchema.parse(await (await call(carriersRoute.GET, "/api/v1/carriers?mode=air", { jar: sSales.jar })).json());
    expect(air.items.map((c) => c.id)).toContain(carrierPlain.id);
    expect(air.items.map((c) => c.id)).not.toContain(carrierLink.id);
    expect((await call(carriersRoute.GET, "/api/v1/carriers?mode=rocket", { jar: sSales.jar })).status).toBe(422);
    expect((await call(carriersRoute.GET, "/api/v1/carriers")).status).toBe(401);
  });
});

// ---- SSHP-02 -----------------------------------------------------------------------------------------------------------
describe("SSHP-02 create shipment (D4)", () => {
  it("logistics creates it in Ready on a Ready for Shipment order; the order stays; audit, timeline and buyer notices", async () => {
    const o = await makeOrder("ready_for_shipment");
    const key = randomUUID();
    const body = createBody({ trackingNumber: "MSKU 777", origin: "Chattogram", destination: "Hamburg", eta: today(30) });
    const res = await create(sLogistics.jar, o.publicId, body, key);
    expect(res.status).toBe(201);
    const shp = shipmentSchema.parse(await res.json());
    expect(shp).toMatchObject({ status: "ready", orderId: o.publicId, orderStatus: "ready_for_shipment", carrierName: carrierLink.name, missingTracking: false, delayed: false });
    expect(shp.trackingUrl).toBe("https://track.example.test/MSKU%20777");
    expect(shp.supplier).toBeNull();
    expect(shp.buyer?.companyName).toMatch(/shpA/);
    expect(shp.buyerInfo?.contact?.name).toBeTruthy();
    expect(shp.events.map((e) => e.status)).toEqual(["ready"]);
    expect(shp.actions).toMatchObject({ update: true, addEvent: true, reportDelay: true });
    expect(shp.actions).toMatchObject({ nudgeSupplier: false, nudgeBuyer: false, hold: false });
    expect(shp.actions.nextStatuses).toEqual(expect.arrayContaining(["booked", "picked_up", "delivered"]));
    expect(await orderStatus(o.id)).toBe("ready_for_shipment");
    const row = await db.shipment.findFirstOrThrow({ where: { publicId: shp.id } });
    expect(row.trackingAddedAt).not.toBeNull();
    expect(await auditActions(row.id)).toEqual(["shipment.created", "shipment.tracking_added"]);
    expect((await orderEvents(o.id)).map((e) => e.kind)).toEqual(["shipment_created"]);
    const toBuyer = await notices("shipment.status", shp.id);
    expect(toBuyer.map((n) => n.userId).sort()).toEqual([bOwner.id, bManager.id, bViewer.id].sort());
    expect(toBuyer[0]!.link).toBe(`/buyer/shipments/${shp.id}`);
    expect((await notices("shipment.tracking_added", shp.id)).length).toBe(3);

    // Same key and body → replay; a second shipment (new key) → 409 shipment_exists while FF_MULTI_SHIPMENT is off.
    const replay = await create(sLogistics.jar, o.publicId, body, key);
    expect(replay.status).toBe(201);
    expect(replay.headers.get("idempotent-replayed")).toBe("true");
    await withFlag("FF_MULTI_SHIPMENT", false, async () => {
      const second = await create(sOwner.jar, o.publicId, createBody());
      expect(second.status).toBe(409);
      expectError(await json(second), "CONFLICT", "shipment_exists");
    });
    expect(await db.shipment.count({ where: { orderId: o.id } })).toBe(1);
  });

  it("BR-SHP-12 (FF_MULTI_SHIPMENT on): a second shipment is 201 (no unique index); the order follows the least advanced shipment over HTTP", async () => {
    await withFlag("FF_MULTI_SHIPMENT", true, async () => {
      const o = await makeOrder("ready_for_shipment");
      const r1 = await create(sOwner.jar, o.publicId, createBody());
      const r2 = await create(sOwner.jar, o.publicId, createBody({ trackingNumber: "MSKU 778" }));
      expect([r1.status, r2.status]).toEqual([201, 201]);
      const [a, b] = [shipmentSchema.parse(await r1.json()), shipmentSchema.parse(await r2.json())];
      expect(a.id).not.toBe(b.id);
      expect(await db.shipment.count({ where: { orderId: o.id } })).toBe(2);
      expect((await event(sOwner.jar, a.id, "picked_up")).status).toBe(201);
      expect(await orderStatus(o.id)).toBe("ready_for_shipment");
      const both = await event(sOwner.jar, b.id, "picked_up");
      expect(both.status).toBe(201);
      expect(shipmentEventResultSchema.parse(await both.json()).order).toMatchObject({ status: "shipped", steps: ["shipped"] });
      expect(await orderStatus(o.id)).toBe("shipped");
    });
  });

  it("free-text carrier without a template gives no link; no carrier at all or an inactive carrier is 422", async () => {
    const o = await makeOrder("ready_for_shipment");
    const none = await create(sOwner.jar, o.publicId, { method: "road", pickupDate: today() });
    expect(none.status).toBe(422);
    const off = await create(sOwner.jar, o.publicId, createBody({ carrierId: carrierInactive.id }));
    expect(off.status).toBe(422);
    expect((await json(off)).error.details.issues[0]!.path).toBe("carrierId");
    const res = await create(sOwner.jar, o.publicId, { method: "road", carrier: "Local Trucking (fictional)", trackingNumber: "LT-1", pickupDate: today() });
    expect(res.status).toBe(201);
    const shp = shipmentSchema.parse(await res.json());
    expect(shp).toMatchObject({ carrierId: null, carrierName: "Local Trucking (fictional)", trackingUrl: null });
  });

  it("errors: no Idempotency-Key 422, order not Ready 409 (entity order), sales / buyer 403, other supplier and unknown 404", async () => {
    const ready = await makeOrder("ready_for_shipment");
    expect((await create(sOwner.jar, ready.publicId, createBody(), null)).status).toBe(422);
    const processing = await makeOrder("processing");
    const early = await create(sOwner.jar, processing.publicId, createBody());
    expect(early.status).toBe(409);
    expect((await json(early)).error.details).toMatchObject({ reason: "invalid_state_transition", entity: "order", attemptedAction: "create_shipment" });
    const sales = await create(sSales.jar, ready.publicId, createBody());
    expect(sales.status).toBe(403);
    expect((await create(sViewer.jar, ready.publicId, createBody())).status).toBe(403);
    expect((await create(bOwner.jar, ready.publicId, createBody())).status).toBe(403);
    expect((await create(sOther.jar, ready.publicId, createBody())).status).toBe(404);
    expect((await create(sOwner.jar, "ORD-99999999", createBody())).status).toBe(404);
    expect((await create(sOwner.jar, "not-an-id", createBody())).status).toBe(404);
    expect(await db.shipment.count({ where: { orderId: { in: [ready.id, processing.id] } } })).toBe(0);
  });
});

// ---- SSHP-05 events and the order following (BR-ORD-13, D2, D4) ----------------------------------------------------------
describe("SSHP-05 shipment events", () => {
  it("every shipment state → its order status, through the whole lifecycle (logistics, D2)", async () => {
    const o = await makeOrder("ready_for_shipment");
    const shp = shipmentSchema.parse(await (await create(sLogistics.jar, o.publicId, createBody({ trackingNumber: "TRK-LIFE" }))).json());
    const path: [ShipmentStatus, OrderStatus][] = [
      ["booked", "ready_for_shipment"],
      ["picked_up", "shipped"],
      ["at_origin_port", "shipped"],
      ["departed", "shipped"],
      ["in_transit", "in_transit"],
      ["arrived", "in_transit"],
      ["customs_cleared", "in_transit"],
      ["out_for_delivery", "in_transit"],
      ["delivered", "delivered"],
    ];
    for (const [status, expected] of path) {
      const res = await event(sLogistics.jar, shp.id, status, { location: "Chattogram", note: `to ${status}` });
      expect(res.status, status).toBe(201);
      const r = shipmentEventResultSchema.parse(await res.json());
      expect(r.shipment.status).toBe(status);
      expect(r.order.status, status).toBe(expected);
      expect(await orderStatus(o.id)).toBe(expected);
    }
    const final = await db.order.findUniqueOrThrow({ where: { id: o.id } });
    expect(final.shippedAt).not.toBeNull();
    expect(final.deliveredAt).not.toBeNull();
    expect(final.autoConfirmDueAt!.getTime() - final.deliveredAt!.getTime()).toBe(7 * DAY);
    const steps = (await orderEvents(o.id)).filter((e) => e.kind === "status_changed").map((e) => `${e.fromStatus}>${e.toStatus}`);
    expect(steps).toEqual(["ready_for_shipment>shipped", "shipped>in_transit", "in_transit>delivered"]);
    expect(await auditActions(o.id)).toEqual(["order.shipped", "order.in_transit", "order.delivered"]);
    // BR-SHP-07: one ShipmentEvent per update, author the caller.
    const detail = shipmentSchema.parse(await (await supplierGet(sOwner.jar, shp.id)).json());
    expect(detail.events.map((e) => e.status)).toEqual(["ready", ...path.map(([s]) => s)]);
    expect(detail.events[1]).toMatchObject({ source: "supplier", author: expect.stringMatching(/^Member shp-slog-/), location: "Chattogram" });
    expect(detail.shippedAt).not.toBeNull();
    expect(detail.actions).toMatchObject({ update: false, addEvent: false, reportDelay: false, nextStatuses: [] });
    // Delivered: no more edits, delays or events.
    const upd = await patch(sOwner.jar, shp.id, { version: detail.version, vessel: "MV Late" });
    expect(upd.status).toBe(409);
    expect((await json(upd)).error.details).toMatchObject({ reason: "invalid_state_transition", entity: "shipment", attemptedAction: "update" });
    expect((await delay(sOwner.jar, shp.id, { reason: "weather", newEta: today(3) })).status).toBe(409);
    expect((await event(sOwner.jar, shp.id, "delivered")).status).toBe(409);
  });

  it("skipping states steps the order through every intermediate status, one audit + one order_events row each", async () => {
    const o = await makeOrder("ready_for_shipment");
    const s = await makeShipment(o.id, "ready");
    // Mark shipped (ready → picked_up), then straight to delivered (picked_up → delivered is a machine row).
    const r1 = shipmentEventResultSchema.parse(await (await event(sOwner.jar, s.publicId, "picked_up")).json());
    expect(r1.order).toMatchObject({ status: "shipped", steps: ["shipped"] });
    const r2 = shipmentEventResultSchema.parse(await (await event(sOwner.jar, s.publicId, "delivered")).json());
    expect(r2.order).toMatchObject({ status: "delivered", steps: ["in_transit", "delivered"] });
    expect(await auditActions(o.id)).toEqual(["order.shipped", "order.in_transit", "order.delivered"]);
    expect(await auditActions(s.id)).toEqual(["shipment.picked_up", "shipment.delivered"]);
    const evs = await orderEvents(o.id);
    expect(evs.filter((e) => e.kind === "status_changed").map((e) => e.toStatus)).toEqual(["shipped", "in_transit", "delivered"]);
    expect(evs.filter((e) => e.kind === "shipment_status").length).toBe(2);
    // BR-NOT-07: one buyer notice per event (final status), not one per order step.
    expect((await notices("shipment.status", s.publicId)).length).toBe(2 * 3);
  });

  it("Mark shipped (Picked Up) without a tracking number → Missing Tracking; adding one clears it", async () => {
    const o = await makeOrder("ready_for_shipment");
    const s = await makeShipment(o.id, "ready", { tracking: null });
    const r = shipmentEventResultSchema.parse(await (await event(sLogistics.jar, s.publicId, "picked_up")).json());
    expect(r.shipment).toMatchObject({ status: "picked_up", missingTracking: true, trackingUrl: null });
    expect(r.order.status).toBe("shipped");
    expect((await db.shipment.findUniqueOrThrow({ where: { id: s.id } })).missingTracking).toBe(true);
    const add = await patch(sLogistics.jar, s.publicId, { version: r.shipment.version, trackingNumber: "TRK-NEW-1" });
    expect(add.status).toBe(200);
    const after = shipmentSchema.parse(await add.json());
    expect(after).toMatchObject({ missingTracking: false, trackingNumber: "TRK-NEW-1", trackingUrl: "https://track.example.test/TRK-NEW-1", version: r.shipment.version + 1 });
    const row = await db.shipment.findUniqueOrThrow({ where: { id: s.id } });
    expect(row).toMatchObject({ missingTracking: false });
    expect(row.trackingAddedAt).not.toBeNull();
    expect((await auditActions(s.id)).at(-1)).toBe("shipment.tracking_added");
    expect((await orderEvents(o.id)).map((e) => e.kind)).toContain("tracking_added");
    expect((await notices("shipment.tracking_added", s.publicId)).length).toBe(3);
    // In Transit without tracking (clearing it again) is Missing Tracking too.
    await event(sLogistics.jar, s.publicId, "departed");
    await event(sLogistics.jar, s.publicId, "in_transit");
    const cur = shipmentSchema.parse(await (await supplierGet(sLogistics.jar, s.publicId)).json());
    const cleared = shipmentSchema.parse(await (await patch(sLogistics.jar, s.publicId, { version: cur.version, trackingNumber: null })).json());
    expect(cleared).toMatchObject({ status: "in_transit", missingTracking: true, trackingNumber: null });
    expect((await auditActions(s.id)).at(-1)).toBe("shipment.updated");
  });

  it("errors: not a machine row / same status 409 (entity shipment); order On Hold 409 (entity order); bad times 422", async () => {
    const o = await makeOrder("ready_for_shipment");
    const s = await makeShipment(o.id, "ready");
    const skip = await event(sOwner.jar, s.publicId, "in_transit");
    expect(skip.status).toBe(409);
    expect((await json(skip)).error.details).toMatchObject({ reason: "invalid_state_transition", entity: "shipment", currentStatus: "ready" });
    expect((await event(sOwner.jar, s.publicId, "ready")).status).toBe(409);
    const future = await event(sOwner.jar, s.publicId, "picked_up", { occurredAt: new Date(Date.now() + 60 * 60_000).toISOString() });
    expect(future.status).toBe(422);
    const early = await event(sOwner.jar, s.publicId, "picked_up", { occurredAt: new Date(Date.now() - 30 * DAY).toISOString() });
    expect(early.status).toBe(422);
    expect((await json(early)).error.details.issues[0]!.code).toBe("before_latest_event");
    expect((await event(sOwner.jar, s.publicId, "picked_up", { occurredAt: "yesterday" })).status).toBe(422);
    expect(await auditActions(s.id)).toEqual([]);

    // The form sends minutes only: a time in the latest event's minute but before its seconds is accepted and
    // stored at the latest event's instant (WF-051 "Mark shipped" right after "Create shipment").
    const sameMinute = await makeOrder("ready_for_shipment");
    const sm = await makeShipment(sameMinute.id, "ready");
    const readyAt = new Date(Math.floor(Date.now() / 60_000) * 60_000 - 60_000 + 42_000);
    await db.shipmentEvent.updateMany({ where: { shipmentId: sm.id }, data: { occurredAt: readyAt } });
    const minuteOnly = new Date(readyAt.getTime() - 42_000).toISOString();
    expect((await event(sOwner.jar, sm.publicId, "picked_up", { occurredAt: minuteOnly })).status).toBe(201);
    const stored = await db.shipmentEvent.findMany({ where: { shipmentId: sm.id }, orderBy: [{ occurredAt: "asc" }, { id: "asc" }] });
    expect(stored.map((e) => [e.status, e.occurredAt.toISOString()])).toEqual([
      ["ready", readyAt.toISOString()],
      ["picked_up", readyAt.toISOString()],
    ]);
    const prevMinute = await makeOrder("ready_for_shipment");
    const pm = await makeShipment(prevMinute.id, "ready");
    await db.shipmentEvent.updateMany({ where: { shipmentId: pm.id }, data: { occurredAt: readyAt } });
    const tooEarly = await event(sOwner.jar, pm.publicId, "picked_up", { occurredAt: new Date(readyAt.getTime() - 43_000).toISOString() });
    expect((await json(tooEarly)).error.details.issues[0]!.code).toBe("before_latest_event");

    const held = await makeOrder("on_hold");
    const hs = await makeShipment(held.id, "picked_up");
    // B-88 approved (D-31), FF_HOLD_PAUSES_TIMERS on by default: the refusal names the hold.
    const blocked = await event(sOwner.jar, hs.publicId, "departed");
    expect(blocked.status).toBe(409);
    expect((await json(blocked)).error.details).toMatchObject({ reason: "order_on_hold", entity: "order" });
    expect((await db.shipment.findUniqueOrThrow({ where: { id: hs.id } })).status).toBe("picked_up");
    // Off branch (production keeps the flag off): the machine refuses it as an invalid transition.
    await withFlag("FF_HOLD_PAUSES_TIMERS", false, async () => {
      const off = await event(sOwner.jar, hs.publicId, "departed");
      expect(off.status).toBe(409);
      expect((await json(off)).error.details).toMatchObject({ reason: "invalid_state_transition", entity: "order" });
    });
    expect((await db.shipment.findUniqueOrThrow({ where: { id: hs.id } })).status).toBe("picked_up");
  });

  it("D2: sales and viewer 403, buyer 403, another supplier 404, unknown 404", async () => {
    const o = await makeOrder("ready_for_shipment");
    const s = await makeShipment(o.id, "ready");
    expect((await event(sSales.jar, s.publicId, "picked_up")).status).toBe(403);
    expect((await event(sViewer.jar, s.publicId, "picked_up")).status).toBe(403);
    expect((await event(bOwner.jar, s.publicId, "picked_up")).status).toBe(403);
    expect((await event(sOther.jar, s.publicId, "picked_up")).status).toBe(404);
    expect((await event(sOwner.jar, "SHP-99999999", "picked_up")).status).toBe(404);
    expect((await db.shipment.findUniqueOrThrow({ where: { id: s.id } })).status).toBe("ready");
  });
});

// ---- SSHP-04 ------------------------------------------------------------------------------------------------------------
describe("SSHP-04 update (ADR-005 version)", () => {
  it("edits fields with before / after audit; a stale version is 409 stale_version with currentVersion", async () => {
    const o = await makeOrder("ready_for_shipment");
    const s = await makeShipment(o.id, "ready");
    const v1 = shipmentSchema.parse(await (await supplierGet(sOwner.jar, s.publicId)).json()).version;
    const res = await patch(sOwner.jar, s.publicId, { version: v1, vessel: "MV Fictional Star", eta: today(20), carrierId: carrierPlain.id });
    expect(res.status).toBe(200);
    const shp = shipmentSchema.parse(await res.json());
    expect(shp).toMatchObject({ vessel: "MV Fictional Star", eta: today(20), carrierName: carrierPlain.name, trackingUrl: null, version: v1 + 1 });
    const a = await db.auditLog.findFirstOrThrow({ where: { entityId: s.id, action: "shipment.updated" } });
    expect(a.before).toMatchObject({ vessel: null, carrierId: carrierLink.id });
    expect(a.after).toMatchObject({ vessel: "MV Fictional Star", eta: today(20), carrierId: carrierPlain.id });
    // Nobody is notified for plain edits.
    expect(await notices("shipment.tracking_added", s.publicId)).toEqual([]);

    const stale = await patch(sOwner.jar, s.publicId, { version: v1, vessel: "MV Other" });
    expect(stale.status).toBe(409);
    expect((await json(stale)).error.details).toMatchObject({ reason: "stale_version", currentVersion: v1 + 1 });
    expect((await db.shipment.findUniqueOrThrow({ where: { id: s.id } })).vessel).toBe("MV Fictional Star");
  });

  it("errors: only version 422, inactive carrier 422, sales 403, other supplier 404", async () => {
    const o = await makeOrder("ready_for_shipment");
    const s = await makeShipment(o.id, "ready");
    expect((await patch(sOwner.jar, s.publicId, { version: 1 })).status).toBe(422);
    expect((await patch(sOwner.jar, s.publicId, { version: 1, carrierId: carrierInactive.id })).status).toBe(422);
    expect((await patch(sSales.jar, s.publicId, { version: 1, vessel: "X" })).status).toBe(403);
    expect((await patch(sOther.jar, s.publicId, { version: 1, vessel: "X" })).status).toBe(404);
  });
});

// ---- SSHP-06 ------------------------------------------------------------------------------------------------------------
describe("SSHP-06 report delay", () => {
  it("sets the flag with reason and new ETA, notifies the buyer and Operations, writes no ShipmentEvent", async () => {
    const o = await makeOrder("shipped");
    const s = await makeShipment(o.id, "departed");
    const res = await delay(sLogistics.jar, s.publicId, { reason: "other", note: "Feeder vessel rerouted (fictional)", newEta: today(10) });
    expect(res.status).toBe(200);
    const shp = shipmentSchema.parse(await res.json());
    expect(shp).toMatchObject({ delayed: true, delayReason: "other", delayNote: "Feeder vessel rerouted (fictional)", newEta: today(10), status: "departed" });
    expect(await db.shipmentEvent.count({ where: { shipmentId: s.id } })).toBe(1); // the fixture's own event only
    expect(await auditActions(s.id)).toEqual(["shipment.delayed"]);
    expect(await orderStatus(o.id)).toBe("shipped");
    const evs = await orderEvents(o.id);
    expect(evs.map((e) => e.kind)).toEqual(["shipment_delayed"]);
    expect(evs[0]!.metadata).toMatchObject({ reason: "other", newEta: today(10), shipmentId: s.publicId });
    const toBuyer = await notices("shipment.delayed_buyer", s.publicId);
    expect(toBuyer.map((n) => n.userId).sort()).toEqual([bOwner.id, bManager.id, bViewer.id].sort());
    expect(toBuyer[0]!.data).toMatchObject({ newEta: today(10), reason: "other", orderId: o.publicId });
    const toStaff = await notices("shipment.delayed_staff", s.publicId);
    expect(toStaff.map((n) => n.userId)).toContain(opsId);
    expect(toStaff[0]!.link).toBe(`/admin/shipments/${s.publicId}`);
    // A later report replaces reason and new ETA; the buyer view shows the delay.
    shipmentSchema.parse(await (await delay(sOwner.jar, s.publicId, { reason: "port_congestion", newEta: today(12) })).json());
    const b = shipmentSchema.parse(await (await buyerGet(bViewer.jar, s.publicId)).json());
    expect(b).toMatchObject({ delayed: true, delayReason: "port_congestion", delayNote: null, newEta: today(12) });
    // BSHP-03 / SSHP-01 Delayed tabs.
    const bl = shipmentPageSchema.parse(await (await call(buyerList.GET, "/api/v1/buyer/shipments?tab=delayed", { jar: bOwner.jar })).json());
    expect(bl.items.map((i) => i.id)).toContain(s.publicId);
    const sl = supplierShipmentPageSchema.parse(await (await call(supplierList.GET, "/api/v1/supplier/shipments?tab=delayed", { jar: sViewer.jar })).json());
    expect(sl.items.map((i) => i.shipment?.id)).toContain(s.publicId);
  });

  it("errors: Other without a note 422, ETA in the past 422, unknown reason 422, sales 403, buyer B 403, other supplier 404", async () => {
    const o = await makeOrder("shipped");
    const s = await makeShipment(o.id, "picked_up");
    expect((await delay(sOwner.jar, s.publicId, { reason: "other", newEta: today(5) })).status).toBe(422);
    expect((await delay(sOwner.jar, s.publicId, { reason: "weather", newEta: today(-2) })).status).toBe(422);
    expect((await delay(sOwner.jar, s.publicId, { reason: "aliens", newEta: today(5) })).status).toBe(422);
    expect((await delay(sSales.jar, s.publicId, { reason: "weather", newEta: today(5) })).status).toBe(403);
    expect((await delay(bOther.jar, s.publicId, { reason: "weather", newEta: today(5) })).status).toBe(403);
    expect((await delay(sOther.jar, s.publicId, { reason: "weather", newEta: today(5) })).status).toBe(404);
    expect((await db.shipment.findUniqueOrThrow({ where: { id: s.id } })).delayed).toBe(false);
  });
});

// ---- BSHP-01 / SSHP-03 detail ----------------------------------------------------------------------------------------
describe("BSHP-01 / SSHP-03 detail", () => {
  it("the buyer reads its shipment with supplier ref and buyer actions; buyer B, suppliers and bad ids get 404 / 403", async () => {
    const o = await makeOrder("in_transit");
    const s = await makeShipment(o.id, "in_transit", { tracking: null });
    const owner = shipmentSchema.parse(await (await buyerGet(bOwner.jar, s.publicId)).json());
    expect(owner).toMatchObject({ id: s.publicId, orderId: o.publicId, missingTracking: true, buyer: null, buyerInfo: null, notes: null, incidents: null, exception: null });
    expect(owner.supplier?.id).toMatch(/^SUP-/);
    expect(owner.actions).toMatchObject({ remindSupplier: true, confirmDelivery: true, update: false, addEvent: false, reportDelay: false });
    const viewer = shipmentSchema.parse(await (await buyerGet(bViewer.jar, s.publicId)).json());
    expect(viewer.actions).toMatchObject({ remindSupplier: false, confirmDelivery: false });
    // T4-35b: the staff-only flags are false on the party views.
    expect(owner.actions).toMatchObject({ nudge: false, nudgeSupplier: false, nudgeBuyer: false, hold: false });
    expect((await buyerGet(bOther.jar, s.publicId)).status).toBe(404);
    expect((await buyerGet(bOwner.jar, "SHP-99999999")).status).toBe(404);
    expect((await buyerGet(bOwner.jar, "nope")).status).toBe(404);
    expect((await buyerGet(sOwner.jar, s.publicId)).status).toBe(403);
    expect((await buyerGet(new Jar(), s.publicId)).status).toBe(401);
  });

  it("supplier roles: sales and viewer read (no write actions, no next statuses); another supplier 404; buyer 403", async () => {
    const o = await makeOrder("shipped");
    const s = await makeShipment(o.id, "picked_up");
    const sales = shipmentSchema.parse(await (await supplierGet(sSales.jar, s.publicId)).json());
    expect(sales.actions).toMatchObject({ update: false, addEvent: false, reportDelay: false, nextStatuses: [] });
    expect(sales.buyerInfo?.company.name).toMatch(/shpA/);
    expect(sales.delivery).toMatchObject({ confirmedAt: null, deliveredAt: null, remindBuyerFrom: null });
    const logistics = shipmentSchema.parse(await (await supplierGet(sLogistics.jar, s.publicId)).json());
    expect(logistics.actions.nextStatuses).toEqual(expect.arrayContaining(["at_origin_port", "departed", "delivered"]));
    expect(logistics.actions.nextStatuses).not.toContain("in_transit");
    expect((await supplierGet(sOther.jar, s.publicId)).status).toBe(404);
    expect((await supplierGet(bOwner.jar, s.publicId)).status).toBe(403);
  });
});

// ---- BSHP-02 remind supplier ------------------------------------------------------------------------------------------
describe("BSHP-02 remind supplier (BR-SHP-05; BR-NOT-22 FF_REMINDER_LIMITS)", () => {
  it("flag off: owner / manager remind the supplier's write members; repeats are allowed; audit, timeline, last_buyer_reminder_at", async () => {
    await setFlag("FF_REMINDER_LIMITS", false);
    const o = await makeOrder("shipped");
    const s = await makeShipment(o.id, "picked_up", { tracking: null });
    const res = await remind(bOwner.jar, s.publicId);
    expect(res.status).toBe(200);
    const r = reminderResultSchema.parse(await res.json());
    expect(r.recipientCount).toBe(3); // owner, manager, logistics hold supplier.shipments.write
    expect(r.nextAllowedAt).toBeNull();
    const sent = await notices("shipment.reminder_supplier", s.publicId);
    expect(sent.length).toBe(3);
    expect(sent.map((n) => n.userId)).toEqual(expect.arrayContaining([sOwner.id, sLogistics.id]));
    expect(sent.map((n) => n.userId)).not.toContain(sSales.id);
    expect(sent[0]!.link).toBe(`/supplier/shipments/${s.publicId}`);
    expect((await remind(bManager.jar, s.publicId)).status).toBe(200);
    expect(await auditActions(s.id)).toEqual(["shipment.reminded", "shipment.reminded"]);
    expect((await orderEvents(o.id)).map((e) => e.kind)).toEqual(["reminder_sent", "reminder_sent"]);
    expect((await db.shipment.findUniqueOrThrow({ where: { id: s.id } })).lastBuyerReminderAt).not.toBeNull();
  });

  it("flag on: a second reminder within 24 h is 429 reminder_too_soon with Retry-After; nextAllowedAt is set", async () => {
    await setFlag("FF_REMINDER_LIMITS", true);
    try {
      const o = await makeOrder("in_transit");
      const s = await makeShipment(o.id, "in_transit", { tracking: null });
      const first = reminderResultSchema.parse(await (await remind(bOwner.jar, s.publicId)).json());
      expect(new Date(first.nextAllowedAt!).getTime() - new Date(first.sentAt).getTime()).toBe(DAY);
      const again = await remind(bManager.jar, s.publicId);
      expect(again.status).toBe(429);
      expect(Number(again.headers.get("retry-after"))).toBeGreaterThan(0);
      expectError(await json(again), "RATE_LIMITED", "reminder_too_soon");
      expect(await auditActions(s.id)).toEqual(["shipment.reminded"]);
      // A day later the reminder is allowed again.
      await db.shipment.update({ where: { id: s.id }, data: { lastBuyerReminderAt: new Date(Date.now() - DAY - 1000) } });
      expect((await remind(bManager.jar, s.publicId)).status).toBe(200);
    } finally {
      await setFlag("FF_REMINDER_LIMITS", false);
    }
  });

  it("errors: not Missing Tracking 409 requirements_not_met; viewer 403; supplier 403; buyer B 404", async () => {
    const o = await makeOrder("shipped");
    const tracked = await makeShipment(o.id, "picked_up");
    const notMissing = await remind(bOwner.jar, tracked.publicId);
    expect(notMissing.status).toBe(409);
    expectError(await json(notMissing), "CONFLICT", "requirements_not_met");
    const o2 = await makeOrder("ready_for_shipment");
    const ready = await makeShipment(o2.id, "ready", { tracking: null });
    expect((await remind(bOwner.jar, ready.publicId)).status).toBe(409);
    const o3 = await makeOrder("shipped");
    const missing = await makeShipment(o3.id, "departed", { tracking: null });
    expect((await remind(bViewer.jar, missing.publicId)).status).toBe(403);
    expect((await remind(sOwner.jar, missing.publicId)).status).toBe(403);
    expect((await remind(bOther.jar, missing.publicId)).status).toBe(404);
    expect(await auditActions(missing.id)).toEqual([]);
  });
});

// ---- BSHP-03 / SSHP-01 lists --------------------------------------------------------------------------------------------
describe("BSHP-03 / SSHP-01 lists", () => {
  let fx: Record<string, { id: string; publicId: string; orderPublicId: string }>;
  beforeAll(async () => {
    // A fresh buyer / supplier pair so the counts are exact.
    const tag = randomUUID().slice(0, 8);
    const buyer = (await makeBuyerCompany(`shpL-${tag}`)).id;
    const sup = await makeSupplier(`l-${tag}`);
    const mk = async (name: string, orderStatus: OrderStatus, shp: ShipmentStatus | null, o: { tracking?: string | null; delayed?: boolean } = {}) => {
      const order = await makeOrder(orderStatus, { buyer, supplier: sup });
      const s = shp ? await makeShipment(order.id, shp, o) : null;
      return [name, { id: s?.id ?? order.id, publicId: s?.publicId ?? order.publicId, orderPublicId: order.publicId }] as const;
    };
    fx = Object.fromEntries([
      await mk("toPrepare", "accepted", null),
      await mk("processing", "processing", null),
      await mk("readyNoShp", "ready_for_shipment", null),
      await mk("ready", "ready_for_shipment", "ready"),
      await mk("shipped", "shipped", "picked_up", { tracking: null }),
      await mk("transit", "in_transit", "arrived", { delayed: true }),
      await mk("delivered", "delivered", "delivered"),
    ]);
    listBuyer = await buyerMemberOf(buyer, "viewer", `shpl-bv-${tag}`);
    listSupplier = await memberOf(sup, "finance", `shpl-sf-${tag}`);
  });
  let listBuyer: Buyer;
  let listSupplier: Member;
  const bList = (qs: string) => call(buyerList.GET, `/api/v1/buyer/shipments${qs}`, { jar: listBuyer.jar });
  const sList = (qs: string) => call(supplierList.GET, `/api/v1/supplier/shipments${qs}`, { jar: listSupplier.jar });

  it("BSHP-03 tabs and counts (D9), q, cursor pages; buyer B sees none of them", async () => {
    const all = shipmentPageSchema.parse(await (await bList("")).json());
    expect(all.counts).toEqual({ all: 4, active: 3, delayed: 1, missing_tracking: 1, delivered: 1 });
    expect(all.items.length).toBe(4);
    expect(all.items.every((i) => i.buyer === null && i.supplier !== null)).toBe(true);
    const tab = async (t: string) => shipmentPageSchema.parse(await (await bList(`?tab=${t}`)).json()).items.map((i) => i.id);
    expect(await tab("missing_tracking")).toEqual([fx.shipped!.publicId]);
    expect(await tab("delayed")).toEqual([fx.transit!.publicId]);
    expect(await tab("delivered")).toEqual([fx.delivered!.publicId]);
    expect((await tab("active")).sort()).toEqual([fx.ready!.publicId, fx.shipped!.publicId, fx.transit!.publicId].sort());
    const q = shipmentPageSchema.parse(await (await bList(`?q=${fx.transit!.orderPublicId}`)).json());
    expect(q.items.map((i) => i.id)).toEqual([fx.transit!.publicId]);
    expect(q.counts.all).toBe(1);
    const p1 = shipmentPageSchema.parse(await (await bList("?limit=3")).json());
    expect(p1.items.length).toBe(3);
    const p2 = shipmentPageSchema.parse(await (await bList(`?limit=3&cursor=${p1.nextCursor}`)).json());
    expect(p2.nextCursor).toBeNull();
    expect(new Set([...p1.items, ...p2.items].map((i) => i.id)).size).toBe(4);
    expect((await bList("?tab=bogus")).status).toBe(422);
    const other = shipmentPageSchema.parse(await (await call(buyerList.GET, "/api/v1/buyer/shipments", { jar: bOther.jar })).json());
    expect(other.items.map((i) => i.id)).not.toContain(fx.ready!.publicId);
    expect((await call(buyerList.GET, "/api/v1/buyer/shipments", { jar: sOwner.jar })).status).toBe(403);
  });

  it("SSHP-01 tabs (D4: To prepare = Accepted / Processing without a shipment) with counts; other supplier sees none", async () => {
    const first = supplierShipmentPageSchema.parse(await (await sList("")).json());
    expect(first.counts).toEqual({ to_prepare: 2, ready: 2, shipped: 1, in_transit: 1, delayed: 1, delivered: 1 });
    expect(first.items.map((i) => i.order.id).sort()).toEqual([fx.toPrepare!.publicId, fx.processing!.publicId].sort());
    expect(first.items.every((i) => i.shipment === null && i.order.destination === "Hamburg, DE")).toBe(true);
    const tab = async (t: string) => supplierShipmentPageSchema.parse(await (await sList(`?tab=${t}`)).json()).items;
    const ready = await tab("ready");
    expect(ready.map((i) => i.order.id).sort()).toEqual([fx.readyNoShp!.publicId, fx.ready!.orderPublicId].sort());
    expect(ready.find((i) => i.order.id === fx.readyNoShp!.publicId)?.shipment).toBeNull();
    expect(ready.find((i) => i.order.id === fx.ready!.orderPublicId)?.shipment?.id).toBe(fx.ready!.publicId);
    const shipped = await tab("shipped");
    expect(shipped.map((i) => i.shipment?.id)).toEqual([fx.shipped!.publicId]);
    expect(shipped[0]!.shipment).toMatchObject({ missingTracking: true, supplier: null });
    expect(shipped[0]!.order.buyer.companyName).toMatch(/shpL/);
    expect((await tab("in_transit")).map((i) => i.shipment?.id)).toEqual([fx.transit!.publicId]);
    expect((await tab("delivered")).map((i) => i.shipment?.id)).toEqual([fx.delivered!.publicId]);
    const q = supplierShipmentPageSchema.parse(await (await sList(`?tab=shipped&q=${fx.shipped!.publicId}`)).json());
    expect(q.counts).toMatchObject({ shipped: 1, to_prepare: 0, delivered: 0 });
    const other = supplierShipmentPageSchema.parse(await (await call(supplierList.GET, "/api/v1/supplier/shipments?tab=ready", { jar: sOther.jar })).json());
    expect(other.items).toEqual([]);
    expect((await call(supplierList.GET, "/api/v1/supplier/shipments", { jar: bOwner.jar })).status).toBe(403);
  });
});
