// NTF-01 … NTF-04: own notifications only; another user's notification is 404 (cross-tenant negative test).
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { GET as list } from "../../apps/web/src/app/api/v1/notifications/route";
import { GET as unread } from "../../apps/web/src/app/api/v1/notifications/unread-count/route";
import { POST as markRead } from "../../apps/web/src/app/api/v1/notifications/[notificationId]/read/route";
import { POST as readAll } from "../../apps/web/src/app/api/v1/notifications/read-all/route";
import { call, createBuyer, createSupplier, db, json } from "./_helpers";

afterAll(async () => db.$disconnect());

async function notify(userId: string, type: string, link: string, minutesAgo: number, data?: object) {
  return db.notification.create({
    data: {
      id: randomUUID(),
      userId,
      type,
      title: `T ${type}`,
      body: "Fictional test notification",
      link,
      data: data ?? undefined,
      createdAt: new Date(Date.now() - minutesAgo * 60_000),
    },
  });
}

describe("notifications", () => {
  it("lists newest first with filters, pagination and unread counts; marks read", async () => {
    const b = await createBuyer("ntf");
    const n1 = await notify(b.id, "order.accepted", "/buyer/orders/ORD-24018", 5, { entity: { type: "order", id: "ORD-24018" } });
    const n2 = await notify(b.id, "quotation.received", "/buyer/rfqs/RFQ-8821", 3);
    const n3 = await notify(b.id, "ticket.replied", "/support/tickets/TKT-1", 1, { workspace: "buyer", category: "tickets" });

    const all = await json(await call(list, "/api/v1/notifications?limit=2", { jar: b.jar }));
    expect(all.items.map((n: { id: string }) => n.id)).toEqual([n3.id, n2.id]);
    expect(all.unreadCount).toBe(3);
    const next = await json(await call(list, `/api/v1/notifications?limit=2&cursor=${all.nextCursor}`, { jar: b.jar }));
    expect(next.items.map((n: { id: string }) => n.id)).toEqual([n1.id]);
    expect(next.nextCursor).toBeNull();
    expect(next.items[0]).toMatchObject({
      type: "order.accepted",
      category: "orders",
      workspace: "buyer",
      link: "/buyer/orders/ORD-24018",
      entity: { type: "order", id: "ORD-24018" },
      readAt: null,
    });

    const orders = await json(await call(list, "/api/v1/notifications?category=orders", { jar: b.jar }));
    expect(orders.items.map((n: { id: string }) => n.id)).toEqual([n1.id]);
    const bad = await call(list, "/api/v1/notifications?category=nope", { jar: b.jar });
    expect(bad.status).toBe(422);

    const r = await call(markRead, "/x", { jar: b.jar, body: {}, params: { notificationId: n2.id } });
    expect(r.status).toBe(200);
    expect((await json(r)).readAt).not.toBeNull();
    expect((await call(markRead, "/x", { jar: b.jar, body: {}, params: { notificationId: n2.id } })).status).toBe(200);
    expect((await json(await call(unread, "/api/v1/notifications/unread-count", { jar: b.jar }))).unreadCount).toBe(2);

    const ra = await call(readAll, "/api/v1/notifications/read-all", { jar: b.jar, body: { category: "orders" } });
    expect(await json(ra)).toEqual({ updated: 1 });
    const ra2 = await call(readAll, "/api/v1/notifications/read-all", { jar: b.jar, method: "POST" });
    expect(await json(ra2)).toEqual({ updated: 1 });
    expect((await json(await call(list, "/api/v1/notifications?unread=true", { jar: b.jar }))).items).toEqual([]);
  });

  it("cannot read or mark another user's notification (404) and never lists it", async () => {
    const owner = await createSupplier("ntfowner");
    const other = await createBuyer("ntfother");
    const n = await notify(owner.id, "order.created", "/supplier/orders/ORD-1", 1);
    const r = await call(markRead, "/x", { jar: other.jar, body: {}, params: { notificationId: n.id } });
    expect(r.status).toBe(404);
    expect((await json(r)).error.code).toBe("NOT_FOUND");
    expect((await db.notification.findUniqueOrThrow({ where: { id: n.id } })).readAt).toBeNull();
    const l = await json(await call(list, "/api/v1/notifications", { jar: other.jar }));
    expect(l.items.map((x: { id: string }) => x.id)).not.toContain(n.id);
    await call(readAll, "/api/v1/notifications/read-all", { jar: other.jar, body: {} });
    expect((await db.notification.findUniqueOrThrow({ where: { id: n.id } })).readAt).toBeNull();
    expect((await call(list, "/api/v1/notifications")).status).toBe(401);
  });
});
