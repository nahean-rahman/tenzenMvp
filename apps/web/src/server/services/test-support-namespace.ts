// Namespace ownership for the NON-PRODUCTION test-support harness (TSUP-04/07/08; T6-04, ADR-012 item 3).
// A record belongs to namespace N only when it is reachable from N's users (`<role>.N@example.test`) through companies
// ALL of whose members are N's users. Orders and quotations belong to N only when BOTH their buyer company and their
// supplier company are N-owned (security S6-2: a seed or other-namespace counterparty's rows are never aged, read or
// deleted), RFQs through the buyer company, tickets through the requester, disputes and payments through their order.
// Seed data and other namespaces never match.
import type { DbOrTx, Prisma } from "@tenzen/db";
import { TEST_FIXTURE_EMAIL_DOMAIN, TEST_FIXTURE_NAMESPACE_RE, inTestFixtureNamespace } from "@tenzen/shared";
import { db } from "../db";

export interface NamespaceScope {
  namespace: string;
  userIds: string[];
  emails: string[];
  /** Supplier companies all of whose members are namespace users. */
  supplierIds: string[];
  /** Buyer companies all of whose members are namespace users. */
  buyerIds: string[];
}

/** The namespace's users and fully owned companies; empty for anything but a reserved `ns-…` name (security M-4). */
export async function namespaceScope(tx: DbOrTx, namespace: string): Promise<NamespaceScope> {
  const empty = { namespace, userIds: [], emails: [], supplierIds: [], buyerIds: [] };
  if (!TEST_FIXTURE_NAMESPACE_RE.test(namespace)) return empty;
  const suffix = `.${namespace}@${TEST_FIXTURE_EMAIL_DOMAIN}`;
  const users = (await tx.user.findMany({ where: { email: { endsWith: suffix } }, select: { id: true, email: true } })).filter((u) =>
    inTestFixtureNamespace(u.email, namespace),
  );
  const userIds = users.map((u) => u.id);
  if (!userIds.length) return empty;
  const memberships = await tx.membership.findMany({ where: { userId: { in: userIds } }, select: { buyerCompanyId: true, supplierCompanyId: true } });
  const suppliers = [...new Set(memberships.map((m) => m.supplierCompanyId).filter((x): x is string => !!x))];
  const buyers = [...new Set(memberships.map((m) => m.buyerCompanyId).filter((x): x is string => !!x))];
  const foreign = await tx.membership.findMany({
    where: { userId: { notIn: userIds }, OR: [{ supplierCompanyId: { in: suppliers } }, { buyerCompanyId: { in: buyers } }] },
    select: { supplierCompanyId: true, buyerCompanyId: true },
  });
  return {
    namespace,
    userIds,
    emails: users.map((u) => u.email),
    supplierIds: suppliers.filter((id) => !foreign.some((f) => f.supplierCompanyId === id)),
    buyerIds: buyers.filter((id) => !foreign.some((f) => f.buyerCompanyId === id)),
  };
}

/** Orders of the namespace: buyer company AND supplier company owned (ADR-012 item 3, security S6-2). */
export const ownedOrderWhere = (s: NamespaceScope): Prisma.OrderWhereInput => ({
  AND: [{ buyerCompanyId: { in: s.buyerIds } }, { supplierId: { in: s.supplierIds } }],
});

/**
 * Quotation heads and revisions of the namespace: supplier company AND buyer company owned (ADR-012 item 3, security
 * S6-2). `quotations.buyer_company_id` is the RFQ's or inquiry's buyer company, so an RFQ quotation is covered too.
 */
export const ownedQuotationWhere = (s: NamespaceScope): Prisma.QuotationWhereInput => ({
  AND: [{ supplierId: { in: s.supplierIds } }, { buyerCompanyId: { in: s.buyerIds } }],
});

/** Verification documents of the namespace's supplier companies. */
export const ownedDocumentWhere = (s: NamespaceScope): Prisma.DocumentWhereInput => ({
  OR: [{ verificationCase: { supplierId: { in: s.supplierIds } } }, { ownerType: "supplier_company", ownerId: { in: s.supplierIds } }],
});

// ---- foreign keys (read from the catalogue, so the reset follows the schema rather than a hand-kept list) ------------

export interface ForeignKey {
  child: string;
  column: string;
  parent: string;
  /** pg_constraint.confdeltype: c cascade, n set null, r restrict, a no action, d set default. */
  onDelete: string;
  childHasId: boolean;
  childHasPublicId: boolean;
}

let fkCache: Promise<ForeignKey[]> | null = null;

/** Every single-column foreign key of the application schema. */
export function foreignKeys(): Promise<ForeignKey[]> {
  fkCache ??= db()
    .$queryRaw<ForeignKey[]>`
      SELECT ch.relname::text AS child, a.attname::text AS "column", pa.relname::text AS parent, c.confdeltype::text AS "onDelete",
             EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = c.conrelid AND x.attname = 'id' AND NOT x.attisdropped) AS "childHasId",
             EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = c.conrelid AND x.attname = 'public_id' AND NOT x.attisdropped) AS "childHasPublicId"
      FROM pg_constraint c
      JOIN pg_class ch ON ch.oid = c.conrelid
      JOIN pg_class pa ON pa.oid = c.confrelid
      JOIN pg_namespace n ON n.oid = ch.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      WHERE c.contype = 'f' AND n.nspname = current_schema() AND array_length(c.conkey, 1) = 1
      ORDER BY 1, 2`
    .catch((e: unknown) => {
      fkCache = null;
      throw e;
    });
  return fkCache;
}

export const ident = (name: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`unexpected identifier ${name}`);
  return `"${name}"`;
};

/** Row sets per table (snake_case table name → ids). */
export class RowSets {
  readonly map = new Map<string, Set<string>>();
  add(table: string, ids: Iterable<string>): string[] {
    let set = this.map.get(table);
    if (!set) this.map.set(table, (set = new Set()));
    const added: string[] = [];
    for (const id of ids) {
      if (!set.has(id)) {
        set.add(id);
        added.push(id);
      }
    }
    return added;
  }
  ids(table: string): string[] {
    return [...(this.map.get(table) ?? [])];
  }
  size(table: string): number {
    return this.map.get(table)?.size ?? 0;
  }
}

/**
 * Adds every row an ON DELETE CASCADE foreign key would remove together with the rows already in `sets`, to a fixpoint,
 * so the outside-reference check knows exactly what the delete will take.
 */
export async function addCascadeClosure(tx: DbOrTx, sets: RowSets, fks: ForeignKey[]): Promise<void> {
  const cascades = fks.filter((f) => f.onDelete === "c" && f.childHasId);
  let frontier = new Map<string, string[]>([...sets.map].map(([t, s]) => [t, [...s]]));
  while (frontier.size) {
    const next = new Map<string, string[]>();
    for (const fk of cascades) {
      const parentIds = frontier.get(fk.parent);
      if (!parentIds?.length) continue;
      const rows = await tx.$queryRawUnsafe<{ id: string }[]>(
        `SELECT id::text AS id FROM ${ident(fk.child)} WHERE ${ident(fk.column)} = ANY($1::uuid[])`,
        parentIds,
      );
      const added = sets.add(
        fk.child,
        rows.map((r) => r.id),
      );
      if (added.length) next.set(fk.child, [...(next.get(fk.child) ?? []), ...added]);
    }
    frontier = next;
  }
}

/**
 * The first row outside `sets` that still references a row in `sets` through a non-cascading foreign key (an actor
 * column, a restrict or set-null link), or null. Such a reset would change or break a record outside the namespace.
 */
export async function firstOutsideReference(
  tx: DbOrTx,
  sets: RowSets,
  fks: ForeignKey[],
): Promise<{ entity: string; ids: string[]; references: string } | null> {
  for (const fk of fks) {
    if (fk.onDelete === "c") continue;
    const parentIds = sets.ids(fk.parent);
    if (!parentIds.length) continue;
    const pid = fk.childHasPublicId ? "public_id" : "NULL::text";
    const rows = fk.childHasId
      ? await tx.$queryRawUnsafe<{ id: string; pid: string | null }[]>(
          `SELECT id::text AS id, ${pid} AS pid FROM ${ident(fk.child)} WHERE ${ident(fk.column)} = ANY($1::uuid[]) AND NOT (id = ANY($2::uuid[])) ORDER BY 1 LIMIT 20`,
          parentIds,
          sets.ids(fk.child),
        )
      : await tx.$queryRawUnsafe<{ id: string; pid: string | null }[]>(
          `SELECT ${ident(fk.column)}::text AS id, NULL::text AS pid FROM ${ident(fk.child)} WHERE ${ident(fk.column)} = ANY($1::uuid[]) LIMIT 20`,
          parentIds,
        );
    if (rows.length) return { entity: fk.child, ids: rows.map((r) => r.pid ?? r.id), references: fk.parent };
  }
  return null;
}

/** Deletes the rows of one table by id (identifier from the schema catalogue, ids as parameters). */
export async function deleteRows(tx: DbOrTx, table: string, ids: string[]): Promise<number> {
  if (!ids.length) return 0;
  return tx.$executeRawUnsafe(`DELETE FROM ${ident(table)} WHERE id = ANY($1::uuid[])`, ids);
}
