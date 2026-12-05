// Ticket-category scope as SQL (WF-078 / TKT-02). Stored categories may be display case ("Verification", "Product
// Listing"; seed and older rows), so list scopes never compare the raw column: they compare the same key `can()` uses
// for the detail check (`ticketScopeKey` in @tenzen/shared permissions: trim, lower case, runs of whitespace or `-` →
// `_`). One expression for every scoped list, count and dashboard, so a scoped staff member lists exactly the tickets
// they may open.
import { Prisma, type DbOrTx } from "@tenzen/db";
import { ticketScopeKey } from "@tenzen/shared";

/**
 * SQL mirror of `ticketScopeKey(category)`. The regex patterns are constants (not bind parameters) so the expression
 * is stable for EXPLAIN and a future expression index. `\s` in a PostgreSQL ARE is `[[:space:]]`.
 */
export const TICKET_SCOPE_KEY_SQL = Prisma.raw(
  String.raw`lower(regexp_replace(regexp_replace(category, '^\s+|\s+$', '', 'g'), '[\s-]+', '_', 'g'))`,
);

/** `category` is in `scope` under the `can()` key; an empty scope matches nothing. */
export function ticketCategoryScopeSql(scope: readonly string[]): Prisma.Sql {
  if (!scope.length) return Prisma.sql`FALSE`;
  const keys = [...new Set(scope.map(ticketScopeKey))];
  return Prisma.sql`(${TICKET_SCOPE_KEY_SQL} = ANY(${keys}::text[]))`;
}

/**
 * Prisma form of a category scope for Prisma-built queries (dashboards, queue summary): the stored category values
 * whose `can()` key is in `scope`, matched literally. `null` scope = every category.
 */
export async function ticketCategoryScopeWhere(tx: DbOrTx, scope: readonly string[] | null): Promise<Prisma.TicketWhereInput> {
  if (scope === null) return {};
  if (!scope.length) return { id: { in: [] } };
  const rows = await tx.$queryRaw<{ category: string }[]>`SELECT DISTINCT category FROM tickets WHERE ${ticketCategoryScopeSql(scope)}`;
  return { category: { in: rows.map((r) => r.category) } };
}
