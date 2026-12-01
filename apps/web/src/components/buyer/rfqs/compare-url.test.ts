import { describe, expect, it } from "vitest";
import { compareCount, compareHref, parseCompareIds } from "./compare-url";

describe("WF-018 compare URL", () => {
  it("builds the repeated quotationIds parameter in table order", () => {
    expect(compareHref("RFQ-8821", ["QT-55102", "QT-55108"])).toBe(
      "/buyer/rfqs/RFQ-8821/compare?quotationIds=QT-55102&quotationIds=QT-55108",
    );
  });

  it("parses repeated or comma-separated ids, trimmed and de-duplicated", () => {
    expect(parseCompareIds(undefined)).toEqual([]);
    expect(parseCompareIds("QT-1")).toEqual(["QT-1"]);
    expect(parseCompareIds(["QT-1", "QT-2", "QT-1"])).toEqual(["QT-1", "QT-2"]);
    expect(parseCompareIds(" QT-3 ,QT-4,,QT-3")).toEqual(["QT-3", "QT-4"]);
  });

  it("accepts 2 to 4 quotations (BR-RFQ-15)", () => {
    expect(compareCount(0)).toBe("too-few");
    expect(compareCount(1)).toBe("too-few");
    expect(compareCount(2)).toBe("ok");
    expect(compareCount(4)).toBe("ok");
    expect(compareCount(5)).toBe("too-many");
  });
});
