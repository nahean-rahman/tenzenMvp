import type { Prisma } from "./generated/client";
import type { DbOrTx } from "./ids";

export interface AuditActor {
  /** User id, or null for system actions (cron, webhooks). */
  id: string | null;
  /** Role label at the time of the action, e.g. `finance`, `supplier:owner`, `system`. */
  role: string;
  /** Set when a staff member acts while impersonating `id` (then `id` is the impersonated user). */
  impersonatorId?: string | null;
}

export interface AuditEntry {
  actor: AuditActor;
  /** Dotted verb, e.g. `order.status_changed`, `settlement.second_approved`. */
  action: string;
  entityType: string;
  entityId?: string | null;
  /** Human-readable ID such as `ORD-24018`, kept so the row stays readable if the entity moves. */
  entityPublicId?: string | null;
  before?: unknown;
  after?: unknown;
  metadata?: unknown;
  ip?: string | null;
  userAgent?: string | null;
}

// bigint cannot be stored in jsonb; convert to a string so before/after snapshots never throw.
function toJson(value: unknown): Prisma.InputJsonValue | undefined {
  if (value === undefined || value === null) return undefined;
  return JSON.parse(
    JSON.stringify(value, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v)),
  ) as Prisma.InputJsonValue;
}

/**
 * Appends an audit row. Call it with the SAME transaction handle as the state change so both commit
 * or roll back together. The table is append-only (database trigger): rows can never be changed.
 */
export async function writeAudit(tx: DbOrTx, entry: AuditEntry) {
  return tx.auditLog.create({
    data: {
      actorId: entry.actor.id,
      actorRole: entry.actor.role,
      impersonatorId: entry.actor.impersonatorId ?? null,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      entityPublicId: entry.entityPublicId ?? null,
      before: toJson(entry.before),
      after: toJson(entry.after),
      metadata: toJson(entry.metadata),
      ip: entry.ip ?? null,
      userAgent: entry.userAgent ?? null,
    },
  });
}
