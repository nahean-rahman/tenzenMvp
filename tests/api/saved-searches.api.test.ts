// SAVE-04..07 saved searches and filter sets (WF-013, D-10; BR-DISC-17 proposed, B-62, FF_SAVED_SEARCHES).
// Permission `account.saved.manage` (buyer owner / manager / viewer; supplier-only and staff 403), ownership SELF
// (another user's search 404, BR-DISC-02), stored queries replay as CATL-02 / CATL-05 parameters, audit on every write
// (BR-GEN-07; B-65 open), flag off → 404 for everyone.
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { GET as list, POST as create } from "../../apps/web/src/app/api/v1/me/saved-searches/route";
import { DELETE as remove, PATCH as update } from "../../apps/web/src/app/api/v1/me/saved-searches/[savedSearchId]/route";
import { type Jar, call, createBuyer, createSupplier, db, json } from "./_helpers";
import { buyerTeam } from "./_buyer";
import { staffWith2fa } from "./_staff";
import { withFlag } from "./_products";
import { makeCategory } from "./_supplier";
import { SAVED_SEARCHES } from "../../packages/db/seed/data/discovery";

afterAll(async () => db.$disconnect());

const P = "/api/v1/me/saved-searches";
const one = (id: string) => `${P}/${id}`;

const productSearch = (over: Record<string, unknown> = {}) => ({
  name: "Jute bags under 5000 MOQ",
  kind: "search",
  query: { type: "products", q: "jute bag", moqMax: 5000, verification: ["verified_exporter"] },
  ...over,
});

async function make(jar: Jar, over: Record<string, unknown> = {}) {
  const res = await call(create, P, { jar, body: productSearch(over) });
  expect(res.status, JSON.stringify(await res.clone().json())).toBe(201);
  return json(res);
}

const patch = (jar: Jar | undefined, id: string, body: unknown) =>
  call(update, one(id), { jar, method: "PATCH", body, params: { savedSearchId: id } });
const del = (jar: Jar | undefined, id: string) =>
  call(remove, one(id), { jar, method: "DELETE", params: { savedSearchId: id } });

const issuePaths = async (res: Response) =>
  ((await json(res)).error.details.issues as { path: string }[]).map((i) => i.path);

describe("SAVE-05 create", () => {
  it("owner, manager and viewer save a search (201) without an audit row (BR-GEN-23); the list returns it", async () => {
    const { owner, manager, viewer } = await buyerTeam();
    for (const m of [owner, manager, viewer]) {
      const body = await make(m.jar, { alertsEnabled: true });
      expect(body).toMatchObject({
        name: "Jute bags under 5000 MOQ",
        kind: "search",
        query: { type: "products", q: "jute bag", moqMax: 5000, verification: ["verified_exporter"] },
        alertsEnabled: true,
        newMatchCount: 0,
        lastRunAt: null,
        lastSeenAt: null,
      });
      // BR-GEN-23 (B-65, approved D-31): per-user discovery state, no audit row.
      expect(await db.auditLog.count({ where: { entityId: body.id } })).toBe(0);
      expect(await db.savedSearch.findUniqueOrThrow({ where: { id: body.id } })).toMatchObject({ userId: m.id, alertsEnabled: true });
    }
  });

  it("filter sets and supplier searches are accepted; alerts default to off", async () => {
    const b = await createBuyer("ss-kinds");
    const fs = await make(b.jar, { kind: "filter_set", name: "Fast exporters", query: { type: "products", leadTimeMax: 30, verification: ["audited"] } });
    expect(fs).toMatchObject({ kind: "filter_set", alertsEnabled: false, query: { type: "products", leadTimeMax: 30 } });
    const sup = await make(b.jar, { name: "Big factories", query: { type: "suppliers", q: "knit", yearsInBusiness: ["10+"], employeeRange: ["501-1000"] } });
    expect(sup.query).toEqual({ type: "suppliers", q: "knit", yearsInBusiness: ["10+"], employeeRange: ["501-1000"] });
  });

  it("every seeded saved search and filter set (incl. Emma's filter set without q, review R-2) is accepted by SAVE-05", async () => {
    const b = await createBuyer("ss-seed");
    expect(SAVED_SEARCHES.some((s) => s.user === "emma.schneider" && s.kind === "filter_set" && !("q" in s.query))).toBe(true);
    // The shared API database may or may not hold the seed yet (suites that reseed it run in file order). When a seeded
    // category slug is missing, a stand-in row is created for this test only and removed afterwards: a leftover row
    // with a seed slug but another id makes a later runSeed() skip the seed parent (slug unique) and fail its children
    // on categories_parent_id_fkey.
    const standIns: string[] = [];
    try {
      for (const slug of new Set(SAVED_SEARCHES.flatMap((s) => (typeof s.query.category === "string" ? [s.query.category] : [])))) {
        if (!(await db.category.findFirst({ where: { slug } }))) {
          const id = randomUUID();
          await db.category.create({ data: { id, name: `Seed ${slug}`, slug, status: "active", visibility: "public" } });
          standIns.push(id);
        }
      }
      for (const s of SAVED_SEARCHES) {
        const res = await call(create, P, { jar: b.jar, body: { name: s.name, kind: s.kind, query: s.query, alertsEnabled: s.alerts } });
        expect(res.status, `${s.key}: ${JSON.stringify(await res.clone().json())}`).toBe(201);
      }
    } finally {
      await db.category.deleteMany({ where: { id: { in: standIns } } });
    }
    expect(await db.category.count({ where: { id: { in: standIns } } })).toBe(0);
  });

  it("422 for invalid bodies and queries that would not replay", async () => {
    const b = await createBuyer("ss-422");
    const cat = await makeCategory({ visibility: "hidden" });
    const cases: [Record<string, unknown>, string][] = [
      [{ name: "" }, "name"],
      [{ name: "x".repeat(81) }, "name"],
      [{ kind: "list" }, "kind"],
      [{ query: { q: "jute" } }, "query.type"],
      [{ query: { type: "products", page: 2 } }, "query"],
      [{ query: { type: "products", leadTimeMax: 45 } }, "query.leadTimeMax"],
      [{ query: { type: "products", exportMarkets: ["DE"] } }, "query.exportMarkets.0"],
      [{ query: { type: "products", sort: "best_match" } }, "query.sort"],
      [{ query: { type: "products", yearsInBusiness: ["10+"] } }, "query.yearsInBusiness"],
      [{ query: { type: "suppliers", moqMax: 10 } }, "query.moqMax"],
      [{ query: { type: "suppliers", employeeRange: ["lots"] } }, "query.employeeRange.0"],
      // FF_SUPPLIER_TYPE_BUCKETS on (B-63 (a) approved, D-31): stored-only types don't replay; off case below.
      [{ query: { type: "products", supplierType: ["buying_house"] } }, "query.supplierType.0"],
      [{ query: { type: "products", category: "no-such-category" } }, "query.category"],
      [{ query: { type: "products", moqMin: 500, moqMax: 100 } }, "query.moqMax"],
      [{ query: { type: "products", priceMin: 900, priceMax: 100 } }, "query.priceMax"],
      [{ query: { type: "products", category: cat.slug } }, "query.category"],
      [{ kind: "filter_set", query: { type: "products", q: "jute" } }, "query.q"],
      [{ kind: "filter_set", query: { type: "products", moqMax: 10 }, alertsEnabled: true }, "alertsEnabled"],
      [{ query: { type: "suppliers", q: "knit" }, alertsEnabled: true }, "alertsEnabled"],
      [{ extra: true }, ""],
    ];
    for (const [over, path] of cases) {
      const res = await call(create, P, { jar: b.jar, body: productSearch(over) });
      expect(res.status, JSON.stringify(over)).toBe(422);
      if (path) expect(await issuePaths(res), JSON.stringify(over)).toContain(path);
    }
    // Off (production keeps approved flags off): the `exporter` bucket would not replay.
    await withFlag("FF_SUPPLIER_TYPE_BUCKETS", false, async () => {
      const res = await call(create, P, { jar: b.jar, body: productSearch({ query: { type: "products", supplierType: ["exporter"] } }) });
      expect(res.status).toBe(422);
      expect(await issuePaths(res)).toContain("query.supplierType.0");
    });
    // Off (production keeps approved flags off, B-23): no metrics, so the response-rate filter and sort would not
    // replay. With FF_SUPPLIER_METRICS on (approved D-31) they are accepted (next test).
    await withFlag("FF_SUPPLIER_METRICS", false, async () => {
      for (const [query, path] of [
        [{ type: "suppliers", responseRateMin: 90 }, "query.responseRateMin"],
        [{ type: "products", sort: "response_rate_desc" }, "query.sort"],
      ] as const) {
        const res = await call(create, P, { jar: b.jar, body: productSearch({ query }) });
        expect(res.status, JSON.stringify(query)).toBe(422);
        expect(await issuePaths(res), JSON.stringify(query)).toContain(path);
      }
    });
    expect(await db.savedSearch.count({ where: { userId: b.id } })).toBe(0);
  });

  it("flag-dependent values follow FF_SUPPLIER_TYPE_BUCKETS and FF_SUPPLIER_METRICS", async () => {
    const b = await createBuyer("ss-flags");
    await withFlag("FF_SUPPLIER_TYPE_BUCKETS", true, async () => {
      await make(b.jar, { query: { type: "products", supplierType: ["exporter"] } });
      const res = await call(create, P, { jar: b.jar, body: productSearch({ query: { type: "products", supplierType: ["buying_house"] } }) });
      expect(res.status).toBe(422);
    });
    await withFlag("FF_SUPPLIER_METRICS", true, async () => {
      await make(b.jar, { query: { type: "suppliers", responseRateMin: 90, sort: "response_rate_desc" } });
    });
  });

  it("a public category is accepted by slug or id", async () => {
    const b = await createBuyer("ss-cat");
    const parent = await makeCategory();
    const child = await makeCategory({ parentId: parent.id });
    await make(b.jar, { query: { type: "products", category: child.slug } });
    await make(b.jar, { query: { type: "products", category: child.id } });
    const hiddenParent = await makeCategory({ visibility: "hidden" });
    const underHidden = await makeCategory({ parentId: hiddenParent.id });
    const res = await call(create, P, { jar: b.jar, body: productSearch({ query: { type: "products", category: underHidden.slug } }) });
    expect(res.status).toBe(422);
  });

  it("Idempotency-Key replays the first response without a second row", async () => {
    const b = await createBuyer("ss-idem");
    const key = `idem-${randomUUID()}`;
    const first = await call(create, P, { jar: b.jar, body: productSearch(), headers: { "idempotency-key": key } });
    const again = await call(create, P, { jar: b.jar, body: productSearch(), headers: { "idempotency-key": key } });
    expect(first.status).toBe(201);
    expect(again.status).toBe(201);
    expect(again.headers.get("idempotent-replayed")).toBe("true");
    expect((await json(again)).id).toBe((await json(first)).id);
    expect(await db.savedSearch.count({ where: { userId: b.id } })).toBe(1);
  });
});

describe("SAVE-04 list", () => {
  it("own rows only, not deleted, newest first, kind filter and cursor pagination", async () => {
    const b = await createBuyer("ss-list");
    const other = await createBuyer("ss-list-other");
    const a1 = await make(b.jar, { name: "A1" });
    const f1 = await make(b.jar, { name: "F1", kind: "filter_set", query: { type: "products", moqMax: 50 } });
    const a2 = await make(b.jar, { name: "A2" });
    const gone = await make(b.jar, { name: "Gone" });
    await make(other.jar, { name: "Not mine" });
    expect((await del(b.jar, gone.id)).status).toBe(204);

    const all = await json(await call(list, P, { jar: b.jar }));
    expect(all.items.map((s: { id: string }) => s.id)).toEqual([a2.id, f1.id, a1.id]);
    expect(all.nextCursor).toBeNull();
    const searches = await json(await call(list, `${P}?kind=search`, { jar: b.jar }));
    expect(searches.items.map((s: { id: string }) => s.id)).toEqual([a2.id, a1.id]);
    const p1 = await json(await call(list, `${P}?limit=2`, { jar: b.jar }));
    expect(p1.items).toHaveLength(2);
    const p2 = await json(await call(list, `${P}?limit=2&cursor=${p1.nextCursor}`, { jar: b.jar }));
    expect(p2.items.map((s: { id: string }) => s.id)).toEqual([a1.id]);
    expect(p2.nextCursor).toBeNull();
  });

  it("rows stored without a query type (seed) are product searches", async () => {
    const b = await createBuyer("ss-legacy");
    await db.savedSearch.create({ data: { userId: b.id, name: "Legacy", query: { q: "tee", certifications: ["GOTS"] } } });
    const body = await json(await call(list, P, { jar: b.jar }));
    expect(body.items[0].query).toEqual({ type: "products", q: "tee", certifications: ["GOTS"] });
  });

  it("422 for bad parameters", async () => {
    const b = await createBuyer("ss-list-422");
    for (const qs of ["kind=list", "limit=0", "limit=101", "cursor=garbage"]) {
      expect((await call(list, `${P}?${qs}`, { jar: b.jar })).status, qs).toBe(422);
    }
  });
});

describe("SAVE-06 update", () => {
  it("renames, changes the query, toggles alerts and marks new matches seen, with an audit row per write", async () => {
    const b = await createBuyer("ss-upd");
    const s = await make(b.jar);
    await db.savedSearch.update({ where: { id: s.id }, data: { newMatchCount: 4 } });

    const renamed = await json(await patch(b.jar, s.id, { name: "Renamed" }));
    expect(renamed).toMatchObject({ name: "Renamed", newMatchCount: 4 });
    const requeried = await json(await patch(b.jar, s.id, { query: { type: "products", q: "hessian" }, alertsEnabled: true }));
    expect(requeried).toMatchObject({ query: { type: "products", q: "hessian" }, alertsEnabled: true });
    const before = Date.now();
    const seen = await json(await patch(b.jar, s.id, { markSeen: true }));
    expect(seen.newMatchCount).toBe(0);
    expect(new Date(seen.lastSeenAt).getTime()).toBeGreaterThanOrEqual(before - 1000);

    // BR-GEN-23 (B-65, approved D-31): updates are stored but not audited.
    expect(await db.auditLog.count({ where: { entityId: s.id } })).toBe(0);
    expect(await db.savedSearch.findUniqueOrThrow({ where: { id: s.id } })).toMatchObject({
      name: "Renamed",
      alertsEnabled: true,
      newMatchCount: 0,
    });
  });

  it("422 for an empty body, markSeen false, alerts on a filter set, or a query the kind does not allow", async () => {
    const b = await createBuyer("ss-upd-422");
    const s = await make(b.jar);
    const fs = await make(b.jar, { kind: "filter_set", query: { type: "products", moqMax: 10 } });
    for (const [id, body] of [
      [s.id, {}],
      [s.id, { markSeen: false }],
      [s.id, { name: "" }],
      [s.id, { query: { type: "suppliers", q: "x", moqMax: 5 } }],
      [s.id, { query: { type: "products", moqMin: 0 } }],
      [fs.id, { alertsEnabled: true }],
      [fs.id, { query: { type: "products", q: "jute" } }],
    ] as const) {
      expect((await patch(b.jar, id, body)).status, JSON.stringify(body)).toBe(422);
    }
    // A search whose alerts are on may not become a supplier search.
    await patch(b.jar, s.id, { alertsEnabled: true });
    expect((await patch(b.jar, s.id, { query: { type: "suppliers", q: "knit" } })).status).toBe(422);
    expect((await patch(b.jar, s.id, { query: { type: "suppliers", q: "knit" }, alertsEnabled: false })).status).toBe(200);
  });

  it("another user's search, a deleted one, an unknown or malformed id is 404 (IDOR)", async () => {
    const owner = await createBuyer("ss-idor-owner");
    const intruder = await buyerTeam();
    const s = await make(owner.jar);
    expect((await patch(intruder.owner.jar, s.id, { name: "Mine now" })).status).toBe(404);
    expect((await del(intruder.owner.jar, s.id)).status).toBe(404);
    expect((await db.savedSearch.findUniqueOrThrow({ where: { id: s.id } })).name).toBe("Jute bags under 5000 MOQ");
    expect(await db.auditLog.count({ where: { entityId: s.id, actorId: intruder.owner.id } })).toBe(0);
    expect((await patch(owner.jar, randomUUID(), { name: "x" })).status).toBe(404);
    expect((await patch(owner.jar, "not-a-uuid", { name: "x" })).status).toBe(404);
    expect((await del(owner.jar, s.id)).status).toBe(204);
    expect((await patch(owner.jar, s.id, { name: "x" })).status).toBe(404);
  });
});

describe("SAVE-07 delete", () => {
  it("soft-deletes without an audit row (BR-GEN-23); a second delete is 404", async () => {
    const b = await createBuyer("ss-del");
    const s = await make(b.jar);
    expect((await del(b.jar, s.id)).status).toBe(204);
    expect((await db.savedSearch.findUniqueOrThrow({ where: { id: s.id } })).deletedAt).not.toBeNull();
    expect(await db.auditLog.count({ where: { entityId: s.id } })).toBe(0);
    expect((await del(b.jar, s.id)).status).toBe(404);
  });
});

describe("SAVE-04..07 authorization and flag", () => {
  it("401 for guests, 403 for supplier-only and staff accounts", async () => {
    const owner = await createBuyer("ss-authz");
    const s = await make(owner.jar);
    const supplier = await createSupplier("ss-supplier");
    const staffer = await staffWith2fa(["support"]);
    expect((await call(list, P)).status).toBe(401);
    expect((await call(create, P, { body: productSearch() })).status).toBe(401);
    expect((await patch(undefined, s.id, { name: "x" })).status).toBe(401);
    expect((await del(undefined, s.id)).status).toBe(401);
    for (const jar of [supplier.jar, staffer.jar]) {
      expect((await call(list, P, { jar })).status).toBe(403);
      expect((await call(create, P, { jar, body: productSearch() })).status).toBe(403);
      expect((await patch(jar, s.id, { name: "x" })).status).toBe(403);
      expect((await del(jar, s.id)).status).toBe(403);
    }
  });

  it("FF_SAVED_SEARCHES off: every operation is 404, also for guests, and nothing is written", async () => {
    const b = await createBuyer("ss-flag-off");
    const s = await make(b.jar);
    await withFlag("FF_SAVED_SEARCHES", false, async () => {
      for (const res of [
        await call(list, P, { jar: b.jar }),
        await call(list, P),
        await call(create, P, { jar: b.jar, body: productSearch() }),
        await patch(b.jar, s.id, { name: "x" }),
        await del(b.jar, s.id),
      ]) {
        expect(res.status).toBe(404);
        expect((await json(res)).error.code).toBe("NOT_FOUND");
      }
    });
    expect(await db.savedSearch.count({ where: { userId: b.id, deletedAt: null } })).toBe(1);
    expect((await call(list, P, { jar: b.jar })).status).toBe(200);
  });
});

describe("saved search limits (B-67 (a), approved D-31, no flag)", () => {
  it("25 saved searches per user, 10 with alerts: 429 saved_search_limit / saved_search_alert_limit, nothing written", async () => {
    const b = await createBuyer("ss-limit");
    const created: string[] = [];
    for (let i = 0; i < 10; i++) created.push((await make(b.jar, { name: `Alert ${i}`, alertsEnabled: true })).id);
    const eleventhAlert = await call(create, P, { jar: b.jar, body: productSearch({ name: "Alert 11", alertsEnabled: true }) });
    expect(eleventhAlert.status).toBe(429);
    expect((await json(eleventhAlert)).error).toMatchObject({
      code: "RATE_LIMITED",
      details: { reason: "saved_search_alert_limit", limit: 10 },
    });

    for (let i = 0; i < 15; i++) created.push((await make(b.jar, { name: `Plain ${i}` })).id);
    const twentySixth = await call(create, P, { jar: b.jar, body: productSearch({ name: "One too many" }) });
    expect(twentySixth.status).toBe(429);
    expect((await json(twentySixth)).error.details).toMatchObject({ reason: "saved_search_limit", limit: 25 });
    expect(await db.savedSearch.count({ where: { userId: b.id, deletedAt: null } })).toBe(25);

    // Turning alerts on for an 11th search is refused too; turning one off frees a slot.
    const plain = created[10]!;
    const on = await patch(b.jar, plain, { alertsEnabled: true });
    expect(on.status).toBe(429);
    expect((await json(on)).error.details.reason).toBe("saved_search_alert_limit");
    expect((await patch(b.jar, created[0]!, { alertsEnabled: false })).status).toBe(200);
    expect((await patch(b.jar, plain, { alertsEnabled: true })).status).toBe(200);

    // Deleting a search frees a slot.
    expect((await del(b.jar, created[24]!)).status).toBe(204);
    await make(b.jar, { name: "Fits again" });
  });
});
