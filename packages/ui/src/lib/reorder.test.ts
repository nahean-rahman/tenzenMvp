import { describe, expect, it } from "vitest";
import { describeMove, moveItem } from "./reorder";

describe("moveItem", () => {
  const list = ["a", "b", "c", "d"];
  it("moves forward and backward without mutating", () => {
    expect(moveItem(list, 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(moveItem(list, 3, 0)).toEqual(["d", "a", "b", "c"]);
    expect(list).toEqual(["a", "b", "c", "d"]);
  });
  it("clamps out-of-range indexes and handles no-ops", () => {
    expect(moveItem(list, 1, 99)).toEqual(["a", "c", "d", "b"]);
    expect(moveItem(list, -5, 1)).toEqual(["b", "a", "c", "d"]);
    expect(moveItem(list, 2, 2)).toEqual(list);
    expect(moveItem([], 0, 1)).toEqual([]);
  });
  it("describes the move with a 1-based position", () =>
    expect(describeMove("front.jpg", 1, 5)).toBe("Moved front.jpg to position 2 of 5."));
});
