// Pure display helpers for the dispute screens (T5-16): category and decision wording (BR-DSP-06, BR-DSP-09), the
// stage list (CLAUDE.md dispute machine), and the mappings from the contract shapes to the @tenzen/ui case components
// (CaseThread, EvidenceGallery, CaseTimeline). No React, no network; unit-tested in labels.test.ts.
import {
  DISPUTE_CATEGORY_VALUES,
  DISPUTE_DECISION_VALUES,
  DISPUTE_STATUSES,
  formatMoney,
  type Currency,
  type DisputeCategory,
  type DisputeDecision,
  type DisputeEvent,
  type DisputeEvidence,
  type DisputeMessage,
  type DisputeStatus,
} from "@tenzen/shared";

/** BR-DSP-06 (06 §12) issue categories, in the spec's order. */
export const DISPUTE_CATEGORY_LABELS: Record<DisputeCategory, string> = {
  not_received: "Not received",
  quality_not_as_described: "Quality not as described",
  short_shipment: "Short shipment",
  damaged: "Damaged",
  late_delivery: "Late delivery",
  wrong_item: "Wrong item",
  documentation_issue: "Documentation issue",
  payment_issue: "Payment issue",
};
export const DISPUTE_CATEGORY_OPTIONS = DISPUTE_CATEGORY_VALUES.map((c) => ({
  value: c,
  label: DISPUTE_CATEGORY_LABELS[c],
}));
export const categoryLabel = (c: string) => DISPUTE_CATEGORY_LABELS[c as DisputeCategory] ?? c;

/** BR-DSP-09 decisions (06 §12 wording: "Rejected claim" is shown as "Claim rejected"). */
export const DISPUTE_DECISION_TEXT: Record<DisputeDecision, string> = {
  full_refund: "Full refund",
  partial_refund: "Partial refund",
  replacement: "Replacement",
  claim_rejected: "Claim rejected",
  mutual_agreement: "Mutual agreement",
};
export const DISPUTE_DECISION_OPTIONS = DISPUTE_DECISION_VALUES.map((d) => ({
  value: d,
  label: DISPUTE_DECISION_TEXT[d],
}));
export const decisionLabel = (d: string) => DISPUTE_DECISION_TEXT[d as DisputeDecision] ?? d;
/** ADSP-08: a refund amount is required for these decisions and refused for the others. */
export const decisionNeedsRefund = (d: string) => d === "full_refund" || d === "partial_refund";

export const DISPUTE_STATUS_TEXT: Record<DisputeStatus, string> = {
  open: "Open",
  investigating: "Investigating",
  waiting_info: "Waiting for Information",
  resolved: "Resolved",
  closed: "Closed",
};

export type StageState = "done" | "current" | "upcoming" | "skipped";
export interface Stage {
  status: DisputeStatus;
  label: string;
  state: StageState;
  /** Caption under the label ("On submit", "If needed"). */
  caption: string | null;
}

/**
 * The five dispute stages with their state for the current status (WF-105 "Dispute Stages", WF-073 status rail).
 * `null` = not opened yet (intake): Open is the stage reached on submit. Waiting for Information is optional: once the
 * case is past it without having used it, it reads "skipped" (`infoRequested` false).
 */
export function disputeStages(current: DisputeStatus | null, infoRequested = false): Stage[] {
  const idx = current ? DISPUTE_STATUSES.indexOf(current) : -1;
  return DISPUTE_STATUSES.map((s, i) => {
    let state: StageState;
    if (current === null) state = "upcoming";
    else if (i < idx) state = s === "waiting_info" && !infoRequested ? "skipped" : "done";
    else if (i === idx) state = current === "closed" ? "done" : "current";
    else state = "upcoming";
    const caption =
      current === null && s === "open"
        ? "On submit"
        : s === "waiting_info" && state === "upcoming"
          ? "If needed"
          : s === "waiting_info" && state === "skipped"
            ? "Not needed"
            : null;
    return { status: s, label: DISPUTE_STATUS_TEXT[s], state, caption };
  });
}

/** "$3,480.00"; "—" without an amount. Masked amounts are rendered by `MaskedAmount`, not here. */
export const moneyText = (m: { amountMinor: number; currency: string } | null | undefined) =>
  m ? formatMoney({ amountMinor: m.amountMinor, currency: m.currency as Currency }) : "—";

/** Whole days since an instant (0 on the first day). */
export function ageDays(iso: string, now = Date.now()): number {
  return Math.max(0, Math.floor((now - Date.parse(iso)) / 86_400_000));
}

/** "1 day" / "6 days" / "Today". */
export function ageText(iso: string, now = Date.now()): string {
  const d = ageDays(iso, now);
  return d === 0 ? "Today" : d === 1 ? "1 day" : `${d} days`;
}

/** Minor units as a number for the request body (MoneyField keeps bigint); null when unsafe or not positive. */
export function minorForBody(minor: bigint | null): number | null {
  if (minor === null || minor <= 0n || minor > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(minor);
}

// ---- Contract → @tenzen/ui case components ----------------------------------------------------------------------------

type Party = "buyer" | "supplier" | "staff";

/** DisputeMessage → CaseMessage. `viewerSide` marks the viewer's own side as "You" (party views). */
export function toCaseMessage(m: DisputeMessage, viewerSide: Party | null) {
  return {
    id: m.id,
    body: m.body,
    party: m.side,
    sender: {
      name: m.author.name,
      companyName: m.author.companyName ?? null,
      role: m.author.role ?? null,
    },
    isInternal: m.internal,
    isMine: viewerSide !== null && viewerSide !== "staff" && m.side === viewerSide,
    attachments: m.attachments.map((a) => ({
      uploadId: a.uploadId,
      fileName: a.fileName,
      contentType: a.contentType ?? null,
      sizeBytes: a.sizeBytes ?? null,
      contentUrl: a.contentUrl,
    })),
    createdAt: m.createdAt,
  };
}

/** DisputeEvidence → EvidenceItem (rows whose file is gone are left out: nothing to open). */
export function toEvidenceItems(items: readonly DisputeEvidence[]) {
  return items.flatMap((e) =>
    e.file
      ? [
          {
            id: e.id,
            fileName: e.file.fileName,
            contentType: e.file.contentType ?? null,
            sizeBytes: e.file.sizeBytes ?? null,
            contentUrl: e.file.contentUrl,
            thumbnailUrl: e.file.contentType?.startsWith("image/") ? e.file.contentUrl : null,
            uploadedBy: {
              name: e.uploadedBy.name,
              party: e.side,
              companyName: e.uploadedBy.companyName ?? null,
            },
            note: e.note ?? null,
            createdAt: e.createdAt,
          },
        ]
      : [],
  );
}

/** DisputeEvent[] → CaseEvent[] newest first (CaseTimeline expects newest first). */
export function toCaseEvents(events: readonly DisputeEvent[]) {
  return [...events]
    .sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt))
    .map((e) => ({
      id: e.id,
      kind: e.kind,
      fromStatus: e.fromStatus ?? null,
      toStatus: e.toStatus ?? null,
      metadata: e.metadata ?? null,
      actor: {
        kind: e.actor.kind,
        name: e.actor.name,
        companyName: e.actor.companyName ?? null,
        role: e.actor.role ?? null,
      },
      note: e.note ?? null,
      visibility: e.visibility,
      occurredAt: e.occurredAt,
    }));
}

/** The party a party view belongs to, as the other side's name ("the supplier"). */
export const otherSide = (side: "buyer" | "supplier") => (side === "buyer" ? "supplier" : "buyer");

/**
 * BR-DSP-04 window as the API enforces it while FF_DISPUTE_WINDOW_EXTENDED is off: buyers from In Transit or Delivered;
 * suppliers in any non-terminal status. Only used to explain why the form is not offered; the server decides (409).
 */
export function partyWindowOpen(
  side: "buyer" | "supplier",
  orderStatus: string,
  extended: boolean,
): boolean {
  if (extended)
    return [
      "accepted",
      "processing",
      "ready_for_shipment",
      "shipped",
      "in_transit",
      "delivered",
      "payment_cleared",
    ].includes(orderStatus);
  if (side === "buyer") return orderStatus === "in_transit" || orderStatus === "delivered";
  return !["completed", "cancelled", "rejected"].includes(orderStatus);
}
