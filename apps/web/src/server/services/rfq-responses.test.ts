// T3-15: the one precondition table behind RFQ-06/07 row actions, BQT-02 `actions` and the BQT-03…07 409s.
import { describe, expect, it } from "vitest";
import type { InquiryStatus, QuotationStatus, RfqStatus } from "@tenzen/shared";
import { quotationActionRefusal, type BuyerQuotationAction } from "./rfq-responses";

const state = (
  status: QuotationStatus,
  rfqStatus: RfqStatus | null,
  o: { shortlisted?: boolean; supplierSuspended?: boolean; inquiryStatus?: InquiryStatus } = {},
) => ({
  status,
  rfqStatus,
  shortlisted: o.shortlisted ?? false,
  supplierSuspended: o.supplierSuspended ?? false,
  inquiryStatus: rfqStatus === null ? (o.inquiryStatus ?? "quoted") : null,
});
const refuse = (a: BuyerQuotationAction, s: ReturnType<typeof state>, flags = {}) => quotationActionRefusal(a, s, flags);

describe("quotationActionRefusal", () => {
  it("accept: submitted / revised only; RFQ quotations need a live RFQ; effective expiry refuses", () => {
    expect(refuse("accept", state("submitted", "quotes_received"))).toBeNull();
    expect(refuse("accept", state("revised", "shortlisted"))).toBeNull();
    expect(refuse("accept", state("revision_requested", "quotes_received"))).toBe("quotation");
    expect(refuse("accept", state("expired", "quotes_received"))).toBe("quotation");
    expect(refuse("accept", state("submitted", "expired"))).toBe("rfq");
    expect(refuse("accept", state("submitted", "awarded"))).toBe("rfq");
    expect(refuse("accept", state("submitted", null))).toBeNull();
  });

  it("BR-QT-14 (B-79): a suspended supplier's inquiry quotation is refused only with FF_SUSPENDED_SUPPLIER_QUOTES on", () => {
    const s = state("submitted", null, { supplierSuspended: true });
    expect(refuse("accept", s)).toBeNull();
    expect(refuse("accept", s, { FF_SUSPENDED_SUPPLIER_QUOTES: true })).toBe("supplier_suspended");
    expect(refuse("accept", state("submitted", "quotes_received", { supplierSuspended: true }), { FF_SUSPENDED_SUPPLIER_QUOTES: true })).toBeNull();
  });

  it("shortlist / unshortlist: RFQ quotations only, one-way flag checks, live RFQ", () => {
    expect(refuse("shortlist", state("revision_requested", "quotes_received"))).toBeNull();
    expect(refuse("shortlist", state("submitted", "shortlisted", { shortlisted: true }))).toBe("quotation");
    expect(refuse("shortlist", state("submitted", null))).toBe("quotation");
    expect(refuse("shortlist", state("submitted", "cancelled"))).toBe("rfq");
    expect(refuse("unshortlist", state("submitted", "shortlisted", { shortlisted: true }))).toBeNull();
    expect(refuse("unshortlist", state("submitted", "shortlisted"))).toBe("quotation");
  });

  it("request revision needs submitted / revised (and a live RFQ for RFQ quotations); reject needs any open status", () => {
    expect(refuse("requestRevision", state("submitted", null))).toBeNull();
    expect(refuse("requestRevision", state("submitted", "awarded"))).toBe("rfq");
    expect(refuse("requestRevision", state("revision_requested", "quotes_received"))).toBe("quotation");
    expect(refuse("reject", state("revision_requested", "cancelled"))).toBeNull();
    expect(refuse("reject", state("accepted", "awarded"))).toBe("quotation");
  });

  it("T3-18: request revision on an inquiry quotation whose inquiry is closed is refused by the inquiry", () => {
    expect(refuse("requestRevision", state("submitted", null, { inquiryStatus: "closed" }))).toBe("inquiry");
    expect(refuse("requestRevision", state("revision_requested", null, { inquiryStatus: "closed" }))).toBe("quotation");
    expect(refuse("requestRevision", state("revised", null, { inquiryStatus: "converted_order" }))).toBeNull();
    // Reject and accept are not affected by the inquiry status.
    expect(refuse("reject", state("submitted", null, { inquiryStatus: "closed" }))).toBeNull();
  });
});
