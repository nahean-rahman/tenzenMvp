// TKT-01 agent dashboard (WF-077), SLA-01 SLA dashboard (WF-081, FF_SLA_ESCALATION_RULES) and SLA-02 targets.
// Live queries per request, no cache. Indicators are computed at read time (sla-sql.ts = shared `slaState`), so nothing
// depends on CRON-07 having run (ADR-011 item 8). Metric definitions are the B-100 / BR-ADM-17 proposals:
// - Open = Open + Assigned + Pending; Unassigned = Open without an assignee;
// - Resolved today = resolved since 00:00 Asia/Dhaka; Avg first response = mean of first_responded_at − created_at over
//   tickets created in the window that have a first response;
// - first-response met % = responded by first_response_due, over tickets created in the window whose first response is
//   made or overdue; resolution met % = resolved by resolution_due, over tickets resolved in the window.
import { Prisma } from "@tenzen/db";
import { TICKET_PRIORITY_VALUES, type SlaDashboard, type SlaPolicyList, type SupportDashboard } from "@tenzen/shared";
import { now } from "../../clock";
import { db } from "../../db";
import type { SessionContext } from "../../session";
import { ticketCategoryOf } from "../tickets";
import { SLA_TARGETS } from "../ticket-sla";
import { staffTicketCategoryScope, ticketCategoryScopeWhere } from "../ticket-state";
import { dhakaDayStart, OPEN_STATUSES } from "./common";
import { escalationDto, escalationSelect, summaryDtos } from "./dto";
import { EFFECTIVE_DUE_SQL, slaBucketCount, slaBucketSql, slaSortKey } from "./sla-sql";

const DAY_MS = 86_400_000;

async function scopeOf(ctx: SessionContext) {
  const categories = staffTicketCategoryScope(ctx.principal);
  return { categories, where: await ticketCategoryScopeWhere(db(), categories) } as const;
}

async function avgFirstResponseMinutes(since: Date, extra: Prisma.Sql = Prisma.empty): Promise<number | null> {
  const rows = await db().$queryRaw<{ m: number | null }[]>`
    SELECT avg(EXTRACT(EPOCH FROM (first_responded_at - created_at)) / 60)::float8 AS m
      FROM tickets WHERE first_responded_at IS NOT NULL AND created_at >= ${since}::timestamptz ${extra}`;
  return roundMinutes(rows[0]?.m);
}

const roundMinutes = (m: number | null | undefined): number | null => (m === null || m === undefined ? null : Math.round(m * 10) / 10);

export async function getSupportDashboard(ctx: SessionContext, q: { days: number }): Promise<SupportDashboard> {
  const at = now();
  const { categories, where: scope } = await scopeOf(ctx);
  const since = new Date(dhakaDayStart(at).getTime() - (q.days - 1) * DAY_MS);
  const live = { status: { in: [...OPEN_STATUSES] } };
  const [open, unassigned, slaAtRisk, slaBreached, resolvedToday, avgFirst, mine, cats, created, resolved, esc] = await Promise.all([
    db().ticket.count({ where: { ...scope, ...live } }),
    db().ticket.count({ where: { ...scope, status: "open", assigneeId: null } }),
    slaBucketCount(db(), "at_risk", at, { categories }),
    slaBucketCount(db(), "breached", at, { categories }),
    db().ticket.count({ where: { ...scope, resolvedAt: { gte: dhakaDayStart(at), lte: at } } }),
    avgFirstResponseMinutes(new Date(at.getTime() - q.days * DAY_MS)),
    db().ticket.findMany({ where: { ...scope, ...live, assigneeId: ctx.user.id } }),
    db().ticket.groupBy({ by: ["category"], where: { ...scope, ...live }, _count: { _all: true } }),
    db().$queryRaw<{ d: string; n: bigint }[]>`
      SELECT to_char((created_at AT TIME ZONE 'Asia/Dhaka')::date, 'YYYY-MM-DD') AS d, count(*) AS n FROM tickets
       WHERE created_at >= ${since}::timestamptz AND created_at <= ${at}::timestamptz GROUP BY 1`,
    db().$queryRaw<{ d: string; n: bigint }[]>`
      SELECT to_char((resolved_at AT TIME ZONE 'Asia/Dhaka')::date, 'YYYY-MM-DD') AS d, count(*) AS n FROM tickets
       WHERE resolved_at >= ${since}::timestamptz AND resolved_at <= ${at}::timestamptz GROUP BY 1`,
    db().ticketEscalation.findMany({
      where: { status: "open", ticket: { assigneeId: ctx.user.id } },
      select: escalationSelect,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 10,
    }),
  ]);
  mine.sort((a, b) => {
    const [ga, ka] = slaSortKey(a);
    const [gb, kb] = slaSortKey(b);
    return ga - gb || ka - kb || (a.id < b.id ? -1 : 1);
  });
  const byCategory = new Map<string, number>();
  for (const c of cats) byCategory.set(ticketCategoryOf(c.category), (byCategory.get(ticketCategoryOf(c.category)) ?? 0) + c._count._all);
  const createdBy = new Map(created.map((r) => [r.d, Number(r.n)]));
  const resolvedBy = new Map(resolved.map((r) => [r.d, Number(r.n)]));
  const trend = [];
  for (let i = 0; i < q.days; i += 1) {
    const day = new Date(since.getTime() + i * DAY_MS + 6 * 3_600_000).toISOString().slice(0, 10);
    trend.push({ date: day, created: createdBy.get(day) ?? 0, resolved: resolvedBy.get(day) ?? 0 });
  }
  return {
    kpis: { open, unassigned, slaAtRisk, slaBreached, resolvedToday, avgFirstResponseMinutes: avgFirst, csat: null },
    myQueue: await summaryDtos(db(), mine.slice(0, 10), at),
    byCategory: [...byCategory].map(([category, n]) => ({ category: category as never, open: n })),
    trend,
    escalationsAwaitingMe: esc.map((e) => escalationDto(ctx, e)),
  };
}

// ---- SLA-01 ---------------------------------------------------------------------------------------------------------

export async function getSlaDashboard(_ctx: SessionContext, q: { days: number }): Promise<SlaDashboard> {
  const at = now();
  const since = new Date(at.getTime() - q.days * DAY_MS);
  const due = EFFECTIVE_DUE_SQL;
  // Performance review M5 P2-4: one GROUP BY for the per-priority row (was 16 sequential statements) and the ten most
  // recent breaches straight from SQL (was every breached ticket loaded and sorted in memory).
  const [fr, rs, groups, breachKeys] = await Promise.all([
    db().$queryRaw<{ met: bigint; total: bigint }[]>`
      SELECT count(*) FILTER (WHERE first_responded_at IS NOT NULL AND first_responded_at <= first_response_due) AS met,
             count(*) AS total
        FROM tickets
       WHERE created_at >= ${since}::timestamptz AND first_response_due IS NOT NULL
         AND (first_responded_at IS NOT NULL OR first_response_due < ${at}::timestamptz)`,
    db().$queryRaw<{ met: bigint; total: bigint }[]>`
      SELECT count(*) FILTER (WHERE resolution_due IS NOT NULL AND resolved_at <= resolution_due) AS met, count(*) AS total
        FROM tickets WHERE resolved_at >= ${since}::timestamptz AND resolved_at <= ${at}::timestamptz`,
    db().$queryRaw<{ priority: string; open: number; at_risk: number; breached: number; avg_first: number | null }[]>`
      SELECT priority::text AS priority,
             count(*) FILTER (WHERE status IN ('open', 'assigned', 'pending'))::int AS open,
             count(*) FILTER (WHERE ${slaBucketSql("at_risk", at)})::int AS at_risk,
             count(*) FILTER (WHERE ${slaBucketSql("breached", at)})::int AS breached,
             (avg(EXTRACT(EPOCH FROM (first_responded_at - created_at)) / 60)
               FILTER (WHERE first_responded_at IS NOT NULL AND created_at >= ${since}::timestamptz))::float8 AS avg_first
        FROM tickets
       WHERE status IN ('open', 'assigned', 'pending') OR created_at >= ${since}::timestamptz
       GROUP BY priority`,
    db().$queryRaw<{ id: string }[]>`
      SELECT id::text AS id FROM tickets WHERE ${slaBucketSql("breached", at)} ORDER BY ${due} DESC, id DESC LIMIT 10`,
  ]);
  const pct = (r: { met: bigint; total: bigint } | undefined) =>
    r && Number(r.total) > 0 ? Math.round((Number(r.met) / Number(r.total)) * 1000) / 10 : null;
  const byKey = new Map(groups.map((g) => [g.priority, g]));
  const byPriority = [...TICKET_PRIORITY_VALUES].reverse().map((priority) => {
    const g = byKey.get(priority);
    return {
      priority,
      open: g?.open ?? 0,
      atRisk: g?.at_risk ?? 0,
      breached: g?.breached ?? 0,
      avgFirstResponseMinutes: roundMinutes(g?.avg_first),
    };
  });
  const breachIds = breachKeys.map((k) => k.id);
  const breachRows = breachIds.length ? await db().ticket.findMany({ where: { id: { in: breachIds } } }) : [];
  const rowById = new Map(breachRows.map((r) => [r.id, r]));
  const recent = breachIds.map((id) => rowById.get(id)).filter((r): r is (typeof breachRows)[number] => !!r);
  return {
    days: q.days,
    firstResponseMetPct: pct(fr[0]),
    resolutionMetPct: pct(rs[0]),
    atRisk: byPriority.reduce((n, p) => n + p.atRisk, 0),
    breached: byPriority.reduce((n, p) => n + p.breached, 0),
    byPriority,
    recentBreaches: await summaryDtos(db(), recent, at),
  };
}

// ---- SLA-02 ---------------------------------------------------------------------------------------------------------

/** BR-TKT-02 targets (read-only; `ticket-sla.ts` SLA_TARGETS is what the server computes with) and the B-30 calendar. */
export function getSlaPolicies(): SlaPolicyList {
  return {
    items: [...TICKET_PRIORITY_VALUES].reverse().map((priority) => {
      const t = SLA_TARGETS[priority];
      return {
        priority,
        firstResponseMinutes: "hours" in t.firstResponse ? t.firstResponse.hours * 60 : t.firstResponse.businessDays * 9 * 60,
        resolutionMinutes: "hours" in t.resolution ? t.resolution.hours * 60 : null,
        resolutionBusinessDays: "businessDays" in t.resolution ? t.resolution.businessDays : null,
        editable: false,
      };
    }),
    calendar: {
      timezone: "Asia/Dhaka",
      days: ["sun", "mon", "tue", "wed", "thu"],
      start: "09:00",
      end: "18:00",
      source: "BR-TKT-13 (proposed default, B-30)",
    },
  };
}
