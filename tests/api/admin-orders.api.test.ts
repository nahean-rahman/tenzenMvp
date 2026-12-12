// T4-21 AORD-01…08, AORD-10…13 (WF-068 / WF-069 / WF-091; BR-ORD-08…11, BR-ORD-23, BR-FIN-11/12, CTO D3, D12, ADR-010).
// Real route handlers against the real database. Every response is parsed with the shared contract schemas (strict),
// so a DTO that drifts from docs/api/openapi.yaml fails here.
//
// Rows use dates relative to now (deadlines in the future unless a test needs an overdue one), so the cron files'
// 1990s / 2001 windows never reach them; list assertions are scoped to this file's buyer company (`buyerId`).
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  adminOrderLifecycleSchema,
  adminOrderPageSchema,
  adminOrderSchema,
  orderFlagSchema,
  orderNoteResultSchema,
  type OrderStatus,
  type PaymentStatus,
  type ShipmentStatus,
  type StaffRole,
} from "@tenzen/shared";
import { GET as listRoute } from "../../apps/web/src/app/api/v1/admin/orders/route";
import { GET as lifecycleRoute } from "../../apps/web/src/app/api/v1/admin/orders/lifecycle/route";
import { GET as detailRoute } from "../../apps/web/src/app/api/v1/admin/orders/[orderId]/route";
import { POST as forceRoute } from "../../apps/web/src/app/api/v1/admin/orders/[orderId]/force-status/route";
import { POST as extendRoute } from "../../apps/web/src/app/api/v1/admin/orders/[orderId]/extend-deadline/route";
import { POST as holdRoute } from "../../apps/web/src/app/api/v1/admin/orders/[orderId]/hold/route";
import { POST as releaseRoute } from "../../apps/web/src/app/api/v1/admin/orders/[orderId]/release-hold/route";
import { POST as cancelRoute } from "../../apps/web/src/app/api/v1/admin/orders/[orderId]/cancel/route";
import { POST as flagRoute } from "../../apps/web/src/app/api/v1/admin/orders/[orderId]/flags/route";
import { POST as clearRoute } from "../../apps/web/src/app/api/v1/admin/orders/[orderId]/flags/[flagId]/clear/route";
import { POST as noteRoute } from "../../apps/web/src/app/api/v1/admin/orders/[orderId]/notes/route";
import { POST as reassignRoute } from "../../apps/web/src/app/api/v1/admin/orders/[orderId]/shipments/[shipmentId]/reassign/route";
import { advanceClock, resetClock } from "../../apps/web/src/server/clock";
import { resetFlagCache } from "../../apps/web/src/server/flags";
import { call, db, json, type Jar } from "./_helpers";
import { buyerMemberOf, makeBuyerCompany } from "./_buyer";
import { supplier as makeSupplier } from "./_catalog";
import { auditActions, staffWith2fa, staffWithout2fa } from "./_staff";
import { withFlag } from "./_verification";

afterEach(() => {
  resetClock();
  resetFlagCache();
});
afterAll(async () => db.$disconnect());

const DAY = 86_400_000;
const ROLES: StaffRole[] = ["super_admin", "verification", "moderator", "operations", "finance", "disputes", "support"];
type Staff = Awaited<ReturnType<typeof staffWith2fa>>;
const staff: Partial<Record<StaffRole, Staff>> = {};
const S = (r: StaffRole) => staff[r]!;
let no2fa: Awaited<ReturnType<typeof staffWithout2fa>>;
let buyerCo: { id: string; publicId: string };
let buyer: Awaited<ReturnType<typeof buyerMemberOf>>;
let sup: { id: string; publicId: string };

beforeAll(async () => {
  for (const r of ROLES) staff[r] = await staffWith2fa([r], `aord-${r}`);
  no2fa = await staffWithout2fa(["operations"], "aord-no2fa");
  buyerCo = await makeBuyerCompany(`aord-${randomUUID().slice(0, 6)}`);
  buyer = await buyerMemberOf(buyerCo.id, "owner", `aord-${randomUUID().slice(0, 6)}`);
  sup = await makeSupplier({ legalName: `AORD Supplier ${randomUUID().slice(0, 6)} Ltd (fictional)` });
}, 120_000);

// ---- fixtures -----------------------------------------------------------------------------------------------------
interface OrderOver {
  acceptanceDeadline?: Date | null;
  onHoldFromStatus?: OrderStatus;
  inquiryId?: string | null;
  supplierId?: string;
  hasOpenDispute?: boolean;
  deliveredAt?: Date;
  currency?: string;
}

async function makeOrder(status: OrderStatus, over: OrderOver = {}) {
  const at = new Date();
  const delivered = status === "delivered" || (status === "on_hold" && over.onHoldFromStatus === "delivered");
  return db.order.create({
    data: {
      id: randomUUID(),
      buyerCompanyId: buyerCo.id,
      supplierId: over.supplierId ?? sup.id,
      createdById: buyer.id,
      placedByUserId: status === "draft" ? null : buyer.id,
      inquiryId: over.inquiryId ?? null,
      status,
      subtotalMinor: 240_000n,
      shippingCostMinor: 10_000n,
      totalMinor: 250_000n,
      currency: over.currency ?? "USD",
      fxRateToUsd: "1",
      hasOpenDispute: over.hasOpenDispute ?? false,
      submittedAt: status === "draft" ? null : at,
      acceptanceDeadline:
        over.acceptanceDeadline !== undefined ? over.acceptanceDeadline : status === "draft" ? null : new Date(at.getTime() + 5 * DAY),
      acceptedAt: ["draft", "pending_supplier_acceptance"].includes(status) ? null : at,
      onHoldFromStatus: status === "on_hold" ? (over.onHoldFromStatus ?? "processing") : null,
      onHoldAt: status === "on_hold" ? at : null,
      onHoldReason: status === "on_hold" ? "Fixture hold" : null,
      deliveredAt: delivered ? (over.deliveredAt ?? at) : null,
      autoConfirmDueAt: delivered ? new Date((over.deliveredAt ?? at).getTime() + 7 * DAY) : null,
      items: { create: { position: 0, name: "Jute shopping bags (fictional)", quantity: 2000, unit: "pcs", unitPriceMinor: 120n, lineTotalMinor: 240_000n } },
    },
  });
}
const makeShipment = (orderId: string, status: ShipmentStatus, o: { tracking?: string | null; delayed?: boolean } = {}) =>
  db.shipment.create({
    data: {
      id: randomUUID(),
      orderId,
      method: "sea_fcl",
      status,
      trackingNumber: o.tracking === undefined ? "MSKU1234567" : o.tracking,
      delayed: o.delayed ?? false,
      delayedAt: o.delayed ? new Date() : null,
      delayReason: o.delayed ? "port_congestion" : null,
    },
  });
const makePayment = (orderId: string, status: PaymentStatus = "awaiting") =>
  db.payment.create({ data: { id: randomUUID(), orderId, amountMinor: 250_000n, currency: "USD", status } });

const orderRow = (id: string) => db.order.findUniqueOrThrow({ where: { id } });
const p = (orderId: string, extra: Record<string, string> = {}) => ({ orderId, ...extra });
const post = (h: typeof holdRoute, jar: Jar, path: string, params: Record<string, string>, body?: unknown, headers: Record<string, string> = {}) =>
  call(h, path, { jar, method: "POST", params, body: body ?? {}, headers });
const detail = async (jar: Jar, publicId: string) => call(detailRoute, `/api/v1/admin/orders/${publicId}`, { jar, params: p(publicId) });
const list = async (jar: Jar, q = "") => call(listRoute, `/api/v1/admin/orders?buyerId=${buyerCo.publicId}&limit=100${q}`, { jar });
const reason = "Checked with the supplier by phone";

// ---- access -------------------------------------------------------------------------------------------------------
describe("access: staff roles, 2FA, idle timeout", () => {
  it("every staff role may read the monitor, the lifecycle and the detail; non-staff 403; no 2FA 403; idle 401", async () => {
    const o = await makeOrder("pending_supplier_acceptance");
    for (const r of ROLES) {
      expect((await list(S(r).jar)).status, r).toBe(200);
      expect((await call(lifecycleRoute, "/api/v1/admin/orders/lifecycle", { jar: S(r).jar })).status, r).toBe(200);
      expect((await detail(S(r).jar, o.publicId)).status, r).toBe(200);
    }
    const anon = await call(listRoute, "/api/v1/admin/orders");
    expect(anon.status).toBe(401);
    expect((await list(buyer.jar)).status).toBe(403);
    const r2 = await list(no2fa.jar);
    expect(r2.status).toBe(403);
    expect((await json(r2)).error.details.reason).toBe("two_factor_required");
    const ops = await staffWith2fa(["operations"], "aord-idle");
    advanceClock(31 * 60_000);
    const idle = await list(ops.jar);
    expect(idle.status).toBe(401);
    expect((await json(idle)).error.details.reason).toBe("session_idle_timeout");
  });

  it("unknown, malformed and buyer cart Draft ids are 404; a converted Draft (inquiry) is visible", async () => {
    const cart = await makeOrder("draft");
    const jar = S("operations").jar;
    expect((await detail(jar, cart.publicId)).status).toBe(404);
    expect((await detail(jar, "ORD-99999999")).status).toBe(404);
    expect((await detail(jar, "not-an-id")).status).toBe(404);
    const inquiry = await db.inquiry.create({
      data: { id: randomUUID(), buyerCompanyId: buyerCo.id, supplierId: sup.id, createdById: buyer.id, status: "converted_order" as never },
    });
    const converted = await makeOrder("draft", { inquiryId: inquiry.id });
    expect((await detail(jar, converted.publicId)).status).toBe(200);
    const page = adminOrderPageSchema.parse(await json(await list(jar, "&status=draft")));
    expect(page.items.map((i) => i.id)).toContain(converted.publicId);
    expect(page.items.map((i) => i.id)).not.toContain(cart.publicId);
    // Writes on a cart Draft are 404 too.
    expect((await post(holdRoute, jar, `/api/v1/admin/orders/${cart.publicId}/hold`, p(cart.publicId), { reason })).status).toBe(404);
  });
});

// ---- AORD-01 / AORD-03 --------------------------------------------------------------------------------------------
describe("AORD-01 monitor (CTO D3 signals)", () => {
  it("derived signals with FF_ORDER_EXCEPTION_RULES on (B-84 approved, D-31); approved signals only with it off; attention sort puts signals first", async () => {
    const jar = S("support").jar;
    const plain = await makeOrder("processing");
    const soon = await makeOrder("pending_supplier_acceptance", { acceptanceDeadline: new Date(Date.now() + 24 * 3_600_000) });
    const held = await makeOrder("on_hold", { onHoldFromStatus: "processing" });
    const disputed = await makeOrder("in_transit", { hasOpenDispute: true });
    const awaiting = await makeOrder("delivered");
    const transit = await makeOrder("in_transit");
    await makeShipment(transit.id, "in_transit", { tracking: null });
    const delayed = await makeOrder("shipped");
    await makeShipment(delayed.id, "departed", { delayed: true });
    const flagged = await makeOrder("accepted");
    expect((await post(flagRoute, S("operations").jar, `/api/v1/admin/orders/${flagged.publicId}/flags`, p(flagged.publicId), { type: "production_delay", note: "Factory reported a delay" })).status).toBe(201);
    const suspended = await makeSupplier({ status: "suspended" });
    const ofSuspended = await makeOrder("processing", { supplierId: suspended.id });

    const page = adminOrderPageSchema.parse(await json(await list(jar)));
    const sig = (id: string) => page.items.find((i) => i.id === id)?.signals;
    expect(sig(plain.publicId)).toEqual([]);
    expect(sig(soon.publicId)).toEqual(["late_acceptance"]); // derived (B-84, FF_ORDER_EXCEPTION_RULES on by default)
    expect(sig(held.publicId)).toEqual(["on_hold"]);
    // document_missing is derived (B-84): an order Shipped or later with no B/L or AWB document.
    expect(sig(disputed.publicId)).toEqual(["disputed", "document_missing"]);
    expect(sig(awaiting.publicId)).toEqual(["awaiting_confirmation", "document_missing"]);
    expect(sig(transit.publicId)).toEqual(["missing_tracking", "document_missing"]);
    expect(sig(delayed.publicId)).toEqual(["shipment_delayed", "document_missing"]);
    expect(sig(flagged.publicId)).toEqual(["flagged"]);
    expect(page.items.find((i) => i.id === flagged.publicId)!.openFlagCount).toBe(1);
    expect(sig(ofSuspended.publicId)).toEqual(["supplier_suspended"]);
    expect(page.items.find((i) => i.id === ofSuspended.publicId)!.supplier.status).toBe("suspended");
    // Attention: every order with a signal comes before every order without one.
    const firstPlain = page.items.findIndex((i) => i.signals.length === 0);
    expect(page.items.slice(firstPlain).every((i) => i.signals.length === 0)).toBe(true);
    expect(page.signalCounts.on_hold).toBeGreaterThanOrEqual(1);
    expect(page.statusCounts.processing).toBeGreaterThanOrEqual(2);
    // Totals are visible to every staff role (BR-FIN-12); the summary carries no payment amount.
    expect(page.items.find((i) => i.id === plain.publicId)!.total).toEqual({ amountMinor: 250_000, currency: "USD" });

    // Filters.
    const onlyHeld = adminOrderPageSchema.parse(await json(await list(jar, "&signal=on_hold")));
    expect(onlyHeld.items.map((i) => i.id)).toEqual([held.publicId]);
    const byStatus = adminOrderPageSchema.parse(await json(await list(jar, "&status=delivered&status=on_hold")));
    expect(byStatus.items.map((i) => i.id).sort()).toEqual([awaiting.publicId, held.publicId].sort());
    const byQ = adminOrderPageSchema.parse(await json(await list(jar, `&q=${plain.publicId}`)));
    expect(byQ.items.map((i) => i.id)).toEqual([plain.publicId]);
    const byFlag = adminOrderPageSchema.parse(await json(await list(jar, "&flagType=production_delay")));
    expect(byFlag.items.map((i) => i.id)).toEqual([flagged.publicId]);
    expect(adminOrderPageSchema.parse(await json(await list(jar, "&disputed=true"))).items.map((i) => i.id)).toEqual([disputed.publicId]);
    const paged = await json(await call(listRoute, `/api/v1/admin/orders?buyerId=${buyerCo.publicId}&sort=created_desc&limit=2`, { jar }));
    expect(paged.items).toHaveLength(2);
    expect(paged.nextCursor).toEqual(expect.any(String));
    expect((await list(jar, "&signal=bogus")).status).toBe(422);

    // Off branch (production keeps FF_ORDER_EXCEPTION_RULES off): only the approved CTO D3 signals, no late_acceptance.
    await withFlag("FF_ORDER_EXCEPTION_RULES", false, async () => {
      const off = adminOrderPageSchema.parse(await json(await list(jar)));
      expect(off.items.find((i) => i.id === soon.publicId)!.signals).toEqual([]);
      expect(off.items.find((i) => i.id === held.publicId)!.signals).toEqual(["on_hold"]);
      expect(off.items.find((i) => i.id === disputed.publicId)!.signals).toEqual(["disputed"]);
      expect(off.items.find((i) => i.id === awaiting.publicId)!.signals).toEqual(["awaiting_confirmation"]);
      expect(off.items.find((i) => i.id === transit.publicId)!.signals).toEqual(["missing_tracking"]);
      expect(off.items.find((i) => i.id === delayed.publicId)!.signals).toEqual(["shipment_delayed"]);
    });
  });

  it("AORD-03 lifecycle: counts and the fixed 5 / 7 / 3-day rules; editable only with FF_EDITABLE_ORDER_RULES", async () => {
    const jar = S("moderator").jar;
    await makeOrder("payment_cleared");
    const body = adminOrderLifecycleSchema.parse(await json(await call(lifecycleRoute, "/api/v1/admin/orders/lifecycle", { jar })));
    expect(body.rules).toEqual({ autoCancelDays: 5, autoConfirmDays: 7, clearanceDays: 3, editable: false });
    expect(body.statusCounts.payment_cleared).toBeGreaterThanOrEqual(1);
    await withFlag("FF_EDITABLE_ORDER_RULES", true, async () => {
      const on = adminOrderLifecycleSchema.parse(await json(await call(lifecycleRoute, "/api/v1/admin/orders/lifecycle", { jar })));
      expect(on.rules.editable).toBe(true);
    });
  });

  it("D12 (UX-5): a Pending order past its deadline counts and filters as Cancelled on the monitor and the lifecycle map", async () => {
    const jar = S("operations").jar;
    const life = async () => adminOrderLifecycleSchema.parse(await json(await call(lifecycleRoute, "/api/v1/admin/orders/lifecycle", { jar }))).statusCounts;
    const monitor = async (q = "") => adminOrderPageSchema.parse(await json(await list(jar, q)));
    const [lifeBefore, monBefore] = [await life(), (await monitor()).statusCounts];
    const late = await makeOrder("pending_supplier_acceptance", { acceptanceDeadline: new Date(Date.now() - 60_000) });
    const [lifeAfter, monAfter] = [await life(), (await monitor()).statusCounts];
    expect(lifeAfter.pending_supplier_acceptance).toBe(lifeBefore.pending_supplier_acceptance);
    expect(lifeAfter.cancelled).toBe(lifeBefore.cancelled! + 1);
    expect(monAfter.pending_supplier_acceptance ?? 0).toBe(monBefore.pending_supplier_acceptance ?? 0);
    expect(monAfter.cancelled ?? 0).toBe((monBefore.cancelled ?? 0) + 1);
    expect((await monitor("&status=pending_supplier_acceptance")).items.map((i) => i.id)).not.toContain(late.publicId);
    expect((await monitor("&status=cancelled")).items.find((i) => i.id === late.publicId)).toMatchObject({
      status: "pending_supplier_acceptance",
      effectiveStatus: "cancelled",
    });
  });
});

// ---- AORD-02 ------------------------------------------------------------------------------------------------------
describe("AORD-02 detail (BR-FIN-11 masking, actions per role)", () => {
  it("payment amounts only for finance-amount roles; totals for everyone; actions follow the permissions", async () => {
    const o = await makeOrder("accepted");
    await makePayment(o.id);
    for (const r of ROLES) {
      const d = adminOrderSchema.parse(await json(await detail(S(r).jar, o.publicId)));
      const seesAmounts = ["super_admin", "finance", "disputes"].includes(r);
      expect(d.payment!.masked, r).toBe(!seesAmounts);
      expect(d.payment!.amount, r).toEqual(seesAmounts ? { amountMinor: 250_000, currency: "USD" } : null);
      expect(d.total).toEqual({ amountMinor: 250_000, currency: "USD" });
      expect(d.linkedDisputes).toEqual([]);
      expect(d.linkedTickets).toEqual([]);
      const intervene = ["super_admin", "operations"].includes(r);
      const hold = ["super_admin", "operations", "disputes"].includes(r);
      expect(d.actions, r).toEqual({
        forceStatus: intervene,
        extendDeadline: false,
        hold,
        releaseHold: false,
        cancel: intervene,
        unlockDocuments: false,
        addFlag: intervene,
        addNote: hold,
        reassignShipment: false,
      });
    }
    const d = adminOrderSchema.parse(await json(await detail(S("operations").jar, o.publicId)));
    expect(d.buyer.id).toBe(buyerCo.publicId);
    expect(d.buyerInfo.company.id).toBe(buyerCo.publicId);
    expect(d.buyerInfo.contact?.name).toMatch(/^Buyer aord-/);
    expect(d.supplier).toMatchObject({ id: sup.publicId, status: "active" });
  });
});

// ---- AORD-04…08 ---------------------------------------------------------------------------------------------------
describe("AORD-04 force status", () => {
  it("Operations forces with reason and before / after audit; Disputes 403; same status and on_hold 409; overdue order still forceable", async () => {
    const o = await makeOrder("pending_supplier_acceptance");
    const path = `/api/v1/admin/orders/${o.publicId}/force-status`;
    expect((await post(forceRoute, S("disputes").jar, path, p(o.publicId), { toStatus: "processing", reason })).status).toBe(403);
    expect((await post(forceRoute, S("finance").jar, path, p(o.publicId), { toStatus: "processing", reason })).status).toBe(403);
    expect((await post(forceRoute, S("operations").jar, path, p(o.publicId), { toStatus: "processing" })).status).toBe(422);
    expect((await post(forceRoute, S("operations").jar, path, p(o.publicId), { toStatus: "on_hold", reason })).status).toBe(409);
    expect((await post(forceRoute, S("operations").jar, path, p(o.publicId), { toStatus: "pending_supplier_acceptance", reason })).status).toBe(409);
    const r = await post(forceRoute, S("operations").jar, path, p(o.publicId), { toStatus: "processing", reason });
    expect(r.status).toBe(200);
    expect(adminOrderSchema.parse(await json(r)).status).toBe("processing");
    const a = await db.auditLog.findFirstOrThrow({ where: { entityId: o.id, action: "order.status_forced" } });
    expect(a.before).toEqual({ status: "pending_supplier_acceptance" });
    expect(a.after).toEqual({ status: "processing" });
    expect(a.metadata).toMatchObject({ reason });

    const overdue = await makeOrder("pending_supplier_acceptance", { acceptanceDeadline: new Date(Date.now() - 60_000) });
    const f = await post(forceRoute, S("super_admin").jar, `/api/v1/admin/orders/${overdue.publicId}/force-status`, p(overdue.publicId), { toStatus: "accepted", reason });
    expect(f.status).toBe(200);
    expect((await orderRow(overdue.id)).status).toBe("accepted");
  });
});

describe("AORD-05 extend deadline", () => {
  it("future deadline only; passed deadline 409 (D12); not pending 409; 14-day cap with FF_ORDER_CHANGE_REQUESTS (approved, D-31)", async () => {
    const o = await makeOrder("pending_supplier_acceptance");
    const path = `/api/v1/admin/orders/${o.publicId}/extend-deadline`;
    const current = (await orderRow(o.id)).acceptanceDeadline!;
    const plus = (days: number) => new Date(current.getTime() + days * DAY).toISOString();
    expect((await post(extendRoute, S("disputes").jar, path, p(o.publicId), { newDeadline: plus(1), reason })).status).toBe(403);
    expect((await post(extendRoute, S("operations").jar, path, p(o.publicId), { newDeadline: new Date(Date.now() - DAY).toISOString(), reason })).status).toBe(422);
    expect((await post(extendRoute, S("operations").jar, path, p(o.publicId), { newDeadline: "tomorrow", reason })).status).toBe(422);
    // B-10 approved (D-31): FF_ORDER_CHANGE_REQUESTS is on by default, so Extend is capped at 14 days.
    const tooLong = await post(extendRoute, S("operations").jar, path, p(o.publicId), { newDeadline: plus(15), reason });
    expect(tooLong.status).toBe(422);
    expect((await json(tooLong)).error.details.issues[0].code).toBe("extension_too_long");
    expect((await post(extendRoute, S("operations").jar, path, p(o.publicId), { newDeadline: plus(14), reason })).status).toBe(200);
    // Off branch (production keeps the flag off until launch): any future date is accepted.
    const later = (await orderRow(o.id)).acceptanceDeadline!;
    await withFlag("FF_ORDER_CHANGE_REQUESTS", false, async () => {
      const r = await post(extendRoute, S("operations").jar, path, p(o.publicId), { newDeadline: new Date(later.getTime() + 20 * DAY).toISOString(), reason });
      expect(r.status).toBe(200);
    });
    const row = await orderRow(o.id);
    expect(row.acceptanceDeadline!.getTime()).toBe(later.getTime() + 20 * DAY);
    expect(row.deadlineExtendedReason).toBe(reason);
    expect((await auditActions(o.id)).filter((x) => x === "order.deadline_extended")).toHaveLength(2);

    const overdue = await makeOrder("pending_supplier_acceptance", { acceptanceDeadline: new Date(Date.now() - 60_000) });
    const late = await post(extendRoute, S("operations").jar, `/api/v1/admin/orders/${overdue.publicId}/extend-deadline`, p(overdue.publicId), { newDeadline: new Date(Date.now() + DAY).toISOString(), reason });
    expect(late.status).toBe(409);
    expect((await json(late)).error.details.effectiveStatus).toBe("cancelled");
    const acc = await makeOrder("accepted");
    expect((await post(extendRoute, S("operations").jar, `/api/v1/admin/orders/${acc.publicId}/extend-deadline`, p(acc.publicId), { newDeadline: new Date(Date.now() + DAY).toISOString(), reason })).status).toBe(409);
  });
});

describe("AORD-06 / AORD-07 hold and release", () => {
  it("Disputes may hold (200) and release to the stored status; other target 409; twice 409; verification 403; overdue 409", async () => {
    const o = await makeOrder("processing");
    const hold = `/api/v1/admin/orders/${o.publicId}/hold`;
    const release = `/api/v1/admin/orders/${o.publicId}/release-hold`;
    expect((await post(holdRoute, S("verification").jar, hold, p(o.publicId), { reason })).status).toBe(403);
    expect((await post(holdRoute, S("support").jar, hold, p(o.publicId), { reason })).status).toBe(403);
    const h = await post(holdRoute, S("disputes").jar, hold, p(o.publicId), { reason });
    expect(h.status).toBe(200);
    const held = adminOrderSchema.parse(await json(h));
    expect(held.onHold).toMatchObject({ fromStatus: "processing", reason });
    expect(held.signals).toContain("on_hold");
    expect(held.actions).toMatchObject({ releaseHold: true, hold: false, forceStatus: false });
    expect((await post(holdRoute, S("disputes").jar, hold, p(o.publicId), { reason })).status).toBe(409);
    expect((await post(releaseRoute, S("disputes").jar, release, p(o.publicId), { reason, toStatus: "accepted" })).status).toBe(409);
    const r = await post(releaseRoute, S("disputes").jar, release, p(o.publicId), { reason });
    expect(r.status).toBe(200);
    expect((await orderRow(o.id)).status).toBe("processing");
    expect(await auditActions(o.id)).toEqual(["order.on_hold", "order.released"]);
    const ev = await db.orderEvent.findMany({ where: { orderId: o.id }, orderBy: { occurredAt: "asc" } });
    expect(ev.map((e) => [e.kind, e.toStatus, e.actorKind])).toEqual([
      ["status_changed", "on_hold", "staff"],
      ["status_changed", "processing", "staff"],
    ]);
    const overdue = await makeOrder("pending_supplier_acceptance", { acceptanceDeadline: new Date(Date.now() - 60_000) });
    const late = await post(holdRoute, S("operations").jar, `/api/v1/admin/orders/${overdue.publicId}/hold`, p(overdue.publicId), { reason });
    expect(late.status).toBe(409);
    expect((await json(late)).error.details.effectiveStatus).toBe("cancelled");
  });

  it("Idempotency-Key replays the first hold response", async () => {
    const o = await makeOrder("accepted");
    const key = randomUUID();
    const path = `/api/v1/admin/orders/${o.publicId}/hold`;
    const a = await post(holdRoute, S("operations").jar, path, p(o.publicId), { reason }, { "idempotency-key": key });
    const b = await post(holdRoute, S("operations").jar, path, p(o.publicId), { reason }, { "idempotency-key": key });
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(b.headers.get("idempotent-replayed")).toBe("true");
    expect(await auditActions(o.id)).toEqual(["order.on_hold"]);
  });
});

describe("AORD-08 cancel before Processing", () => {
  it("pending and accepted → cancelled (payment stays awaiting); processing 409; disputes 403", async () => {
    const pending = await makeOrder("pending_supplier_acceptance");
    const accepted = await makeOrder("accepted");
    const pay = await makePayment(accepted.id);
    const processing = await makeOrder("processing");
    const path = (id: string) => `/api/v1/admin/orders/${id}/cancel`;
    expect((await post(cancelRoute, S("disputes").jar, path(pending.publicId), p(pending.publicId), { reason })).status).toBe(403);
    expect((await post(cancelRoute, S("operations").jar, path(pending.publicId), p(pending.publicId), { reason: "no" })).status).toBe(422);
    const r = await post(cancelRoute, S("operations").jar, path(pending.publicId), p(pending.publicId), { reason });
    expect(r.status).toBe(200);
    expect(adminOrderSchema.parse(await json(r))).toMatchObject({ status: "cancelled", cancelReason: reason });
    expect((await orderRow(pending.id)).cancelledById).toBe(S("operations").id);
    expect((await post(cancelRoute, S("operations").jar, path(accepted.publicId), p(accepted.publicId), { reason })).status).toBe(200);
    expect((await db.payment.findUniqueOrThrow({ where: { id: pay.id } })).status).toBe("awaiting");
    const late = await post(cancelRoute, S("operations").jar, path(processing.publicId), p(processing.publicId), { reason });
    expect(late.status).toBe(409);
    expect((await json(late)).error.details).toMatchObject({ entity: "order", currentStatus: "processing" });
    expect(await auditActions(pending.id)).toEqual(["order.cancelled"]);
  });
});

// ---- AORD-10 / 13 / 11 --------------------------------------------------------------------------------------------
describe("AORD-10 / AORD-13 flags and AORD-11 notes", () => {
  it("flag: one open per type, derived types 422, staff-only timeline; clear once; another order's flag 404", async () => {
    const o = await makeOrder("processing");
    const other = await makeOrder("processing");
    const path = `/api/v1/admin/orders/${o.publicId}/flags`;
    const body = { type: "document_missing", note: "Packing list not uploaded" };
    expect((await post(flagRoute, S("disputes").jar, path, p(o.publicId), body)).status).toBe(403);
    expect((await post(flagRoute, S("operations").jar, path, p(o.publicId), { type: "supplier_suspended", note: "Derived flag" })).status).toBe(422);
    expect((await post(flagRoute, S("operations").jar, path, p(o.publicId), { type: "document_missing", note: "x" })).status).toBe(422);
    const r = await post(flagRoute, S("operations").jar, path, p(o.publicId), body);
    expect(r.status).toBe(201);
    const flag = orderFlagSchema.parse(await json(r));
    expect(flag).toMatchObject({ type: "document_missing", source: "staff", status: "open", note: body.note });
    expect(flag.createdBy?.id).toBe(S("operations").id);
    const dup = await post(flagRoute, S("super_admin").jar, path, p(o.publicId), body);
    expect(dup.status).toBe(409);
    expect((await json(dup)).error.details.reason).toBe("already_exists");
    const d = adminOrderSchema.parse(await json(await detail(S("support").jar, o.publicId)));
    expect(d.flags.map((f) => f.id)).toEqual([flag.id]);
    expect(d.signals).toContain("flagged");
    expect(d.timeline.filter((e) => e.kind === "flag_set").map((e) => e.visibility)).toEqual(["staff"]);

    const clearPath = (orderId: string, flagId: string) => `/api/v1/admin/orders/${orderId}/flags/${flagId}/clear`;
    expect((await post(clearRoute, S("operations").jar, clearPath(other.publicId, flag.id), p(other.publicId, { flagId: flag.id }), {})).status).toBe(404);
    expect((await post(clearRoute, S("operations").jar, clearPath(o.publicId, "nope"), p(o.publicId, { flagId: "nope" }), {})).status).toBe(404);
    const c = await post(clearRoute, S("operations").jar, clearPath(o.publicId, flag.id), p(o.publicId, { flagId: flag.id }), { note: "Uploaded now" });
    expect(c.status).toBe(200);
    expect(orderFlagSchema.parse(await json(c))).toMatchObject({ status: "cleared", clearNote: "Uploaded now" });
    const again = await post(clearRoute, S("operations").jar, clearPath(o.publicId, flag.id), p(o.publicId, { flagId: flag.id }), {});
    expect(again.status).toBe(409);
    expect((await json(again)).error.details).toMatchObject({ entity: "flag", attemptedAction: "clear_flag" });
    // A new flag of the same type is allowed once the first is cleared.
    expect((await post(flagRoute, S("operations").jar, path, p(o.publicId), body)).status).toBe(201);
    expect(await auditActions(o.id)).toEqual(["order.flagged", "order.flag_cleared", "order.flagged"]);
  });

  it("notes: Operations, Disputes and Super Admin add staff-only notes; Support and Finance 403", async () => {
    const o = await makeOrder("shipped");
    const path = `/api/v1/admin/orders/${o.publicId}/notes`;
    expect((await post(noteRoute, S("support").jar, path, p(o.publicId), { body: "Hello" })).status).toBe(403);
    expect((await post(noteRoute, S("finance").jar, path, p(o.publicId), { body: "Hello" })).status).toBe(403);
    expect((await post(noteRoute, S("disputes").jar, path, p(o.publicId), { body: "   " })).status).toBe(422);
    const r = await post(noteRoute, S("disputes").jar, path, p(o.publicId), { body: "Buyer called about the ETA" });
    expect(r.status).toBe(201);
    const n = orderNoteResultSchema.parse(await json(r)).note;
    expect(n.author).toMatchObject({ id: S("disputes").id, kind: "staff", role: "disputes" });
    const d = adminOrderSchema.parse(await json(await detail(S("verification").jar, o.publicId)));
    expect(d.notes.map((x) => x.id)).toEqual([n.id]);
    const ev = await db.orderEvent.findMany({ where: { orderId: o.id, kind: "staff_note" } });
    expect(ev.map((e) => e.visibility)).toEqual(["staff"]);
    expect(await auditActions(o.id)).toEqual(["order.note_added"]);
  });
});

// ---- AORD-12 (proposed) -------------------------------------------------------------------------------------------
describe("AORD-12 reassign shipment (FF_SHIPMENT_REASSIGN)", () => {
  it("404 while the flag is off; on: same parties only, target without a shipment, staff-only rows on both orders", async () => {
    const from = await makeOrder("shipped");
    const to = await makeOrder("shipped");
    const busy = await makeOrder("shipped");
    const s = await makeShipment(from.id, "departed");
    await makeShipment(busy.id, "departed");
    const otherSup = await makeSupplier();
    const foreign = await makeOrder("shipped", { supplierId: otherSup.id });
    const path = `/api/v1/admin/orders/${from.publicId}/shipments/${s.publicId}/reassign`;
    const params = p(from.publicId, { shipmentId: s.publicId });
    await withFlag("FF_SHIPMENT_REASSIGN", false, async () => {
      expect((await post(reassignRoute, S("operations").jar, path, params, { targetOrderId: to.publicId, reason })).status).toBe(404);
    });
    await withFlag("FF_SHIPMENT_REASSIGN", true, async () => {
      expect((await post(reassignRoute, S("disputes").jar, path, params, { targetOrderId: to.publicId, reason })).status).toBe(403);
      expect((await post(reassignRoute, S("operations").jar, path, params, { targetOrderId: foreign.publicId, reason })).status).toBe(422);
      await withFlag("FF_MULTI_SHIPMENT", false, async () => {
        const busyR = await post(reassignRoute, S("operations").jar, path, params, { targetOrderId: busy.publicId, reason });
        expect(busyR.status).toBe(409);
        expect((await json(busyR)).error.details.reason).toBe("shipment_exists");
      });
      const r = await post(reassignRoute, S("operations").jar, path, params, { targetOrderId: to.publicId, reason });
      expect(r.status).toBe(200);
      expect(adminOrderSchema.parse(await json(r)).shipments).toEqual([]);
      expect((await db.shipment.findUniqueOrThrow({ where: { id: s.id } })).orderId).toBe(to.id);
      expect((await orderRow(from.id)).status).toBe("shipped");
      expect((await orderRow(to.id)).status).toBe("shipped");
      for (const id of [from.id, to.id]) {
        const ev = await db.orderEvent.findMany({ where: { orderId: id, kind: "shipment_reassigned" } });
        expect(ev.map((e) => e.visibility)).toEqual(["staff"]);
      }
      expect(await auditActions(s.id)).toEqual(["shipment.reassigned", "shipment.reassigned"]);
      // The shipment no longer belongs to the source order.
      expect((await post(reassignRoute, S("operations").jar, path, params, { targetOrderId: to.publicId, reason })).status).toBe(404);
    });
  });

  it("with FF_MULTI_SHIPMENT on (BR-SHP-12) the target may already have shipments; both are listed and no status changes", async () => {
    const from = await makeOrder("shipped");
    const busy = await makeOrder("shipped");
    const s = await makeShipment(from.id, "departed");
    await makeShipment(busy.id, "departed");
    await withFlag("FF_SHIPMENT_REASSIGN", true, async () => {
      await withFlag("FF_MULTI_SHIPMENT", true, async () => {
        const path = `/api/v1/admin/orders/${from.publicId}/shipments/${s.publicId}/reassign`;
        const r = await post(reassignRoute, S("operations").jar, path, p(from.publicId, { shipmentId: s.publicId }), { targetOrderId: busy.publicId, reason });
        expect(r.status).toBe(200);
        expect(await db.shipment.count({ where: { orderId: busy.id } })).toBe(2);
        const target = adminOrderSchema.parse(await json(await call(detailRoute, `/api/v1/admin/orders/${busy.publicId}`, { jar: S("operations").jar, params: p(busy.publicId) })));
        expect(target.shipments.map((x) => x.id)).toContain(s.publicId);
        expect(target.shipments).toHaveLength(2);
        expect((await orderRow(busy.id)).status).toBe("shipped");
      });
    });
  });
});

