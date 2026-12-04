// ADR-011 item 8 (BR-TKT-02/03; B-30 calendar): SLA arithmetic the ticket state service needs beyond the due-time
// computation in ../ticket-sla.ts (`SLA_TARGETS`, `slaDueDates`, `addBusinessHours`), and the read-time indicator.
// - Pause: entering Pending stamps `sla_paused_at`; leaving it pushes `resolution_due` by the paused time — wall-clock
//   time for hour targets (Urgent, High), working time on the B-30 calendar for business-day targets (Medium, Low) — and
//   adds the wall-clock pause to `sla_paused_ms`. The first-response due time is not paused (BR-TKT-02 counts it from
//   creation).
// - Indicator: `slaState` from @tenzen/shared (on_track / at_risk / breached / paused / stopped), computed per request,
//   so no read depends on CRON-07 having run.
import { slaState, type SlaIndicator } from "@tenzen/shared";
import { SLA_TARGETS, addBusinessHours, type TicketPriorityValue } from "../ticket-sla";

const HOUR = 3_600_000;
const DHAKA_OFFSET_MS = 6 * HOUR;
const OPEN_HOUR = 9;
const CLOSE_HOUR = 18;
const WORKING_DAYS = new Set([0, 1, 2, 3, 4]);

/** Working milliseconds between two instants on the B-30 calendar (Sun–Thu, 09:00–18:00 Asia/Dhaka). */
export function businessMsBetween(from: Date, to: Date): number {
  let t = from.getTime();
  const end = to.getTime();
  if (end <= t) return 0;
  let total = 0;
  for (let guard = 0; guard < 3660 && t < end; guard += 1) {
    const local = new Date(t + DHAKA_OFFSET_MS);
    const y = local.getUTCFullYear();
    const m = local.getUTCMonth();
    const d = local.getUTCDate();
    const dayOpen = Date.UTC(y, m, d, OPEN_HOUR) - DHAKA_OFFSET_MS;
    const dayClose = Date.UTC(y, m, d, CLOSE_HOUR) - DHAKA_OFFSET_MS;
    if (WORKING_DAYS.has(local.getUTCDay())) {
      const a = Math.max(t, dayOpen);
      const b = Math.min(end, dayClose);
      if (b > a) total += b - a;
    }
    t = Date.UTC(y, m, d + 1, 0) - DHAKA_OFFSET_MS;
  }
  return total;
}

/** The resolution due time after a pause from `pausedAt` to `at` (see the file header). */
export function shiftedResolutionDue(priority: TicketPriorityValue, resolutionDue: Date, pausedAt: Date, at: Date): Date {
  const target = SLA_TARGETS[priority].resolution;
  if ("hours" in target) return new Date(resolutionDue.getTime() + Math.max(0, at.getTime() - pausedAt.getTime()));
  return addBusinessHours(resolutionDue, businessMsBetween(pausedAt, at) / HOUR);
}

/** The columns a move OUT of Pending writes (resolution due pushed, pause cleared and accumulated). */
export function slaResumeColumns(
  t: { priority: TicketPriorityValue; resolutionDue: Date | null; slaPausedAt: Date | null; slaPausedMs: bigint },
  at: Date,
): Record<string, unknown> {
  if (!t.slaPausedAt) return {};
  return {
    slaPausedAt: null,
    slaPausedMs: t.slaPausedMs + BigInt(Math.max(0, at.getTime() - t.slaPausedAt.getTime())),
    ...(t.resolutionDue ? { resolutionDue: shiftedResolutionDue(t.priority, t.resolutionDue, t.slaPausedAt, at) } : {}),
  };
}

/** The ticket columns the SLA DTO reads. */
export interface TicketSlaRow {
  status: string;
  createdAt: Date;
  firstResponseDue: Date | null;
  resolutionDue: Date | null;
  firstRespondedAt: Date | null;
  firstResponseBreached: boolean;
  slaPausedAt: Date | null;
}

/**
 * components/schemas/TicketSla for one ticket at `at` (BR-TKT-03). The indicator follows the first-response due time
 * until the first response, then the resolution due time.
 */
export function ticketSlaDto(t: TicketSlaRow, at: Date): {
  indicator: SlaIndicator;
  firstResponseDue: string | null;
  resolutionDue: string | null;
  firstRespondedAt: string | null;
  firstResponseBreached: boolean;
  pausedSince: string | null;
  remainingSeconds: number | null;
} {
  const awaitingFirst = t.firstRespondedAt === null && t.firstResponseDue !== null && t.status !== "pending";
  const s = slaState(
    {
      status: t.status,
      startedAt: t.createdAt,
      dueAt: awaitingFirst ? t.firstResponseDue : t.resolutionDue,
      pausedAt: t.slaPausedAt,
    },
    at,
  );
  const iso = (d: Date | null) => (d ? d.toISOString() : null);
  return {
    indicator: s.indicator,
    firstResponseDue: iso(t.firstResponseDue),
    resolutionDue: iso(t.resolutionDue),
    firstRespondedAt: iso(t.firstRespondedAt),
    firstResponseBreached: t.firstResponseBreached || (t.firstRespondedAt === null && t.firstResponseDue !== null && t.firstResponseDue.getTime() < at.getTime()),
    pausedSince: t.status === "pending" ? iso(t.slaPausedAt) : null,
    remainingSeconds: s.remainingSeconds,
  };
}
