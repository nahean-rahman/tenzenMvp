"use client";
// ADASH-01 client (WF-058 `/admin`; 06 §2, BR-ADM-02, BR-ADM-17 / B-100). The response type is the shared Zod schema's
// inferred type (`AdminDashboard`), which m5.test.ts keeps equal to docs/api/openapi.yaml.
import type { AdminDashboard, DashboardRange } from "@tenzen/shared";
import { query, request } from "@/components/notifications/http";

export type { AdminDashboard, DashboardRange };

export interface DashboardQuery {
  range: DashboardRange;
  /** ISO dates, custom range only. */
  from?: string | null;
  to?: string | null;
}

/** ADASH-01 */
export const getAdminDashboard = (q: DashboardQuery) =>
  request<AdminDashboard>(
    `/api/v1/admin/dashboard${query({
      range: q.range,
      from: q.range === "custom" ? (q.from ?? null) : null,
      to: q.range === "custom" ? (q.to ?? null) : null,
    })}`,
  );
