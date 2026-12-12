// M4 QA review (T4-42 wave 1): races and retries on orders and shipments through the running app (real HTTP, real
// parallel requests from separate sessions, one database). tests/api covers the order locks in-process (two parallel
// accepts, accept vs CRON-04, confirm vs CRON-05, two first ORD-01 requests); these are the cases it does not reach:
//   1. SORD-03 accept by two supplier sessions at the same moment with different Idempotency-Keys → one 200, one 409;
//      one `awaiting` payment record (D1), one `order.accepted` audit row, one accepted notice to the buyer;
//   2. ORD-03 Place order double submit with the SAME Idempotency-Key (double click / client retry) → one submit,
//      the other answer is the replay or 409 idempotency_in_progress; a later retry replays;
//   3. ORD-07 buyer cancel racing SORD-03 supplier accept → exactly one wins and the records agree with it;
//   4. AORD-06 Ops hold racing SORD-03 accept → either accept-then-hold (on hold from Accepted, one payment) or
//      hold-then-refused accept (on hold from Pending, no payment); never a payment on an order held from Pending;
//   5. ORD-08 confirm delivery by the buyer Owner and Manager at once → one confirmation, one Pending Clearance move,
//      one supplier notice (B-13, FF_PAYMENT_INSTALMENTS approved D-31: Pending Clearance needs the payment received in
//      full, so Finance records the receipt through PAY-03 first, as the app's flow does);
//   6. SSHP-05 the same shipment event posted twice at once (two supplier sessions) → one 201, one 409; the order
//      steps to In Transit once (one order_events row, one audit row);
//   7. CRON-04 and CRON-05 overlapping runs (a scheduler retry while the first run is still going) → every due order
//      is cancelled / confirmed exactly once with one notice per party (the confirmed orders' payments received in full
//      through PAY-03 first, B-13).
// Authorization and data, not layout: runs once (1280 px). Own fictional fixtures through the real API; the cron
// fixtures live in a private 1991 window that no other spec's clock reaches before (the M4 journey's job step runs at
// a 1993 clock and may legitimately process them first, so the job assertions are about "exactly once"). Skips
// remotely: direct DB fixtures and the cron `now` clock (test/dev only).
import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { DEV_ONLY_CRON_SECRET } from "../../apps/web/src/env";
import { db } from "../auth/helpers";
import { enrolledStaffSession } from "../auth/staff-api";
import { buyerCompany, placeOrder, supplierWithProduct, type BuyerFixture, type SupplierFixture } from "../buyer/m4-order-fixtures";
import { apiSession, token } from "../journeys/m3-helpers";
import { NEEDS_DB, REMOTE } from "../remote";

const ONCE = "chromium-1280";
const DAY = 86_400_000;

test.beforeEach(() => {
  test.skip(REMOTE, NEEDS_DB);
  test.skip(test.info().project.name !== ONCE, "server-side races, one width is enough");
});

const sessions: APIRequestContext[] = [];
test.afterEach(async () => {
  await Promise.all(sessions.splice(0).map((c) => c.dispose()));
});
async function session(email: string) {
  const s = await apiSession(email);
  sessions.push(s);
  return s;
}

interface Res {
  status: number;
  reason: string | null;
  replayed: boolean;
  text: string;
}
async function call(ctx: APIRequestContext, url: string, data: unknown = {}, idemKey: string = randomUUID()): Promise<Res> {
  const res = await ctx.post(url, { data, headers: { "idempotency-key": idemKey } });
  const text = await res.text();
  let reason: string | null = null;
  try {
    reason = (JSON.parse(text) as { error?: { details?: { reason?: string } } }).error?.details?.reason ?? null;
  } catch {
    /* not JSON */
  }
  return { status: res.status(), reason, replayed: res.headers()["idempotent-replayed"] === "true", text };
}
const sorted = (rs: Res[]) => rs.map((r) => r.status).sort((a, b) => a - b);

async function rows(publicId: string) {
  const o = await db.order.findUniqueOrThrow({
    where: { publicId },
    select: {
      id: true,
      status: true,
      onHoldFromStatus: true,
      deliveryConfirmedAt: true,
      autoConfirmed: true,
      payments: { select: { id: true, status: true } },
      shipments: { select: { id: true, status: true } },
    },
  });
  const audit = (
    await db.auditLog.findMany({
      where: { entityId: { in: [o.id, ...o.payments.map((p) => p.id), ...o.shipments.map((s) => s.id)] } },
      select: { action: true },
    })
  ).map((a) => a.action);
  const events = (
    await db.orderEvent.findMany({ where: { orderId: o.id }, select: { kind: true, toStatus: true } })
  ).map((e) => `${e.kind}${e.toStatus ? `:${e.toStatus}` : ""}`);
  return { ...o, payment: o.payments.map((p) => p.status), audit, events };
}
const count = (xs: string[], x: string) => xs.filter((y) => y === x).length;

/**
 * B-13 (FF_PAYMENT_INSTALMENTS, approved D-31): Pending Clearance needs the order's payment received in full, so a
 * Finance session (`page`, enrolled staff) records the receipt through PAY-03 the way Finance does in the app.
 */
async function recordReceived(page: Page, orderId: string) {
  const { payments } = await db.order.findUniqueOrThrow({ where: { publicId: orderId }, select: { payments: { select: { id: true } } } });
  expect(payments, `${orderId} has its one awaiting payment`).toHaveLength(1);
  const res = await page.request.post(`/api/v1/admin/finance/payments/${payments[0]!.id}/record-received`, {
    headers: { origin: new URL(test.info().project.use.baseURL!).origin, "idempotency-key": randomUUID() },
    data: { receivedAt: new Date(Date.now() - 60_000).toISOString(), reference: `TT-${token().slice(0, 8)}` },
  });
  expect(res.status(), await res.text()).toBe(200);
  expect((await db.payment.findUniqueOrThrow({ where: { id: payments[0]!.id } })).status).toBe("received");
}
async function notices(userId: string, type: string, publicId: string) {
  const ns = await db.notification.findMany({ where: { userId, type }, select: { link: true, data: true, title: true, body: true } });
  return ns.filter((n) => [n.link ?? "", n.title, n.body ?? "", JSON.stringify(n.data ?? {})].some((s) => s.includes(publicId)))
    .length;
}

async function world(tag: string): Promise<{ b: BuyerFixture; s: SupplierFixture }> {
  const t = token();
  return {
    b: await buyerCompany(`${tag}b-${t.slice(0, 6)}`),
    s: await supplierWithProduct(`${tag}s-${t.slice(6, 12)}`),
  };
}

test.describe("M4 races through the running app", () => {
  test("@WF-050 SORD-03: two supplier sessions accept the same order at once → one 200, one 409, one payment record", async () => {
    test.setTimeout(180_000);
    const { b, s } = await world("m4r1");
    for (let round = 0; round < 3; round++) {
      const { orderId } = await placeOrder(b, s, "pending");
      const [one, two] = [await session(s.owner.email), await session(s.owner.email)];
      const rs = await Promise.all([one, two].map((c) => call(c, `/api/v1/supplier/orders/${orderId}/accept`)));
      expect(sorted(rs), rs.map((r) => r.text).join("\n")).toEqual([200, 409]);
      expect(["invalid_state_transition", "concurrent_update"]).toContain(rs.find((r) => r.status === 409)!.reason);
      const r = await rows(orderId);
      expect(r.status).toBe("accepted");
      expect(r.payment).toEqual(["awaiting"]);
      expect(count(r.audit, "order.accepted")).toBe(1);
      expect(count(r.events, "status_changed:accepted")).toBe(1);
      expect(await notices(b.owner.id, "order.accepted_buyer", orderId)).toBe(1);
    }
  });

  test("@WF-022 ORD-03: the same Place order request twice at once (same Idempotency-Key) submits once; a retry replays", async () => {
    test.setTimeout(180_000);
    const { b, s } = await world("m4r2");
    for (let round = 0; round < 3; round++) {
      const { orderId } = await placeOrder(b, s, "draft");
      const { version } = await db.order.findUniqueOrThrow({ where: { publicId: orderId }, select: { version: true } });
      const k = randomUUID();
      const [one, two] = [await session(b.owner.email), await session(b.owner.email)];
      const url = `/api/v1/buyer/orders/${orderId}/submit`;
      const rs = await Promise.all([one, two].map((c) => call(c, url, { version }, k)));
      for (const x of rs) {
        expect(x.status === 200 || (x.status === 409 && x.reason === "idempotency_in_progress"), x.text).toBe(true);
      }
      expect(rs.filter((x) => x.status === 200 && !x.replayed)).toHaveLength(1);
      const later = await call(one, url, { version }, k);
      expect(later.status, later.text).toBe(200);
      expect(later.replayed).toBe(true);
      const r = await rows(orderId);
      expect(r.status).toBe("pending_supplier_acceptance");
      expect(count(r.audit, "order.submitted")).toBe(1);
      expect(count(r.events, "status_changed:pending_supplier_acceptance")).toBe(1);
      expect(await notices(s.owner.id, "order.submitted_supplier", orderId)).toBe(1);
    }
  });

  test("@WF-026 @WF-050 ORD-07 buyer cancel racing SORD-03 accept: exactly one wins and the records agree with it", async () => {
    test.setTimeout(240_000);
    const { b, s } = await world("m4r3");
    for (let round = 0; round < 4; round++) {
      const { orderId } = await placeOrder(b, s, "pending");
      const [buyer, sup] = [await session(b.owner.email), await session(s.owner.email)];
      const [cancel, accept] = await Promise.all([
        call(buyer, `/api/v1/buyer/orders/${orderId}/cancel`, { reason: "Plans changed, cancelling this order (fictional)." }),
        call(sup, `/api/v1/supplier/orders/${orderId}/accept`),
      ]);
      // One 200 and one 409, never a 403 or a 500: a buyer cancel that loses the race is 409 `invalid_state_transition`
      // (BR-ORD-07; QA M4 S3, fixed in T4-43: the status is re-checked on the locked row).
      const texts = `${cancel.text}\n${accept.text}`;
      expect([cancel.status, accept.status].sort(), texts).toEqual([200, 409]);
      const loser = cancel.status === 200 ? accept : cancel;
      if (loser === cancel) expect(JSON.parse(cancel.text).error.details.reason, texts).toBe("invalid_state_transition");
      const r = await rows(orderId);
      if (accept.status === 200) {
        expect(r.status).toBe("accepted");
        expect(r.payment).toEqual(["awaiting"]);
        expect(count(r.audit, "order.accepted")).toBe(1);
        expect(count(r.audit, "order.cancelled")).toBe(0);
      } else {
        expect(r.status).toBe("cancelled");
        expect(r.payment).toEqual([]);
        expect(count(r.audit, "order.cancelled")).toBe(1);
        expect(count(r.audit, "order.accepted")).toBe(0);
      }
    }
  });

  test("@WF-069 @WF-050 AORD-06 Ops hold racing SORD-03 accept: the hold stores the status the order really had", async ({ page }) => {
    test.setTimeout(240_000);
    const { b, s } = await world("m4r4");
    await enrolledStaffSession(page, ["operations"], `m4r4ops-${token().slice(0, 6)}`);
    const origin = new URL(test.info().project.use.baseURL!).origin;
    for (let round = 0; round < 4; round++) {
      const { orderId } = await placeOrder(b, s, "pending");
      const sup = await session(s.owner.email);
      const [hold, accept] = await Promise.all([
        page.request
          .post(`/api/v1/admin/orders/${orderId}/hold`, {
            headers: { origin, "idempotency-key": randomUUID() },
            data: { reason: "Ops review of the order terms (fictional)." },
          })
          .then(async (res) => ({ status: res.status(), text: await res.text() })),
        call(sup, `/api/v1/supplier/orders/${orderId}/accept`),
      ]);
      expect(hold.status, hold.text).toBe(200);
      const r = await rows(orderId);
      expect(r.status).toBe("on_hold");
      expect(count(r.audit, "order.on_hold")).toBe(1);
      if (accept.status === 200) {
        expect(r.onHoldFromStatus).toBe("accepted");
        expect(r.payment).toEqual(["awaiting"]);
        expect(count(r.audit, "order.accepted")).toBe(1);
      } else {
        expect(accept.status, accept.text).toBe(409);
        expect(r.onHoldFromStatus).toBe("pending_supplier_acceptance");
        expect(r.payment).toEqual([]);
        expect(count(r.audit, "order.accepted")).toBe(0);
      }
    }
  });

  test("@WF-095 ORD-08: Owner and Manager confirm the same delivery at once → one confirmation and one Pending Clearance move", async ({ page }) => {
    test.setTimeout(240_000);
    const { b, s } = await world("m4r5");
    await enrolledStaffSession(page, ["finance"], `m4r5fin-${token().slice(0, 6)}`);
    for (let round = 0; round < 3; round++) {
      const { orderId } = await placeOrder(b, s, "in_transit");
      await recordReceived(page, orderId);
      const [owner, manager] = [await session(b.owner.email), await session(b.manager.email)];
      const rs = await Promise.all(
        [owner, manager].map((c) => call(c, `/api/v1/buyer/orders/${orderId}/confirm-delivery`, { condition: "good" })),
      );
      expect(sorted(rs), rs.map((r) => r.text).join("\n")).toEqual([200, 409]);
      const r = await rows(orderId);
      expect(r.status).toBe("delivered");
      expect(r.deliveryConfirmedAt).not.toBeNull();
      expect(r.autoConfirmed).toBe(false);
      expect(r.payment).toEqual(["pending_clearance"]);
      expect(count(r.audit, "order.delivery_confirmed")).toBe(1);
      expect(count(r.audit, "payment.pending_clearance")).toBe(1);
      expect(await notices(s.owner.id, "order.delivery_confirmed_supplier", orderId)).toBe(1);
    }
  });

  test("@WF-052 SSHP-05: the same shipment event from two supplier sessions at once is recorded once; the order steps once", async () => {
    test.setTimeout(240_000);
    const { b, s } = await world("m4r6");
    for (let round = 0; round < 3; round++) {
      const { orderId, shipmentId } = await placeOrder(b, s, "shipped");
      const [one, two] = [await session(s.owner.email), await session(s.owner.email)];
      const data = { status: "in_transit", location: "Colombo (fictional)", occurredAt: new Date().toISOString() };
      const rs = await Promise.all([one, two].map((c) => call(c, `/api/v1/supplier/shipments/${shipmentId}/events`, data)));
      expect(sorted(rs), rs.map((r) => r.text).join("\n")).toEqual([201, 409]);
      const r = await rows(orderId);
      expect(r.status).toBe("in_transit");
      expect(r.shipments.map((x) => x.status)).toEqual(["in_transit"]);
      expect(count(r.events, "status_changed:in_transit")).toBe(1);
      expect(count(r.audit, "order.in_transit")).toBe(1);
      const shp = await db.shipment.findUniqueOrThrow({ where: { publicId: shipmentId! }, select: { id: true } });
      expect(await db.shipmentEvent.count({ where: { shipmentId: shp.id, status: "in_transit" } })).toBe(1);
    }
  });

  test("@WF-026 @WF-050 CRON-04 / CRON-05 overlapping runs cancel and confirm each due order exactly once", async ({ page, browser }) => {
    test.setTimeout(300_000);
    const { b, s } = await world("m4r7");
    const base = new Date("1991-03-01T06:00:00.000Z");
    const pending: string[] = [];
    const delivered: string[] = [];
    for (let i = 0; i < 3; i++) {
      const { orderId } = await placeOrder(b, s, "pending");
      await db.order.update({
        where: { publicId: orderId },
        data: { submittedAt: base, acceptanceDeadline: new Date(base.getTime() + 5 * DAY + i * 60_000) },
      });
      pending.push(orderId);
    }
    const sup = await session(s.owner.email);
    // Finance gets a browser context of its own: the cron calls below on `page` carry no session (Bearer only).
    const use = test.info().project.use;
    const finance = await browser.newPage({ baseURL: use.baseURL, extraHTTPHeaders: use.extraHTTPHeaders });
    await enrolledStaffSession(finance, ["finance"], `m4r7fin-${token().slice(0, 6)}`);
    for (let i = 0; i < 3; i++) {
      const { orderId, shipmentId } = await placeOrder(b, s, "in_transit");
      await recordReceived(finance, orderId);
      const ev = await call(sup, `/api/v1/supplier/shipments/${shipmentId}/events`, {
        status: "delivered",
        occurredAt: new Date().toISOString(),
      });
      expect(ev.status, ev.text).toBe(201);
      await db.order.update({
        where: { publicId: orderId },
        data: { deliveredAt: base, autoConfirmDueAt: new Date(base.getTime() + 7 * DAY + i * 60_000) },
      });
      delivered.push(orderId);
    }
    await finance.context().close();
    const auth = { authorization: `Bearer ${process.env.CRON_SECRET || DEV_ONLY_CRON_SECRET}` };
    const runAll = (job: string, at: string) =>
      Promise.all(
        [0, 1, 2].map(async () => {
          const r = await page.request.get(`/api/cron/${job}?now=${at}`, { headers: auth });
          expect(r.status(), await r.text()).toBe(200);
          return ((await r.json()) as { affectedIds?: string[] }).affectedIds ?? [];
        }),
      );
    const cancels = await runAll("orders-auto-cancel", "1991-03-07T00:00:00.000Z");
    const confirms = await runAll("orders-auto-confirm", "1991-03-09T00:00:00.000Z");
    for (const id of pending) {
      expect(cancels.filter((ids) => ids.includes(id)).length, `${id} listed by at most one run`).toBeLessThanOrEqual(1);
      const r = await rows(id);
      expect(r.status).toBe("cancelled");
      expect(r.payment).toEqual([]);
      expect(count(r.audit, "order.cancelled")).toBe(1);
      expect(count(r.events, "status_changed:cancelled")).toBe(1);
      expect(await notices(b.owner.id, "order.auto_cancelled_buyer", id)).toBe(1);
      expect(await notices(s.owner.id, "order.auto_cancelled_supplier", id)).toBe(1);
    }
    for (const id of delivered) {
      expect(confirms.filter((ids) => ids.includes(id)).length, `${id} listed by at most one run`).toBeLessThanOrEqual(1);
      const r = await rows(id);
      expect(r.status).toBe("delivered");
      expect(r.autoConfirmed).toBe(true);
      expect(r.payment).toEqual(["pending_clearance"]);
      expect(count(r.audit, "order.auto_confirmed")).toBe(1);
      expect(count(r.audit, "payment.pending_clearance")).toBe(1);
      expect(await notices(b.owner.id, "order.auto_confirmed_buyer", id)).toBe(1);
      expect(await notices(s.owner.id, "order.auto_confirmed_supplier", id)).toBe(1);
    }
    // A later run at the same clocks finds nothing of ours.
    const again = [
      ...(await runAll("orders-auto-cancel", "1991-03-07T00:00:00.000Z")).flat(),
      ...(await runAll("orders-auto-confirm", "1991-03-09T00:00:00.000Z")).flat(),
    ];
    for (const id of [...pending, ...delivered]) expect(again).not.toContain(id);
  });
});
