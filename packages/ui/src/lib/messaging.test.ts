import { readFileSync } from "node:fs";
import { INQUIRY_STATUSES, QUOTATION_STATUSES, RFQ_STATUSES } from "@tenzen/shared";
import { describe, expect, it } from "vitest";
import { STATUS_MAP } from "../status";
import {
  RFQ_RESPONSE_STATUS,
  buyerSummaryParts,
  countryName,
  firstUnreadIndex,
  formatElapsed,
  formatInboxTime,
  formatMessageTime,
  readState,
  reasonPreset,
  replyDueState,
  validateReason,
  type ThreadMessageLike,
} from "./messaging";

const NOW = Date.parse("2026-11-30T12:00:00Z");
const openapi = readFileSync(new URL("../../../../docs/api/openapi.yaml", import.meta.url), "utf8");

/** Enum values of a component schema in docs/api/openapi.yaml (block or inline list). */
function contractEnum(schema: string): string[] {
  const start = openapi.indexOf(`\n    ${schema}:\n`);
  expect(start, `${schema} in openapi.yaml`).toBeGreaterThan(-1);
  // This schema only: from its name to the next top-level schema.
  const block = `${openapi.slice(start + 1, start + 2000).split(/\n {4}[A-Z]\w+:\n/)[0]!}\n`;
  const inline = /enum: \[([^\]]+)\]/.exec(block);
  if (inline) return inline[1]!.split(",").map((s) => s.trim());
  const list = /enum:\n((?:\s+- \w+\n)+)/.exec(block);
  return list
    ? list[1]!
        .trim()
        .split(/\n/)
        .map((l) => l.replace(/^\s*- /, "").trim())
    : [];
}

describe("trade status badges match the contract and the status machines", () => {
  it.each([
    ["inquiry", "InquiryStatus", INQUIRY_STATUSES],
    ["rfq", "RfqStatus", RFQ_STATUSES],
    ["quotation", "QuotationStatus", QUOTATION_STATUSES],
  ] as const)("%s", (domain, schema, machine) => {
    const keys = Object.keys(STATUS_MAP[domain]).sort();
    expect(keys).toEqual([...machine].sort());
    expect(keys).toEqual(contractEnum(schema).sort());
  });

  it("uses the exact CLAUDE.md / spec 08 labels", () => {
    expect(STATUS_MAP.inquiry.converted_rfq.label).toBe("Converted to RFQ");
    expect(STATUS_MAP.inquiry.converted_order.label).toBe("Converted to Order");
    expect(STATUS_MAP.inquiry.awaiting_supplier.label).toBe("Awaiting Supplier");
    expect(STATUS_MAP.quotation.revised.label).toBe("Revised");
    expect(STATUS_MAP.quotation.not_selected.label).toBe("Not Selected");
    expect(STATUS_MAP.quotation.revision_requested.label).toBe("Revision Requested");
    expect(STATUS_MAP.rfq.quotes_received.label).toBe("Quotes Received");
  });

  it("covers every SupplierRfqResponseStatus with the spec 05 §8 labels", () => {
    expect(Object.keys(RFQ_RESPONSE_STATUS).sort()).toEqual(
      contractEnum("SupplierRfqResponseStatus").sort(),
    );
    expect(RFQ_RESPONSE_STATUS.not_responded.label).toBe("Not responded");
    expect(RFQ_RESPONSE_STATUS.draft_quote.label).toBe("Draft quote");
  });
});

describe("times", () => {
  it("formats message and inbox times in UTC by default", () => {
    expect(formatMessageTime("2026-11-28T09:12:00Z")).toBe("28 Nov 2026, 09:12");
    expect(formatMessageTime("2026-11-28T23:30:00Z", "Asia/Dhaka")).toBe("29 Nov 2026, 05:30");
    expect(formatInboxTime("2026-11-30T03:12:00Z", NOW)).toBe("03:12");
    expect(formatInboxTime("2026-11-29T14:30:00Z", NOW)).toBe("29 Nov 2026");
    expect(formatMessageTime("nope")).toBe("–");
  });

  it("formats elapsed time", () => {
    expect(formatElapsed(20_000)).toBe("just now");
    expect(formatElapsed(35 * 60_000)).toBe("35 min");
    expect(formatElapsed(9.5 * 3_600_000)).toBe("9 h");
    expect(formatElapsed(86_400_000)).toBe("1 day");
    expect(formatElapsed(3 * 86_400_000)).toBe("3 days");
  });
});

describe("replyDueState (BR-INQ-11)", () => {
  const t = (receivedAt: string, extra = {}) => ({ receivedAt, ...extra });
  it("counts down the 24 h window from replyDueAt", () => {
    const s = replyDueState(t("2026-11-30T03:00:00Z", { replyDueAt: "2026-12-01T03:00:00Z" }), NOW);
    expect(s).toEqual({
      tone: "due",
      short: "Reply within 15 h",
      sentence: "Received 9 h ago, reply within 24 h to keep your response rate.",
    });
  });
  it("adds the response rate only when given (FF_SUPPLIER_METRICS)", () => {
    expect(replyDueState(t("2026-11-30T03:00:00Z"), NOW, 96)?.sentence).toBe(
      "Received 9 h ago, reply within 24 h to keep your 96% response rate.",
    );
  });
  it("turns soon under 4 h and overdue after 24 h", () => {
    expect(replyDueState(t("2026-11-29T14:30:00Z"), NOW)).toMatchObject({
      tone: "soon",
      short: "Reply within 3 h",
    });
    expect(replyDueState(t("2026-11-29T12:20:00Z"), NOW)).toMatchObject({
      tone: "soon",
      short: "Reply within 20 min",
    });
    expect(replyDueState(t("2026-11-28T08:00:00Z"), NOW)).toMatchObject({
      tone: "overdue",
      short: "Reply overdue",
    });
  });
  it("is null after the first reply or without timing", () => {
    expect(
      replyDueState(t("2026-11-28T08:00:00Z", { firstRepliedAt: "2026-11-28T09:00:00Z" }), NOW),
    ).toBeNull();
    expect(replyDueState(null, NOW)).toBeNull();
    expect(replyDueState(t("garbage"), NOW)).toBeNull();
  });
});

describe("thread helpers", () => {
  const m = (id: string, over: Partial<ThreadMessageLike> = {}): ThreadMessageLike => ({
    id,
    side: "buyer",
    isInternal: false,
    isMine: false,
    createdAt: "2026-11-30T09:00:00Z",
    ...over,
  });
  const thread = [
    m("a"),
    m("b", { side: "supplier", isMine: true }),
    m("c"),
    m("n", { side: "supplier", isMine: true, isInternal: true }),
    m("s", { side: "system" }),
    m("d"),
  ];
  it("places the unread divider before the last n incoming messages, skipping notes and system lines", () => {
    expect(firstUnreadIndex(thread, 0)).toBe(-1);
    expect(firstUnreadIndex(thread, 1)).toBe(5);
    expect(firstUnreadIndex(thread, 2)).toBe(2);
    expect(firstUnreadIndex(thread, 9)).toBe(0);
    expect(firstUnreadIndex([], 2)).toBe(-1);
  });
  it("gives read state only for the caller's own non-note messages", () => {
    expect(readState({ isMine: true, isInternal: false, side: "buyer", readAt: null })).toBe(
      "sent",
    );
    expect(readState({ isMine: true, isInternal: false, side: "buyer", readAt: "x" })).toBe("read");
    expect(readState({ isMine: true, isInternal: true, side: "supplier" })).toBeNull();
    expect(readState({ isMine: false, isInternal: false, side: "supplier" })).toBeNull();
  });
});

describe("RFQ buyer summary (BR-RFQ-13)", () => {
  it("lists country, business type, member since and email verified only", () => {
    expect(
      buyerSummaryParts({
        country: "DE",
        businessType: "sourcing_agent",
        memberSince: 2018,
        emailVerified: true,
      }),
    ).toEqual(["Germany", "Sourcing agent", "Member since 2018", "Email verified"]);
    expect(buyerSummaryParts({ country: null, businessType: null, emailVerified: null })).toEqual(
      [],
    );
  });
  it("names countries from ISO codes", () => {
    expect(countryName("bd")).toBe("Bangladesh");
    expect(countryName(null)).toBeNull();
  });
});

describe("reason presets and validation (BR-GEN-14, contract bodies)", () => {
  it("follows the request bodies: which actions need a reason", () => {
    expect(reasonPreset("quotation", "accept").reason).toBe("none");
    expect(reasonPreset("quotation", "reject")).toMatchObject({
      reason: "required",
      maxLength: 500,
    });
    expect(reasonPreset("quotation", "withdraw")).toMatchObject({
      reason: "required",
      maxLength: 1000,
    });
    expect(reasonPreset("rfq", "cancel").reason).toBe("optional");
    expect(reasonPreset("rfq", "remove").reason).toBe("required");
    expect(reasonPreset("rfq", "close").reason).toBe("none");
    expect(reasonPreset("inquiry", "close").reason).toBe("none");
    expect(reasonPreset("quotation", "accept").confirmLabel).toBe("Accept Quotation");
    expect(reasonPreset("quotation", "accept").tone).toBe("default");
    expect(reasonPreset("rfq", "remove").tone).toBe("danger");
  });
  it("falls back to a reason-required generic preset", () => {
    expect(reasonPreset("inquiry", "remove")).toMatchObject({
      verb: "Remove inquiry",
      confirmLabel: "Remove Inquiry",
      reason: "required",
    });
  });
  it("validates length with plain, non-blaming text", () => {
    const req = { mode: "required" as const, minLength: 3, maxLength: 10 };
    expect(validateReason("", req)).toBe("Add a reason to continue.");
    expect(validateReason("  ", req)).toBe("Add a reason to continue.");
    expect(validateReason("ab", req)).toBe("Add a few more words: at least 3 characters.");
    expect(validateReason("abcdefghijk", req)).toBe(
      "Shorten the reason to 10 characters or fewer.",
    );
    expect(validateReason("fine", req)).toBeNull();
    expect(validateReason("", { mode: "optional" })).toBeNull();
    expect(validateReason("ab", { mode: "optional" })).not.toBeNull();
    expect(validateReason("", { mode: "none" })).toBeNull();
  });
});
