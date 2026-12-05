// TKT-02 list filters as SQL (performance review M5 P2-2 / P2-3 / P3-8). The SLA views are evaluated in the same
// statement (`sla-sql.ts`), so no ticket id list travels through bind parameters, `sla_asc` is sorted by PostgreSQL over
// every matching ticket (LIMIT / OFFSET), and the eight saved-view counts are one `count(*) FILTER` statement.
// Same rules as the Prisma filters this replaces:
// - scope: the caller's category scope (`ticketCategoryScopeSql`, the `can()` key) widened by escalations to the
//   caller's teams;
// - category filter: the DTO category (`ticketCategoryInSql`, the `ticketCategoryOf` mapping), so display-case rows match;
// - views: my_open / unassigned / queue / urgent / sla_at_risk / pending_customer / resolved_7d / all;
// - `q`: exact public id (upper-cased) or a case-insensitive substring of the subject, the requester's name or e-mail,
//   the buyer company name or the supplier company's legal or brand name.
import { Prisma } from "@tenzen/db";
import { TICKET_VIEW_VALUES, type TicketView } from "@tenzen/shared";
import type { SessionContext } from "../../session";
import { callerTeams, staffTicketCategoryScope, ticketCategoryScopeSql } from "../ticket-state";
import { ticketCategoryInSql } from "../tickets";
import { OPEN_STATUSES } from "./common";
import { slaBucketSql } from "./sla-sql";
import { likePattern } from "../like";

const DAY_MS = 86_400_000;
const TRUE = Prisma.sql`TRUE`;

const statusIn = (values: readonly string[]) => Prisma.sql`status = ANY(${[...values]}::ticket_status[])`;

/** The caller's list scope (TRUE for an unscoped reader). */
export function supportScopeSql(ctx: SessionContext): Prisma.Sql {
  const scope = staffTicketCategoryScope(ctx.principal);
  if (scope === null) return TRUE;
  const byCategory = ticketCategoryScopeSql(scope);
  const teams = callerTeams(ctx.principal);
  if (!teams.length) return Prisma.sql`(${byCategory})`;
  return Prisma.sql`(${byCategory} OR EXISTS (SELECT 1 FROM ticket_escalations e
    WHERE e.ticket_id = tickets.id AND e.target_team::text = ANY(${[...teams]}::text[])))`;
}

/** A saved view's condition at `at`. */
export function viewSql(ctx: SessionContext, view: TicketView, at: Date): Prisma.Sql {
  switch (view) {
    case "my_open":
      return Prisma.sql`(assignee_id = ${ctx.user.id}::uuid AND ${statusIn(OPEN_STATUSES)})`;
    case "unassigned":
    case "queue":
      return Prisma.sql`(status = 'open' AND assignee_id IS NULL)`;
    case "urgent":
      return Prisma.sql`(priority = 'urgent' AND ${statusIn(OPEN_STATUSES)})`;
    case "sla_at_risk":
      return slaBucketSql("at_risk_or_breached", at);
    case "pending_customer":
      return Prisma.sql`(status = 'pending')`;
    case "resolved_7d":
      return Prisma.sql`(status IN ('resolved', 'closed') AND resolved_at >= ${new Date(at.getTime() - 7 * DAY_MS)}::timestamptz)`;
    default:
      return TRUE;
  }
}

/** `q` is matched literally: `%`, `_` and `\` are escaped (T6-07, shared helper `../like`). */
export function searchSql(q: string): Prisma.Sql {
  const text = q.trim();
  const pat = likePattern(text);
  return Prisma.sql`(public_id = ${text.toUpperCase()}
    OR subject ILIKE ${pat}
    OR EXISTS (SELECT 1 FROM users u WHERE u.id = tickets.requester_id AND (u.name ILIKE ${pat} OR u.email ILIKE ${pat}))
    OR EXISTS (SELECT 1 FROM buyer_companies b WHERE b.id = tickets.buyer_company_id AND b.name ILIKE ${pat})
    OR EXISTS (SELECT 1 FROM supplier_companies s WHERE s.id = tickets.supplier_company_id
                AND (s.legal_name ILIKE ${pat} OR s.brand_name ILIKE ${pat})))`;
}

export interface TicketListFilters {
  status?: readonly string[];
  priority?: readonly string[];
  category?: readonly string[];
  assigneeId?: string;
  channel?: string;
  q?: string;
}

export function filterSql(f: TicketListFilters): Prisma.Sql[] {
  const parts: Prisma.Sql[] = [];
  if (f.status?.length) parts.push(statusIn(f.status));
  if (f.priority?.length) parts.push(Prisma.sql`priority = ANY(${[...f.priority]}::ticket_priority[])`);
  if (f.category?.length) parts.push(ticketCategoryInSql(f.category));
  if (f.assigneeId) parts.push(Prisma.sql`assignee_id = ${f.assigneeId}::uuid`);
  if (f.channel) parts.push(Prisma.sql`channel = ${f.channel}::ticket_channel`);
  if (f.q) parts.push(searchSql(f.q));
  return parts;
}

export const andSql = (parts: readonly Prisma.Sql[]): Prisma.Sql => (parts.length ? Prisma.join(parts, " AND ") : TRUE);

/** Every saved view's count within the caller's scope, one statement. */
export function viewCountsSql(ctx: SessionContext, at: Date): Prisma.Sql {
  const cols = TICKET_VIEW_VALUES.map((v) => Prisma.sql`count(*) FILTER (WHERE ${viewSql(ctx, v, at)})::int AS ${Prisma.raw(`"${v}"`)}`);
  return Prisma.sql`SELECT ${Prisma.join(cols, ", ")} FROM tickets WHERE ${supportScopeSql(ctx)}`;
}
