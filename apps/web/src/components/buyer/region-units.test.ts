import { describe, expect, it } from "vitest";
import { unitsControlShown } from "./region-units";

describe("WF-029 units control (review R-6)", () => {
  it("stays hidden while ME-03 cannot store units, even with FF_UNIT_PREFERENCE on", () => {
    expect(unitsControlShown({})).toBe(false);
    expect(unitsControlShown({ FF_UNIT_PREFERENCE: false })).toBe(false);
    expect(unitsControlShown({ FF_UNIT_PREFERENCE: true })).toBe(false);
  });
});
