// trade-access/rfq.ts against the real database: the SQL builders (rfqVisibleWhere for supplier lists,
// suppliersSeeingRfqWhere for BR-NOT-03 `rfq.matching` recipients) select exactly the rows the pure RFQ_VISIBLE
// predicate (rfqVisibleTo, i.e. isRfqVisible + draft / held / deleted guards) accepts, over a matrix of RFQ
// statuses × visibilities × supplier levels / statuses × invite / quote facts. Fixtures are unique per run.
import { randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  loadRfqSupplier,
  loadRfqSupplierFacts,
  rfqAccessSelect,
  rfqVisibleTo,
  rfqVisibleWhere,
  suppliersSeeingRfqWhere,
  type RfqSupplier,
} from "../../apps/web/src/server/services/trade-access";
import { createUser, db, uniqueEmail } from "./_helpers";
import { makeBuyerCompany } from "./_buyer";

afterAll(async () => db.$disconnect());

const token = () => Array.from({ length: 16 }, () => String.fromCharCode(97 + randomInt(26))).join("");
const RUN = token();
const STATUSES = ["draft", "published", "quotes_received", "shortlisted", "awarded", "closed", "expired", "cancelled", "removed"] as const;
const VIS = ["all_verified", "exporters_only", "invited"] as const;
const SUPPLIERS = [
  ["unverified", "active"],
  ["verified", "active"],
  ["verified", "suspended"],
  ["verified", "pending"],
  ["verified_exporter", "active"],
  ["audited", "suspended"],
] as const;

const rfqIds: string[] = [];
const supplierIds: string[] = [];

beforeAll(async () => {
  const buyer = await makeBuyerCompany(RUN);
  const user = await createUser({ email: uniqueEmail(`ta-rfq-${RUN.slice(0, 6)}`) });
  for (const [level, status] of SUPPLIERS) {
    const s = await db.supplierCompany.create({
      data: {
        id: randomUUID(),
        legalName: `TA ${RUN} ${level} ${status} Ltd (fictional)`,
        slug: `ta-${token()}`,
        companyType: "manufacturer",
        status,
        verificationLevel: level,
      },
    });
    supplierIds.push(s.id);
  }
  let n = 0;
  for (const status of STATUSES)
    for (const visibility of VIS)
      for (const held of [false, true]) {
        const r = await db.rfq.create({
          data: {
            id: randomUUID(),
            buyerCompanyId: buyer.id,
            createdById: user.id,
            title: `TA ${RUN} ${status} ${visibility}`,
            description: "x",
            quantity: 1,
            unit: "pcs",
            deadline: new Date(Date.now() + 86_400_000),
            status,
            visibility,
            heldAt: held ? new Date() : null,
            deletedAt: n % 17 === 5 ? new Date() : null,
          },
        });
        rfqIds.push(r.id);
        // Invite every other supplier on every other RFQ; supplier k quotes (non-draft) on some, drafts on others.
        for (const [k, sid] of supplierIds.entries()) {
          if ((n + k) % 2 === 0) await db.rfqInvite.create({ data: { id: randomUUID(), rfqId: r.id, supplierId: sid } });
          if (status !== "draft" && (n + k) % 3 === 0) {
            await db.quotation.create({
              data: {
                id: randomUUID(),
                supplierId: sid,
                buyerCompanyId: buyer.id,
                rfqId: r.id,
                status: (n + k) % 2 === 0 ? "draft" : "withdrawn",
                withdrawReason: (n + k) % 2 === 0 ? null : "Fixture",
                quantity: 1,
                unit: "pcs",
                unitPriceMinor: 1n,
                totalMinor: 1n,
              },
            });
          }
        }
        n++;
      }
});

describe("RFQ_VISIBLE SQL builders match the predicate", () => {
  it("rfqVisibleWhere(supplier) = { rfq | rfqVisibleTo(rfq, supplier, facts) }", async () => {
    for (const sid of supplierIds) {
      const supplier = (await loadRfqSupplier(db, sid)) as RfqSupplier;
      const viaSql = await db.rfq.findMany({ where: { AND: [{ id: { in: rfqIds } }, rfqVisibleWhere(supplier)] }, select: { id: true } });
      const expected: string[] = [];
      for (const id of rfqIds) {
        const rfq = await db.rfq.findUniqueOrThrow({ where: { id }, select: rfqAccessSelect });
        if (rfqVisibleTo(rfq, supplier, await loadRfqSupplierFacts(db, id, sid))) expected.push(id);
      }
      expect(viaSql.map((r) => r.id).sort(), `${supplier.verificationLevel}/${supplier.status}`).toEqual(expected.sort());
    }
  });

  it("suppliersSeeingRfqWhere(rfq) = { supplier | rfqVisibleTo(rfq, supplier, facts) }", async () => {
    for (const id of rfqIds) {
      const rfq = await db.rfq.findUniqueOrThrow({ where: { id }, select: rfqAccessSelect });
      const viaSql = await db.supplierCompany.findMany({
        where: { AND: [{ id: { in: supplierIds } }, suppliersSeeingRfqWhere(rfq)] },
        select: { id: true },
      });
      const expected: string[] = [];
      for (const sid of supplierIds) {
        const supplier = (await loadRfqSupplier(db, sid)) as RfqSupplier;
        if (rfqVisibleTo(rfq, supplier, await loadRfqSupplierFacts(db, id, sid))) expected.push(sid);
      }
      expect(viaSql.map((s) => s.id).sort(), `${rfq.status}/${rfq.visibility}`).toEqual(expected.sort());
    }
  });
});
