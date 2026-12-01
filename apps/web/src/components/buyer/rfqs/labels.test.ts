import { describe, expect, it } from "vitest";
import type { ApiFailure } from "./api";
import { describeActionFailure, orderText, rfqTab, timelineLabel } from "./labels";

const fail = (over: Partial<ApiFailure>): ApiFailure => ({
  ok: false,
  status: 409,
  code: "CONFLICT",
  reason: null,
  message: null,
  issues: [],
  requestId: null,
  details: {},
  ...over,
});

describe("buyer RFQ labels (WF-016, WF-017)", () => {
  it("reads ?tab= values strictly and falls back to all", () => {
    expect(rfqTab("quoting")).toBe("quoting");
    expect(rfqTab(["expired", "draft"])).toBe("expired");
    expect(rfqTab("public")).toBe("all");
    expect(rfqTab(undefined)).toBe("all");
  });

  it("shows the order as plain text with the order status label (CTO D2)", () => {
    expect(orderText({ id: "ORD-24018", status: "pending_supplier_acceptance" })).toBe(
      "ORD-24018 · Pending Supplier Acceptance",
    );
    expect(timelineLabel("order_created")).toBe("Order Created");
    expect(timelineLabel("quotes_received")).toBe("Quotes Received");
  });

  it("names what a 409 found instead of blaming the user", () => {
    const quote = fail({
      reason: "invalid_state_transition",
      details: { entity: "quotation", currentStatus: "rejected", attemptedAction: "shortlist" },
    });
    expect(describeActionFailure(quote, "quotation")).toBe(
      "This quotation changed since you opened this page: it is now Rejected. We've loaded the latest details.",
    );
    const rfqExpired = fail({
      reason: "invalid_state_transition",
      details: { entity: "rfq", currentStatus: "quotes_received", effectiveStatus: "expired" },
    });
    expect(describeActionFailure(rfqExpired, "quotation")).toContain("This RFQ changed");
    expect(describeActionFailure(rfqExpired, "quotation")).toContain("it is now Expired");
    expect(describeActionFailure(fail({ reason: "stale_version" }), "rfq")).toContain(
      "Someone else changed this RFQ",
    );
    expect(describeActionFailure(fail({ reason: "fx_rate_unavailable" }), "quotation")).toContain(
      "exchange rate",
    );
  });

  it("covers network, permission, impersonation and server failures", () => {
    expect(describeActionFailure(fail({ status: 0 }), "rfq")).toContain("couldn't reach");
    expect(describeActionFailure(fail({ status: 403 }), "rfq")).toContain("Your role");
    expect(
      describeActionFailure(fail({ status: 403, reason: "impersonation_read_only" }), "rfq"),
    ).toContain("Changes are turned off");
    expect(describeActionFailure(fail({ status: 500, requestId: "req_1" }), "rfq")).toContain(
      "reference req_1",
    );
    expect(
      describeActionFailure(
        fail({ status: 422, issues: [{ path: "deadline", message: "Pick a later date." }] }),
        "rfq",
      ),
    ).toBe("Pick a later date.");
  });
});
