// BR-ACC-16 (B-64 (a), FF_UNIT_PREFERENCE) display conversion: only values stored with a convertible unit convert.
import { describe, expect, it } from "vitest";
import {
  displayQuantity,
  displayUnitFor,
  displayUnitPrice,
  isConvertibleUnit,
  roundForDisplay,
} from "./units";

describe("displayUnitFor", () => {
  it("maps metric units to imperial and back; same system, counted and unknown units do not convert", () => {
    expect(displayUnitFor("kg", "imperial")?.key).toBe("lb");
    expect(displayUnitFor("metric ton", "imperial")?.key).toBe("lb");
    expect(displayUnitFor("m", "imperial")?.key).toBe("yard");
    expect(displayUnitFor("metre", "imperial")?.key).toBe("yard");
    expect(displayUnitFor("sqm", "imperial")?.key).toBe("sq ft");
    expect(displayUnitFor("Litre", "imperial")?.key).toBe("gal");
    expect(displayUnitFor("yard", "metric")?.key).toBe("m");
    expect(displayUnitFor("LBS", "metric")?.key).toBe("kg");
    expect(displayUnitFor("kg", "metric")).toBeNull();
    expect(displayUnitFor("yard", "imperial")).toBeNull();
    for (const u of ["pc", "pair", "set", "dozen", "roll", "carton", "bag", "GSM", "%", "", null, undefined]) {
      expect(displayUnitFor(u, "imperial"), String(u)).toBeNull();
      expect(isConvertibleUnit(u), String(u)).toBe(false);
    }
  });

  it("no preference (guest or flag off) never converts", () => {
    expect(displayUnitFor("kg", null)).toBeNull();
    expect(displayQuantity(500, "kg", null, "kg")).toEqual({ value: 500, unit: "kg", converted: false });
    expect(displayUnitPrice(250, "kg", undefined)).toBeNull();
  });
});

describe("roundForDisplay", () => {
  it("whole numbers from 100, one decimal from 10, two below", () => {
    expect(roundForDisplay(1102.311)).toBe(1102);
    expect(roundForDisplay(54.68)).toBe(54.7);
    expect(roundForDisplay(1.0936)).toBe(1.09);
    expect(roundForDisplay(0.004)).toBe(0);
    expect(roundForDisplay(-12.34)).toBe(-12.3);
  });
});

describe("displayQuantity", () => {
  it("converts with exact factors and display rounding", () => {
    expect(displayQuantity(500, "kg", "imperial", "kg")).toEqual({ value: 1102, unit: { one: "lb", other: "lb" }, converted: true });
    expect(displayQuantity(1, "metric ton", "imperial", "x").value).toBe(2205); // 2,204.62 lb
    expect(displayQuantity(100, "m", "imperial", "x")).toMatchObject({ value: 109, unit: { one: "Yard", other: "Yards" } }); // 109.36
    expect(displayQuantity(10, "yard", "metric", "x")).toMatchObject({ value: 9.14, unit: { one: "Metre", other: "Metres" } });
    expect(displayQuantity(1, "lb", "metric", "x").value).toBe(0.45);
    expect(displayQuantity(5, "sqm", "imperial", "x").value).toBe(53.8); // 53.82 sq ft
    expect(displayQuantity(200, "g", "imperial", "x").value).toBe(7.05); // 7.05 oz
  });

  it("counted units keep the stored value and the caller's label", () => {
    const label = { one: "Piece", other: "Pieces" };
    expect(displayQuantity(300, "pc", "imperial", label)).toEqual({ value: 300, unit: label, converted: false });
  });
});

describe("displayUnitPrice", () => {
  it("re-expresses a price per stored unit per the display unit, rounded to minor units", () => {
    // $2.50 / kg = $1.13 / lb (250 × 0.45359237 = 113.4)
    expect(displayUnitPrice(250, "kg", "imperial")).toEqual({ minor: 113, unit: { one: "lb", other: "lb" } });
    // $3.00 / yard = $3.28 / metre (300 / 0.9144 = 328.08)
    expect(displayUnitPrice(300, "yard", "metric")).toMatchObject({ minor: 328 });
    expect(displayUnitPrice(BigInt(1000), "m", "imperial")).toMatchObject({ minor: 914 });
  });

  it("a positive price never rounds to 0; 0 stays 0; counted units return null", () => {
    expect(displayUnitPrice(1, "g", "imperial")).toMatchObject({ minor: 28 });
    expect(displayUnitPrice(1, "lb", "metric")?.minor).toBe(2);
    expect(displayUnitPrice(1, "oz", "metric")?.minor).toBe(1); // 0.035 → 1, never 0
    expect(displayUnitPrice(0, "kg", "imperial")?.minor).toBe(0);
    expect(displayUnitPrice(250, "pc", "imperial")).toBeNull();
  });
});
