"use client";
// Typed browser client for the M5 Support Console (WF-077…084, `/support/tickets/new`, `/support/search`). Mirrors
// docs/api/openapi.yaml (x-api-id TKT-01…16, SLA-01/02/04…07, KB-01…11, SSET-01…04); every response and request
// type is the Zod-inferred type of packages/shared/src/schemas/m5-support.ts, so a contract change breaks the build.
// Same-origin, cookie session. Never throws: callers render loading / error / conflict / permission /
// session-expired states from the result (the 401 / idle-timeout event is raised by the shared request helper).
import type {
  CannedResponse,
  CannedResponseCreateInput,
  CannedResponseList,
  CannedResponseUpdateInput,
  EscalationRule,
  EscalationRuleCreateInput,
  EscalationRuleList,
  EscalationRuleUpdateInput,
  KbArticle,
  KbArticleCreateInput,
  KbArticlePage,
  KbArticleUpdateInput,
  KbSuggestionList,
  LookupResult,
  LookupType,
  SlaDashboard,
  SlaPolicyList,
  SupportAgent,
  SupportAgentUpdateInput,
  SupportDashboard,
  SupportSettings,
  SupportSettingsUpdateInput,
  SupportTeam,
  SupportTicket,
  SupportTicketCreateInput,
  SupportTicketMessage,
  SupportTicketMessageCreateInput,
  SupportTicketMessagePage,
  SupportTicketPage,
  SupportTicketUpdateInput,
  TicketBulkRequestInput,
  TicketBulkResult,
  TicketEscalateRequestInput,
  TicketEscalation,
  TicketEscalationPage,
  TicketEscalationStatus,
  TicketEscalationTarget,
  TicketMergeRequestInput,
  TicketPriority,
  TicketStatus,
  TicketStatusChangeInput,
  TicketView,
} from "@tenzen/shared";
import { SESSION_EXPIRED_EVENT } from "@/components/shell/client-api";
import type { ApiFailure, ApiResult, FieldIssue } from "@/components/admin/common/api";
import type { MyTicketPage } from "@/components/buyer/api";

export type { ApiFailure, ApiResult, FieldIssue };

type Json = Record<string, unknown>;
type Query = Record<string, string | number | boolean | readonly string[] | null | undefined>;

/** Query string with repeatable keys (`status=open&status=assigned`); empty values are dropped. */
export function query(q: Query): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) {
    if (v === undefined || v === null || v === "") continue;
    if (Array.isArray(v)) for (const x of v as readonly string[]) p.append(k, x);
    else p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : "";
}

async function request<T>(
  path: string,
  init: { method?: string; body?: unknown; idempotent?: boolean } = {},
): Promise<ApiResult<T>> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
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
    return failure(0);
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

function failure(status: number): ApiFailure {
  return { ok: false, status, code: null, reason: null, message: null, issues: [], requestId: null, details: {} };
}

const enc = encodeURIComponent;
const T = "/api/v1/support/tickets";

// ---- Dashboard (TKT-01) -------------------------------------------------------------------------------------------
export const getSupportDashboard = (days = 30) =>
  request<SupportDashboard>(`/api/v1/support/dashboard${query({ days })}`);

// ---- Tickets (TKT-02…13) ------------------------------------------------------------------------------------------
export interface TicketListQuery {
  view?: TicketView | undefined;
  status?: readonly TicketStatus[] | undefined;
  priority?: readonly TicketPriority[] | undefined;
  category?: readonly string[] | undefined;
  assigneeId?: string | undefined;
  channel?: string | undefined;
  sort?: "sla_asc" | "updated_desc" | "created_desc" | "priority_desc" | undefined;
  q?: string | undefined;
  cursor?: string | undefined;
  limit?: number | undefined;
}
export const listTickets = (q: TicketListQuery) =>
  request<SupportTicketPage>(`${T}${query({ ...q, limit: q.limit ?? 25 })}`);
export const createTicket = (body: SupportTicketCreateInput) =>
  request<SupportTicket>(T, { body, idempotent: true });
export const getTicket = (id: string) => request<SupportTicket>(`${T}/${enc(id)}`);
export const updateTicket = (id: string, body: SupportTicketUpdateInput) =>
  request<SupportTicket>(`${T}/${enc(id)}`, { method: "PATCH", body });
export const assignTicket = (id: string, assigneeId: string) =>
  request<SupportTicket>(`${T}/${enc(id)}/assign`, { body: { assigneeId }, idempotent: true });
/** TKT-17 (B-30): Assigned → Open, back to the queue. */
export const unassignTicket = (id: string, note?: string) =>
  request<SupportTicket>(`${T}/${enc(id)}/unassign`, { body: note ? { note } : {} });
export const changeTicketStatus = (id: string, body: TicketStatusChangeInput) =>
  request<SupportTicket>(`${T}/${enc(id)}/status`, { body });
export const listTicketMessages = (id: string, cursor?: string | null) =>
  request<SupportTicketMessagePage>(`${T}/${enc(id)}/messages${query({ cursor, limit: 50 })}`);
export const postTicketMessage = (id: string, body: SupportTicketMessageCreateInput) =>
  request<SupportTicketMessage>(`${T}/${enc(id)}/messages`, { body, idempotent: true });
export const escalateTicket = (id: string, body: TicketEscalateRequestInput) =>
  request<TicketEscalation>(`${T}/${enc(id)}/escalate`, { body });
export const mergeTicket = (id: string, body: TicketMergeRequestInput) =>
  request<SupportTicket>(`${T}/${enc(id)}/merge`, { body });
/** 200 = reopened (this ticket); 201 = closed > 30 days ago, a new linked ticket was created (BR-TKT-06). */
export const reopenTicket = (id: string, reason?: string) =>
  request<SupportTicket>(`${T}/${enc(id)}/reopen`, { body: reason ? { reason } : {} });
export const bulkTickets = (body: TicketBulkRequestInput) =>
  request<TicketBulkResult>(`${T}/bulk`, { body });

// ---- Lookup (TKT-14) ----------------------------------------------------------------------------------------------
export const lookup = (q: string, types?: readonly LookupType[]) =>
  request<LookupResult>(`/api/v1/support/lookup${query({ q, types })}`);

// ---- Escalations (TKT-15/16) --------------------------------------------------------------------------------------
export const listEscalations = (q: {
  status?: TicketEscalationStatus | undefined;
  targetTeam?: TicketEscalationTarget | undefined;
  ticketId?: string | undefined;
  cursor?: string | undefined;
}) => request<TicketEscalationPage>(`/api/v1/support/escalations${query({ ...q, limit: 25 })}`);
export const closeEscalation = (id: string, note: string) =>
  request<TicketEscalation>(`/api/v1/support/escalations/${enc(id)}/close`, { body: { note } });

// ---- SLA (SLA-01, 02, 04…07) --------------------------------------------------------------------------------------
export const getSlaDashboard = (days = 30) =>
  request<SlaDashboard>(`/api/v1/support/sla/dashboard${query({ days })}`);
export const getSlaPolicies = () => request<SlaPolicyList>("/api/v1/support/sla/policies");
export const listEscalationRules = () =>
  request<EscalationRuleList>("/api/v1/support/sla/escalation-rules");
export const createEscalationRule = (body: EscalationRuleCreateInput) =>
  request<EscalationRule>("/api/v1/support/sla/escalation-rules", { body });
export const updateEscalationRule = (id: string, body: EscalationRuleUpdateInput) =>
  request<EscalationRule>(`/api/v1/support/sla/escalation-rules/${enc(id)}`, { method: "PATCH", body });
export const deleteEscalationRule = (id: string) =>
  request<null>(`/api/v1/support/sla/escalation-rules/${enc(id)}`, { method: "DELETE" });

// ---- Knowledge base and canned responses (KB-01…11) ---------------------------------------------------------------
const KB = "/api/v1/support/kb/articles";
export const listKbArticles = (q: {
  status?: readonly ("draft" | "published" | "archived")[] | undefined;
  category?: string | undefined;
  q?: string | undefined;
  cursor?: string | undefined;
}) => request<KbArticlePage>(`${KB}${query({ ...q, limit: 25 })}`);
export const getKbArticle = (id: string) => request<KbArticle>(`${KB}/${enc(id)}`);
export const createKbArticle = (body: KbArticleCreateInput) => request<KbArticle>(KB, { body });
export const updateKbArticle = (id: string, body: KbArticleUpdateInput) =>
  request<KbArticle>(`${KB}/${enc(id)}`, { method: "PATCH", body });
export const publishKbArticle = (id: string) => request<KbArticle>(`${KB}/${enc(id)}/publish`, { body: {} });
export const archiveKbArticle = (id: string) => request<KbArticle>(`${KB}/${enc(id)}/archive`, { body: {} });
export const suggestKbArticles = (ticketId: string, q?: string) =>
  request<KbSuggestionList>(`/api/v1/support/kb/suggestions${query({ ticketId, q })}`);

const CR = "/api/v1/support/canned-responses";
export const listCannedResponses = (q: {
  status?: readonly ("draft" | "published" | "archived")[] | undefined;
  category?: string | undefined;
  q?: string | undefined;
} = {}) => request<CannedResponseList>(`${CR}${query(q)}`);
export const createCannedResponse = (body: CannedResponseCreateInput) =>
  request<CannedResponse>(CR, { body });
export const updateCannedResponse = (id: string, body: CannedResponseUpdateInput) =>
  request<CannedResponse>(`${CR}/${enc(id)}`, { method: "PATCH", body });
export const deleteCannedResponse = (id: string) =>
  request<null>(`${CR}/${enc(id)}`, { method: "DELETE" });

// ---- Support settings and team (SSET-01…04) -----------------------------------------------------------------------
export const getSupportTeam = () => request<SupportTeam>("/api/v1/support/settings/team");
export const updateSupportAgent = (userId: string, body: SupportAgentUpdateInput) =>
  request<SupportAgent>(`/api/v1/support/settings/team/${enc(userId)}`, { method: "PATCH", body });
export const getSupportSettings = () => request<SupportSettings>("/api/v1/support/settings");
export const updateSupportSettings = (body: SupportSettingsUpdateInput) =>
  request<SupportSettings>("/api/v1/support/settings", { method: "PUT", body });

// ---- Assignee options ---------------------------------------------------------------------------------------------
/**
 * Staff the console offers as assignees: TKT-02 `view=queue` returns `queue.agentLoad` (every active staff user with
 * their Assigned + Pending load). The server re-checks each pick (TKT-06 422 `not_assignable`).
 */
export async function listAgents(): Promise<ApiResult<{ id: string; name: string; open: number }[]>> {
  const r = await listTickets({ view: "queue", limit: 1 });
  if (!r.ok) return r;
  return {
    ok: true,
    data: (r.data.queue?.agentLoad ?? []).flatMap((a) =>
      a.agent.id ? [{ id: a.agent.id, name: a.agent.name, open: a.open }] : [],
    ),
  };
}

// ---- Supplier requester tickets (RTKT-01, `/supplier/support`) ------------------------------------------------------
/** RTKT-01 for the supplier workspace (the buyer client pins `workspace=buyer`). Same response as the buyer list. */
export function listMySupplierTickets(q: { status?: readonly TicketStatus[]; cursor?: string | null; limit?: number }) {
  return request<MyTicketPage>(
    `/api/v1/me/tickets${query({ workspace: "supplier", limit: q.limit ?? 20, status: q.status, cursor: q.cursor })}`,
  );
}
