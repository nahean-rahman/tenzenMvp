import { afterAll, describe, expect, it } from "vitest";
import { getDb, nextPublicId, parsePublicId, writeAudit } from "@tenzen/db";
import { expectDbError } from "./_helpers";

const db = getDb();
afterAll(async () => {
  await db.$disconnect();
});

describe("audit_logs is append-only", () => {
  it("accepts inserts through writeAudit (bigint-safe) and rejects UPDATE, DELETE and TRUNCATE", async () => {
    const row = await writeAudit(db, {
      actor: { id: null, role: "system" },
      action: "test.created",
      entityType: "order",
      entityPublicId: "ORD-00001",
      before: { totalMinor: 1000n },
      after: { totalMinor: 2000n },
    });
    expect(row.after).toEqual({ totalMinor: "2000" });
    await expectDbError(
      db.$executeRaw`UPDATE audit_logs SET action = 'tampered' WHERE id = ${row.id}::uuid`,
      /append-only/,
    );
    await expectDbError(
      db.$executeRaw`DELETE FROM audit_logs WHERE id = ${row.id}::uuid`,
      /append-only/,
    );
    await expectDbError(db.$executeRawUnsafe("TRUNCATE TABLE audit_logs"), /append-only/);
    await expectDbError(
      db.auditLog.update({ where: { id: row.id }, data: { action: "x" } }),
      /append-only/,
    );
    expect(await db.auditLog.count({ where: { id: row.id, action: "test.created" } })).toBe(1);
  });

  it("rolls the audit row back together with the state change in one transaction", async () => {
    await expectDbError(
      db.$transaction(async (tx) => {
        await writeAudit(tx, {
          actor: { id: null, role: "system" },
          action: "test.rolled_back",
          entityType: "order",
        });
        throw new Error("boom");
      }),
      /boom/,
    );
    expect(await db.auditLog.count({ where: { action: "test.rolled_back" } })).toBe(0);
  });
});

describe("public IDs", () => {
  const last = async (prefix: string) =>
    (await db.idCounter.findUniqueOrThrow({ where: { prefix } })).value;
  const fmt = (prefix: string, n: bigint) => `${prefix}-${n.toString().padStart(4, "0")}`;

  it("next_public_id increments, pads to four digits and uses the prefix", async () => {
    const ord = await last("ORD");
    expect(ord).toBeGreaterThanOrEqual(24018n); // counters start at the spec 11 numbering
    const [a] = await db.$queryRaw<{ id: string }[]>`SELECT next_public_id('ORD') AS id`;
    const [b] = await db.$queryRaw<{ id: string }[]>`SELECT next_public_id('ORD') AS id`;
    expect(a!.id).toBe(fmt("ORD", ord + 1n));
    expect(b!.id).toBe(fmt("ORD", ord + 2n));
    expect(parsePublicId(b!.id)).toEqual({ prefix: "ORD", number: Number(ord + 2n) });
    const dsp = await last("DSP");
    const [d1] = await db.$queryRaw<{ id: string }[]>`SELECT next_public_id('DSP') AS id`;
    expect(d1!.id).toBe(fmt("DSP", dsp + 1n));
    expect(d1!.id).toMatch(/^DSP-0\d{3}$/);
    await expectDbError(
      db.$queryRaw`SELECT next_public_id('bad prefix')`,
      /invalid public id prefix/,
    );
  });

  it("nextPublicId helper shares the counter and gives the number back on rollback", async () => {
    const t = await last("TKT");
    expect(await nextPublicId("TKT", db)).toBe(fmt("TKT", t + 1n));
    await expectDbError(
      db.$transaction(async (tx) => {
        expect(await nextPublicId("TKT", tx)).toBe(fmt("TKT", t + 2n));
        throw new Error("rollback");
      }),
      /rollback/,
    );
    expect(await nextPublicId("TKT", db)).toBe(fmt("TKT", t + 2n));
  });

  it("columns default to the generated ID and reject a wrong prefix", async () => {
    const co = await db.buyerCompany.create({
      data: { name: "Test Buyer", businessType: "importer", country: "DE" },
    });
    expect(co.publicId).toMatch(/^BUY-\d{4,}$/);
    expect(Number(co.publicId.slice(4))).toBeGreaterThan(2008);
    await expectDbError(
      db.buyerCompany.create({
        data: {
          publicId: "SUP-9999",
          name: "Wrong prefix",
          businessType: "importer",
          country: "DE",
        },
      }),
      /public_id_fmt|check constraint/,
    );
  });
});
