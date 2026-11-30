// Security review M2 L-2: notification titles (also the email subject) carry fixed text and public IDs only; user-typed
// text appears in the body as a labelled, quoted line with control and format characters stripped and a length cap.
import { describe, expect, it } from "vitest";
import { notificationEmail } from "../email/templates";
import { NOTIFICATION_TEMPLATES, QUOTED_TEXT_MAX, quotedUserText } from "./registry";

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
