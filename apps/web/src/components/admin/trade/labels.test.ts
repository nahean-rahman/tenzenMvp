import { describe, expect, it } from "vitest";
import { tradeListUrl } from "./labels";

const none = { signal: "any", status: "any", flagged: false };

describe("WF-067 trade list URL follows the applied filters (T3-33)", () => {
  it("writes only the filters the page reads back, and drops cleared ones", () => {
    expect(tradeListUrl("inquiry", none, "")).toBe("/admin/inquiries");
    expect(tradeListUrl("rfq", none, "  ")).toBe("/admin/rfqs");
    expect(
      tradeListUrl(
        "quotation",
        { signal: "flagged", status: "submitted", flagged: true },
        " QT-1 ",
      ),
    ).toBe("/admin/quotations?signal=flagged&status=submitted&flagged=true&q=QT-1");
  });
  it("Clear Filters / an emptied search leave no stale ?q=", () => {
    expect(tradeListUrl("inquiry", none, "")).not.toContain("q=");
    expect(tradeListUrl("inquiry", { ...none, flagged: true }, "")).toBe(
      "/admin/inquiries?flagged=true",
    );
  });
});
