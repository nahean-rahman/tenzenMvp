// T4-18 SORD-01…07, SORD-09, SORD-10 through the real route handlers and the real database (T4-F6 D5 identity on
// SORD-02). Covers: success paths, every contract error (401 / 403 / 404 / 409 / 422 / 429), the role × permission
// matrix (all six supplier roles), cross-company and cart-Draft 404s, masking, idempotency (key replay, guarded replay,
// two parallel accepts with one winner), audit, order_events and notification rows, and the behaviour flags on / off
// (FF_RFQ_CLOSE_RULES, FF_SUSPENDED_SUPPLIER_ORDERS, FF_REMINDER_LIMITS).
//
// Every describe builds its own companies and members (write rate limit is per user), so the file is order-safe.
import { randomInt, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  orderEventSchema,
  orderMessageResultSchema,
  reminderResultSchema,
  supplierOrderAcceptResultSchema,
  supplierOrderPageSchema,
  supplierOrderSchema,
  type MembershipRole,
  type OrderStatus,
} from "@tenzen/shared";
import { GET as listRoute } from "../../apps/web/src/app/api/v1/supplier/orders/route";
import { GET as detailRoute } from "../../apps/web/src/app/api/v1/supplier/orders/[orderId]/route";
import { POST as acceptRoute } from "../../apps/web/src/app/api/v1/supplier/orders/[orderId]/accept/route";
import { POST as rejectRoute } from "../../apps/web/src/app/api/v1/supplier/orders/[orderId]/reject/route";
import { POST as changesRoute } from "../../apps/web/src/app/api/v1/supplier/orders/[orderId]/request-changes/route";
import { POST as startRoute } from "../../apps/web/src/app/api/v1/supplier/orders/[orderId]/start-processing/route";
import { POST as noteRoute } from "../../apps/web/src/app/api/v1/supplier/orders/[orderId]/progress-notes/route";
import { POST as readyRoute } from "../../apps/web/src/app/api/v1/supplier/orders/[orderId]/mark-ready/route";
import { POST as remindRoute } from "../../apps/web/src/app/api/v1/supplier/orders/[orderId]/remind-buyer/route";
import { POST as startImp } from "../../apps/web/src/app/api/v1/admin/impersonation/route";
import { resetFlagCache } from "../../apps/web/src/server/flags";
import { Jar, call, createUser, db, freshIp, json, signIn, uniqueEmail } from "./_helpers";
import { buyerMemberOf, makeBuyerCompany } from "./_buyer";
import { staffWith2fa } from "./_staff";
import { withFlag } from "./_products";

afterEach(() => resetFlagCache());
afterAll(async () => db.$disconnect());

const DAY = 86_400_000;
const token = () => Array.from({ length: 10 }, () => String.fromCharCode(97 + randomInt(26))).join("");
const SUPPLIER_ROLES = ["owner", "manager", "sales", "logistics", "finance", "viewer"] as const;
type Role = (typeof SUPPLIER_ROLES)[number];
type Member = { id: string; email: string; jar: Jar; name: string };

// ---- world ----------------------------------------------------------------------------------------------------------
async function supplierCo(tag: string, status: "active" | "suspended" = "active") {
  return db.supplierCompany.create({
    data: { id: randomUUID(), legalName: `SORD ${tag} Ltd (fictional)`, brandName: `SORD ${tag}`, slug: `sord-${tag}-${token()}`, companyType: "manufacturer", status, verificationLevel: "verified" },
  });
}
async function supplierMember(companyId: string, role: MembershipRole, tag: string): Promise<Member> {
  const name = `Sup ${role} ${tag}`;
  const user = await createUser({ email: uniqueEmail(`sord-${role}-${tag}`), name });
  await db.membership.create({ data: { id: randomUUID(), userId: user.id, companyKind: "supplier", supplierCompanyId: companyId, role } });
  const { jar } = await signIn(user.email, undefined, new Jar(freshIp()));
  return { id: user.id, email: user.email, jar, name };
}

async function world() {
  const tag = token();
  const S = await supplierCo(tag);
  const S2 = await supplierCo(`${tag}2`);
  const s = {} as Record<Role, Member>;
  for (const role of SUPPLIER_ROLES) s[role] = await supplierMember(S.id, role, tag);
  const s2 = await supplierMember(S2.id, "owner", `${tag}x`);
  const buyer = await makeBuyerCompany(tag);
  const bOwner = await buyerMemberOf(buyer.id, "owner", `sord-bo-${tag}`);
  const bManager = await buyerMemberOf(buyer.id, "manager", `sord-bm-${tag}`);
  const bViewer = await buyerMemberOf(buyer.id, "viewer", `sord-bv-${tag}`);
  return { tag, S, S2, s, s2, buyer, bOwner, bManager, bViewer };
}
type World = Awaited<ReturnType<typeof world>>;

async function makeOrder(
  w: World,
  status: OrderStatus,
  over: {
    supplierId?: string;
    deadline?: Date | null;
    deliveredAt?: Date;
    quotationId?: string;
    inquiryId?: string;
    placedBy?: string | null;
    confirmed?: boolean;
    name?: string;
  } = {},
) {
  const at = new Date();
  return db.order.create({
    data: {
      id: randomUUID(),
      buyerCompanyId: w.buyer.id,
      supplierId: over.supplierId ?? w.S.id,
      createdById: w.bOwner.id,
      placedByUserId: over.placedBy === undefined ? (status === "draft" ? null : w.bOwner.id) : over.placedBy,
      quotationId: over.quotationId ?? null,
      inquiryId: over.inquiryId ?? null,
      status,
      subtotalMinor: 240_000n,
      shippingCostMinor: 10_000n,
      totalMinor: 250_000n,
      currency: "USD",
      acceptanceDeadline: over.deadline !== undefined ? over.deadline : status === "draft" ? null : new Date(at.getTime() + 5 * DAY),
      submittedAt: status === "draft" ? null : at,
      deliveredAt: over.deliveredAt ?? (status === "delivered" ? at : null),
      autoConfirmDueAt: status === "delivered" ? new Date((over.deliveredAt ?? at).getTime() + 7 * DAY) : null,
      ...(over.confirmed ? { deliveryConfirmedAt: at, deliveryCondition: "good" as const } : {}),
      items: {
        create: { position: 0, name: over.name ?? `Jute shopping bags ${w.tag} (fictional)`, quantity: 2000, unit: "pcs", unitPriceMinor: 120n, lineTotalMinor: 240_000n },
      },
    },
  });
}

async function file(ownerId: string, purpose: string, companyId: string) {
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
      originalName: `doc-${id.slice(0, 6)}.pdf`,
      purpose,
      status: "ready",
      ownerId,
      companyKind: "supplier",
      companyId,
    },
  });
}

// ---- calls ----------------------------------------------------------------------------------------------------------
const P = (id: string, tail = "") => `/api/v1/supplier/orders/${id}${tail}`;
type Handler = Parameters<typeof call>[0];
const post = (h: Handler, jar: Jar, id: string, tail: string, body?: unknown, headers: Record<string, string> = {}) =>
  call(h, P(id, tail), { method: "POST", jar, params: { orderId: id }, body, headers });
const accept = (jar: Jar, id: string, key: string | null = randomUUID()) =>
  post(acceptRoute, jar, id, "/accept", undefined, key ? { "idempotency-key": key } : {});
const detail = (jar: Jar, id: string) => call(detailRoute, P(id), { jar, params: { orderId: id } });

const auditActions = async (entityId: string) =>
  (await db.auditLog.findMany({ where: { entityId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })).map((a) => a.action);
const eventsOf = (orderId: string) => db.orderEvent.findMany({ where: { orderId }, orderBy: [{ occurredAt: "asc" }, { id: "asc" }] });
const noticesOf = (type: string, orderPublicId: string) =>
  db.notification.findMany({ where: { type, data: { path: ["orderId"], equals: orderPublicId } }, select: { userId: true, link: true } });
const row = (id: string) => db.order.findUniqueOrThrow({ where: { id } });

// ---- SORD-01 --------------------------------------------------------------------------------------------------------
describe("SORD-01 list", () => {
  let w: World;
  beforeAll(async () => {
    w = await world();
  });

  it("all six supplier roles list the company's orders; cart Drafts and other companies' orders are not listed; buyers get 403", async () => {
    const pending = await makeOrder(w, "pending_supplier_acceptance");
    const processing = await makeOrder(w, "processing", { name: `Bamboo baskets ${w.tag} (fictional)` });
    const cart = await makeOrder(w, "draft");
    const inq = await db.inquiry.create({
      data: { id: randomUUID(), buyerCompanyId: w.buyer.id, supplierId: w.S.id, createdById: w.bOwner.id, quantity: 10, unit: "pcs", status: "converted_order" },
    });
    const converted = await makeOrder(w, "draft", { inquiryId: inq.id });
    const other = await makeOrder(w, "processing", { supplierId: w.S2.id });

    for (const role of SUPPLIER_ROLES) {
      const res = await call(listRoute, "/api/v1/supplier/orders", { jar: w.s[role].jar });
      expect(res.status, role).toBe(200);
      const page = supplierOrderPageSchema.parse(await json(res));
      const ids = page.items.map((i) => i.id);
      expect(ids).toEqual(expect.arrayContaining([pending.publicId, processing.publicId, converted.publicId]));
      expect(ids).not.toContain(cart.publicId);
      expect(ids).not.toContain(other.publicId);
      const conv = page.items.find((i) => i.id === converted.publicId)!;
      expect(conv.source.kind).toBe("inquiry");
      const p = page.items.find((i) => i.id === pending.publicId)!;
      expect(p.buyer).toMatchObject({ id: w.buyer.publicId, companyName: w.buyer.name });
      expect(p.acceptanceDeadline).toBe(pending.acceptanceDeadline!.toISOString());
      expect(page.statusCounts).toMatchObject({ pending_supplier_acceptance: 1, processing: 1, draft: 1 });
    }
    expect((await call(listRoute, "/api/v1/supplier/orders", { jar: w.bOwner.jar })).status).toBe(403);
    expect((await call(listRoute, "/api/v1/supplier/orders")).status).toBe(401);
  });

  it("filters (status, q), status counts ignore the status filter, cursor pages, 422 on a bad query", async () => {
    const res = await call(listRoute, `/api/v1/supplier/orders?status=processing&q=${encodeURIComponent("bamboo")}`, { jar: w.s.viewer.jar });
    const page = supplierOrderPageSchema.parse(await json(res));
    expect(page.items.map((i) => i.firstItemName)).toEqual([`Bamboo baskets ${w.tag} (fictional)`]);
    expect(page.statusCounts.processing).toBe(1);

    const all = supplierOrderPageSchema.parse(await json(await call(listRoute, "/api/v1/supplier/orders?status=pending_supplier_acceptance&status=processing", { jar: w.s.owner.jar })));
    expect(all.items).toHaveLength(2);
    expect(all.statusCounts.draft).toBe(1);
    const first = supplierOrderPageSchema.parse(await json(await call(listRoute, "/api/v1/supplier/orders?limit=1", { jar: w.s.owner.jar })));
    expect(first.items).toHaveLength(1);
    expect(first.nextCursor).toBeTruthy();
    const second = supplierOrderPageSchema.parse(await json(await call(listRoute, `/api/v1/supplier/orders?limit=1&cursor=${first.nextCursor}`, { jar: w.s.owner.jar })));
    expect(second.items[0]!.id).not.toBe(first.items[0]!.id);
    expect((await call(listRoute, "/api/v1/supplier/orders?status=shipped_maybe", { jar: w.s.owner.jar })).status).toBe(422);
  });

  it("D12 (UX-5): a Pending order past its deadline counts and filters as Cancelled, as its row shows", async () => {
    const list = async (qs = "") => supplierOrderPageSchema.parse(await json(await call(listRoute, `/api/v1/supplier/orders${qs}`, { jar: w.s.owner.jar })));
    const before = (await list()).statusCounts;
    const late = await makeOrder(w, "pending_supplier_acceptance", { deadline: new Date(Date.now() - 60_000) });
    const after = (await list()).statusCounts;
    expect(after.pending_supplier_acceptance ?? 0).toBe(before.pending_supplier_acceptance ?? 0);
    expect(after.cancelled ?? 0).toBe((before.cancelled ?? 0) + 1);
    const toAccept = await list("?status=pending_supplier_acceptance");
    expect(toAccept.items.map((i) => i.id)).not.toContain(late.publicId);
    expect(toAccept.items.every((i) => i.effectiveStatus === "pending_supplier_acceptance")).toBe(true);
    const closed = await list("?status=cancelled&status=rejected");
    expect(closed.items.find((i) => i.id === late.publicId)).toMatchObject({ status: "pending_supplier_acceptance", effectiveStatus: "cancelled" });
  });
});

// ---- SORD-02 --------------------------------------------------------------------------------------------------------
describe("SORD-02 detail: D5 identity, masking, actions, 404s", () => {
  let w: World;
  beforeAll(async () => {
    w = await world();
  });

  it("D5 (T4-F6): buyer company and contact from placed_by_user_id; payment amounts masked without supplier.finance.view", async () => {
    const o = await makeOrder(w, "accepted", { placedBy: w.bManager.id });
    await db.payment.create({ data: { orderId: o.id, amountMinor: 250_000n, currency: "USD", status: "awaiting", createdReason: "order_accepted" } });
    for (const role of SUPPLIER_ROLES) {
      const res = await detail(w.s[role].jar, o.publicId);
      expect(res.status, role).toBe(200);
      const d = supplierOrderSchema.parse(await json(res));
      expect(d.buyer.company).toMatchObject({ id: w.buyer.publicId, name: w.buyer.name, country: "DE" });
      expect(d.buyer.contact).toMatchObject({ name: `Buyer sord-bm-${w.tag}`, email: w.bManager.email });
      expect(d.total).toEqual({ amountMinor: 250_000, currency: "USD" });
      const finance = role === "owner" || role === "manager" || role === "finance";
      expect(d.payment?.masked, role).toBe(!finance);
      expect(d.payment?.amount, role).toEqual(finance ? { amountMinor: 250_000, currency: "USD" } : null);
      expect(d.payment?.status).toBe("awaiting");
    }
    const none = await makeOrder(w, "pending_supplier_acceptance", { placedBy: null });
    expect(supplierOrderSchema.parse(await json(await detail(w.s.sales.jar, none.publicId))).buyer.contact).toBeNull();
  });

  it("actions per role and status: logistics cannot accept, sales can mark ready, late orders show the effective cancellation (D12)", async () => {
    const pending = await makeOrder(w, "pending_supplier_acceptance");
    const a = async (role: Role, id: string) => supplierOrderSchema.parse(await json(await detail(w.s[role].jar, id))).actions;
    expect(await a("owner", pending.publicId)).toMatchObject({ accept: true, reject: true, requestChanges: true, startProcessing: false });
    expect(await a("logistics", pending.publicId)).toMatchObject({ accept: false, reject: false, requestChanges: false });
    expect(await a("sales", pending.publicId)).toMatchObject({ accept: false, reject: false, requestChanges: true });
    const processing = await makeOrder(w, "processing");
    expect(await a("sales", processing.publicId)).toMatchObject({ markReady: true, addProgressNote: true, uploadableKinds: ["pi", "ci", "inspection", "other"] });
    expect(await a("logistics", processing.publicId)).toMatchObject({ markReady: true, addProgressNote: false, uploadableKinds: ["packing_list", "bl", "awb", "coo", "other"] });
    expect(await a("viewer", processing.publicId)).toMatchObject({ markReady: false, uploadDocument: false, message: false });
    const late = await makeOrder(w, "pending_supplier_acceptance", { deadline: new Date(Date.now() - 60_000) });
    const d = supplierOrderSchema.parse(await json(await detail(w.s.owner.jar, late.publicId)));
    expect(d.status).toBe("pending_supplier_acceptance");
    expect(d.effectiveStatus).toBe("cancelled");
    expect(d.actions).toMatchObject({ accept: false, reject: false, requestChanges: false });
  });

  it("another company's order, a buyer's cart Draft, an unknown and a malformed id are 404; a Convert-to-order Draft is readable", async () => {
    const other = await makeOrder(w, "processing", { supplierId: w.S2.id });
    expect((await detail(w.s.owner.jar, other.publicId)).status).toBe(404);
    expect((await detail(w.s2.jar, (await makeOrder(w, "processing")).publicId)).status).toBe(404);
    const cart = await makeOrder(w, "draft");
    expect((await detail(w.s.owner.jar, cart.publicId)).status).toBe(404);
    expect((await detail(w.s.owner.jar, "ORD-99999999")).status).toBe(404);
    expect((await detail(w.s.owner.jar, "nope")).status).toBe(404);
    expect((await detail(w.bOwner.jar, other.publicId)).status).toBe(403);
    const inq = await db.inquiry.create({
      data: { id: randomUUID(), buyerCompanyId: w.buyer.id, supplierId: w.S.id, createdById: w.bOwner.id, quantity: 10, unit: "pcs", status: "converted_order" },
    });
    const conv = await makeOrder(w, "draft", { inquiryId: inq.id });
    const d = supplierOrderSchema.parse(await json(await detail(w.s.viewer.jar, conv.publicId)));
    expect(d.source).toMatchObject({ kind: "inquiry", inquiryId: inq.publicId });
    expect(d.fxRateToUsd).toBeNull();
    expect(d.buyer.contact).toBeNull();
  });
});

// ---- SORD-03 --------------------------------------------------------------------------------------------------------
describe("SORD-03 accept", () => {
  let w: World;
  beforeAll(async () => {
    w = await world();
  });

  it("owner accepts: one awaiting payment (D1), audit, timeline, BR-NOT-06 notices to both parties; RFQ stays Awarded with FF_RFQ_CLOSE_RULES off", async () => {
    const { rfq, quotation } = await rfqQuote(w);
    const o = await makeOrder(w, "pending_supplier_acceptance", { quotationId: quotation.id });
    await withFlag("FF_RFQ_CLOSE_RULES", false, async () => {
      const res = await accept(w.s.owner.jar, o.publicId);
      expect(res.status).toBe(200);
      const body = supplierOrderAcceptResultSchema.parse(await json(res));
      expect(body.order).toMatchObject({ id: o.publicId, status: "accepted" });
      expect(body.payment).toMatchObject({ status: "awaiting", masked: false, amount: { amountMinor: 250_000, currency: "USD" } });
      expect(body.rfq).toBeNull();
    });
    const payments = await db.payment.findMany({ where: { orderId: o.id } });
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({ status: "awaiting", createdReason: "order_accepted", amountMinor: 250_000n });
    expect((await db.rfq.findUniqueOrThrow({ where: { id: rfq.id } })).status).toBe("awarded");
    expect(await auditActions(o.id)).toEqual(["order.accepted"]);
    expect(await auditActions(payments[0]!.id)).toEqual(["payment.created"]);
    const ev = await eventsOf(o.id);
    expect(ev.map((e) => [e.kind, e.fromStatus, e.toStatus, e.actorKind, e.actorId])).toEqual([
      ["status_changed", "pending_supplier_acceptance", "accepted", "supplier", w.s.owner.id],
    ]);
    const buyerNotices = await noticesOf("order.accepted_buyer", o.publicId);
    expect(buyerNotices.map((n) => n.userId).sort()).toEqual([w.bOwner.id, w.bManager.id, w.bViewer.id].sort());
    expect(buyerNotices[0]!.link).toBe(`/buyer/orders/${o.publicId}`);
    expect((await noticesOf("order.accepted_supplier", o.publicId)).length).toBe(SUPPLIER_ROLES.length);
  });

  it("D11: with FF_RFQ_CLOSE_RULES on the RFQ closes on accept and is returned", async () => {
    const { rfq, quotation } = await rfqQuote(w);
    const o = await makeOrder(w, "pending_supplier_acceptance", { quotationId: quotation.id });
    await withFlag("FF_RFQ_CLOSE_RULES", true, async () => {
      const body = supplierOrderAcceptResultSchema.parse(await json(await accept(w.s.manager.jar, o.publicId)));
      expect(body.rfq).toEqual({ id: rfq.publicId, status: "closed" });
    });
    expect((await db.rfq.findUniqueOrThrow({ where: { id: rfq.id } })).status).toBe("closed");
    expect(await auditActions(rfq.id)).toContain("rfq.closed");
  });

  it("Idempotency-Key is required; the same key replays; a second accept with a new key is 409 with one payment row", async () => {
    const o = await makeOrder(w, "pending_supplier_acceptance");
    const missing = await accept(w.s.owner.jar, o.publicId, null);
    expect(missing.status).toBe(422);
    expect((await row(o.id)).status).toBe("pending_supplier_acceptance");
    const key = randomUUID();
    const first = await accept(w.s.owner.jar, o.publicId, key);
    expect(first.status).toBe(200);
    const replay = await accept(w.s.owner.jar, o.publicId, key);
    expect(replay.status).toBe(200);
    expect(replay.headers.get("idempotent-replayed")).toBe("true");
    const again = await accept(w.s.owner.jar, o.publicId);
    expect(again.status).toBe(409);
    expect((await json(again)).error.details).toMatchObject({ reason: "invalid_state_transition", entity: "order", currentStatus: "accepted", attemptedAction: "accept" });
    expect(await db.payment.count({ where: { orderId: o.id } })).toBe(1);
    expect(await auditActions(o.id)).toEqual(["order.accepted"]);
  });

  it("two parallel accepts with different keys: exactly one wins; one payment row and one order.accepted audit row", async () => {
    const o = await makeOrder(w, "pending_supplier_acceptance");
    const [r1, r2] = await Promise.all([accept(w.s.owner.jar, o.publicId), accept(w.s.manager.jar, o.publicId)]);
    expect([r1.status, r2.status].sort()).toEqual([200, 409]);
    const loser = r1.status === 409 ? r1 : r2;
    expect(["invalid_state_transition", "concurrent_update"]).toContain((await json(loser)).error.details.reason);
    expect(await db.payment.count({ where: { orderId: o.id } })).toBe(1);
    expect(await auditActions(o.id)).toEqual(["order.accepted"]);
    expect((await eventsOf(o.id)).length).toBe(1);
  });

  it("role × permission: sales, logistics, finance and viewer are 403; another company's order is 404; nothing written", async () => {
    const o = await makeOrder(w, "pending_supplier_acceptance");
    for (const role of ["sales", "logistics", "finance", "viewer"] as const) {
      const res = await accept(w.s[role].jar, o.publicId);
      expect(res.status, role).toBe(403);
    }
    expect((await accept(w.s2.jar, o.publicId)).status).toBe(404);
    expect((await accept(w.bOwner.jar, o.publicId)).status).toBe(403);
    expect((await row(o.id)).status).toBe("pending_supplier_acceptance");
    expect(await db.payment.count({ where: { orderId: o.id } })).toBe(0);
    expect(await auditActions(o.id)).toEqual([]);
  });

  it("D12: a late accept (deadline passed, CRON-04 not run) is 409 with effectiveStatus cancelled and writes nothing", async () => {
    const o = await makeOrder(w, "pending_supplier_acceptance", { deadline: new Date(Date.now() - 60_000) });
    const res = await accept(w.s.owner.jar, o.publicId);
    expect(res.status).toBe(409);
    expect((await json(res)).error.details).toMatchObject({ reason: "invalid_state_transition", effectiveStatus: "cancelled", attemptedAction: "accept" });
    expect((await row(o.id)).status).toBe("pending_supplier_acceptance");
    expect(await db.payment.count({ where: { orderId: o.id } })).toBe(0);
    expect(await auditActions(o.id)).toEqual([]);
    expect(await eventsOf(o.id)).toEqual([]);
  });

  it("BR-SUP-04: a suspended supplier accepting → 409 supplier_suspended (BR-SUP-07, B-90 approved D-31); with FF_SUSPENDED_SUPPLIER_ORDERS and FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS off (production) it may accept", async () => {
    const tag = token();
    const SS = await supplierCo(tag, "suspended");
    const owner = await supplierMember(SS.id, "owner", tag);
    const on = await makeOrder(w, "pending_supplier_acceptance", { supplierId: SS.id });
    // Approved defaults (D-31): both flags on outside production.
    const res = await accept(owner.jar, on.publicId);
    expect(res.status).toBe(409);
    expect((await json(res)).error.details.reason).toBe("supplier_suspended");
    expect(await db.payment.count({ where: { orderId: on.id } })).toBe(0);
    // Off branch (production keeps both off): approved rules only, BR-SUP-04 "active orders continue", accept included.
    // B-25 (FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS) alone also refuses writes before Accepted, so both are switched off.
    await withFlag("FF_SUSPENDED_SUPPLIER_ORDERS", false, async () => {
      await withFlag("FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS", false, async () => {
        expect((await accept(owner.jar, on.publicId)).status).toBe(200);
      });
    });
  });

  it("BR-IMP-02: a view-as session is 403 impersonation_read_only and writes nothing", async () => {
    const o = await makeOrder(w, "pending_supplier_acceptance");
    const admin = await staffWith2fa(["super_admin"], `sord-imp-${token().slice(0, 5)}`);
    const started = await call(startImp, "/api/v1/admin/impersonation", { jar: admin.jar, body: { targetUserId: w.s.owner.id, reason: `Fictional case ${w.tag}` } });
    expect(started.status).toBe(201);
    const res = await accept(admin.jar, o.publicId);
    expect(res.status).toBe(403);
    expect((await json(res)).error.details.reason).toBe("impersonation_read_only");
    expect((await row(o.id)).status).toBe("pending_supplier_acceptance");
  });
});

async function rfqQuote(w: World) {
  const rfq = await db.rfq.create({
    data: {
      id: randomUUID(),
      buyerCompanyId: w.buyer.id,
      createdById: w.bOwner.id,
      title: `Jute bags ${token()} (fictional)`,
      description: "x",
      quantity: 2000,
      unit: "pcs",
      deadline: new Date(Date.now() + 30 * DAY),
      status: "awarded",
      visibility: "all_verified",
      publishedAt: new Date(),
    },
  });
  const quotation = await db.quotation.create({
    data: {
      id: randomUUID(),
      supplierId: w.S.id,
      buyerCompanyId: w.buyer.id,
      rfqId: rfq.id,
      quantity: 2000,
      unit: "pcs",
      unitPriceMinor: 120n,
      totalMinor: 240_000n,
      currency: "USD",
      validUntil: new Date("2099-12-31"),
      status: "accepted",
      submittedAt: new Date(),
    },
  });
  await db.rfq.update({ where: { id: rfq.id }, data: { awardedQuotationId: quotation.id } }).catch(() => undefined);
  return { rfq, quotation };
}

// ---- SORD-04 --------------------------------------------------------------------------------------------------------
describe("SORD-04 reject", () => {
  let w: World;
  let opsId: string;
  beforeAll(async () => {
    w = await world();
    opsId = (await createUser({ email: uniqueEmail(`sord-ops-${w.tag}`), staffRoles: ["operations"] })).id;
  });

  it("reason required (422); manager rejects → Rejected with the reason; notices to buyer, supplier and Operations", async () => {
    const o = await makeOrder(w, "pending_supplier_acceptance");
    expect((await post(rejectRoute, w.s.manager.jar, o.publicId, "/reject", {})).status).toBe(422);
    expect((await post(rejectRoute, w.s.manager.jar, o.publicId, "/reject", { reason: "x" })).status).toBe(422);
    const res = await post(rejectRoute, w.s.manager.jar, o.publicId, "/reject", { reason: "We cannot meet this quantity this month." });
    expect(res.status).toBe(200);
    const d = supplierOrderSchema.parse(await json(res));
    expect(d).toMatchObject({ status: "rejected", rejectReason: "We cannot meet this quantity this month." });
    expect(d.timeline.at(-1)).toMatchObject({ kind: "status_changed", toStatus: "rejected", note: "We cannot meet this quantity this month." });
    expect((await row(o.id)).rejectedById).toBe(w.s.manager.id);
    expect(await auditActions(o.id)).toEqual(["order.rejected"]);
    expect((await noticesOf("order.rejected_buyer", o.publicId)).length).toBe(3);
    expect((await noticesOf("order.rejected_supplier", o.publicId)).length).toBe(SUPPLIER_ROLES.length);
    expect((await noticesOf("order.rejected_staff", o.publicId)).map((n) => n.userId)).toContain(opsId);
  });

  it("sales and logistics 403; an accepted order is 409; another company 404", async () => {
    const o = await makeOrder(w, "pending_supplier_acceptance");
    for (const role of ["sales", "logistics", "viewer"] as const) {
      expect((await post(rejectRoute, w.s[role].jar, o.publicId, "/reject", { reason: "Not possible now." })).status, role).toBe(403);
    }
    expect((await post(rejectRoute, w.s2.jar, o.publicId, "/reject", { reason: "Not possible now." })).status).toBe(404);
    const acc = await makeOrder(w, "accepted");
    const res = await post(rejectRoute, w.s.owner.jar, acc.publicId, "/reject", { reason: "Not possible now." });
    expect(res.status).toBe(409);
    expect((await json(res)).error.details).toMatchObject({ reason: "invalid_state_transition", currentStatus: "accepted", attemptedAction: "reject" });
    expect(await auditActions(o.id)).toEqual([]);
  });
});

// ---- SORD-05 --------------------------------------------------------------------------------------------------------
describe("SORD-05 request changes", () => {
  let w: World;
  beforeAll(async () => {
    w = await world();
  });

  it("sales posts a change_request message on the order thread; status and deadline unchanged; audit rows; attachment attached", async () => {
    const o = await makeOrder(w, "pending_supplier_acceptance");
    const f = await file(w.s.sales.id, "order_message_attachment", w.S.id);
    const res = await post(changesRoute, w.s.sales.jar, o.publicId, "/request-changes", { message: "Could we ship 1,800 pcs in the first lot?", attachmentUploadIds: [f.id] });
    expect(res.status).toBe(201);
    const { message } = orderMessageResultSchema.parse(await json(res));
    expect(message).toMatchObject({ kind: "change_request", side: "supplier", isMine: true, body: "Could we ship 1,800 pcs in the first lot?" });
    expect(message.attachments.map((a) => a.uploadId)).toEqual([f.id]);
    const m = await db.message.findUniqueOrThrow({ where: { id: message.id } });
    expect(m).toMatchObject({ threadType: "order", threadId: o.id, senderId: w.s.sales.id, isInternal: false, kind: "change_request" });
    expect((await db.fileObject.findUniqueOrThrow({ where: { id: f.id } }))).toMatchObject({ status: "attached", attachedType: "Message", attachedId: message.id });
    const after = await row(o.id);
    expect(after.status).toBe("pending_supplier_acceptance");
    expect(after.acceptanceDeadline?.getTime()).toBe(o.acceptanceDeadline?.getTime());
    expect(after.version).toBe(o.version);
    expect(await auditActions(o.id)).toEqual(["order.changes_requested", "order.message_sent"]);
    expect(await eventsOf(o.id)).toEqual([]);
  });

  it("409 outside Pending (and past the deadline with effectiveStatus); 403 for logistics; 422 for another user's upload; 404 cross-company", async () => {
    const acc = await makeOrder(w, "accepted");
    const r1 = await post(changesRoute, w.s.owner.jar, acc.publicId, "/request-changes", { message: "Please change the colour." });
    expect(r1.status).toBe(409);
    expect((await json(r1)).error.details).toMatchObject({ attemptedAction: "request_changes", currentStatus: "accepted" });
    const late = await makeOrder(w, "pending_supplier_acceptance", { deadline: new Date(Date.now() - 1000) });
    const r2 = await post(changesRoute, w.s.owner.jar, late.publicId, "/request-changes", { message: "Please change the colour." });
    expect(r2.status).toBe(409);
    expect((await json(r2)).error.details).toMatchObject({ effectiveStatus: "cancelled", attemptedAction: "request_changes" });
    const o = await makeOrder(w, "pending_supplier_acceptance");
    expect((await post(changesRoute, w.s.logistics.jar, o.publicId, "/request-changes", { message: "Please change the colour." })).status).toBe(403);
    expect((await post(changesRoute, w.s.owner.jar, o.publicId, "/request-changes", { message: "x" })).status).toBe(422);
    const foreign = await file(w.s.manager.id, "order_message_attachment", w.S.id);
    const r3 = await post(changesRoute, w.s.owner.jar, o.publicId, "/request-changes", { message: "Please change the colour.", attachmentUploadIds: [foreign.id] });
    expect(r3.status).toBe(422);
    expect(await db.message.count({ where: { threadType: "order", threadId: o.id } })).toBe(0);
    expect((await post(changesRoute, w.s2.jar, o.publicId, "/request-changes", { message: "Please change the colour." })).status).toBe(404);
  });
});

// ---- SORD-06 / SORD-07 / SORD-09 ------------------------------------------------------------------------------------
describe("SORD-06 start processing, SORD-07 progress notes, SORD-09 mark ready", () => {
  let w: World;
  beforeAll(async () => {
    w = await world();
  });

  it("sales starts processing with a PI: document v1, attached file, audit + timeline rows", async () => {
    const o = await makeOrder(w, "accepted");
    const pi = await file(w.s.sales.id, "order_document", w.S.id);
    const res = await post(startRoute, w.s.sales.jar, o.publicId, "/start-processing", { piUploadId: pi.id });
    expect(res.status).toBe(200);
    const d = supplierOrderSchema.parse(await json(res));
    expect(d.status).toBe("processing");
    expect(d.processingStartedAt).toBeTruthy();
    expect(d.documentCount).toBe(1);
    const doc = await db.document.findFirstOrThrow({ where: { ownerType: "order", ownerId: o.id } });
    expect(doc).toMatchObject({ kind: "pi", fileObjectId: pi.id, version: 1, uploadedById: w.s.sales.id, visibility: "private" });
    expect(await db.fileObject.findUniqueOrThrow({ where: { id: pi.id } })).toMatchObject({ status: "attached", attachedType: "Document", attachedId: doc.id });
    expect(await auditActions(o.id)).toEqual(["order.processing_started", "order.document_added"]);
    expect((await eventsOf(o.id)).map((e) => e.kind)).toEqual(["status_changed", "document_uploaded"]);
  });

  it("start processing without a body; an invalid PI rolls the move back (422); pending → 409; logistics 403", async () => {
    const o = await makeOrder(w, "accepted");
    const bad = await file(w.s.owner.id, "order_message_attachment", w.S.id);
    const r = await post(startRoute, w.s.owner.jar, o.publicId, "/start-processing", { piUploadId: bad.id });
    expect(r.status).toBe(422);
    expect((await row(o.id)).status).toBe("accepted");
    expect(await auditActions(o.id)).toEqual([]);
    expect((await post(startRoute, w.s.logistics.jar, o.publicId, "/start-processing")).status).toBe(403);
    expect((await post(startRoute, w.s.owner.jar, o.publicId, "/start-processing")).status).toBe(200);
    expect((await row(o.id)).status).toBe("processing");
    const again = await post(startRoute, w.s.owner.jar, o.publicId, "/start-processing");
    expect(again.status).toBe(409);
    expect((await json(again)).error.details).toMatchObject({ currentStatus: "processing", attemptedAction: "start_processing" });
    const pending = await makeOrder(w, "pending_supplier_acceptance");
    expect((await post(startRoute, w.s.owner.jar, pending.publicId, "/start-processing")).status).toBe(409);
  });

  it("progress note: a party-visible order_events row on Processing only; finance 403; shown on the detail timeline", async () => {
    const o = await makeOrder(w, "processing");
    const res = await post(noteRoute, w.s.sales.jar, o.publicId, "/progress-notes", { note: "Weaving finished; stitching starts Monday." });
    expect(res.status).toBe(201);
    const ev = orderEventSchema.parse(await json(res));
    expect(ev).toMatchObject({ kind: "progress_note", note: "Weaving finished; stitching starts Monday.", visibility: "parties", actor: { kind: "supplier", companyName: `SORD ${w.tag}` } });
    expect(await auditActions(o.id)).toEqual(["order.progress_note_added"]);
    expect((await row(o.id)).status).toBe("processing");
    const d = supplierOrderSchema.parse(await json(await detail(w.s.viewer.jar, o.publicId)));
    expect(d.timeline.map((e) => e.id)).toContain(ev.id);
    expect((await post(noteRoute, w.s.finance.jar, o.publicId, "/progress-notes", { note: "x" })).status).toBe(403);
    expect((await post(noteRoute, w.s.owner.jar, o.publicId, "/progress-notes", { note: "" })).status).toBe(422);
    const acc = await makeOrder(w, "accepted");
    const r = await post(noteRoute, w.s.owner.jar, acc.publicId, "/progress-notes", { note: "Too early." });
    expect(r.status).toBe(409);
    expect((await json(r)).error.details).toMatchObject({ attemptedAction: "progress_note" });
  });

  it("mark ready: sales and logistics 200, finance and viewer 403, accepted → 409, no shipment created (D4)", async () => {
    const a = await makeOrder(w, "processing");
    const b = await makeOrder(w, "processing");
    const rs = await post(readyRoute, w.s.sales.jar, a.publicId, "/mark-ready");
    expect(rs.status).toBe(200);
    expect(supplierOrderSchema.parse(await json(rs))).toMatchObject({ status: "ready_for_shipment", shipments: [] });
    expect((await post(readyRoute, w.s.logistics.jar, b.publicId, "/mark-ready")).status).toBe(200);
    expect(await db.shipment.count({ where: { orderId: { in: [a.id, b.id] } } })).toBe(0);
    expect(await auditActions(a.id)).toEqual(["order.ready_for_shipment"]);
    const c = await makeOrder(w, "processing");
    for (const role of ["finance", "viewer"] as const) expect((await post(readyRoute, w.s[role].jar, c.publicId, "/mark-ready")).status, role).toBe(403);
    expect((await post(readyRoute, w.s2.jar, c.publicId, "/mark-ready")).status).toBe(404);
    const acc = await makeOrder(w, "accepted");
    const r = await post(readyRoute, w.s.owner.jar, acc.publicId, "/mark-ready");
    expect(r.status).toBe(409);
    expect((await json(r)).error.details).toMatchObject({ currentStatus: "accepted", attemptedAction: "mark_ready" });
  });
});

// ---- SORD-10 --------------------------------------------------------------------------------------------------------
describe("SORD-10 remind buyer", () => {
  let w: World;
  beforeAll(async () => {
    w = await world();
  });

  it("Delivered ≥ 3 days, unconfirmed: notice to buyer members holding confirm_delivery, timeline, audit, shipment stamp", async () => {
    const o = await makeOrder(w, "delivered", { deliveredAt: new Date(Date.now() - 4 * DAY) });
    const shp = await db.shipment.create({ data: { orderId: o.id, method: "sea_fcl", status: "delivered", trackingNumber: "MSKU7654321" } });
    await withFlag("FF_REMINDER_LIMITS", false, async () => {
      const res = await post(remindRoute, w.s.sales.jar, o.publicId, "/remind-buyer");
      expect(res.status).toBe(200);
      const body = reminderResultSchema.parse(await json(res));
      expect(body.recipientCount).toBe(2);
      expect(body.nextAllowedAt).toBeNull();
      const notices = await noticesOf("order.reminder_buyer", o.publicId);
      expect(notices.map((n) => n.userId).sort()).toEqual([w.bOwner.id, w.bManager.id].sort());
      expect(notices[0]!.link).toBe(`/buyer/orders/${o.publicId}`);
      expect((await db.shipment.findUniqueOrThrow({ where: { id: shp.id } })).lastSupplierReminderAt).toBeTruthy();
      expect((await eventsOf(o.id)).map((e) => [e.kind, e.actorKind])).toEqual([["reminder_sent", "supplier"]]);
      expect(await auditActions(o.id)).toEqual(["order.reminded"]);
      // Flag off: the generic write limit only, so a second reminder right away is sent.
      expect((await post(remindRoute, w.s.sales.jar, o.publicId, "/remind-buyer")).status).toBe(200);
    });
  });

  it("FF_REMINDER_LIMITS on (BR-NOT-22): a second reminder within 24 h is 429 reminder_too_soon and writes nothing", async () => {
    const o = await makeOrder(w, "delivered", { deliveredAt: new Date(Date.now() - 4 * DAY) });
    await withFlag("FF_REMINDER_LIMITS", true, async () => {
      const first = reminderResultSchema.parse(await json(await post(remindRoute, w.s.owner.jar, o.publicId, "/remind-buyer")));
      expect(first.nextAllowedAt).toBeTruthy();
      const res = await post(remindRoute, w.s.manager.jar, o.publicId, "/remind-buyer");
      expect(res.status).toBe(429);
      expect((await json(res)).error.details).toMatchObject({ reason: "reminder_too_soon" });
      expect(res.headers.get("retry-after")).toBeTruthy();
    });
    expect((await eventsOf(o.id)).length).toBe(1);
    expect((await noticesOf("order.reminder_buyer", o.publicId)).length).toBe(2);
  });

  it("before 3 days → 409 requirements_not_met; confirmed or not delivered → 409; logistics 403; other company 404", async () => {
    const early = await makeOrder(w, "delivered", { deliveredAt: new Date(Date.now() - 1 * DAY) });
    const r1 = await post(remindRoute, w.s.owner.jar, early.publicId, "/remind-buyer");
    expect(r1.status).toBe(409);
    expect((await json(r1)).error.details.reason).toBe("requirements_not_met");
    const confirmed = await makeOrder(w, "delivered", { deliveredAt: new Date(Date.now() - 4 * DAY), confirmed: true });
    const r2 = await post(remindRoute, w.s.owner.jar, confirmed.publicId, "/remind-buyer");
    expect(r2.status).toBe(409);
    expect((await json(r2)).error.details).toMatchObject({ reason: "invalid_state_transition", attemptedAction: "remind_buyer" });
    const transit = await makeOrder(w, "in_transit");
    expect((await post(remindRoute, w.s.owner.jar, transit.publicId, "/remind-buyer")).status).toBe(409);
    expect((await post(remindRoute, w.s.logistics.jar, early.publicId, "/remind-buyer")).status).toBe(403);
    expect((await post(remindRoute, w.s2.jar, early.publicId, "/remind-buyer")).status).toBe(404);
    expect(await auditActions(early.id)).toEqual([]);
  });
});
