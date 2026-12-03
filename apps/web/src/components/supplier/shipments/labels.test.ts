import { describe, expect, it } from "vitest";
import {
  canMarkShipped,
  eventOccurredAt,
  latestMinute,
  listHref,
  resultingOrderStatus,
  searchText,
  shipmentTab,
  trackingError,
  utcTime,
  utcToday,
} from "./labels";

describe("supplier shipping labels (WF-051, WF-052)", () => {
  it("tabs default to To prepare (SSHP-01) and keep only the 05 §11 tabs", () => {
    expect(shipmentTab(undefined)).toBe("to_prepare");
    expect(shipmentTab("delayed")).toBe("delayed");
    expect(shipmentTab(["in_transit", "x"])).toBe("in_transit");
    expect(shipmentTab("pick_and_pack")).toBe("to_prepare");
    expect(listHref("to_prepare", "")).toBe("/supplier/shipments");
    expect(listHref("ready", "SHP-7731")).toBe("/supplier/shipments?tab=ready&q=SHP-7731");
    expect(searchText(`  ${"x".repeat(300)}`)).toHaveLength(200);
  });

  it("the resulting order status follows BR-ORD-13 and is null when the order stays (CTO D4)", () => {
    expect(resultingOrderStatus("picked_up", "ready_for_shipment")).toBe("shipped");
    expect(resultingOrderStatus("departed", "shipped")).toBeNull();
    expect(resultingOrderStatus("booked", "ready_for_shipment")).toBeNull();
    expect(resultingOrderStatus("in_transit", "shipped")).toBe("in_transit");
    expect(resultingOrderStatus("delivered", "in_transit")).toBe("delivered");
  });

  it("Mark shipped is offered from Ready or Booked only (Picked Up, CTO D4)", () => {
    expect(canMarkShipped("ready")).toBe(true);
    expect(canMarkShipped("booked")).toBe(true);
    expect(canMarkShipped("picked_up")).toBe(false);
  });

  it("tracking number rules match ShipmentUpdate (3–64, empty allowed)", () => {
    expect(trackingError("")).toBeUndefined();
    expect(trackingError("ab")).toMatch(/at least 3/);
    expect(trackingError("MSKU1234567")).toBeUndefined();
    expect(trackingError("x".repeat(65))).toMatch(/64/);
  });

  it("UTC day and time from a fixed clock", () => {
    const t = Date.parse("2026-11-24T23:30:00Z");
    expect(utcToday(t)).toBe("2026-11-24");
    expect(utcTime(t)).toBe("23:30");
  });

  it("an event in the latest event's minute is sent at the latest event's instant (SSHP-05 order)", () => {
    const latest = "2026-11-24T09:30:37.120Z";
    expect(latestMinute(latest)).toBe("2026-11-24T09:30:00.000Z");
    const later = Date.parse("2026-11-24T12:00:00Z");
    expect(eventOccurredAt("2026-11-24", "09:30", latest, later)).toBe(latest);
    expect(eventOccurredAt("2026-11-24", "09:31", latest, later)).toBe("2026-11-24T09:31:00.000Z");
    expect(eventOccurredAt("2026-11-24", "09:29", latest, later)).toBe("2026-11-24T09:29:00.000Z");
    expect(eventOccurredAt("2026-11-24", "09:30", null, later)).toBe("2026-11-24T09:30:00.000Z");
    // The current minute is sent as now (the default time of the forms).
    const now = Date.parse("2026-11-24T09:30:41.500Z");
    expect(eventOccurredAt("2026-11-24", "09:30", null, now)).toBe("2026-11-24T09:30:41.500Z");
  });
});
