import { describe, expect, it } from "vitest";
import {
  bestIndices,
  compareCountState,
  deadlineDisplayDate,
  deadlineInstant,
  deadlineState,
  formatMoneyInput,
  lineTotalMinor,
  nextTickMs,
  parseMoneyInput,
  parseQuantityInput,
  sameCurrency,
  sumMinor,
} from "./quoting";

describe("parseMoneyInput", () => {
  it("parses plain, grouped and decimal amounts into bigint minor units", () => {
    expect(parseMoneyInput("1234", "USD")).toEqual({ ok: true, minor: 123400n });
    expect(parseMoneyInput("1,234.5", "USD")).toEqual({ ok: true, minor: 123450n });
    expect(parseMoneyInput(" $1,234.56 ", "USD")).toEqual({ ok: true, minor: 123456n });
    expect(parseMoneyInput("BDT 99.", "BDT")).toEqual({ ok: true, minor: 9900n });
    expect(parseMoneyInput("0.07", "USD")).toEqual({ ok: true, minor: 7n });
  });
  it("never goes through floats (0.1 + 0.2 style drift)", () => {
    expect(parseMoneyInput("1.10", "USD")).toEqual({ ok: true, minor: 110n });
    expect(parseMoneyInput("9007199254740.99", "USD")).toEqual({
      ok: true,
      minor: 900719925474099n,
    });
  });
  it("treats empty input as null and rejects bad input with plain text", () => {
    expect(parseMoneyInput("  ", "USD")).toEqual({ ok: true, minor: null });
    for (const bad of ["-5", "1.234", "12a", "1,23", "1,2345.00", "."]) {
      const r = parseMoneyInput(bad, "USD");
      expect(r.ok, bad).toBe(false);
    }
    expect(parseMoneyInput("1.234", "USD")).toEqual({
      ok: false,
      error: "Use at most 2 decimal places, for example 1.25.",
    });
    expect(parseMoneyInput("99999999999999999", "USD")).toEqual({
      ok: false,
      error: "This amount is too large.",
    });
  });
});

describe("formatMoneyInput", () => {
  it("formats minor units without the symbol (the field shows the ISO code)", () => {
    expect(formatMoneyInput(123450n, "USD")).toBe("1,234.50");
    expect(formatMoneyInput(5n, "BDT")).toBe("0.05");
    expect(formatMoneyInput(null, "USD")).toBe("");
    expect(formatMoneyInput(-250n, "USD")).toBe("-2.50");
  });
  it("round-trips with parseMoneyInput", () => {
    for (const v of [0n, 1n, 99n, 100n, 123456789n]) {
      expect(parseMoneyInput(formatMoneyInput(v, "USD"), "USD")).toEqual({ ok: true, minor: v });
    }
  });
});

describe("parseQuantityInput", () => {
  it("accepts whole numbers with or without grouping", () => {
    expect(parseQuantityInput("20,000")).toEqual({ ok: true, value: 20000 });
    expect(parseQuantityInput("1500")).toEqual({ ok: true, value: 1500 });
    expect(parseQuantityInput("")).toEqual({ ok: true, value: null });
  });
  it("rejects zero, decimals and text", () => {
    expect(parseQuantityInput("0")).toEqual({
      ok: false,
      error: "Enter a quantity of at least 1.",
    });
    expect(parseQuantityInput("1.5").ok).toBe(false);
    expect(parseQuantityInput("ten").ok).toBe(false);
  });
});

describe("lineTotalMinor / sumMinor (BR-QT-08)", () => {
  it("multiplies quantity by unit price exactly", () => {
    expect(lineTotalMinor(20000, 108n)).toBe(2160000n);
    expect(lineTotalMinor(1500, 920)).toBe(1380000n);
    // beyond 2^53 stays exact
    expect(lineTotalMinor(9_000_000, 9_007_199_254n)).toBe(81_064_793_286_000_000n);
  });
  it("is null until both sides are present", () => {
    expect(lineTotalMinor(null, 100n)).toBeNull();
    expect(lineTotalMinor(10, null)).toBeNull();
  });
  it("sums with nulls as zero, null only when everything is null", () => {
    expect(sumMinor([1380000n, 115000n])).toBe(1495000n);
    expect(sumMinor([1380000n, null])).toBe(1380000n);
    expect(sumMinor([null, undefined])).toBeNull();
  });
});

describe("bestIndices (BR-QT-10)", () => {
  it("marks the smallest value", () => {
    expect(bestIndices([108n, 114n, 119n])).toEqual([0]);
    expect(bestIndices([35, 30, 28])).toEqual([2]);
  });
  it("marks every tie for best, and nothing when all values are equal", () => {
    expect(bestIndices([30, 28, 28])).toEqual([1, 2]);
    expect(bestIndices([30, 30])).toEqual([]);
  });
  it("ignores missing values and needs at least two present", () => {
    expect(bestIndices([null, 30, 28])).toEqual([2]);
    expect(bestIndices([null, 30])).toEqual([]);
  });
  it("marks no Lowest price when currencies differ (no conversion)", () => {
    expect(bestIndices([108n, 11400n], ["USD", "BDT"])).toEqual([]);
    expect(bestIndices([108n, 114n], ["USD", "USD"])).toEqual([0]);
    expect(sameCurrency(["USD", "USD", "USD"])).toBe(true);
    expect(sameCurrency(["USD", "BDT"])).toBe(false);
  });
  it("compareCountState enforces 2–4", () => {
    expect([0, 1, 2, 4, 5].map(compareCountState)).toEqual([
      "empty",
      "too-few",
      "ok",
      "ok",
      "too-many",
    ]);
  });
});

describe("deadlines (BR-QT-13)", () => {
  it("a date-only validity ends at 00:00 UTC the next day", () => {
    expect(deadlineInstant("2026-12-12")?.toISOString()).toBe("2026-12-13T00:00:00.000Z");
    expect(deadlineInstant("2026-12-31")?.toISOString()).toBe("2027-01-01T00:00:00.000Z");
    expect(deadlineInstant("2026-12-05T18:00:00Z")?.toISOString()).toBe("2026-12-05T18:00:00.000Z");
    expect(deadlineInstant("nope")).toBeNull();
    expect(deadlineDisplayDate("2026-12-12")).toBe("12 Dec 2026");
  });
  it("is still valid at 23:59 UTC on the date and expired at 00:00 UTC the next day", () => {
    expect(deadlineState("2026-12-12", Date.parse("2026-12-12T23:59:00Z"))).toEqual({
      tone: "urgent",
      remainingMs: 60_000,
      countdown: "1 min left",
    });
    expect(deadlineState("2026-12-12", Date.parse("2026-12-13T00:00:00Z"))?.tone).toBe("expired");
    expect(deadlineState("2026-12-12", Date.parse("2026-12-13T00:00:00Z"))?.countdown).toBe(
      "Expired",
    );
  });
  it("counts days up, hours under a day, minutes under an hour", () => {
    const now = Date.parse("2026-11-30T12:00:00Z");
    expect(deadlineState("2026-12-12", now)?.countdown).toBe("13 days left");
    expect(deadlineState("2026-12-12", now)?.tone).toBe("ok");
    expect(deadlineState("2026-12-02", now)).toMatchObject({
      countdown: "3 days left",
      tone: "soon",
    });
    expect(deadlineState("2026-12-01", now)).toMatchObject({
      countdown: "2 days left",
      tone: "soon",
    });
    expect(deadlineState("2026-11-30", now)).toMatchObject({
      countdown: "12 h left",
      tone: "urgent",
    });
    expect(deadlineState("2026-11-30T12:30:00Z", now)).toMatchObject({ countdown: "30 min left" });
    expect(
      deadlineState("2026-11-30T12:00:00Z", now, { expiredText: "Deadline passed" })?.countdown,
    ).toBe("Deadline passed");
  });
  it("schedules the next tick at most a minute away", () => {
    expect(nextTickMs(0)).toBe(0);
    expect(nextTickMs(90_000)).toBe(30_000);
    expect(nextTickMs(5 * 86_400_000)).toBe(60_000);
    expect(nextTickMs(500)).toBe(1000);
  });
});
