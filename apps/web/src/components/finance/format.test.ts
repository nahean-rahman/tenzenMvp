import { describe, expect, it } from "vitest";
import {
  auditActionLabel,
  bankText,
  clearRefusalText,
  dateText,
  defaultRange,
  fxRateError,
  monthLabel,
  moneyText,
  paymentActions,
  periodText,
  rangeError,
  selectedTotal,
  settlementCandidates,
  settlementRowActions,
  totalsText,
} from "./format";

const pay = (over: Partial<Parameters<typeof paymentActions>[0]> = {}) => ({
  status: "pending_clearance",
  receiptRecorded: true,
  clearance: { eligible: true },
  hold: null,
  ...over,
});

describe("finance format helpers (T5-15)", () => {
  it("formats dates as 24 Nov 2026 and periods", () => {
    expect(dateText("2026-11-24")).toBe("24 Nov 2026");
    expect(dateText("2026-11-24T10:00:00Z")).toBe("24 Nov 2026");
    expect(dateText(null)).toBe("—");
    expect(dateText("nope")).toBe("—");
    expect(periodText("2026-11-01", "2026-11-30")).toBe("1 Nov 2026 – 30 Nov 2026");
    expect(periodText("2026-11-24", "2026-11-24")).toBe("24 Nov 2026");
    expect(monthLabel("2026-11")).toBe("Nov 2026");
    expect(monthLabel("2026-06", true)).toBe("Jun");
  });

  it("formats money from minor units, masked as Hidden, absent as a dash", () => {
    expect(moneyText({ amountMinor: 5420000, currency: "USD" })).toContain("54,200.00");
    expect(moneyText({ amountMinor: 1, currency: "USD" }, true)).toBe("Hidden");
    expect(moneyText(null)).toBe("—");
    expect(totalsText([], false)).toBe("—");
    expect(totalsText(null, true)).toBe("Hidden");
    expect(
      totalsText([
        { amountMinor: 100, currency: "USD" },
        { amountMinor: 200, currency: "BDT" },
      ]),
    ).toContain(" · ");
  });

  it("validates export ranges like the API (from ≤ to, ≤ 366 days)", () => {
    expect(rangeError("", "2026-11-01")).toMatch(/both/);
    expect(rangeError("2026-11-02", "2026-11-01")).toMatch(/on or before/);
    expect(rangeError("2025-01-01", "2026-11-01")).toMatch(/366/);
    expect(rangeError("2026-01-01", "2026-12-31")).toBeNull();
    const r = defaultRange(Date.parse("2026-11-30T12:00:00Z"));
    expect(r).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(rangeError(r.from, r.to)).toBeNull();
  });

  it("validates the FX rate (positive decimal, at most 8 decimals)", () => {
    expect(fxRateError("121.40")).toBeNull();
    expect(fxRateError(" ")).toMatch(/Enter/);
    expect(fxRateError("0")).toMatch(/greater than 0/);
    expect(fxRateError("1.123456789")).toMatch(/8 decimal/);
    expect(fxRateError("-1")).toMatch(/number/);
  });

  it("offers payment actions by status, eligibility, hold source and key", () => {
    expect(paymentActions(pay(), true)).toEqual({
      recordReceipt: false,
      clear: true,
      hold: true,
      release: false,
    });
    expect(paymentActions(pay({ clearance: { eligible: false } }), true).clear).toBe(false);
    expect(paymentActions(pay({ receiptRecorded: false }), true).recordReceipt).toBe(true);
    expect(paymentActions(pay({ status: "awaiting" }), true).recordReceipt).toBe(true);
    expect(
      paymentActions(pay({ status: "on_hold", hold: { source: "finance" } }), true).release,
    ).toBe(true);
    // A dispute hold is released only by the dispute flow (ADR-011 item 3).
    expect(
      paymentActions(pay({ status: "on_hold", hold: { source: "dispute" } }), true).release,
    ).toBe(false);
    expect(Object.values(paymentActions(pay(), false)).some(Boolean)).toBe(false);
  });

  it("does not offer Approve again to the first approver of a two-person settlement", () => {
    const s = { status: "scheduled", requiresSecondApproval: true, firstApprovedBy: { id: "u1" } };
    expect(settlementRowActions(s, true, "u1").approve).toBe(false);
    expect(settlementRowActions(s, true, "u2").approve).toBe(true);
    expect(settlementRowActions({ ...s, firstApprovedBy: null }, true, "u1").approve).toBe(true);
    // B-106 (approved D-31): a second approval only from a Finance user; a first approval from anyone with the key.
    expect(settlementRowActions(s, true, "u2", false).approve).toBe(false);
    expect(settlementRowActions({ ...s, firstApprovedBy: null }, true, "u2", false).approve).toBe(true);
    expect(settlementRowActions({ ...s, status: "processing" }, true, "u1")).toMatchObject({
      markPaid: true,
      markFailed: true,
      retry: false,
    });
    expect(settlementRowActions({ ...s, status: "failed" }, true, "u1").retry).toBe(true);
    expect(Object.values(settlementRowActions(s, false, "u2")).some(Boolean)).toBe(false);
  });

  it("groups cleared, unsettled payments per supplier and currency (CTO D5)", () => {
    const p = (id: string, sup: string, currency: string, amount: number | null, extra = {}) => ({
      id,
      status: "cleared",
      settlement: null,
      amount: amount === null ? null : { amountMinor: amount, currency },
      order: { id: `ORD-${id}`, supplier: { id: sup, name: sup === "SUP-1" ? "Beta" : "Alpha" } },
      ...extra,
    });
    const groups = settlementCandidates([
      p("1", "SUP-1", "USD", 100),
      p("2", "SUP-1", "USD", 250),
      p("3", "SUP-1", "BDT", 999),
      p("4", "SUP-2", "USD", 10),
      p("5", "SUP-2", "USD", 10, { settlement: { id: "STL-1" } }),
      p("6", "SUP-2", "USD", 10, { status: "settled" }),
    ]);
    expect(groups.map((g) => g.key)).toEqual(["SUP-2|USD", "SUP-1|BDT", "SUP-1|USD"]);
    expect(groups[2]!.totalMinor).toBe(350);
    expect(selectedTotal(groups[2]!.payments, new Set(["1"]))).toBe(100);
    const masked = settlementCandidates([p("7", "SUP-3", "USD", null)]);
    expect(selectedTotal(masked[0]!.payments, new Set(["7"]))).toBeNull();
  });

  it("explains refusals and labels audit actions in words", () => {
    expect(clearRefusalText("dispute")).toMatch(/open dispute/);
    expect(clearRefusalText("not_yet")).toMatch(/3 days/);
    expect(clearRefusalText("other")).toBeNull();
    expect(auditActionLabel("settlement.first_approved")).toBe("First approval recorded");
    expect(auditActionLabel("payment.something_new")).toBe("Payment something new");
    expect(bankText("4417")).toBe("•••• 4417");
    expect(bankText(null)).toBe("Not on file");
  });
});
