import { describe, expect, it } from "vitest";
import {
  dateText,
  minutesText,
  parseLookupTarget,
  parseView,
  pctText,
  slaDue,
  targetText,
  ticketsUrl,
  uiSlaState,
} from "./labels";

const sla = {
  indicator: "on_track" as const,
  firstResponseDue: "2026-11-24T10:00:00Z",
  resolutionDue: "2026-11-25T10:00:00Z",
  firstRespondedAt: null,
  firstResponseBreached: false,
};

describe("support console labels (WF-077…084)", () => {
  it("parses saved views and builds shareable URLs", () => {
    expect(parseView("unassigned")).toBe("unassigned");
    expect(parseView("queue")).toBe("queue");
    expect(parseView("escalated")).toBe("escalated");
    expect(parseView("nope")).toBe("all");
    expect(parseView(undefined)).toBe("all");
    expect(ticketsUrl("all")).toBe("/support/tickets");
    expect(ticketsUrl("urgent", "  TKT-8821 ")).toBe("/support/tickets?view=urgent&q=TKT-8821");
  });

  it("maps the contract `stopped` SLA onto the UI states", () => {
    expect(uiSlaState({ indicator: "at_risk", resolutionDue: sla.resolutionDue })).toBe("at_risk");
    expect(uiSlaState({ indicator: "stopped", resolutionDue: sla.resolutionDue })).toBe("stopped");
    expect(uiSlaState({ indicator: "stopped", resolutionDue: sla.resolutionDue }, "2026-11-25T09:00:00Z")).toBe("met");
    expect(uiSlaState({ indicator: "stopped", resolutionDue: sla.resolutionDue }, "2026-11-25T11:00:00Z")).toBe("breached");
  });

  it("uses the first-response due time until the first response, then resolution", () => {
    expect(slaDue(sla)).toEqual({ dueAt: sla.firstResponseDue, kind: "first_response" });
    expect(slaDue({ ...sla, firstRespondedAt: "2026-11-24T09:00:00Z" })).toEqual({ dueAt: sla.resolutionDue, kind: "resolution" });
  });

  it("formats targets, durations, percentages and dates", () => {
    expect(targetText(60)).toBe("1 hour");
    expect(targetText(480)).toBe("8 hours");
    expect(targetText(1440)).toBe("24 hours");
    expect(targetText(2880)).toBe("2 days");
    expect(targetText(90)).toBe("90 min");
    expect(targetText(null, 3)).toBe("3 business days");
    expect(targetText(null)).toBe("—");
    expect(minutesText(95)).toBe("1h 35m");
    expect(minutesText(40)).toBe("40m");
    expect(minutesText(120)).toBe("2h");
    expect(minutesText(null)).toBe("—");
    expect(pctText(91.24)).toBe("91%");
    expect(pctText(null)).toBe("—");
    expect(dateText("2026-11-24T12:00:00Z")).toBe("24 Nov 2026");
    expect(dateText(null)).toBe("—");
  });

  it("accepts only known lookup quick-view targets", () => {
    expect(parseLookupTarget("buyer", "BUY-2001")).toEqual({ type: "buyer", id: "BUY-2001" });
    expect(parseLookupTarget("invoice", "INV-1")).toBeNull();
    expect(parseLookupTarget("order", undefined)).toBeNull();
  });
});
