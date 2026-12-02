// T3-11 unit tests: the SINQ-01/02 response-time indicator (BR-INQ-11, components/schemas/InquiryResponseTiming).
import { describe, expect, it } from "vitest";
import { REPLY_WINDOW_MS, responseTiming } from "./supplier-inquiries";

describe("responseTiming (BR-INQ-11)", () => {
  const received = new Date("2026-11-24T08:00:00.000Z");

  it("unanswered: replyDueAt = receivedAt + 24 h", () => {
    expect(REPLY_WINDOW_MS).toBe(86_400_000);
    expect(responseTiming(received, null)).toEqual({
      receivedAt: "2026-11-24T08:00:00.000Z",
      firstRepliedAt: null,
      replyDueAt: "2026-11-25T08:00:00.000Z",
    });
  });

  it("answered (even after the window): replyDueAt is null and firstRepliedAt is returned", () => {
    const replied = new Date("2026-11-26T09:30:00.000Z");
    expect(responseTiming(received, replied)).toEqual({
      receivedAt: "2026-11-24T08:00:00.000Z",
      firstRepliedAt: "2026-11-26T09:30:00.000Z",
      replyDueAt: null,
    });
  });
});
