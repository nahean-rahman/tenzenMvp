import { describe, expect, it } from "vitest";
import { buyerText, sourceText } from "./labels";

// UX-5 (M3 UX review): rfq_id and inquiry_id are both nullable (spec 09, ON DELETE SET NULL), e.g. the seeded
// quotations behind the M1 orders. Such a row shows "—", never "Inquiry" without an id or "RFQ buyer".
describe("quotation source and buyer labels", () => {
  it("no linked source: id null and buyer —", () => {
    expect(sourceText({ source: { kind: "inquiry", rfq: null, inquiry: null } })).toEqual({
      id: null,
      title: null,
    });
    expect(buyerText({ kind: "inquiry_buyer", inquiryBuyer: null, rfqBuyer: null } as never)).toBe(
      "—",
    );
  });
  it("inquiry and RFQ sources keep their ids and buyers", () => {
    expect(
      sourceText({
        source: {
          kind: "inquiry",
          rfq: null,
          inquiry: { id: "INQ-3302", status: "quoted" },
        } as never,
      }),
    ).toEqual({ id: "INQ-3302", title: null });
    expect(
      sourceText({
        source: {
          kind: "rfq",
          rfq: { id: "RFQ-8821", title: "Tote bags", status: "published" },
          inquiry: null,
        } as never,
      }),
    ).toEqual({ id: "RFQ-8821", title: "Tote bags" });
    expect(
      buyerText({
        kind: "inquiry_buyer",
        inquiryBuyer: { companyName: "Nordisk Living", country: "DK" },
      } as never),
    ).toMatch(/^Nordisk Living · /);
    expect(buyerText({ kind: "rfq_buyer", rfqBuyer: null } as never)).toBe("RFQ buyer");
  });
});
