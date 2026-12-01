// Ticket SLA due times (BR-TKT-02, approved): first response / resolution by priority
//   Urgent 1 h / 8 h; High 4 h / 24 h; Medium 8 h / 3 business days; Low 24 h / 5 business days.
// Hour targets run on the wall clock. Business-day targets use the B-30 calendar (BR-TKT-13 proposed default, applied
// as M1 recorded): business days Sunday–Thursday, 09:00–18:00 Asia/Dhaka (UTC+6, no daylight saving). One business day
// is the 9 working hours of such a day, so "3 business days" is 27 working hours counted from the creation time.
// Pure functions; callers pass the injectable clock's now().

export type TicketPriorityValue = "low" | "medium" | "high" | "urgent";

const HOUR = 3_600_000;
const DHAKA_OFFSET_MS = 6 * HOUR;
const OPEN_HOUR = 9;
const CLOSE_HOUR = 18;
export const BUSINESS_DAY_HOURS = CLOSE_HOUR - OPEN_HOUR;
/** getUTCDay() of the Dhaka-local date: Sunday 0 … Thursday 4 are working days. */
const WORKING_DAYS = new Set([0, 1, 2, 3, 4]);

type Target = { hours: number } | { businessDays: number };

export const SLA_TARGETS: Record<TicketPriorityValue, { firstResponse: Target; resolution: Target }> = {
  urgent: { firstResponse: { hours: 1 }, resolution: { hours: 8 } },
  high: { firstResponse: { hours: 4 }, resolution: { hours: 24 } },
  medium: { firstResponse: { hours: 8 }, resolution: { businessDays: 3 } },
  low: { firstResponse: { hours: 24 }, resolution: { businessDays: 5 } },
};

/** Adds `hours` of working time on the B-30 calendar to `from`. */
export function addBusinessHours(from: Date, hours: number): Date {
  let remaining = hours * HOUR;
  let t = from.getTime();
  for (let guard = 0; guard < 3660; guard += 1) {
    const local = new Date(t + DHAKA_OFFSET_MS);
    const y = local.getUTCFullYear();
    const m = local.getUTCMonth();
    const d = local.getUTCDate();
    const dayOpen = Date.UTC(y, m, d, OPEN_HOUR) - DHAKA_OFFSET_MS;
    const dayClose = Date.UTC(y, m, d, CLOSE_HOUR) - DHAKA_OFFSET_MS;
    if (WORKING_DAYS.has(local.getUTCDay()) && t < dayClose) {
      const start = Math.max(t, dayOpen);
      const available = dayClose - start;
      if (remaining <= available) return new Date(start + remaining);
      remaining -= available;
    }
    t = Date.UTC(y, m, d + 1, OPEN_HOUR) - DHAKA_OFFSET_MS;
  }
  throw new Error("addBusinessHours: target too far in the future");
}

function due(from: Date, target: Target): Date {
  return "hours" in target ? new Date(from.getTime() + target.hours * HOUR) : addBusinessHours(from, target.businessDays * BUSINESS_DAY_HOURS);
}

/** BR-TKT-02 due times for a ticket created (or re-prioritised) at `from`. */
export function slaDueDates(priority: TicketPriorityValue, from: Date): { firstResponseDue: Date; resolutionDue: Date } {
  const t = SLA_TARGETS[priority];
  return { firstResponseDue: due(from, t.firstResponse), resolutionDue: due(from, t.resolution) };
}
