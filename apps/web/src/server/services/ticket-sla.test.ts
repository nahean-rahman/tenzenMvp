// BR-TKT-02 SLA due times on the B-30 business calendar (Sun–Thu 09:00–18:00 Asia/Dhaka = 03:00–12:00 UTC).
import { describe, expect, it } from "vitest";
import { addBusinessHours, slaDueDates } from "./ticket-sla";

const at = (iso: string) => new Date(iso);

describe("addBusinessHours (B-30 calendar)", () => {
  it("counts inside one working day", () => {
    // Monday 30 Nov 2026, 10:00 Dhaka (04:00 UTC) + 3 h → 13:00 Dhaka.
    expect(addBusinessHours(at("2026-11-30T04:00:00Z"), 3).toISOString()).toBe("2026-11-30T07:00:00.000Z");
  });

  it("carries the remainder into the next working day", () => {
    // Monday 17:00 Dhaka (11:00 UTC) + 2 h → 1 h on Monday, 1 h on Tuesday from 09:00 → Tuesday 10:00 Dhaka.
    expect(addBusinessHours(at("2026-11-30T11:00:00Z"), 2).toISOString()).toBe("2026-12-01T04:00:00.000Z");
  });

  it("skips Friday and Saturday", () => {
    // Thursday 3 Dec 2026, 17:00 Dhaka + 2 h → Sunday 6 Dec 10:00 Dhaka.
    expect(addBusinessHours(at("2026-12-03T11:00:00Z"), 2).toISOString()).toBe("2026-12-06T04:00:00.000Z");
  });

  it("starts at opening time when created outside working hours", () => {
    // Saturday 5 Dec 2026, 22:00 Dhaka + 1 h → Sunday 6 Dec 10:00 Dhaka.
    expect(addBusinessHours(at("2026-12-05T16:00:00Z"), 1).toISOString()).toBe("2026-12-06T04:00:00.000Z");
    // Monday 07:00 Dhaka (before opening) + 9 h → Monday 18:00 Dhaka exactly.
    expect(addBusinessHours(at("2026-11-30T01:00:00Z"), 9).toISOString()).toBe("2026-11-30T12:00:00.000Z");
  });
});

describe("slaDueDates (BR-TKT-02)", () => {
  it("Medium: first response 8 wall-clock hours, resolution 3 business days (27 working hours)", () => {
    // Monday 30 Nov 2026 10:00 Dhaka.
    const d = slaDueDates("medium", at("2026-11-30T04:00:00Z"));
    expect(d.firstResponseDue.toISOString()).toBe("2026-11-30T12:00:00.000Z");
    // Mon 8 h left + Tue 9 + Wed 9 = 26 h, 1 h on Thursday → Thursday 3 Dec 10:00 Dhaka.
    expect(d.resolutionDue.toISOString()).toBe("2026-12-03T04:00:00.000Z");
  });

  it("Low: resolution 5 business days across a weekend", () => {
    // Wednesday 2 Dec 2026 09:00 Dhaka → 45 working hours: Wed, Thu, Sun, Mon, Tue → Tuesday 8 Dec 18:00 Dhaka.
    const d = slaDueDates("low", at("2026-12-02T03:00:00Z"));
    expect(d.firstResponseDue.toISOString()).toBe("2026-12-03T03:00:00.000Z");
    expect(d.resolutionDue.toISOString()).toBe("2026-12-08T12:00:00.000Z");
  });

  it("Urgent and High run on the wall clock", () => {
    const from = at("2026-12-04T10:00:00Z"); // a Friday
    expect(slaDueDates("urgent", from)).toEqual({ firstResponseDue: at("2026-12-04T11:00:00Z"), resolutionDue: at("2026-12-04T18:00:00Z") });
    expect(slaDueDates("high", from)).toEqual({ firstResponseDue: at("2026-12-04T14:00:00Z"), resolutionDue: at("2026-12-05T10:00:00Z") });
  });
});
