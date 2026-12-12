/**
 * Server-render checks for the M5 finance, dispute, ticket and SLA components (T5-14). The unit project runs in node
 * (no DOM), so these assert static structure, text and ARIA; interaction (radio-group arrows, the unchanged-fields
 * toggle, live announcements) and widths are for the styleguide e2e spec.
 */
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CaseThread, type CaseMessage } from "./case-thread";
import { CaseTimeline, type CaseEvent } from "./case-timeline";
import {
  DisputeStatusBadge,
  SlaIndicator,
  TicketPriorityBadge,
  TicketStatusBadge,
} from "./case-status";
import { BarChart, ColumnPairChart, LineChart } from "./charts";
import { EvidenceGallery, type EvidenceItem } from "./evidence-gallery";
import {
  ClearanceEligibility,
  MaskedAmount,
  SettlementApprovalChip,
  SettlementStatusBadge,
  TwoPersonApprovalBanner,
} from "./finance-status";
import { JsonDiff } from "./json-diff";
import { KbArticleCard } from "./kb-article-card";
import { NotificationTypeFilter } from "./notification-type-filter";
import { QueueBoard } from "./queue-board";

const NOW = Date.parse("2026-11-24T12:00:00Z");
const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;
const render = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);
const noop = () => undefined;

describe("status and priority badges", () => {
  it("settlement, dispute and ticket badges use the spec labels with a text label and tone", () => {
    expect(render(h(SettlementStatusBadge, { status: "failed" }))).toContain(">Failed<");
    expect(render(h(SettlementStatusBadge, { status: "failed" }))).toContain('data-tone="error"');
    const waiting = render(h(DisputeStatusBadge, { status: "waiting_info" }));
    expect(waiting).toContain("Waiting for Information");
    expect(waiting).toContain('data-domain="dispute"');
    expect(render(h(TicketStatusBadge, { status: "pending" }))).toContain(">Pending<");
  });
  it("priority: word, sr prefix and an arrow icon; urgent error, medium neutral", () => {
    const urgent = render(h(TicketPriorityBadge, { priority: "urgent" }));
    expect(urgent).toContain('<span class="sr-only">Priority: </span>Urgent');
    expect(urgent).toContain('data-tone="error"');
    expect(urgent).toContain("<svg");
    expect(render(h(TicketPriorityBadge, { priority: "medium" }))).toContain('data-tone="neutral"');
  });
});

describe("SlaIndicator (BR-TKT-03)", () => {
  it("at risk: word + time visible, full sentence for screen readers", () => {
    const html = render(
      h(SlaIndicator, { state: "at_risk", dueAt: "2026-11-24T13:10:00Z", now: NOW }),
    );
    expect(html).toContain('data-sla="at_risk"');
    expect(html).toContain('data-tone="warning"');
    expect(html).toContain("At risk");
    expect(html).toContain("1h 10m left");
    expect(html).toContain("Resolution SLA: At risk, 1h 10m left, due 24 Nov 2026 13:10 UTC.");
  });
  it("breached shows time over; paused and met show no clock; text variant", () => {
    const b = render(
      h(SlaIndicator, { state: "breached", dueAt: "2026-11-24T10:00:00Z", now: NOW }),
    );
    expect(b).toContain("Breached");
    expect(b).toContain("2h over");
    expect(b).toContain('data-tone="error"');
    const p = render(h(SlaIndicator, { state: "paused", dueAt: "2026-11-24T10:00:00Z", now: NOW }));
    expect(p).toContain("Paused");
    expect(p).not.toContain("over");
    expect(p).toContain("waiting on the customer");
    const t = render(
      h(SlaIndicator, {
        state: "on_track",
        dueAt: "2026-11-24T17:40:00Z",
        now: NOW,
        variant: "text",
      }),
    );
    expect(t).toContain("text-success-strong");
    expect(t).toContain("5h 40m left");
  });
});

describe("finance components", () => {
  it("MaskedAmount: value, masked (word + reason, no number), missing", () => {
    expect(render(h(MaskedAmount, { amountMinor: 5_420_000, currency: "USD" }))).toContain(
      "$54,200.00",
    );
    const masked = render(h(MaskedAmount, { amountMinor: null, currency: "USD", masked: true }));
    expect(masked).toContain("data-masked");
    expect(masked).toContain("Hidden");
    expect(masked).toContain("does not include access to finance amounts");
    expect(masked).not.toContain("$");
    expect(render(h(MaskedAmount, { amountMinor: null }))).toContain("Not available");
  });
  it("ClearanceEligibility: chip and inline variants", () => {
    const chip = render(
      h(ClearanceEligibility, {
        eligible: false,
        blockedBy: "not_yet",
        eligibleAt: "2026-11-27T09:00:00Z",
      }),
    );
    expect(chip).toContain("Eligible on 27 Nov 2026");
    expect(chip).toContain('data-clearance="not_yet"');
    const held = render(
      h(ClearanceEligibility, { eligible: false, blockedBy: "dispute", variant: "inline" }),
    );
    expect(held).toContain("Held: dispute");
    expect(held).toContain("An open dispute holds clearance");
    expect(render(h(ClearanceEligibility, { eligible: true }))).toContain('data-tone="success"');
  });
  it("TwoPersonApprovalBanner: hidden under the threshold, words for each stage", () => {
    expect(
      render(h(TwoPersonApprovalBanner, { status: "scheduled", requiresSecondApproval: false })),
    ).toBe("");
    const first = { id: "u1", name: "Nusrat Jahan" };
    const mine = render(
      h(TwoPersonApprovalBanner, {
        status: "scheduled",
        requiresSecondApproval: true,
        firstApprovedBy: first,
        firstApprovedAt: "2026-11-24T08:00:00Z",
        viewerId: "u1",
        settlementId: "STL-3310",
      }),
    );
    expect(mine).toContain("Waiting for a second Finance approver");
    expect(mine).toContain("You approved first");
    expect(mine).toContain("24 Nov 2026");
    expect(mine).toContain("1 of 2 approvals");
    expect(mine).toContain('role="status"');
    const theirs = render(
      h(TwoPersonApprovalBanner, {
        status: "scheduled",
        requiresSecondApproval: true,
        firstApprovedBy: first,
        viewerId: "u2",
      }),
    );
    expect(theirs).toContain("Nusrat Jahan approved first");
    expect(theirs).toContain("over $50,000");
    const none = render(
      h(TwoPersonApprovalBanner, { status: "scheduled", requiresSecondApproval: true }),
    );
    expect(none).toContain("Two Finance approvals needed");
    expect(none).toContain("0 of 2 approvals");
    const done = render(
      h(TwoPersonApprovalBanner, {
        status: "processing",
        requiresSecondApproval: true,
        firstApprovedBy: first,
        secondApprovedBy: { id: "u2", name: "Rakib Hossain" },
      }),
    );
    expect(done).toContain("Both approvals recorded");
    expect(done).toContain("Rakib Hossain");
  });
  it("SettlementApprovalChip", () => {
    const chip = render(
      h(SettlementApprovalChip, {
        status: "scheduled",
        requiresSecondApproval: true,
        firstApprovedBy: { id: "u1", name: "N" },
      }),
    );
    expect(chip).toContain("1 of 2 approvals");
    expect(chip).toContain("2nd approval needed");
  });
});

const EVIDENCE: EvidenceItem[] = [
  {
    id: "ev1",
    fileName: "carton-count.jpg",
    contentType: "image/jpeg",
    sizeBytes: 2_400_000,
    contentUrl: "/api/v1/files/ev1",
    thumbnailUrl: "/api/v1/files/ev1?thumb=1",
    uploadedBy: { name: "Emma Schneider", party: "buyer", companyName: "Hamburg Home GmbH" },
    note: "280 cartons, not 300.",
    createdAt: "2026-11-23T09:00:00Z",
  },
  {
    id: "ev2",
    fileName: "loading-tally.pdf",
    contentType: "application/pdf",
    sizeBytes: 300_000,
    contentUrl: "/api/v1/files/ev2",
    uploadedBy: { name: "Arif Chowdhury", party: "supplier" },
    createdAt: "2026-11-23T11:00:00Z",
  },
];

describe("EvidenceGallery", () => {
  it("file links open a new tab and say so; party as text; note", () => {
    const html = render(h(EvidenceGallery, { items: EVIDENCE, label: "Evidence for DSP-0107" }));
    expect(html).toContain('<ul aria-label="Evidence for DSP-0107"');
    expect(count(html, /target="_blank" rel="noopener noreferrer"/g)).toBe(2);
    expect(count(html, /\(opens in a new tab\)/g)).toBe(2);
    expect(html).toContain('alt=""');
    expect(html).toContain(">Buyer<");
    expect(html).toContain(">Supplier<");
    expect(html).toContain("280 cartons, not 300.");
    expect(html).toContain("PDF");
  });
  it("groups by party with headings; empty, loading, error", () => {
    const grouped = render(
      h(EvidenceGallery, { items: EVIDENCE, label: "Evidence", groupBy: "party" }),
    );
    expect(grouped).toContain("Buyer evidence");
    expect(grouped).toContain("Supplier evidence");
    expect(count(grouped, /<h3 /g)).toBe(2);
    expect(render(h(EvidenceGallery, { items: [], label: "Evidence" }))).toContain(
      "No evidence yet",
    );
    expect(render(h(EvidenceGallery, { items: [], label: "Evidence", loading: true }))).toContain(
      'aria-busy="true"',
    );
    expect(
      render(h(EvidenceGallery, { items: [], label: "Evidence", error: "Failed.", onRetry: noop })),
    ).toContain('role="alert"');
  });
});

const MESSAGES: CaseMessage[] = [
  {
    id: "m1",
    body: "We counted 280 cartons, not 300.",
    party: "buyer",
    sender: { name: "Emma Schneider", companyName: "Hamburg Home GmbH" },
    isInternal: false,
    isMine: false,
    createdAt: "2026-11-23T09:00:00Z",
    attachments: [{ uploadId: "u1", fileName: "count.jpg", contentUrl: "/f/u1", sizeBytes: 1000 }],
  },
  {
    id: "m2",
    body: "Our loading tally shows 300 cartons.",
    party: "supplier",
    sender: { name: "Arif Chowdhury", companyName: "Ananta Apparels" },
    isInternal: false,
    isMine: false,
    createdAt: "2026-11-23T10:00:00Z",
  },
  {
    id: "m3",
    body: "Weight certificate supports the supplier.",
    party: "staff",
    sender: { name: "Sadia Rahman", role: "Disputes" },
    isInternal: true,
    isMine: true,
    createdAt: "2026-11-24T08:00:00Z",
  },
];

describe("CaseThread (BR-DSP-07)", () => {
  it("staff view: party tags, internal note styled and labelled, day separators, attachments", () => {
    const html = render(
      h(CaseThread, { messages: MESSAGES, label: "Case conversation", viewer: "staff" }),
    );
    expect(html).toContain('<section aria-label="Case conversation"');
    expect(html).toContain('data-party="buyer"');
    expect(html).toContain('data-party="supplier"');
    expect(html).toContain('data-kind="note"');
    expect(html).toContain("Internal note — staff only, never shown to the parties");
    expect(html).toContain("border-dashed border-caution bg-caution-tint");
    expect(html).toContain('aria-label="Internal note from You, Tenzen, 24 Nov 2026, 08:00"');
    expect(count(html, /data-kind="day"/g)).toBe(2);
    expect(html).toContain('download="count.jpg"');
    expect(html).toContain('role="status" aria-live="polite"');
  });
  it("party view never renders internal notes; empty, loading, error", () => {
    const html = render(h(CaseThread, { messages: MESSAGES, label: "Case", viewer: "party" }));
    expect(html).not.toContain("Weight certificate");
    expect(html).not.toContain("Internal note");
    expect(render(h(CaseThread, { messages: [], label: "Case", viewer: "party" }))).toContain(
      "No messages yet",
    );
    expect(
      render(h(CaseThread, { messages: [], label: "Case", viewer: "staff", loading: true })),
    ).toContain("Loading messages");
    expect(
      render(h(CaseThread, { messages: [], label: "Case", viewer: "staff", error: "x" })),
    ).toContain('role="alert"');
  });
});

describe("CaseTimeline", () => {
  const events: CaseEvent[] = [
    {
      id: "e2",
      kind: "escalated",
      metadata: { target: "finance" },
      actor: { kind: "staff", name: "Sadia Rahman", role: "Support" },
      visibility: "staff",
      note: "Payout timing question.",
      occurredAt: "2026-11-24T09:00:00Z",
    },
    {
      id: "e1",
      kind: "status_changed",
      fromStatus: null,
      toStatus: "open",
      actor: { kind: "buyer", name: "Emma Schneider" },
      occurredAt: "2026-11-23T09:00:00Z",
    },
  ];
  it("ticket titles from the ticket vocabulary, staff-only tag, notes", () => {
    const html = render(
      h(CaseTimeline, { entity: "ticket", events, label: "Ticket activity", showVisibility: true }),
    );
    expect(html).toContain('<ol aria-label="Ticket activity"');
    expect(html).toContain("Escalated to Finance");
    expect(html).toContain("Ticket created");
    expect(html).toContain("Staff only");
    expect(html).toContain("Payout timing question.");
  });
  it("dispute titles and dispute empty text", () => {
    const html = render(
      h(CaseTimeline, { entity: "dispute", events: events.slice(1), label: "Dispute activity" }),
    );
    expect(html).toContain("Dispute opened");
    expect(
      render(h(CaseTimeline, { entity: "dispute", events: [], label: "Dispute activity" })),
    ).toContain("Changes to this dispute will appear here.");
  });
});

describe("charts", () => {
  it("BarChart: figure with heading, one row per datum with the value as text, token bar colour", () => {
    const html = render(
      h(BarChart, {
        title: "Tickets by category",
        data: [
          { label: "Order", value: 12, href: "/support/tickets?category=order" },
          { label: "Payment & settlement", value: 4 },
        ],
      }),
    );
    expect(html).toContain("<figure");
    expect(html).toContain("Tickets by category</h3>");
    expect(count(html, /<li /g)).toBe(2);
    expect(html).toContain(">12<");
    expect(html).toContain("bg-slate-teal-700");
    expect(html).not.toContain("brand-orange");
    expect(html).toContain('href="/support/tickets?category=order"');
  });
  it("LineChart: legend names the pattern, SVG hidden from AT, data table disclosure", () => {
    const html = render(
      h(LineChart, {
        title: "Invoiced vs cleared",
        xLabels: ["Sep", "Oct", "Nov"],
        series: [
          { name: "Invoiced", values: [10, 20, 30] },
          { name: "Cleared", values: [5, null, 25] },
        ],
      }),
    );
    expect(html).toContain('aria-label="Legend"');
    expect(html).toContain("(Solid line)");
    expect(html).toContain("(Dashed line)");
    expect(html).toContain("stroke-brand-orange");
    expect(html).toContain('stroke-dasharray="6 4"');
    expect(html).toMatch(/<div class="flex min-w-0 gap-2" aria-hidden="true">/);
    expect(html).toContain("<summary");
    expect(html).toContain("Show data table");
    expect(html).toContain('<th scope="row"');
    expect(html).toContain(">—<");
  });
  it("ColumnPairChart (WF-070 on-time): legend, two token-coloured columns per period, hidden plot, data table", () => {
    const html = render(
      h(ColumnPairChart, {
        title: "On-time Performance",
        series: ["On time", "Delayed"],
        data: [
          { label: "W46", values: [4, 1] },
          { label: "W47", values: [0, 0] },
        ],
      }),
    );
    expect(html).toContain('data-testid="column-pair-chart"');
    expect(html).toContain('aria-label="Legend"');
    expect(count(html, /data-series="0"/g)).toBe(2);
    expect(count(html, /data-series="1"/g)).toBe(2);
    expect(html).toContain("bg-slate-teal-700");
    expect(html).toContain("bg-brand-orange");
    expect(html).toContain('height:0%');
    expect(html).toContain("Show data table");
    expect(html).toMatch(/<th scope="row"[^>]*>W46<\/th><td[^>]*>4<\/td><td[^>]*>1<\/td>/);
    expect(render(h(ColumnPairChart, { title: "T", series: ["A", "B"], data: [], emptyText: "None" }))).toContain("None");
  });
  it("chart states: loading, error, empty", () => {
    expect(render(h(BarChart, { title: "T", data: [], loading: true }))).toContain(
      'aria-busy="true"',
    );
    expect(render(h(BarChart, { title: "T", data: [], error: "x" }))).toContain('role="alert"');
    expect(
      render(h(LineChart, { title: "T", xLabels: [], series: [{ name: "a", values: [] }] })),
    ).toContain("No data for this period yet.");
  });
});

describe("JsonDiff (AUD-02)", () => {
  const before = {
    status: "scheduled",
    amount: { masked: true, currency: "USD" },
    ref: null,
    note: "a",
  };
  const after = {
    status: "processing",
    amount: { masked: true, currency: "USD" },
    ref: "BEFTN-1",
    note: "a",
  };
  it("changed rows only by default, words + del/ins, masked as Hidden, toggle for unchanged", () => {
    const html = render(h(JsonDiff, { before, after, label: "Changes in STL-3310" }));
    expect(html).toContain("<caption");
    expect(html).toContain("Changes in STL-3310");
    expect(html).toContain('<th scope="row"');
    expect(html).toContain(">Changed<");
    expect(html).toContain("<del");
    expect(html).toContain("<ins");
    expect(html).toContain(">Empty<");
    expect(html).not.toContain(">Amount<");
    expect(html).toContain("Show 2 unchanged fields");
    expect(html).toContain('aria-expanded="false"');
    const all = render(h(JsonDiff, { before, after, label: "x", defaultShowUnchanged: true }));
    expect(all).toContain("Hidden");
    expect(all).toContain("Hide unchanged fields");
  });
  it("no data / no changes", () => {
    expect(render(h(JsonDiff, { before: null, after: null, label: "x" }))).toContain(
      "No field data recorded",
    );
    expect(render(h(JsonDiff, { before: { a: 1 }, after: { a: 1 }, label: "x" }))).toContain(
      "No fields changed.",
    );
  });
});

describe("NotificationTypeFilter (05 §13)", () => {
  it("radio group with All + the supplier set, one tab stop, unread counts", () => {
    const html = render(
      h(NotificationTypeFilter, {
        value: "orders",
        onValueChange: noop,
        unreadCounts: { orders: 3 },
      }),
    );
    expect(html).toContain('role="radiogroup" aria-label="Filter notifications by type"');
    expect(count(html, /role="radio"/g)).toBe(8);
    expect(count(html, /tabindex="0"/g)).toBe(1);
    expect(html).toMatch(/aria-checked="true" tabindex="0" data-type="orders"/);
    expect(html).toContain(", 3 unread");
    for (const t of [
      "All",
      "Verification",
      "Products",
      "Inquiries",
      "RFQs",
      "Orders",
      "Shipments",
      "Payments",
    ])
      expect(html).toContain(`>${t}`);
  });
});

describe("QueueBoard (WF-080)", () => {
  it("category sections with counts, ticket links, priority and SLA, agent load as text", () => {
    const html = render(
      h(QueueBoard, {
        now: NOW,
        groups: [
          {
            category: "order",
            count: 3,
            href: "/support/tickets?view=unassigned&category=order",
            tickets: [
              {
                id: "TKT-8840",
                subject: "Delivery photos",
                priority: "high",
                href: "/support/tickets/TKT-8840",
                requester: { name: "Emma Schneider", kind: "buyer" },
                sla: { state: "at_risk", dueAt: "2026-11-24T13:00:00Z" },
              },
            ],
          },
          { category: "feedback", count: 0, tickets: [] },
        ],
        agents: [
          { id: "a1", name: "Sadia Rahman", openCount: 9 },
          { id: "a2", name: "Tanvir Islam", openCount: 4, capacity: 20 },
        ],
      }),
    );
    expect(html).toContain("Unassigned by category");
    expect(html).toContain(">Order</h3>");
    expect(html).toContain("3 unassigned");
    expect(html).not.toContain('data-category="feedback"');
    expect(html).toContain('href="/support/tickets/TKT-8840"');
    expect(html).toContain("Emma Schneider · Buyer");
    expect(html).toContain('data-priority="high"');
    expect(html).toContain('data-sla="at_risk"');
    expect(html).toContain("View all 3 Order tickets");
    expect(html).toContain("Agent load");
    expect(html).toContain("9 open");
    expect(html).toContain("4 of 20 open");
  });
  it("empty, loading and error", () => {
    expect(render(h(QueueBoard, { groups: [], agents: [] }))).toContain(
      "No tickets in this view. Nice work.",
    );
    expect(render(h(QueueBoard, { groups: [], agents: [], loading: true }))).toContain(
      "Loading queues",
    );
    expect(render(h(QueueBoard, { groups: [], agents: [], error: "x" }))).toContain('role="alert"');
  });
});

describe("KbArticleCard", () => {
  const article = {
    id: "kb1",
    title: "How to confirm delivery",
    excerpt: "Confirm delivery from the order page.",
    category: "Orders",
    status: "published" as const,
    updatedAt: "2026-11-20T00:00:00Z",
    href: "/support/kb/kb1",
  };
  it("title is the one link; status word; date format; insert-link button outside the link", () => {
    const html = render(h(KbArticleCard, { article, showStatus: true, onInsertLink: noop }));
    expect(count(html, /<a /g)).toBe(1);
    expect(html).toContain('href="/support/kb/kb1"');
    expect(html).toContain(">Published<");
    expect(html).toContain("20 Nov 2026");
    expect(html).toContain(
      'aria-label="Insert link to &quot;How to confirm delivery&quot; into the reply"',
    );
    expect(html).toMatch(/<\/a><\/h3>/);
  });
  it("UX-M6-7: below md the (possibly wrapping) title link is a 44 px block, not a centred ::after box", () => {
    const html = render(h(KbArticleCard, { article }));
    const link = /<a [^>]*class="([^"]*)"/.exec(html)?.[1] ?? "";
    expect(link.split(" ")).toEqual(expect.arrayContaining(["max-md:block", "max-md:min-h-11"]));
    expect(link).not.toContain("max-md:after:");
  });
  it("compact hides the excerpt", () => {
    expect(render(h(KbArticleCard, { article, variant: "compact" }))).not.toContain(
      "Confirm delivery from the order page.",
    );
  });
});
