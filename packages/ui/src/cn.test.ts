import { describe, expect, it } from "vitest";
import { cn } from "./cn";

describe("cn", () => {
  it("merges and resolves conflicts", () => {
    expect(cn("p-2", undefined, "p-4")).toBe("p-4");
    expect(cn("a", ["b", { c: true, d: false }])).toBe("a b c");
  });
});
