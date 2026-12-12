/**
 * Server-render checks for the M3 components B (T3-21). The unit project runs in node (no DOM, no portals), so these
 * assert static structure, text and ARIA; interaction and the ReasonDialog (portal) are covered by
 * e2e/design-system/messaging.spec.ts.
 */
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { InquiryStatusBadge, QuotationStatusBadge, RfqStatusBadge } from "./badge";
import { InboxList, type InboxItem } from "./inbox-list";
import { MessageComposer, MessageThread, insertIntoBody, type ThreadMessage } from "./message-thread";
import { RfqOpportunityCard, type RfqOpportunity } from "./rfq-opportunity-card";

const NOW = Date.parse("2026-11-30T12:00:00Z");
const noop = () => undefined;
const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;

const msg = (over: Partial<ThreadMessage>): ThreadMessage => ({
  id: "m",
  body: "Hello",
  side: "buyer",
  sender: { name: "Hamburg Home GmbH" },
  isInternal: false,
  isMine: false,
  attachments: [],
  createdAt: "2026-11-28T09:12:00Z",
  ...over,
});

describe("MessageThread", () => {
  const messages = [
    msg({
      id: "a",
      attachments: [
        {
          uploadId: "u1",
          fileName: "logo.pdf",
          contentType: "application/pdf",
          sizeBytes: 655_360,
          contentUrl: "/api/v1/uploads/u1/content",
        },
      ],
    }),
    msg({
      id: "b",
      side: "supplier",
      isMine: true,
      sender: { name: "Farhana" },
      readAt: "2026-11-28T16:40:00Z",
      createdAt: "2026-11-28T15:02:00Z",
    }),
    msg({
      id: "c",
      side: "supplier",
      isMine: true,
      isInternal: true,
      body: "Check stock",
      createdAt: "2026-11-29T08:30:00Z",
    }),
    msg({ id: "d", body: "Any update?", createdAt: "2026-11-30T09:05:00Z" }),
    msg({
      id: "e",
      side: "supplier",
      isMine: true,
      body: "Soon",
      createdAt: "2026-11-30T10:00:00Z",
    }),
  ];
  const html = renderToStaticMarkup(
    h(MessageThread, { messages, label: "Conversation with Hamburg Home GmbH", unreadCount: 1 }),
  );

  it("is a labelled section with a polite status for new messages", () => {
    expect(html).toContain('aria-label="Conversation with Hamburg Home GmbH"');
    expect(html).toMatch(/role="status" aria-live="polite"/);
  });
  it("labels internal notes with the exact BR-INQ-09 text and a distinct style", () => {
    expect(html).toContain("Internal note — only your team can see this");
    expect(html).toContain('data-kind="note"');
    expect(html).toMatch(/aria-label="Internal note from You, 29 Nov 2026, 08:30"/);
    expect(html).toContain("border-dashed border-caution bg-caution-tint");
  });
  it("shows Sent / Read in text for the caller's messages only (not for notes)", () => {
    expect(count(html, /data-read-state="read"/g)).toBe(1);
    expect(count(html, /data-read-state="sent"/g)).toBe(1);
    expect(html).toMatch(/Read <span class="sr-only">at<\/span>/);
  });
  it("renders day separators, the unread divider and attachment download links", () => {
    expect(count(html, /data-kind="day"/g)).toBe(3);
    expect(html).toContain("28 Nov 2026");
    expect(html).toMatch(/data-kind="unread"[^>]*>.*New messages/);
    // the divider sits right before message d (the one unread incoming message)
    expect(html.indexOf("New messages")).toBeLessThan(html.indexOf("Any update?"));
    expect(html.indexOf("New messages")).toBeGreaterThan(html.indexOf("Check stock"));
    expect(html).toContain('href="/api/v1/uploads/u1/content" download="logo.pdf"');
    expect(html).toContain("PDF · 640 KB");
  });
  it("has loading, empty and error states", () => {
    expect(
      renderToStaticMarkup(h(MessageThread, { messages: [], label: "C", loading: true })),
    ).toContain("Loading messages");
    expect(renderToStaticMarkup(h(MessageThread, { messages: [], label: "C" }))).toContain(
      "No messages yet",
    );
    const err = renderToStaticMarkup(
      h(MessageThread, { messages: [], label: "C", error: "Didn't load.", onRetry: noop }),
    );
    expect(err).toContain('role="alert"');
    expect(err).toContain("Try Again");
  });
  it("makes a height-limited log a focusable, named region", () => {
    const s = renderToStaticMarkup(
      h(MessageThread, { messages, label: "Conversation", maxHeight: "20rem" }),
    );
    expect(s).toMatch(/tabindex="0" role="region" aria-label="Conversation, messages"/);
  });
});

describe("insertIntoBody (saved replies, B-73)", () => {
  it("inserts at the caret, replacing a selection; appends on its own paragraph when the box was not focused", () => {
    expect(insertIntoBody("Hello world", "dear ", 6, 6, 1000)).toEqual({ body: "Hello dear world", caret: 11 });
    expect(insertIntoBody("Hello world", "team", 6, 11, 1000)).toEqual({ body: "Hello team", caret: 10 });
    expect(insertIntoBody("", "Sample in 7 days.", null, null, 1000)).toEqual({ body: "Sample in 7 days.", caret: 17 });
    expect(insertIntoBody("Hi,", "Sample in 7 days.", null, null, 1000).body).toBe("Hi,\n\nSample in 7 days.");
    expect(insertIntoBody("Hi,\n", "Thanks", null, null, 1000).body).toBe("Hi,\n\nThanks");
  });
  it("never goes past maxLength", () => {
    expect(insertIntoBody("abc", "defgh", 3, 3, 5)).toEqual({ body: "abcde", caret: 5 });
    expect(insertIntoBody("abcde", "x", 5, 5, 5).body).toBe("abcde");
  });
});

describe("MessageComposer", () => {
  it("buyer: labelled reply box, no note switch", () => {
    const html = renderToStaticMarkup(
      h(MessageComposer, {
        onSend: noop,
        recipientName: "Rupsha Jute Mills",
        onUpload: async () => ({ id: "x" }),
      }),
    );
    expect(html).toMatch(/<label[^>]*>Reply to Rupsha Jute Mills<\/label>/);
    expect(html).not.toContain("Message type");
    expect(html).toContain("Send Reply");
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("Attach Files");
  });
  it("supplier note mode: switch, note label and button", () => {
    const html = renderToStaticMarkup(
      h(MessageComposer, {
        onSend: noop,
        recipientName: "Hamburg Home GmbH",
        allowInternal: true,
        defaultMode: "note",
      }),
    );
    expect(html).toContain('role="radiogroup" aria-label="Message type"');
    expect(html).toContain('data-mode="note"');
    expect(html).toContain("Internal note — only your team can see this");
    expect(html).toContain("Add Internal Note");
    expect(html).not.toContain("Attach Files"); // no onUpload
  });
  it("disabled: the reason replaces the form", () => {
    const html = renderToStaticMarkup(
      h(MessageComposer, {
        onSend: noop,
        recipientName: "X",
        disabledReason: "This inquiry is closed.",
      }),
    );
    expect(html).toContain('role="note"');
    expect(html).toContain("This inquiry is closed.");
    expect(html).not.toContain("<textarea");
  });
});

describe("InboxList", () => {
  const item = (over: Partial<InboxItem>): InboxItem => ({
    id: "INQ-31220",
    status: "awaiting_supplier",
    counterparty: { name: "Hamburg Home GmbH" },
    product: { name: "Natural Jute Shopping Bag" },
    lastMessage: { preview: "We need 5,000 bags", at: "2026-11-30T03:12:00Z", side: "buyer" },
    unreadCount: 2,
    timing: { receivedAt: "2026-11-30T03:12:00Z", replyDueAt: "2026-12-01T03:12:00Z" },
    updatedAt: "2026-11-30T03:12:00Z",
    ...over,
  });
  const html = renderToStaticMarkup(
    h(InboxList, {
      label: "Inquiries",
      items: [
        item({}),
        item({
          id: "INQ-31207",
          status: "converted_rfq",
          unreadCount: 0,
          lastMessage: { preview: "Print guide", at: "2026-11-22T16:40:00Z", side: "supplier" },
          timing: { receivedAt: "2026-11-22T10:00:00Z", firstRepliedAt: "2026-11-22T16:40:00Z" },
        }),
      ],
      hrefFor: (id: string) => `/supplier/inquiries/${id}`,
      selectedId: "INQ-31220",
      viewerSide: "supplier",
      showReplyDue: true,
      now: NOW,
    }),
  );
  it("is a labelled list of links with aria-current on the selected row", () => {
    expect(html).toContain('<ul aria-label="Inquiries"');
    expect(count(html, /aria-current="true"/g)).toBe(1);
    expect(html).toContain('href="/supplier/inquiries/INQ-31220" aria-current="true"');
  });
  it("shows unread in text, the 24 h chip only while unanswered, and exact statuses", () => {
    expect(html).toContain("2 unread");
    expect(count(html, /data-reply-due=/g)).toBe(1);
    expect(html).toContain("Reply within 16 h");
    expect(html).toContain("Awaiting Supplier");
    expect(html).toContain("Converted to RFQ");
    expect(html).toContain("You: Print guide");
    expect(html).toContain(">03:12<");
    expect(html).toContain("22 Nov 2026");
  });
  it("has loading, empty (one CTA) and error states", () => {
    const base = { label: "Inquiries", hrefFor: String, now: NOW };
    expect(renderToStaticMarkup(h(InboxList, { ...base, items: [], loading: true }))).toContain(
      "Loading inquiries",
    );
    expect(
      renderToStaticMarkup(h(InboxList, { ...base, items: [], emptyTitle: "No inquiries yet" })),
    ).toContain("No inquiries yet");
    expect(
      renderToStaticMarkup(h(InboxList, { ...base, items: [], error: "Didn't load." })),
    ).toContain('role="alert"');
  });
});

describe("RfqOpportunityCard", () => {
  const rfq: RfqOpportunity = {
    id: "RFQ-8853",
    status: "published",
    title: "Jute Gift Pouch",
    quantity: 30000,
    unit: "Pieces",
    destinationCountry: "US",
    deadline: "2026-12-12T23:59:59Z",
    postedAt: "2026-11-24T09:00:00Z",
    quoteCount: 0,
    buyer: { country: "US", businessType: "importer", memberSince: 2020, emailVerified: true },
    visibility: "all_verified",
    invited: false,
    matching: true,
    saved: false,
    dismissed: false,
    responseStatus: "not_responded",
    quotable: false,
    quoteLock: { reason: "supplier_not_verified" },
  };
  const props = {
    href: "/supplier/rfqs/RFQ-8853",
    quoteHref: "/q",
    now: NOW,
    verificationHref: "/v",
  };

  it("locks Quote Now with the reason in visible text and a Verification link (BR-VER-13)", () => {
    const html = renderToStaticMarkup(h(RfqOpportunityCard, { rfq, ...props }));
    expect(html).toContain('data-quotable="false"');
    expect(html).toContain('data-locked="supplier_not_verified"');
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain("Get verified to quote.");
    expect(html).toContain('href="/v"');
    expect(html).not.toContain('href="/q"');
  });
  it("no quoteHref (member without supplier.quotations.write) → no Quote Now, no lock note", () => {
    const noQuote = { href: props.href, now: props.now, verificationHref: props.verificationHref };
    for (const r of [rfq, { ...rfq, quotable: true, quoteLock: null }]) {
      const html = renderToStaticMarkup(h(RfqOpportunityCard, { rfq: r, ...noQuote }));
      expect(html).not.toContain("Quote Now");
      expect(html).not.toContain("Get verified to quote.");
      expect(html).toContain("View RFQ");
    }
    const mine = renderToStaticMarkup(
      h(RfqOpportunityCard, {
        rfq: {
          ...rfq,
          responseStatus: "quoted",
          myQuotation: { id: "QT-55102", status: "submitted", version: 1 },
        },
        ...noQuote,
        quotationHref: (id: string) => `/supplier/quotations/${id}`,
      }),
    );
    expect(mine).toContain('href="/supplier/quotations/QT-55102"');
  });
  it("prefers the API lock message", () => {
    const html = renderToStaticMarkup(
      h(RfqOpportunityCard, {
        rfq: {
          ...rfq,
          quoteLock: { reason: "deadline_passed", message: "Quotes closed on 5 Dec." },
        },
        ...props,
      }),
    );
    expect(html).toContain("Quotes closed on 5 Dec.");
    expect(html).not.toContain('href="/v"');
  });
  it("shows the buyer summary only (BR-RFQ-13) and the facts", () => {
    const html = renderToStaticMarkup(h(RfqOpportunityCard, { rfq, ...props }));
    expect(html).toContain("United States · Importer · Member since 2020 · Email verified");
    expect(html).toContain("30,000 Pieces");
    expect(html).toContain("No quotes yet");
    expect(html).toContain("Not responded");
    expect(html).toMatch(/<article[^>]*aria-labelledby/);
  });
  it("quotable → Quote Now link; existing quotation → View Quotation", () => {
    const q = renderToStaticMarkup(
      h(RfqOpportunityCard, { rfq: { ...rfq, quotable: true, quoteLock: null }, ...props }),
    );
    expect(q).toContain('href="/q"');
    expect(q).toContain("Quote Now");
    const mine = renderToStaticMarkup(
      h(RfqOpportunityCard, {
        rfq: {
          ...rfq,
          quotable: true,
          quoteLock: null,
          responseStatus: "quoted",
          myQuotation: { id: "QT-55102", status: "revised", version: 2 },
        },
        ...props,
        quotationHref: (id: string) => `/supplier/quotations/${id}`,
      }),
    );
    expect(mine).toContain('href="/supplier/quotations/QT-55102"');
    expect(mine).toContain("View Quotation");
    expect(mine).toContain("Quoted · QT-55102 v2");
  });
  it("no solid orange on the card (WF-046 outline-brand Quote Now, secondary View Quotation; spec 02; UX-2)", () => {
    const quotable = renderToStaticMarkup(
      h(RfqOpportunityCard, { rfq: { ...rfq, quotable: true, quoteLock: null }, ...props }),
    );
    const locked = renderToStaticMarkup(h(RfqOpportunityCard, { rfq, ...props }));
    const mine = renderToStaticMarkup(
      h(RfqOpportunityCard, {
        rfq: {
          ...rfq,
          responseStatus: "draft_quote",
          myQuotation: { id: "QT-55102", status: "draft", version: 1 },
        },
        ...props,
        quotationHref: (id: string) => `/supplier/quotations/${id}`,
      }),
    );
    for (const html of [quotable, locked, mine])
      expect(html).not.toContain('data-variant="primary"');
    expect(quotable).toContain('data-variant="outline-brand"');
    expect(locked).toContain('data-variant="outline-brand"');
    expect(mine).toContain('data-variant="secondary"');
    expect(mine).toContain("Continue Draft");
  });
  it("dismissed collapses to a line with Undo", () => {
    const html = renderToStaticMarkup(
      h(RfqOpportunityCard, { rfq: { ...rfq, dismissed: true }, ...props, onRestore: noop }),
    );
    expect(html).toContain("is hidden as not interested");
    expect(html).toContain("Undo");
  });
});

describe("trade status badges", () => {
  it("render exact labels with their domain", () => {
    expect(renderToStaticMarkup(h(InquiryStatusBadge, { status: "converted_order" }))).toContain(
      "Converted to Order",
    );
    expect(renderToStaticMarkup(h(RfqStatusBadge, { status: "removed" }))).toContain(
      'data-domain="rfq"',
    );
    expect(renderToStaticMarkup(h(QuotationStatusBadge, { status: "not_selected" }))).toContain(
      "Not Selected",
    );
  });
});
