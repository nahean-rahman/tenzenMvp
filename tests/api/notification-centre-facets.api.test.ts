// T5-12 backend package D: NTF-01 `type` filter for the buyer and supplier notification centres (05 §13, WF-055,
// CTO D10), NPREF-01/02 for supplier and buyer users (BR-NOT-16 channels in-app + e-mail only, BR-NOT-17 matrix), and
// ORD-15 buyer order facets (C5-3) incl. the cross-tenant (IDOR) negatives.
import { randomUUID } from "node:crypto";
import { buyerOrderFacetsSchema, type OrderStatus } from "@tenzen/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as listNotifications } from "../../apps/web/src/app/api/v1/notifications/route";
import { GET as prefsGet, PUT as prefsPut } from "../../apps/web/src/app/api/v1/me/notification-preferences/route";
import { GET as facetsRoute } from "../../apps/web/src/app/api/v1/buyer/orders/facets/route";
import { GET as ordersRoute } from "../../apps/web/src/app/api/v1/buyer/orders/route";
import { call, db, json, type Jar } from "./_helpers";
import { buyerMemberOf, makeBuyerCompany } from "./_buyer";
import { staffWith2fa } from "./_staff";
import { makeSupplierCompany, memberOf } from "./_supplier";

afterAll(async () => db.$disconnect());

const notify = (userId: string, type: string, link: string, data: { [k: string]: string } = {}) =>
  db.notification.create({ data: { userId, type, title: `Fictional ${type}`, link, data } });

describe("NTF-01 type filter (05 §13) for the supplier and buyer centres", () => {
  it("type filters by category; category stays a deprecated alias; both differing → 422", async () => {
    const { company } = await makeSupplierCompany({ verificationLevel: "verified" });
    const sup = await memberOf(company.id, "owner", "t512-ntf-sup");
    await notify(sup.id, "order.accepted", "/supplier/orders/ORD-1001");
    const pay = await notify(sup.id, "payment.cleared", "/supplier/finance");
    const dsp = await notify(sup.id, "dispute.opened", "/supplier/orders/ORD-1001/dispute");
    await notify(sup.id, "verification.approved", "/supplier/verification");

    const ids = async (q: string, jar: Jar = sup.jar) =>
      (await json(await call(listNotifications, `/api/v1/notifications?${q}`, { jar }))).items.map((n: { id: string }) => n.id);
    expect(await ids("type=payments")).toEqual([pay.id]);
    expect(await ids("type=disputes&workspace=supplier")).toEqual([dsp.id]);
    expect(await ids("category=payments")).toEqual([pay.id]);
    expect(await ids("type=payments&category=payments")).toEqual([pay.id]);
    expect(await ids("type=payments&workspace=buyer")).toEqual([]);
    expect(await ids("")).toHaveLength(4);
    const both = await call(listNotifications, "/api/v1/notifications?type=payments&category=orders", { jar: sup.jar });
    expect(both.status).toBe(422);
    expect((await call(listNotifications, "/api/v1/notifications?type=sms", { jar: sup.jar })).status).toBe(422);

    const page = await json(await call(listNotifications, "/api/v1/notifications?type=payments", { jar: sup.jar }));
    expect(page.items[0]).toMatchObject({ category: "payments", workspace: "supplier" });
  });

  it("a buyer sees only their own notifications under a type (another user's rows never leak)", async () => {
    const co = await makeBuyerCompany(`t512-ntf-${randomUUID().slice(0, 6)}`);
    const a = await buyerMemberOf(co.id, "owner", "t512-ntf-a");
    const b = await buyerMemberOf(co.id, "manager", "t512-ntf-b");
    const mine = await notify(a.id, "order.shipped", "/buyer/orders/ORD-2001");
    await notify(b.id, "order.shipped", "/buyer/orders/ORD-2001");
    const items = (await json(await call(listNotifications, "/api/v1/notifications?type=orders", { jar: a.jar }))).items;
    expect(items.map((n: { id: string }) => n.id)).toEqual([mine.id]);
    expect((await call(listNotifications, "/api/v1/notifications?type=orders")).status).toBe(401);
  });
});

describe("NPREF-01/02 for supplier and buyer centres (BR-NOT-16/17)", () => {
  it("a supplier user gets the supplier events with in-app and e-mail switches only (SMS is not a V1 channel)", async () => {
    const { company } = await makeSupplierCompany({ verificationLevel: "verified" });
    const sup = await memberOf(company.id, "finance", "t512-npref-sup");
    const m = await json(await call(prefsGet, "/api/v1/me/notification-preferences", { jar: sup.jar }));
    const events = m.items.map((i: { event: string }) => i.event);
    for (const e of ["payment.status", "dispute.status", "ticket.status", "order.status", "verification.status"]) expect(events).toContain(e);
    expect(m.items.every((i: Record<string, unknown>) => Object.keys(i).sort().join(",") === "audience,email,event,inApp")).toBe(true);
    expect(m.items.every((i: { audience: string }) => i.audience === "supplier")).toBe(true);

    const put = await call(prefsPut, "/api/v1/me/notification-preferences", {
      method: "PUT",
      jar: sup.jar,
      body: { items: [{ event: "payment.status", inApp: true, email: false }] },
    });
    expect(put.status).toBe(200);
    expect((await json(put)).items.find((i: { event: string }) => i.event === "payment.status")).toMatchObject({ inApp: true, email: false });
    const a = await db.auditLog.findFirst({ where: { action: "notification_preference.updated", entityId: sup.id } });
    expect(a?.after).toMatchObject({ "payment.status": { inApp: true, email: false } });

    // A buyer-only event is not in a supplier user's matrix.
    const foreign = await call(prefsPut, "/api/v1/me/notification-preferences", {
      method: "PUT",
      jar: sup.jar,
      body: { items: [{ event: "inquiry.replied", inApp: false, email: false }] },
    });
    expect(foreign.status).toBe(422);
    expect((await json(foreign)).error.details.issues[0].code).toBe("unknown_event");
  });

  it("a buyer user gets the buyer events; each user changes only their own matrix", async () => {
    const co = await makeBuyerCompany(`t512-npref-${randomUUID().slice(0, 6)}`);
    const a = await buyerMemberOf(co.id, "viewer", "t512-npref-a");
    const b = await buyerMemberOf(co.id, "owner", "t512-npref-b");
    const m = await json(await call(prefsGet, "/api/v1/me/notification-preferences", { jar: a.jar }));
    expect(m.items.every((i: { audience: string }) => i.audience === "buyer")).toBe(true);
    expect(m.items.map((i: { event: string }) => i.event)).toContain("payment.status");
    await call(prefsPut, "/api/v1/me/notification-preferences", {
      method: "PUT",
      jar: a.jar,
      body: { items: [{ event: "payment.status", inApp: false, email: false }] },
    });
    const other = await json(await call(prefsGet, "/api/v1/me/notification-preferences", { jar: b.jar }));
    expect(other.items.find((i: { event: string }) => i.event === "payment.status")).toMatchObject({ inApp: true, email: true });
  });
});

describe("ORD-15 buyer order facets (C5-3)", () => {
  let buyerCo: { id: string };
  let owner: Awaited<ReturnType<typeof buyerMemberOf>>;
  let viewer: Awaited<ReturnType<typeof buyerMemberOf>>;
  let other: Awaited<ReturnType<typeof buyerMemberOf>>;
  const sup: { id: string; publicId: string; legalName: string }[] = [];

  const order = (supplierId: string, status: OrderStatus, over: { deletedAt?: Date; buyerCompanyId?: string } = {}) =>
    db.order.create({
      data: {
        id: randomUUID(),
        buyerCompanyId: over.buyerCompanyId ?? buyerCo.id,
        supplierId,
        createdById: owner.id,
        placedByUserId: status === "draft" ? null : owner.id,
        status,
        subtotalMinor: 100_000n,
        totalMinor: 100_000n,
        currency: "USD",
        submittedAt: status === "draft" ? null : new Date(),
        acceptedAt: ["draft", "pending_supplier_acceptance", "cancelled"].includes(status) ? null : new Date(),
        cancelledAt: status === "cancelled" ? new Date() : null,
        deletedAt: over.deletedAt ?? null,
      },
    });

  beforeAll(async () => {
    buyerCo = await makeBuyerCompany(`t512-facets-${randomUUID().slice(0, 6)}`);
    owner = await buyerMemberOf(buyerCo.id, "owner", "t512-facets-owner");
    viewer = await buyerMemberOf(buyerCo.id, "viewer", "t512-facets-viewer");
    const otherCo = await makeBuyerCompany(`t512-facets-o-${randomUUID().slice(0, 6)}`);
    other = await buyerMemberOf(otherCo.id, "owner", "t512-facets-other");
    for (const label of ["Zeta", "Alpha", "Mid"]) {
      const { company } = await makeSupplierCompany({ verificationLevel: "verified" });
      const legalName = `${label} Facet ${randomUUID().slice(0, 4)} Ltd (fictional)`;
      await db.supplierCompany.update({ where: { id: company.id }, data: { legalName, brandName: null } });
      sup.push({ id: company.id, publicId: company.publicId, legalName });
    }
    const [zeta, alpha, mid] = sup;
    await order(zeta!.id, "accepted");
    await order(zeta!.id, "delivered");
    await order(alpha!.id, "cancelled");
    await order(mid!.id, "draft", { deletedAt: new Date() }); // soft-deleted Draft: not in the ORD-05 set
    await order(mid!.id, "accepted", { buyerCompanyId: otherCo.id }); // another company's order
  });

  const facets = (jar: Jar | undefined, q = "") => call(facetsRoute, `/api/v1/buyer/orders/facets${q}`, { jar });

  it("lists the suppliers of the company's ORD-05 set with order counts, sorted by name", async () => {
    const res = await facets(owner.jar);
    expect(res.status).toBe(200);
    const body = buyerOrderFacetsSchema.parse(await json(res));
    const [zeta, alpha] = sup;
    expect(body.suppliers).toEqual([
      { id: alpha!.publicId, name: alpha!.legalName, orders: 1 },
      { id: zeta!.publicId, name: zeta!.legalName, orders: 2 },
    ]);
    // Same suppliers ORD-05 shows (one call instead of a second ORD-05 page, perf N15).
    const list = await json(await call(ordersRoute, "/api/v1/buyer/orders?limit=100", { jar: owner.jar }));
    expect(new Set(list.items.map((o: { supplier: { id: string } }) => o.supplier.id))).toEqual(new Set(body.suppliers.map((s) => s.id)));
  });

  it("status narrows the counted orders like ORD-05; a viewer may read it; bad status 422", async () => {
    const [zeta, alpha] = sup;
    expect((await json(await facets(owner.jar, "?status=cancelled"))).suppliers).toEqual([{ id: alpha!.publicId, name: alpha!.legalName, orders: 1 }]);
    expect((await json(await facets(viewer.jar, "?status=accepted&status=delivered"))).suppliers).toEqual([
      { id: zeta!.publicId, name: zeta!.legalName, orders: 2 },
    ]);
    expect((await json(await facets(owner.jar, "?status=completed"))).suppliers).toEqual([]);
    expect((await facets(owner.jar, "?status=bogus")).status).toBe(422);
  });

  it("cross-tenant (IDOR): another buyer company never sees these suppliers; suppliers, staff and anonymous are refused", async () => {
    const mid = sup[2]!;
    const body = await json(await facets(other.jar));
    expect(body.suppliers.map((s: { id: string }) => s.id)).toEqual([mid.publicId]);
    const { company } = await makeSupplierCompany({ verificationLevel: "verified" });
    const supplierUser = await memberOf(company.id, "owner", "t512-facets-sup");
    expect((await facets(supplierUser.jar)).status).toBe(403);
    const ops = await staffWith2fa(["operations"], "t512-facets-ops");
    expect((await facets(ops.jar)).status).toBe(403);
    expect((await facets(undefined)).status).toBe(401);
  });
});
