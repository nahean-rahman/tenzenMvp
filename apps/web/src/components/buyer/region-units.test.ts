import { describe, expect, it } from "vitest";
import { UNITS_STORABLE, unitsControlShown } from "./region-units";

describe("WF-029 units control (BR-ACC-16, B-64, review R-6)", () => {
  it("ME-03 can store units, so the control follows FF_UNIT_PREFERENCE: hidden while it is off or absent", () => {
    expect(UNITS_STORABLE).toBe(true);
    expect(unitsControlShown({})).toBe(false);
    expect(unitsControlShown({ FF_UNIT_PREFERENCE: false })).toBe(false);
  });

  it("shown with FF_UNIT_PREFERENCE on", () => {
    expect(unitsControlShown({ FF_UNIT_PREFERENCE: true })).toBe(true);
  });
});
