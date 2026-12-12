"use client";
// Browser client for the M5 dispute screens (T5-16): WF-105 party intake and case view at `/buyer|supplier/orders/:id/
// dispute` (DSP-01…08, DSP-09/10 appeal behind FF_DISPUTE_APPEAL), WF-072 / WF-106 `/admin/disputes` (ADSP-01) and
// WF-073 / WF-107 / WF-108 / WF-109 `/admin/disputes/:id` (ADSP-02…12). Assignees come from AUSR-01 (staff holding
// `admin.disputes.manage`: Super Admin and Disputes, spec 12). Mirrors docs/api/openapi.yaml; response types are the
// strict contract schemas of @tenzen/shared (z.infer, m5.test.ts keeps them equal to the contract), request bodies their
// input types. Same-origin, cookie session. Never throws: callers render loading / error / permission / session-expired
// states from the result.
import type { z } from "zod";
import type {
  AdminDispute,
  AdminDisputePage,
  DisputeAppealRequestInput,
  DisputeAssignRequestInput,
  DisputeCategory,
  DisputeCreateInput,
  DisputeEscalateRequestInput,
  DisputeEvidenceCreateInput,
  DisputeEvidenceResult,
  DisputeMessageCreateInput,
  DisputeMessagePage,
  DisputeMessageResult,
  DisputeNoteRequestInput,
  DisputeRequestInfoInput,
  DisputeResolveRequestInput,
  DisputeStaffMessageCreateInput,
  DisputeStatus,
  PartyDispute,
  StaffRole,
  adminDisputeSummarySchema,
} from "@tenzen/shared";
import type { ApiFailure, ApiResult, FieldIssue } from "@/components/shell/api-failure";
import { SESSION_EXPIRED_EVENT } from "@/components/shell/client-api";

export type {
  AdminDispute,
  AdminDisputePage,
  ApiFailure,
  ApiResult,
  DisputeMessagePage,
  PartyDispute,
};
export type AdminDisputeSummary = z.infer<typeof adminDisputeSummarySchema>;
export type DisputeSide = "buyer" | "supplier";

type Json = Record<string, unknown>;
type QueryValue = string | number | boolean | null | undefined | readonly string[];

/** Query string with repeatable keys (`status=a&status=b`); empty values are left out. */
export function disputeQuery(q: Record<string, QueryValue>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) {
    if (v === undefined || v === null || v === "") continue;
    if (Array.isArray(v)) for (const x of v) p.append(k, String(x));
    else p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : "";
}

async function request<T>(
  path: string,
  init: { body?: unknown; idempotent?: boolean } = {},
): Promise<ApiResult<T>> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: init.body !== undefined ? "POST" : "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: {
        accept: "application/json",
        ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
        ...(init.idempotent ? { "idempotency-key": crypto.randomUUID() } : {}),
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
  } catch {
    return networkFailure();
  }
  let json: Json | null = null;
  try {
    const text = await res.text();
    json = text ? (JSON.parse(text) as Json) : null;
  } catch {
    json = null;
  }
  if (res.ok) return { ok: true, data: (json ?? null) as T };
  const err = (json?.error ?? null) as {
    code?: string;
    message?: string;
    requestId?: string;
    details?: Json;
  } | null;
  const details = err?.details ?? {};
  const reason = typeof details.reason === "string" ? details.reason : null;
  if (
    typeof window !== "undefined" &&
    (res.status === 401 || (res.status === 403 && reason === "session_idle_timeout"))
  ) {
    window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
  }
  return {
    ok: false,
    status: res.status,
    code: err?.code ?? null,
    reason,
    message: err?.message ?? null,
    issues: Array.isArray(details.issues) ? (details.issues as FieldIssue[]) : [],
    requestId: err?.requestId ?? res.headers.get("x-request-id"),
    details,
  };
}

function networkFailure(): ApiFailure {
  return {
    ok: false,
    status: 0,
    code: null,
    reason: null,
    message: null,
    issues: [],
    requestId: null,
    details: {},
  };
}

const enc = encodeURIComponent;

// ---- Party (DSP-01…10) ------------------------------------------------------------------------------------------------

/** DSP-01 (buyer) / DSP-02 (supplier): open a dispute on an order. Idempotency key optional; one per attempt. */
export const openDispute = (side: DisputeSide, orderId: string, body: DisputeCreateInput) =>
  request<PartyDispute>(`/api/v1/${side}/orders/${enc(orderId)}/disputes`, {
    body,
    idempotent: true,
  });

/** DSP-03 / DSP-04: the party case view (non-internal thread, evidence from both sides, party timeline, actions). */
export const getPartyDispute = (side: DisputeSide, disputeId: string) =>
  request<PartyDispute>(`/api/v1/${side}/disputes/${enc(disputeId)}`);

/** DSP-05 / DSP-06: reply on the 3-way thread. */
export const postPartyMessage = (
  side: DisputeSide,
  disputeId: string,
  body: DisputeMessageCreateInput,
) =>
  request<DisputeMessageResult>(`/api/v1/${side}/disputes/${enc(disputeId)}/messages`, {
    body,
    idempotent: true,
  });

/** DSP-07 / DSP-08: add evidence (1–10 `dispute_evidence` uploads of the caller). */
export const addPartyEvidence = (
  side: DisputeSide,
  disputeId: string,
  body: DisputeEvidenceCreateInput,
) =>
  request<DisputeEvidenceResult>(`/api/v1/${side}/disputes/${enc(disputeId)}/evidence`, {
    body,
    idempotent: true,
  });

/** DSP-09 / DSP-10 (FF_DISPUTE_APPEAL, proposed; offered only when the API's `actions.appeal` is true). */
export const appealDispute = (
  side: DisputeSide,
  disputeId: string,
  body: DisputeAppealRequestInput,
) =>
  request<PartyDispute>(`/api/v1/${side}/disputes/${enc(disputeId)}/appeal`, {
    body,
    idempotent: true,
  });

// ---- Admin (ADSP-01…12) -----------------------------------------------------------------------------------------------

export type AdminDisputeSort = "created_asc" | "created_desc" | "updated_desc";

export interface AdminDisputesQuery {
  status?: readonly DisputeStatus[] | undefined;
  category?: DisputeCategory | undefined;
  ownerId?: string | undefined;
  unassigned?: boolean | undefined;
  escalated?: boolean | undefined;
  sort?: AdminDisputeSort | undefined;
  q?: string | undefined;
  cursor?: string | undefined;
  limit?: number | undefined;
}

/** ADSP-01: the case queue (list and board share it, D-13). */
export const listAdminDisputes = (q: AdminDisputesQuery) =>
  request<AdminDisputePage>(
    `/api/v1/admin/disputes${disputeQuery({
      status: q.status,
      category: q.category,
      ownerId: q.ownerId,
      unassigned: q.unassigned,
      escalated: q.escalated,
      sort: q.sort,
      q: q.q,
      cursor: q.cursor,
      limit: q.limit,
    })}`,
  );

/** ADSP-02: case detail (evidence, staff timeline, payment hold, allowed actions). */
export const getAdminDispute = (id: string) =>
  request<AdminDispute>(`/api/v1/admin/disputes/${enc(id)}`);

const A = (id: string, tail: string) => `/api/v1/admin/disputes/${enc(id)}/${tail}`;

/** ADSP-03 assign owner. */
/** ADSP-14 priority Low / Medium / High (BR-DSP-14, B-31; ungated). */
export const setDisputePriority = (id: string, priority: "low" | "medium" | "high") =>
  request<AdminDispute>(A(id, "priority"), { body: { priority } });
export const assignDispute = (id: string, body: DisputeAssignRequestInput) =>
  request<AdminDispute>(A(id, "assign"), { body, idempotent: true });
/** ADSP-04 Open → Investigating. */
export const startInvestigation = (id: string, body: DisputeNoteRequestInput) =>
  request<AdminDispute>(A(id, "start-investigation"), { body, idempotent: true });
/** ADSP-05 Investigating → Waiting for Information (names the party). */
export const requestDisputeInfo = (id: string, body: DisputeRequestInfoInput) =>
  request<AdminDispute>(A(id, "request-info"), { body, idempotent: true });
/** ADSP-06 Waiting for Information → Investigating. */
export const resumeDispute = (id: string, body: DisputeNoteRequestInput) =>
  request<AdminDispute>(A(id, "resume"), { body, idempotent: true });
/** ADSP-07 escalate (non-status, reason required, once). */
export const escalateDispute = (id: string, body: DisputeEscalateRequestInput) =>
  request<AdminDispute>(A(id, "escalate"), { body, idempotent: true });
/** ADSP-08 record the resolution decision → Resolved. */
export const resolveDispute = (id: string, body: DisputeResolveRequestInput) =>
  request<AdminDispute>(A(id, "resolve"), { body, idempotent: true });
/** ADSP-09 Resolved → Closed. */
export const closeDispute = (id: string, body: DisputeNoteRequestInput) =>
  request<AdminDispute>(A(id, "close"), { body, idempotent: true });
/** ADSP-10 the whole thread incl. internal notes, oldest first. */
export const listAdminDisputeMessages = (id: string, cursor?: string) =>
  request<DisputeMessagePage>(`${A(id, "messages")}${disputeQuery({ cursor, limit: 100 })}`);
/** ADSP-11 staff message or internal note. */
export const postAdminDisputeMessage = (id: string, body: DisputeStaffMessageCreateInput) =>
  request<DisputeMessageResult>(A(id, "messages"), { body, idempotent: true });
/** ADSP-12 staff evidence. */
export const addAdminDisputeEvidence = (id: string, body: DisputeEvidenceCreateInput) =>
  request<DisputeEvidenceResult>(A(id, "evidence"), { body, idempotent: true });

// ---- Assignees (AUSR-01) ----------------------------------------------------------------------------------------------

/** System staff roles holding `admin.disputes.manage` (spec 12; ADSP-03 refuses anyone else with 422 `not_assignable`). */
export const DISPUTE_MANAGER_ROLES: readonly StaffRole[] = ["super_admin", "disputes"];

export interface StaffOption {
  id: string;
  name: string;
}

async function activeStaff(role: StaffRole): Promise<ApiResult<StaffOption[]>> {
  const all: StaffOption[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 20; i++) {
    const page = await request<{ items: StaffOption[]; nextCursor: string | null }>(
      `/api/v1/admin/users${disputeQuery({ type: "staff", role, status: "active", sort: "name_asc", limit: 100, cursor })}`,
    );
    if (!page.ok) return page;
    all.push(...page.data.items.map((u) => ({ id: u.id, name: u.name })));
    if (!page.data.nextCursor) break;
    cursor = page.data.nextCursor;
  }
  return { ok: true, data: all };
}

/** Active staff a dispute can be assigned to, one AUSR-01 call per role, de-duplicated and sorted by name. */
export async function listDisputeAssignees(): Promise<ApiResult<StaffOption[]>> {
  const pages = await Promise.all(DISPUTE_MANAGER_ROLES.map((r) => activeStaff(r)));
  const seen = new Map<string, StaffOption>();
  for (const p of pages) {
    if (!p.ok) return p;
    for (const u of p.data) if (!seen.has(u.id)) seen.set(u.id, u);
  }
  return { ok: true, data: [...seen.values()].sort((a, b) => a.name.localeCompare(b.name)) };
}

/** Active Super Admins: the escalation targets while FF_ESCALATION_ROUTING is on (BR-DSP-16 proposed, B-96). */
export const listSuperAdmins = () => activeStaff("super_admin");
