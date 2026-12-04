// T5-08 unit tests (no database): M5 notification templates and NTPL placeholder helpers (ADR-011 item 7), the ticket
// SLA pause arithmetic (BR-TKT-03, B-30 calendar), finance masking under impersonation (D13) and the write gate (D13).
import { describe, expect, it } from "vitest";
import { NOTIFICATION_EVENT_KEYS, type Principal } from "@tenzen/shared";
import { ApiError } from "./http/errors";
import { assertWriteAllowed } from "./http/write-gate";
import {
  NOTIFICATION_TEMPLATES,
  NOTIFICATION_TYPE_EVENTS,
  eventKeyFor,
  isDefaultTemplateText,
  renderTemplateText,
  templatePlaceholders,
  unknownTemplatePlaceholders,
} from "./notify/registry";
import { M5_NOTIFICATION_FLAGS, noticeEnabled } from "./services/trade-notify";
import { businessMsBetween, shiftedResolutionDue, ticketSlaDto } from "./services/ticket-state/sla";
import { maskAuditAmounts, mayViewFinanceAmounts, mayViewSettlementAmounts, mayViewStaffFinanceAmounts } from "./services/finance-access/mask";

const marker = "ZZ-user-typed-ZZ";
const T = NOTIFICATION_TEMPLATES;

describe("M5 notification templates (scope §8)", () => {
  it("payment.status and dispute.status are event keys; every M5 type maps to a contract key", () => {
    for (const type of Object.keys(M5_NOTIFICATION_FLAGS)) {
      const ev = eventKeyFor(type);
      expect(ev, type).not.toBeNull();
      expect(NOTIFICATION_EVENT_KEYS as readonly string[], type).toContain(ev);
    }
    expect(NOTIFICATION_TYPE_EVENTS["payment.cleared_buyer"]).toBe("payment.status");
    expect(NOTIFICATION_TYPE_EVENTS["dispute.updated_supplier"]).toBe("dispute.status");
    expect(NOTIFICATION_TYPE_EVENTS["settlement.failed_staff"]).toBe("system.alert");
  });

  it("titles never carry user-typed text; amounts are never rendered; links follow BR-GEN-15", () => {
    const d = { disputePublicId: "DSP-1001", orderPublicId: "ORD-24018", status: "waiting_info" as const, change: "info_requested" as const, infoRequestedFrom: "supplier" as const };
    const rendered = [
      T["settlement.paid_supplier"].render({ settlementPublicId: "STL-3310", reference: marker }),
      T["settlement.failed_staff"].render({ settlementPublicId: "STL-3310", reason: marker }),
      T["dispute.escalated_staff"].render({ kind: "dispute", publicId: "DSP-1001", reason: marker }),
      T["ticket.updated_buyer"].render({ ticketPublicId: "TKT-8821", subject: marker, status: "pending", change: "status" }),
      T["ticket.sla_alert"].render({ ticketPublicId: "TKT-8821", kind: "breached", ruleName: marker }),
    ];
    for (const r of rendered) {
      expect(r.title).not.toContain(marker);
      expect(r.body).toContain(`“${marker}”`);
    }
    expect(T["dispute.updated_buyer"].render(d)).toEqual({
      title: "Dispute DSP-1001 updated",
      body: "Status: Waiting for Information\nTenzen asked the supplier for more information.",
      // T5-19 contract gap: the party link opens the case itself (`?case=`), not the intake.
      link: "/buyer/orders/ORD-24018/dispute?case=DSP-1001",
    });
    expect(T["dispute.updated_supplier"].render(d).link).toBe("/supplier/orders/ORD-24018/dispute?case=DSP-1001");
    expect(T["dispute.opened_staff"].render(d).link).toBe("/admin/disputes/DSP-1001");
    expect(T["ticket.updated_supplier"].render({ ticketPublicId: "TKT-1", subject: "s", status: "resolved", change: "reply" }).link).toBe("/supplier/support/TKT-1");
    expect(T["ticket.updated_agent"].render({ ticketPublicId: "TKT-1", subject: "s", status: "assigned", change: "assigned" })).toMatchObject({ title: "Ticket TKT-1 assigned to you", link: "/support/tickets/TKT-1" });
    expect(T["payment.cleared_buyer"].render({ orderPublicId: "ORD-1" })).toMatchObject({ title: "Payment for order ORD-1 cleared", link: "/buyer/orders/ORD-1" });
    expect(T["supplier.bank_changed"].render({ bankLast4: "4417", previousLast4: null }).body).toContain("New account ending 4417");
    expect(T["supplier.bank_changed"].render({ bankLast4: "4417", previousLast4: "1290" }).body).toContain("Account ending 1290 was replaced by account ending 4417.");
  });

  it("proposed M5 notices are dropped while their flag is off (B-96, B-58, D-10)", () => {
    for (const [type, flag] of [
      ["dispute.escalated_staff", "FF_ESCALATION_ROUTING"],
      ["ticket.escalated_staff", "FF_ESCALATION_ROUTING"],
      ["supplier.bank_changed", "FF_BANK_CHANGE_ALERTS"],
      ["ticket.sla_alert", "FF_SLA_ESCALATION_RULES"],
    ] as const) {
      expect(noticeEnabled(type, {}), type).toBe(false);
      expect(noticeEnabled(type, { [flag]: true }), type).toBe(true);
    }
    expect(noticeEnabled("payment.cleared_finance", {})).toBe(true);
  });

  it("NTPL placeholders: only title, body and link; defaults detected; rendering", () => {
    expect(templatePlaceholders("{{title}} and {{ body }} and {{title}}")).toEqual(["title", "body"]);
    expect(unknownTemplatePlaceholders("Hi {{name}}, {{link}} {{orderTotal}}")).toEqual(["name", "orderTotal"]);
    expect(unknownTemplatePlaceholders("{{body}}")).toEqual([]);
    expect(isDefaultTemplateText("in_app", null, "{{body}}")).toBe(true);
    expect(isDefaultTemplateText("email", "{{title}}", "{{body}}\n\nOpen in Tenzen.shop: {{link}}")).toBe(true);
    expect(isDefaultTemplateText("email", "Update: {{title}}", "{{body}}")).toBe(false);
    expect(renderTemplateText("{{title}} — {{body}} ({{link}})", { title: "T", body: null, link: "/x" })).toBe("T —  (/x)");
  });
});

describe("ticket SLA pause arithmetic (B-30 calendar: Sun–Thu 09:00–18:00 Asia/Dhaka)", () => {
  // Sunday 2030-01-06 09:00 Dhaka = 03:00 UTC.
  const sunOpen = new Date("2030-01-06T03:00:00.000Z");
  const H = 3_600_000;
  it("counts working time only", () => {
    expect(businessMsBetween(sunOpen, new Date(sunOpen.getTime() + 2 * H))).toBe(2 * H);
    // Sunday 09:00 → Monday 09:00 = one working day (9 h).
    expect(businessMsBetween(sunOpen, new Date(sunOpen.getTime() + 24 * H))).toBe(9 * H);
    // Thursday 17:00 → Sunday 10:00 Dhaka: 1 h Thursday + 1 h Sunday.
    expect(businessMsBetween(new Date("2030-01-10T11:00:00.000Z"), new Date("2030-01-13T04:00:00.000Z"))).toBe(2 * H);
    expect(businessMsBetween(sunOpen, sunOpen)).toBe(0);
  });
  it("hour targets shift by wall time, business-day targets by working time", () => {
    const due = new Date("2030-01-07T12:00:00.000Z");
    expect(shiftedResolutionDue("high", due, sunOpen, new Date(sunOpen.getTime() + 24 * H)).getTime()).toBe(due.getTime() + 24 * H);
    // Medium: 9 working hours paused → one working day later on the calendar.
    const medDue = new Date("2030-01-08T05:00:00.000Z"); // Tue 11:00 Dhaka
    expect(shiftedResolutionDue("medium", medDue, sunOpen, new Date(sunOpen.getTime() + 24 * H)).toISOString()).toBe("2030-01-09T05:00:00.000Z");
  });
  it("ticketSlaDto follows the first-response due time until the first response", () => {
    const created = new Date("2030-01-06T03:00:00.000Z");
    const dto = ticketSlaDto(
      { status: "open", createdAt: created, firstResponseDue: new Date(created.getTime() + 4 * H), resolutionDue: new Date(created.getTime() + 24 * H), firstRespondedAt: null, firstResponseBreached: false, slaPausedAt: null },
      new Date(created.getTime() + 5 * H),
    );
    expect(dto).toMatchObject({ indicator: "breached", firstResponseBreached: true, remainingSeconds: -3600 });
  });
});

describe("finance masking (ADR-011 item 9, D13) and the write gate", () => {
  const P = (over: Partial<Principal>): Principal => ({ userId: "u", staffRoles: [], memberships: [], twoFactorVerified: true, ...over });
  const order = { buyerCompanyId: "b1", supplierId: "s1" };
  const supplierFinance = P({ memberships: [{ companyKind: "supplier", companyId: "s1", role: "finance" }] });
  it("parties by their finance key, staff by admin.finance.amounts.view", () => {
    expect(mayViewFinanceAmounts({ principal: supplierFinance }, order)).toBe(true);
    expect(mayViewFinanceAmounts({ principal: P({ memberships: [{ companyKind: "supplier", companyId: "s1", role: "sales" }] }) }, order)).toBe(false);
    expect(mayViewFinanceAmounts({ principal: P({ memberships: [{ companyKind: "buyer", companyId: "b1", role: "viewer" }] }) }, order)).toBe(true);
    expect(mayViewStaffFinanceAmounts({ principal: P({ staffRoles: ["disputes"] }) })).toBe(true);
    expect(mayViewStaffFinanceAmounts({ principal: P({ staffRoles: ["support"] }) })).toBe(false);
    expect(mayViewSettlementAmounts({ principal: supplierFinance }, { supplierId: "s1" })).toBe(true);
    expect(mayViewSettlementAmounts({ principal: supplierFinance }, { supplierId: "s2" })).toBe(false);
  });
  it("during impersonation the staff member's own key is ANDed in", () => {
    const overlay = { ...supplierFinance, impersonation: { readOnly: true as const } };
    expect(mayViewFinanceAmounts({ principal: overlay, impersonation: { staff: { principal: P({ staffRoles: ["support"] }) } } }, order)).toBe(false);
    expect(mayViewFinanceAmounts({ principal: overlay, impersonation: { staff: { principal: P({ staffRoles: ["super_admin"] }) } } }, order)).toBe(true);
  });
  it("audit diffs: money fields masked for roles without the amounts key", () => {
    const ops = { principal: P({ staffRoles: ["operations"] }) };
    expect(maskAuditAmounts(ops, [{ total: 1, note: "x" }])).toEqual({ value: [{ total: null, note: "x" }], masked: true });
    expect(maskAuditAmounts({ principal: P({ staffRoles: ["finance"] }) }, { total: 1 })).toEqual({ value: { total: 1 }, masked: false });
  });
  it("assertWriteAllowed: 403 impersonation_read_only during a view-as overlay", () => {
    expect(() => assertWriteAllowed({})).not.toThrow();
    try {
      assertWriteAllowed({ impersonation: { id: "x" } });
      throw new Error("expected a refusal");
    } catch (e) {
      expect(e).toBeInstanceOf(ApiError);
      expect((e as ApiError).details?.reason).toBe("impersonation_read_only");
    }
  });
});
