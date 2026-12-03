import { readFileSync } from "node:fs";
import { ORDER_STATUSES, PAYMENT_STATUSES, SHIPMENT_STATUSES } from "@tenzen/shared";
import { describe, expect, it } from "vitest";
import { STATUS_MAP } from "../status";
import { REASON_PRESETS, reasonPreset, reasonTitle } from "./messaging";
import {
  DELIVERY_CONDITIONS,
  ORDER_DOCUMENT_KIND_LABELS,
  ORDER_EVENT_KINDS,
  ORDER_LIFECYCLE,
  ORDER_SIGNALS,
  SHIPMENT_DELAY_REASON_LABELS,
  SHIPMENT_METHOD_LABELS,
  describeOrderEvent,
  documentVersions,
  effectiveEta,
  lifecycleSteps,
  orderDeadlineState,
  orderEventGroup,
  orderSideState,
  orderTotals,
  reachedAtFromOrder,
  shipmentEventInstant,
  validateShipmentDelay,
  validateShipmentEvent,
} from "./orders";

const NOW = Date.parse("2026-11-30T12:00:00Z");
const openapi = readFileSync(new URL("../../../../docs/api/openapi.yaml", import.meta.url), "utf8");

/** Enum values of a component schema in docs/api/openapi.yaml (inline `enum: [...]`). */
function contractEnum(schema: string): string[] {
  const start = openapi.indexOf(`\n    ${schema}:\n`);
  expect(start, `${schema} in openapi.yaml`).toBeGreaterThan(-1);
  const block = `${openapi.slice(start + 1, start + 3000).split(/\n {4}[A-Z]\w+:\n/)[0]!}\n`;
  const inline = /enum: \[([^\]]+)\]/.exec(block);
  return inline ? inline[1]!.split(",").map((s) => s.trim()) : [];
}

describe("labels match the M4 contract and the status machines", () => {
  it("order, shipment and payment badges cover every machine status", () => {
    expect(Object.keys(STATUS_MAP.order).sort()).toEqual([...ORDER_STATUSES].sort());
    expect(Object.keys(STATUS_MAP.shipment).sort()).toEqual([...SHIPMENT_STATUSES].sort());
    expect(Object.keys(STATUS_MAP.payment).sort()).toEqual([...PAYMENT_STATUSES].sort());
  });
  it("lifecycle is the fixed CLAUDE.md order; side states are the rest", () => {
    expect(ORDER_LIFECYCLE.map((s) => STATUS_MAP.order[s].label)).toEqual([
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
  });
  it("method, delay reason, condition, document kind and signal keys equal the contract enums", () => {
    expect(Object.keys(SHIPMENT_METHOD_LABELS)).toEqual(contractEnum("ShipmentMethod"));
    expect(Object.keys(SHIPMENT_DELAY_REASON_LABELS)).toEqual(contractEnum("ShipmentDelayReason"));
    expect(Object.values(SHIPMENT_DELAY_REASON_LABELS)).toEqual([
      "Port congestion",
      "Vessel delay",
      "Customs",
      "Weather",
      "Production delay",
      "Other",
    ]);
    expect(Object.keys(DELIVERY_CONDITIONS)).toEqual(contractEnum("DeliveryCondition"));
    expect(Object.keys(ORDER_DOCUMENT_KIND_LABELS)).toEqual(contractEnum("OrderDocumentKind"));
    expect(Object.keys(ORDER_SIGNALS).sort()).toEqual(contractEnum("OrderSignal").sort());
  });
});

describe("lifecycleSteps", () => {
  it("marks done, current and upcoming for a lifecycle status", () => {
    const { steps, side, activeIndex } = lifecycleSteps({
      status: "in_transit",
      reachedAt: { draft: "2026-11-02T08:00:00Z", in_transit: "2026-11-24T08:00:00Z" },
    });
    expect(side).toBeNull();
    expect(activeIndex).toBe(6);
    expect(steps.map((s) => s.state)).toEqual([
      "done",
      "done",
      "done",
      "done",
      "done",
      "done",
      "current",
      "upcoming",
      "upcoming",
      "upcoming",
    ]);
    expect(steps[0]!.at).toBe("2026-11-02T08:00:00Z");
  });
  it("Completed is all done", () => {
    expect(lifecycleSteps({ status: "completed" }).steps.every((s) => s.state === "done")).toBe(
      true,
    );
  });
  it("On Hold pauses at fromStatus", () => {
    const { steps, side } = lifecycleSteps({ status: "on_hold", fromStatus: "processing" });
    expect(side).toBe("on_hold");
    expect(steps[3]!.state).toBe("held");
    expect(steps[4]!.state).toBe("upcoming");
  });
  it("Rejected stops at Pending Supplier Acceptance; the rest is not reached", () => {
    const { steps } = lifecycleSteps({ status: "rejected" });
    expect(steps[1]!.state).toBe("stopped");
    expect(steps[2]!.state).toBe("skipped");
  });
  it("Cancelled stops at the last dated step, or fromStatus", () => {
    expect(
      lifecycleSteps({
        status: "cancelled",
        reachedAt: {
          draft: "2026-11-01T00:00:00Z",
          pending_supplier_acceptance: "2026-11-02T00:00:00Z",
        },
      }).activeIndex,
    ).toBe(1);
    expect(lifecycleSteps({ status: "cancelled", fromStatus: "accepted" }).steps[2]!.state).toBe(
      "stopped",
    );
    expect(lifecycleSteps({ status: "cancelled" }).steps[0]!.state).toBe("stopped");
  });
  it("effective cancel (D12) stops at Pending Supplier Acceptance", () => {
    const r = lifecycleSteps({
      status: "pending_supplier_acceptance",
      effectiveStatus: "cancelled",
    });
    expect(r.side).toBe("cancelled");
    expect(r.steps[1]!.state).toBe("stopped");
    expect(orderSideState("pending_supplier_acceptance", "pending_supplier_acceptance")).toBeNull();
  });
  it("reachedAtFromOrder maps OrderCore timestamps", () => {
    expect(
      reachedAtFromOrder({ createdAt: "a", submittedAt: "b", acceptedAt: "c", deliveredAt: "d" }),
    ).toMatchObject({
      draft: "a",
      pending_supplier_acceptance: "b",
      accepted: "c",
      delivered: "d",
      shipped: null,
    });
  });
});

describe("orderDeadlineState", () => {
  it("auto-cancel counts days up and turns caution / urgent", () => {
    const s = orderDeadlineState("auto_cancel", "2026-12-04T09:00:00Z", NOW)!;
    expect(s.short).toBe("Auto-cancel in 4 days");
    expect(s.tone).toBe("ok");
    expect(s.sentence).toContain("4 Dec 2026");
    expect(orderDeadlineState("auto_cancel", "2026-12-02T00:00:00Z", NOW)!.tone).toBe("soon");
    const urgent = orderDeadlineState("auto_cancel", "2026-11-30T17:00:00Z", NOW)!;
    expect(urgent).toMatchObject({ tone: "urgent", short: "Auto-cancel in 5 h" });
    expect(orderDeadlineState("auto_cancel", "2026-11-30T12:20:00Z", NOW)!.short).toBe(
      "Auto-cancel in 20 min",
    );
    expect(orderDeadlineState("auto_cancel", "2026-11-29T00:00:00Z", NOW)!).toMatchObject({
      tone: "passed",
      short: "Not accepted in time",
    });
  });
  it("auto-confirm words the sentence per viewer", () => {
    expect(orderDeadlineState("auto_confirm", "2026-12-07T10:40:00Z", NOW)!.sentence).toBe(
      "Delivery auto-confirms on 7 Dec 2026 if you take no action.",
    );
    expect(
      orderDeadlineState("auto_confirm", "2026-12-07T10:40:00Z", NOW, "supplier")!.sentence,
    ).toContain("unless the buyer confirms first");
    expect(orderDeadlineState("auto_confirm", "bad", NOW)).toBeNull();
  });
});

describe("money and misc helpers", () => {
  it("orderTotals sums minor units exactly", () => {
    expect(orderTotals(["725000", 1n, 2], 0)).toEqual({
      subtotal: 725003n,
      shipping: 0n,
      total: 725003n,
    });
    expect(orderTotals([9_007_199_254_740_991n, 1n], "10").total).toBe(9_007_199_254_741_002n);
  });
  it("effectiveEta prefers the new ETA", () => {
    expect(effectiveEta({ eta: "2026-12-06", newEta: "2026-12-12" })).toBe("2026-12-12");
    expect(effectiveEta({ eta: "2026-12-06" })).toBe("2026-12-06");
  });
  it("documentVersions numbers each kind (and Other label) oldest first", () => {
    const v = documentVersions([
      { id: "b", kind: "bl", uploadedAt: "2026-11-24T00:00:00Z" },
      { id: "a", kind: "bl", uploadedAt: "2026-11-23T00:00:00Z" },
      { id: "p", kind: "pi", uploadedAt: "2026-11-03T00:00:00Z" },
      { id: "o1", kind: "other", label: "Phyto", uploadedAt: "2026-11-05T00:00:00Z" },
      { id: "o2", kind: "other", label: "Fumigation", uploadedAt: "2026-11-06T00:00:00Z" },
    ]);
    expect([v.get("a"), v.get("b"), v.get("p"), v.get("o1"), v.get("o2")]).toEqual([1, 2, 1, 1, 1]);
  });
});

describe("describeOrderEvent", () => {
  it("gives verb-first titles from the contract kinds", () => {
    expect(describeOrderEvent({ kind: "status_changed", toStatus: "accepted" })).toBe(
      "Order accepted",
    );
    expect(
      describeOrderEvent({ kind: "status_changed", fromStatus: "on_hold", toStatus: "processing" }),
    ).toBe("Hold released, back to Processing");
    expect(describeOrderEvent({ kind: "status_changed", toStatus: "shipped" })).toBe(
      "Status changed to Shipped",
    );
    expect(
      describeOrderEvent({ kind: "delivery_confirmed", metadata: { condition: "damaged" } }),
    ).toBe("Delivery confirmed, condition Damaged");
    expect(describeOrderEvent({ kind: "shipment_status", shipmentStatus: "in_transit" })).toBe(
      "Shipment status: In Transit",
    );
    // UX-14 (M4): the payment step names its new status from the `paymentStatus` key order-state writes.
    expect(
      describeOrderEvent({ kind: "payment_status", metadata: { fromPaymentStatus: "awaiting", paymentStatus: "pending_clearance" } }),
    ).toBe("Payment status: Pending Clearance");
    expect(describeOrderEvent({ kind: "payment_status", metadata: { paymentStatus: "awaiting" } })).toBe(
      "Payment status: Awaiting Payment",
    );
    expect(
      describeOrderEvent({ kind: "shipment_delayed", metadata: { reason: "port_congestion" } }),
    ).toBe("Shipment delayed: Port congestion");
    expect(
      describeOrderEvent({ kind: "document_uploaded", metadata: { documentKind: "bl" } }),
    ).toBe("Document added: Bill of lading");
    expect(
      describeOrderEvent({
        kind: "deadline_extended",
        metadata: { newDeadline: "2026-12-09T23:59:59Z" },
      }),
    ).toBe("Acceptance deadline extended to 9 Dec 2026");
    expect(describeOrderEvent({ kind: "something_new" })).toBe("Something new");
  });
  it("words every OrderEventKind of the contract and gives each an icon group", () => {
    expect([...ORDER_EVENT_KINDS]).toEqual(contractEnum("OrderEventKind"));
    for (const k of ORDER_EVENT_KINDS) {
      expect(describeOrderEvent({ kind: k }).length, k).toBeGreaterThan(3);
      expect(orderEventGroup(k), k).not.toBe("other");
    }
  });
});

describe("shipment form validation", () => {
  const base = { status: "in_transit", date: "2026-11-30", time: "09:30", location: "", note: "" };
  it("accepts a valid event and builds the UTC instant", () => {
    expect(validateShipmentEvent(base, { now: NOW, latestAt: "2026-11-28T00:00:00Z" })).toEqual({});
    expect(shipmentEventInstant(base)!.toISOString()).toBe("2026-11-30T09:30:00.000Z");
  });
  it("requires status, date and time; refuses future and out-of-order times", () => {
    expect(
      validateShipmentEvent({ ...base, status: "", date: "", time: "" }, { now: NOW }),
    ).toMatchObject({
      status: "Choose the new shipment status.",
      date: "Add the date of the event.",
      time: "Add the time of the event.",
    });
    expect(validateShipmentEvent({ ...base, time: "13:00" }, { now: NOW }).date).toBe(
      "The event can't be in the future.",
    );
    expect(
      validateShipmentEvent(base, { now: NOW, latestAt: "2026-11-30T10:00:00Z" }).date,
    ).toContain("before the latest one (30 Nov 2026)");
    expect(
      validateShipmentEvent({ ...base, location: "x".repeat(201) }, { now: NOW }).location,
    ).toBeDefined();
  });
  it("delay: reason, ETA not in the past, note required for Other", () => {
    expect(
      validateShipmentDelay({ reason: "weather", newEta: "2026-12-10", note: "" }, { now: NOW }),
    ).toEqual({});
    expect(
      validateShipmentDelay({ reason: "", newEta: "2026-11-01", note: "" }, { now: NOW }),
    ).toMatchObject({
      reason: "Choose the reason for the delay.",
      newEta: "The new arrival date can't be in the past.",
    });
    expect(
      validateShipmentDelay({ reason: "other", newEta: "2026-12-10", note: "" }, { now: NOW }).note,
    ).toBe("Describe the delay when the reason is Other.");
    expect(
      validateShipmentDelay({ reason: "customs", newEta: "2026-11-30", note: "ab" }, { now: NOW })
        .note,
    ).toBe("Add a few more words: at least 3 characters.");
  });
});

describe("order reason presets (BR-GEN-14)", () => {
  it("follow the contract bodies: accept none, every other order action a 3–1000 reason", () => {
    expect(reasonPreset("order", "accept")).toMatchObject({ reason: "none", tone: "default" });
    for (const a of [
      "reject",
      "cancel",
      "hold",
      "release",
      "force_status",
      "mark_delivered",
      "extend_deadline",
    ] as const) {
      expect(REASON_PRESETS[`order.${a}`], a).toMatchObject({
        reason: "required",
        minLength: 3,
        maxLength: 1000,
      });
    }
    expect(reasonPreset("order", "reject").tone).toBe("danger");
    expect(reasonPreset("order", "force_status").tone).toBe("danger");
  });
  it("titles name the record", () => {
    expect(reasonTitle(reasonPreset("order", "reject"), "ORD-24031")).toBe(
      "Reject order ORD-24031?",
    );
    expect(reasonTitle(reasonPreset("order", "hold"), "ORD-24031", "Rupsha Jute Mills")).toBe(
      "Put order ORD-24031 (Rupsha Jute Mills) on hold?",
    );
    expect(reasonTitle(reasonPreset("quotation", "reject"), "QT-1")).toBe("Reject quotation QT-1?");
  });
});
