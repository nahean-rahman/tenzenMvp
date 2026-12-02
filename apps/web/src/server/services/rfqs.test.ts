// T3-12 unit tests: RFQ-05 `actions` per effective status and flag (BR-GEN-10, ADR-008 item 3) and the path id rule.
import { describe, expect, it } from "vitest";
import { RFQ_STATUSES, type FlagKey } from "@tenzen/shared";
import { ApiError } from "../http/errors";
import { rfqActions, rfqParam } from "./rfqs";

const flags = (on: Partial<Record<FlagKey, boolean>> = {}) => on as Record<FlagKey, boolean>;

describe("rfqActions", () => {
  it("draft: edit, publish, delete; never close / cancel / extend", () => {
    expect(rfqActions("draft", 0, true, flags())).toEqual({
      edit: true,
      extendDeadline: false,
      publish: true,
      delete: true,
      close: false,
      cancel: false,
      compare: false,
    });
  });

  it("live statuses: edit, extend, cancel; close only with FF_RFQ_CLOSE_RULES (B-07)", () => {
    for (const s of ["published", "quotes_received", "shortlisted"] as const) {
      expect(rfqActions(s, 0, true, flags())).toMatchObject({ edit: true, extendDeadline: true, cancel: true, close: false, publish: false, delete: false });
      expect(rfqActions(s, 0, true, flags({ FF_RFQ_CLOSE_RULES: true })).close).toBe(true);
    }
  });

  it("awarded: close only; ended statuses: nothing", () => {
    expect(rfqActions("awarded", 3, true, flags())).toMatchObject({ close: true, cancel: false, edit: false });
    for (const s of ["closed", "expired", "cancelled", "removed"] as const) {
      const a = rfqActions(s, 3, true, flags({ FF_RFQ_CLOSE_RULES: true }));
      expect([a.edit, a.extendDeadline, a.publish, a.delete, a.close, a.cancel]).toEqual([false, false, false, false, false, false]);
    }
  });

  it("without buyer.rfqs.write every write action is false; compare needs 2+ non-draft quotations", () => {
    for (const s of RFQ_STATUSES) {
      const a = rfqActions(s, 2, false, flags({ FF_RFQ_CLOSE_RULES: true }));
      expect([a.edit, a.extendDeadline, a.publish, a.delete, a.close, a.cancel]).toEqual([false, false, false, false, false, false]);
      expect(a.compare).toBe(true);
    }
    expect(rfqActions("quotes_received", 1, true, flags()).compare).toBe(false);
  });
});

describe("rfqParam", () => {
  it("accepts RFQ public ids and answers 404 for anything else", () => {
    expect(rfqParam("RFQ-8821")).toBe("RFQ-8821");
    for (const bad of [undefined, "", "RFQ-", "rfq-8821", "QT-8821", "RFQ-8821; drop"]) {
      expect(() => rfqParam(bad)).toThrow(ApiError);
    }
  });
});
