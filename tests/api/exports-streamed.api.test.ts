// T6-07 (C6-4; KNOWN_ISSUES M5 "exports still buffered"): AUSR-07 (users) and STL-10 (finance, CSV) stream their
// body in keyset pages. Same auth, headers and audit rows as before; the bytes equal the buffered form, whatever the
// page size, including rows that share the sort timestamp (id tie-breaker).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as exportUsersRoute } from "../../apps/web/src/app/api/v1/admin/users/export/route";
import { GET as exportFinanceRoute } from "../../apps/web/src/app/api/v1/admin/finance/reports/export/route";
import { resolveSession } from "../../apps/web/src/server/session";
import { exportUsers } from "../../apps/web/src/server/services/admin-users";
import { exportFinanceReport } from "../../apps/web/src/server/services/finance/reports";
import { makeBuyerCompany } from "./_buyer";
import { makeOrder, makePayment, supplierCo, type World } from "./_finance";
import { type Jar, call, createUser, db, uniqueEmail } from "./_helpers";
import { staffWith2fa } from "./_staff";

afterAll(async () => db.$disconnect());

type Staff = Awaited<ReturnType<typeof staffWith2fa>>;
let admin: Staff;
let finance: Staff;
let ops: Staff;
beforeAll(async () => {
  admin = await staffWith2fa(["super_admin"], "t607-exp-admin");
  finance = await staffWith2fa(["finance"], "t607-exp-fin");
  ops = await staffWith2fa(["operations"], "t607-exp-ops");
});

const ctxOf = async (jar: Jar) => (await resolveSession(new Headers({ cookie: jar.header() }))).ctx!;
const meta = { ip: "10.9.9.9", userAgent: "tenzen-api-tests" };
const text = (body: ReadableStream<Uint8Array> | Uint8Array<ArrayBuffer>) => new Response(body).text();

describe("AUSR-07 users export (streamed)", () => {
  it("streams the same CSV at any page size, newest first with an id tie-breaker; headers, auth and audit unchanged", async () => {
    const tag = `t607exp${randomUUID().slice(0, 6)}`;
    const users = [];
    for (let i = 0; i < 5; i++) users.push(await createUser({ email: uniqueEmail(`${tag}-${i}`), name: `${tag} user ${i}` }));
    const same = new Date("2026-11-24T10:00:00.000Z");
    await db.user.updateMany({ where: { id: { in: users.map((u) => u.id) } }, data: { createdAt: same } });
    const ordered = users.map((u) => u.id).sort().reverse();

    expect((await call(exportUsersRoute, `/api/v1/admin/users/export?q=${tag}`, { jar: ops.jar })).status).toBe(403);
    expect((await call(exportUsersRoute, "/api/v1/admin/users/export?status=nope", { jar: admin.jar })).status).toBe(422);

    const before = await db.auditLog.count({ where: { actorId: admin.id, action: "user.exported" } });
    const r = await call(exportUsersRoute, `/api/v1/admin/users/export?q=${tag}`, { jar: admin.jar });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(r.headers.get("content-disposition")).toMatch(/^attachment; filename="tenzen-users-\d{4}-\d{2}-\d{2}\.csv"$/);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.body).toBeInstanceOf(ReadableStream);
    const viaRoute = await r.text();
    const lines = viaRoute.split("\r\n");
    expect(lines[0]).toBe(
      "id,name,email,type,company_id,company_name,country,roles,status,verification_level,email_verified,two_factor_enabled,joined_at,last_active_at",
    );
    expect(lines.at(-1)).toBe("");
    expect(lines.slice(1, -1).map((l) => l.split(",")[0])).toEqual(ordered);

    const ctx = await ctxOf(admin.jar);
    for (const batchRows of [1, 2, 3]) {
      const { stream, rows } = await exportUsers(ctx, { q: tag }, meta, { batchRows });
      expect(rows).toBe(5);
      expect(await text(stream), `batchRows ${batchRows}`).toBe(viaRoute);
    }
    const audits = await db.auditLog.findMany({
      where: { actorId: admin.id, action: "user.exported" },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    expect(audits).toHaveLength(before + 4);
    expect(audits.at(-1)!.metadata).toEqual({ filters: { q: tag }, rows: 5 });
  });

  it("an export with no match is the header line only, still audited with rows 0", async () => {
    const tag = `t607none${randomUUID().slice(0, 6)}`;
    const r = await call(exportUsersRoute, `/api/v1/admin/users/export?q=${tag}`, { jar: admin.jar });
    expect(await r.text()).toMatch(/^id,name,email,[a-z_,]+\r\n$/);
    const a = await db.auditLog.findFirstOrThrow({
      where: { actorId: admin.id, action: "user.exported" },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    expect(a.metadata).toEqual({ filters: { q: tag }, rows: 0 });
  });
});

describe("STL-10 finance CSV export (streamed)", () => {
  it("streams the same clearances CSV at any page size, ordered by cleared_at then id; XLSX unchanged; audit unchanged", async () => {
    const tag = `t607fin${randomUUID().slice(0, 6)}`;
    const owner = await createUser({ email: uniqueEmail(`${tag}-own`) });
    const supplier = await supplierCo(tag);
    const buyer = await makeBuyerCompany(tag);
    await db.buyerCompany.update({ where: { id: buyer.id }, data: { name: `${tag} Buyer` } });
    const w = { buyerA: { id: buyer.id }, s1: { id: supplier.id }, aOwner: { id: owner.id } } as unknown as World;
    const clearedAt = new Date("2021-03-04T12:00:00.000Z");
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      const o = await makeOrder(w, "payment_cleared");
      ids.push((await makePayment(o.id, "cleared", { clearedAt, receivedAt: new Date("2021-03-01T00:00:00Z") })).id);
    }
    const qs = "report=clearances&from=2021-03-04&to=2021-03-04";

    expect((await call(exportFinanceRoute, `/api/v1/admin/finance/reports/export?${qs}`, { jar: ops.jar })).status).toBe(403);
    const r = await call(exportFinanceRoute, `/api/v1/admin/finance/reports/export?${qs}`, { jar: finance.jar });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(r.headers.get("content-disposition")).toBe('attachment; filename="tenzen-clearances-2021-03-04-2021-03-04.csv"');
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    const viaRoute = await r.text();
    const mine = viaRoute.split("\r\n").filter((l) => l.includes(`${tag} Buyer`));
    expect(mine.map((l) => l.split(",")[0])).toEqual([...ids].sort());
    expect(viaRoute.startsWith("payment_id,order_id,buyer_id,buyer,supplier_id,supplier,status,amount_minor,currency,receipt_recorded,cleared_at,cleared_by\r\n")).toBe(true);
    expect(viaRoute.endsWith("\r\n")).toBe(true);

    const ctx = await ctxOf(finance.jar);
    const q = { report: "clearances" as const, from: "2021-03-04", to: "2021-03-04", format: "csv" as const };
    for (const batchRows of [1, 2, 4]) {
      const f = await exportFinanceReport(ctx, q, meta, { batchRows });
      expect(f.body).toBeInstanceOf(ReadableStream);
      expect(await text(f.body), `batchRows ${batchRows}`).toBe(viaRoute);
    }
    const a = await db.auditLog.findFirstOrThrow({
      where: { actorId: finance.id, action: "finance.exported" },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    expect(a.metadata).toMatchObject({ report: "clearances", format: "csv", rowCount: viaRoute.split("\r\n").length - 2, masked: false });

    const x = await call(exportFinanceRoute, `/api/v1/admin/finance/reports/export?${qs}&format=xlsx`, { jar: finance.jar });
    expect(x.status).toBe(200);
    expect(x.headers.get("content-type")).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    const zip = Buffer.from(await x.arrayBuffer());
    expect(zip.subarray(0, 2).toString()).toBe("PK");
    for (const id of ids) expect(zip.includes(Buffer.from(id))).toBe(true);
  });
});
