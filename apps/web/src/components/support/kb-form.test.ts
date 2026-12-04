import { describe, expect, it } from "vitest";
import { parseTags, tagsText } from "./kb-form";
import { ruleThenText, ruleWhenText } from "./sla-rules";

describe("WF-083 KB tags", () => {
  it("splits, trims and de-duplicates", () => {
    expect(parseTags(" delivery, Delivery ,, auto-confirm")).toEqual({ tags: ["delivery", "auto-confirm"], error: null });
    expect(tagsText(["a", "b"])).toBe("a, b");
  });
  it("enforces the contract limits", () => {
    expect(parseTags(Array.from({ length: 21 }, (_, i) => `t${i}`).join(",")).error).toMatch(/20 tags/);
    expect(parseTags("x".repeat(41)).error).toMatch(/40 characters/);
  });
});

describe("WF-081 escalation rule wording", () => {
  const rule = {
    trigger: "sla_at_risk" as const,
    thresholdPercent: 75,
    openForHours: null,
    priorities: ["urgent" as const, "high" as const],
    category: null,
    action: "notify" as const,
    notifyRoles: ["support" as const, "super_admin" as const],
    targetTeam: null,
    raisePriority: false,
  };
  it("describes when and then", () => {
    expect(ruleWhenText(rule)).toBe("75% of SLA used · Urgent, High");
    expect(ruleThenText(rule)).toBe("Notify Support + Super Admin");
    expect(ruleWhenText({ ...rule, trigger: "open_for_hours", thresholdPercent: null, openForHours: 24, priorities: [] })).toBe(
      "Open for 24 hours · Any priority",
    );
    expect(ruleThenText({ ...rule, action: "escalate", notifyRoles: [], targetTeam: "finance", raisePriority: true })).toBe(
      "Escalate to Finance, priority +1",
    );
    // T5-28 (review R4, B-30): reassign notifies the queue owners; it no longer unassigns.
    expect(ruleThenText({ ...rule, action: "reassign", notifyRoles: [] })).toBe("Ask Support to reassign");
    expect(ruleThenText({ ...rule, action: "reassign", notifyRoles: ["super_admin"] })).toBe("Ask Super Admin to reassign");
  });
});
