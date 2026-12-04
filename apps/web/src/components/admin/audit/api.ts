"use client";
// AUD-01…03 client (WF-074 `/admin/audit`; 06 §13; M5 scope §9 D11). Response types are the shared Zod schemas'
// inferred types, which m5.test.ts keeps equal to docs/api/openapi.yaml. The log is append-only: there is no write call.
import type { AuditLogDetail, AuditLogEntry, AuditLogPage } from "@tenzen/shared";
import { download, query, request } from "@/components/notifications/http";

export type { AuditLogDetail, AuditLogEntry, AuditLogPage };

export interface AuditFilters {
  actorId?: string | null;
  action?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  /** ISO date-times. */
  from?: string | null;
  to?: string | null;
}

const filterQuery = (f: AuditFilters) => ({
  actorId: f.actorId ?? null,
  action: f.action ?? null,
  entityType: f.entityType ?? null,
  entityId: f.entityId ?? null,
  from: f.from ?? null,
  to: f.to ?? null,
});

/** AUD-01 */
export const listAuditLogs = (f: AuditFilters, cursor: string | null, limit = 25) =>
  request<AuditLogPage>(`/api/v1/admin/audit-logs${query({ ...filterQuery(f), cursor, limit })}`);

/** AUD-02 */
export const getAuditLog = (id: string) =>
  request<AuditLogDetail>(`/api/v1/admin/audit-logs/${encodeURIComponent(id)}`);

/** AUD-03 (CSV; `from` and `to` required, at most 366 days; the export itself is audited). */
export const exportAuditLogs = (f: AuditFilters & { from: string; to: string }) =>
  download(`/api/v1/admin/audit-logs/export${query(filterQuery(f))}`, "tenzen-audit.csv");
