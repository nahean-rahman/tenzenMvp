import { describe, expect, it } from "vitest";
import { DISPUTE_CATEGORY_VALUES, DISPUTE_DECISION_VALUES } from "@tenzen/shared";
import {
  DISPUTE_CATEGORY_LABELS,
  DISPUTE_DECISION_TEXT,
  ageText,
  categoryLabel,
  decisionNeedsRefund,
  disputeStages,
  minorForBody,
  partyWindowOpen,
  toCaseEvents,
  toCaseMessage,
  toEvidenceItems,
} from "./labels";
import { DISPUTE_STATUS_TABS, DISPUTE_TABS, disputeHref } from "./views";

const actor = { kind: "buyer" as const, name: "Emma", companyName: "Buyer Co" };

describe("T5-16 dispute labels (BR-DSP-06, BR-DSP-09)", () => {
  it("names every contract category and decision", () => {
    for (const c of DISPUTE_CATEGORY_VALUES) expect(DISPUTE_CATEGORY_LABELS[c]).toBeTruthy();
    for (const d of DISPUTE_DECISION_VALUES) expect(DISPUTE_DECISION_TEXT[d]).toBeTruthy();
    expect(categoryLabel("short_shipment")).toBe("Short shipment");
    expect(categoryLabel("unknown_value")).toBe("unknown_value");
  });

  it("requires a refund amount only for full and partial refunds (ADSP-08)", () => {
    expect(decisionNeedsRefund("full_refund")).toBe(true);
    expect(decisionNeedsRefund("partial_refund")).toBe(true);
    expect(decisionNeedsRefund("replacement")).toBe(false);
    expect(decisionNeedsRefund("claim_rejected")).toBe(false);
    expect(decisionNeedsRefund("mutual_agreement")).toBe(false);
  });
});

describe("T5-16 dispute stages (WF-105, WF-073)", () => {
  it("intake: nothing reached, Open on submit, Waiting for Information if needed", () => {
    const s = disputeStages(null);
    expect(s.map((x) => x.state)).toEqual([
      "upcoming",
      "upcoming",
      "upcoming",
      "upcoming",
      "upcoming",
    ]);
    expect(s[0]?.caption).toBe("On submit");
    expect(s[2]?.caption).toBe("If needed");
  });

  it("marks Waiting for Information skipped when the case passed it without a request", () => {
    expect(disputeStages("resolved").map((x) => x.state)).toEqual([
      "done",
      "done",
      "skipped",
      "current",
      "upcoming",
    ]);
    expect(disputeStages("resolved", true).map((x) => x.state)).toEqual([
      "done",
      "done",
      "done",
      "current",
      "upcoming",
    ]);
  });

  it("reads Closed as done", () => {
    expect(disputeStages("closed", true).every((x) => x.state === "done")).toBe(true);
  });
});

describe("T5-16 helpers", () => {
  it("age in whole days", () => {
    const now = Date.parse("2026-11-24T12:00:00Z");
    expect(ageText("2026-11-24T08:00:00Z", now)).toBe("Today");
    expect(ageText("2026-11-23T08:00:00Z", now)).toBe("1 day");
    expect(ageText("2026-11-18T08:00:00Z", now)).toBe("6 days");
  });

  it("minor units for the body: positive and safe only", () => {
    expect(minorForBody(null)).toBeNull();
    expect(minorForBody(0n)).toBeNull();
    expect(minorForBody(-5n)).toBeNull();
    expect(minorForBody(348000n)).toBe(348000);
    expect(minorForBody(BigInt(Number.MAX_SAFE_INTEGER) + 1n)).toBeNull();
  });

  it("BR-DSP-04 window as explained while FF_DISPUTE_WINDOW_EXTENDED is off", () => {
    expect(partyWindowOpen("buyer", "in_transit", false)).toBe(true);
    expect(partyWindowOpen("buyer", "delivered", false)).toBe(true);
    expect(partyWindowOpen("buyer", "processing", false)).toBe(false);
    expect(partyWindowOpen("supplier", "processing", false)).toBe(true);
    expect(partyWindowOpen("supplier", "completed", false)).toBe(false);
    // BR-DSP-17 (B-104): the supplier window starts at Accepted, with the flag off too.
    expect(partyWindowOpen("supplier", "pending_supplier_acceptance", false)).toBe(false);
    expect(partyWindowOpen("supplier", "on_hold", false)).toBe(false);
    expect(partyWindowOpen("supplier", "payment_cleared", false)).toBe(true);
    expect(partyWindowOpen("buyer", "accepted", true)).toBe(true);
    expect(partyWindowOpen("buyer", "completed", true)).toBe(false);
  });

  it("maps messages: own side is mine, staff never", () => {
    const m = {
      id: "00000000-0000-4000-8000-000000000001",
      side: "buyer" as const,
      author: actor,
      body: "Photos attached",
      internal: false,
      attachments: [],
      createdAt: "2026-11-20T10:00:00Z",
    };
    expect(toCaseMessage(m, "buyer").isMine).toBe(true);
    expect(toCaseMessage(m, "supplier").isMine).toBe(false);
    expect(toCaseMessage(m, "staff").isMine).toBe(false);
    expect(toCaseMessage(m, "buyer").party).toBe("buyer");
  });

  it("drops evidence rows without a file and sorts events newest first", () => {
    const base = {
      side: "supplier" as const,
      uploadedBy: actor,
      createdAt: "2026-11-20T10:00:00Z",
    };
    const items = toEvidenceItems([
      { ...base, id: "a", file: null },
      {
        ...base,
        id: "b",
        file: {
          uploadId: "u",
          fileName: "photo.jpg",
          contentType: "image/jpeg",
          contentUrl: "/f/u",
        },
      },
    ]);
    expect(items.map((i) => i.id)).toEqual(["b"]);
    expect(items[0]?.thumbnailUrl).toBe("/f/u");
    const ev = toCaseEvents([
      {
        id: "1",
        kind: "status_changed",
        actor,
        visibility: "parties",
        occurredAt: "2026-11-19T09:00:00Z",
      },
      { id: "2", kind: "assigned", actor, visibility: "staff", occurredAt: "2026-11-20T09:00:00Z" },
    ]);
    expect(ev.map((e) => e.id)).toEqual(["2", "1"]);
  });

  it("route values", () => {
    expect(DISPUTE_TABS).toEqual(["case", "mediation", "resolution"]);
    expect(DISPUTE_STATUS_TABS).toContain("waiting_info");
    expect(disputeHref("DSP-0107")).toBe("/admin/disputes/DSP-0107");
    expect(disputeHref("DSP-0107", "case")).toBe("/admin/disputes/DSP-0107");
    expect(disputeHref("DSP-0107", "resolution")).toBe("/admin/disputes/DSP-0107?tab=resolution");
  });
});
