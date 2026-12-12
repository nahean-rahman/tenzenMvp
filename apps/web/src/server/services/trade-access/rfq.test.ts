// trade-access/rfq.ts (ADR-009 item 1): RFQ_VISIBLE / RFQ_QUOTABLE as the services call them. The shared rule matrix
// lives in packages/shared/src/permissions.test.ts; this file pins the guards the module adds (draft, held, deleted),
// the "quoted" and "invited" facts, and that the SQL builders encode the same branches. The builders are checked
// against the real database in tests/api/trade-access-rfq.api.test.ts.
import { describe, expect, it } from "vitest";
import {
  buyerOwnsRfq,
  buyerRfqWhere,
  rfqQuotableBy,
  rfqVisibleTo,
  rfqVisibleWhere,
  suppliersSeeingRfqWhere,
  type RfqAccessRow,
  type RfqSupplier,
} from "./rfq";

const now = new Date("2026-12-01T12:00:00Z");
const future = new Date("2026-12-20T00:00:00Z");
const rfq = (over: Partial<RfqAccessRow> = {}): RfqAccessRow => ({
  id: "r1",
  buyerCompanyId: "b1",
  status: "published",
  visibility: "all_verified",
  deadline: future,
  heldAt: null,
  deletedAt: null,
  ...over,
});
const sup = (verificationLevel: RfqSupplier["verificationLevel"], status: RfqSupplier["status"] = "active"): RfqSupplier => ({
  id: "s1",
  status,
  verificationLevel,
});
const none = { invited: false, quoted: false };

describe("RFQ_VISIBLE (trade-access/rfq)", () => {
  it("all_verified: any active supplier sees it; Unverified read-only (BR-VER-13)", () => {
    expect(rfqVisibleTo(rfq(), sup("unverified"), none)).toBe(true);
    expect(rfqQuotableBy(rfq(), sup("unverified"), none, now)).toBe(false);
    expect(rfqQuotableBy(rfq(), sup("verified"), none, now)).toBe(true);
    expect(rfqVisibleTo(rfq(), sup("verified", "suspended"), none)).toBe(false);
  });

  it("B-81: a pending company that finished registration sees all_verified read-only; one still registering does not", () => {
    const done: RfqSupplier = { ...sup("unverified", "pending"), onboarded: true };
    const registering: RfqSupplier = { ...sup("unverified", "pending"), onboarded: false };
    expect(rfqVisibleTo(rfq(), done, none)).toBe(true);
    expect(rfqQuotableBy(rfq(), done, none, now)).toBe(false);
    expect(rfqVisibleTo(rfq(), registering, none)).toBe(false);
    expect(rfqVisibleTo(rfq({ visibility: "invited" }), registering, { invited: true, quoted: false })).toBe(true);
    expect(rfqVisibleTo(rfq({ visibility: "exporters_only" }), done, none)).toBe(false);
    // A suspended company never sees all_verified, onboarded or not.
    expect(rfqVisibleTo(rfq(), { ...sup("verified", "suspended"), onboarded: true }, none)).toBe(false);
  });

  it("exporters_only: Verified neither sees nor quotes; Verified Exporter / Audited do", () => {
    const r = rfq({ visibility: "exporters_only" });
    expect(rfqVisibleTo(r, sup("verified"), none)).toBe(false);
    expect(rfqQuotableBy(r, sup("verified"), none, now)).toBe(false);
    expect(rfqQuotableBy(r, sup("verified_exporter"), none, now)).toBe(true);
    expect(rfqQuotableBy(r, sup("audited"), none, now)).toBe(true);
  });

  it("invited: only invited suppliers (BR-RFQ-03)", () => {
    const r = rfq({ visibility: "invited" });
    expect(rfqVisibleTo(r, sup("audited"), none)).toBe(false);
    expect(rfqVisibleTo(r, sup("verified"), { invited: true, quoted: false })).toBe(true);
    expect(rfqQuotableBy(r, sup("unverified"), { invited: true, quoted: false }, now)).toBe(false);
  });

  it("a draft RFQ is never visible, even with a (stray) quote fact", () => {
    expect(rfqVisibleTo(rfq({ status: "draft" }), sup("audited"), { invited: true, quoted: true })).toBe(false);
  });

  it("a held or deleted RFQ is never visible to suppliers (ADR-008 §8)", () => {
    expect(rfqVisibleTo(rfq({ heldAt: now }), sup("audited"), { invited: true, quoted: true })).toBe(false);
    expect(rfqVisibleTo(rfq({ deletedAt: now }), sup("audited"), { invited: true, quoted: true })).toBe(false);
  });

  it("closed RFQs: visible only to suppliers that quoted, never quotable", () => {
    for (const status of ["awarded", "closed", "expired", "cancelled", "removed"]) {
      expect(rfqVisibleTo(rfq({ status }), sup("verified"), none), status).toBe(false);
      expect(rfqVisibleTo(rfq({ status }), sup("verified"), { invited: false, quoted: true }), status).toBe(true);
      expect(rfqQuotableBy(rfq({ status }), sup("verified"), { invited: false, quoted: true }, now), status).toBe(false);
    }
  });

  it("the deadline is exclusive", () => {
    expect(rfqQuotableBy(rfq({ deadline: now }), sup("verified"), none, now)).toBe(false);
    expect(rfqQuotableBy(rfq({ deadline: new Date(now.getTime() + 1) }), sup("verified"), none, now)).toBe(true);
    expect(rfqQuotableBy(rfq({ deadline: null }), sup("verified"), none, now)).toBe(false);
  });
});

describe("RFQ_VISIBLE SQL builders", () => {
  it("rfqVisibleWhere never matches drafts, held or deleted RFQs and offers only the supplier's branches", () => {
    type Branches = { AND: [{ OR: { visibility?: string }[] }] };
    const vis = (w: unknown) => (w as Branches).AND[0].OR.map((b) => b.visibility).sort();
    const w = rfqVisibleWhere(sup("verified"));
    expect(w.deletedAt).toBeNull();
    expect(w.heldAt).toBeNull();
    expect(w.status).toEqual({ not: "draft" });
    expect(vis(w)).toEqual(["all_verified", "invited"]);
    expect(vis(rfqVisibleWhere(sup("verified_exporter", "suspended")))).toEqual(["exporters_only", "invited"]);
    // B-81: pending + registration finished gets the all_verified branch; still registering only invites.
    expect(vis(rfqVisibleWhere({ ...sup("unverified", "pending"), onboarded: true }))).toEqual(["all_verified", "invited"]);
    expect(vis(rfqVisibleWhere({ ...sup("unverified", "pending"), onboarded: false }))).toEqual(["invited"]);
  });

  it("suppliersSeeingRfqWhere matches nobody for a draft, held or deleted RFQ", () => {
    for (const r of [rfq({ status: "draft" }), rfq({ heldAt: now }), rfq({ deletedAt: now })]) {
      expect(suppliersSeeingRfqWhere(r)).toEqual({ id: { in: [] } });
    }
    // all_verified notices (rfq.matching) go to active companies only: B-81 pending readers are not in the audience.
    expect(suppliersSeeingRfqWhere(rfq())).toEqual({ deletedAt: null, AND: [{ status: "active" }] });
  });
});

describe("rfqQuoteLock explains RFQ_QUOTABLE", () => {
  it("is null exactly when rfqQuotableBy holds, with the BR-VER-13 reasons", async () => {
    const { rfqQuoteLock } = await import("./rfq");
    const levels = ["unverified", "verified", "verified_exporter", "audited"] as const;
    const statuses = ["active", "pending", "suspended"] as const;
    const rfqs = [
      rfq(),
      rfq({ visibility: "exporters_only" }),
      rfq({ visibility: "invited" }),
      rfq({ status: "awarded" }),
      rfq({ deadline: now }),
    ];
    for (const r of rfqs)
      for (const l of levels)
        for (const s of statuses)
          for (const facts of [none, { invited: true, quoted: true }])
            for (const onboarded of [undefined, true, false]) {
              const sp: RfqSupplier = { ...sup(l, s), ...(onboarded === undefined ? {} : { onboarded }) };
              const lock = rfqQuoteLock(r, sp, facts, now);
              expect(lock === null, `${r.status}/${r.visibility}/${l}/${s}/${onboarded}`).toBe(rfqQuotableBy(r, sp, facts, now));
            }
    // B-81: a pending company is locked as not verified, whatever its stored level.
    expect(rfqQuoteLock(rfq(), { ...sup("verified", "pending"), onboarded: true }, none, now)).toBe("supplier_not_verified");
    expect(rfqQuoteLock(rfq(), sup("unverified"), none, now)).toBe("supplier_not_verified");
    expect(rfqQuoteLock(rfq({ visibility: "exporters_only" }), sup("verified"), none, now)).toBe("rfq_not_open");
    expect(rfqQuoteLock(rfq({ visibility: "invited" }), sup("verified", "suspended"), { invited: true, quoted: false }, now)).toBe(
      "supplier_suspended",
    );
    expect(rfqQuoteLock(rfq({ deadline: now }), sup("verified"), none, now)).toBe("deadline_passed");
    expect(rfqQuoteLock(rfq({ status: "awarded" }), sup("verified"), { invited: false, quoted: true }, now)).toBe("rfq_not_open");
  });
});

describe("buyer arm (reviewer M3 R-1): one filter and one row check", () => {
  it("buyerRfqWhere is the own company's non-deleted RFQs in any status (held included)", () => {
    expect(buyerRfqWhere("b1")).toEqual({ buyerCompanyId: "b1", deletedAt: null });
  });
  it("buyerOwnsRfq matches buyerRfqWhere row by row", () => {
    expect(buyerOwnsRfq(rfq(), "b1")).toBe(true);
    expect(buyerOwnsRfq(rfq({ status: "draft", heldAt: now }), "b1")).toBe(true);
    expect(buyerOwnsRfq(rfq(), "b2")).toBe(false);
    expect(buyerOwnsRfq(rfq({ deletedAt: now }), "b1")).toBe(false);
  });
});
