import {
  DISPUTE_STATUSES,
  NOTIFICATION_CATEGORIES,
  SETTLEMENT_STATUSES,
  TICKET_CATEGORIES,
  TICKET_STATUSES,
} from "@tenzen/shared";
import { describe, expect, it } from "vitest";
import { STATUS_MAP } from "../status";
import {
  approvalCountText,
  approvalStage,
  clearanceDisplay,
  describeDisputeEvent,
  describeTicketEvent,
  DISPUTE_EVENT_KINDS,
  formatSlaDuration,
  maskedAmountText,
  NOTIFICATION_TYPE_LABELS,
  SLA_STATE_DEFS,
  slaSentence,
  slaTimeText,
  TICKET_CATEGORY_LABELS,
  TICKET_EVENT_KINDS,
  TICKET_PRIORITIES,
  ticketPriorityLabel,
} from "./cases";

const NOW = Date.parse("2026-11-24T12:00:00Z");

describe("status vocabularies match @tenzen/shared machines", () => {
  it("settlement, dispute and ticket badges cover every machine state with the spec labels", () => {
    for (const s of SETTLEMENT_STATUSES) expect(STATUS_MAP.settlement).toHaveProperty(s);
    for (const s of DISPUTE_STATUSES) expect(STATUS_MAP.dispute).toHaveProperty(s);
    for (const s of TICKET_STATUSES) expect(STATUS_MAP.ticket).toHaveProperty(s);
    expect(DISPUTE_STATUSES.map((s) => STATUS_MAP.dispute[s].label)).toEqual([
      "Open",
      "Investigating",
      "Waiting for Information",
      "Resolved",
      "Closed",
    ]);
    expect(TICKET_STATUSES.map((s) => STATUS_MAP.ticket[s].label)).toEqual([
      "Open",
      "Assigned",
      "Pending",
      "Resolved",
      "Closed",
    ]);
  });
  it("ticket categories and notification types are labelled for every contract value", () => {
    expect(Object.keys(TICKET_CATEGORY_LABELS).sort()).toEqual([...TICKET_CATEGORIES].sort());
    expect(Object.keys(NOTIFICATION_TYPE_LABELS).sort()).toEqual(
      [...NOTIFICATION_CATEGORIES].sort(),
    );
    expect(TICKET_CATEGORY_LABELS.payment_settlement).toBe("Payment & settlement");
  });
});

describe("priority", () => {
  it("TicketPriority order and labels (07)", () => {
    expect(TICKET_PRIORITIES).toEqual(["urgent", "high", "medium", "low"]);
    expect(TICKET_PRIORITIES.map(ticketPriorityLabel)).toEqual(["Urgent", "High", "Medium", "Low"]);
    expect(ticketPriorityLabel("critical_now")).toBe("Critical now");
  });
});

describe("SLA wording (BR-TKT-03)", () => {
  it("durations", () => {
    expect(formatSlaDuration(45 * 60_000)).toBe("45m");
    expect(formatSlaDuration(10_000)).toBe("1m");
    expect(formatSlaDuration(2 * 3_600_000 + 10 * 60_000)).toBe("2h 10m");
    expect(formatSlaDuration(3 * 3_600_000)).toBe("3h");
    expect(formatSlaDuration(-(3 * 86_400_000 + 4 * 3_600_000))).toBe("3d 4h");
  });
  it("time left / over, none for paused and met", () => {
    const due = "2026-11-24T14:10:00Z";
    expect(slaTimeText("on_track", due, NOW)).toBe("2h 10m left");
    expect(slaTimeText("breached", "2026-11-24T09:00:00Z", NOW)).toBe("3h over");
    expect(slaTimeText("paused", due, NOW)).toBeNull();
    expect(slaTimeText("met", due, NOW)).toBeNull();
    expect(slaTimeText("at_risk", null, NOW)).toBeNull();
    expect(slaTimeText("at_risk", "not a date", NOW)).toBeNull();
  });
  it("sentence names the target, state, time and due date", () => {
    expect(slaSentence("at_risk", { dueAt: "2026-11-24T13:10:00Z", now: NOW })).toBe(
      "Resolution SLA: At risk, 1h 10m left, due 24 Nov 2026 13:10 UTC.",
    );
    expect(slaSentence("paused", { kind: "first_response", now: NOW })).toBe(
      "First response SLA: Paused, waiting on the customer.",
    );
    expect(SLA_STATE_DEFS.at_risk.tone).toBe("warning");
    expect(SLA_STATE_DEFS.breached.tone).toBe("error");
    expect(SLA_STATE_DEFS.on_track.tone).toBe("success");
  });
});

describe("clearance display (ADR-011 item 2)", () => {
  it("maps every blockedBy value to words", () => {
    expect(clearanceDisplay({ eligible: true }).label).toBe("Eligible");
    expect(
      clearanceDisplay({
        eligible: false,
        blockedBy: "not_yet",
        eligibleAt: "2026-11-27T10:00:00Z",
      }).label,
    ).toBe("Eligible on 27 Nov 2026");
    expect(clearanceDisplay({ eligible: false, blockedBy: "not_yet" }).label).toBe(
      "Not yet eligible",
    );
    expect(clearanceDisplay({ eligible: false, blockedBy: "dispute" })).toMatchObject({
      label: "Held: dispute",
      tone: "error",
    });
    expect(clearanceDisplay({ eligible: false, blockedBy: "hold" }).label).toBe("On hold");
    expect(clearanceDisplay({ eligible: false, blockedBy: "not_pending" }).label).toBe(
      "Not pending clearance",
    );
  });
});

describe("two-person approval (BR-FIN-04, CTO D5)", () => {
  const base = { status: "scheduled", requiresSecondApproval: true };
  const nusrat = { id: "u1", name: "Nusrat Jahan" };
  it("stages from the viewer's point of view", () => {
    expect(approvalStage(base)).toBe("needs_first");
    expect(approvalStage({ ...base, firstApprovedBy: nusrat }, "u1")).toBe("needs_other");
    expect(approvalStage({ ...base, firstApprovedBy: nusrat }, "u2")).toBe("needs_second");
    expect(
      approvalStage({
        ...base,
        status: "processing",
        firstApprovedBy: nusrat,
        secondApprovedBy: { id: "u2", name: "Rakib" },
      }),
    ).toBe("complete");
    expect(approvalStage({ status: "scheduled", requiresSecondApproval: false })).toBe(
      "single_pending",
    );
    expect(approvalStage({ status: "processing", requiresSecondApproval: false })).toBe(
      "single_done",
    );
  });
  it("counts", () => {
    expect(approvalCountText(base)).toBe("0 of 2 approvals");
    expect(approvalCountText({ ...base, firstApprovedBy: nusrat })).toBe("1 of 2 approvals");
    expect(approvalCountText({ status: "paid", requiresSecondApproval: false })).toBe(
      "1 of 1 approval",
    );
  });
});

describe("masked amounts (BR-FIN-11)", () => {
  it("formats, masks and handles missing values", () => {
    expect(maskedAmountText(5_420_000, "USD")).toBe("$54,200.00");
    expect(maskedAmountText("150000", "BDT")).toBe("BDT 1,500.00");
    expect(maskedAmountText(5_420_000, "USD", true)).toBe("Hidden");
    expect(maskedAmountText(null)).toBe("—");
  });
});

describe("case event titles (ADR-011 item 8)", () => {
  it("every dispute kind has a specific title", () => {
    for (const kind of DISPUTE_EVENT_KINDS)
      expect(describeDisputeEvent({ kind, toStatus: "investigating" })).not.toBe(
        kind.replace(/_/g, " "),
      );
    expect(
      describeDisputeEvent({ kind: "status_changed", fromStatus: null, toStatus: "open" }),
    ).toBe("Dispute opened");
    expect(
      describeDisputeEvent({
        kind: "status_changed",
        fromStatus: "investigating",
        toStatus: "resolved",
        metadata: { decision: "partial_refund" },
      }),
    ).toBe("Resolved: Partial refund");
    expect(describeDisputeEvent({ kind: "info_requested", metadata: { party: "supplier" } })).toBe(
      "Information requested from the supplier",
    );
    expect(
      describeDisputeEvent({
        kind: "status_changed",
        fromStatus: "resolved",
        toStatus: "investigating",
      }),
    ).toBe("Appeal received, back to Investigating");
  });
  it("every ticket kind has a specific title", () => {
    for (const kind of TICKET_EVENT_KINDS)
      expect(describeTicketEvent({ kind, toStatus: "assigned" })).not.toBe(kind.replace(/_/g, " "));
    expect(describeTicketEvent({ kind: "status_changed", toStatus: "open" })).toBe(
      "Ticket created",
    );
    expect(
      describeTicketEvent({ kind: "status_changed", fromStatus: "closed", toStatus: "assigned" }),
    ).toBe("Ticket reopened");
    expect(describeTicketEvent({ kind: "escalated", metadata: { target: "finance" } })).toBe(
      "Escalated to Finance",
    );
    expect(
      describeTicketEvent({ kind: "priority_changed", metadata: { priority: "urgent" } }),
    ).toBe("Priority changed to Urgent");
    expect(describeTicketEvent({ kind: "something_new" })).toBe("Something new");
  });
});
