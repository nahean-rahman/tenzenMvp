// SQL form of the BR-TKT-03 indicator (packages/shared sla.ts `slaState`, ticket-state `ticketSlaDto`) for list filters
// and dashboard counts. Same rule, evaluated at `at` on every read (no dependency on CRON-07 stamps):
// - only Open / Assigned tickets run a clock (Pending is paused, Resolved / Closed stopped);
// - the judged due time is the first-response due until the first response, then the resolution due;
// - breached: due < at; at risk: not breached and (due ≤ created_at or (due − at) ≤ 25 % of (due − created_at)).
import { Prisma, type DbOrTx } from "@tenzen/db";
import { SLA_AT_RISK_SHARE } from "@tenzen/shared";

export const EFFECTIVE_DUE_SQL = Prisma.sql`(CASE WHEN first_responded_at IS NULL AND first_response_due IS NOT NULL THEN first_response_due ELSE resolution_due END)`;

export type SlaBucket = "at_risk_or_breached" | "at_risk" | "breached";

export function slaBucketSql(bucket: SlaBucket, at: Date): Prisma.Sql {
  const due = EFFECTIVE_DUE_SQL;
  const running = Prisma.sql`status IN ('open', 'assigned') AND ${due} IS NOT NULL`;
  // `slaState`: at risk when the window is empty or negative (due ≤ created_at) or the time left is within the share.
  const union = Prisma.sql`(${due} <= created_at OR (${due} - ${at}::timestamptz) <= (${due} - created_at) * ${SLA_AT_RISK_SHARE}::float8)`;
  if (bucket === "breached") return Prisma.sql`(${running} AND ${due} < ${at}::timestamptz)`;
  if (bucket === "at_risk") return Prisma.sql`(${running} AND ${due} >= ${at}::timestamptz AND ${union})`;
  return Prisma.sql`(${running} AND ${union})`;
}

/** Ticket ids in an SLA bucket within an optional category scope (null = every category). */
export async function slaBucketIds(
  tx: DbOrTx,
  bucket: SlaBucket,
  at: Date,
  o: { categories?: string[] | null; priority?: string; assigneeId?: string } = {},
): Promise<string[]> {
  const parts: Prisma.Sql[] = [slaBucketSql(bucket, at)];
  if (o.categories) parts.push(o.categories.length ? Prisma.sql`category = ANY(${o.categories}::text[])` : Prisma.sql`FALSE`);
  if (o.priority) parts.push(Prisma.sql`priority = ${o.priority}::ticket_priority`);
  if (o.assigneeId) parts.push(Prisma.sql`assignee_id = ${o.assigneeId}::uuid`);
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id::text AS id FROM tickets WHERE ${Prisma.join(parts, " AND ")}`;
  return rows.map((r) => r.id);
}

/** Count of tickets in an SLA bucket (dashboard KPIs). */
export async function slaBucketCount(tx: DbOrTx, bucket: SlaBucket, at: Date, o: { categories?: string[] | null; priority?: string } = {}): Promise<number> {
  const parts: Prisma.Sql[] = [slaBucketSql(bucket, at)];
  if (o.categories) parts.push(o.categories.length ? Prisma.sql`category = ANY(${o.categories}::text[])` : Prisma.sql`FALSE`);
  if (o.priority) parts.push(Prisma.sql`priority = ${o.priority}::ticket_priority`);
  const rows = await tx.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM tickets WHERE ${Prisma.join(parts, " AND ")}`;
  return Number(rows[0]?.n ?? 0);
}

/**
 * SQL ORDER BY for `sla_asc`, the same order as sorting by `slaSortKey` then id (performance review M5 P2-3): running
 * clocks (group 0) by their judged due time, paused ones (group 1) by the time they had left, stopped ones (group 3)
 * last; a missing key sorts after every present one (`Number.MAX_SAFE_INTEGER` in `slaSortKey`); ties by id (uuid order
 * is the lexical order of the lower-case text form the in-memory sort compared).
 */
export function slaAscOrderSql(): Prisma.Sql {
  const due = EFFECTIVE_DUE_SQL;
  const group = Prisma.sql`(CASE WHEN status IN ('resolved', 'closed') THEN 3 WHEN status = 'pending' THEN 1 ELSE 0 END)`;
  return Prisma.sql`${group} ASC,
    (CASE WHEN status IN ('open', 'assigned') THEN ${due} END) ASC NULLS LAST,
    (CASE WHEN status = 'pending' AND sla_paused_at IS NOT NULL THEN ${due} - sla_paused_at END) ASC NULLS LAST,
    id ASC`;
}

/**
 * Sort key for `sla_asc` (most urgent first): running clocks by their judged due time, then paused tickets by the time
 * they had left, then stopped ones (Resolved / Closed) last.
 */
export function slaSortKey(t: {
  status: string;
  firstResponseDue: Date | null;
  firstRespondedAt: Date | null;
  resolutionDue: Date | null;
  slaPausedAt: Date | null;
}): [number, number] {
  const due = t.firstRespondedAt === null && t.firstResponseDue !== null ? t.firstResponseDue : t.resolutionDue;
  if (t.status === "resolved" || t.status === "closed") return [3, 0];
  if (t.status === "pending") return [1, due && t.slaPausedAt ? due.getTime() - t.slaPausedAt.getTime() : Number.MAX_SAFE_INTEGER];
  return [0, due ? due.getTime() : Number.MAX_SAFE_INTEGER];
}
