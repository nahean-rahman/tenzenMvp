import { describe, expect, it } from "vitest";
import { actionLabel, actorRoleLabel, dateTime, entityTypeLabel, monthLabel, spansYears, usdWhole } from "./format";

describe("admin platform display helpers (WF-058, WF-074)", () => {
  it("months and axis labels", () => {
    expect(monthLabel("2026-11")).toBe("Nov");
    expect(monthLabel("2026-01", true)).toBe("Jan 2026");
    expect(spansYears(["2025-12", "2026-01"])).toBe(true);
    expect(spansYears(["2026-10", "2026-11"])).toBe(false);
  });
  it("dates use the product format with a 24-hour time", () => {
    expect(dateTime("2026-11-24T09:05:00")).toBe("24 Nov 2026, 09:05");
    expect(dateTime("not a date")).toBe("—");
  });
  it("actions, entity types and roles read as words", () => {
    expect(actionLabel("order.status_changed")).toBe("Order status changed");
    expect(actionLabel("impersonation.started")).toBe("Impersonation started");
    expect(entityTypeLabel("VerificationCase")).toBe("Verification case");
    expect(actorRoleLabel("staff:super_admin,finance")).toBe("Super Admin, Finance");
    expect(actorRoleLabel("supplier:sales")).toBe("Supplier · Sales");
    expect(actorRoleLabel("system")).toBe("Automation");
    expect(actorRoleLabel(null)).toBe("—");
  });
  it("USD minor units as whole dollars for chart axes", () => {
    expect(usdWhole(1_240_000)).toBe("$12,400");
  });
});
