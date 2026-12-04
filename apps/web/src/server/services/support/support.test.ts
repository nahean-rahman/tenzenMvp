// Unit tests for the pure support helpers (T5-11): due-time re-derivation on a priority change (BR-TKT-02, B-30
// calendar), the `sla_asc` sort key (BR-TKT-03 urgency), the Dhaka day start and the escalation scope per staff role.
import { describe, expect, it } from "vitest";
import type { Principal, StaffRole } from "@tenzen/shared";
import { slaDueDates } from "../ticket-sla";
import { businessMsBetween } from "../ticket-state";
import { callerTeams, dhakaDayStart, rederivedDueDates, seesAllEscalations } from "./common";
import { escalationScope } from "./escalations";
import { slaSortKey } from "./sla-sql";

const HOUR = 3_600_000;
// Sunday 22 Nov 2026 10:00 Asia/Dhaka (04:00 UTC): a working day.
const CREATED = new Date("2026-11-22T04:00:00.000Z");

describe("rederivedDueDates", () => {
  it("without a pause equals the BR-TKT-02 dues of the new priority from creation", () => {
    for (const to of ["low", "medium", "high", "urgent"] as const) {
      expect(rederivedDueDates({ priority: "medium", createdAt: CREATED, resolutionDue: slaDueDates("medium", CREATED).resolutionDue, slaPausedMs: 0n }, to)).toEqual(
        slaDueDates(to, CREATED),
      );
    }
  });

  it("hour targets add the wall-clock pause; business-day targets keep the working time already pushed", () => {
    const pushed = new Date(slaDueDates("medium", CREATED).resolutionDue.getTime() + 2 * HOUR); // 2 working hours pushed (inside a working day)
    const fromMedium = { priority: "medium" as const, createdAt: CREATED, resolutionDue: pushed, slaPausedMs: BigInt(5 * HOUR) };
    expect(rederivedDueDates(fromMedium, "urgent").resolutionDue.getTime()).toBe(slaDueDates("urgent", CREATED).resolutionDue.getTime() + 5 * HOUR);
    const low = rederivedDueDates(fromMedium, "low");
    expect(businessMsBetween(slaDueDates("low", CREATED).resolutionDue, low.resolutionDue)).toBe(businessMsBetween(slaDueDates("medium", CREATED).resolutionDue, pushed));
    // From an hour target to a business-day one the wall-clock pause is counted as working time.
    const fromHigh = { priority: "high" as const, createdAt: CREATED, resolutionDue: null, slaPausedMs: BigInt(HOUR) };
    expect(businessMsBetween(slaDueDates("medium", CREATED).resolutionDue, rederivedDueDates(fromHigh, "medium").resolutionDue)).toBe(HOUR);
    // The first-response due time is never paused.
    expect(rederivedDueDates(fromMedium, "high").firstResponseDue).toEqual(slaDueDates("high", CREATED).firstResponseDue);
  });
});

describe("slaSortKey", () => {
  const base = { firstResponseDue: null, firstRespondedAt: null, resolutionDue: null, slaPausedAt: null };
  it("running clocks first by judged due time, then paused by time left, then stopped", () => {
    const a = slaSortKey({ ...base, status: "open", firstResponseDue: new Date(2000), resolutionDue: new Date(9000) });
    const b = slaSortKey({ ...base, status: "assigned", firstRespondedAt: new Date(1), firstResponseDue: new Date(1000), resolutionDue: new Date(3000) });
    const p = slaSortKey({ ...base, status: "pending", resolutionDue: new Date(5000), slaPausedAt: new Date(4000), firstRespondedAt: new Date(1) });
    const s = slaSortKey({ ...base, status: "closed", resolutionDue: new Date(1) });
    const sorted = [s, p, b, a].sort((x, y) => x[0] - y[0] || x[1] - y[1]);
    expect(sorted).toEqual([a, b, p, s]);
    expect(p).toEqual([1, 1000]);
  });
});

describe("dhakaDayStart", () => {
  it("is 00:00 Asia/Dhaka (18:00 UTC the day before)", () => {
    expect(dhakaDayStart(new Date("2026-11-24T17:59:59.000Z")).toISOString()).toBe("2026-11-23T18:00:00.000Z");
    expect(dhakaDayStart(new Date("2026-11-24T18:00:00.000Z")).toISOString()).toBe("2026-11-24T18:00:00.000Z");
  });
});

describe("escalation scope (TKT-15)", () => {
  const p = (...staffRoles: StaffRole[]): Pick<Principal, "staffRoles"> & { principal: Pick<Principal, "staffRoles"> } => ({ staffRoles, principal: { staffRoles } });
  it("Super Admin and Support see all; team roles their own team; a moderator none", () => {
    expect(seesAllEscalations(p("support"))).toBe(true);
    expect(seesAllEscalations(p("super_admin"))).toBe(true);
    expect(callerTeams(p("finance", "disputes")).sort()).toEqual(["disputes", "finance"]);
    expect(escalationScope({ principal: { staffRoles: ["operations"] } as unknown as Principal })).toEqual({ targetTeam: { in: ["operations"] } });
    expect(escalationScope({ principal: { staffRoles: ["moderator"] } as unknown as Principal })).toBeNull();
    expect(escalationScope({ principal: { staffRoles: ["support"] } as unknown as Principal })).toEqual({});
  });
});
