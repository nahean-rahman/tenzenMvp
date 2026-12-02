import { describe, expect, it } from "vitest";
import type { ApiFailure } from "@/components/supplier/api";
import {
  ORDER_TABS,
  countryName,
  describeOrderFailure,
  listHref,
  orderHref,
  orderTab,
  searchText,
  shipmentHref,
  tabCount,
  tabStatuses,
} from "./labels";

const fail = (over: Partial<ApiFailure>): ApiFailure => ({
  ok: false,
  status: 500,
  code: null,
  reason: null,
  message: null,
  issues: [],
  requestId: null,
  details: {},
  ...over,
});

describe("supplier order labels (WF-049 / WF-050)", () => {
  it("parses the list view from the URL", () => {
    expect(orderTab("to_ship")).toBe("to_ship");
    expect(orderTab(["closed", "all"])).toBe("closed");
    expect(orderTab("draft")).toBe("all");
    expect(orderTab(undefined)).toBe("all");
    expect(searchText("  ORD-1  ")).toBe("ORD-1");
    expect(searchText("x".repeat(300))).toHaveLength(200);
  });

  it("maps every lifecycle and side status except Draft and On Hold to exactly one tab", () => {
    const all = ORDER_TABS.flatMap((t) => [...t.statuses]);
    expect(new Set(all).size).toBe(all.length);
    expect(all).not.toContain("draft");
    expect(all).not.toContain("on_hold");
    expect(tabStatuses("to_accept")).toEqual(["pending_supplier_acceptance"]);
    expect(tabStatuses("all")).toEqual([]);
  });

  it("counts tabs from statusCounts", () => {
    const counts = {
      pending_supplier_acceptance: 2,
      shipped: 1,
      in_transit: 3,
      draft: 1,
      on_hold: 1,
    };
    expect(tabCount("all", counts)).toBe(8);
    expect(tabCount("shipped", counts)).toBe(4);
    expect(tabCount("to_accept", counts)).toBe(2);
    expect(tabCount("completed", counts)).toBe(0);
  });

  it("builds paths", () => {
    expect(listHref("all", "")).toBe("/supplier/orders");
    expect(listHref("to_ship", "jute bags")).toBe("/supplier/orders?tab=to_ship&q=jute+bags");
    expect(orderHref("ORD-24031")).toBe("/supplier/orders/ORD-24031");
    expect(shipmentHref("SHP-7741")).toBe("/supplier/shipments/SHP-7741");
    expect(countryName("DE")).toBe("Germany");
    expect(countryName(null)).toBeNull();
  });

  it("words failures without blaming the person, with a way forward", () => {
    expect(describeOrderFailure(fail({ status: 0 }), "accept")).toMatch(/connection/);
    expect(
      describeOrderFailure(fail({ status: 403, reason: "impersonation_read_only" }), "accept"),
    ).toMatch(/viewing this account as support/);
    expect(describeOrderFailure(fail({ status: 403 }), "accept")).toMatch(/Owner for access/);
    expect(
      describeOrderFailure(
        fail({
          status: 409,
          reason: "invalid_state_transition",
          details: { effectiveStatus: "cancelled" },
        }),
        "accept",
      ),
    ).toMatch(/deadline has passed/);
    expect(
      describeOrderFailure(fail({ status: 409, reason: "shipment_exists" }), "shipment"),
    ).toMatch(/already has a shipment/);
    expect(
      describeOrderFailure(fail({ status: 429, reason: "reminder_too_soon" }), "remind"),
    ).toMatch(/reminder was sent recently/);
    expect(describeOrderFailure(fail({ status: 500, requestId: "req_1" }), "ready")).toBe(
      "We couldn't mark the order ready for shipment. Try again in a moment (reference req_1).",
    );
  });
});
