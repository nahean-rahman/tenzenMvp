// T4-16: buyer orders ORD-01…08, ORD-13, ORD-14 (proposed, FF_SUPPLIER_REVIEWS) and BDASH-01 against the real routes
// and database. Per endpoint: success path, the contract's 404 / 409 / 422, permissions per role (viewer 403, other
// company 404), impersonation 403, idempotency, audit + order_events rows and notification rows. BR-ORD-37 (proposed
// default, B-93): the catalog price for the quantity (tier, else fixed, else range lower bound), currency mismatch 422.
// Every test builds its own buyer company (the D6 cart is one Draft per buyer and supplier), so the file is
// order-independent.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  buyerDashboardSchema,
  buyerOrderPageSchema,
  buyerOrderSchema,
  confirmDeliveryResultSchema,
  orderCreateResultSchema,
  reorderResultSchema,
  supplierReviewSchema,
  type FlagKey,
} from "@tenzen/shared";
import { GET as listOrders, POST as createOrder } from "../../apps/web/src/app/api/v1/buyer/orders/route";
import { DELETE as deleteOrder, GET as getOrder, PATCH as patchOrder } from "../../apps/web/src/app/api/v1/buyer/orders/[orderId]/route";
import { POST as submit } from "../../apps/web/src/app/api/v1/buyer/orders/[orderId]/submit/route";
import { POST as cancel } from "../../apps/web/src/app/api/v1/buyer/orders/[orderId]/cancel/route";
import { POST as confirm } from "../../apps/web/src/app/api/v1/buyer/orders/[orderId]/confirm-delivery/route";
import { POST as reorderRoute } from "../../apps/web/src/app/api/v1/buyer/orders/[orderId]/reorder/route";
import { POST as review } from "../../apps/web/src/app/api/v1/buyer/orders/[orderId]/review/route";
import { GET as dashboard } from "../../apps/web/src/app/api/v1/buyer/dashboard/route";
import { GET as supplierMessages } from "../../apps/web/src/app/api/v1/supplier/orders/[orderId]/messages/route";
import { POST as startImp } from "../../apps/web/src/app/api/v1/admin/impersonation/route";
import { resetFlagCache } from "../../apps/web/src/server/flags";
import { Jar, call, createUser, db, freshIp, json, signIn, uniqueEmail, type Json } from "./_helpers";
import { buyerMemberOf, makeBuyerCompany } from "./_buyer";
import { makeCategory, memberOf } from "./_supplier";
import { product } from "./_catalog";
import { staffWith2fa } from "./_staff";
import { withFlag } from "./_products";

afterEach(() => resetFlagCache());
afterAll(async () => db.$disconnect());

const DAY = 86_400_000;
type Member = { id: string; jar: Jar; email: string };

// ---- world ----------------------------------------------------------------------------------------------------------
let S: { id: string; publicId: string };
let S2: { id: string; publicId: string };
let sOwner: Member;
let sFinance: Member;
let categoryId: string;
const P = {} as Record<"tiered" | "fixed" | "range" | "noPrice" | "bdt" | "hidden" | "other", { id: string; publicId: string }>;

async function supplierCo(status: "active" | "suspended" = "active") {
  const tag = randomUUID().slice(0, 8);
  return db.supplierCompany.create({
    data: { id: randomUUID(), legalName: `BO ${tag} Ltd (fictional)`, brandName: `BO ${tag}`, slug: `bo-${tag}`, companyType: "manufacturer", status, verificationLevel: "verified" },
  });
}

beforeAll(async () => {
  S = await supplierCo();
  S2 = await supplierCo();
  sOwner = await memberOf(S.id, "owner", `bo-sown-${randomUUID().slice(0, 4)}`);
  sFinance = await memberOf(S.id, "finance", `bo-sfin-${randomUUID().slice(0, 4)}`);
  categoryId = (await makeCategory()).id;
  P.tiered = await product(S.id, categoryId, { priceType: "tiered", priceMin: null, priceMax: null, moq: 50 } as never);
  await db.product.update({
    where: { id: P.tiered.id },
    data: {
      priceTiers: [
        { minQty: 50, unitPrice: { amountMinor: 500, currency: "USD" } },
        { minQty: 100, unitPrice: { amountMinor: 400, currency: "USD" } },
        { minQty: 1000, unitPrice: { amountMinor: 300, currency: "USD" } },
      ],
    },
  });
  P.fixed = await product(S.id, categoryId, { priceType: "fixed", priceMin: 1000n, priceMax: null, moq: 10 } as never);
  P.range = await product(S.id, categoryId, { priceType: "range", priceMin: 250n, priceMax: 400n, moq: 100 } as never);
  P.noPrice = await product(S.id, categoryId, { priceType: "range", priceMin: null, priceMax: null } as never);
  P.bdt = await product(S.id, categoryId, { currency: "BDT", priceMin: 20_000n, priceMax: 30_000n } as never);
  P.hidden = await product(S.id, categoryId, { status: "pending_review" } as never);
  P.other = await product(S2.id, categoryId, {});
});

/** A fresh buyer company with an owner, a manager and a viewer (signed in) and one address. */
async function buyer() {
  const company = await makeBuyerCompany(randomUUID().slice(0, 8));
  const t = randomUUID().slice(0, 4);
  const owner = await buyerMemberOf(company.id, "owner", `bo-own-${t}`);
  const manager = await buyerMemberOf(company.id, "manager", `bo-man-${t}`);
  const viewer = await buyerMemberOf(company.id, "viewer", `bo-view-${t}`);
  const address = await db.address.create({
    data: { buyerCompanyId: company.id, type: "ship_to", label: "Hamburg warehouse", line1: "Hafenstr. 1 (fictional)", city: "Hamburg", country: "DE", contactName: "Lena Fictional" },
  });
  return { company, owner, manager, viewer, address };
}
type Buyer = Awaited<ReturnType<typeof buyer>>;

async function req(handler: Parameters<typeof call>[0], path: string, o: Parameters<typeof call>[2] = {}) {
  const res = await call(handler, path, o);
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: (text ? JSON.parse(text) : null) as Json };
}
const key = () => ({ "idempotency-key": randomUUID() });
const ordPath = (id: string, tail = "") => `/api/v1/buyer/orders/${id}${tail}`;

async function addLines(m: Member, lines: { productId: string; quantity: number }[], supplierPublicId = S.publicId) {
  return req(createOrder, "/api/v1/buyer/orders", { jar: m.jar, body: { supplierId: supplierPublicId, lines }, headers: key() });
}
const orderRow = (publicId: string) => db.order.findUniqueOrThrow({ where: { publicId }, include: { items: { orderBy: { position: "asc" } } } });
const auditActions = async (entityId: string) =>
  (await db.auditLog.findMany({ where: { entityId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })).map((a) => a.action);

/** A Draft ready to place: one tiered line, ship-to, incoterm, payment terms. */
async function readyDraft(b: Buyer, quantity = 150) {
  const created = await addLines(b.owner, [{ productId: P.tiered.publicId, quantity }]);
  expect(created.status).toBe(201);
  const id = created.body.order.id as string;
  const patched = await req(patchOrder, ordPath(id), {
    method: "PATCH",
    jar: b.owner.jar,
    params: { orderId: id },
    body: { version: created.body.order.version, shipToAddressId: b.address.id, incoterm: "FOB", paymentTerms: "tt" },
  });
  expect(patched.status).toBe(200);
  return patched.body;
}

/** An order inserted straight into a later status (the supplier and shipment steps belong to T4-18 / T4-20). */
async function orderIn(b: Buyer, status: string, over: Record<string, unknown> = {}) {
  const at = new Date();
  return db.order.create({
    data: {
      buyerCompanyId: b.company.id,
      supplierId: S.id,
      createdById: b.owner.id,
      placedByUserId: b.owner.id,
      status: status as never,
      subtotalMinor: 60_000n,
      shippingCostMinor: 0n,
      totalMinor: 60_000n,
      currency: "USD",
      incoterm: "FOB",
      paymentTerms: "tt",
      submittedAt: status === "draft" ? null : at,
      acceptanceDeadline: status === "draft" ? null : new Date(at.getTime() + 5 * DAY),
      items: { create: [{ position: 0, productId: P.tiered.id, name: "Tiered tote (fictional)", quantity: 150, unit: "pieces", unitPriceMinor: 400n, lineTotalMinor: 60_000n }] },
      ...over,
    },
  });
}

// ---- ORD-01 ---------------------------------------------------------------------------------------------------------
describe("ORD-01 Request order (D6 cart Draft, BR-ORD-37 price)", () => {
  it("creates the supplier's Draft with the tier price for the quantity, private to the buyer; audit order.created, no notice", async () => {
    const b = await buyer();
    const r = await addLines(b.owner, [{ productId: P.tiered.publicId, quantity: 150 }]);
    expect(r.status).toBe(201);
    const body = orderCreateResultSchema.parse(r.body);
    expect(body.created).toBe(true);
    expect(body.order).toMatchObject({ status: "draft", source: { kind: "direct" }, currency: "USD", total: { amountMinor: 60_000, currency: "USD" } });
    expect(body.order.lines[0]).toMatchObject({ quantity: 150, unitPrice: { amountMinor: 400 }, belowMoq: false, product: { id: P.tiered.publicId, public: true } });
    expect(body.order.actions).toMatchObject({ edit: true, submit: true, delete: true, cancel: true, message: false, confirmDelivery: false });
    const row = await orderRow(body.order.id);
    expect(await auditActions(row.id)).toEqual(["order.created"]);
    expect(await db.notification.count({ where: { data: { path: ["orderId"], equals: body.order.id } } })).toBe(0);
    // D6: the supplier never sees a direct-request Draft.
    const sup = await req(supplierMessages, ordPath(body.order.id, "/messages").replace("buyer", "supplier"), { jar: sOwner.jar, params: { orderId: body.order.id } });
    expect(sup.status).toBe(404);
  });

  it("adds to the same Draft (200, created false): a product already on it adds up and is re-priced for the new quantity", async () => {
    const b = await buyer();
    const first = await addLines(b.owner, [{ productId: P.tiered.publicId, quantity: 150 }]);
    const second = await addLines(b.manager, [
      { productId: P.tiered.publicId, quantity: 900 },
      { productId: P.fixed.publicId, quantity: 5 },
    ]);
    expect(second.status).toBe(200);
    expect(second.body.created).toBe(false);
    expect(second.body.order.id).toBe(first.body.order.id);
    expect(second.body.order.version).toBe(first.body.order.version + 1);
    const lines = second.body.order.lines as Json[];
    expect(lines.map((l) => [l.product.id, l.quantity, l.unitPrice.amountMinor])).toEqual([
      [P.tiered.publicId, 1050, 300],
      [P.fixed.publicId, 5, 1000],
    ]);
    // Below the fixed product's MOQ (10): a warning only while FF_DIRECT_ORDER_MOQ_CHECK is off.
    expect(lines[1]!.belowMoq).toBe(true);
    expect(second.body.order.total.amountMinor).toBe(1050 * 300 + 5 * 1000);
    const row = await orderRow(first.body.order.id);
    expect(await auditActions(row.id)).toEqual(["order.created", "order.updated"]);
  });

  it("two concurrent first requests for the same supplier both succeed into ONE Draft (unique-violation retry)", async () => {
    // Several pairs so at least one pair really races on the one-cart-Draft unique index.
    const buyers = await Promise.all([1, 2, 3, 4, 5].map(() => buyer()));
    const pairs = await Promise.all(
      buyers.map((b) =>
        Promise.all([
          addLines(b.owner, [{ productId: P.tiered.publicId, quantity: 100 }]),
          addLines(b.manager, [{ productId: P.fixed.publicId, quantity: 20 }]),
        ]),
      ),
    );
    for (const [i, [r1, r2]] of pairs.entries()) {
      const b = buyers[i]!;
      expect([r1.status, r2.status].sort(), `pair ${i}`).toEqual([200, 201]);
      expect(r1.body.order.id).toBe(r2.body.order.id);
      expect([r1.body.created, r2.body.created].sort()).toEqual([false, true]);
      const drafts = await db.order.findMany({ where: { buyerCompanyId: b.company.id, supplierId: S.id, status: "draft" }, include: { items: true } });
      expect(drafts).toHaveLength(1);
      expect(drafts[0]!.items.map((l) => [l.productId, l.quantity]).sort()).toEqual(
        [
          [P.tiered.id, 100],
          [P.fixed.id, 20],
        ].sort(),
      );
      expect((await auditActions(drafts[0]!.id)).sort()).toEqual(["order.created", "order.updated"]);
    }
  });

  it("prices a fixed product as is and a range product at its lower bound; below the first tier takes the first tier", async () => {
    const b = await buyer();
    const r = await addLines(b.owner, [
      { productId: P.fixed.publicId, quantity: 20 },
      { productId: P.range.publicId, quantity: 200 },
      { productId: P.tiered.publicId, quantity: 10 },
    ]);
    expect(r.status).toBe(201);
    expect((r.body.order.lines as Json[]).map((l) => l.unitPrice.amountMinor)).toEqual([1000, 250, 500]);
  });

  it("422: product not public, another supplier's product, no price, currency mismatch, suspended supplier", async () => {
    const b = await buyer();
    const hidden = await addLines(b.owner, [{ productId: P.hidden.publicId, quantity: 10 }]);
    expect(hidden.status).toBe(422);
    expect(hidden.body.error.details).toMatchObject({ reason: "product_unavailable", issues: [{ path: "lines.0.productId", code: "product_unavailable" }] });
    expect((await addLines(b.owner, [{ productId: P.other.publicId, quantity: 10 }])).body.error.details.reason).toBe("product_unavailable");
    const noPrice = await addLines(b.owner, [{ productId: P.noPrice.publicId, quantity: 10 }]);
    expect(noPrice.status).toBe(422);
    expect(noPrice.body.error.details.issues[0].code).toBe("price_unavailable");
    const mixed = await addLines(b.owner, [
      { productId: P.fixed.publicId, quantity: 10 },
      { productId: P.bdt.publicId, quantity: 10 },
    ]);
    expect(mixed.status).toBe(422);
    expect(mixed.body.error.details).toMatchObject({ reason: "currency_mismatch", issues: [{ path: "lines.1.productId", code: "currency_mismatch" }] });
    // Into an existing USD Draft.
    expect((await addLines(b.owner, [{ productId: P.fixed.publicId, quantity: 10 }])).status).toBe(201);
    expect((await addLines(b.owner, [{ productId: P.bdt.publicId, quantity: 10 }])).body.error.details.reason).toBe("currency_mismatch");
    // BR-SUP-01: a suspended supplier.
    const sus = await supplierCo("suspended");
    const susProduct = await product(sus.id, categoryId, {});
    const r = await addLines(b.owner, [{ productId: susProduct.publicId, quantity: 600 }], sus.publicId);
    expect(r.status).toBe(422);
    expect(r.body.error.details.reason).toBe("supplier_suspended");
    expect(await db.order.count({ where: { buyerCompanyId: b.company.id } })).toBe(1);
  });

  it("idempotency key-required: same key and body replay the first response; no key is 422", async () => {
    const b = await buyer();
    const headers = key();
    const body = { supplierId: S.publicId, lines: [{ productId: P.fixed.publicId, quantity: 12 }] };
    const a = await req(createOrder, "/api/v1/buyer/orders", { jar: b.owner.jar, body, headers });
    const again = await req(createOrder, "/api/v1/buyer/orders", { jar: b.owner.jar, body, headers });
    expect(a.status).toBe(201);
    expect(again.status).toBe(201);
    expect(again.headers.get("idempotent-replayed")).toBe("true");
    expect((await orderRow(a.body.order.id)).items).toHaveLength(1);
    expect((await orderRow(a.body.order.id)).items[0]!.quantity).toBe(12);
    const noKey = await req(createOrder, "/api/v1/buyer/orders", { jar: b.owner.jar, body });
    expect(noKey.status).toBe(422);
  });

  it("permissions: viewer 403, supplier 403, unverified e-mail 403 email_not_verified, impersonation 403", async () => {
    const b = await buyer();
    const body = { supplierId: S.publicId, lines: [{ productId: P.fixed.publicId, quantity: 12 }] };
    expect((await req(createOrder, "/api/v1/buyer/orders", { jar: b.viewer.jar, body, headers: key() })).status).toBe(403);
    expect((await req(createOrder, "/api/v1/buyer/orders", { jar: sOwner.jar, body, headers: key() })).status).toBe(403);
    const u = await createUser({ email: uniqueEmail("bo-unverified") });
    await db.membership.create({ data: { userId: u.id, companyKind: "buyer", buyerCompanyId: b.company.id, role: "owner" } });
    const { jar } = await signIn(u.email, undefined, new Jar(freshIp()));
    await db.user.update({ where: { id: u.id }, data: { emailVerified: false } });
    const unv = await req(createOrder, "/api/v1/buyer/orders", { jar, body, headers: key() });
    expect(unv.status).toBe(403);
    expect(unv.body.error.details.reason).toBe("email_not_verified");
    const admin = await staffWith2fa(["super_admin"], `bo-imp-${randomUUID().slice(0, 4)}`);
    expect((await call(startImp, "/api/v1/admin/impersonation", { jar: admin.jar, body: { targetUserId: b.owner.id, reason: "Fictional support case" } })).status).toBe(201);
    const imp = await req(createOrder, "/api/v1/buyer/orders", { jar: admin.jar, body, headers: key() });
    expect(imp.status).toBe(403);
    expect(imp.body.error.details.reason).toBe("impersonation_read_only");
    expect(await db.order.count({ where: { buyerCompanyId: b.company.id } })).toBe(0);
  });
});

describe("ORD-01 / ORD-02 bounds (security M4 L-5, T4-43)", () => {
  it("a repeated product whose summed quantity passes 100,000,000 is 422 too_big (new Draft and existing cart line); nothing written", async () => {
    const b = await buyer();
    const fifty = Array.from({ length: 50 }, () => ({ productId: P.fixed.publicId, quantity: 100_000_000 }));
    const r = await addLines(b.owner, fifty);
    expect(r.status).toBe(422);
    expect(r.body.error.details.issues[0]).toMatchObject({ path: "lines.0.quantity", code: "too_big" });
    expect(await db.order.count({ where: { buyerCompanyId: b.company.id } })).toBe(0);
    // Existing cart line + new quantity.
    expect((await addLines(b.owner, [{ productId: P.fixed.publicId, quantity: 60_000_000 }])).status).toBe(201);
    const more = await addLines(b.owner, [{ productId: P.fixed.publicId, quantity: 60_000_000 }]);
    expect(more.status).toBe(422);
    expect(more.body.error.details.issues[0]).toMatchObject({ path: "lines.0.quantity", code: "too_big" });
    const [draft] = await db.order.findMany({ where: { buyerCompanyId: b.company.id }, include: { items: true } });
    expect(draft!.items.map((i) => i.quantity)).toEqual([60_000_000]);
  });

  it("a line or order total past MONEY_MINOR_MAX is 422 too_big (never a 500 from the int64 columns)", async () => {
    const pricey = await product(S.id, categoryId, { priceType: "fixed", priceMin: 9_007_199_254_740_991n, priceMax: null, moq: 1 } as never);
    const b = await buyer();
    const r = await addLines(b.owner, [{ productId: pricey.publicId, quantity: 2 }]);
    expect(r.status).toBe(422);
    expect(r.body.error.details.issues[0]).toMatchObject({ path: "lines.0", code: "too_big" });
    // ORD-02: raising a line's quantity past the bound is refused too.
    const ok = await addLines(b.owner, [{ productId: pricey.publicId, quantity: 1 }]);
    expect(ok.status).toBe(201);
    const id = ok.body.order.id as string;
    const lineId = ok.body.order.lines[0].id as string;
    const patched = await req(patchOrder, ordPath(id), { method: "PATCH", jar: b.owner.jar, params: { orderId: id }, body: { version: ok.body.order.version, lines: [{ lineId, quantity: 3 }] } });
    expect(patched.status).toBe(422);
    expect(patched.body.error.details.issues[0]).toMatchObject({ code: "too_big" });
    expect((await orderRow(id)).items.map((i) => i.quantity)).toEqual([1]);
  });
});

describe("self-orders (BR-ORD-38, B-95 approved by D-31; FF_BLOCK_SELF_ORDERS; T4-43)", () => {
  it("ORD-01, ORD-03 and ORD-13 are 403 self_order for a user in both companies, nothing written; with the flag off (production) they may order", async () => {
    const b = await buyer();
    await db.membership.create({ data: { userId: b.owner.id, companyKind: "supplier", supplierCompanyId: S.id, role: "sales" } });
    // Off branch (production keeps FF_BLOCK_SELF_ORDERS off): the Draft can still be built.
    let off: Awaited<ReturnType<typeof readyDraft>> | undefined;
    await withFlag("FF_BLOCK_SELF_ORDERS", false, async () => {
      off = await readyDraft(b);
    });
    if (!off) throw new Error("draft not created");
    expect(off.status).toBe("draft");
    // Approved default (flag on): every self-order path is refused.
    const add = await addLines(b.owner, [{ productId: P.fixed.publicId, quantity: 20 }]);
    expect(add.status).toBe(403);
    expect(add.body.error.details.reason).toBe("self_order");
    const placed = await req(submit, ordPath(off.id, "/submit"), { jar: b.owner.jar, params: { orderId: off.id }, body: { version: off.version }, headers: key() });
    expect(placed.status).toBe(403);
    expect(placed.body.error.details.reason).toBe("self_order");
    expect((await orderRow(off.id)).status).toBe("draft");
    const done = await orderIn(b, "completed");
    const again = await req(reorderRoute, ordPath(done.publicId, "/reorder"), { jar: b.owner.jar, params: { orderId: done.publicId }, headers: key() });
    expect(again.status).toBe(403);
    expect(again.body.error.details.reason).toBe("self_order");
    // A colleague who belongs to the buyer company only is not refused.
    // (The cart Draft exists, so the manager's lines are added to it: 200.)
    const add2 = await addLines(b.manager, [{ productId: P.fixed.publicId, quantity: 20 }]);
    expect(add2.status).toBe(200);
  });
});

// ---- ORD-02 / ORD-04 ------------------------------------------------------------------------------------------------
describe("ORD-02 edit Draft (versioned) and ORD-04 delete Draft", () => {
  it("edits lines (re-priced on a direct Draft), ship-to snapshot, incoterm and payment terms; audit order.updated", async () => {
    const b = await buyer();
    const created = (await addLines(b.owner, [{ productId: P.tiered.publicId, quantity: 150 }, { productId: P.fixed.publicId, quantity: 20 }])).body.order;
    const [tier] = created.lines as Json[];
    const r = await req(patchOrder, ordPath(created.id), {
      method: "PATCH",
      jar: b.manager.jar,
      params: { orderId: created.id },
      body: { version: created.version, lines: [{ lineId: tier!.id, quantity: 1200 }, { productId: P.range.publicId, quantity: 300 }], shipToAddressId: b.address.id, incoterm: "FOB", paymentTerms: "lc_at_sight" },
    });
    // B-40 (approved D-31, FF_DIRECT_ORDER_MOQ_CHECK on): a direct Draft's incoterm must be one its products offer (all
    // three offer FOB only); another incoterm is 422 incoterm_not_offered (covered by the B-40 test below).
    expect(r.status).toBe(200);
    const o = buyerOrderSchema.parse(r.body);
    expect(o.version).toBe(created.version + 1);
    expect(o.lines.map((l) => [l.product?.id, l.quantity, l.unitPrice.amountMinor])).toEqual([
      [P.tiered.publicId, 1200, 300],
      [P.range.publicId, 300, 250],
    ]);
    expect(o.total.amountMinor).toBe(1200 * 300 + 300 * 250);
    expect(o).toMatchObject({ incoterm: "FOB", paymentTerms: "L/C at sight", paymentTermsCode: "lc_at_sight", shipTo: { addressId: b.address.id, city: "Hamburg", country: "DE" } });
    const row = await orderRow(created.id);
    const audits = await db.auditLog.findMany({ where: { entityId: row.id, action: "order.updated" } });
    expect(audits).toHaveLength(1);
    expect(audits[0]!.after).toMatchObject({ incoterm: "FOB", paymentTerms: "lc_at_sight", lines: 2 });
    // Clear ship-to with null.
    const cleared = await req(patchOrder, ordPath(created.id), { method: "PATCH", jar: b.owner.jar, params: { orderId: created.id }, body: { version: o.version, shipToAddressId: null } });
    expect(cleared.body.shipTo).toBeNull();
  });

  it("409 stale_version with currentVersion; 409 invalid_state_transition (edit) once placed; 422 foreign address and PO number while FF_DIRECT_ORDER_MOQ_CHECK is off", async () => {
    const b = await buyer();
    const other = await buyer();
    const created = (await addLines(b.owner, [{ productId: P.fixed.publicId, quantity: 20 }])).body.order;
    const stale = await req(patchOrder, ordPath(created.id), { method: "PATCH", jar: b.owner.jar, params: { orderId: created.id }, body: { version: created.version + 5, incoterm: "FOB" } });
    expect(stale.status).toBe(409);
    expect(stale.body.error.details).toMatchObject({ reason: "stale_version", currentVersion: created.version });
    const foreign = await req(patchOrder, ordPath(created.id), { method: "PATCH", jar: b.owner.jar, params: { orderId: created.id }, body: { version: created.version, shipToAddressId: other.address.id } });
    expect(foreign.status).toBe(422);
    await withFlag("FF_DIRECT_ORDER_MOQ_CHECK" as FlagKey, false, async () => {
      const po = await req(patchOrder, ordPath(created.id), { method: "PATCH", jar: b.owner.jar, params: { orderId: created.id }, body: { version: created.version, buyerPoNumber: "PO-1" } });
      expect(po.status).toBe(422);
    });
    await withFlag("FF_DIRECT_ORDER_MOQ_CHECK" as FlagKey, true, async () => {
      const ok = await req(patchOrder, ordPath(created.id), { method: "PATCH", jar: b.owner.jar, params: { orderId: created.id }, body: { version: created.version, buyerPoNumber: "PO-1" } });
      expect(ok.status).toBe(200);
      expect(ok.body.buyerPoNumber).toBe("PO-1");
    });
    const placed = await orderIn(b, "pending_supplier_acceptance");
    const r = await req(patchOrder, ordPath(placed.publicId), { method: "PATCH", jar: b.owner.jar, params: { orderId: placed.publicId }, body: { version: placed.version, incoterm: "FOB" } });
    expect(r.status).toBe(409);
    expect(r.body.error.details).toMatchObject({ reason: "invalid_state_transition", attemptedAction: "edit", currentStatus: "pending_supplier_acceptance" });
  });

  it("B-40 (FF_DIRECT_ORDER_MOQ_CHECK on): shippingOptions from the product incoterms; another incoterm 422 incoterm_not_offered on ORD-02 and ORD-03; PO number and forwarder saved; below MOQ blocks ORD-03", async () => {
    const b = await buyer();
    const cifFob = await product(S.id, categoryId, { priceType: "fixed", priceMin: 700n, priceMax: null, moq: 5, incoterms: ["CIF", "FOB"] } as never);
    const created = (await addLines(b.owner, [{ productId: P.fixed.publicId, quantity: 20 }, { productId: cifFob.publicId, quantity: 5 }])).body.order;
    await withFlag("FF_DIRECT_ORDER_MOQ_CHECK" as FlagKey, false, async () => {
      expect((await req(getOrder, ordPath(created.id), { jar: b.owner.jar, params: { orderId: created.id } })).body.shippingOptions).toBeNull();
    });
    await withFlag("FF_DIRECT_ORDER_MOQ_CHECK" as FlagKey, true, async () => {
      const view = await req(getOrder, ordPath(created.id), { jar: b.owner.jar, params: { orderId: created.id } });
      expect(buyerOrderSchema.parse(view.body).shippingOptions).toEqual(["FOB"]);
      const bad = await req(patchOrder, ordPath(created.id), { method: "PATCH", jar: b.owner.jar, params: { orderId: created.id }, body: { version: created.version, incoterm: "CIF" } });
      expect(bad.status).toBe(422);
      expect(bad.body.error.details).toMatchObject({ reason: "incoterm_not_offered", shippingOptions: ["FOB"] });
      expect(bad.body.error.details.issues[0]).toMatchObject({ path: "incoterm", code: "incoterm_not_offered" });
      expect((await orderRow(created.id)).incoterm).toBeNull();
      const ok = await req(patchOrder, ordPath(created.id), {
        method: "PATCH",
        jar: b.owner.jar,
        params: { orderId: created.id },
        body: { version: created.version, incoterm: "FOB", buyerPoNumber: "PO-HH-118", forwarderNote: "Kuehne Spedition, Jan Peters (fictional)", shipToAddressId: b.address.id, paymentTerms: "tt" },
      });
      expect(ok.status).toBe(200);
      expect(ok.body).toMatchObject({ incoterm: "FOB", buyerPoNumber: "PO-HH-118", forwarderNote: "Kuehne Spedition, Jan Peters (fictional)" });
      // ORD-03 re-checks: an incoterm the products no longer offer (changed behind the Draft) is refused.
      await db.order.update({ where: { publicId: created.id }, data: { incoterm: "DDP" } });
      const refused = await req(submit, ordPath(created.id, "/submit"), { jar: b.owner.jar, params: { orderId: created.id }, body: { version: ok.body.version }, headers: key() });
      expect(refused.status).toBe(422);
      expect(refused.body.error.details.reason).toBe("incoterm_not_offered");
      expect((await orderRow(created.id)).status).toBe("draft");
      await db.order.update({ where: { publicId: created.id }, data: { incoterm: "FOB" } });
      // Below the MOQ blocks the request for that supplier (BR-ORD-27).
      const low = (await orderRow(created.id)).items.find((i) => i.productId === cifFob.id)!;
      const dropped = await req(patchOrder, ordPath(created.id), { method: "PATCH", jar: b.owner.jar, params: { orderId: created.id }, body: { version: ok.body.version, lines: [{ lineId: (await orderRow(created.id)).items.find((i) => i.productId === P.fixed.id)!.id, quantity: 2 }, { lineId: low.id, quantity: 5 }] } });
      expect(dropped.status).toBe(200);
      const blocked = await req(submit, ordPath(created.id, "/submit"), { jar: b.owner.jar, params: { orderId: created.id }, body: { version: dropped.body.version }, headers: key() });
      expect(blocked.status).toBe(422);
      expect(blocked.body.error.details.reason).toBe("below_moq");
      const fixed = await req(patchOrder, ordPath(created.id), { method: "PATCH", jar: b.owner.jar, params: { orderId: created.id }, body: { version: dropped.body.version, lines: [{ lineId: (await orderRow(created.id)).items.find((i) => i.productId === P.fixed.id)!.id, quantity: 10 }, { lineId: low.id, quantity: 5 }] } });
      const placed = await req(submit, ordPath(created.id, "/submit"), { jar: b.owner.jar, params: { orderId: created.id }, body: { version: fixed.body.version }, headers: key() });
      expect(placed.status).toBe(200);
      expect(placed.body).toMatchObject({ status: "pending_supplier_acceptance", incoterm: "FOB", buyerPoNumber: "PO-HH-118" });
      // Placed: no shipping options any more; a converted Draft has none either.
      expect(placed.body.shippingOptions).toBeNull();
      const inquiry = await db.inquiry.create({ data: { buyerCompanyId: b.company.id, supplierId: S.id, createdById: b.owner.id, status: "converted_order" } });
      const conv = await orderIn(b, "draft", { inquiryId: inquiry.id });
      expect((await req(getOrder, ordPath(conv.publicId), { jar: b.owner.jar, params: { orderId: conv.publicId } })).body.shippingOptions).toBeNull();
    });
  });

  it("viewer 403; another company 404; a Convert-to-order Draft keeps its prices and refuses new lines (422)", async () => {
    const b = await buyer();
    const other = await buyer();
    const created = (await addLines(b.owner, [{ productId: P.fixed.publicId, quantity: 20 }])).body.order;
    expect((await req(patchOrder, ordPath(created.id), { method: "PATCH", jar: b.viewer.jar, params: { orderId: created.id }, body: { version: 1 } })).status).toBe(403);
    expect((await req(patchOrder, ordPath(created.id), { method: "PATCH", jar: other.owner.jar, params: { orderId: created.id }, body: { version: 1 } })).status).toBe(404);
    expect((await req(getOrder, ordPath(created.id), { jar: other.owner.jar, params: { orderId: created.id } })).status).toBe(404);
    const inquiry = await db.inquiry.create({ data: { buyerCompanyId: b.company.id, supplierId: S.id, createdById: b.owner.id, status: "converted_order" } });
    const conv = await orderIn(b, "draft", { inquiryId: inquiry.id });
    const line = (await orderRow(conv.publicId)).items[0]!;
    const edit = await req(patchOrder, ordPath(conv.publicId), { method: "PATCH", jar: b.owner.jar, params: { orderId: conv.publicId }, body: { version: conv.version, lines: [{ lineId: line.id, quantity: 2000 }] } });
    expect(edit.status).toBe(200);
    expect(edit.body.lines[0]).toMatchObject({ quantity: 2000, unitPrice: { amountMinor: 400 } });
    expect(edit.body.source).toMatchObject({ kind: "inquiry", inquiryId: inquiry.publicId });
    const add = await req(patchOrder, ordPath(conv.publicId), { method: "PATCH", jar: b.owner.jar, params: { orderId: conv.publicId }, body: { version: edit.body.version, lines: [{ lineId: line.id, quantity: 2000 }, { productId: P.fixed.publicId, quantity: 20 }] } });
    expect(add.status).toBe(422);
    expect(add.body.error.details.issues[0].code).toBe("line_add_not_allowed");
  });

  it("ORD-04: soft delete (204), then 404 everywhere and gone from the list; non-Draft 409; viewer 403", async () => {
    const b = await buyer();
    const created = (await addLines(b.owner, [{ productId: P.fixed.publicId, quantity: 20 }])).body.order;
    expect((await req(deleteOrder, ordPath(created.id), { method: "DELETE", jar: b.viewer.jar, params: { orderId: created.id } })).status).toBe(403);
    const del = await req(deleteOrder, ordPath(created.id), { method: "DELETE", jar: b.owner.jar, params: { orderId: created.id } });
    expect(del.status).toBe(204);
    const row = await orderRow(created.id);
    expect(row.deletedAt).not.toBeNull();
    expect(await auditActions(row.id)).toEqual(["order.created", "order.deleted"]);
    expect((await req(getOrder, ordPath(created.id), { jar: b.owner.jar, params: { orderId: created.id } })).status).toBe(404);
    expect((await req(deleteOrder, ordPath(created.id), { method: "DELETE", jar: b.owner.jar, params: { orderId: created.id } })).status).toBe(404);
    expect((await req(listOrders, "/api/v1/buyer/orders?status=draft", { jar: b.owner.jar })).body.items).toHaveLength(0);
    // A new Request order starts a fresh cart.
    expect((await addLines(b.owner, [{ productId: P.fixed.publicId, quantity: 20 }])).status).toBe(201);
    const placed = await orderIn(b, "pending_supplier_acceptance");
    const r = await req(deleteOrder, ordPath(placed.publicId), { method: "DELETE", jar: b.owner.jar, params: { orderId: placed.publicId } });
    expect(r.status).toBe(409);
    expect(r.body.error.details.attemptedAction).toBe("delete");
  });
});

// ---- ORD-03 ---------------------------------------------------------------------------------------------------------
describe("ORD-03 Place order (Draft → Pending Supplier Acceptance)", () => {
  it("places: deadline + 5 d, fx 1, placed_by, audit order.submitted + timeline row, BR-NOT-06 notices to both companies", async () => {
    const b = await buyer();
    const draft = await readyDraft(b);
    const before = Date.now();
    const r = await req(submit, ordPath(draft.id, "/submit"), { jar: b.manager.jar, params: { orderId: draft.id }, body: { version: draft.version }, headers: key() });
    expect(r.status).toBe(200);
    const o = buyerOrderSchema.parse(r.body);
    expect(o).toMatchObject({ status: "pending_supplier_acceptance", effectiveStatus: "pending_supplier_acceptance", fxRateToUsd: "1" });
    const deadline = new Date(o.acceptanceDeadline!).getTime();
    expect(deadline - before).toBeGreaterThanOrEqual(5 * DAY - 60_000);
    expect(deadline - Date.now()).toBeLessThanOrEqual(5 * DAY);
    expect(o.timeline.map((e) => [e.kind, e.toStatus])).toEqual([["status_changed", "pending_supplier_acceptance"]]);
    expect(o.actions).toMatchObject({ edit: false, cancel: true, message: true });
    const row = await orderRow(o.id);
    expect(row.placedByUserId).toBe(b.manager.id);
    expect(await auditActions(row.id)).toContain("order.submitted");
    const notices = await db.notification.findMany({ where: { data: { path: ["orderId"], equals: o.id } }, select: { userId: true, type: true } });
    expect(notices.filter((n) => n.type === "order.submitted_supplier").map((n) => n.userId)).toContain(sOwner.id);
    expect(notices.filter((n) => n.type === "order.submitted_buyer").map((n) => n.userId)).toEqual(expect.arrayContaining([b.owner.id, b.manager.id, b.viewer.id]));
    // The supplier now reads it (SORD-11 thread is readable).
    expect((await req(supplierMessages, `/api/v1/supplier/orders/${o.id}/messages`, { jar: sOwner.jar, params: { orderId: o.id } })).status).toBe(200);
  });

  it("422 requirements_not_met with details.fields; 409 stale version; a repeat is 409 invalid_state_transition; key replays", async () => {
    const b = await buyer();
    const created = (await addLines(b.owner, [{ productId: P.fixed.publicId, quantity: 20 }])).body.order;
    const missing = await req(submit, ordPath(created.id, "/submit"), { jar: b.owner.jar, params: { orderId: created.id }, body: { version: created.version } });
    expect(missing.status).toBe(422);
    expect(missing.body.error.details).toMatchObject({ reason: "requirements_not_met", fields: ["shipTo", "incoterm", "paymentTerms"] });
    expect((await orderRow(created.id)).status).toBe("draft");
    const b2 = await buyer();
    const d2 = await readyDraft(b2);
    const stale = await req(submit, ordPath(d2.id, "/submit"), { jar: b2.owner.jar, params: { orderId: d2.id }, body: { version: d2.version - 1 } });
    expect(stale.status).toBe(409);
    expect(stale.body.error.details.reason).toBe("stale_version");
    const headers = key();
    const ok = await req(submit, ordPath(d2.id, "/submit"), { jar: b2.owner.jar, params: { orderId: d2.id }, body: { version: d2.version }, headers });
    expect(ok.status).toBe(200);
    const replay = await req(submit, ordPath(d2.id, "/submit"), { jar: b2.owner.jar, params: { orderId: d2.id }, body: { version: d2.version }, headers });
    expect(replay.status).toBe(200);
    expect(replay.headers.get("idempotent-replayed")).toBe("true");
    const again = await req(submit, ordPath(d2.id, "/submit"), { jar: b2.owner.jar, params: { orderId: d2.id }, body: { version: ok.body.version } });
    expect(again.status).toBe(409);
    expect(again.body.error.details).toMatchObject({ reason: "invalid_state_transition", currentStatus: "pending_supplier_acceptance" });
    const row = await orderRow(d2.id);
    expect((await auditActions(row.id)).filter((a) => a === "order.submitted")).toHaveLength(1);
  });

  it("re-checks under the lock: a product no longer public is 422 product_unavailable and the Draft stays; MOQ blocks only with the flag on", async () => {
    const b = await buyer();
    const extra = await product(S.id, categoryId, { priceType: "fixed", priceMin: 700n, priceMax: null, moq: 100 } as never);
    const created = (await addLines(b.owner, [{ productId: extra.publicId, quantity: 20 }])).body.order;
    const draft = (await req(patchOrder, ordPath(created.id), { method: "PATCH", jar: b.owner.jar, params: { orderId: created.id }, body: { version: created.version, shipToAddressId: b.address.id, incoterm: "FOB", paymentTerms: "dp" } })).body;
    expect(draft.lines[0].belowMoq).toBe(true);
    await withFlag("FF_DIRECT_ORDER_MOQ_CHECK" as FlagKey, true, async () => {
      const r = await req(submit, ordPath(draft.id, "/submit"), { jar: b.owner.jar, params: { orderId: draft.id }, body: { version: draft.version } });
      expect(r.status).toBe(422);
      expect(r.body.error.details.issues[0].code).toBe("below_moq");
    });
    await db.product.update({ where: { id: extra.id }, data: { deletedAt: new Date() } });
    const r = await req(submit, ordPath(draft.id, "/submit"), { jar: b.owner.jar, params: { orderId: draft.id }, body: { version: draft.version } });
    expect(r.status).toBe(422);
    expect(r.body.error.details.reason).toBe("product_unavailable");
    expect((await orderRow(draft.id)).status).toBe("draft");
    expect(await db.notification.count({ where: { data: { path: ["orderId"], equals: draft.id } } })).toBe(0);
  });

  it("viewer 403; another company 404", async () => {
    const b = await buyer();
    const other = await buyer();
    const draft = await readyDraft(b);
    expect((await req(submit, ordPath(draft.id, "/submit"), { jar: b.viewer.jar, params: { orderId: draft.id }, body: { version: draft.version } })).status).toBe(403);
    expect((await req(submit, ordPath(draft.id, "/submit"), { jar: other.owner.jar, params: { orderId: draft.id }, body: { version: draft.version } })).status).toBe(404);
  });
});

// ---- ORD-05 / ORD-06 ------------------------------------------------------------------------------------------------
describe("ORD-05 list and ORD-06 detail", () => {
  it("lists the company's orders with filters, statusCounts and includeLines; another company's orders never appear", async () => {
    const b = await buyer();
    const other = await buyer();
    await orderIn(other, "processing");
    const draft = (await addLines(b.owner, [{ productId: P.fixed.publicId, quantity: 20 }])).body.order;
    const pend = await orderIn(b, "pending_supplier_acceptance");
    const proc = await orderIn(b, "processing", { hasOpenDispute: true });
    const s2Order = await orderIn(b, "completed", { supplierId: S2.id });
    const all = await req(listOrders, "/api/v1/buyer/orders", { jar: b.viewer.jar });
    expect(all.status).toBe(200);
    const page = buyerOrderPageSchema.parse(all.body);
    expect(page.items.map((i) => i.id).sort()).toEqual([draft.id, pend.publicId, proc.publicId, s2Order.publicId].sort());
    expect(page.statusCounts).toMatchObject({ draft: 1, pending_supplier_acceptance: 1, processing: 1, completed: 1 });
    const drafts = buyerOrderPageSchema.parse((await req(listOrders, "/api/v1/buyer/orders?status=draft&includeLines=true", { jar: b.owner.jar })).body);
    expect(drafts.items.map((i) => i.id)).toEqual([draft.id]);
    expect(drafts.items[0]!.lines).toHaveLength(1);
    expect(drafts.statusCounts.processing).toBe(1);
    const bySupplier = await req(listOrders, `/api/v1/buyer/orders?supplierId=${S2.publicId}`, { jar: b.owner.jar });
    expect(bySupplier.body.items.map((i: Json) => i.id)).toEqual([s2Order.publicId]);
    expect((await req(listOrders, "/api/v1/buyer/orders?disputed=true", { jar: b.owner.jar })).body.items.map((i: Json) => i.id)).toEqual([proc.publicId]);
    expect((await req(listOrders, `/api/v1/buyer/orders?q=${pend.publicId}`, { jar: b.owner.jar })).body.items.map((i: Json) => i.id)).toEqual([pend.publicId]);
    const paged = await req(listOrders, "/api/v1/buyer/orders?limit=2", { jar: b.owner.jar });
    expect(paged.body.items).toHaveLength(2);
    const next = await req(listOrders, `/api/v1/buyer/orders?limit=2&cursor=${paged.body.nextCursor}`, { jar: b.owner.jar });
    expect(next.body.items).toHaveLength(2);
    expect(next.body.nextCursor).toBeNull();
    expect((await req(listOrders, "/api/v1/buyer/orders?includeLines=true&limit=21", { jar: b.owner.jar })).status).toBe(422);
    expect((await req(listOrders, "/api/v1/buyer/orders", { jar: sOwner.jar })).status).toBe(403);
  });

  it("D12 (UX-5): a Pending order past its deadline counts and filters as Cancelled, as its row shows", async () => {
    const b = await buyer();
    const live = await orderIn(b, "pending_supplier_acceptance");
    const late = await orderIn(b, "pending_supplier_acceptance", { acceptanceDeadline: new Date(Date.now() - 60_000) });
    await orderIn(b, "cancelled");
    const page = buyerOrderPageSchema.parse((await req(listOrders, "/api/v1/buyer/orders", { jar: b.owner.jar })).body);
    expect(page.statusCounts).toEqual({ pending_supplier_acceptance: 1, cancelled: 2 });
    const pending = buyerOrderPageSchema.parse((await req(listOrders, "/api/v1/buyer/orders?status=pending_supplier_acceptance", { jar: b.owner.jar })).body);
    expect(pending.items.map((i) => i.id)).toEqual([live.publicId]);
    const cancelled = buyerOrderPageSchema.parse((await req(listOrders, "/api/v1/buyer/orders?status=cancelled", { jar: b.owner.jar })).body);
    expect(cancelled.items.find((i) => i.id === late.publicId)).toMatchObject({ status: "pending_supplier_acceptance", effectiveStatus: "cancelled" });
    expect(cancelled.items).toHaveLength(2);
  });

  it("detail: viewer gets every action false; the party timeline hides staff-only rows; payment row (D1); malformed id 404", async () => {
    const b = await buyer();
    const o = await orderIn(b, "accepted", { acceptedAt: new Date() });
    await db.payment.create({ data: { orderId: o.id, amountMinor: 60_000n, currency: "USD", status: "awaiting" } });
    await db.orderEvent.create({ data: { orderId: o.id, kind: "status_changed", fromStatus: "pending_supplier_acceptance", toStatus: "accepted", actorKind: "supplier", actorId: sOwner.id, actorCompanyId: S.id } });
    await db.orderEvent.create({ data: { orderId: o.id, kind: "staff_note", actorKind: "staff", visibility: "staff", note: "Internal only (fictional)" } });
    const r = await req(getOrder, ordPath(o.publicId), { jar: b.viewer.jar, params: { orderId: o.publicId } });
    expect(r.status).toBe(200);
    const d = buyerOrderSchema.parse(r.body);
    expect(Object.values(d.actions).every((v) => v === false)).toBe(true);
    expect(d.timeline.map((e) => e.kind)).toEqual(["status_changed"]);
    expect(d.timeline[0]!.actor).toMatchObject({ kind: "supplier" });
    expect(d.payment).toMatchObject({ status: "awaiting", masked: false, amount: { amountMinor: 60_000 } });
    expect(d.supplier.id).toBe(S.publicId);
    expect((await req(getOrder, ordPath("ORD-x"), { jar: b.owner.jar, params: { orderId: "ORD-x" } })).status).toBe(404);
    const owner = buyerOrderSchema.parse((await req(getOrder, ordPath(o.publicId), { jar: b.owner.jar, params: { orderId: o.publicId } })).body);
    // B-11 approved (D-31), FF_DISPUTE_WINDOW_EXTENDED on by default: a party may report a problem from Accepted.
    expect(owner.actions).toMatchObject({ cancel: false, message: true, confirmDelivery: false, reorder: false, review: false, reportProblem: true });
    // Off branch (production keeps the flag off): the approved minimum BR-DSP-04 window does not include Accepted.
    await withFlag("FF_DISPUTE_WINDOW_EXTENDED", false, async () => {
      const min = buyerOrderSchema.parse((await req(getOrder, ordPath(o.publicId), { jar: b.owner.jar, params: { orderId: o.publicId } })).body);
      expect(min.actions.reportProblem).toBe(false);
    });
  });
});

// ---- ORD-07 ---------------------------------------------------------------------------------------------------------
describe("ORD-07 cancel (BR-ORD-07, D12)", () => {
  it("cancels a Pending order with a reason (audit order.cancelled, timeline, supplier notice with FF_NOTIFY_ORDER_EVENTS on; none with it off)", async () => {
    const b = await buyer();
    const o = await orderIn(b, "pending_supplier_acceptance");
    const r = await req(cancel, ordPath(o.publicId, "/cancel"), { jar: b.owner.jar, params: { orderId: o.publicId }, body: { reason: "Ordered twice by mistake" }, headers: key() });
    expect(r.status).toBe(200);
    const d = buyerOrderSchema.parse(r.body);
    expect(d).toMatchObject({ status: "cancelled", cancelReason: "Ordered twice by mistake", cancelledBy: { kind: "buyer" } });
    expect(await auditActions(o.id)).toEqual(["order.cancelled"]);
    expect(d.timeline.at(-1)).toMatchObject({ kind: "status_changed", toStatus: "cancelled", note: "Ordered twice by mistake" });
    // B-92 approved (D-31), FF_NOTIFY_ORDER_EVENTS on by default: a buyer cancel notifies the supplier members only.
    const sent = await db.notification.findMany({ where: { data: { path: ["orderId"], equals: o.publicId } }, select: { userId: true, type: true } });
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.every((n) => n.type === "order.status_changed_supplier")).toBe(true);
    expect(sent.map((n) => n.userId)).toContain(sOwner.id);
    expect(sent.map((n) => n.userId)).not.toContain(b.owner.id);
    const again = await req(cancel, ordPath(o.publicId, "/cancel"), { jar: b.owner.jar, params: { orderId: o.publicId }, body: { reason: "Ordered twice by mistake" } });
    expect(again.status).toBe(409);
    // Off branch (production keeps FF_NOTIFY_ORDER_EVENTS off): no notice.
    const o2 = await orderIn(b, "pending_supplier_acceptance");
    await withFlag("FF_NOTIFY_ORDER_EVENTS", false, async () => {
      const r2 = await req(cancel, ordPath(o2.publicId, "/cancel"), { jar: b.owner.jar, params: { orderId: o2.publicId }, body: { reason: "Ordered twice by mistake" }, headers: key() });
      expect(r2.status).toBe(200);
    });
    expect(await db.notification.count({ where: { data: { path: ["orderId"], equals: o2.publicId } } })).toBe(0);
  });

  it("D12: past the acceptance deadline the cancel is 409 effectiveStatus cancelled and writes nothing; Accepted is 409; short reason 422; viewer 403", async () => {
    const b = await buyer();
    const late = await orderIn(b, "pending_supplier_acceptance", { acceptanceDeadline: new Date(Date.now() - 60_000) });
    const r = await req(cancel, ordPath(late.publicId, "/cancel"), { jar: b.owner.jar, params: { orderId: late.publicId }, body: { reason: "Too late anyway" } });
    expect(r.status).toBe(409);
    expect(r.body.error.details).toMatchObject({ reason: "invalid_state_transition", effectiveStatus: "cancelled" });
    expect((await orderRow(late.publicId)).status).toBe("pending_supplier_acceptance");
    expect(await auditActions(late.id)).toEqual([]);
    const acc = await orderIn(b, "accepted");
    expect((await req(cancel, ordPath(acc.publicId, "/cancel"), { jar: b.owner.jar, params: { orderId: acc.publicId }, body: { reason: "Changed plans" } })).status).toBe(409);
    expect((await req(cancel, ordPath(acc.publicId, "/cancel"), { jar: b.owner.jar, params: { orderId: acc.publicId }, body: { reason: "x" } })).status).toBe(422);
    expect((await req(cancel, ordPath(acc.publicId, "/cancel"), { jar: b.viewer.jar, params: { orderId: acc.publicId }, body: { reason: "Changed plans" } })).status).toBe(403);
  });
});

// ---- ORD-08 ---------------------------------------------------------------------------------------------------------
async function photo(ownerId: string, companyId: string, purpose = "delivery_photo", status = "ready") {
  const id = randomUUID();
  return db.fileObject.create({
    data: { id, storageKey: `private/${purpose}/${id}.jpg`, driver: "local", visibility: "private", mime: "image/jpeg", sizeBytes: 4096, sha256: id.replace(/-/g, "").padEnd(64, "0"), originalName: "pallets.jpg", purpose, status, ownerId, companyKind: "buyer", companyId },
  });
}

describe("ORD-08 confirm delivery (D1, BR-PAY-03, D12)", () => {
  it("from In Transit: order Delivered + confirmed, shipment delivered, payment Pending Clearance (+3 d), photo attached; audits and notices", async () => {
    const b = await buyer();
    // An Operations staff user, the recipient of the BR-ORD-36 delivery-issue alert.
    const ops = await createUser({ email: uniqueEmail("bo-ops"), name: "Ops (fictional)", staffRoles: ["operations"] });
    const o = await orderIn(b, "in_transit", { acceptedAt: new Date(), shippedAt: new Date() });
    const sh = await db.shipment.create({ data: { orderId: o.id, method: "sea_fcl", status: "in_transit", trackingNumber: "TRK-BO-1" } });
    // B-13 (approved D-31, FF_PAYMENT_INSTALMENTS on): Pending Clearance requires the full amount Payment Received and
    // the delivery confirmed, so the payment was received in full before delivery.
    await db.payment.create({ data: { orderId: o.id, amountMinor: 60_000n, currency: "USD", status: "received", receivedAmountMinor: 60_000n, receivedAt: new Date() } });
    const pic = await photo(b.owner.id, b.company.id);
    const r = await req(confirm, ordPath(o.publicId, "/confirm-delivery"), {
      jar: b.owner.jar,
      params: { orderId: o.publicId },
      body: { condition: "damaged", photoUploadId: pic.id, note: "Two cartons crushed" },
      headers: key(),
    });
    expect(r.status).toBe(200);
    const d = confirmDeliveryResultSchema.parse(r.body).order;
    expect(d.status).toBe("delivered");
    expect(d.delivery).toMatchObject({ autoConfirmed: false, condition: "damaged", note: "Two cartons crushed", photo: { uploadId: pic.id }, confirmedBy: { kind: "buyer" } });
    expect(d.payment!.status).toBe("pending_clearance");
    const eligible = new Date(d.payment!.clearanceEligibleAt!).getTime() - new Date(d.delivery.confirmedAt!).getTime();
    expect(eligible).toBe(3 * DAY);
    expect((await db.shipment.findUniqueOrThrow({ where: { id: sh.id } })).status).toBe("delivered");
    expect(await db.fileObject.findUniqueOrThrow({ where: { id: pic.id } })).toMatchObject({ status: "attached", attachedType: "Order", attachedId: o.id });
    expect(await auditActions(o.id)).toEqual(expect.arrayContaining(["order.delivered", "order.delivery_confirmed"]));
    const notices = await db.notification.findMany({ where: { data: { path: ["orderId"], equals: o.publicId } }, select: { userId: true, type: true } });
    expect(notices.filter((n) => n.type === "order.delivery_confirmed_supplier").map((n) => n.userId)).toContain(sOwner.id);
    // B-91 approved (D-31), FF_DELIVERY_CONDITION_ALERTS on by default: Damaged raises a delivery_issue flag and an Ops alert.
    expect(await db.flagHit.count({ where: { orderId: o.id, orderFlagType: "delivery_issue", status: "open" } })).toBe(1);
    expect(notices.filter((n) => n.type === "order.delivery_issue_staff").map((n) => n.userId)).toContain(ops.id);
    void sFinance;
    // Twice → 409 with deliveryConfirmedAt; one payment move.
    const again = await req(confirm, ordPath(o.publicId, "/confirm-delivery"), { jar: b.owner.jar, params: { orderId: o.publicId }, body: { condition: "good" } });
    expect(again.status).toBe(409);
    expect(again.body.error.details).toMatchObject({ attemptedAction: "confirm_delivery" });

    // Off branch (production keeps FF_DELIVERY_CONDITION_ALERTS off): the condition is recorded, no flag, no Ops alert.
    const o2 = await orderIn(b, "in_transit", { acceptedAt: new Date(), shippedAt: new Date() });
    await db.shipment.create({ data: { orderId: o2.id, method: "sea_fcl", status: "in_transit", trackingNumber: "TRK-BO-2" } });
    await db.payment.create({ data: { orderId: o2.id, amountMinor: 60_000n, currency: "USD", status: "awaiting" } });
    await withFlag("FF_DELIVERY_CONDITION_ALERTS", false, async () => {
      const r2 = await req(confirm, ordPath(o2.publicId, "/confirm-delivery"), { jar: b.owner.jar, params: { orderId: o2.publicId }, body: { condition: "damaged" }, headers: key() });
      expect(r2.status).toBe(200);
      const d2 = confirmDeliveryResultSchema.parse(r2.body).order;
      expect(d2.delivery).toMatchObject({ condition: "damaged" });
      // B-13 (FF_PAYMENT_INSTALMENTS on): nothing received yet, so the payment stays Awaiting after the confirmation.
      expect(d2.payment!.status).toBe("awaiting");
    });
    expect(await db.flagHit.count({ where: { orderId: o2.id } })).toBe(0);
    const notices2 = await db.notification.findMany({ where: { data: { path: ["orderId"], equals: o2.publicId } }, select: { type: true } });
    expect(notices2.some((n) => n.type === "order.delivery_issue_staff")).toBe(false);
  });

  it("late confirmation (past the auto-confirm date, job not run) succeeds; FF_DELIVERY_CONDITION_ALERTS on raises a delivery_issue flag", async () => {
    const b = await buyer();
    const deliveredAt = new Date(Date.now() - 9 * DAY);
    const o = await orderIn(b, "delivered", { deliveredAt, autoConfirmDueAt: new Date(deliveredAt.getTime() + 7 * DAY) });
    await db.payment.create({ data: { orderId: o.id, amountMinor: 60_000n, currency: "USD", status: "received", receivedAmountMinor: 60_000n, receivedAt: deliveredAt } });
    await withFlag("FF_DELIVERY_CONDITION_ALERTS" as FlagKey, true, async () => {
      const r = await req(confirm, ordPath(o.publicId, "/confirm-delivery"), { jar: b.manager.jar, params: { orderId: o.publicId }, body: { condition: "short" } });
      expect(r.status).toBe(200);
      expect(r.body.order.payment.status).toBe("pending_clearance");
    });
    expect(await db.flagHit.count({ where: { orderId: o.id, orderFlagType: "delivery_issue", status: "open" } })).toBe(1);
    // Raised through the one order-flag writer (order-flags.ts, as AORD-10): rule source, system audit, staff-only timeline.
    const flag = await db.flagHit.findFirstOrThrow({ where: { orderId: o.id, orderFlagType: "delivery_issue" } });
    expect(flag).toMatchObject({ targetType: "order", action: "flag", createdById: null, reason: "Buyer reported a short delivery", details: { source: "rule", condition: "short" } });
    const flagged = await db.auditLog.findFirstOrThrow({ where: { entityId: o.id, action: "order.flagged" } });
    expect(flagged).toMatchObject({ actorId: null, actorRole: "system" });
    expect(await db.orderEvent.findFirstOrThrow({ where: { orderId: o.id, kind: "flag_set" } })).toMatchObject({ visibility: "staff", actorKind: "system" });
    expect((await orderRow(o.publicId)).autoConfirmed).toBe(false);
  });

  it("409 from Processing; 422 invalid photo upload (other purpose, someone else's); 409 photo in use; viewer 403; other company 404", async () => {
    const b = await buyer();
    const other = await buyer();
    const proc = await orderIn(b, "processing");
    expect((await req(confirm, ordPath(proc.publicId, "/confirm-delivery"), { jar: b.owner.jar, params: { orderId: proc.publicId }, body: { condition: "good" } })).status).toBe(409);
    const o = await orderIn(b, "delivered", { deliveredAt: new Date(), autoConfirmDueAt: new Date(Date.now() + 7 * DAY) });
    const wrong = await photo(b.owner.id, b.company.id, "order_message_attachment");
    const r1 = await req(confirm, ordPath(o.publicId, "/confirm-delivery"), { jar: b.owner.jar, params: { orderId: o.publicId }, body: { condition: "good", photoUploadId: wrong.id } });
    expect(r1.status).toBe(422);
    expect(r1.body.error.details.issues[0]).toMatchObject({ path: "photoUploadId", code: "invalid_upload" });
    const theirs = await photo(other.owner.id, other.company.id);
    expect((await req(confirm, ordPath(o.publicId, "/confirm-delivery"), { jar: b.owner.jar, params: { orderId: o.publicId }, body: { condition: "good", photoUploadId: theirs.id } })).status).toBe(422);
    const used = await photo(b.owner.id, b.company.id, "delivery_photo", "attached");
    expect((await req(confirm, ordPath(o.publicId, "/confirm-delivery"), { jar: b.owner.jar, params: { orderId: o.publicId }, body: { condition: "good", photoUploadId: used.id } })).status).toBe(409);
    expect((await req(confirm, ordPath(o.publicId, "/confirm-delivery"), { jar: b.viewer.jar, params: { orderId: o.publicId }, body: { condition: "good" } })).status).toBe(403);
    expect((await req(confirm, ordPath(o.publicId, "/confirm-delivery"), { jar: other.owner.jar, params: { orderId: o.publicId }, body: { condition: "good" } })).status).toBe(404);
    expect((await orderRow(o.publicId)).deliveryConfirmedAt).toBeNull();
  });
});

// ---- ORD-13 ---------------------------------------------------------------------------------------------------------
describe("ORD-13 reorder (BR-ORD-19)", () => {
  it("creates a separate Draft with the original prices next to the cart; unavailable lines are skipped; audit order.created with reorderedFromId", async () => {
    const b = await buyer();
    const cart = (await addLines(b.owner, [{ productId: P.fixed.publicId, quantity: 20 }])).body.order;
    const gone = await product(S.id, categoryId, {});
    const done = await orderIn(b, "completed", {
      completedAt: new Date(),
      items: {
        create: [
          { position: 0, productId: P.tiered.id, name: "Tiered tote (fictional)", quantity: 150, unit: "pieces", unitPriceMinor: 123n, lineTotalMinor: 18_450n },
          { position: 1, productId: gone.id, name: "Retired line (fictional)", quantity: 10, unit: "pieces", unitPriceMinor: 50n, lineTotalMinor: 500n },
        ],
      },
    });
    await db.product.update({ where: { id: gone.id }, data: { deletedAt: new Date() } });
    const r = await req(reorderRoute, ordPath(done.publicId, "/reorder"), { jar: b.owner.jar, params: { orderId: done.publicId }, headers: key() });
    expect(r.status).toBe(201);
    const body = reorderResultSchema.parse(r.body);
    expect(body.order).toMatchObject({ status: "draft", source: { kind: "reorder", reorderedFromId: done.publicId }, incoterm: "FOB", paymentTermsCode: "tt" });
    expect(body.order.id).not.toBe(cart.id);
    expect(body.order.lines.map((l) => [l.name, l.quantity, l.unitPrice.amountMinor])).toEqual([["Tiered tote (fictional)", 150, 123]]);
    expect(body.skippedLines).toEqual([{ productId: gone.publicId, name: "Retired line (fictional)", reason: "product_unavailable" }]);
    const row = await orderRow(body.order.id);
    const created = await db.auditLog.findFirstOrThrow({ where: { entityId: row.id, action: "order.created" } });
    expect(created.metadata).toMatchObject({ source: "reorder", reorderedFromId: done.publicId });
    // The cart is untouched and ORD-01 still adds to the cart, not to the reorder Draft.
    const add = await addLines(b.owner, [{ productId: P.fixed.publicId, quantity: 1 }]);
    expect(add.body.order.id).toBe(cart.id);
    // Key-required.
    expect((await req(reorderRoute, ordPath(done.publicId, "/reorder"), { jar: b.owner.jar, params: { orderId: done.publicId } })).status).toBe(422);
  });

  it("409 unless Completed; 422 when every line is unavailable; viewer 403; other company 404", async () => {
    const b = await buyer();
    const other = await buyer();
    const proc = await orderIn(b, "processing");
    const r = await req(reorderRoute, ordPath(proc.publicId, "/reorder"), { jar: b.owner.jar, params: { orderId: proc.publicId }, headers: key() });
    expect(r.status).toBe(409);
    expect(r.body.error.details.attemptedAction).toBe("reorder");
    const gone = await product(S.id, categoryId, {});
    const done = await orderIn(b, "completed", { items: { create: [{ position: 0, productId: gone.id, name: "Gone (fictional)", quantity: 1, unit: "pieces", unitPriceMinor: 1n, lineTotalMinor: 1n }] } });
    await db.product.update({ where: { id: gone.id }, data: { deletedAt: new Date() } });
    const all = await req(reorderRoute, ordPath(done.publicId, "/reorder"), { jar: b.owner.jar, params: { orderId: done.publicId }, headers: key() });
    expect(all.status).toBe(422);
    expect(all.body.error.details.reason).toBe("product_unavailable");
    expect((await req(reorderRoute, ordPath(done.publicId, "/reorder"), { jar: b.viewer.jar, params: { orderId: done.publicId }, headers: key() })).status).toBe(403);
    expect((await req(reorderRoute, ordPath(done.publicId, "/reorder"), { jar: other.owner.jar, params: { orderId: done.publicId }, headers: key() })).status).toBe(404);
  });
});

// ---- ORD-14 (BR-ORD-26 approved D-31) -------------------------------------------------------------------------------
describe("ORD-14 review supplier (BR-ORD-26, FF_SUPPLIER_REVIEWS)", () => {
  it("404 while the flag is off", async () => {
    const b = await buyer();
    const done = await orderIn(b, "completed");
    await withFlag("FF_SUPPLIER_REVIEWS" as FlagKey, false, async () => {
      expect((await req(review, ordPath(done.publicId, "/review"), { jar: b.owner.jar, params: { orderId: done.publicId }, body: { rating: 5 } })).status).toBe(404);
    });
  });

  it("flag on: 201 stores a supplier_reviews row and its audit row; a second review 409 already_exists; not Completed 409; viewer 403; other company 404", async () => {
    const b = await buyer();
    const other = await buyer();
    const done = await orderIn(b, "completed");
    const proc = await orderIn(b, "processing");
    await withFlag("FF_SUPPLIER_REVIEWS" as FlagKey, true, async () => {
      const before = await req(getOrder, ordPath(done.publicId), { jar: b.owner.jar, params: { orderId: done.publicId } });
      expect(before.body).toMatchObject({ review: null, actions: { review: true } });
      // A viewer may read but not review (no form on WF-026).
      expect((await req(getOrder, ordPath(done.publicId), { jar: b.viewer.jar, params: { orderId: done.publicId } })).body.actions.review).toBe(false);
      const r = await req(review, ordPath(done.publicId, "/review"), { jar: b.owner.jar, params: { orderId: done.publicId }, body: { rating: 4, comment: "  On time (fictional)  " } });
      expect(r.status).toBe(201);
      expect(supplierReviewSchema.parse(r.body)).toMatchObject({ orderId: done.publicId, rating: 4, comment: "On time (fictional)" });
      // BR-ORD-26: the review lives in supplier_reviews (B-23 D-31), keyed by order, with supplier, buyer and author.
      const row = await db.supplierReview.findUniqueOrThrow({ where: { orderId: done.id } });
      expect(row).toMatchObject({ id: r.body.id, supplierId: S.id, buyerCompanyId: b.company.id, authorUserId: b.owner.id, rating: 4, comment: "On time (fictional)" });
      expect(await auditActions(done.id)).toEqual(["order.reviewed"]);
      const auditRow = await db.auditLog.findFirstOrThrow({ where: { entityId: done.id, action: "order.reviewed" } });
      expect(auditRow).toMatchObject({ actorId: b.owner.id, after: { rating: 4, comment: "On time (fictional)" }, metadata: { supplierId: S.id, reviewId: row.id } });
      const detail = await req(getOrder, ordPath(done.publicId), { jar: b.owner.jar, params: { orderId: done.publicId } });
      expect(detail.body.actions.review).toBe(false);
      expect(buyerOrderSchema.parse(detail.body).review).toEqual(r.body);
      expect((await req(review, ordPath(done.publicId, "/review"), { jar: b.owner.jar, params: { orderId: done.publicId }, body: { rating: 5 } })).body.error.details.reason).toBe("already_exists");
      expect((await req(review, ordPath(proc.publicId, "/review"), { jar: b.owner.jar, params: { orderId: proc.publicId }, body: { rating: 5 } })).status).toBe(409);
      expect((await req(review, ordPath(done.publicId, "/review"), { jar: b.viewer.jar, params: { orderId: done.publicId }, body: { rating: 5 } })).status).toBe(403);
      expect((await req(review, ordPath(done.publicId, "/review"), { jar: other.owner.jar, params: { orderId: done.publicId }, body: { rating: 5 } })).status).toBe(404);
      for (const bad of [{ rating: 0 }, { rating: 6 }, { rating: 4.5 }, { rating: 3, comment: "x".repeat(2001) }]) {
        const other2 = await orderIn(b, "completed");
        expect((await req(review, ordPath(other2.publicId, "/review"), { jar: b.owner.jar, params: { orderId: other2.publicId }, body: bad })).status).toBe(422);
      }
      expect(await db.supplierReview.count({ where: { orderId: done.id } })).toBe(1);
    });
    // Flag off: the stored review is not shown on the order either.
    await withFlag("FF_SUPPLIER_REVIEWS" as FlagKey, false, async () => {
      const detail = await req(getOrder, ordPath(done.publicId), { jar: b.owner.jar, params: { orderId: done.publicId } });
      expect(detail.body).toMatchObject({ review: null, actions: { review: false } });
    });
  });

  it("flag on: two concurrent reviews of one order store exactly one (one 201, one 409)", async () => {
    const b = await buyer();
    const done = await orderIn(b, "completed");
    await withFlag("FF_SUPPLIER_REVIEWS" as FlagKey, true, async () => {
      const send = (rating: number) =>
        req(review, ordPath(done.publicId, "/review"), { jar: b.owner.jar, params: { orderId: done.publicId }, body: { rating } });
      const results = await Promise.all([send(5), send(2)]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(await db.supplierReview.count({ where: { orderId: done.id } })).toBe(1);
    });
  });
});

// ---- BDASH-01 -------------------------------------------------------------------------------------------------------
describe("BDASH-01 buyer dashboard", () => {
  it("a new buyer: zero KPIs and isNewBuyer; then counts, needs attention and active orders for its own company only", async () => {
    const b = await buyer();
    const empty = buyerDashboardSchema.parse((await req(dashboard, "/api/v1/buyer/dashboard", { jar: b.viewer.jar })).body);
    expect(empty).toMatchObject({ isNewBuyer: true, kpis: { activeInquiries: 0, openRfqs: 0, quotationsReceived: 0, activeOrders: 0, shipmentsInTransit: 0 }, needsAttention: [], activeOrders: [] });
    const other = await buyer();
    await orderIn(other, "processing");
    await orderIn(b, "draft");
    const proc = await orderIn(b, "processing");
    const transit = await orderIn(b, "in_transit");
    await db.shipment.create({ data: { orderId: transit.id, method: "air", status: "in_transit", eta: new Date("2027-01-15T00:00:00Z") } });
    const del = await orderIn(b, "delivered", { deliveredAt: new Date(), autoConfirmDueAt: new Date(Date.now() + 2 * DAY) });
    await orderIn(b, "completed");
    await db.inquiry.create({ data: { buyerCompanyId: b.company.id, supplierId: S.id, createdById: b.owner.id, status: "awaiting_supplier" } });
    const d = buyerDashboardSchema.parse((await req(dashboard, "/api/v1/buyer/dashboard", { jar: b.owner.jar })).body);
    expect(d.isNewBuyer).toBe(false);
    expect(d.kpis).toMatchObject({ activeInquiries: 1, activeOrders: 3, shipmentsInTransit: 1 });
    expect(d.needsAttention).toEqual([expect.objectContaining({ kind: "delivery_to_confirm", entityId: del.publicId, href: `/buyer/orders/${del.publicId}` })]);
    expect(d.activeOrders.map((o) => o.id).sort()).toEqual([proc.publicId, transit.publicId, del.publicId].sort());
    expect(d.activeOrders.find((o) => o.id === transit.publicId)).toMatchObject({ step: 7, shipmentEta: "2027-01-15" });
    expect(d.recentInquiries).toHaveLength(1);
    expect((await req(dashboard, "/api/v1/buyer/dashboard", { jar: sOwner.jar })).status).toBe(403);
  });

  it("T4-35b: quotation items link to the RFQ or inquiry that owns them, else the quotations list filtered by id", async () => {
    const b = await buyer();
    const rfq = await db.rfq.create({
      data: {
        id: randomUUID(), buyerCompanyId: b.company.id, createdById: b.owner.id, title: `Jute bags ${randomUUID().slice(0, 6)}`,
        description: "Natural jute, 40 x 35 cm", categoryId, quantity: 1000, unit: "pcs", currency: "USD", destinationCountry: "DE",
        deadline: new Date("2099-06-30T00:00:00Z"), status: "quotes_received", visibility: "all_verified", publishedAt: new Date(), quoteCount: 1,
      },
    });
    const inq = await db.inquiry.create({ data: { buyerCompanyId: b.company.id, supplierId: S.id, createdById: b.owner.id, status: "quoted" } });
    const quote = (o: { rfqId?: string; inquiryId?: string; status?: "submitted" | "revised"; validUntil: string }) =>
      db.quotation.create({
        data: {
          id: randomUUID(), supplierId: S.id, buyerCompanyId: b.company.id, rfqId: o.rfqId ?? null, inquiryId: o.inquiryId ?? null,
          quantity: 1000, unit: "pcs", unitPriceMinor: 250n, totalMinor: 250_000n, currency: "USD",
          validUntil: new Date(o.validUntil), status: o.status ?? "submitted", submittedAt: new Date(),
        },
      });
    const viaRfq = await quote({ rfqId: rfq.id, validUntil: "2099-01-01" });
    const viaInquiry = await quote({ inquiryId: inq.id, status: "revised", validUntil: "2099-01-02" });
    const loose = await quote({ validUntil: "2099-01-03" });
    const d = buyerDashboardSchema.parse((await req(dashboard, "/api/v1/buyer/dashboard", { jar: b.viewer.jar })).body);
    expect(d.needsAttention.map((a) => [a.kind, a.entityId, a.href])).toEqual([
      ["quotation_decision", viaRfq.publicId, `/buyer/rfqs/${rfq.publicId}`],
      ["revision_response", viaInquiry.publicId, `/buyer/inquiries/${inq.publicId}`],
      ["quotation_decision", loose.publicId, `/buyer/quotations?q=${loose.publicId}`],
    ]);
    // Never the page-less quotation route.
    for (const a of d.needsAttention) expect(a.href).not.toMatch(/^\/buyer\/quotations\/QT-/);
  });
});

void json;
