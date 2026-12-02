/**
 * Server-render checks for the M4 shipment and document components B (T4-14). Dialogs render in a portal (nothing on
 * the server), so DeliveryConfirmDialog and OrderActionDialog are covered by e2e/design-system/fulfilment.spec.ts with
 * the interactions, live announcements and widths.
 */
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DocumentList, type DocumentItem } from "./document-list";
import { ExceptionChip } from "./exception-chip";
import { KpiTile, KpiTileGrid } from "./kpi-tile";
import { ShipmentDelayFields, ShipmentEventFields } from "./shipment-event-fields";
import { MANUAL_TRACKING_NOTE, ShipmentTracker, type TrackerShipment } from "./shipment-tracker";

const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;
const render = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);
const noop = () => undefined;

const SHIPMENT: TrackerShipment = {
  id: "SHP-7741",
  orderId: "ORD-24018",
  status: "in_transit",
  method: "sea_fcl",
  carrierName: "Maersk Line",
  trackingNumber: "MAEU-224518",
  trackingUrl: "https://example.test/track/MAEU-224518",
  origin: "Chattogram, BD",
  destination: "Hamburg, DE",
  eta: "2026-12-06",
  newEta: "2026-12-12",
  delayed: true,
  delayReason: "port_congestion",
  delayNote: "Berth queue at Colombo.",
  missingTracking: false,
};

const EVENTS = [
  {
    id: "e1",
    status: "picked_up",
    location: "Narsingdi",
    occurredAt: "2026-11-21T09:10:00Z",
    source: "supplier" as const,
    author: "Farhana Akter",
  },
  {
    id: "e2",
    status: "departed",
    location: "Chattogram port",
    occurredAt: "2026-11-23T04:20:00Z",
    source: "supplier" as const,
  },
  {
    id: "e3",
    status: "in_transit",
    occurredAt: "2026-11-24T08:00:00Z",
    source: "admin" as const,
    note: "Transshipment at Colombo.",
  },
];

describe("ShipmentTracker", () => {
  const html = render(h(ShipmentTracker, { shipment: SHIPMENT, events: EVENTS }));
  it("labels the section with the shipment id and shows the status", () => {
    expect(html).toMatch(/<section aria-labelledby="shp-SHP-7741-h"/);
    expect(html).toContain("SHP-7741");
    expect(html).toContain("In Transit");
  });
  it("shows carrier, tracking number with an external carrier link, method, route and the new ETA", () => {
    expect(html).toContain("Maersk Line");
    expect(html).toContain("MAEU-224518");
    expect(html).toMatch(
      /href="https:\/\/example.test\/track\/MAEU-224518" target="_blank" rel="noopener noreferrer"/,
    );
    expect(html).toContain("(opens in a new tab)");
    expect(html).toContain("Sea freight (FCL)");
    expect(html).toContain("12 Dec 2026");
    expect(html).toContain("Was <time");
    expect(html).toContain("Chattogram, BD");
  });
  it("flags in text: Delayed with the BR-SHP-03 reason, delay note", () => {
    expect(html).toContain('<ul aria-label="Shipment flags"');
    expect(html).toContain('data-signal="shipment_delayed"');
    expect(html).toContain("Port congestion");
    expect(html).toContain("Berth queue at Colombo.");
    expect(html).not.toContain('data-signal="missing_tracking"');
  });
  it("events oldest first, the latest Current, with time, author and note; D-02 note", () => {
    expect(count(html, /aria-current="step"/g)).toBe(1);
    expect(html).toMatch(/aria-current="step" data-status="in_transit"/);
    expect(html).toContain('Picked Up<span class="font-normal"> — Narsingdi');
    expect(html).toContain("21 Nov 2026, 09:10");
    expect(html).toContain("Farhana Akter");
    expect(html).toContain("Tenzen Operations");
    expect(html).toContain("Transshipment at Colombo.");
    expect(html).toContain(MANUAL_TRACKING_NOTE);
    expect(html).toContain('role="status" aria-live="polite"');
  });
  it("missing tracking, no events, loading and error", () => {
    const missing = render(
      h(ShipmentTracker, {
        shipment: {
          ...SHIPMENT,
          trackingNumber: null,
          trackingUrl: null,
          delayed: false,
          missingTracking: true,
        },
        events: [],
      }),
    );
    expect(missing).toContain("Missing Tracking");
    expect(missing).toContain("Not added yet");
    expect(missing).toContain("No tracking events yet");
    expect(render(h(ShipmentTracker, { events: [], loading: true }))).toContain("Loading shipment");
    expect(
      render(h(ShipmentTracker, { events: [], error: "Didn't load.", onRetry: noop })),
    ).toContain('role="alert"');
  });
});

describe("ShipmentEventFields / ShipmentDelayFields", () => {
  it("labelled fields with required marks and the resulting order status", () => {
    const html = render(
      h(ShipmentEventFields, {
        value: { status: "in_transit", date: "2026-11-30", time: "09:30", location: "", note: "" },
        onChange: noop,
        statusOptions: ["in_transit", "arrived"],
        resultingOrderStatus: (s: string) => (s === "in_transit" ? "in_transit" : null),
      }),
    );
    expect(html).toContain(">New status");
    expect(html).toContain(">Time (UTC)");
    expect(html).toContain("(optional)");
    expect(html).toContain("The order moves to <strong");
    expect(html).toContain(">In Transit</strong>");
  });
  it("shows errors only after a submit attempt (blur-first)", () => {
    const props = {
      value: { status: "", date: "", time: "", location: "", note: "" },
      onChange: noop,
      statusOptions: ["in_transit"],
      errors: { status: "Choose the new shipment status." },
    };
    expect(render(h(ShipmentEventFields, props))).not.toContain("Choose the new shipment status.");
    expect(render(h(ShipmentEventFields, { ...props, showAllErrors: true }))).toContain(
      "Choose the new shipment status.",
    );
  });
  it("delay: note becomes required for Other", () => {
    const other = render(
      h(ShipmentDelayFields, { value: { reason: "other", newEta: "", note: "" }, onChange: noop }),
    );
    expect(other).toContain(">New estimated arrival");
    expect(other).not.toContain("(optional)");
    const weather = render(
      h(ShipmentDelayFields, {
        value: { reason: "weather", newEta: "", note: "" },
        onChange: noop,
      }),
    );
    expect(weather).toContain("(optional)");
  });
});

const doc = (over: Partial<DocumentItem>): DocumentItem => ({
  id: "d",
  kind: "bl",
  fileName: "bl-224518.pdf",
  sizeBytes: 482_000,
  contentUrl: "/api/v1/uploads/u1/content",
  attachedTo: "shipment",
  shipmentId: "SHP-7741",
  uploadedBy: { name: "Farhana Akter", companyName: "Rupsha Jute Mills" },
  uploadedAt: "2026-11-23T10:00:00Z",
  ...over,
});

describe("DocumentList", () => {
  const html = render(
    h(DocumentList, {
      label: "Order documents",
      archiveUrl: "/api/v1/buyer/orders/ORD-24018/documents/archive",
      showAttachment: true,
      documents: [
        doc({ id: "b1", uploadedAt: "2026-11-22T10:00:00Z", fileName: "bl-draft.pdf" }),
        doc({ id: "b2" }),
        doc({
          id: "p1",
          kind: "pi",
          fileName: "pi.pdf",
          attachedTo: "order",
          shipmentId: null,
          uploadedAt: "2026-11-03T10:00:00Z",
        }),
        doc({
          id: "o1",
          kind: "other",
          label: "Phytosanitary certificate",
          fileName: "phyto.pdf",
          uploadedAt: "2026-11-20T10:00:00Z",
        }),
      ],
    }),
  );
  it("one row per kind with the latest version, earlier versions behind a disclosure", () => {
    expect(html).toContain('<ul aria-label="Order documents"');
    expect(count(html, /data-kind="/g)).toBe(3);
    expect(html).toContain("Bill of lading");
    expect(html).toContain(">v2<");
    expect(html).toContain("Earlier versions (1)");
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("Phytosanitary certificate");
    expect(html).toContain("Proforma invoice");
  });
  it("named download links, sizes, uploader, date and the zip", () => {
    expect(html).toContain('aria-label="Download Bill of lading v2, bl-224518.pdf"');
    expect(html).toContain('download="bl-224518.pdf"');
    expect(html).toContain("471 KB");
    expect(html).toContain("Farhana Akter, Rupsha Jute Mills");
    expect(html).toContain("23 Nov 2026");
    expect(html).toContain("Download All (.zip)");
    expect(html).toContain("SHP-7741");
  });
  it("add form: kinds, PDF ≤ 20 MB upload zone, no orange fill", () => {
    const withUpload = render(
      h(DocumentList, {
        label: "Order documents",
        documents: [],
        upload: {
          kinds: ["pi", "ci"],
          onUpload: async () => ({ id: "u" }),
          onAdd: async () => undefined,
        },
      }),
    );
    expect(withUpload).toContain("No documents yet");
    expect(withUpload).toContain("Add a document");
    expect(withUpload).toContain(">Document type");
    expect(withUpload).toContain("20 MB");
    expect(withUpload).not.toContain('data-variant="primary"');
  });
  it("loading and error", () => {
    expect(
      render(h(DocumentList, { label: "Order documents", documents: [], loading: true })),
    ).toContain("Loading order documents");
    expect(
      render(h(DocumentList, { label: "Order documents", documents: [], error: "x" })),
    ).toContain('role="alert"');
  });
});

describe("ExceptionChip", () => {
  it("text label, icon and optional detail; never colour only", () => {
    const html = render(h(ExceptionChip, { signal: "missing_tracking" }));
    expect(html).toContain("Missing Tracking");
    expect(html).toContain('data-tone="warning"');
    const d = render(h(ExceptionChip, { signal: "shipment_exception", detail: "Customs hold" }));
    expect(d).toContain("Exception");
    expect(d).toContain("Customs hold");
    expect(render(h(ExceptionChip, { signal: "disputed" }))).toContain('data-tone="error"');
  });
});

describe("KpiTile", () => {
  it("label, grouped value, delta with arrow and text; link when href", () => {
    const html = render(
      h(KpiTileGrid, {
        label: "Your activity",
        children: [
          h(
            "li",
            { key: "a" },
            h(KpiTile, {
              label: "Active orders",
              value: 1204,
              href: "/buyer/orders",
              delta: { direction: "up", text: "2 this week" },
            }),
          ),
        ],
      }),
    );
    expect(html).toContain('<ul aria-label="Your activity"');
    expect(html).toContain('href="/buyer/orders"');
    expect(html).toContain("Active orders");
    expect(html).toContain("1,204");
    expect(html).toContain("Up: </span>2 this week");
    expect(html).toContain('data-delta="up"');
  });
  it("loading keeps the tile; error shows a dash and the message, not a link", () => {
    const l = render(h(KpiTile, { label: "Open RFQs", value: 0, loading: true }));
    expect(l).toContain('aria-busy="true"');
    expect(l).toContain("Loading");
    const e = render(
      h(KpiTile, { label: "Open RFQs", value: 0, href: "/x", error: "Couldn't load" }),
    );
    expect(e).toContain("Couldn&#x27;t load");
    expect(e).not.toContain('href="/x"');
  });
});
