import { describe, expect, it } from "vitest";
import type { ApiFailure } from "./api";
import {
  describeInquiryFailure,
  inboxHref,
  inquiryTab,
  productPath,
  quotationSort,
  quotationSource,
  searchText,
  supplierPath,
  threadHref,
} from "./labels";

const failure = (over: Partial<ApiFailure>): ApiFailure => ({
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

describe("WF-019 inquiry labels", () => {
  it("parses the inbox tab and search, falling back to all", () => {
    expect(inquiryTab("unread")).toBe("unread");
    expect(inquiryTab(["awaiting_supplier", "closed"])).toBe("awaiting_supplier");
    expect(inquiryTab("quoted")).toBe("all");
    expect(inquiryTab(undefined)).toBe("all");
    expect(searchText("  jute  ")).toBe("jute");
    expect(searchText("x".repeat(250))).toHaveLength(200);
  });

  it("keeps the inbox view in list and thread links", () => {
    expect(inboxHref("all", "")).toBe("/buyer/inquiries");
    expect(inboxHref("unread", "jute bag")).toBe("/buyer/inquiries?tab=unread&q=jute+bag");
    expect(threadHref("INQ-31207")).toBe("/buyer/inquiries/INQ-31207");
    expect(threadHref("INQ-31207", "closed", "")).toBe("/buyer/inquiries/INQ-31207?tab=closed");
  });

  it("builds public paths and the quotation list filters", () => {
    expect(productPath({ slug: "jute-bag", id: "PRD-4401" })).toBe("/p/jute-bag-PRD-4401");
    expect(productPath({ slug: null, id: "PRD-4401" })).toBeNull();
    expect(supplierPath({ slug: "rupsha", id: "SUP-1" })).toBe("/s/rupsha-SUP-1");
    expect(quotationSort("total_asc")).toBe("total_asc");
    expect(quotationSort("price")).toBe("updated_desc");
    expect(quotationSource("inquiry")).toBe("inquiry");
    expect(quotationSource("order")).toBeNull();
  });

  it("says what changed on a 409 and names the report duplicate", () => {
    expect(
      describeInquiryFailure(
        failure({ reason: "invalid_state_transition", details: { currentStatus: "closed" } }),
        "message",
      ),
    ).toBe(
      "This inquiry changed since you opened it: it is now Closed. We've loaded the latest details.",
    );
    expect(describeInquiryFailure(failure({ reason: "already_exists" }), "report")).toContain(
      "already reported",
    );
    expect(
      describeInquiryFailure(failure({ status: 403, reason: "impersonation_read_only" }), "close"),
    ).toContain("viewing this account as support");
    expect(
      describeInquiryFailure(
        failure({
          status: 422,
          issues: [{ path: "attachmentUploadIds.0", code: "invalid_upload", message: "x" }],
        }),
        "message",
      ),
    ).toContain("can't be attached");
    expect(
      describeInquiryFailure(failure({ status: 500, requestId: "req_1" }), "message"),
    ).toContain("reference req_1");
  });
});
