// Ticket SLA indicator (BR-TKT-03, ADR-011 item 8; components/schemas/SlaIndicator). Computed at read time from the
// stored due times, so no read depends on CRON-07 having run (ADR-010 item 6 principle):
// - `stopped`  once the ticket is Resolved or Closed (the clock no longer runs);
// - `paused`   while it is Pending (BR-TKT-03; the resolution due time is pushed by the paused time on resume);
// - `breached` when `at` is after the due time;
// - `at_risk`  when the time left is at most 25 % of the target duration (due − start);
// - `on_track` otherwise.
// The due times themselves come from BR-TKT-02 on the B-30 business calendar (`slaDueDates`, server ticket-sla.ts);
// the 25 % share is measured on the wall clock between `start` and `due`. Pure; no Zod.
import type { TicketStatus } from "./status-machines";

/** components/schemas/SlaIndicator */
export const SLA_INDICATORS = ["on_track", "at_risk", "breached", "paused", "stopped"] as const;
export type SlaIndicator = (typeof SLA_INDICATORS)[number];

/** BR-TKT-03: "At risk" when no more than this share of the target duration is left. */
export const SLA_AT_RISK_SHARE = 0.25;

export interface SlaTicketInput {
  status: TicketStatus | string;
  /** When the clock started (ticket creation, or the last re-prioritisation that recomputed the due times). */
  startedAt: Date | string;
  /** The due time being judged (resolution or first response). Null: no target → `on_track` while open. */
  dueAt: Date | string | null;
  /** Set while the SLA is paused (Pending). */
  pausedAt?: Date | string | null;
}

export interface SlaStateResult {
  indicator: SlaIndicator;
  /** Seconds left (negative once breached); null when stopped, paused without a due time, or no due time. */
  remainingSeconds: number | null;
}

const ms = (v: Date | string) => (v instanceof Date ? v.getTime() : new Date(v).getTime());

/** The BR-TKT-03 indicator of one due time at `at`. */
export function slaState(t: SlaTicketInput, at: Date): SlaStateResult {
  if (t.status === "resolved" || t.status === "closed")
    return { indicator: "stopped", remainingSeconds: null };
  if (t.dueAt === null)
    return { indicator: t.status === "pending" ? "paused" : "on_track", remainingSeconds: null };
  const due = ms(t.dueAt);
  // While paused, the remaining time is frozen at the moment the pause started.
  const ref = t.status === "pending" ? (t.pausedAt ? ms(t.pausedAt) : at.getTime()) : at.getTime();
  const remaining = due - ref;
  const remainingSeconds = Math.trunc(remaining / 1000);
  if (t.status === "pending") return { indicator: "paused", remainingSeconds };
  if (remaining < 0) return { indicator: "breached", remainingSeconds };
  const total = due - ms(t.startedAt);
  if (total <= 0 || remaining <= total * SLA_AT_RISK_SHARE)
    return { indicator: "at_risk", remainingSeconds };
  return { indicator: "on_track", remainingSeconds };
}

/** Indicator only. */
export const slaIndicator = (t: SlaTicketInput, at: Date): SlaIndicator =>
  slaState(t, at).indicator;
