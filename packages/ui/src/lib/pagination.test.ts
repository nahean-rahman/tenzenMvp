import { describe, expect, it } from "vitest";
import { pageWindow } from "./pagination";
import { nextSort, sortRows } from "./sort";

describe("pageWindow", () => {
  it("shows all pages when few", () => expect(pageWindow(2, 5)).toEqual([1, 2, 3, 4, 5]));
  it("adds ellipses around the window", () =>
    expect(pageWindow(6, 12)).toEqual([1, "gap", 5, 6, 7, "gap", 12]));
  it("collapses near the start and end", () => {
    expect(pageWindow(1, 12)).toEqual([1, 2, "gap", 12]);
    expect(pageWindow(12, 12)).toEqual([1, "gap", 11, 12]);
  });
});

describe("sort", () => {
  const rows = [
    { n: "b", v: 2 },
    { n: "a", v: null },
    { n: "c", v: 10 },
  ];
  it("sorts numerically with nulls last in both directions", () => {
    expect(sortRows(rows, { columnId: "v", direction: "asc" }, (r) => r.v).map((r) => r.n)).toEqual(
      ["b", "c", "a"],
    );
    expect(
      sortRows(rows, { columnId: "v", direction: "desc" }, (r) => r.v).map((r) => r.n),
    ).toEqual(["c", "b", "a"]);
  });
  it("cycles asc, desc, none", () => {
    const a = nextSort(null, "x");
    const d = nextSort(a, "x");
    expect(a?.direction).toBe("asc");
    expect(d?.direction).toBe("desc");
    expect(nextSort(d, "x")).toBeNull();
  });
});
