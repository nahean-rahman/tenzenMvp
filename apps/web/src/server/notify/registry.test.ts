// Security review M2 L-2: notification titles (also the email subject) carry fixed text and public IDs only; user-typed
// text appears in the body as a labelled, quoted line with control and format characters stripped and a length cap.
import { describe, expect, it } from "vitest";
import { notificationEmail } from "../email/templates";
import { NOTIFICATION_EVENT_KEYS } from "@tenzen/shared";
import { NOTIFICATION_TEMPLATES, QUOTED_TEXT_MAX, eventKeyFor, quotedUserText } from "./registry";
import { ORDER_NOTIFICATION_FLAGS, noticeEnabled } from "../services/trade-notify";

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

  it("links: buyer pages per source, supplier pages by public ID, order notices to the order pages (T5-00, M5 D1)", () => {
    expect(rendered["inquiry.replied"].link).toBe("/buyer/inquiries/INQ-3310");
    expect(rendered["inquiry.quotation_requested"].link).toBe("/supplier/inquiries/INQ-3310");
    expect(rendered["rfq.matching"].link).toBe("/supplier/rfqs/RFQ-8821");
    expect(rendered["quotation.received"].link).toBe("/buyer/rfqs/RFQ-8821");
    expect(rendered["quotation.withdrawn"].link).toBe("/buyer/inquiries/INQ-3310");
    expect(rendered["quotation.accepted"].link).toBe("/supplier/quotations/QT-1040");
    // Was: the quotation / source links under CTO D2 while the M4 orders switch was off. The switch is removed, so the
    // order notices open the order page of each workspace (ADR-008 item 4.7); every other M3 notice stays order-free.
    expect(rendered["order.created_buyer"].link).toBe("/buyer/orders/ORD-24100");
    expect(rendered["order.created_supplier"].link).toBe("/supplier/orders/ORD-24100");
    for (const [type, r] of Object.entries(rendered))
      if (!type.startsWith("order.created_")) expect(r.link, type).not.toMatch(/\/orders\b|ORD-/);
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
      "rfq.expired_buyer": "quotation.received", // B-80 (approved D-31)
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

// T4-11 (scope §8): order and shipment templates. Titles carry fixed text and public IDs only; user-typed text (company
// names, reasons, notes) is quoted in the body; links open the recipient's order or shipment page (BR-GEN-15); each
// type maps to a contract NotificationEventKey (staff notices: order.rejected, shipment.delay, order.delivery_confirmed,
// system.alert).
describe("M4 order and shipment templates", () => {
  const marker = "ZZ-user-typed-ZZ";
  const T = NOTIFICATION_TEMPLATES;
  const o = { orderPublicId: "ORD-24100", companyName: marker, reason: marker };
  const shp = { shipmentPublicId: "SHP-5001", orderPublicId: "ORD-24100", status: "out_for_delivery" } as const;
  const rendered = {
    "order.submitted_buyer": T["order.submitted_buyer"].render(o),
    "order.submitted_supplier": T["order.submitted_supplier"].render(o),
    "order.draft_created_buyer": T["order.draft_created_buyer"].render({ ...o, inquiryPublicId: "INQ-3310" }),
    "order.draft_ended_supplier": T["order.draft_ended_supplier"].render({ ...o, inquiryPublicId: "INQ-3310", ended: "deleted" }),
    "order.accepted_buyer": T["order.accepted_buyer"].render(o),
    "order.accepted_supplier": T["order.accepted_supplier"].render(o),
    "order.rejected_buyer": T["order.rejected_buyer"].render(o),
    "order.rejected_supplier": T["order.rejected_supplier"].render(o),
    "order.rejected_staff": T["order.rejected_staff"].render(o),
    "shipment.status": T["shipment.status"].render(shp),
    "shipment.tracking_added": T["shipment.tracking_added"].render(shp),
    "shipment.delayed_buyer": T["shipment.delayed_buyer"].render({ ...shp, reason: "port_congestion", note: marker }),
    "shipment.delayed_staff": T["shipment.delayed_staff"].render({ ...shp, reason: "customs", note: marker }),
    "order.delivery_confirmed_supplier": T["order.delivery_confirmed_supplier"].render(o),
    "order.delivery_confirmed_finance": T["order.delivery_confirmed_finance"].render(o),
    "order.auto_cancelled_buyer": T["order.auto_cancelled_buyer"].render(o),
    "order.auto_cancelled_supplier": T["order.auto_cancelled_supplier"].render(o),
    "order.auto_confirmed_buyer": T["order.auto_confirmed_buyer"].render(o),
    "order.auto_confirmed_supplier": T["order.auto_confirmed_supplier"].render(o),
    "order.reminder_buyer": T["order.reminder_buyer"].render(o),
    "shipment.reminder_supplier": T["shipment.reminder_supplier"].render(shp),
    "shipment.nudge_supplier": T["shipment.nudge_supplier"].render(shp),
    "shipment.nudge_buyer": T["shipment.nudge_buyer"].render(shp),
    "system.job_failed": T["system.job_failed"].render({ job: "orders-auto-cancel" }),
    "order.status_changed_buyer": T["order.status_changed_buyer"].render({ ...o, status: "on_hold" }),
    "order.status_changed_supplier": T["order.status_changed_supplier"].render({ ...o, status: "cancelled" }),
    "order.acceptance_warning": T["order.acceptance_warning"].render(o),
    "order.delivery_issue_staff": T["order.delivery_issue_staff"].render({ ...o, reason: "Damaged" }),
  };

  it("covers every M4 notice type and no title contains user-typed text", () => {
    expect(new Set(Object.keys(rendered))).toEqual(new Set(Object.keys(ORDER_NOTIFICATION_FLAGS)));
    for (const [type, r] of Object.entries(rendered)) {
      expect(r.title, type).not.toContain(marker);
      if (r.body) expect(r.body, type).not.toMatch(new RegExp(`(^|\\s)${marker}`));
    }
    expect(rendered["order.rejected_buyer"].body).toBe(`Supplier: “${marker}”\nReason: “${marker}”`);
    expect(rendered["order.submitted_supplier"].body).toBe(`Buyer: “${marker}”\nStatus: Pending Supplier Acceptance`);
    expect(rendered["shipment.delayed_buyer"].body).toBe(`Order: ORD-24100\nReason: Port congestion\nNote: “${marker}”`);
  });

  it("titles name the public IDs and the status in CLAUDE.md wording", () => {
    expect(rendered["order.accepted_buyer"].title).toBe("Order ORD-24100 accepted");
    expect(rendered["shipment.status"].title).toBe("Shipment SHP-5001 is Out for Delivery");
    expect(rendered["order.status_changed_buyer"].title).toBe("Order ORD-24100 is now On Hold");
    expect(rendered["order.auto_cancelled_supplier"].title).toBe("Order ORD-24100 cancelled: not accepted in time");
    expect(rendered["system.job_failed"].title).toBe("Scheduled job orders-auto-cancel failed");
  });

  it("BR-GEN-15 deep links: the recipient's own order or shipment page", () => {
    for (const [type, r] of Object.entries(rendered)) {
      const ws = (T as Record<string, { workspace: string }>)[type]!.workspace;
      if (type === "system.job_failed") {
        expect(r.link).toBe("/admin");
        continue;
      }
      if (type === "order.draft_ended_supplier") {
        // B-94: the order is gone or cancelled; the supplier's next step is on the inquiry, open again.
        expect(r.link).toBe("/supplier/inquiries/INQ-3310");
        continue;
      }
      expect(r.link, type).toMatch(new RegExp(`^/${ws}/(orders/ORD-24100|shipments/SHP-5001)$`));
    }
    expect(rendered["shipment.status"].link).toBe("/buyer/shipments/SHP-5001");
    expect(rendered["shipment.delayed_staff"].link).toBe("/admin/shipments/SHP-5001");
    expect(rendered["order.rejected_staff"].link).toBe("/admin/orders/ORD-24100");
    expect(rendered["order.delivery_confirmed_supplier"].link).toBe("/supplier/orders/ORD-24100");
  });

  it("event keys per scope §8 and the contract audiences", () => {
    const ev = (t: keyof typeof T) => T[t].event;
    expect(ev("order.submitted_buyer")).toBe("order.status");
    expect(ev("order.rejected_staff")).toBe("order.rejected");
    expect(ev("shipment.status")).toBe("shipment.status");
    expect(ev("shipment.delayed_staff")).toBe("shipment.delay");
    expect(ev("order.delivery_confirmed_supplier")).toBe("order.delivery_confirmed");
    expect(ev("order.delivery_confirmed_finance")).toBe("order.delivery_confirmed");
    expect(ev("system.job_failed")).toBe("system.alert");
    for (const type of Object.keys(ORDER_NOTIFICATION_FLAGS)) {
      expect(NOTIFICATION_EVENT_KEYS as readonly string[], type).toContain(eventKeyFor(type));
    }
  });

  it("ADR-008 item 4.7: order.created_* always link to the order pages (M4 switch removed in T5-00, M5 D1)", () => {
    // Was: quotation / source links while the M4 orders release switch was off. With the switch gone every source
    // (RFQ or inquiry) links to the recipient's order page.
    for (const source of [{ kind: "rfq", publicId: "RFQ-8821" }, { kind: "inquiry", publicId: "INQ-3301" }] as const) {
      const base = { orderPublicId: "ORD-24100", quotationPublicId: "QT-1040", source, companyName: null };
      expect(T["order.created_buyer"].render(base).link, source.kind).toBe("/buyer/orders/ORD-24100");
      expect(T["order.created_supplier"].render(base).link, source.kind).toBe("/supplier/orders/ORD-24100");
    }
  });

  it("proposed notices are gated by their flag: BR-NOT-23, BR-NOT-19, BR-ORD-36; the 08 §L ones never", () => {
    expect(noticeEnabled("order.status_changed_buyer", {})).toBe(false);
    expect(noticeEnabled("order.status_changed_buyer", { FF_NOTIFY_ORDER_EVENTS: true })).toBe(true);
    expect(noticeEnabled("order.acceptance_warning", {})).toBe(false);
    expect(noticeEnabled("order.acceptance_warning", { FF_NOTIFY_EXTRA: true })).toBe(true);
    expect(noticeEnabled("order.delivery_issue_staff", {})).toBe(false);
    expect(noticeEnabled("order.delivery_issue_staff", { FF_DELIVERY_CONDITION_ALERTS: true })).toBe(true);
    const gated = Object.entries(ORDER_NOTIFICATION_FLAGS).filter(([, f]) => f !== null).map(([t]) => t);
    expect(gated.sort()).toEqual(["order.acceptance_warning", "order.delivery_issue_staff", "order.draft_ended_supplier", "order.status_changed_buyer", "order.status_changed_supplier"]);
    expect(noticeEnabled("order.draft_ended_supplier", {})).toBe(false);
    expect(noticeEnabled("order.draft_ended_supplier", { FF_INQUIRY_REOPEN_ON_DRAFT_END: true })).toBe(true);
    for (const [type, flag] of Object.entries(ORDER_NOTIFICATION_FLAGS)) if (flag === null) expect(noticeEnabled(type as never, {}), type).toBe(true);
    // M3 trade gates keep working through the shared table.
    expect(noticeEnabled("quotation.not_selected", {})).toBe(false);
    expect(noticeEnabled("rfq.expired_buyer", {})).toBe(true);
  });
});
