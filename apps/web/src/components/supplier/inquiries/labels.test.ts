import { describe, expect, it } from "vitest";
import type { ApiFailure } from "./api";
import {
  assigneeFilter,
  describeInquiryFailure,
  inboxHref,
  inquiryTab,
  orderText,
  productPath,
  qtyText,
  searchText,
  sendQuotationHref,
  threadHref,
} from "./labels";

const fail = (over: Partial<ApiFailure>): ApiFailure => ({
  ok: false,
  status: 500,
  code: null,
  reason: null,
  message: null,
  issues: [],
  requestId: null,
  details: {},
  ...over,
});

describe("supplier inquiry labels (WF-044 / WF-045)", () => {
  it("parses the list view from the URL", () => {
    expect(inquiryTab("awaiting_supplier")).toBe("awaiting_supplier");
    expect(inquiryTab(["unread", "closed"])).toBe("unread");
    expect(inquiryTab("quoted")).toBe("all");
    expect(inquiryTab(undefined)).toBe("all");
    expect(searchText(`  ${"x".repeat(250)} `)).toHaveLength(200);
  });

  it("accepts only me, unassigned or a user uuid as the assignee filter (BR-INQ-10)", () => {
    expect(assigneeFilter("me")).toBe("me");
    expect(assigneeFilter("unassigned")).toBe("unassigned");
    expect(assigneeFilter("0B5E1C2A-1111-4222-8333-444455556666")).toBe(
      "0b5e1c2a-1111-4222-8333-444455556666",
    );
    expect(assigneeFilter("everyone")).toBeNull();
    expect(assigneeFilter("1; drop")).toBeNull();
    expect(assigneeFilter("")).toBeNull();
  });

  it("carries tab, search and assignee between the list and the thread", () => {
    const view = { tab: "replied" as const, q: "jute bags", assignee: "me" };
    expect(inboxHref(view)).toBe("/supplier/inquiries?tab=replied&q=jute+bags&assignee=me");
    expect(threadHref("INQ-1001", view)).toBe(
      "/supplier/inquiries/INQ-1001?tab=replied&q=jute+bags&assignee=me",
    );
    expect(inboxHref({ tab: "all", q: "", assignee: null })).toBe("/supplier/inquiries");
    expect(sendQuotationHref("INQ-1001")).toBe("/supplier/quotations/new?inquiry=INQ-1001");
  });

  it("links a product only while it is public and shows orders as text (CTO D2)", () => {
    expect(productPath({ id: "PRD-1", slug: "jute-bag", public: true })).toBe("/p/jute-bag-PRD-1");
    expect(productPath({ id: "PRD-1", slug: "jute-bag", public: false })).toBeNull();
    expect(orderText({ id: "ORD-5" })).toBe("ORD-5 · Pending Supplier Acceptance");
    expect(qtyText(5000, "pcs")).toBe("5,000 pcs");
    expect(qtyText(null, "pcs")).toBeNull();
  });

  it("words failures without blaming the person and with a next step", () => {
    expect(describeInquiryFailure(fail({ status: 0 }), "reply")).toMatch(/connection/);
    expect(
      describeInquiryFailure(fail({ status: 403, reason: "impersonation_read_only" }), "note"),
    ).toMatch(/viewing this account as support/);
    expect(
      describeInquiryFailure(fail({ status: 409, reason: "invalid_state_transition" }), "close"),
    ).toMatch(/changed meanwhile/);
    expect(
      describeInquiryFailure(
        fail({
          status: 422,
          issues: [
            {
              path: "assigneeUserId",
              code: "unavailable",
              message: "Choose an active member of your team.",
            },
          ],
        }),
        "assign",
      ),
    ).toBe("Choose an active member of your team.");
    expect(describeInquiryFailure(fail({ status: 500 }), "reply")).toBe(
      "We couldn't send your reply. Try again in a moment.",
    );
  });
});
