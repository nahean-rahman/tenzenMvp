// T5-28 M5 performance review fixes, behaviour pinned at the API:
// - P2-2 / P2-3 / P3-8 TKT-02: SLA views, `sla_asc` and the view counts run in SQL over every matching ticket (no
//   in-memory 5,000-row slice, no per-id bind parameters). `sla_asc` must equal the reference order (`slaSortKey`, then
//   id) across pages; scoped readers keep their scope; the counts match the per-view definitions.
// - P2-5 AUD-03: the CSV is streamed in keyset pages; content, order, masking, the formula prefix, the 50,000-row cap
//   and the `audit_log.exported` row are unchanged.
// - P2-6 AUD-01: a public-id filter is upper-cased and matched exactly.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { supportTicketPageSchema, type StaffRole } from "@tenzen/shared";
import { GET as auditListRoute } from "../../apps/web/src/app/api/v1/admin/audit-logs/route";
import { GET as auditExportRoute } from "../../apps/web/src/app/api/v1/admin/audit-logs/export/route";
import { GET as list } from "../../apps/web/src/app/api/v1/support/tickets/route";
import { AUDIT_EXPORT_COLUMNS, AUDIT_EXPORT_MAX_ROWS, exportAuditLogs } from "../../apps/web/src/server/services/audit-search";
import { slaSortKey } from "../../apps/web/src/server/services/support/sla-sql";
import { ticketSlaDto } from "../../apps/web/src/server/services/ticket-state";
import { resolveSession, type SessionContext } from "../../apps/web/src/server/session";
import { call, db, json, type Jar } from "./_helpers";
import { staffWith2fa } from "./_staff";
import { makeTicket, requesters } from "./_support";

afterAll(async () => db.$disconnect());

const RUN = randomUUID().slice(0, 8);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const T = "/api/v1/support/tickets";

type Staff = Awaited<ReturnType<typeof staffWith2fa>>;
const staff = {} as Record<"super_admin" | "support" | "moderator" | "operations" | "agent", Staff>;
let req: Awaited<ReturnType<typeof requesters>>;

beforeAll(async () => {
  for (const r of ["super_admin", "support", "moderator", "operations"] as const) staff[r] = await staffWith2fa([r as StaffRole], `perf-${RUN}-${r}`);
  staff.agent = await staffWith2fa(["support"], `perf-${RUN}-agent`);
  req = await requesters(`perf-${RUN}`);
}, 120_000);

const ctxOf = async (jar: Jar): Promise<SessionContext> => {
  const r = await resolveSession(new Headers({ cookie: jar.header() }));
  if (!r.ctx) throw new Error("no session");
  return r.ctx;
};

// ---- TKT-02 ------------------------------------------------------------------------------------------------------------
describe("TKT-02 SLA views, sla_asc and view counts in SQL (P2-2, P2-3, P3-8)", () => {
  const tag = `slaord${RUN}`;
  type Row = Awaited<ReturnType<typeof makeTicket>>;
  let rows: Row[] = [];

  beforeAll(async () => {
    const now = Date.now();
    const base = { requesterId: req.buyer.id, companyKind: "buyer" as const, buyerCompanyId: req.buyer.company.id };
    const specs: Parameters<typeof makeTicket>[0][] = [];
    const priorities = ["urgent", "high", "medium", "low"] as const;
    // Running clocks: every priority at several ages (some breached, some at risk, some on track).
    for (const p of priorities) for (const ageH of [0, 3, 30, 80]) specs.push({ ...base, priority: p, createdAt: new Date(now - ageH * HOUR) });
    // Two identical tickets (same dues): the tie is broken by id.
    const twin = new Date(now - 5 * HOUR);
    specs.push({ ...base, priority: "high", createdAt: twin }, { ...base, priority: "high", createdAt: twin });
    // First response made: judged on the resolution due.
    for (const ageH of [2, 50]) specs.push({ ...base, status: "assigned", priority: "medium", assigneeId: staff.support.id, createdAt: new Date(now - ageH * HOUR), firstRespondedAt: new Date(now - ageH * HOUR + HOUR) });
    // Paused: ordered by the time they had left when paused.
    for (const pausedH of [1, 10, 40]) specs.push({ ...base, status: "pending", priority: "high", createdAt: new Date(now - 2 * DAY), slaPausedAt: new Date(now - 2 * DAY + pausedH * HOUR) });
    // Stopped: last.
    specs.push({ ...base, status: "resolved", createdAt: new Date(now - DAY) }, { ...base, status: "closed", createdAt: new Date(now - 3 * DAY) });
    // Moderator scope: Product listing only.
    for (const ageH of [1, 60]) specs.push({ ...base, category: "product_listing", priority: "urgent", createdAt: new Date(now - ageH * HOUR) });
    rows = [];
    for (const [i, s] of specs.entries()) rows.push(await makeTicket({ ...s, subject: `${tag} ticket ${i}` }));
    rows = await db.ticket.findMany({ where: { id: { in: rows.map((r) => r.id) } } });
  }, 120_000);

  const reference = (subset: Row[]) =>
    [...subset]
      .sort((a, b) => {
        const [ga, ka] = slaSortKey(a);
        const [gb, kb] = slaSortKey(b);
        return ga - gb || ka - kb || (a.id < b.id ? -1 : 1);
      })
      .map((r) => r.publicId);

  async function pages(jar: Jar, qs: string, limit: number): Promise<string[]> {
    const out: string[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 50; i += 1) {
      const res = await call(list, `${T}?${qs}&limit=${limit}${cursor ? `&cursor=${cursor}` : ""}`, { jar });
      expect(res.status).toBe(200);
      const body = supportTicketPageSchema.parse(await json(res));
      out.push(...body.items.map((x) => x.id));
      cursor = body.nextCursor;
      if (!cursor) return out;
    }
    throw new Error("too many pages");
  }

  it("sla_asc is one global order across pages: running by due, paused by time left, stopped last, ties by id", async () => {
    expect(rows.length).toBe(27);
    const got = await pages(staff.support.jar, `q=${tag}&sort=sla_asc`, 7);
    expect(got).toEqual(reference(rows));
    // The twins (same priority and creation time, so the same dues) come out next to each other in id order.
    const twins = rows.filter((r) => / (16|17)$/.test(r.subject)).sort((x, y) => (x.id < y.id ? -1 : 1));
    expect(slaSortKey(twins[0]!)).toEqual(slaSortKey(twins[1]!));
    expect(got.indexOf(twins[1]!.publicId)).toBe(got.indexOf(twins[0]!.publicId) + 1);
    // The default sort of the queue view is sla_asc too.
    const queue = await pages(staff.support.jar, `q=${tag}&view=queue`, 5);
    expect(queue).toEqual(reference(rows.filter((r) => r.status === "open" && r.assigneeId === null)));
  });

  it("sla_at_risk (at read time) matches the ticketSlaDto indicator; scoped readers keep their scope; other sorts unchanged", async () => {
    const at = new Date();
    const risky = rows.filter((r) => ["at_risk", "breached"].includes(ticketSlaDto(r, at).indicator));
    expect(risky.length).toBeGreaterThan(3);
    expect(await pages(staff.support.jar, `q=${tag}&view=sla_at_risk`, 4)).toEqual(reference(risky));

    // Moderator: Product listing only, in every view and sort (cross-scope tickets never appear).
    const listing = rows.filter((r) => r.category === "product_listing");
    expect(await pages(staff.moderator.jar, `q=${tag}&sort=sla_asc`, 10)).toEqual(reference(listing));
    expect((await pages(staff.moderator.jar, `q=${tag}&view=sla_at_risk`, 10)).every((id) => listing.some((r) => r.publicId === id))).toBe(true);
    // A buyer is refused (no tenant reads the staff list).
    expect((await call(list, `${T}?q=${tag}`, { jar: req.buyer.jar })).status).toBe(403);

    const updated = await pages(staff.support.jar, `q=${tag}`, 9);
    const expectUpdated = [...rows].sort((x, y) => y.updatedAt.getTime() - x.updatedAt.getTime() || (y.id < x.id ? -1 : 1)).map((r) => r.publicId);
    expect(updated).toEqual(expectUpdated);
    const created = await pages(staff.support.jar, `q=${tag}&sort=created_desc`, 9);
    expect(created).toEqual([...rows].sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime() || (y.id < x.id ? -1 : 1)).map((r) => r.publicId));
  });

  it("view counts come from one statement and match each view's definition; q matches a lower-case public id", async () => {
    const mine = rows.filter((r) => r.assigneeId === staff.support.id).length;
    // A fresh agent: only the tickets assigned to them count as my_open.
    for (const status of ["assigned", "pending", "resolved"] as const) {
      await makeTicket({ requesterId: req.buyer.id, companyKind: "buyer", buyerCompanyId: req.buyer.company.id, status, assigneeId: staff.agent.id, subject: `${tag} agent ${status}` });
    }
    const body = await json(await call(list, `${T}?q=${tag}`, { jar: staff.agent.jar }));
    expect(body.viewCounts.my_open).toBe(2);
    const sup = await json(await call(list, `${T}?q=${tag}`, { jar: staff.support.jar }));
    expect(sup.viewCounts.my_open).toBeGreaterThanOrEqual(mine);
    for (const v of ["all", "my_open", "unassigned", "queue", "urgent", "sla_at_risk", "pending_customer", "resolved_7d"]) expect(typeof sup.viewCounts[v]).toBe("number");
    expect(sup.viewCounts.queue).toBe(sup.viewCounts.unassigned);
    expect(sup.viewCounts.all).toBeGreaterThanOrEqual(rows.length);

    const one = rows[0]!;
    const found = await json(await call(list, `${T}?q=${one.publicId.toLowerCase()}`, { jar: staff.support.jar }));
    expect(found.items.map((i: { id: string }) => i.id)).toContain(one.publicId);
  });
});

// ---- AUD-01 / AUD-03 --------------------------------------------------------------------------------------------------
describe("AUD-01 public-id filter and AUD-03 streamed export (P2-5, P2-6)", () => {
  const entity = randomUUID();
  const publicId = `ORD-${Math.floor(Math.random() * 1e9)}`;
  const base = Date.now() - 2 * HOUR;
  let ids: string[] = [];

  beforeAll(async () => {
    const mk = (i: number, at: number, extra: Record<string, unknown> = {}) =>
      db.auditLog.create({
        data: {
          actorId: staff.operations.id,
          actorRole: "staff:operations",
          action: "payment.updated",
          entityType: "Payment",
          entityId: entity,
          entityPublicId: publicId,
          after: { step: i, amountMinor: 1_000 + i },
          createdAt: new Date(at),
          ...extra,
        },
      });
    const rows = [
      await mk(0, base),
      await mk(1, base + 1_000),
      await mk(2, base + 1_000), // same instant as 1: ordered by id
      await mk(3, base + 2_000, { userAgent: "=HYPERLINK(\"http://example.test\")" }),
      await mk(4, base + 3_000, { before: { note: "line one\nline \"two\"" } }),
    ];
    ids = rows.map((r) => r.id);
  });

  const expectedOrder = async () =>
    (await db.auditLog.findMany({ where: { entityId: entity }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] })).map((r) => r.id);

  it("AUD-01: the public id is matched upper-cased and exactly (no substring match)", async () => {
    const sa = staff.super_admin.jar;
    const found = async (q: string) => (await json(await call(auditListRoute, `/api/v1/admin/audit-logs?entityId=${encodeURIComponent(q)}&limit=50`, { jar: sa }))).items.map((i: { id: string }) => i.id);
    const all = await expectedOrder();
    expect(await found(publicId)).toEqual(all);
    expect(await found(publicId.toLowerCase())).toEqual(all);
    expect(await found(`${publicId.slice(0, 3).toLowerCase()}${publicId.slice(3)}`)).toEqual(all);
    expect(await found(publicId.slice(0, -1))).toEqual([]);
  });

  it("AUD-03: the route streams the CSV; rows newest first, formula prefix, quoting, the export row itself excluded", async () => {
    const from = new Date(base - HOUR).toISOString();
    const to = new Date(Date.now() + HOUR).toISOString();
    const path = `/api/v1/admin/audit-logs/export?entityId=${entity}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
    const res = await call(auditExportRoute, path, { jar: staff.super_admin.jar });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/text\/csv/);
    const csv = await res.text();
    expect(csv.endsWith("\r\n")).toBe(true);
    expect(csv.startsWith(`${AUDIT_EXPORT_COLUMNS.join(",")}\r\n`)).toBe(true);
    expect(csv).toContain(`'=HYPERLINK(""http://example.test"")`);
    expect(csv).toContain(`"{""note"":""line one\\nline \\""two\\""""}"`);
    // One line per row in (created_at DESC, id DESC) order: the `after.step` values name the rows.
    const order = await expectedOrder();
    const steps = [...csv.matchAll(/""step"":(\d)/g)].map((m) => Number(m[1]));
    expect(steps.map((s) => ids[s])).toEqual(order);
    expect(csv).toContain(`""amountMinor"":1004`); // Super Admin sees amounts
    const exported = await db.auditLog.findFirstOrThrow({ where: { action: "audit_log.exported", actorId: staff.super_admin.id }, orderBy: { createdAt: "desc" } });
    expect(exported.metadata).toMatchObject({ rows: 5, filters: { entityId: entity } });
  });

  it("AUD-03: keyset pages give the same CSV as one page; amounts stay masked for a caller without the amounts key", async () => {
    const f = { entityId: entity, from: new Date(base - HOUR).toISOString(), to: new Date(Date.now() + HOUR).toISOString() };
    const meta = { ip: "10.0.0.1", userAgent: "tenzen-api-tests" };
    const sa = await ctxOf(staff.super_admin.jar);
    const whole = await new Response((await exportAuditLogs(sa, f, meta)).stream).text();
    for (const batchRows of [1, 2, 3]) {
      const r = await exportAuditLogs(sa, f, meta, { batchRows });
      expect(r.stream).toBeInstanceOf(ReadableStream);
      expect(r.rows).toBe(5);
      expect(await new Response(r.stream).text(), `batch ${batchRows}`).toBe(whole);
    }
    // Rows written after the export started (newer) are not part of it.
    const late = await exportAuditLogs(sa, f, meta, { batchRows: 2 });
    await db.auditLog.create({ data: { actorRole: "system", action: "payment.updated", entityType: "Payment", entityId: entity, after: { step: 9 } } });
    expect(await new Response(late.stream).text()).toBe(whole);

    const ops = await ctxOf(staff.operations.jar);
    const masked = await new Response((await exportAuditLogs(ops, { ...f, to: new Date(base + 10_000).toISOString() }, meta, { batchRows: 2 })).stream).text();
    expect(masked).toContain(`""amountMinor"":null`);
    expect(masked).not.toContain(`""amountMinor"":100`);
  });

  it("AUD-03: more than 50,000 matching rows is still 422 limit_reached before any body is sent", async () => {
    const big = randomUUID();
    await db.$executeRaw`
      INSERT INTO audit_logs (id, actor_role, action, entity_type, entity_id, created_at)
      SELECT gen_random_uuid(), 'system', 'perf.probe', 'Payment', ${big}::uuid, timestamptz '2001-01-01' + make_interval(secs => g)
        FROM generate_series(1, ${AUDIT_EXPORT_MAX_ROWS + 1}::int) g`;
    const path = `/api/v1/admin/audit-logs/export?entityId=${big}&from=2001-01-01T00:00:00Z&to=2001-12-31T00:00:00Z`;
    const res = await call(auditExportRoute, path, { jar: staff.super_admin.jar });
    expect(res.status).toBe(422);
    expect((await json(res)).error.details).toMatchObject({ reason: "limit_reached", rows: AUDIT_EXPORT_MAX_ROWS + 1 });
  }, 60_000);
});
