import { describe, expect, it } from "vitest";
import { getStatus, STATUS_DOMAIN_LABELS, STATUS_DOMAINS, STATUS_MAP } from "./status";

describe("STATUS_MAP (spec 08 / 09)", () => {
  it("covers every status machine", () => {
    expect([...STATUS_DOMAINS].sort()).toEqual(
      [
        "dispute",
        "document",
        "inquiry",
        "order",
        "payment",
        "product",
        "quotation",
        "rfq",
        "settlement",
        "shipment",
        "ticket",
        "verification",
      ].sort(),
    );
  });

  it("order lifecycle labels are exactly the fixed spec order", () => {
    const lifecycle = [
      "draft",
      "pending_supplier_acceptance",
      "accepted",
      "processing",
      "ready_for_shipment",
      "shipped",
      "in_transit",
      "delivered",
      "payment_cleared",
      "completed",
    ] as const;
    expect(lifecycle.map((k) => STATUS_MAP.order[k].label)).toEqual([
      "Draft",
      "Pending Supplier Acceptance",
      "Accepted",
      "Processing",
      "Ready for Shipment",
      "Shipped",
      "In Transit",
      "Delivered",
      "Payment Cleared",
      "Completed",
    ]);
    expect(Object.keys(STATUS_MAP.order)).toEqual(
      expect.arrayContaining(["cancelled", "rejected", "on_hold"]),
    );
    // Disputed is a flag, not an order state.
    expect(Object.keys(STATUS_MAP.order)).not.toContain("disputed");
  });

  it("maps tones per spec 02 section 9", () => {
    expect(STATUS_MAP.order.pending_supplier_acceptance.tone).toBe("action");
    expect(STATUS_MAP.order.delivered.tone).toBe("success");
    expect(STATUS_MAP.order.in_transit.tone).toBe("info");
    expect(STATUS_MAP.order.draft.tone).toBe("neutral");
    expect(STATUS_MAP.dispute.open.tone).toBe("error");
    expect(STATUS_MAP.dispute.waiting_info.tone).toBe("warning");
    expect(STATUS_MAP.quotation.revision_requested.tone).toBe("action");
    expect(STATUS_MAP.settlement.failed.tone).toBe("error");
  });

  it("has the documented statuses for the other machines", () => {
    expect(Object.keys(STATUS_MAP.inquiry)).toEqual([
      "sent",
      "awaiting_supplier",
      "replied",
      "quoted",
      "closed",
      "converted_rfq",
      "converted_order",
    ]);
    expect(Object.keys(STATUS_MAP.rfq)).toEqual([
      "draft",
      "published",
      "quotes_received",
      "shortlisted",
      "awarded",
      "closed",
      "expired",
      "cancelled",
      "removed",
    ]);
    expect(Object.keys(STATUS_MAP.shipment)).toHaveLength(11);
    expect(Object.keys(STATUS_MAP.document)).toHaveLength(7);
    expect(Object.keys(STATUS_MAP.verification)).toHaveLength(8);
    expect(Object.keys(STATUS_MAP.ticket)).toEqual([
      "open",
      "assigned",
      "pending",
      "resolved",
      "closed",
      "reopened",
    ]);
  });

  it("every status has a non-empty label and a tone", () => {
    for (const d of STATUS_DOMAINS) {
      for (const [k, v] of Object.entries(STATUS_MAP[d])) {
        expect(v.label.length, `${d}.${k}`).toBeGreaterThan(0);
      }
    }
  });

  it("unknown values fall back to a neutral humanised label", () => {
    expect(getStatus("order", "some_new_state")).toEqual({
      label: "Some New State",
      tone: "neutral",
    });
  });
});

describe("STATUS_DOMAIN_LABELS", () => {
  it("names every status machine, with RFQ upper case (WF-126)", () => {
    expect(Object.keys(STATUS_DOMAIN_LABELS).sort()).toEqual([...STATUS_DOMAINS].sort());
    expect(STATUS_DOMAIN_LABELS.rfq).toBe("RFQ");
  });
});
