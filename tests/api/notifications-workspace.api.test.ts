// Review M0 N2: the workspace a notification reports (DTO) and the workspace filter (NTF-01/02/04) follow one rule:
// data.workspace wins; else the deep link's app prefix on a path boundary (/buyer, /buyer/…, not /buyerx); else the
// first workspace the user holds (the same default as the active workspace, D-13). NTF-03/04 change read state and
// are audit-logged (BR-GEN-07 "every write action"; the proposed exception is BR-GEN-20 / B-47).
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { GET as list } from "../../apps/web/src/app/api/v1/notifications/route";
import { GET as unread } from "../../apps/web/src/app/api/v1/notifications/unread-count/route";
import { POST as markRead } from "../../apps/web/src/app/api/v1/notifications/[notificationId]/read/route";
import { POST as readAll } from "../../apps/web/src/app/api/v1/notifications/read-all/route";
import { call, createSupplier, db, json } from "./_helpers";

afterAll(async () => db.$disconnect());

async function notify(userId: string, title: string, link: string | null, data?: object) {
  return db.notification.create({
    data: { id: randomUUID(), userId, type: "order.updated", title, link, data: data ?? undefined },
  });
}

type Item = { id: string; title: string; workspace: string };

describe("notification workspace rule (N2)", () => {
  it("DTO workspace and the workspace filter agree; prefixes need a path boundary; no hint = the user's first workspace", async () => {
    const s = await createSupplier("ntfws");
    const hinted = await notify(s.id, "hinted", "/support/tickets/TKT-1", { workspace: "supplier" });
    const linked = await notify(s.id, "linked", "/supplier/orders/ORD-1");
    const lookalike = await notify(s.id, "lookalike", "/buyerx/promo");
    const plain = await notify(s.id, "plain", "/products/PRD-1");
    const query = await notify(s.id, "query", "/supplier?tab=orders");

    const all = (await json(await call(list, "/api/v1/notifications?limit=50", { jar: s.jar }))).items as Item[];
    const ws = Object.fromEntries(all.map((n) => [n.title, n.workspace]));
    // A supplier-only user: hint-less links fall back to their first workspace (supplier), never "buyer".
    expect(ws).toEqual({ hinted: "supplier", linked: "supplier", lookalike: "supplier", plain: "supplier", query: "supplier" });

    for (const kind of ["buyer", "supplier", "admin", "support"] as const) {
      const items = (await json(await call(list, `/api/v1/notifications?workspace=${kind}&limit=50`, { jar: s.jar })))
        .items as Item[];
      // Every item a workspace filter returns reports that workspace, and every item appears under exactly its own.
      for (const n of items) expect(n.workspace, `${kind}: ${n.title}`).toBe(kind);
      const expected = kind === "supplier" ? [hinted, linked, lookalike, plain, query].map((n) => n.id).sort() : [];
      expect(items.map((n) => n.id).sort(), kind).toEqual(expected);
      const count = (await json(await call(unread, `/api/v1/notifications/unread-count?workspace=${kind}`, { jar: s.jar })))
        .unreadCount;
      expect(count, kind).toBe(expected.length);
    }
  });

  it("an explicit data.workspace is not overridden by a different link prefix", async () => {
    const s = await createSupplier("ntfws2");
    await notify(s.id, "to-support", "/supplier/orders/ORD-2", { workspace: "support" });
    const sup = (await json(await call(list, "/api/v1/notifications?workspace=supplier", { jar: s.jar }))).items as Item[];
    expect(sup.map((n) => n.title)).toEqual([]);
    const supp = (await json(await call(list, "/api/v1/notifications?workspace=support", { jar: s.jar }))).items as Item[];
    expect(supp.map((n) => [n.title, n.workspace])).toEqual([["to-support", "support"]]);
  });
});

describe("read state is audit-logged (BR-GEN-07)", () => {
  it("NTF-03 writes notification.read once; NTF-04 writes one notification.read_all row with the count", async () => {
    const s = await createSupplier("ntfaudit");
    const a = await notify(s.id, "a", "/supplier/orders/ORD-3");
    await notify(s.id, "b", "/supplier/orders/ORD-4");
    await notify(s.id, "c", "/supplier/orders/ORD-5");

    expect((await call(markRead, "/x", { jar: s.jar, body: {}, params: { notificationId: a.id } })).status).toBe(200);
    expect((await call(markRead, "/x", { jar: s.jar, body: {}, params: { notificationId: a.id } })).status).toBe(200);
    const one = await db.auditLog.findMany({ where: { actorId: s.id, action: "notification.read" } });
    expect(one).toHaveLength(1); // idempotent: the second call changes nothing and writes nothing
    expect(one[0]).toMatchObject({ entityType: "Notification", entityId: a.id });

    expect(await json(await call(readAll, "/api/v1/notifications/read-all", { jar: s.jar, body: {} }))).toEqual({ updated: 2 });
    expect(await json(await call(readAll, "/api/v1/notifications/read-all", { jar: s.jar, body: {} }))).toEqual({ updated: 0 });
    const all = await db.auditLog.findMany({ where: { actorId: s.id, action: "notification.read_all" } });
    expect(all).toHaveLength(1);
    expect(all[0]!.after).toMatchObject({ updated: 2 });
  });
});
