// T4-09 / ADR-010 item 4: the pure helpers of the order moves (database behaviour: tests/api/order-state.api.test.ts).
import { describe, expect, it } from "vitest";
import { ApiError } from "../../http/errors";
import { assertWritable, entryStamps, holdColumns } from "./moves";
import type { LockedOrder } from "./locks";

const at = new Date("2027-03-01T10:00:00.000Z");
const base = (over: Partial<LockedOrder> = {}): LockedOrder => ({
  id: "o",
  publicId: "ORD-1",
  status: "ready_for_shipment",
  buyerCompanyId: "b",
  supplierId: "s",
  quotationId: null,
  inquiryId: null,
  totalMinor: 100n,
  currency: "USD",
  version: 1,
  acceptanceDeadline: null,
  onHoldFromStatus: null,
  hasOpenDispute: false,
  deletedAt: null,
  submittedAt: null,
  acceptedAt: null,
  processingStartedAt: null,
  readyAt: null,
  shippedAt: null,
  deliveredAt: null,
  autoConfirmDueAt: null,
  deliveryConfirmedAt: null,
  clearedAt: null,
  completedAt: null,
  cancelledAt: null,
  rejectedAt: null,
  rejectReason: null,
  cancelReason: null,
  ...over,
});

describe("entryStamps", () => {
  it("entering Delivered sets delivered_at and the CRON-05 due date at + 7 days", () => {
    expect(entryStamps(base(), "delivered", at)).toEqual({ deliveredAt: at, autoConfirmDueAt: new Date("2027-03-08T10:00:00.000Z") });
  });
  it("each lifecycle status stamps its own column", () => {
    expect(entryStamps(base(), "accepted", at)).toEqual({ acceptedAt: at });
    expect(entryStamps(base(), "processing", at)).toEqual({ processingStartedAt: at });
    expect(entryStamps(base(), "ready_for_shipment", at)).toEqual({ readyAt: at });
    expect(entryStamps(base(), "shipped", at)).toEqual({ shippedAt: at });
    expect(entryStamps(base(), "in_transit", at)).toEqual({});
    expect(entryStamps(base(), "cancelled", at)).toEqual({ cancelledAt: at });
    expect(entryStamps(base(), "rejected", at)).toEqual({ rejectedAt: at });
  });
  it("never rewrites a fact (release, force status): a set column stays", () => {
    const earlier = new Date("2027-02-01T00:00:00.000Z");
    expect(entryStamps(base({ deliveredAt: earlier, autoConfirmDueAt: earlier }), "delivered", at)).toEqual({});
    expect(entryStamps(base({ acceptedAt: earlier }), "accepted", at)).toEqual({});
  });
});

describe("holdColumns (BR-ORD-10, O5)", () => {
  it("into On Hold stores the prior status and time; out of it clears every hold column", () => {
    expect(holdColumns("processing", "on_hold", at)).toEqual({ onHoldFromStatus: "processing", onHoldAt: at });
    expect(holdColumns("on_hold", "processing", at)).toEqual({ onHoldFromStatus: null, onHoldAt: null, onHoldReason: null });
    expect(holdColumns("accepted", "processing", at)).toEqual({});
  });
});

describe("assertWritable (BR-IMP-02, via order-access assertOrderWriteAllowed)", () => {
  it("a view-as session is 403 impersonation_read_only", () => {
    const caller = { by: "supplier.orders.decide", audit: { id: "u", role: "staff:support" }, party: { kind: "supplier" as const, userId: "u", companyId: "c" } };
    expect(() => assertWritable(caller)).not.toThrow();
    try {
      assertWritable({ ...caller, impersonation: { id: "imp-1" } });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ApiError);
      expect((e as ApiError).status).toBe(403);
      expect((e as ApiError).details?.reason).toBe("impersonation_read_only");
    }
  });
});
