import { describe, expect, it } from "vitest";
import { VERIFICATION_AUDIT_ACTIONS } from "@tenzen/shared";
import {
  AUDIT_ACTION_LABELS,
  AUDIT_EVENT_FILTERS,
  REJECT_REASON_LABELS,
  caseAge,
  dateText,
  dateTimeText,
  durationText,
  legalFieldLabel,
  legalValueText,
  sniffPreviewKind,
} from "./labels";

describe("verification console labels", () => {
  it("names every VCASE-13 audit action and offers only real actions as filters", () => {
    for (const a of VERIFICATION_AUDIT_ACTIONS) expect(AUDIT_ACTION_LABELS[a], a).toBeTruthy();
    for (const f of AUDIT_EVENT_FILTERS) expect(VERIFICATION_AUDIT_ACTIONS as readonly string[]).toContain(f.value);
  });

  it("has a label for every spec 06 §5 reason code", () => {
    expect(Object.keys(REJECT_REASON_LABELS).sort()).toEqual(
      ["expired", "illegible", "name_mismatch", "other", "suspected_tampering", "wrong_document"],
    );
  });

  it("compares case age with the 3-day target (BR-VER-18)", () => {
    expect(caseAge(5)).toMatchObject({ days: 0, text: "Under 1 day", tone: "neutral", overTarget: false });
    expect(caseAge(30)).toMatchObject({ days: 1, text: "1 day", tone: "neutral" });
    expect(caseAge(49)).toMatchObject({ days: 2, tone: "warning", overTarget: false });
    expect(caseAge(72)).toMatchObject({ days: 3, text: "3 days", tone: "error", overTarget: true });
  });

  it("formats dates as 24 Nov 2026 (date-only and timestamps)", () => {
    expect(dateText("2026-11-24")).toBe("24 Nov 2026");
    expect(dateText("2026-11-24T23:30:00.000Z")).toBe("24 Nov 2026");
    expect(dateText(null)).toBe("Not set");
    expect(dateTimeText("2026-11-25T10:20:00.000Z")).toBe("25 Nov 2026, 10:20 UTC");
    expect(durationText(null)).toBe("No decisions yet");
    expect(durationText(18)).toBe("18 hours");
    expect(durationText(57.6)).toBe("2.4 days");
  });

  it("labels pending legal changes and renders licence objects as text", () => {
    expect(legalFieldLabel("legalName")).toBe("Legal name");
    expect(legalFieldLabel("legal.registrationNumber")).toBe("Registration number");
    expect(legalFieldLabel("legal.someNewField")).toBe("Some New Field");
    expect(legalValueText({ number: "TL-1", issuingAuthority: "Feni Pourashava", expiresAt: "2027-06-30" })).toBe(
      "TL-1 · Feni Pourashava · expires 30 Jun 2027",
    );
    expect(legalValueText(null)).toBe("");
    expect(legalValueText("C-118204")).toBe("C-118204");
  });

  it("only previews real PDFs and images (magic bytes, never HTML)", () => {
    const b = (s: string) => new TextEncoder().encode(s);
    expect(sniffPreviewKind(b("%PDF-1.4\n"))).toBe("pdf");
    expect(sniffPreviewKind(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe("png");
    expect(sniffPreviewKind(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("jpeg");
    expect(sniffPreviewKind(b("RIFF\0\0\0\0WEBPVP8 "))).toBe("webp");
    expect(sniffPreviewKind(b("<html><script>alert(1)</script>"))).toBeNull();
    expect(sniffPreviewKind(new Uint8Array())).toBeNull();
  });
});
