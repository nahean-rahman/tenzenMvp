/**
 * Server-render checks for the M4 order components A (T4-13). The unit project runs in node (no DOM), so these assert
 * static structure, text and ARIA; interaction, live announcements and widths are covered by
 * e2e/design-system/orders.spec.ts.
 */
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ActivityTimeline, type ActivityEvent } from "./activity-timeline";
import { CheckoutStepper, SupplierDraftCard } from "./checkout";
import { OrderDeadline } from "./order-deadline";
import { OrderLifecycleStepper } from "./order-lifecycle";
import { OrderLinesTable, type OrderLineView } from "./order-lines";
import {
  DisputedChip,
  OrderStatusBadge,
  PaymentStatusBadge,
  ShipmentStatusBadge,
} from "./order-status";

const NOW = Date.parse("2026-11-30T12:00:00Z");
const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;
const render = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);

describe("status badges", () => {
  it("order: spec 08 label, effective cancel (D12), Disputed chip as a flag", () => {
    expect(render(h(OrderStatusBadge, { status: "pending_supplier_acceptance" }))).toContain(
      "Pending Supplier Acceptance",
    );
    const late = render(
      h(OrderStatusBadge, { status: "pending_supplier_acceptance", effectiveStatus: "cancelled" }),
    );
    expect(late).toContain("Cancelled — not accepted in time");
    expect(late).toContain('data-status="cancelled"');
    const disputed = render(h(OrderStatusBadge, { status: "in_transit", hasOpenDispute: true }));
    expect(disputed).toContain("In Transit");
    expect(disputed).toContain('data-signal="disputed"');
    expect(disputed).toContain(">Disputed<");
    expect(render(h(DisputedChip))).toContain('data-tone="error"');
  });
  it("shipment and payment badges; payment without a record shows a dash with text", () => {
    expect(render(h(ShipmentStatusBadge, { status: "customs_cleared" }))).toContain(
      "Customs Cleared",
    );
    expect(render(h(PaymentStatusBadge, { status: "pending_clearance" }))).toContain(
      "Pending Clearance",
    );
    const none = render(h(PaymentStatusBadge, { status: null }));
    expect(none).toContain("No payment record yet");
    expect(none).toContain('aria-hidden="true">—<');
  });
});

describe("OrderLifecycleStepper", () => {
  it("lists all 10 steps with the current one marked and dates as text", () => {
    const html = render(
      h(OrderLifecycleStepper, {
        status: "in_transit",
        reachedAt: { draft: "2026-11-02T09:00:00Z", in_transit: "2026-11-24T09:00:00Z" },
        eta: "2026-12-06",
      }),
    );
    expect(html).toContain('<ol aria-label="Order lifecycle"');
    expect(count(html, /<li /g)).toBe(10);
    expect(count(html, /aria-current="step"/g)).toBe(1);
    expect(html).toMatch(/aria-current="step" data-state="current" data-status="in_transit"/);
    expect(html).toContain("(current step)");
    expect(html).toContain("2 Nov 2026");
    expect(html).toContain("ETA <time");
    expect(html).toContain("6 Dec 2026");
    expect(html).not.toContain("lifecycle-side-state");
  });
  it("On Hold: held step, summary with the paused step and reason", () => {
    const html = render(
      h(OrderLifecycleStepper, {
        status: "on_hold",
        fromStatus: "processing",
        side: { at: "2026-11-25T10:00:00Z", reason: "Payment query from Finance" },
      }),
    );
    expect(html).toContain('data-side-state="on_hold"');
    expect(html).toContain("Paused at Processing until it is released.");
    expect(html).toContain("Payment query from Finance");
    expect(html).toMatch(/aria-current="step" data-state="held"/);
  });
  it("Rejected and effective cancel show their summary and unreached steps", () => {
    const rej = render(
      h(OrderLifecycleStepper, { status: "rejected", side: { reason: "Out of stock" } }),
    );
    expect(rej).toContain(">Rejected<");
    expect(rej).toContain("Rejected here");
    expect(count(rej, /data-state="skipped"/g)).toBe(8);
    const late = render(
      h(OrderLifecycleStepper, {
        status: "pending_supplier_acceptance",
        effectiveStatus: "cancelled",
      }),
    );
    expect(late).toContain("Cancelled — not accepted in time");
    expect(late).toContain("The supplier did not accept within 5 days.");
  });
  it("loading", () => {
    expect(render(h(OrderLifecycleStepper, { status: "draft", loading: true }))).toContain(
      "Loading order lifecycle",
    );
  });
});

const ev = (over: Partial<ActivityEvent>): ActivityEvent => ({
  id: "e",
  kind: "status_changed",
  toStatus: "accepted",
  actor: {
    kind: "supplier",
    name: "Farhana Akter",
    companyName: "Rupsha Jute Mills",
    role: "Owner",
  },
  visibility: "parties",
  occurredAt: "2026-11-03T09:12:00Z",
  ...over,
});

describe("ActivityTimeline", () => {
  const html = render(
    h(ActivityTimeline, {
      label: "Order activity",
      showVisibility: true,
      events: [
        ev({
          id: "3",
          kind: "staff_note",
          visibility: "staff",
          actor: { kind: "staff", name: "Nadia Rahman", role: "Operations" },
          note: "Called the supplier.",
        }),
        ev({
          id: "2",
          kind: "status_changed",
          fromStatus: "pending_supplier_acceptance",
          toStatus: "rejected",
          note: "Out of jute this month.",
        }),
        ev({ id: "1", kind: "auto_confirmed", actor: { kind: "system", name: "System" } }),
      ],
    }),
  );
  it("is a labelled list with actor, role, time and notes as text", () => {
    expect(html).toContain('<ol aria-label="Order activity"');
    expect(html).toContain("Order rejected");
    expect(html).toContain("Farhana Akter</span>, Rupsha Jute Mills (Owner)");
    expect(html).toContain("3 Nov 2026, 09:12");
    expect(html).toContain("Out of jute this month.");
    expect(html).toContain("Delivery confirmed automatically after 7 days");
    expect(html).toContain('role="status" aria-live="polite"');
  });
  it("tags staff-only rows in staff views", () => {
    expect(count(html, /Staff only/g)).toBe(1);
    expect(html).toContain('data-visibility="staff"');
  });
  it("loading, empty and error states", () => {
    expect(
      render(h(ActivityTimeline, { label: "Order activity", events: [], loading: true })),
    ).toContain("Loading order activity");
    expect(render(h(ActivityTimeline, { label: "Order activity", events: [] }))).toContain(
      "No activity yet",
    );
    const err = render(
      h(ActivityTimeline, {
        label: "Order activity",
        events: [],
        error: "Didn't load.",
        onRetry: () => undefined,
      }),
    );
    expect(err).toContain('role="alert"');
    expect(err).toContain("Try Again");
  });
});

describe("OrderDeadline", () => {
  it("chip: short text with the date for screen readers; tone attr", () => {
    const html = render(
      h(OrderDeadline, { kind: "auto_cancel", at: "2026-12-04T09:00:00Z", now: NOW }),
    );
    expect(html).toContain("Auto-cancel in 4 days");
    expect(html).toMatch(
      /<span class="sr-only">, deadline <time dateTime="2026-12-04T09:00:00Z">4 Dec 2026<\/time>/,
    );
    expect(html).toContain('data-deadline-tone="ok"');
  });
  it("inline auto-confirm sentence", () => {
    const html = render(
      h(OrderDeadline, {
        kind: "auto_confirm",
        at: "2026-12-07T10:40:00Z",
        now: NOW,
        variant: "inline",
      }),
    );
    expect(html).toContain("Delivery auto-confirms on 7 Dec 2026 if you take no action.");
  });
});

const line = (over: Partial<OrderLineView>): OrderLineView => ({
  id: "l1",
  name: "Natural Jute Shopping Bag",
  productId: "PRD-4401",
  quantity: 5000,
  unit: "Pieces",
  unitPriceMinor: 145,
  lineTotalMinor: 725000,
  moq: 1000,
  belowMoq: false,
  ...over,
});

describe("OrderLinesTable", () => {
  const lines = [
    line({}),
    line({
      id: "l2",
      name: "Terry Bath Towel 500 GSM",
      productId: "PRD-4420",
      quantity: 1200,
      unitPriceMinor: 295,
      lineTotalMinor: 354000,
      moq: 2000,
      belowMoq: true,
    }),
  ];
  const html = render(
    h(OrderLinesTable, {
      lines,
      currency: "USD",
      label: "Items in ORD-24031",
      shippingMinor: 0,
      shippingNote: "Per agreed incoterm (FOB)",
    }),
  );
  it("renders a real table with column and row headers and minor-unit money", () => {
    expect(html).toContain("<caption");
    expect(html).toContain("Items in ORD-24031");
    expect(count(html, /<th scope="col"/g)).toBe(4);
    expect(html).toContain("$1.45");
    expect(html).toContain("$7,250.00");
    expect(html).toContain("5,000 Pieces");
    expect(html).toMatch(/<th scope="row"[^>]*>Subtotal/);
    expect(html).toContain("$10,790.00");
    expect(html).toContain("Per agreed incoterm (FOB)");
  });
  it("has a card list for narrow widths and a text MOQ warning (B-40 off: still orderable)", () => {
    expect(html).toContain('data-view="cards"');
    expect(html).toContain('<ul aria-label="Items in ORD-24031"');
    expect(count(html, /data-moq="warning"/g)).toBe(2); // table + cards
    expect(html).toContain("Below MOQ (2,000 Pieces).");
    expect(html).toContain("You can still place the order");
    const blocking = render(
      h(OrderLinesTable, { lines, currency: "USD", label: "X", moqMode: "blocking" }),
    );
    expect(blocking).toContain("Increase the quantity to 2,000 Pieces to place this order.");
  });
  it("server totals win; BDT formats with its code", () => {
    const s = render(
      h(OrderLinesTable, {
        lines: [line({ lineTotalMinor: 100 })],
        currency: "BDT",
        label: "X",
        totalMinor: 999,
      }),
    );
    expect(s).toContain("BDT 9.99");
  });
  it("loading, empty and error", () => {
    expect(
      render(h(OrderLinesTable, { lines: [], currency: "USD", label: "Items", loading: true })),
    ).toContain("Loading items");
    expect(render(h(OrderLinesTable, { lines: [], currency: "USD", label: "Items" }))).toContain(
      "No items",
    );
    expect(
      render(h(OrderLinesTable, { lines: [], currency: "USD", label: "Items", error: "Nope" })),
    ).toContain('role="alert"');
  });
});

describe("CheckoutStepper", () => {
  it("3 steps, current marked, compact summary for mobile", () => {
    const html = render(h(CheckoutStepper, { current: "review" }));
    expect(count(html, /<li /g)).toBe(3);
    expect(html).toContain("Cart");
    expect(html).toContain("Review &amp; shipping");
    expect(html).toContain("Payment &amp; confirm");
    expect(html).toMatch(/aria-current="step"/);
    expect(html).toContain("Step 2 of 3");
  });
});

describe("SupplierDraftCard", () => {
  const lines = [
    line({}),
    line({ id: "l2", name: "Terry Bath Towel", belowMoq: true, moq: 2000, quantity: 1200 }),
  ];
  const html = render(
    h(SupplierDraftCard, {
      orderId: "ORD-24031",
      supplier: { name: "Rupsha Jute Mills", verificationLevel: "verified_exporter" },
      lines,
      currency: "USD",
      moveToRfqHref: "/buyer/rfqs/new?from=ORD-24031",
      onRemoveLine: () => undefined,
      onDelete: () => undefined,
    }),
  );
  it("is a labelled section with supplier, badge, lines, subtotal and actions", () => {
    expect(html).toMatch(/<section aria-labelledby="draft-ORD-24031-h"/);
    expect(html).toContain("Rupsha Jute Mills");
    expect(html).toContain("Verified Exporter");
    expect(html).toContain("Subtotal");
    expect(html).toContain("$14,500.00");
    expect(html).toContain('aria-label="Remove Terry Bath Towel"');
    expect(html).toContain("Delete Draft");
  });
  it("MOQ notice with Move to RFQ, no orange fill and no platform fee (B-17)", () => {
    expect(html).toContain("1 item is below the supplier&#x27;s minimum order quantity.");
    expect(html).toContain('href="/buyer/rfqs/new?from=ORD-24031"');
    expect(html).not.toContain('data-variant="primary"');
    expect(html).not.toMatch(/platform fee/i);
  });
});
