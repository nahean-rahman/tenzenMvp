// T6-04 (ADR-012): the M6 test-support harness for remote M3–M5 journeys. TSUP-03 trade fixtures (trade_buyer,
// trade_supplier, trade_world; `label`, `withProduct`, `bankAccount`), TSUP-04 trade reset (one transaction, FK order,
// audit rows kept, 409 shared_record), TSUP-07 age rows (allow-listed columns of namespace-owned rows only) and TSUP-08
// facts. Same guard as every TSUP route: 404 outside test/staging, on a Vercel production deployment, and without the
// right (32+ character) secret.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { TEST_TRADE_BANK_LAST4 } from "@tenzen/shared";
import { POST as ageRoute } from "../../apps/web/src/app/api/test-support/age/route";
import { GET as factsRoute } from "../../apps/web/src/app/api/test-support/facts/route";
import { POST as createFixture } from "../../apps/web/src/app/api/test-support/fixtures/route";
import { POST as resetFixtures } from "../../apps/web/src/app/api/test-support/fixtures/reset/route";
import { POST as createOrder } from "../../apps/web/src/app/api/v1/buyer/orders/route";
import { PATCH as patchOrder } from "../../apps/web/src/app/api/v1/buyer/orders/[orderId]/route";
import { GET as searchProducts } from "../../apps/web/src/app/api/v1/catalog/products/route";
import { GET as bankAccount } from "../../apps/web/src/app/api/v1/supplier/company/bank-account/route";
import { resetEnvCache } from "../../apps/web/src/env";
import { driverByName } from "../../apps/web/src/server/storage";
import { call, createBuyer, createSupplier, db, freshIp, json, signIn, type Json } from "./_helpers";
import { category, guest } from "./_catalog";
import { makeTicket } from "./_support";

const SECRET = "test-support-secret-for-api-tests-only-m6-0123456789";
// Each call from its own client IP: the harness is write-rate-limited per IP, and these tests make many calls.
const H = (secret: string | null = SECRET): Record<string, string> => ({
  "x-forwarded-for": freshIp(),
  ...(secret === null ? {} : { "x-test-support-secret": secret }),
});
const ns = () => `ns-m6-${randomUUID().slice(0, 8)}`;
const PASSWORD = "Fixture-Horse-42!";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const mk = (body: Record<string, unknown>, headers = H()) =>
  call(createFixture, "/api/test-support/fixtures", { headers, body: { password: PASSWORD, ...body } });
const create = async (body: Record<string, unknown>): Promise<Json> => {
  const r = await mk(body);
  const b = await json(r);
  expect(r.status, JSON.stringify(b)).toBe(201);
  return b;
};
const reset = (namespace: string, headers = H()) => call(resetFixtures, "/api/test-support/fixtures/reset", { headers, body: { namespace } });
const age = (body: Record<string, unknown>, headers = H()) => call(ageRoute, "/api/test-support/age", { headers, body });
const facts = (namespace: string, order: string, headers = H()) =>
  call(factsRoute, `/api/test-support/facts?namespace=${encodeURIComponent(namespace)}&order=${encodeURIComponent(order)}`, { headers });

let previous: string | undefined;
let catSlug: string;
beforeAll(async () => {
  previous = process.env.TEST_SUPPORT_SECRET;
  process.env.TEST_SUPPORT_SECRET = SECRET;
  resetEnvCache();
  catSlug = (await category({ name: `TSUP M6 leaf ${randomUUID().slice(0, 6)}` })).slug;
});
afterEach(() => resetEnvCache());
afterAll(async () => {
  if (previous === undefined) delete process.env.TEST_SUPPORT_SECRET;
  else process.env.TEST_SUPPORT_SECRET = previous;
  resetEnvCache();
  await db.$disconnect();
});

/** Ids of a trade_world fixture's companies and users. */
async function worldIds(fx: Json) {
  const buyer = await db.buyerCompany.findUniqueOrThrow({ where: { publicId: fx.trade.buyer.companyId } });
  const supplier = await db.supplierCompany.findUniqueOrThrow({ where: { publicId: fx.trade.supplier.companyId } });
  const owner = fx.users.find((u: Json) => u.email.startsWith("trade-buyer-owner"))!;
  const supplierOwner = fx.users.find((u: Json) => u.email.startsWith("trade-supplier-owner"))!;
  return { buyerId: buyer.id, supplierId: supplier.id, ownerId: owner.id as string, supplierOwnerId: supplierOwner.id as string };
}

/** A pending order of the world with every lifecycle timestamp the allow-list knows (delivered_at etc. left null). */
async function pendingOrder(w: Awaited<ReturnType<typeof worldIds>>) {
  const at = new Date();
  return db.order.create({
    data: {
      id: randomUUID(),
      buyerCompanyId: w.buyerId,
      supplierId: w.supplierId,
      createdById: w.ownerId,
      status: "pending_supplier_acceptance",
      subtotalMinor: 90_000n,
      shippingCostMinor: 0n,
      totalMinor: 90_000n,
      currency: "USD",
      submittedAt: at,
      acceptanceDeadline: new Date(at.getTime() + 5 * DAY),
      statusChangedAt: at,
    },
  });
}

const ms = (d: Date | null | undefined) => (d ? d.getTime() : null);

describe("guard: TSUP-07 and TSUP-08 answer 404 everywhere except test/staging with the right secret", () => {
  it("404 NOT_FOUND (never 401/403) without, with a wrong or a short secret, and on a Vercel production deployment", async () => {
    const n = ns();
    const body = { namespace: n, target: { entity: "orders", ref: "ORD-10001" }, hours: 1 };
    for (const headers of [H(null), H("wrong"), H(`${SECRET}x`), H(SECRET.slice(0, -1)), H("")]) {
      for (const r of [await age(body, headers), await facts(n, "ORD-10001", headers)]) {
        expect(r.status).toBe(404);
        expect((await json(r)).error.code).toBe("NOT_FOUND");
      }
    }
    // A short configured secret disables the surface even when the header matches it.
    process.env.TEST_SUPPORT_SECRET = "short-secret-under-32";
    resetEnvCache();
    expect((await age(body, H("short-secret-under-32"))).status).toBe(404);
    process.env.TEST_SUPPORT_SECRET = SECRET;
    resetEnvCache();
    // Production: a Vercel production deployment never serves the harness, even with the right secret.
    const vercel = process.env.VERCEL_ENV;
    process.env.VERCEL_ENV = "production";
    try {
      for (const r of [await age(body), await facts(n, "ORD-10001"), await mk({ fixture: "trade_world", namespace: n }), await reset(n)]) {
        expect(r.status).toBe(404);
      }
    } finally {
      if (vercel === undefined) delete process.env.VERCEL_ENV;
      else process.env.VERCEL_ENV = vercel;
    }
    expect(await db.user.count({ where: { email: { endsWith: `.${n}@example.test` } } })).toBe(0);
  });
});

describe("TSUP-03 trade fixtures", () => {
  it("trade_world: buyer company (owner, manager, viewer, ship-to), Verified supplier, public product, bank account 4417", async () => {
    const n = ns();
    try {
      const fx = await create({ fixture: "trade_world", namespace: n, categorySlug: catSlug });
      const term = fx.searchTerm as string;
      expect(term).toBe(`tsup${n.replace(/^ns-/, "").replace(/-/g, "")}`);
      expect(fx.users.map((u: Json) => [u.email, u.role])).toEqual([
        [`trade-buyer-owner.${n}@example.test`, "owner"],
        [`trade-buyer-manager.${n}@example.test`, "manager"],
        [`trade-buyer-viewer.${n}@example.test`, "viewer"],
        [`trade-supplier-owner.${n}@example.test`, "owner"],
      ]);
      for (const u of fx.users) expect(u.name).toMatch(/\(fictional\)$/);
      expect(fx.users.slice(0, 3).map((u: Json) => u.companyId)).toEqual([fx.trade.buyer.companyId, fx.trade.buyer.companyId, fx.trade.buyer.companyId]);
      expect(fx.users[3].companyId).toBe(fx.trade.supplier.companyId);
      expect(fx.trade.buyer).toEqual({ companyId: expect.stringMatching(/^BUY-/), name: `Hamburg ${term} Home GmbH (fictional)`, shipToAddressId: expect.any(String) });
      expect(fx.trade.supplier).toMatchObject({
        companyId: expect.stringMatching(/^SUP-/),
        name: `Rupsha ${term} Jute Mills Ltd (fictional)`,
        productId: expect.stringMatching(/^PRD-/),
        productPath: expect.stringMatching(/^\/p\/test-jute-tote-/),
        bankLast4: TEST_TRADE_BANK_LAST4,
      });
      expect(fx.products).toHaveLength(1);
      expect(fx.products[0]).toMatchObject({ id: fx.trade.supplier.productId, name: `[TEST] Jute tote ${term}`, expectedState: "available", category: { slug: catSlug } });
      expect(JSON.stringify(fx)).not.toContain(PASSWORD);

      const w = await worldIds(fx);
      const addr = await db.address.findUniqueOrThrow({ where: { id: fx.trade.buyer.shipToAddressId } });
      expect(addr).toMatchObject({ buyerCompanyId: w.buyerId, type: "ship_to", label: "Hamburg warehouse", postcode: "20457", country: "DE" });
      const sup = await db.supplierCompany.findUniqueOrThrow({ where: { id: w.supplierId } });
      expect(sup).toMatchObject({ status: "active", verificationLevel: "verified", brandName: fx.trade.supplier.name, exportMarkets: ["EU"] });
      expect((await db.verificationCase.findFirstOrThrow({ where: { supplierId: w.supplierId } })).status).toBe("approved");
      const product = await db.product.findUniqueOrThrow({ where: { publicId: fx.trade.supplier.productId } });
      expect(product).toMatchObject({ status: "approved", priceMinMinor: 150n, priceMaxMinor: 210n, moq: 500, leadTimeDays: 30, incoterms: ["FOB"], exportMarkets: ["EU"] });
      expect(sup.mainCategories).toEqual([product.categoryId]);

      // D-25 J4: the account is stored encrypted (never in clear), and the SUP-04 read decrypts it.
      const bank = await db.supplierBankAccount.findFirstOrThrow({ where: { supplierId: w.supplierId, isPrimary: true } });
      expect(bank.last4).toBe("4417");
      expect(Buffer.from(bank.accountNumberEnc).toString("utf8")).not.toContain("4417");
      const owner = await signIn(fx.users[3].email, PASSWORD);
      expect(owner.res.status).toBe(200);
      const b = await call(bankAccount, "/api/v1/supplier/company/bank-account", { jar: owner.jar });
      expect(b.status).toBe(200);
      expect(await json(b)).toMatchObject({ bankName: "Fictional Bank", last4: "4417", accountName: fx.trade.supplier.name });

      // Derived state is consistent: public search finds the product by the fixture's search term.
      const s = await call(searchProducts, `/api/v1/catalog/products?q=${term}`, { jar: guest() });
      expect(s.status).toBe(200);
      expect(((await json(s)).items as Json[]).map((i) => i.id)).toEqual([fx.trade.supplier.productId]);

      // The buyer drives a trade through the product API with the returned ids (ORD-01, ORD-02 ship-to).
      const buyer = await signIn(fx.users[0].email, PASSWORD);
      const created = await call(createOrder, "/api/v1/buyer/orders", {
        jar: buyer.jar,
        headers: { "idempotency-key": randomUUID() },
        body: { supplierId: fx.trade.supplier.companyId, lines: [{ productId: fx.trade.supplier.productId, quantity: 600 }] },
      });
      const c = await json(created);
      expect(created.status, JSON.stringify(c)).toBe(201);
      const patched = await call(patchOrder, `/api/v1/buyer/orders/${c.order.id}`, {
        jar: buyer.jar,
        method: "PATCH",
        params: { orderId: c.order.id },
        body: { version: c.order.version, shipToAddressId: fx.trade.buyer.shipToAddressId, incoterm: "FOB", paymentTerms: "tt" },
      });
      expect(patched.status, JSON.stringify(await json(patched.clone()))).toBe(200);

      // Same kind again → 409 already_exists; a label makes a second one, with its own addresses and search term.
      const again = await mk({ fixture: "trade_world", namespace: n, categorySlug: catSlug });
      expect(again.status).toBe(409);
      expect((await json(again)).error.details.reason).toBe("already_exists");
      const second = await create({ fixture: "trade_supplier", namespace: n, label: "two", withProduct: false, bankAccount: false });
      expect(second.users.map((u: Json) => u.email)).toEqual([`trade-supplier-owner-two.${n}@example.test`]);
      expect(second.searchTerm).toBe(`${term}two`);
      expect(second.trade).toEqual({
        buyer: null,
        supplier: { companyId: expect.stringMatching(/^SUP-/), name: `Rupsha ${term}two Jute Mills Ltd (fictional)`, slug: expect.any(String), productId: null, productPath: null, bankLast4: null },
      });
      expect(second.products).toEqual([]);
      const tb = await create({ fixture: "trade_buyer", namespace: n, label: "b2" });
      expect(tb.trade.supplier).toBeNull();
      expect(tb.users.map((u: Json) => u.role)).toEqual(["owner", "manager", "viewer"]);
    } finally {
      expect((await reset(n)).status).toBe(200);
    }
  });

  it("label on staff gives `<Role> <label> (fictional)`; legacy kinds answer trade null; 422 for misplaced options", async () => {
    const n = ns();
    try {
      const a = await create({ fixture: "staff", namespace: n, staffRoles: ["finance"], label: "fin1" });
      const b = await create({ fixture: "staff", namespace: n, staffRoles: ["finance"], label: "fin2" });
      expect(a.users[0]).toMatchObject({ email: `staff-finance-fin1.${n}@example.test`, name: "Finance fin1 (fictional)", companyId: null, role: "finance" });
      expect(b.users[0]).toMatchObject({ email: `staff-finance-fin2.${n}@example.test`, name: "Finance fin2 (fictional)" });
      expect(a.trade).toBeNull();
      expect((await mk({ fixture: "trade_buyer", namespace: n, withProduct: true })).status).toBe(422);
      expect((await mk({ fixture: "buyer", namespace: n, bankAccount: false })).status).toBe(422);
      expect((await mk({ fixture: "trade_buyer", namespace: n, categorySlug: catSlug })).status).toBe(422);
      expect((await mk({ fixture: "trade_world", namespace: n, label: "Bad-Label" })).status).toBe(422);
      expect((await mk({ fixture: "trade_supplier", namespace: n, categorySlug: "no-such-category-m6" })).status).toBe(422);
    } finally {
      await reset(n);
    }
  });
});

describe("TSUP-07 age rows", () => {
  it("moves exactly the allow-listed non-null columns of one namespace-owned order; nothing else moves", async () => {
    const n = ns();
    try {
      const fx = await create({ fixture: "trade_world", namespace: n, categorySlug: catSlug, withProduct: false });
      const w = await worldIds(fx);
      const o = await pendingOrder(w);
      const before = await db.order.findUniqueOrThrow({ where: { id: o.id } });
      const auditBefore = await db.auditLog.findMany({ where: { entityId: o.id }, orderBy: { id: "asc" } });

      const r = await age({ namespace: n, target: { entity: "orders", ref: o.publicId }, hours: 119 });
      const body = await json(r);
      expect(r.status, JSON.stringify(body)).toBe(200);
      expect(body).toEqual({
        namespace: n,
        hours: 119,
        rows: { orders: 1 },
        records: [{ entity: "orders", ref: o.publicId, columns: ["acceptance_deadline", "submitted_at", "status_changed_at"] }],
      });
      const after = await db.order.findUniqueOrThrow({ where: { id: o.id } });
      expect(ms(after.acceptanceDeadline)).toBe(ms(before.acceptanceDeadline)! - 119 * HOUR);
      expect(ms(after.submittedAt)).toBe(ms(before.submittedAt)! - 119 * HOUR);
      expect(ms(after.statusChangedAt)).toBe(ms(before.statusChangedAt)! - 119 * HOUR);
      // Null columns stay null; status, version, amounts, created_at and updated_at never move.
      expect([after.acceptedAt, after.deliveredAt, after.clearanceEligibleAt]).toEqual([null, null, null]);
      expect([after.status, after.version, after.totalMinor, ms(after.createdAt), ms(after.updatedAt)]).toEqual([
        before.status,
        before.version,
        before.totalMinor,
        ms(before.createdAt),
        ms(before.updatedAt),
      ]);
      // Audit rows of the order are untouched; exactly one rows_aged row is written for the call.
      expect(await db.auditLog.findMany({ where: { entityId: o.id }, orderBy: { id: "asc" } })).toEqual(auditBefore);
      const aged = await db.auditLog.findMany({ where: { action: "test_support.rows_aged", metadata: { path: ["namespace"], equals: n } } });
      expect(aged).toHaveLength(1);
      expect(aged[0]).toMatchObject({ actorRole: "test-support", entityPublicId: o.publicId });
      expect(aged[0]!.metadata).toMatchObject({ namespace: n, hours: 119, entities: ["orders"], refs: [o.publicId], rows: { orders: 1 } });
    } finally {
      await reset(n);
    }
  });

  it("payments by the order id, quotations by whole days, tickets with their messages, documents, and target all", async () => {
    const n = ns();
    try {
      const fx = await create({ fixture: "trade_world", namespace: n, categorySlug: catSlug, withProduct: false });
      const w = await worldIds(fx);
      const o = await pendingOrder(w);
      const received = new Date(Date.now() - DAY);
      const pay = await db.payment.create({
        data: { id: randomUUID(), orderId: o.id, amountMinor: 90_000n, currency: "USD", status: "pending_clearance", receivedAt: received, clearanceEligibleAt: new Date(received.getTime() + 3 * DAY) },
      });
      const cat = await db.category.findUniqueOrThrow({ where: { slug: catSlug } });
      const rfq = await db.rfq.create({
        data: {
          id: randomUUID(),
          buyerCompanyId: w.buyerId,
          createdById: w.ownerId,
          title: `Jute totes ${n} (fictional)`,
          description: "Natural jute, 40 x 35 cm (fictional)",
          categoryId: cat.id,
          quantity: 1000,
          unit: "pcs",
          currency: "USD",
          destinationCountry: "DE",
          deadline: new Date(Date.now() + 10 * DAY),
          status: "published",
          visibility: "all_verified",
          publishedAt: new Date(),
        },
      });
      const q = await db.quotation.create({
        data: {
          id: randomUUID(),
          supplierId: w.supplierId,
          buyerCompanyId: w.buyerId,
          rfqId: rfq.id,
          quantity: 1000,
          unit: "pcs",
          unitPriceMinor: 250n,
          totalMinor: 250_000n,
          currency: "USD",
          validUntil: new Date("2099-12-31"),
          status: "submitted",
          submittedAt: new Date(),
        },
      });
      const resolvedAt = new Date(Date.now() - HOUR);
      const t = await makeTicket({ requesterId: w.ownerId, status: "resolved", resolvedAt, createdAt: new Date(Date.now() - 2 * HOUR) });
      const tBefore = await db.ticket.findUniqueOrThrow({ where: { id: t.id } });
      const msgBefore = await db.ticketMessage.findFirstOrThrow({ where: { ticketId: t.id } });
      const kase = await db.verificationCase.findFirstOrThrow({ where: { supplierId: w.supplierId } });
      const doc = await db.document.create({
        data: { id: randomUUID(), ownerType: "supplier_company", ownerId: w.supplierId, verificationCaseId: kase.id, kind: "trade_license", status: "approved", expiresAt: new Date("2030-06-15") },
      });

      // Payments: the order's ORD- id; both allow-listed columns move.
      const p = await json(await age({ namespace: n, target: { entity: "payments", ref: o.publicId }, hours: 72 }));
      expect(p.records).toEqual([{ entity: "payments", ref: o.publicId, columns: ["clearance_eligible_at", "received_at"] }]);
      const payAfter = await db.payment.findUniqueOrThrow({ where: { id: pay.id } });
      expect(ms(payAfter.receivedAt)).toBe(received.getTime() - 72 * HOUR);
      expect(ms(payAfter.clearanceEligibleAt)).toBe(ms(pay.clearanceEligibleAt)! - 72 * HOUR);

      // Quotations: valid_until is a date (whole days); under 24 h it does not move and is not reported.
      const q1 = await json(await age({ namespace: n, target: { entity: "quotations", ref: q.publicId }, hours: 23 }));
      expect(q1.records).toEqual([{ entity: "quotations", ref: q.publicId, columns: ["submitted_at"] }]);
      expect((await db.quotation.findUniqueOrThrow({ where: { id: q.id } })).validUntil!.toISOString().slice(0, 10)).toBe("2099-12-31");
      const q2 = await json(await age({ namespace: n, target: { entity: "quotations", ref: q.publicId }, hours: 49 }));
      expect(q2.records[0].columns).toEqual(["valid_until", "submitted_at"]);
      expect((await db.quotation.findUniqueOrThrow({ where: { id: q.id } })).validUntil!.toISOString().slice(0, 10)).toBe("2099-12-29");

      // Tickets: resolved_at, the SLA columns, created_at and the ticket's messages move together.
      const tk = await json(await age({ namespace: n, target: { entity: "tickets", ref: t.publicId }, hours: 121 }));
      expect(tk.rows).toEqual({ tickets: 1, ticket_messages: 1 });
      expect(tk.records[0].columns).toEqual(expect.arrayContaining(["resolved_at", "created_at", "ticket_messages.created_at"]));
      const tAfter = await db.ticket.findUniqueOrThrow({ where: { id: t.id } });
      expect(ms(tAfter.resolvedAt)).toBe(ms(tBefore.resolvedAt)! - 121 * HOUR);
      expect(ms(tAfter.createdAt)).toBe(ms(tBefore.createdAt)! - 121 * HOUR);
      expect(tAfter.status).toBe("resolved");
      expect(ms((await db.ticketMessage.findUniqueOrThrow({ where: { id: msgBefore.id } })).createdAt)).toBe(ms(msgBefore.createdAt)! - 121 * HOUR);

      // Documents (verification) by uuid: expires_at by whole days.
      const d = await json(await age({ namespace: n, target: { entity: "documents", ref: doc.id }, hours: 48 }));
      expect(d.records).toEqual([{ entity: "documents", ref: doc.id, columns: ["expires_at"] }]);
      expect((await db.document.findUniqueOrThrow({ where: { id: doc.id } })).expiresAt!.toISOString().slice(0, 10)).toBe("2030-06-13");

      // target all: every namespace-owned row of the listed entities.
      const o2 = await pendingOrder(w);
      const all = await json(await age({ namespace: n, target: "all", entities: ["orders", "rfqs"], hours: 2 }));
      expect(all.rows).toEqual({ orders: 2, rfqs: 1 });
      expect(all.records.map((x: Json) => x.ref).sort()).toEqual([o.publicId, o2.publicId, rfq.publicId].sort());
      const rfqAfter = await db.rfq.findUniqueOrThrow({ where: { id: rfq.id } });
      expect(ms(rfqAfter.deadline)).toBe(ms(rfq.deadline)! - 2 * HOUR);
      expect(ms(rfqAfter.publishedAt)).toBe(ms(rfq.publishedAt)! - 2 * HOUR);
      expect(await db.auditLog.count({ where: { action: "test_support.rows_aged", metadata: { path: ["namespace"], equals: n } } })).toBe(6);
    } finally {
      await reset(n);
    }
  });

  it("disputes: first_response_due, resolved_at, created_at and investigation_started_at move (reviewer N-2)", async () => {
    const n = ns();
    try {
      const fx = await create({ fixture: "trade_world", namespace: n, categorySlug: catSlug, withProduct: false });
      const w = await worldIds(fx);
      const o = await pendingOrder(w);
      const at = new Date(Date.now() - HOUR);
      const dsp = await db.dispute.create({
        data: {
          orderId: o.id,
          openedById: w.ownerId,
          openedByKind: "buyer",
          category: "damaged",
          description: "Cartons crushed (fictional).",
          status: "investigating",
          firstResponseDue: new Date(at.getTime() + DAY),
          investigationStartedAt: at,
          createdAt: at,
        },
      });
      const r = await age({ namespace: n, target: { entity: "disputes", ref: dsp.publicId }, hours: 30 });
      const body = await json(r);
      expect(r.status, JSON.stringify(body)).toBe(200);
      expect(body.records).toEqual([{ entity: "disputes", ref: dsp.publicId, columns: ["first_response_due", "created_at", "investigation_started_at"] }]);
      const after = await db.dispute.findUniqueOrThrow({ where: { id: dsp.id } });
      expect(ms(after.firstResponseDue)).toBe(ms(dsp.firstResponseDue)! - 30 * HOUR);
      expect(ms(after.createdAt)).toBe(ms(dsp.createdAt)! - 30 * HOUR);
      expect(ms(after.investigationStartedAt)).toBe(ms(dsp.investigationStartedAt)! - 30 * HOUR);
      expect([after.resolvedAt, after.status, after.version, ms(after.updatedAt)]).toEqual([null, dsp.status, dsp.version, ms(dsp.updatedAt)]);
    } finally {
      await reset(n);
    }
  });

  it("ownership: another namespace's or a seeded record is 404 and does not move; allow-list and bounds are 422", async () => {
    const n = ns();
    const other = ns();
    try {
      await create({ fixture: "trade_world", namespace: n, categorySlug: catSlug, withProduct: false });
      const otherFx = await create({ fixture: "trade_world", namespace: other, categorySlug: catSlug, withProduct: false });
      const foreign = await pendingOrder(await worldIds(otherFx));
      // A seeded-style order (plain @example.test users, no namespace).
      const sb = await createBuyer("tsup-m6-seed-buyer");
      const ss = await createSupplier("tsup-m6-seed-supplier");
      const seeded = await db.order.create({
        data: { id: randomUUID(), buyerCompanyId: sb.company.id, supplierId: ss.company.id, createdById: sb.id, status: "pending_supplier_acceptance", subtotalMinor: 1n, shippingCostMinor: 0n, totalMinor: 1n, currency: "USD", submittedAt: new Date(), acceptanceDeadline: new Date(Date.now() + 5 * DAY) },
      });
      for (const ref of [foreign.publicId, seeded.publicId, "ORD-99999999"]) {
        const r = await age({ namespace: n, target: { entity: "orders", ref }, hours: 5 });
        expect(r.status).toBe(404);
        expect((await json(r)).error.code).toBe("NOT_FOUND");
      }
      expect(ms((await db.order.findUniqueOrThrow({ where: { id: foreign.id } })).acceptanceDeadline)).toBe(ms(foreign.acceptanceDeadline));
      expect(ms((await db.order.findUniqueOrThrow({ where: { id: seeded.id } })).acceptanceDeadline)).toBe(ms(seeded.acceptanceDeadline));
      // "all" in namespace n never reaches the other namespace's order.
      const all = await json(await age({ namespace: n, target: "all", entities: ["orders"], hours: 5 }));
      expect(all.rows).toEqual({ orders: 0 });
      expect(ms((await db.order.findUniqueOrThrow({ where: { id: foreign.id } })).acceptanceDeadline)).toBe(ms(foreign.acceptanceDeadline));

      const bad = [
        { namespace: n, target: { entity: "audit_logs", ref: foreign.publicId }, hours: 5 },
        { namespace: n, target: { entity: "order_events", ref: foreign.publicId }, hours: 5 },
        { namespace: n, target: "all", entities: ["users"], hours: 5 },
        { namespace: n, target: { entity: "orders", ref: foreign.publicId }, hours: 0 },
        { namespace: n, target: { entity: "orders", ref: foreign.publicId }, hours: 2161 },
        { namespace: n, target: { entity: "orders", ref: foreign.publicId }, hours: 1.5 },
        { namespace: n, target: "all", hours: 5 },
        { namespace: n, target: { entity: "orders", ref: foreign.publicId }, entities: ["orders"], hours: 5 },
        { namespace: n, target: { entity: "orders", ref: "RFQ-1001" }, hours: 5 },
        { namespace: n, target: { entity: "orders", ref: foreign.publicId }, hours: 5, column: "status" },
        { namespace: "admin", target: { entity: "orders", ref: foreign.publicId }, hours: 5 },
      ];
      for (const b of bad) {
        const r = await age(b);
        expect(r.status, JSON.stringify(b)).toBe(422);
        expect((await json(r)).error.code).toBe("VALIDATION_FAILED");
      }
      expect(await db.auditLog.count({ where: { action: "test_support.rows_aged", metadata: { path: ["namespace"], equals: n } } })).toBe(1);
    } finally {
      await reset(n);
      await reset(other);
    }
  });
});

describe("TSUP-08 facts", () => {
  it("returns the order's clearance copy and delivery-evidence counts for a namespace-owned order only", async () => {
    const n = ns();
    const other = ns();
    try {
      const fx = await create({ fixture: "trade_world", namespace: n, categorySlug: catSlug, withProduct: false });
      const o = await pendingOrder(await worldIds(fx));
      const eligible = new Date("2026-12-01T10:00:00.000Z");
      await db.order.update({ where: { id: o.id }, data: { clearanceEligibleAt: eligible } });
      const sh = await db.shipment.create({ data: { id: randomUUID(), orderId: o.id, method: "sea_fcl", status: "delivered", deliveryEvidenceFileIds: [randomUUID(), randomUUID()] } });
      const r = await facts(n, o.publicId);
      expect(r.status).toBe(200);
      expect(await json(r)).toEqual({
        namespace: n,
        order: { id: o.publicId, clearanceEligibleAt: eligible.toISOString(), shipments: [{ id: sh.publicId, deliveryEvidenceCount: 2 }] },
      });
      expect(await db.auditLog.count({ where: { action: "test_support.facts_read", entityId: o.id } })).toBe(1);

      // Another namespace asking for this order: 404 (never 403). Bad ids and namespaces: 422.
      await create({ fixture: "trade_buyer", namespace: other });
      expect((await facts(other, o.publicId)).status).toBe(404);
      expect((await facts(n, "ORD-99999999")).status).toBe(404);
      expect((await facts(n, "SHP-1001")).status).toBe(422);
      expect((await facts("admin", o.publicId)).status).toBe(422);
    } finally {
      await reset(n);
      await reset(other);
    }
  });
});

describe("TSUP-04 trade reset", () => {
  it("deletes the namespace's trade rows in one transaction in FK order, keeps audit rows, removes stored files", async () => {
    const n = ns();
    const fx = await create({ fixture: "trade_world", namespace: n, categorySlug: catSlug });
    const w = await worldIds(fx);
    const o = await pendingOrder(w);
    await db.orderEvent.create({ data: { id: randomUUID(), orderId: o.id, kind: "status_changed", actorId: w.ownerId, actorKind: "buyer", toStatus: "pending_supplier_acceptance", visibility: "parties" } });
    await db.orderItem.create({ data: { id: randomUUID(), orderId: o.id, name: "[TEST] Jute tote", quantity: 600, unit: "pc", unitPriceMinor: 150n, lineTotalMinor: 90_000n } });
    const sh = await db.shipment.create({ data: { id: randomUUID(), orderId: o.id, method: "sea_fcl", status: "preparing" } });
    const pay = await db.payment.create({ data: { id: randomUUID(), orderId: o.id, amountMinor: 90_000n, currency: "USD", status: "cleared", clearedAt: new Date() } });
    const dsp = await db.dispute.create({
      data: { orderId: o.id, openedById: w.ownerId, openedByKind: "buyer", category: "damaged", description: "Cartons crushed (fictional).", status: "open" },
    });
    // PAY-08 refund link (payments.refund_dispute_id RESTRICT): the payment has to go before the dispute.
    await db.payment.update({ where: { id: pay.id }, data: { refundDisputeId: dsp.id, receivedAmountMinor: 90_000n, refundedAmountMinor: 10_000n } });
    const stl = await db.settlement.create({
      data: { supplierId: w.supplierId, periodStart: new Date("2026-11-01"), periodEnd: new Date("2026-11-30"), grossMinor: 90_000n, netMinor: 90_000n, netUsdMinor: 90_000n, bankLast4: "4417" },
    });
    await db.settlementItem.create({ data: { settlementId: stl.id, orderId: o.id, paymentId: pay.id, grossMinor: 90_000n, netMinor: 90_000n } });
    const t = await makeTicket({ requesterId: w.ownerId });
    const merged = await makeTicket({ requesterId: w.ownerId, status: "closed" });
    await db.ticket.update({ where: { id: merged.id }, data: { mergedIntoId: t.id, resolutionType: "duplicate" } });
    await db.notification.create({ data: { id: randomUUID(), userId: w.ownerId, type: "order.submitted", title: "Order submitted (fictional)" } });
    // Audit rows about the namespace's records (written by the product, the harness or staff) are history.
    await db.auditLog.create({ data: { id: randomUUID(), actorRole: "buyer", action: "order.submitted", entityType: "Order", entityId: o.id, entityPublicId: o.publicId } });
    const auditBefore = await db.auditLog.count({ where: { entityId: { in: [o.id, stl.id, dsp.id, t.id] } } });
    const createdBefore = await db.auditLog.count({ where: { action: "test_support.fixture_created", metadata: { path: ["namespace"], equals: n } } });
    const files = await db.fileObject.findMany({ where: { attachedType: "Product", companyId: w.supplierId } });
    expect(files).toHaveLength(3);
    const local = driverByName("local");
    const refs = files.map((f) => ({ id: f.id, storageKey: f.storageKey, access: "public" as const }));
    if (files[0]!.driver === "local") for (const ref of refs) expect(await local.read(ref)).not.toBeNull();

    const r = await reset(n);
    const body = await json(r);
    expect(r.status, JSON.stringify(body)).toBe(200);
    expect(body.deleted).toMatchObject({
      users: 4,
      buyer_companies: 1,
      supplier_companies: 1,
      orders: 1,
      order_items: 1,
      order_events: 1,
      shipments: 1,
      payments: 1,
      disputes: 1,
      settlements: 1,
      settlement_items: 1,
      tickets: 2,
      ticket_messages: 2,
      addresses: 1,
      supplier_bank_accounts: 1,
      products: 1,
      notifications: 1,
    });
    for (const [model, id] of [
      [db.order, o.id],
      [db.shipment, sh.id],
      [db.payment, pay.id],
      [db.dispute, dsp.id],
      [db.settlement, stl.id],
      [db.ticket, t.id],
    ] as const) {
      expect(await (model as unknown as { count(a: unknown): Promise<number> }).count({ where: { id } })).toBe(0);
    }
    expect(await db.user.count({ where: { email: { endsWith: `.${n}@example.test` } } })).toBe(0);
    // BR-GEN-08: audit rows are never deleted or updated; the reset adds its own row.
    expect(await db.auditLog.count({ where: { entityId: { in: [o.id, stl.id, dsp.id, t.id] } } })).toBe(auditBefore);
    expect(await db.auditLog.count({ where: { action: "test_support.fixture_created", metadata: { path: ["namespace"], equals: n } } })).toBe(createdBefore);
    expect(await db.auditLog.count({ where: { action: "test_support.fixtures_reset", metadata: { path: ["namespace"], equals: n } } })).toBe(1);
    if (files[0]!.driver === "local") for (const ref of refs) expect(await local.read(ref)).toBeNull();
    // Idempotent.
    const again = await json(await reset(n));
    expect(again.deleted.users).toBe(0);
  });

  it("409 shared_record when a row outside the namespace references it; nothing is deleted until it is gone", async () => {
    const n = ns();
    const fx = await create({ fixture: "trade_world", namespace: n, categorySlug: catSlug, withProduct: false });
    const w = await worldIds(fx);
    const ownOrder = await pendingOrder(w);
    const ownPay = await db.payment.create({ data: { id: randomUUID(), orderId: ownOrder.id, amountMinor: 1n, currency: "USD", status: "cleared" } });
    // A settlement of the namespace's supplier that also holds a payment of an order outside the namespace.
    const sb = await createBuyer("tsup-m6-outside-buyer");
    const outsideOrder = await db.order.create({
      data: { id: randomUUID(), buyerCompanyId: sb.company.id, supplierId: w.supplierId, createdById: sb.id, status: "completed", subtotalMinor: 1n, shippingCostMinor: 0n, totalMinor: 1n, currency: "USD" },
    });
    // The outside order has the namespace's supplier but an outside buyer, so it is NOT namespace-owned (security S6-2:
    // both parties must be). Make a truly shared settlement too: its second item is an order between two outside companies.
    const ss = await createSupplier("tsup-m6-outside-supplier");
    const foreignOrder = await db.order.create({
      data: { id: randomUUID(), buyerCompanyId: sb.company.id, supplierId: ss.company.id, createdById: sb.id, status: "completed", subtotalMinor: 1n, shippingCostMinor: 0n, totalMinor: 1n, currency: "USD" },
    });
    const stl = await db.settlement.create({
      data: { supplierId: w.supplierId, periodStart: new Date("2026-11-01"), periodEnd: new Date("2026-11-30"), grossMinor: 2n, netMinor: 2n, netUsdMinor: 2n },
    });
    await db.settlementItem.create({ data: { settlementId: stl.id, orderId: ownOrder.id, paymentId: ownPay.id, grossMinor: 1n, netMinor: 1n } });
    const foreignItem = await db.settlementItem.create({ data: { settlementId: stl.id, orderId: foreignOrder.id, grossMinor: 1n, netMinor: 1n } });

    const r1 = await reset(n);
    const e1 = await json(r1);
    expect(r1.status).toBe(409);
    expect(e1.error.details).toMatchObject({ reason: "shared_record", entity: "settlements", ids: [stl.publicId] });
    expect(await db.user.count({ where: { email: { endsWith: `.${n}@example.test` } } })).toBe(4);
    expect(await db.order.count({ where: { id: { in: [ownOrder.id, outsideOrder.id] } } })).toBe(2);
    await db.settlementItem.delete({ where: { id: foreignItem.id } });

    // Security S6-2: the outside buyer's order with the namespace's supplier is the counterparty's record. It still
    // references the namespace supplier, so the reset is a 409 and the order is left exactly as it was.
    const outsideBefore = await db.order.findUniqueOrThrow({ where: { id: outsideOrder.id } });
    const rOut = await reset(n);
    expect(rOut.status).toBe(409);
    expect((await json(rOut)).error.details).toMatchObject({ reason: "shared_record", entity: "orders", ids: [outsideOrder.publicId], references: "supplier_companies" });
    expect(await db.order.findUniqueOrThrow({ where: { id: outsideOrder.id } })).toEqual(outsideBefore);
    expect(await db.order.count({ where: { id: ownOrder.id } })).toBe(1);
    await db.order.delete({ where: { id: outsideOrder.id } });

    // Another requester's ticket merged into a namespace ticket (a RESTRICT link from outside).
    const t = await makeTicket({ requesterId: w.ownerId });
    const outsideTicket = await makeTicket({ requesterId: sb.id, status: "closed" });
    await db.ticket.update({ where: { id: outsideTicket.id }, data: { mergedIntoId: t.id, resolutionType: "duplicate" } });
    const r2 = await reset(n);
    expect(r2.status).toBe(409);
    expect((await json(r2)).error.details).toMatchObject({ reason: "shared_record", entity: "tickets", ids: [outsideTicket.publicId], references: "tickets" });
    expect(await db.ticket.count({ where: { id: t.id } })).toBe(1);
    await db.ticket.update({ where: { id: outsideTicket.id }, data: { mergedIntoId: null } });

    // A record outside the namespace whose actor column points at a namespace user (a staff fixture reviewed a
    // seeded supplier's document).
    const staff = await create({ fixture: "staff", namespace: n, staffRoles: ["verification"] });
    const doc = await db.document.create({
      data: { id: randomUUID(), ownerType: "supplier_company", ownerId: ss.company.id, kind: "trade_license", status: "approved", reviewerId: staff.users[0].id, reviewedAt: new Date() },
    });
    const r3 = await reset(n);
    expect(r3.status).toBe(409);
    expect((await json(r3)).error.details).toMatchObject({ reason: "shared_record", entity: "documents", ids: [doc.id], references: "users" });
    expect(await db.document.findUniqueOrThrow({ where: { id: doc.id } })).toMatchObject({ reviewerId: staff.users[0].id });
    await db.document.update({ where: { id: doc.id }, data: { reviewerId: null } });

    const ok = await reset(n);
    expect(ok.status).toBe(200);
    // Outside rows stay; the namespace's settlement (now all its own items) went with it.
    expect(await db.order.count({ where: { id: foreignOrder.id } })).toBe(1);
    expect(await db.ticket.count({ where: { id: outsideTicket.id } })).toBe(1);
    expect(await db.user.count({ where: { id: sb.id } })).toBe(1);
    expect(await db.settlement.count({ where: { id: stl.id } })).toBe(0);
    expect(await db.order.count({ where: { id: ownOrder.id } })).toBe(0);
  });

  it("security S6-2: a namespace buyer's order from a seeded supplier is not namespace-owned (age/facts 404, reset 409)", async () => {
    const n = ns();
    const fx = await create({ fixture: "trade_buyer", namespace: n });
    const buyer = await db.buyerCompany.findUniqueOrThrow({ where: { publicId: fx.trade.buyer.companyId } });
    const owner = fx.users.find((u: Json) => u.email.startsWith("trade-buyer-owner"))!;
    const seedSupplier = await createSupplier("tsup-m6-s62-seed-supplier");
    const at = new Date();
    const o = await db.order.create({
      data: {
        id: randomUUID(),
        buyerCompanyId: buyer.id,
        supplierId: seedSupplier.company.id,
        createdById: owner.id,
        status: "delivered",
        subtotalMinor: 1n,
        shippingCostMinor: 0n,
        totalMinor: 1n,
        currency: "USD",
        submittedAt: at,
        acceptanceDeadline: new Date(at.getTime() + 5 * DAY),
        deliveredAt: at,
        clearanceEligibleAt: at,
        statusChangedAt: at,
      },
    });
    const pay = await db.payment.create({ data: { id: randomUUID(), orderId: o.id, amountMinor: 1n, currency: "USD", status: "pending_clearance", receivedAt: at, clearanceEligibleAt: at } });
    const dsp = await db.dispute.create({
      data: { orderId: o.id, openedById: owner.id, openedByKind: "buyer", category: "damaged", description: "Cartons crushed (fictional).", status: "open", firstResponseDue: at },
    });
    const q = await db.quotation.create({
      data: { id: randomUUID(), supplierId: seedSupplier.company.id, buyerCompanyId: buyer.id, quantity: 1, unit: "pcs", unitPriceMinor: 1n, totalMinor: 1n, currency: "USD", validUntil: new Date("2099-12-31"), status: "submitted", submittedAt: at },
    });
    const snapshot = async () => ({
      order: await db.order.findUniqueOrThrow({ where: { id: o.id } }),
      payment: await db.payment.findUniqueOrThrow({ where: { id: pay.id } }),
      dispute: await db.dispute.findUniqueOrThrow({ where: { id: dsp.id } }),
      quotation: await db.quotation.findUniqueOrThrow({ where: { id: q.id } }),
    });
    const before = await snapshot();
    try {
      for (const target of [
        { entity: "orders", ref: o.publicId },
        { entity: "payments", ref: o.publicId },
        { entity: "disputes", ref: dsp.publicId },
        { entity: "quotations", ref: q.publicId },
      ]) {
        const r = await age({ namespace: n, target, hours: 24 });
        expect(r.status, JSON.stringify(target)).toBe(404);
        expect((await json(r)).error.code).toBe("NOT_FOUND");
      }
      const all = await json(await age({ namespace: n, target: "all", entities: ["orders", "payments", "disputes", "quotations"], hours: 24 }));
      expect(all.rows).toEqual({ orders: 0, payments: 0, disputes: 0, quotations: 0 });
      const f = await facts(n, o.publicId);
      expect(f.status).toBe(404);
      expect(await db.auditLog.count({ where: { action: "test_support.facts_read", entityId: o.id } })).toBe(0);

      // Reset: the seed-side rows reference the namespace (the dispute's opener, the order's and the quotation's buyer
      // company), so nothing is deleted (409 shared_record; the first referencing table in catalogue order is reported)
      // and every seed-side row is unchanged.
      const r = await reset(n);
      const e = await json(r);
      expect(r.status, JSON.stringify(e)).toBe(409);
      expect(e.error.details).toMatchObject({ reason: "shared_record", entity: "disputes", ids: [dsp.publicId], references: "users" });
      expect(await snapshot()).toEqual(before);
      expect(await db.user.count({ where: { email: { endsWith: `.${n}@example.test` } } })).toBe(3);
    } finally {
      await db.payment.deleteMany({ where: { id: pay.id } });
      await db.dispute.deleteMany({ where: { id: dsp.id } });
      await db.quotation.deleteMany({ where: { id: q.id } });
      // With the dispute gone the order is the next outside row that points at the namespace buyer company.
      const r2 = await reset(n);
      expect(r2.status).toBe(409);
      expect((await json(r2)).error.details).toMatchObject({ entity: "orders", ids: [o.publicId], references: "buyer_companies" });
      await db.order.deleteMany({ where: { id: o.id } });
      expect((await reset(n)).status).toBe(200);
    }
  });
});
