// T4-11 / T4-F1 (ADR-010 item 8, performance M3 S8): the batched notification fan-out against the real database.
// - statement count: a flush issues a CONSTANT number of statements, however many orders, companies and recipients the
//   batch covers (company members in one read, staff by role in one read, NPREF in one read, one createMany);
// - BR-NOT-17 preferences are respected per user and event (in-app and e-mail separately; no row = both on);
// - proposed notices are dropped while their flag is off;
// - inside runTradeTransaction the in-app rows commit with the change (none on rollback) and the e-mails reach the
//   outbox after commit;
// - CRON-03 (rfqs-expire) writes its BR-NOT-15 notices through the batch.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Prisma } from "@tenzen/db";
import { NoticeBatch } from "../../apps/web/src/server/services/trade-notify";
import { runTradeTransaction } from "../../apps/web/src/server/services/trade-state";
import { runRfqsExpire } from "../../apps/web/src/server/services/trade-expiry";
import { createUser, db, uniqueEmail } from "./_helpers";

afterAll(async () => db.$disconnect());

interface Co {
  buyerCompanyId: string;
  buyerOwner: { id: string; email: string };
  buyerViewer: { id: string; email: string };
  supplierId: string;
  supplierOwner: { id: string; email: string };
}
const cos: Co[] = [];
let ops: { id: string; email: string };
let finance: { id: string; email: string };

async function company(): Promise<Co> {
  const tag = randomUUID().slice(0, 8);
  const buyerCompanyId = randomUUID();
  await db.buyerCompany.create({ data: { id: buyerCompanyId, name: `Batch Buyer ${tag} (fictional)`, businessType: "importer", country: "NL", city: "Rotterdam" } });
  const buyerOwner = await createUser({ email: uniqueEmail(`nb-bo-${tag}`) });
  const buyerViewer = await createUser({ email: uniqueEmail(`nb-bv-${tag}`) });
  await db.membership.create({ data: { id: randomUUID(), userId: buyerOwner.id, companyKind: "buyer", buyerCompanyId, role: "owner" } });
  await db.membership.create({ data: { id: randomUUID(), userId: buyerViewer.id, companyKind: "buyer", buyerCompanyId, role: "viewer" } });
  const supplierId = randomUUID();
  await db.supplierCompany.create({
    data: { id: supplierId, legalName: `Batch Supplier ${tag} Ltd (fictional)`, slug: `batch-sup-${tag}`, companyType: "manufacturer", status: "active", verificationLevel: "verified" },
  });
  const supplierOwner = await createUser({ email: uniqueEmail(`nb-so-${tag}`) });
  await db.membership.create({ data: { id: randomUUID(), userId: supplierOwner.id, companyKind: "supplier", supplierCompanyId: supplierId, role: "owner" } });
  return { buyerCompanyId, buyerOwner, buyerViewer, supplierId, supplierOwner };
}

beforeAll(async () => {
  for (let i = 0; i < 6; i += 1) cos.push(await company());
  ops = await createUser({ email: uniqueEmail("nb-ops"), staffRoles: ["operations"] });
  finance = await createUser({ email: uniqueEmail("nb-fin"), staffRoles: ["finance"] });
});

/** Wraps a transaction client and counts every model call and raw query issued through it. */
function counting(tx: Prisma.TransactionClient) {
  let n = 0;
  const wrapFn = (target: object, f: (...a: unknown[]) => unknown) => (...a: unknown[]) => {
    n += 1;
    return f.apply(target, a);
  };
  const proxy = new Proxy(tx, {
    get(target, prop) {
      const v = Reflect.get(target, prop) as unknown;
      if (typeof v === "function") return wrapFn(target, v as (...a: unknown[]) => unknown);
      if (v && typeof v === "object") {
        return new Proxy(v as object, {
          get(t2, p2) {
            const f = Reflect.get(t2, p2) as unknown;
            return typeof f === "function" ? wrapFn(t2, f as (...a: unknown[]) => unknown) : f;
          },
        });
      }
      return v;
    },
  });
  return { proxy: proxy as Prisma.TransactionClient, count: () => n };
}

/** A CRON-05-like batch: per order, both parties' auto-confirm notices and Finance's BR-NOT-08 notice. */
function fill(b: NoticeBatch, companies: Co[], ordersPerCompany: number, tag: string) {
  let k = 0;
  for (const c of companies) {
    for (let i = 0; i < ordersPerCompany; i += 1) {
      const orderPublicId = `ORD-${tag}-${(k += 1)}`;
      const data = { orderId: orderPublicId };
      b.add("order.auto_confirmed_buyer", { kind: "buyer", companyId: c.buyerCompanyId, permission: "buyer.orders.view" }, { orderPublicId }, { data });
      b.add("order.auto_confirmed_supplier", { kind: "supplier", companyId: c.supplierId, permission: "supplier.orders.view" }, { orderPublicId, companyName: "Batch Buyer" }, { data });
      b.add("order.delivery_confirmed_finance", { kind: "staff", roles: ["finance"] }, { orderPublicId }, { data });
    }
  }
  return k;
}

const noticesFor = (tag: string) => db.notification.findMany({ where: { data: { path: ["orderId"], string_starts_with: `ORD-${tag}-` } } });

describe("statement count (ADR-010 item 8: a small constant, not one per company or recipient)", () => {
  it("1 order vs 50 orders over 6 companies: the same number of statements, every recipient notified", async () => {
    const measure = async (companies: Co[], perCompany: number, tag: string) =>
      db.$transaction(async (tx) => {
        const c = counting(tx);
        const b = new NoticeBatch();
        const orders = fill(b, companies, perCompany, tag);
        const emails = await b.flush(c.proxy, {});
        return { statements: c.count(), emails: emails.length, orders };
      });
    const small = await measure(cos.slice(0, 1), 1, `S${randomUUID().slice(0, 6)}`);
    const bigTag = `B${randomUUID().slice(0, 6)}`;
    const big = await measure(cos, 9, bigTag); // 54 orders, 162 entries
    expect(big.orders).toBe(54);
    // membership read + staff read + NPREF read + notification_templates read (M5 NTPL overrides, ADR-011 item 7) + one
    // createMany.
    expect(small.statements).toBe(5);
    expect(big.statements).toBe(small.statements);
    // Each order: 2 buyer members + 1 supplier member + the Finance staff present in this database (≥ 1).
    const rows = await noticesFor(bigTag);
    const perOrder = rows.length / 54;
    expect(Number.isInteger(perOrder)).toBe(true);
    expect(perOrder).toBeGreaterThanOrEqual(4);
    expect(rows.filter((r) => r.userId === finance.id)).toHaveLength(54);
    expect(rows.filter((r) => r.type === "order.auto_confirmed_buyer")).toHaveLength(54 * 2);
    expect(big.emails).toBe(rows.length);
  });

  it("an empty or fully gated batch issues no statement", async () => {
    await db.$transaction(async (tx) => {
      const c = counting(tx);
      const b = new NoticeBatch();
      expect(await b.flush(c.proxy, {})).toEqual([]);
      b.add("order.status_changed_buyer", { kind: "buyer", companyId: cos[0]!.buyerCompanyId, permission: "buyer.orders.view" }, { orderPublicId: "ORD-1", status: "on_hold" });
      b.add("order.accepted_buyer", { kind: "buyer", companyId: cos[0]!.buyerCompanyId, permission: "buyer.orders.view" }, { orderPublicId: "ORD-1" }, { held: true });
      expect(await b.flush(c.proxy, {})).toEqual([]);
      expect(c.count()).toBe(0);
    });
  });
});

describe("preferences, permissions and gates", () => {
  it("BR-NOT-17: in-app and e-mail switches per user and event; members without the view key are not addressed", async () => {
    const c = cos[1]!;
    await db.notificationPreference.create({ data: { userId: c.buyerViewer.id, eventKey: "order.status", inAppEnabled: false, emailEnabled: true } });
    await db.notificationPreference.create({ data: { userId: c.buyerOwner.id, eventKey: "order.status", inAppEnabled: true, emailEnabled: false } });
    // A preference for another event changes nothing here.
    await db.notificationPreference.create({ data: { userId: c.supplierOwner.id, eventKey: "shipment.status", inAppEnabled: false, emailEnabled: false } });
    await db.notificationPreference.create({ data: { userId: ops.id, eventKey: "order.rejected", inAppEnabled: false, emailEnabled: true } });
    const tag = `P${randomUUID().slice(0, 6)}`;
    const orderPublicId = `ORD-${tag}-1`;
    const emails = await db.$transaction(async (tx) => {
      const b = new NoticeBatch();
      const data = { orderId: orderPublicId };
      b.add("order.accepted_buyer", { kind: "buyer", companyId: c.buyerCompanyId, permission: "buyer.orders.view" }, { orderPublicId }, { data });
      b.add("order.accepted_supplier", { kind: "supplier", companyId: c.supplierId, permission: "supplier.orders.view" }, { orderPublicId }, { data });
      b.add("order.rejected_staff", { kind: "staff", roles: ["operations"] }, { orderPublicId, reason: "x" }, { data });
      // A key the viewer role does not hold (buyer.orders.place): only the owner is addressed.
      b.add("order.accepted_buyer", { kind: "buyer", companyId: c.buyerCompanyId, permission: "buyer.orders.place" }, { orderPublicId: `ORD-${tag}-2` }, { data: { orderId: `ORD-${tag}-2` } });
      return b.flush(tx, {});
    });
    const rows = await noticesFor(tag);
    const inApp = (type: string) => rows.filter((r) => r.type === type).map((r) => r.userId).sort();
    // Viewer: in-app off, e-mail on. Owner: in-app on, e-mail off (both buyer notices are `order.status`).
    expect(inApp("order.accepted_buyer")).toEqual([c.buyerOwner.id, c.buyerOwner.id]);
    expect(inApp("order.accepted_supplier")).toEqual([c.supplierOwner.id]); // a shipment.status preference does not apply
    expect(inApp("order.rejected_staff")).not.toContain(ops.id); // staff switches apply too (in-app off)
    const to = emails.map((e) => e.to);
    expect(to.filter((x) => x === c.buyerViewer.email)).toHaveLength(1);
    expect(to).not.toContain(c.buyerOwner.email);
    expect(to).toContain(c.supplierOwner.email);
    expect(to).toContain(ops.email);
    expect(rows.find((r) => r.type === "order.accepted_supplier")!.data).toMatchObject({ workspace: "supplier", category: "orders", event: "order.status", orderId: orderPublicId });
    // buyer.orders.place: the viewer does not hold it, so only the owner was addressed for ORD-…-2.
    expect(rows.filter((r) => (r.data as { orderId?: string }).orderId === `ORD-${tag}-2`).map((r) => r.userId)).toEqual([c.buyerOwner.id]);
  });

  it("proposed notices: BR-NOT-23 / BR-NOT-19 / BR-ORD-36 absent with the flag off, present with it on", async () => {
    const c = cos[2]!;
    for (const [flags, expected] of [
      [{}, 0],
      [{ FF_NOTIFY_ORDER_EVENTS: true, FF_NOTIFY_EXTRA: true, FF_DELIVERY_CONDITION_ALERTS: true }, 1],
    ] as const) {
      const tag = `G${randomUUID().slice(0, 6)}`;
      const orderPublicId = `ORD-${tag}-1`;
      await db.$transaction(async (tx) => {
        const b = new NoticeBatch();
        const data = { orderId: orderPublicId };
        b.add("order.status_changed_buyer", { kind: "buyer", companyId: c.buyerCompanyId, permission: "buyer.orders.view" }, { orderPublicId, status: "on_hold" }, { data });
        b.add("order.acceptance_warning", { kind: "supplier", companyId: c.supplierId, permission: "supplier.orders.view" }, { orderPublicId }, { data });
        b.add("order.delivery_issue_staff", { kind: "staff", roles: ["operations"] }, { orderPublicId, reason: "Damaged" }, { data });
        await b.flush(tx, flags);
      });
      const rows = await noticesFor(tag);
      expect(rows.filter((r) => r.type === "order.status_changed_buyer").length > 0 ? 1 : 0).toBe(expected);
      expect(rows.filter((r) => r.type === "order.acceptance_warning").length > 0 ? 1 : 0).toBe(expected);
      expect(rows.filter((r) => r.type === "order.delivery_issue_staff").length > 0 ? 1 : 0).toBe(expected);
    }
  });
});

describe("inside runTradeTransaction", () => {
  it("rows commit with the transaction and the e-mails reach the outbox after commit; a rollback writes neither", async () => {
    const c = cos[3]!;
    const okTag = `T${randomUUID().slice(0, 6)}`;
    await runTradeTransaction(
      async (t) => {
        t.notices.add("order.accepted_buyer", { kind: "buyer", companyId: c.buyerCompanyId, permission: "buyer.orders.view" }, { orderPublicId: `ORD-${okTag}-1` }, { data: { orderId: `ORD-${okTag}-1` } });
      },
      { flags: {} },
    );
    expect(await noticesFor(okTag)).toHaveLength(2);
    expect(await db.emailOutbox.count({ where: { toEmail: { in: [c.buyerOwner.email, c.buyerViewer.email] }, text: { contains: `ORD-${okTag}-1` } } })).toBe(2);

    const badTag = `R${randomUUID().slice(0, 6)}`;
    await expect(
      runTradeTransaction(
        async (t) => {
          t.notices.add("order.accepted_buyer", { kind: "buyer", companyId: c.buyerCompanyId, permission: "buyer.orders.view" }, { orderPublicId: `ORD-${badTag}-1` }, { data: { orderId: `ORD-${badTag}-1` } });
          throw new Error("boom");
        },
        { flags: {} },
      ),
    ).rejects.toThrow("boom");
    expect(await noticesFor(badTag)).toEqual([]);
    expect(await db.emailOutbox.count({ where: { text: { contains: `ORD-${badTag}-1` } } })).toBe(0);
  });
});

describe("T4-F1: CRON-03 notices go through the batch", () => {
  it("three RFQs of two buyers expire in one batch: BR-NOT-15 to each buyer and each quoting supplier, e-mails in the outbox", async () => {
    const [a, b] = [cos[4]!, cos[5]!];
    const deadline = new Date("2002-03-01T00:00:00.000Z");
    const rfqs = [];
    for (const c of [a, a, b]) {
      const rfq = await db.rfq.create({
        data: { id: randomUUID(), buyerCompanyId: c.buyerCompanyId, createdById: c.buyerOwner.id, title: "Batch RFQ (fictional)", description: "d", quantity: 10, unit: "pcs", deadline, status: "quotes_received", publishedAt: new Date(deadline.getTime() - 10 * 86_400_000) },
      });
      await db.quotation.create({
        data: { id: randomUUID(), supplierId: c.supplierId, buyerCompanyId: c.buyerCompanyId, rfqId: rfq.id, quantity: 10, unit: "pcs", unitPriceMinor: 100n, totalMinor: 1000n, currency: "USD", validUntil: new Date("2099-01-01"), status: "submitted", submittedAt: new Date(deadline.getTime() - 86_400_000) },
      });
      rfqs.push(rfq);
    }
    const res = await runRfqsExpire(new Date(deadline.getTime() + 1000));
    for (const r of rfqs) expect(res.affectedIds).toContain(r.publicId);
    for (const r of rfqs) {
      const c = r.buyerCompanyId === a.buyerCompanyId ? a : b;
      const n = await db.notification.findMany({ where: { data: { path: ["rfqId"], equals: r.publicId } }, select: { userId: true, type: true } });
      expect(n.filter((x) => x.type === "rfq.expired_buyer").map((x) => x.userId).sort()).toEqual([c.buyerOwner.id, c.buyerViewer.id].sort());
      expect(n.filter((x) => x.type === "rfq.expired_supplier").map((x) => x.userId)).toEqual([c.supplierOwner.id]);
      expect(await db.emailOutbox.count({ where: { toEmail: c.supplierOwner.email, text: { contains: `/supplier/rfqs/${r.publicId}` } } })).toBe(1);
    }
  });
});
