import { Ban, Check, CirclePause, X } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../cn";
import {
  EFFECTIVE_CANCELLED_LABEL,
  lifecycleSteps,
  type LifecycleInput,
  type LifecycleStep,
  type LifecycleStepState,
} from "../lib/orders";
import { DateText } from "./misc";
import { LoadingRegion, Skeleton } from "./skeleton";

export interface OrderLifecycleStepperProps extends LifecycleInput {
  /** Side-state details: when it happened, by whom (party view: "Tenzen Operations"), and the reason when shown. */
  side?: { at?: string | null; by?: string | null; reason?: string | null };
  /** Shown on the In Transit step while it is current: "ETA 6 Dec 2026" (`YYYY-MM-DD` or ISO). */
  eta?: string | null;
  /**
   * `vertical` (default; detail side rails, WF-026 / WF-069) or `auto`: horizontal once the component's own width
   * reaches 1024 px (container query), vertical below.
   */
  orientation?: "vertical" | "auto";
  /** Accessible name of the step list. Default "Order lifecycle". */
  label?: string;
  loading?: boolean;
  className?: string;
}

const STATE_TEXT: Record<LifecycleStepState, string> = {
  done: "completed",
  current: "current step",
  held: "on hold at this step",
  stopped: "stopped at this step",
  upcoming: "not started",
  skipped: "not reached",
};

/**
 * The 10-step order lifecycle (CLAUDE.md, spec 08 §B) with the side states Cancelled, Rejected and On Hold. An ordered
 * list: each step has a visible label, a date or state word, and a screen-reader state; the current (or held) step
 * has aria-current="step". Side states add a summary above the list, so the meaning never rests on the marker colour.
 */
export function OrderLifecycleStepper({
  side: sideInfo,
  eta,
  orientation = "vertical",
  label = "Order lifecycle",
  loading,
  className,
  ...input
}: OrderLifecycleStepperProps) {
  if (loading) {
    return (
      <LoadingRegion label={`Loading ${label.toLowerCase()}`} className={className}>
        <div aria-hidden="true" className="flex flex-col gap-4">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="flex items-center gap-3">
              <Skeleton className="size-7 shrink-0 rounded-pill" />
              <Skeleton className="h-4 w-40" />
            </div>
          ))}
        </div>
      </LoadingRegion>
    );
  }
  const { steps, side } = lifecycleSteps(input);
  const auto = orientation === "auto";
  const lateCancel =
    side === "cancelled" && input.effectiveStatus === "cancelled" && input.status !== "cancelled";
  return (
    <div
      className={cn("@container flex flex-col gap-4", className)}
      data-side-state={side ?? undefined}
    >
      {side ? (
        <SideSummary
          side={side}
          lateCancel={lateCancel}
          at={sideInfo?.at ?? null}
          by={sideInfo?.by ?? null}
          reason={sideInfo?.reason ?? null}
          step={steps.find((s) => s.state === "held" || s.state === "stopped")?.label ?? null}
        />
      ) : null}
      <ol
        aria-label={label}
        className={cn("m-0 flex list-none flex-col p-0", auto && "@5xl:flex-row")}
        data-orientation={orientation}
      >
        {steps.map((s, i) => (
          <StepItem
            key={s.status}
            step={s}
            index={i}
            last={i === steps.length - 1}
            auto={auto}
            side={side}
            eta={s.status === "in_transit" && s.state === "current" ? (eta ?? null) : null}
          />
        ))}
      </ol>
    </div>
  );
}

function StepItem({
  step,
  index,
  last,
  auto,
  side,
  eta,
}: {
  step: LifecycleStep;
  index: number;
  last: boolean;
  auto: boolean;
  side: string | null;
  eta: string | null;
}) {
  const active = step.state === "current" || step.state === "held";
  const rejected = side === "rejected";
  return (
    <li
      aria-current={active ? "step" : undefined}
      data-state={step.state}
      data-status={step.status}
      className={cn(
        "relative flex gap-3 pb-4 last:pb-0",
        auto && "@5xl:flex-1 @5xl:flex-col @5xl:gap-2 @5xl:pb-0",
      )}
    >
      {!last ? (
        <>
          <span
            aria-hidden="true"
            className={cn(
              "absolute top-8 -bottom-0 left-[13px] w-0.5",
              step.state === "done" ? "bg-success-strong" : "bg-line-strong",
              auto && "@5xl:hidden",
            )}
          />
          {auto ? (
            <span
              aria-hidden="true"
              className={cn(
                "absolute top-[13px] right-0 left-9 hidden h-0.5 @5xl:block",
                step.state === "done" ? "bg-success-strong" : "bg-line-strong",
              )}
            />
          ) : null}
        </>
      ) : null}
      <Marker state={step.state} index={index} rejected={rejected} />
      <div className={cn("flex min-w-0 flex-col", auto && "@5xl:pr-2")}>
        <p
          className={cn(
            "t-body-strong",
            step.state === "upcoming" || step.state === "skipped" ? "text-ink-muted" : "text-ink",
          )}
        >
          {step.label}
          <span className="sr-only"> ({STATE_TEXT[step.state]})</span>
        </p>
        <StepMeta step={step} side={side} eta={eta} />
      </div>
    </li>
  );
}

function Marker({
  state,
  index,
  rejected,
}: {
  state: LifecycleStepState;
  index: number;
  rejected: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "t-small relative z-[1] flex size-7 shrink-0 items-center justify-center rounded-pill border-2 font-semibold",
        state === "done" && "border-success-strong bg-success-strong text-on-brand",
        state === "current" && "border-brand-orange bg-surface-raised",
        state === "held" && "border-caution bg-caution-tint text-caution",
        state === "stopped" &&
          (rejected
            ? "border-error-strong bg-error-tint text-error-strong"
            : "border-ink-muted bg-neutral-100 text-ink-muted"),
        state === "upcoming" && "border-ink-subtle bg-surface-raised text-ink-muted",
        state === "skipped" && "border-dashed border-ink-subtle bg-surface text-ink-muted",
      )}
    >
      {state === "done" ? (
        <Check size={14} strokeWidth={3} />
      ) : state === "current" ? (
        <span className="size-2.5 rounded-pill bg-brand-orange" />
      ) : state === "held" ? (
        <CirclePause size={14} />
      ) : state === "stopped" ? (
        <X size={14} strokeWidth={3} />
      ) : (
        index + 1
      )}
    </span>
  );
}

function StepMeta({
  step,
  side,
  eta,
}: {
  step: LifecycleStep;
  side: string | null;
  eta: string | null;
}) {
  const parts: ReactNode[] = [];
  if (step.state === "current")
    parts.push(
      <span
        key="cur"
        className="t-mono-caps rounded-sm bg-slate-teal-100 px-1.5 text-slate-teal-700 uppercase"
      >
        Current
      </span>,
    );
  if (step.state === "held") parts.push(<span key="held">On hold here</span>);
  if (step.state === "stopped")
    parts.push(<span key="stop">{side === "rejected" ? "Rejected here" : "Cancelled here"}</span>);
  if (step.at && step.state !== "upcoming" && step.state !== "skipped")
    parts.push(<DateText key="at" value={step.at} />);
  if (eta)
    parts.push(
      <span key="eta">
        ETA <DateText value={/^\d{4}-\d{2}-\d{2}$/.test(eta) ? `${eta}T00:00:00Z` : eta} />
      </span>,
    );
  if (parts.length === 0) return null;
  return (
    <p className="t-small flex flex-wrap items-center gap-x-2 gap-y-1 text-ink-muted">
      {parts.map((p, i) => (
        <span key={i} className="inline-flex items-center gap-2">
          {i > 0 ? <span aria-hidden="true">·</span> : null}
          {p}
        </span>
      ))}
    </p>
  );
}

function SideSummary({
  side,
  lateCancel,
  at,
  by,
  reason,
  step,
}: {
  side: "cancelled" | "rejected" | "on_hold";
  lateCancel: boolean;
  at: string | null;
  by: string | null;
  reason: string | null;
  step: string | null;
}) {
  const title = lateCancel
    ? EFFECTIVE_CANCELLED_LABEL
    : side === "on_hold"
      ? "On Hold"
      : side === "rejected"
        ? "Rejected"
        : "Cancelled";
  const tone =
    side === "on_hold"
      ? "border-caution bg-caution-tint"
      : side === "rejected"
        ? "border-error bg-error-tint"
        : "border-line-strong bg-neutral-100";
  const Icon = side === "on_hold" ? CirclePause : side === "rejected" ? X : Ban;
  return (
    <div
      className={cn("flex gap-3 rounded-md border-l-4 px-4 py-3", tone)}
      data-testid="lifecycle-side-state"
    >
      <Icon
        aria-hidden="true"
        size={18}
        className={cn(
          "mt-0.5 shrink-0",
          side === "on_hold"
            ? "text-caution"
            : side === "rejected"
              ? "text-error-strong"
              : "text-ink-muted",
        )}
      />
      <div className="flex min-w-0 flex-col gap-0.5">
        <p className="t-body-strong text-ink">
          {title}
          {at ? (
            <span className="font-normal text-ink-muted">
              {" "}
              {side === "on_hold" ? "since" : "on"} <DateText value={at} />
            </span>
          ) : null}
        </p>
        <p className="t-small text-ink-muted">
          {side === "on_hold"
            ? `Paused at ${step ?? "its current step"} until it is released.`
            : lateCancel
              ? "The supplier did not accept within 5 days."
              : step
                ? `Stopped at ${step}.`
                : null}
          {by ? <> By {by}.</> : null}
        </p>
        {reason ? (
          <p className="t-body mt-1 text-ink whitespace-pre-line [overflow-wrap:anywhere]">
            <span className="sr-only">Reason: </span>
            {reason}
          </p>
        ) : null}
      </div>
    </div>
  );
}
