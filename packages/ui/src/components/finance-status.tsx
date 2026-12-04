import { CalendarClock, CheckCircle2, CirclePause, Flag, Lock, Minus } from "lucide-react";
import type { Currency } from "@tenzen/shared";
import { cn } from "../cn";
import {
  approvalCountText,
  approvalStage,
  clearanceDisplay,
  MASKED_AMOUNT_LABEL,
  MASKED_AMOUNT_SR,
  maskedAmountText,
  SECOND_APPROVAL_THRESHOLD_TEXT,
  type ClearanceStateLike,
  type SettlementApprovalLike,
} from "../lib/cases";
import { Badge, StatusBadge, type StatusBadgeProps } from "./badge";
import { InlineAlert } from "./feedback";
import { DateText } from "./misc";

type DomainBadgeProps = Omit<StatusBadgeProps, "domain">;

/** Settlement status (spec 08 §I: Scheduled → Processing → Paid / Failed). "Held" and "Reconciled" are not states. */
export const SettlementStatusBadge = (p: DomainBadgeProps) => (
  <StatusBadge domain="settlement" {...p} />
);

/* -------------------------------------------------------------- MaskedAmount */
export interface MaskedAmountProps {
  /** Minor units (number, bigint or the API's numeric string). Null with `masked` false shows "—". */
  amountMinor: bigint | number | string | null | undefined;
  currency?: Currency;
  /** `masked: true` from the API (ADR-010 item 9, BR-FIN-11): the caller may not see finance amounts. */
  masked?: boolean;
  /** Right-align and tabular figures in table cells. */
  align?: "start" | "end";
  className?: string;
}

/**
 * Money that may be masked (spec 12 "M"). Masked shows a lock and the word "Hidden" with a screen-reader reason,
 * never a blank or a fake value; a missing amount shows "—" with "Not available". Never computes or converts.
 */
export function MaskedAmount({
  amountMinor,
  currency = "USD",
  masked,
  align = "start",
  className,
}: MaskedAmountProps) {
  const alignCls = align === "end" ? "justify-end text-right" : undefined;
  if (masked)
    return (
      <span
        data-masked=""
        className={cn("inline-flex items-center gap-1 text-ink-muted", alignCls, className)}
      >
        <Lock aria-hidden="true" size={12} />
        <span aria-hidden="true">{MASKED_AMOUNT_LABEL}</span>
        <span className="sr-only">{MASKED_AMOUNT_SR}</span>
      </span>
    );
  if (amountMinor === null || amountMinor === undefined || amountMinor === "")
    return (
      <span className={cn("inline-flex text-ink-muted", alignCls, className)}>
        <span aria-hidden="true">—</span>
        <span className="sr-only">Not available</span>
      </span>
    );
  return (
    <span className={cn("tabular-nums", alignCls, className)} data-currency={currency}>
      {maskedAmountText(amountMinor, currency)}
    </span>
  );
}

/* ------------------------------------------------------ ClearanceEligibility */
export interface ClearanceEligibilityProps extends ClearanceStateLike {
  /** `chip` (table cell) or `inline` (badge + one explanatory sentence, detail pages). */
  variant?: "chip" | "inline";
  className?: string;
}

const CLEARANCE_ICON = {
  eligible: CheckCircle2,
  not_yet: CalendarClock,
  dispute: Flag,
  hold: CirclePause,
  not_pending: Minus,
} as const;

/**
 * Clearance cell for the Finance queue and payment rows (ADR-011 item 2, BR-PAY-04/05): "Eligible",
 * "Eligible on 27 Nov 2026", "Held: dispute", "On hold" or "Not pending clearance". Pass the output of the shared
 * `clearanceState` predicate; the component never decides eligibility itself. Word + icon, tone only supports it.
 */
export function ClearanceEligibility({
  eligible,
  eligibleAt,
  blockedBy,
  variant = "chip",
  className,
}: ClearanceEligibilityProps) {
  const d = clearanceDisplay({
    eligible,
    eligibleAt: eligibleAt ?? null,
    blockedBy: blockedBy ?? null,
  });
  const Icon = CLEARANCE_ICON[d.key];
  const badge = (
    <Badge
      tone={d.tone}
      icon={<Icon size={12} />}
      data-clearance={d.key}
      className={variant === "chip" ? className : undefined}
    >
      {d.label}
      <span className="sr-only">. {d.description}</span>
    </Badge>
  );
  if (variant === "chip") return badge;
  return (
    <span className={cn("inline-flex flex-col items-start gap-1", className)}>
      {badge}
      <span aria-hidden="true" className="t-small text-ink-muted">
        {d.description}
      </span>
    </span>
  );
}

/* ---------------------------------------------------- TwoPersonApprovalBanner */
export interface TwoPersonApprovalBannerProps extends SettlementApprovalLike {
  /** The signed-in Finance user, to tell "you approved first" from "someone else did". */
  viewerId?: string | null;
  /** Settlement id for the sentence ("STL-3310"). */
  settlementId?: string;
  /** Threshold text; default "$50,000" (BR-FIN-04, net USD, strictly greater). */
  thresholdText?: string;
  className?: string;
}

/**
 * Two-person approval banner (BR-FIN-04/05, CTO D5; WF-071, WF-102). Renders only when the settlement needs a
 * second approval. Says in words who approved, when, and what is left: "You approved first; another Finance user
 * must approve." The approve button stays on the screen (it is the page's one primary action); this banner only
 * explains. Same user twice is refused by the server (409 `second_approver_required`).
 */
export function TwoPersonApprovalBanner({
  viewerId,
  settlementId,
  thresholdText = SECOND_APPROVAL_THRESHOLD_TEXT,
  className,
  ...s
}: TwoPersonApprovalBannerProps) {
  if (!s.requiresSecondApproval) return null;
  const stage = approvalStage(s, viewerId);
  const subject = settlementId
    ? `${settlementId} is over ${thresholdText}`
    : `This settlement is over ${thresholdText}`;
  const first = s.firstApprovedBy;
  const firstAt = s.firstApprovedAt ? (
    <>
      {" "}
      on <DateText value={s.firstApprovedAt} />
    </>
  ) : null;
  const common = {
    ...(className ? { className } : {}),
  };
  switch (stage) {
    case "needs_first":
      return (
        <InlineAlert tone="info" title="Two Finance approvals needed" {...common}>
          {subject}, so two different Finance users must approve it before it is processed.{" "}
          <span className="font-semibold">{approvalCountText(s)}</span>.
        </InlineAlert>
      );
    case "needs_other":
      return (
        <InlineAlert tone="warning" title="Waiting for a second Finance approver" {...common}>
          You approved first{firstAt}. Another Finance user must approve before{" "}
          {settlementId ?? "it"} is processed.{" "}
          <span className="font-semibold">{approvalCountText(s)}</span>.
        </InlineAlert>
      );
    case "needs_second":
      return (
        <InlineAlert tone="warning" title="Second approval needed" {...common}>
          {first?.name ?? "Another Finance user"} approved first{firstAt}. {subject}, so your
          approval as a different Finance user moves it to Processing.{" "}
          <span className="font-semibold">{approvalCountText(s)}</span>.
        </InlineAlert>
      );
    default:
      return (
        <InlineAlert tone="success" title="Both approvals recorded" {...common}>
          Approved by {first?.name ?? "a Finance user"}
          {firstAt}
          {s.secondApprovedBy ? (
            <>
              {" "}
              and {s.secondApprovedBy.name}
              {s.secondApprovedAt ? (
                <>
                  {" "}
                  on <DateText value={s.secondApprovedAt} />
                </>
              ) : null}
            </>
          ) : null}
          . <span className="font-semibold">{approvalCountText(s)}</span>.
        </InlineAlert>
      );
  }
}

/** Compact approval progress for table cells: "1 of 2 approvals" (+ "2nd approval needed"). */
export function SettlementApprovalChip({
  className,
  ...s
}: SettlementApprovalLike & { className?: string }) {
  const stage = approvalStage(s);
  const waiting = stage === "needs_second" || stage === "needs_other";
  return (
    <Badge
      tone={
        waiting ? "action" : stage === "complete" || stage === "single_done" ? "success" : "neutral"
      }
      data-approval={stage}
      wrap
      className={className}
    >
      {approvalCountText(s)}
      {waiting ? (
        <>
          <span aria-hidden="true">·</span>2nd approval needed
        </>
      ) : null}
    </Badge>
  );
}
