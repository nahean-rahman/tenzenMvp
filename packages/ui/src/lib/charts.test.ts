import { describe, expect, it } from "vitest";
import { barPercent, linePoints, niceMax } from "./charts";

describe("chart scales", () => {
  it("niceMax", () => {
    expect([0, -3, 0.4, 1, 7, 12, 18, 23, 48, 180, 1234].map(niceMax)).toEqual([
      1, 1, 0.5, 1, 10, 20, 20, 25, 50, 200, 2000,
    ]);
  });
  it("barPercent clamps", () => {
    expect(barPercent(5, 10)).toBe(50);
    expect(barPercent(-1, 10)).toBe(0);
    expect(barPercent(20, 10)).toBe(100);
    expect(barPercent(1, 0)).toBe(0);
  });
  it("linePoints skips nulls and scales into the box", () => {
    expect(linePoints([0, 5, 10], 10, 100, 50)).toBe("0,50 50,25 100,0");
    expect(linePoints([0, null, 10], 10, 100, 50)).toBe("0,50 100,0");
    expect(linePoints([4], 8, 100, 50)).toBe("50,25");
    expect(linePoints([], 10, 100, 50)).toBe("");
  });
});
