// AUD-01…03 (T5-12; WF-074 `/admin/audit`, 06 §13; CTO D11, ADR-011 item 9): searchable, append-only audit log.
// - Who: `admin.audit.view` (Super Admin, Operations, Finance, Disputes: every entity type; Verification and Moderator
//   only their own area, contract AUD-01 "Own-area rule"); `admin.audit.export` (Super Admin) for the CSV. Support holds
//   neither key (403 at the route).
// - A filter outside the caller's area returns no rows (never 403); a row outside it is 404 (AUD-02).
// - Finance amounts inside `before` / `after` / `metadata` are masked with the frozen `finance-access` rule
//   (`maskAuditAmounts`: the staff user's own `admin.finance.amounts.view`, also during view-as, CTO D13).
// - BR-GEN-08 / BR-ADM-05 (B-34): this module only reads `audit_logs`. No update or delete path exists; the table also
//   refuses UPDATE / DELETE / TRUNCATE with a trigger (migration 20261129020000_v1_rules).
import type { Prisma } from "@tenzen/db";
import { AUDIT_AREA_ENTITY_TYPES, can } from "@tenzen/shared";
import { actorOf, audit, type RequestMeta } from "../audit";
import { db } from "../db";
import { ApiError, notFound, validationFailed } from "../http/errors";
import type { SessionContext } from "../session";
import { maskAuditAmounts, type FinanceCaller } from "./finance-access";
import { decodeCursor, encodeCursor } from "./uploads";
import { startsWithText } from "./like";

/** AUD-03: at most this many rows per export (422 `limit_reached` above it). */
export const AUDIT_EXPORT_MAX_ROWS = 50_000;
/** AUD-03: `from` … `to` at most this many days apart. */
export const AUDIT_EXPORT_MAX_DAYS = 366;
const DAY_MS = 86_400_000;

export type AuditScope = { full: true } | { full: false; entityTypes: string[] };

/**
 * The caller's audit area. A grant without an area (system roles other than Verification / Moderator, or a custom
 * role) sees every entity type: `can()` with a resource no scoped role covers answers true only for such a grant.
 */
export function auditScope(ctx: Pick<SessionContext, "principal" | "staffRoles">): AuditScope {
  if (can(ctx.principal, "admin.audit.view", { auditEntityType: "\u0000unscoped-probe" })) return { full: true };
  const types = new Set<string>();
  if (can(ctx.principal, "admin.audit.view")) {
    // Own-area entity types: the shared list permissions.ts scopes `admin.audit.view` with (one copy, T5-13).
    const areas: Partial<Record<string, readonly string[]>> = AUDIT_AREA_ENTITY_TYPES;
    for (const role of ctx.staffRoles) for (const t of areas[role] ?? []) types.add(t);
  }
  return { full: false, entityTypes: [...types].sort() };
}

export interface AuditFilters {
  actorId?: string;
  action?: string;
  entityType?: string;
  entityId?: string;
  from?: string;
  to?: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertRange(f: AuditFilters): void {
  if (f.from && f.to && new Date(f.from).getTime() > new Date(f.to).getTime()) {
    throw validationFailed([{ path: "to", code: "invalid_range", message: "The end of the range must not be before its start." }]);
  }
}

/** Prisma filter for the caller's area plus the AUD-01 filters (exact action or a prefix ending with "."). */
export function auditWhere(scope: AuditScope, f: AuditFilters): Prisma.AuditLogWhereInput {
  const and: Prisma.AuditLogWhereInput[] = [];
  if (!scope.full) and.push({ entityType: { in: scope.entityTypes } });
  if (f.actorId) and.push({ actorId: f.actorId });
  if (f.action) and.push(f.action.endsWith(".") ? { action: startsWithText(f.action) } : { action: f.action });
  if (f.entityType) and.push({ entityType: f.entityType });
  if (f.entityId) {
    and.push(
      UUID_RE.test(f.entityId)
        ? { entityId: f.entityId.toLowerCase() }
        : // Public ids are issued upper case (`next_public_id`); plain equality uses audit_logs_entity_public_id_idx
          // (performance review M5 P2-6), where a case-insensitive match could not. A few rows carry lower-case
          // pseudo-ids (`support.settings`, finance report names), so the raw term is matched too (reviewer N1).
          { entityPublicId: { in: [...new Set([f.entityId, f.entityId.toUpperCase()])] } },
    );
  }
  if (f.from) and.push({ createdAt: { gte: new Date(f.from) } });
  if (f.to) and.push({ createdAt: { lte: new Date(f.to) } });
  return { AND: and };
}

type AuditRow = Prisma.AuditLogGetPayload<object>;

export interface ActorRefDto {
  id: string | null;
  name: string;
  kind: "user" | "staff" | "system";
  role: string | null;
}

/** Names for the actors and impersonators of `rows` (one query). */
export async function actorNames(rows: readonly Pick<AuditRow, "actorId" | "impersonatorId">[]): Promise<Map<string, string>> {
  const ids = [...new Set(rows.flatMap((r) => [r.actorId, r.impersonatorId]).filter((x): x is string => !!x))];
  if (!ids.length) return new Map();
  const users = await db().user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
  return new Map(users.map((u) => [u.id, u.name]));
}

export function actorRefOf(row: Pick<AuditRow, "actorId" | "actorRole">, names: ReadonlyMap<string, string>): ActorRefDto {
  if (!row.actorId) return { id: null, name: "System", kind: "system", role: row.actorRole ?? "system" };
  const kind = row.actorRole?.startsWith("staff") ? "staff" : "user";
  return { id: row.actorId, name: names.get(row.actorId) ?? "Deleted user", kind, role: row.actorRole ?? null };
}

function impersonatorRef(row: AuditRow, names: ReadonlyMap<string, string>): ActorRefDto | null {
  if (!row.impersonatorId) return null;
  return { id: row.impersonatorId, name: names.get(row.impersonatorId) ?? "Deleted user", kind: "staff", role: null };
}

const asRecord = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/** The reason a row carries (metadata.reason, else after.reason), if any. */
function reasonOf(row: AuditRow): string | null {
  for (const src of [asRecord(row.metadata), asRecord(row.after)]) {
    const r = src?.reason;
    if (typeof r === "string" && r.trim()) return r;
  }
  return null;
}

export function auditEntryDto(row: AuditRow, names: ReadonlyMap<string, string>) {
  return {
    id: row.id,
    at: row.createdAt.toISOString(),
    actor: actorRefOf(row, names),
    impersonator: impersonatorRef(row, names),
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    entityPublicId: row.entityPublicId,
    ip: row.ip,
    userAgent: row.userAgent,
    reason: reasonOf(row),
    hasDiff: row.before !== null || row.after !== null,
  };
}

/** JSON paths (`after.amountMinor`, `after.items.0.totalMinor`) whose value the mask replaced by null. */
function maskedPaths(orig: unknown, masked: unknown, path: string, out: string[]): void {
  if (Array.isArray(orig) && Array.isArray(masked)) {
    orig.forEach((v, i) => maskedPaths(v, masked[i], `${path}.${i}`, out));
    return;
  }
  const o = asRecord(orig);
  const m = asRecord(masked);
  if (!o || !m) return;
  for (const [k, v] of Object.entries(o)) {
    const p = `${path}.${k}`;
    if (m[k] === null && v !== null && v !== undefined) out.push(p);
    else maskedPaths(v, m[k], p, out);
  }
}

/** Masks one JSON blob for the caller; returns the shown value and the masked paths under `label`. */
export function maskBlob(ctx: FinanceCaller, label: string, value: unknown): { value: Record<string, unknown> | null; paths: string[] } {
  if (value === null || value === undefined) return { value: null, paths: [] };
  const r = maskAuditAmounts(ctx, value);
  const paths: string[] = [];
  if (r.masked) maskedPaths(value, r.value, label, paths);
  const shown = asRecord(r.value);
  // A non-object blob (legacy rows) is shown wrapped so the response keeps the contract's object shape.
  return { value: shown ?? { value: r.value }, paths };
}

// ---- AUD-01 list ------------------------------------------------------------------------------------------------------
export async function listAuditLogs(ctx: SessionContext, q: AuditFilters & { cursor?: string; limit: number }) {
  assertRange(q);
  const where = auditWhere(auditScope(ctx), q);
  const cursor = decodeCursor(q.cursor);
  const and = where.AND as Prisma.AuditLogWhereInput[];
  if (cursor) {
    and.push({ OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }] });
  }
  const rows = await db().auditLog.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: q.limit + 1 });
  const page = rows.slice(0, q.limit);
  const names = await actorNames(page);
  const last = page[page.length - 1];
  return {
    items: page.map((r) => auditEntryDto(r, names)),
    nextCursor: rows.length > q.limit && last ? encodeCursor(last.createdAt, last.id) : null,
  };
}

// ---- AUD-02 detail ----------------------------------------------------------------------------------------------------
export async function getAuditLog(ctx: SessionContext, id: string) {
  const scope = auditScope(ctx);
  const row = await db().auditLog.findFirst({ where: { AND: [{ id }, auditWhere(scope, {})] } });
  if (!row) throw notFound("Audit entry");
  const names = await actorNames([row]);
  const before = maskBlob(ctx, "before", row.before);
  const after = maskBlob(ctx, "after", row.after);
  const metadata = maskBlob(ctx, "metadata", row.metadata);
  const maskedFields = [...before.paths, ...after.paths, ...metadata.paths];
  return {
    ...auditEntryDto(row, names),
    before: before.value,
    after: after.value,
    metadata: metadata.value,
    masked: maskedFields.length > 0,
    maskedFields,
  };
}

// ---- AUD-03 export ----------------------------------------------------------------------------------------------------
const csvCell = (v: unknown): string => {
  let s = v === null || v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v);
  // CSV injection: a cell a spreadsheet would treat as a formula is prefixed with an apostrophe.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const AUDIT_EXPORT_COLUMNS = [
  "timestamp",
  "actor",
  "role",
  "impersonator",
  "action",
  "entity_type",
  "entity_id",
  "public_id",
  "ip",
  "user_agent",
  "before",
  "after",
] as const;

/** AUD-03: rows read per statement while streaming the CSV (keyset pages, performance review M5 P2-5). */
export const AUDIT_EXPORT_BATCH_ROWS = 2_000;

const ORDER_NEWEST: Prisma.AuditLogOrderByWithRelationInput[] = [{ createdAt: "desc" }, { id: "desc" }];

function csvLine(ctx: SessionContext, r: AuditRow, names: ReadonlyMap<string, string>): string {
  const actor = actorRefOf(r, names);
  const imp = impersonatorRef(r, names);
  return [
    r.createdAt.toISOString(),
    actor.name,
    r.actorRole,
    imp?.name ?? null,
    r.action,
    r.entityType,
    r.entityId,
    r.entityPublicId,
    r.ip,
    r.userAgent,
    maskBlob(ctx, "before", r.before).value,
    maskBlob(ctx, "after", r.after).value,
  ]
    .map(csvCell)
    .join(",");
}

/**
 * AUD-03: CSV of the filtered rows (own area, amounts masked as AUD-02), itself audited as `audit_log.exported`.
 * Validation (range, 366 days, 50,000 rows) and the audit row happen before the response starts, so every refusal is
 * still a JSON error. The body is then streamed newest first in keyset pages of `AUDIT_EXPORT_BATCH_ROWS` (performance
 * review M5 P2-5: the whole CSV was built in memory). The first page is read before the audit row is written and later
 * pages continue strictly below it, so the export's own row (newer) is never part of it.
 */
export async function exportAuditLogs(
  ctx: SessionContext,
  f: AuditFilters & { from: string; to: string },
  meta: RequestMeta,
  opts: { batchRows?: number } = {},
): Promise<{ stream: ReadableStream<Uint8Array>; rows: number }> {
  assertRange(f);
  const days = (new Date(f.to).getTime() - new Date(f.from).getTime()) / DAY_MS;
  if (days > AUDIT_EXPORT_MAX_DAYS) {
    throw validationFailed([
      { path: "to", code: "range_too_long", message: `Export at most ${AUDIT_EXPORT_MAX_DAYS} days at a time.` },
    ]);
  }
  const where = auditWhere(auditScope(ctx), f);
  const total = await db().auditLog.count({ where });
  if (total > AUDIT_EXPORT_MAX_ROWS) {
    throw new ApiError("VALIDATION_FAILED", `The export would have more than ${AUDIT_EXPORT_MAX_ROWS.toLocaleString("en-US")} rows. Narrow the filters.`, {
      reason: "limit_reached",
      issues: [{ path: "from", code: "limit_reached", message: "Too many rows for one export. Narrow the filters." }],
      rows: total,
    });
  }
  const batch = Math.max(1, Math.min(opts.batchRows ?? AUDIT_EXPORT_BATCH_ROWS, AUDIT_EXPORT_BATCH_ROWS));
  const page = (after: AuditRow | null, take: number) =>
    db().auditLog.findMany({
      where: after
        ? { AND: [where, { OR: [{ createdAt: { lt: after.createdAt } }, { createdAt: after.createdAt, id: { lt: after.id } }] }] }
        : where,
      orderBy: ORDER_NEWEST,
      take,
    });
  const first = await page(null, Math.min(batch, total));
  await audit(db(), {
    actor: actorOf(ctx),
    action: "audit_log.exported",
    entityType: "AuditLog",
    metadata: { filters: f, rows: total },
    meta,
  });

  const encoder = new TextEncoder();
  let pending: AuditRow[] | null = total > 0 ? first : [];
  let last: AuditRow | null = null;
  let sent = 0;
  let headerSent = false;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (!headerSent) {
        headerSent = true;
        controller.enqueue(encoder.encode(`${AUDIT_EXPORT_COLUMNS.join(",")}\r\n`));
        return;
      }
      const left = Math.min(total, AUDIT_EXPORT_MAX_ROWS) - sent;
      const rows = pending ?? (left > 0 && last ? await page(last, Math.min(batch, left)) : []);
      pending = null;
      const take = rows.slice(0, Math.max(left, 0));
      if (!take.length) {
        controller.close();
        return;
      }
      const names = await actorNames(take);
      controller.enqueue(encoder.encode(take.map((r) => `${csvLine(ctx, r, names)}\r\n`).join("")));
      sent += take.length;
      last = take[take.length - 1]!;
    },
  });
  return { stream, rows: total };
}
