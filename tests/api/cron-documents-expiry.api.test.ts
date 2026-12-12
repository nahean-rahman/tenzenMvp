// CRON-01 document expiry (BR-VER-10/11; BR-VER-12 behind FF_AUTO_DOWNGRADE). The job runs at an injected clock:
// the route's `now` parameter (development/test only) and the service's `at` argument.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DocumentStatus, VerificationLevel } from "@tenzen/db";
import { GET as cron } from "../../apps/web/src/app/api/cron/documents-expiry/route";
import { DEV_ONLY_CRON_SECRET } from "../../apps/web/src/env";
import { cronClock } from "../../apps/web/src/server/http/cron";
import { runDocumentExpiry } from "../../apps/web/src/server/services/document-expiry";
import { call, db, json } from "./_helpers";
import { makeSupplierCompany, memberOf } from "./_supplier";
import { approveVerifiedSet, day, makeDoc, staff, withFlag } from "./_verification";

afterAll(async () => db.$disconnect());

const PATH = "/api/cron/documents-expiry";
const auth = { authorization: `Bearer ${DEV_ONLY_CRON_SECRET}` };

describe("CRON-01 authorization", () => {
  it("401 without or with a wrong secret (nothing changes); 422 for a malformed now", async () => {
    const { company } = await makeSupplierCompany();
    const d = await makeDoc(company.id, "trade_license", { expiresAt: day("2026-01-10") });
    expect((await call(cron, PATH, { origin: null })).status).toBe(401);
    expect((await call(cron, `${PATH}?now=2026-02-01T00:00:00Z`, { origin: null, headers: { authorization: "Bearer wrong" } })).status).toBe(401);
    expect((await call(cron, PATH, { origin: null, headers: { authorization: DEV_ONLY_CRON_SECRET } })).status).toBe(401);
    expect((await db.document.findUniqueOrThrow({ where: { id: d.id } })).status).toBe("approved");
    expect((await call(cron, `${PATH}?now=yesterday`, { origin: null, headers: auth })).status).toBe(422);
  });

  it("the now parameter is honoured only in development/test", () => {
    const url = new URL(`http://x${PATH}?now=2030-05-01T00:00:00Z`);
    expect(cronClock(url).toISOString()).toBe("2030-05-01T00:00:00.000Z");
    for (const APP_ENV of ["staging", "production"] as const) {
      expect(cronClock(url, { APP_ENV }).getFullYear(), APP_ENV).not.toBe(2030);
    }
    expect(cronClock(url, { APP_ENV: "development" }).getFullYear()).toBe(2030);
  });
});

describe("CRON-01 expiring and expired", () => {
  // The job is global and these tests run it at future dates (2027, 2028): every approved supplier document in the
  // shared run database expires and, with FF_AUTO_DOWNGRADE on, every supplier holding one is downgraded. When the
  // seed already ran (file order), that left the seeded suppliers Unverified and their products non-public for every
  // later file (search-typo-tolerance found no seeded products under `--sequence.shuffle.files`). Rows that existed
  // before this block are put back afterwards; the fixtures' own rows are what the assertions check.
  let docsBefore: { id: string; status: DocumentStatus }[] = [];
  let levelsBefore: { id: string; verificationLevel: VerificationLevel }[] = [];
  beforeAll(async () => {
    docsBefore = await db.document.findMany({ where: { ownerType: "supplier_company" }, select: { id: true, status: true } });
    levelsBefore = await db.supplierCompany.findMany({ select: { id: true, verificationLevel: true } });
  });
  afterAll(async () => {
    const docIds = docsBefore.map((d) => d.id);
    const docsNow = new Map((await db.document.findMany({ where: { id: { in: docIds } }, select: { id: true, status: true } })).map((d) => [d.id, d.status]));
    for (const d of docsBefore) {
      if (docsNow.has(d.id) && docsNow.get(d.id) !== d.status) await db.document.update({ where: { id: d.id }, data: { status: d.status } });
    }
    const supIds = levelsBefore.map((c) => c.id);
    const levelsNow = new Map(
      (await db.supplierCompany.findMany({ where: { id: { in: supIds } }, select: { id: true, verificationLevel: true } })).map((c) => [c.id, c.verificationLevel]),
    );
    for (const c of levelsBefore) {
      if (levelsNow.has(c.id) && levelsNow.get(c.id) !== c.verificationLevel) {
        await db.supplierCompany.update({ where: { id: c.id }, data: { verificationLevel: c.verificationLevel } });
      }
    }
  });

  it("approved within 30 days → expiring; past expiry → expired; system audit rows; supplier and staff notified; idempotent", async () => {
    const reviewer = await staff("verification");
    const { company } = await makeSupplierCompany({ verificationLevel: "verified" });
    const owner = await memberOf(company.id, "owner");
    const soon = await makeDoc(company.id, "trade_license", { expiresAt: day("2027-03-20") });
    const past = await makeDoc(company.id, "tin_bin", { expiresAt: day("2027-02-27") });
    const later = await makeDoc(company.id, "ownership", { expiresAt: day("2027-06-01") });
    const pending = await makeDoc(company.id, "factory_evidence", { status: "pending_review", expiresAt: day("2027-02-01") });

    const res = await call(cron, `${PATH}?now=2027-03-01T03:00:00Z`, { origin: null, headers: auth });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body).toMatchObject({ job: "documents-expiry", ranAt: "2027-03-01T03:00:00.000Z" });
    expect(body.affectedIds).toEqual(expect.arrayContaining([soon.id, past.id]));
    const status = async (id: string) => (await db.document.findUniqueOrThrow({ where: { id } })).status;
    expect(await status(soon.id)).toBe("expiring");
    expect(await status(past.id)).toBe("expired");
    expect(await status(later.id)).toBe("approved");
    expect(await status(pending.id)).toBe("pending_review");
    const a = await db.auditLog.findFirstOrThrow({ where: { entityId: past.id, action: "verification_document.expired" } });
    expect(a).toMatchObject({ actorId: null, actorRole: "system" });
    expect(await db.auditLog.count({ where: { entityId: soon.id, action: "verification_document.expiring" } })).toBe(1);
    expect(await db.notification.count({ where: { userId: owner.id, type: { in: ["document.expiring", "document.expired"] } } })).toBe(2);
    expect(await db.emailOutbox.count({ where: { toEmail: owner.email } })).toBe(2);
    expect(await db.notification.count({ where: { userId: reviewer.id, type: "verification.documents_expiry" } })).toBeGreaterThanOrEqual(1);

    // Re-running at the same time changes nothing for these documents.
    const again = await json(await call(cron, `${PATH}?now=2027-03-01T03:00:00Z`, { origin: null, headers: auth }));
    expect(again.affectedIds).not.toContain(soon.id);
    expect(again.affectedIds).not.toContain(past.id);
    expect(await db.auditLog.count({ where: { entityId: soon.id } })).toBe(1);

    // Later the expiring one passes its date.
    await runDocumentExpiry(day("2027-03-21"));
    expect(await status(soon.id)).toBe("expired");
    expect(await db.auditLog.count({ where: { entityId: soon.id, action: "verification_document.expired" } })).toBe(1);
    // Off branch (production keeps FF_AUTO_DOWNGRADE off): the level is kept past the grace period.
    await withFlag("FF_AUTO_DOWNGRADE", false, async () => {
      await runDocumentExpiry(day("2027-06-30"));
    });
    expect((await db.supplierCompany.findUniqueOrThrow({ where: { id: company.id } })).verificationLevel).toBe("verified");
    // B-21 approved (D-31), flag on by default: 30 days after expiry the level drops to the highest level still
    // satisfied; with every Verified document expired that is Unverified.
    await runDocumentExpiry(day("2027-06-30"));
    expect((await db.supplierCompany.findUniqueOrThrow({ where: { id: company.id } })).verificationLevel).toBe("unverified");
  });

  it("FF_AUTO_DOWNGRADE on: after the 30-day grace period the level drops to the highest level still satisfied", async () => {
    const { company } = await makeSupplierCompany({ verificationLevel: "verified" });
    await db.supplierCompany.update({ where: { id: company.id }, data: { verificationLevel: "verified_exporter" } });
    await approveVerifiedSet(company.id);
    const erc = await makeDoc(company.id, "erc", { expiresAt: day("2028-01-10") });
    await withFlag("FF_AUTO_DOWNGRADE", true, async () => {
      await runDocumentExpiry(day("2028-01-20"));
      expect((await db.document.findUniqueOrThrow({ where: { id: erc.id } })).status).toBe("expired");
      expect((await db.supplierCompany.findUniqueOrThrow({ where: { id: company.id } })).verificationLevel).toBe("verified_exporter");
      const r = await runDocumentExpiry(day("2028-02-15"));
      expect(r.affectedIds).toContain(company.id);
      expect((await db.supplierCompany.findUniqueOrThrow({ where: { id: company.id } })).verificationLevel).toBe("verified");
      const a = await db.auditLog.findFirstOrThrow({ where: { entityId: company.id, action: "supplier_company.level_changed" } });
      expect(a).toMatchObject({ actorRole: "system" });
      expect(a.after).toMatchObject({ verificationLevel: "verified" });
    });
  });
});
