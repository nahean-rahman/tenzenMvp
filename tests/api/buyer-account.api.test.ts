// BUY-01..06: buyer company profile and addresses (WF-029). Owner-only writes (BR-ACC-14), one default per address type
// (BR-ACC-15), ADR-005 versions (409 stale_version), cross-tenant 404, audit rows on every write.
import { afterAll, describe, expect, it } from "vitest";
import { GET as getCompany, PATCH as patchCompany } from "../../apps/web/src/app/api/v1/buyer/company/route";
import { GET as listAddresses, POST as createAddress } from "../../apps/web/src/app/api/v1/buyer/addresses/route";
import { DELETE as deleteAddress, PATCH as patchAddress } from "../../apps/web/src/app/api/v1/buyer/addresses/[addressId]/route";
import { call, createSupplier, db, json } from "./_helpers";
import { makeCategory } from "./_supplier";
import { staffWith2fa } from "./_staff";
import { buyerTeam } from "./_buyer";

afterAll(async () => db.$disconnect());

const COMPANY = "/api/v1/buyer/company";
const ADDR = "/api/v1/buyer/addresses";
const addrPath = (id: string) => `${ADDR}/${id}`;

const shipTo = (over: Record<string, unknown> = {}) => ({
  type: "ship_to",
  label: "Hamburg warehouse",
  line1: "Speicherstadt 1",
  city: "Hamburg",
  country: "DE",
  ...over,
});

describe("BUY-01 view company", () => {
  it("every buyer role reads its own company; canEdit only for the Owner; version present", async () => {
    const { company, owner, manager, viewer } = await buyerTeam();
    const o = await json(await call(getCompany, COMPANY, { jar: owner.jar }));
    expect(o).toMatchObject({ id: company.publicId, name: company.name, businessType: "importer", country: "DE", version: 1, canEdit: true });
    for (const m of [manager, viewer]) {
      const res = await call(getCompany, COMPANY, { jar: m.jar });
      expect(res.status).toBe(200);
      expect((await json(res)).canEdit).toBe(false);
    }
  });

  it("401 without a session; 403 for supplier-only and staff accounts", async () => {
    expect((await call(getCompany, COMPANY)).status).toBe(401);
    const supplier = await createSupplier("buy01-sup");
    expect((await call(getCompany, COMPANY, { jar: supplier.jar })).status).toBe(403);
    const staff = await staffWith2fa(["super_admin"], "buy01");
    expect((await call(getCompany, COMPANY, { jar: staff.jar })).status).toBe(403);
  });

  it("never returns another buyer company (cross-tenant)", async () => {
    const a = await buyerTeam();
    const b = await buyerTeam();
    const body = await json(await call(getCompany, COMPANY, { jar: a.viewer.jar }));
    expect(body.id).toBe(a.company.publicId);
    expect(body.id).not.toBe(b.company.publicId);
  });
});

describe("BUY-02 edit company", () => {
  it("the Owner updates fields (version + 1) with a before/after audit row", async () => {
    const { company, owner } = await buyerTeam();
    const cat = await makeCategory();
    const res = await call(patchCompany, COMPANY, {
      method: "PATCH",
      jar: owner.jar,
      body: { version: 1, name: "Renamed Buyer GmbH (fictional)", contactJobTitle: "Head of Sourcing", sourcingCategoryIds: [cat.id], targetMarkets: ["EU", "US"] },
    });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body).toMatchObject({ name: "Renamed Buyer GmbH (fictional)", contactJobTitle: "Head of Sourcing", sourcingCategoryIds: [cat.id], version: 2, canEdit: true });
    const a = await db.auditLog.findFirstOrThrow({ where: { entityId: company.id, action: "buyer_company.updated" } });
    expect(a.actorRole).toBe("buyer:owner");
    expect(a.before).toMatchObject({ name: company.name, version: 1 });
    expect(a.after).toMatchObject({ name: "Renamed Buyer GmbH (fictional)", version: 2 });
  });

  it("409 stale_version with currentVersion; nothing changes", async () => {
    const { company, owner } = await buyerTeam();
    expect((await call(patchCompany, COMPANY, { method: "PATCH", jar: owner.jar, body: { version: 1, city: "Bremen" } })).status).toBe(200);
    const stale = await call(patchCompany, COMPANY, { method: "PATCH", jar: owner.jar, body: { version: 1, city: "Kiel" } });
    expect(stale.status).toBe(409);
    expect((await json(stale)).error.details).toMatchObject({ reason: "stale_version", currentVersion: 2 });
    expect((await db.buyerCompany.findUniqueOrThrow({ where: { id: company.id } })).city).toBe("Bremen");
  });

  it("422 for a missing version, bad fields or an unknown / hidden category", async () => {
    const { owner } = await buyerTeam();
    const hidden = await makeCategory({ visibility: "hidden" });
    for (const body of [
      { city: "Bremen" },
      { version: 1 },
      { version: 1, website: "not a url" },
      // Security review M2 L-4: only http(s) links.
      { version: 1, website: "javascript:alert(1)" },
      { version: 1, website: "ms-officecmd:open" },
      { version: 1, website: "data:text/html,x" },
      { version: 1, contactPhone: "0123" },
      { version: 1, businessType: "pirate" },
      { version: 1, unknownField: true },
      { version: 1, sourcingCategoryIds: [hidden.id] },
    ]) {
      const res = await call(patchCompany, COMPANY, { method: "PATCH", jar: owner.jar, body });
      expect(res.status, JSON.stringify(body)).toBe(422);
    }
  });

  it("Manager and Viewer get 403 missing_permission (BR-ACC-14); no session 401", async () => {
    const { manager, viewer } = await buyerTeam();
    for (const m of [manager, viewer]) {
      const res = await call(patchCompany, COMPANY, { method: "PATCH", jar: m.jar, body: { version: 1, city: "Bremen" } });
      expect(res.status).toBe(403);
      expect((await json(res)).error.details.reason).toBe("missing_permission");
    }
    expect((await call(patchCompany, COMPANY, { method: "PATCH", body: { version: 1, city: "Bremen" } })).status).toBe(401);
  });

  it("an Owner edits only their own company (cross-tenant)", async () => {
    const a = await buyerTeam();
    const b = await buyerTeam();
    await call(patchCompany, COMPANY, { method: "PATCH", jar: a.owner.jar, body: { version: 1, city: "Bremen" } });
    expect((await db.buyerCompany.findUniqueOrThrow({ where: { id: b.company.id } })).city).toBe("Hamburg");
  });
});

describe("BUY-03..06 addresses", () => {
  it("Owner creates addresses; a new default clears the previous default of the same type in one transaction", async () => {
    const { company, owner, viewer } = await buyerTeam();
    const first = await json(await call(createAddress, ADDR, { jar: owner.jar, body: shipTo({ label: "A dock", isDefault: true }) }));
    expect(first).toMatchObject({ type: "ship_to", label: "A dock", isDefault: true, version: 1 });
    const bill = await json(await call(createAddress, ADDR, { jar: owner.jar, body: shipTo({ type: "bill_to", label: "Head office", isDefault: true }) }));
    const second = await call(createAddress, ADDR, { jar: owner.jar, body: shipTo({ label: "B dock", isDefault: true }) });
    expect(second.status).toBe(201);
    const secondBody = await json(second);

    const list = await json(await call(listAddresses, ADDR, { jar: viewer.jar }));
    expect(list.items.map((a: { label: string; isDefault: boolean }) => [a.label, a.isDefault])).toEqual([
      ["B dock", true],
      ["Head office", true],
      ["A dock", false],
    ]);
    const old = list.items.find((a: { id: string }) => a.id === first.id);
    expect(old.version).toBe(2);
    expect((await json(await call(listAddresses, `${ADDR}?type=bill_to`, { jar: viewer.jar }))).items.map((a: { id: string }) => a.id)).toEqual([bill.id]);

    expect(await db.auditLog.count({ where: { entityId: secondBody.id, action: "address.created" } })).toBe(1);
    const changed = await db.auditLog.findFirstOrThrow({ where: { entityId: first.id, action: "address.default_changed" } });
    expect(changed.after).toMatchObject({ isDefault: false, newDefaultId: secondBody.id });
    expect(await db.address.count({ where: { buyerCompanyId: company.id, type: "ship_to", isDefault: true, deletedAt: null } })).toBe(1);
  });

  it("paginates with an opaque cursor; 422 for a bad cursor or type", async () => {
    const { owner } = await buyerTeam();
    for (const label of ["L1", "L2", "L3"]) await call(createAddress, ADDR, { jar: owner.jar, body: shipTo({ label }) });
    const p1 = await json(await call(listAddresses, `${ADDR}?limit=2`, { jar: owner.jar }));
    expect(p1.items).toHaveLength(2);
    expect(p1.nextCursor).toBeTruthy();
    const p2 = await json(await call(listAddresses, `${ADDR}?limit=2&cursor=${p1.nextCursor}`, { jar: owner.jar }));
    expect(p2.items.map((a: { label: string }) => a.label)).toEqual(["L3"]);
    expect(p2.nextCursor).toBeNull();
    expect((await call(listAddresses, `${ADDR}?cursor=garbage`, { jar: owner.jar })).status).toBe(422);
    expect((await call(listAddresses, `${ADDR}?type=home`, { jar: owner.jar })).status).toBe(422);
  });

  it("BUY-04 422 for invalid bodies; 403 for Manager and Viewer; 401 without a session", async () => {
    const { owner, manager, viewer } = await buyerTeam();
    for (const body of [shipTo({ type: "home" }), shipTo({ country: "Germany" }), shipTo({ label: "" }), shipTo({ contactPhone: "123" }), { type: "ship_to" }]) {
      expect((await call(createAddress, ADDR, { jar: owner.jar, body })).status, JSON.stringify(body)).toBe(422);
    }
    for (const m of [manager, viewer]) expect((await call(createAddress, ADDR, { jar: m.jar, body: shipTo() })).status).toBe(403);
    expect((await call(createAddress, ADDR, { body: shipTo() })).status).toBe(401);
    expect((await call(listAddresses, ADDR)).status).toBe(401);
  });

  it("BUY-05 edits with the version; making an address default or moving a default to another type keeps one per type", async () => {
    const { company, owner } = await buyerTeam();
    const a = await json(await call(createAddress, ADDR, { jar: owner.jar, body: shipTo({ label: "Ship A", isDefault: true }) }));
    const billDefault = await json(await call(createAddress, ADDR, { jar: owner.jar, body: shipTo({ type: "bill_to", label: "Bill A", isDefault: true }) }));
    const b = await json(await call(createAddress, ADDR, { jar: owner.jar, body: shipTo({ label: "Ship B" }) }));

    const edit = await call(patchAddress, addrPath(b.id), { method: "PATCH", jar: owner.jar, params: { addressId: b.id }, body: { version: 1, postcode: "20457", isDefault: true } });
    expect(edit.status).toBe(200);
    expect(await json(edit)).toMatchObject({ postcode: "20457", isDefault: true, version: 2 });
    expect((await db.address.findUniqueOrThrow({ where: { id: a.id } })).isDefault).toBe(false);
    const upd = await db.auditLog.findFirstOrThrow({ where: { entityId: b.id, action: "address.updated" } });
    expect(upd.before).toMatchObject({ postcode: null, isDefault: false, version: 1 });
    expect(upd.after).toMatchObject({ postcode: "20457", isDefault: true, version: 2 });

    // Moving the ship-to default to bill_to: it stays a default and replaces the bill-to default.
    const moved = await call(patchAddress, addrPath(b.id), { method: "PATCH", jar: owner.jar, params: { addressId: b.id }, body: { version: 2, type: "bill_to" } });
    expect(moved.status).toBe(200);
    expect(await json(moved)).toMatchObject({ type: "bill_to", isDefault: true, version: 3 });
    expect((await db.address.findUniqueOrThrow({ where: { id: billDefault.id } })).isDefault).toBe(false);
    expect(await db.address.count({ where: { buyerCompanyId: company.id, type: "ship_to", isDefault: true, deletedAt: null } })).toBe(0);
    expect(await db.auditLog.count({ where: { entityId: billDefault.id, action: "address.default_changed" } })).toBe(1);
  });

  it("BUY-05 409 stale_version, 422 bad body, 403 Manager/Viewer, 404 another company's or a malformed id", async () => {
    const { owner, manager, viewer } = await buyerTeam();
    const other = await buyerTeam();
    const a = await json(await call(createAddress, ADDR, { jar: owner.jar, body: shipTo() }));
    const foreign = await json(await call(createAddress, ADDR, { jar: other.owner.jar, body: shipTo() }));
    const p = (id: string, body: unknown, jar = owner.jar) => call(patchAddress, addrPath(id), { method: "PATCH", jar, params: { addressId: id }, body });

    expect((await p(a.id, { version: 1, city: "Bremen" })).status).toBe(200);
    const stale = await p(a.id, { version: 1, city: "Kiel" });
    expect(stale.status).toBe(409);
    expect((await json(stale)).error.details).toMatchObject({ reason: "stale_version", currentVersion: 2 });
    expect((await p(a.id, { city: "Kiel" })).status).toBe(422);
    expect((await p(a.id, { version: 2 })).status).toBe(422);
    expect((await p(a.id, { version: 2, country: "DEU" })).status).toBe(422);
    for (const m of [manager, viewer]) expect((await p(a.id, { version: 2, city: "Kiel" }, m.jar)).status).toBe(403);
    expect((await p(foreign.id, { version: 1, city: "Kiel" })).status).toBe(404);
    expect((await db.address.findUniqueOrThrow({ where: { id: foreign.id } })).city).toBe("Hamburg");
    expect((await p("not-a-uuid", { version: 1, city: "Kiel" })).status).toBe(404);
    expect((await call(patchAddress, addrPath(a.id), { method: "PATCH", params: { addressId: a.id }, body: { version: 2, city: "Kiel" } })).status).toBe(401);
  });

  it("BUY-06 soft-deletes with the version; a deleted default leaves no default; repeat 404; stale 409; foreign 404", async () => {
    const { company, owner, manager } = await buyerTeam();
    const other = await buyerTeam();
    const a = await json(await call(createAddress, ADDR, { jar: owner.jar, body: shipTo({ isDefault: true }) }));
    const foreign = await json(await call(createAddress, ADDR, { jar: other.owner.jar, body: shipTo() }));
    const del = (id: string, v: number | string, jar = owner.jar) => call(deleteAddress, `${addrPath(id)}?version=${v}`, { method: "DELETE", jar, params: { addressId: id } });

    expect((await del(a.id, 1, manager.jar)).status).toBe(403);
    expect((await del(a.id, "x")).status).toBe(422);
    expect((await call(deleteAddress, addrPath(a.id), { method: "DELETE", jar: owner.jar, params: { addressId: a.id } })).status).toBe(422);
    const stale = await del(a.id, 7);
    expect(stale.status).toBe(409);
    expect((await json(stale)).error.details).toMatchObject({ reason: "stale_version", currentVersion: 1 });
    expect((await del(foreign.id, 1)).status).toBe(404);
    expect(await db.address.count({ where: { id: foreign.id, deletedAt: null } })).toBe(1);

    expect((await del(a.id, 1)).status).toBe(204);
    const row = await db.address.findUniqueOrThrow({ where: { id: a.id } });
    expect(row.deletedAt).not.toBeNull();
    expect(row.isDefault).toBe(false);
    expect(await db.address.count({ where: { buyerCompanyId: company.id, isDefault: true, deletedAt: null } })).toBe(0);
    expect(await db.auditLog.count({ where: { entityId: a.id, action: "address.deleted" } })).toBe(1);
    expect((await json(await call(listAddresses, ADDR, { jar: owner.jar }))).items).toHaveLength(0);
    expect((await del(a.id, 2)).status).toBe(404);
    expect((await call(deleteAddress, `${addrPath(a.id)}?version=2`, { method: "DELETE", params: { addressId: a.id } })).status).toBe(401);
  });

  it("concurrent 'make default' calls serialise: exactly one default per type remains", async () => {
    const { company, owner } = await buyerTeam();
    const results = await Promise.all(
      ["P1", "P2", "P3", "P4"].map((label) => call(createAddress, ADDR, { jar: owner.jar, body: shipTo({ label, isDefault: true }) })),
    );
    expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201]);
    expect(await db.address.count({ where: { buyerCompanyId: company.id, type: "ship_to", isDefault: true, deletedAt: null } })).toBe(1);
  });

  it("an Idempotency-Key replays the create instead of adding a second address", async () => {
    const { company, owner } = await buyerTeam();
    const headers = { "idempotency-key": `addr-${company.id.slice(0, 8)}` };
    const r1 = await call(createAddress, ADDR, { jar: owner.jar, body: shipTo(), headers });
    const r2 = await call(createAddress, ADDR, { jar: owner.jar, body: shipTo(), headers });
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(r2.headers.get("idempotent-replayed")).toBe("true");
    expect(await db.address.count({ where: { buyerCompanyId: company.id } })).toBe(1);
  });
});
