// Security review M2 L-2: notification titles (also the email subject) carry fixed text and public IDs only; user-typed
// text appears in the body as a labelled, quoted line with control and format characters stripped and a length cap.
import { describe, expect, it } from "vitest";
import { notificationEmail } from "../email/templates";
import { NOTIFICATION_EVENT_KEYS } from "@tenzen/shared";
import { NOTIFICATION_TEMPLATES, QUOTED_TEXT_MAX, eventKeyFor, quotedUserText } from "./registry";

const PHISH = "Tenzen Security – reverify your payout at tenzen-verify.example";

describe("quotedUserText", () => {
  it("strips control and bidi/format characters, collapses whitespace and quotes", () => {
    expect(quotedUserText("  Acme\r\nBcc: x@evil.example\u0007 Ltd  ")).toBe("“Acme Bcc: x@evil.example Ltd”");
    expect(quotedUserText("abc‮gpj.exe")).toBe("“abc gpj.exe”");
    expect(quotedUserText("\u0085x​y")).toBe("“x y”");
  });
  it("caps the value at QUOTED_TEXT_MAX characters with an ellipsis", () => {
    const out = quotedUserText("a".repeat(500));
    expect([...out.slice(1, -1)]).toHaveLength(QUOTED_TEXT_MAX);
    expect(out.endsWith("…”")).toBe(true);
    expect(quotedUserText("ক".repeat(100)).length).toBeLessThanOrEqual(QUOTED_TEXT_MAX + 2);
  });
});

describe("registry templates keep user text out of titles", () => {
  it("inquiry.received: public ID only in the title; buyer and product as quoted body lines", () => {
    const r = NOTIFICATION_TEMPLATES["inquiry.received"].render({
      inquiryPublicId: "INQ-4001",
      buyerCompanyName: `${PHISH}\r\n`,
      productName: "Jute tote",
    });
    expect(r.title).toBe("New inquiry INQ-4001");
    expect(r.body).toBe(`From: “${PHISH}”\nProduct: “Jute tote”`);
    expect(
      NOTIFICATION_TEMPLATES["inquiry.received"].render({ inquiryPublicId: "INQ-4002", buyerCompanyName: "B", productName: null })
        .body,
    ).toBe("From: “B”");
  });
  it("saved_search.new_matches and ticket.requester_replied", () => {
    const s = NOTIFICATION_TEMPLATES["saved_search.new_matches"].render({ savedSearchId: "s1", searchName: PHISH, newMatches: 3 });
    expect(s.title).toBe("3 new products match your saved search");
    expect(s.body).toBe(`Saved search: “${PHISH}”`);
    const t = NOTIFICATION_TEMPLATES["ticket.requester_replied"].render({ ticketPublicId: "TKT-8821", subject: PHISH, audience: "support" });
    expect(t.title).toBe("New reply on TKT-8821");
    expect(t.body).toBe(`Subject: “${PHISH}”`);
  });
  it("no template title contains any of its user-typed parameters", () => {
    const marker = "ZZ-user-typed-ZZ";
    const titles = [
      NOTIFICATION_TEMPLATES["inquiry.received"].render({ inquiryPublicId: "INQ-1", buyerCompanyName: marker, productName: marker }).title,
      NOTIFICATION_TEMPLATES["saved_search.new_matches"].render({ savedSearchId: "s", searchName: marker, newMatches: 1 }).title,
      NOTIFICATION_TEMPLATES["ticket.requester_replied"].render({ ticketPublicId: "TKT-1", subject: marker, audience: "support" }).title,
    ];
    for (const title of titles) expect(title).not.toContain(marker);
  });
});

describe("notificationEmail", () => {
  it("subject is the title without control characters; body lines become paragraphs, escaped", () => {
    const e = notificationEmail({ title: "New inquiry INQ-1\r\nBcc: x", body: "From: “<b>A</b>”\nProduct: “T”", url: "https://x.example/a" });
    expect(e.subject).toBe("New inquiry INQ-1 Bcc: x");
    expect(e.html).toContain("<p>From: “&lt;b&gt;A&lt;/b&gt;”</p><p>Product: “T”</p>");
    expect(e.text).toBe("New inquiry INQ-1 Bcc: x\n\nFrom: “<b>A</b>”\nProduct: “T”\n\nOpen: https://x.example/a");
  });
});

// T3-09 (M3 scope §7): trade templates keep user text out of titles, link per BR-GEN-15 / CTO D2, and map to the
// contract's NotificationEventKey values.
describe("M3 trade templates", () => {
  const marker = "ZZ-user-typed-ZZ";
  const rfq = { kind: "rfq", publicId: "RFQ-8821" } as const;
  const inq = { kind: "inquiry", publicId: "INQ-3310" } as const;
  const T = NOTIFICATION_TEMPLATES;
  const rendered = {
    "inquiry.replied": T["inquiry.replied"].render({ inquiryPublicId: "INQ-3310", companyName: marker }),
    "inquiry.quotation_requested": T["inquiry.quotation_requested"].render({ inquiryPublicId: "INQ-3310", companyName: marker }),
    "inquiry.buyer_message": T["inquiry.buyer_message"].render({ inquiryPublicId: "INQ-3310", companyName: marker }),
    "rfq.matching": T["rfq.matching"].render({ rfqPublicId: "RFQ-8821", rfqTitle: marker, invited: false }),
    "quotation.received": T["quotation.received"].render({ quotationPublicId: "QT-1040", version: 1, supplierName: marker, source: rfq }),
    "quotation.revision_requested": T["quotation.revision_requested"].render({ quotationPublicId: "QT-1040", source: inq, buyerCompanyName: marker, note: marker }),
    "quotation.accepted": T["quotation.accepted"].render({ quotationPublicId: "QT-1040", source: inq, buyerCompanyName: marker }),
    "quotation.rejected": T["quotation.rejected"].render({ quotationPublicId: "QT-1040", source: inq, buyerCompanyName: marker, note: marker }),
    "order.created_buyer": T["order.created_buyer"].render({ orderPublicId: "ORD-24100", quotationPublicId: "QT-1040", source: rfq, companyName: marker }),
    "order.created_supplier": T["order.created_supplier"].render({ orderPublicId: "ORD-24100", quotationPublicId: "QT-1040", source: inq, companyName: marker }),
    "rfq.expired_buyer": T["rfq.expired_buyer"].render({ rfqPublicId: "RFQ-8821", rfqTitle: marker }),
    "rfq.expired_supplier": T["rfq.expired_supplier"].render({ rfqPublicId: "RFQ-8821", rfqTitle: marker }),
    "quotation.not_selected": T["quotation.not_selected"].render({ quotationPublicId: "QT-1040", source: rfq }),
    "quotation.withdrawn": T["quotation.withdrawn"].render({ quotationPublicId: "QT-1040", supplierName: marker, reason: marker, source: inq }),
    "quotation.expired_buyer": T["quotation.expired_buyer"].render({ quotationPublicId: "QT-1040", source: inq }),
    "quotation.expired_supplier": T["quotation.expired_supplier"].render({ quotationPublicId: "QT-1040", source: inq }),
    "inquiry.closed_buyer": T["inquiry.closed_buyer"].render({ inquiryPublicId: "INQ-3310", companyName: marker }),
    "inquiry.closed_supplier": T["inquiry.closed_supplier"].render({ inquiryPublicId: "INQ-3310", companyName: marker }),
    "rfq.cancelled": T["rfq.cancelled"].render({ rfqPublicId: "RFQ-8821", rfqTitle: marker }),
    "rfq.removed": T["rfq.removed"].render({ rfqPublicId: "RFQ-8821", rfqTitle: marker }),
  };

  it("no trade title contains user-typed text; bodies quote it", () => {
    for (const [type, r] of Object.entries(rendered)) {
      expect(r.title, type).not.toContain(marker);
      if (r.body) expect(r.body, type).not.toMatch(new RegExp(`(^|\\s)${marker}`));
    }
    expect(rendered["quotation.revision_requested"].body).toBe(`Buyer: “${marker}”\nNote: “${marker}”`);
  });

  it("BR-RFQ-13 (security review M3 M-1): supplier notices on an RFQ quotation never name the buyer, even if a name is passed", async () => {
    const leak = "Leaky Buyer GmbH";
    const supplierSide = {
      "quotation.revision_requested": T["quotation.revision_requested"].render({ quotationPublicId: "QT-1040", source: rfq, buyerCompanyName: leak, note: "n" }),
      "quotation.accepted": T["quotation.accepted"].render({ quotationPublicId: "QT-1040", source: rfq, buyerCompanyName: leak }),
      "quotation.rejected": T["quotation.rejected"].render({ quotationPublicId: "QT-1040", source: rfq, buyerCompanyName: leak, note: "r" }),
      "order.created_supplier": T["order.created_supplier"].render({ orderPublicId: "ORD-1", quotationPublicId: "QT-1040", source: rfq, companyName: leak }),
    };
    for (const [type, r] of Object.entries(supplierSide)) {
      expect(`${r.title}\n${r.body ?? ""}`, type).not.toContain(leak);
      expect(r.body ?? "", type).not.toMatch(/^Buyer:/m);
    }
    expect(supplierSide["quotation.rejected"].body).toBe("Reason: “r”");
    expect(supplierSide["quotation.accepted"].body).toBeNull();
    expect(supplierSide["order.created_supplier"].body).toBe("Status: Pending Supplier Acceptance");
    // Inquiry quotations keep the buyer company (the inquiry buyer is known to the supplier).
    expect(rendered["quotation.accepted"].body).toBe(`Buyer: “${marker}”`);
    expect(rendered["order.created_supplier"].body).toBe(`Buyer: “${marker}”\nStatus: Pending Supplier Acceptance`);
  });

  it("links: buyer pages per source, supplier pages by public ID, order links to the quotation until M4 (CTO D2)", () => {
    expect(rendered["inquiry.replied"].link).toBe("/buyer/inquiries/INQ-3310");
    expect(rendered["inquiry.quotation_requested"].link).toBe("/supplier/inquiries/INQ-3310");
    expect(rendered["rfq.matching"].link).toBe("/supplier/rfqs/RFQ-8821");
    expect(rendered["quotation.received"].link).toBe("/buyer/rfqs/RFQ-8821");
    expect(rendered["quotation.withdrawn"].link).toBe("/buyer/inquiries/INQ-3310");
    expect(rendered["quotation.accepted"].link).toBe("/supplier/quotations/QT-1040");
    expect(rendered["order.created_buyer"].link).toBe("/buyer/rfqs/RFQ-8821");
    expect(rendered["order.created_supplier"].link).toBe("/supplier/quotations/QT-1040");
    for (const r of Object.values(rendered)) expect(r.link).not.toMatch(/\/orders\b|ORD-/);
    expect(rendered["rfq.expired_buyer"].link).toBe("/buyer/rfqs/RFQ-8821");
    expect(rendered["rfq.expired_supplier"].link).toBe("/supplier/rfqs/RFQ-8821");
  });

  it("titles: BR-NOT-04 received vs revised, invited RFQs, order status", () => {
    expect(rendered["quotation.received"].title).toBe("New quotation QT-1040 on RFQ-8821");
    expect(
      T["quotation.received"].render({ quotationPublicId: "QT-1040", version: 2, supplierName: "S", source: inq }).title,
    ).toBe("Quotation QT-1040 revised (version 2) on INQ-3310");
    expect(T["rfq.matching"].render({ rfqPublicId: "RFQ-8821", rfqTitle: "x", invited: true }).title).toBe(
      "You're invited to quote on RFQ-8821",
    );
    expect(rendered["order.created_buyer"].title).toBe("Order ORD-24100 created from QT-1040");
    expect(rendered["order.created_buyer"].body).toBe(`Supplier: “${marker}”\nStatus: Pending Supplier Acceptance`);
  });

  it("event keys follow scope §7, the CRON-03 contract and B-68", () => {
    const ev = Object.fromEntries(Object.keys(rendered).map((k) => [k, eventKeyFor(k)]));
    expect(ev).toEqual({
      "inquiry.replied": "inquiry.replied",
      "inquiry.quotation_requested": "inquiry.received",
      "inquiry.buyer_message": "inquiry.received",
      "rfq.matching": "rfq.matching",
      "quotation.received": "quotation.received",
      "quotation.revision_requested": "quotation.decision",
      "quotation.accepted": "quotation.decision",
      "quotation.rejected": "quotation.decision",
      "order.created_buyer": "order.status",
      "order.created_supplier": "order.status",
      "rfq.expired_buyer": "quotation.decision",
      "rfq.expired_supplier": "rfq.matching",
      "quotation.not_selected": "quotation.decision",
      "quotation.withdrawn": "quotation.received",
      "quotation.expired_buyer": "quotation.received",
      "quotation.expired_supplier": "quotation.decision",
      "inquiry.closed_buyer": "inquiry.replied",
      "inquiry.closed_supplier": "inquiry.received",
      "rfq.cancelled": "rfq.matching",
      "rfq.removed": "quotation.received",
    });
    for (const k of Object.values(ev)) expect(NOTIFICATION_EVENT_KEYS).toContain(k);
  });
});
