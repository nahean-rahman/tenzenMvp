"use client";
// Typed browser client for the verification console (WF-085, WF-062, WF-086, WF-088). Mirrors docs/api/openapi.yaml
// x-api-id VCASE-01..15 and AUSR-01 (reviewer picker); request bodies use the Zod-inferred types shared with the server
// (@tenzen/shared). Same-origin, cookie session. Never throws: callers render loading / error / validation / conflict /
// permission-denied / session-expired states from the result.
import type { z } from "zod";
import type {
  DataMatchField,
  DataMatchMark,
  dataMatchUpdateSchema,
  caseApproveSchema,
  caseRejectSchema,
  documentDecisionSchema,
  escalateSchema,
  requestInfoSchema,
} from "@tenzen/shared";
import { SESSION_EXPIRED_EVENT } from "@/components/shell/client-api";

export interface FieldIssue {
  path: string;
  message: string;
  code?: string;
}

export interface ApiFailure {
  ok: false;
  /** 0 = network failure. */
  status: number;
  code: string | null;
  /** `error.details.reason`, e.g. invalid_state_transition, requirements_not_met, stale_version. */
  reason: string | null;
  message: string | null;
  issues: FieldIssue[];
  requestId: string | null;
  details: Record<string, unknown>;
}

export type ApiResult<T> = { ok: true; data: T } | ApiFailure;

type Json = Record<string, unknown>;

function failure(status: number): ApiFailure {
  return { ok: false, status, code: null, reason: null, message: null, issues: [], requestId: null, details: {} };
}

async function request<T>(path: string, init: { method?: string; body?: unknown; idempotent?: boolean } = {}): Promise<ApiResult<T>> {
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
  const err = (json?.error ?? null) as { code?: string; message?: string; requestId?: string; details?: Json } | null;
  const details = err?.details ?? {};
  const reason = typeof details.reason === "string" ? details.reason : null;
  if (isSessionFailure({ status: res.status, reason }) && typeof window !== "undefined") {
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

/** Spec 10 session-expired: 401, or a staff session that timed out / lost its 2FA step (BR-AUTH-01/02). */
export function isSessionFailure(f: { status: number; reason: string | null }): boolean {
  return f.status === 401 || (f.status === 403 && (f.reason === "session_idle_timeout" || f.reason === "two_factor_required"));
}

/** One sentence for a failed call, safe to show (server messages are written for users). */
export function describeFailure(f: ApiFailure): string {
  if (f.status === 0) return "We couldn't reach Tenzen. Check your connection and try again.";
  if (f.status === 429) return "Too many requests. Wait a moment and try again.";
  if (f.status >= 500) return "Something went wrong on our side. Try again in a moment.";
  if (f.status === 404) return "This record no longer exists, or the link is wrong.";
  return f.message ?? "That didn't work. Try again.";
}

// ---- Response types (OpenAPI components) ----------------------------------------------------------------------

export type VerificationLevel = "unverified" | "verified" | "verified_exporter" | "audited";
export type RequestableLevel = Exclude<VerificationLevel, "unverified">;
export type CaseStatus =
  | "not_started"
  | "submitted"
  | "in_review"
  | "info_requested"
  | "resubmitted"
  | "approved"
  | "rejected"
  | "escalated";
export type DocumentStatus =
  | "not_uploaded"
  | "pending_review"
  | "approved"
  | "rejected"
  | "info_requested"
  | "expiring"
  | "expired";
export type CaseAction = "assign" | "approve" | "reject" | "request_info" | "escalate" | "note" | "data_match";

export interface ActorRef {
  id?: string | null;
  name: string;
  kind: "user" | "staff" | "system";
  role?: string | null;
}

export interface FlagHit {
  id: string;
  label: string;
  severity: "low" | "medium" | "high";
  action: string;
  status: "open" | "dismissed" | "actioned";
  targetType: string;
  targetId: string;
  matchedText?: string | null;
  createdAt: string;
}

/** components/schemas/VerificationDashboard (VCASE-01). */
export interface VerificationDashboard {
  counts: {
    new: number;
    inReview: number;
    infoRequested: number;
    escalated: number;
    expiringDocs: number;
    completed30d: number;
  };
  avgDecisionHours?: number | null;
  oldestOpenAgeHours?: number | null;
  myAssigned: number;
}

/** components/schemas/VerificationCaseSummary (VCASE-02). */
export interface CaseSummary {
  id: string;
  supplier: { id: string; name: string };
  levelRequested?: VerificationLevel | null;
  status: CaseStatus;
  docsCount: number;
  submittedAt?: string | null;
  ageHours: number;
  assignee?: ActorRef | null;
  flags?: FlagHit[];
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/** components/schemas/ExpiringDocument (VCASE-12). */
export interface ExpiringDocument {
  documentId: string;
  kind: string;
  supplier: { id: string; name: string };
  expiresAt: string;
  daysLeft: number;
  status: DocumentStatus;
}

export interface LicenseInfo {
  number: string;
  issuingAuthority?: string;
  expiresAt?: string;
}

/** The parts of components/schemas/SupplierCompany the console shows. */
export interface SupplierCompany {
  id: string;
  version: number;
  legalName: string;
  brandName?: string | null;
  companyType: string;
  establishedYear?: number | null;
  address: { division: string; district: string; area?: string; addressLine?: string; postcode?: string };
  legal?: {
    registrationNumber?: string;
    tradeLicense?: LicenseInfo;
    erc?: LicenseInfo;
    irc?: LicenseInfo;
    tinBin?: string;
  };
  verificationLevel: VerificationLevel;
  status: string;
  mainProducts?: string[];
  exportMarkets?: string[];
}

/** components/schemas/ChecklistItem */
export interface ChecklistItem {
  kind: string;
  label: string;
  requiredFor: "verified" | "verified_exporter" | "audited" | "optional";
  status: DocumentStatus;
  documentId: string | null;
}

/** components/schemas/VerificationDocument */
export interface VerificationDocument {
  id: string;
  kind: string;
  uploadId: string;
  fileName: string;
  contentType?: string;
  sizeBytes?: number;
  /** UPL-05: 302 to a short-lived URL after the server's permission check. */
  contentUrl: string;
  number?: string | null;
  issuer?: string | null;
  issuedAt?: string | null;
  expiresAt?: string | null;
  status: DocumentStatus;
  rejectReasonCode?: string | null;
  adminComment?: string | null;
  supplierNote?: string | null;
  uploadedAt: string;
  reviewedAt?: string | null;
}

export interface InternalNote {
  id: string;
  body: string;
  author: ActorRef;
  createdAt: string;
}

/** A legal field held for re-review after approval (BR-VER-08): key → current and proposed values. */
export type PendingChanges = Record<string, { from: unknown; to: unknown }>;

/** components/schemas/VerificationCaseDetail (VCASE-03, and every case write). */
export interface CaseDetail {
  id: string;
  status: CaseStatus;
  levelRequested?: VerificationLevel | null;
  submittedAt?: string | null;
  decidedAt?: string | null;
  assignee?: ActorRef | null;
  supplier: SupplierCompany;
  checklist: ChecklistItem[];
  documents: VerificationDocument[];
  notes: InternalNote[];
  flags?: FlagHit[];
  allowedActions: CaseAction[];
  /** Returned by VCASE-03 (not yet in the OpenAPI schema): legal-field changes awaiting re-review. */
  pendingChanges?: PendingChanges | null;
  /** WF-086 Data Match rows the reviewer recorded (VCASE-15, B-22). */
  dataMatch?: Partial<Record<DataMatchField, DataMatchRow>>;
}

/** components/schemas/DataMatchRow */
export interface DataMatchRow {
  documentValue: string | null;
  mark: DataMatchMark | null;
  markedBy: ActorRef;
  markedAt: string;
}

/** components/schemas/AuditEvent */
export interface AuditEvent {
  id: string;
  at: string;
  actor: ActorRef;
  action: string;
  entityType: string;
  entityId: string;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  reason?: string | null;
}

/** components/schemas/VerificationAuditEntry (VCASE-13). */
export interface VerificationAuditEntry extends AuditEvent {
  supplier: { id: string; name: string };
  caseId?: string | null;
}

/** AUSR-01 row (only the fields the reviewer picker needs). */
export interface StaffUser {
  id: string;
  name: string;
  email: string;
  roles: string[];
  status: string;
}

// ---- Calls ----------------------------------------------------------------------------------------------------

const BASE = "/api/v1/admin/verification";
const enc = encodeURIComponent;

function qs(params: Record<string, string | number | undefined | null>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") q.set(k, String(v));
  const s = q.toString();
  return s ? `?${s}` : "";
}

/** VCASE-01 */
export const getDashboard = () => request<VerificationDashboard>(`${BASE}/dashboard`);

export type QueueTab = "new" | "in_review" | "info_requested" | "escalated" | "completed";
export interface QueueQuery {
  tab?: QueueTab;
  assignee?: "me" | string;
  levelRequested?: VerificationLevel;
  q?: string;
  sort?: "submitted_asc" | "submitted_desc" | "age_desc";
  cursor?: string;
  limit?: number;
}
/** VCASE-02 */
export const listCases = (query: QueueQuery) => request<Page<CaseSummary>>(`${BASE}/cases${qs({ ...query })}`);

/** VCASE-12 */
export const listExpiringDocuments = (status: "expiring" | "expired", cursor?: string, limit = 20) =>
  request<Page<ExpiringDocument>>(`${BASE}/documents${qs({ status, cursor, limit })}`);

/** VCASE-03 */
export const getCase = (caseId: string) => request<CaseDetail>(`${BASE}/cases/${enc(caseId)}`);

/** VCASE-04 */
export const assignCase = (caseId: string, assigneeUserId: string) =>
  request<CaseDetail>(`${BASE}/cases/${enc(caseId)}/assign`, { body: { assigneeUserId } });

/** VCASE-05 */
export const decideDocument = (caseId: string, documentId: string, body: z.input<typeof documentDecisionSchema>) =>
  request<VerificationDocument>(`${BASE}/cases/${enc(caseId)}/documents/${enc(documentId)}/decision`, { body });

/** VCASE-06 */
export const requestInfo = (caseId: string, body: z.input<typeof requestInfoSchema>) =>
  request<CaseDetail>(`${BASE}/cases/${enc(caseId)}/request-info`, { body });

/** VCASE-07 */
export const approveCase = (caseId: string, body: z.input<typeof caseApproveSchema>) =>
  request<CaseDetail>(`${BASE}/cases/${enc(caseId)}/approve`, { body });

/** VCASE-08 */
export const rejectCase = (caseId: string, body: z.input<typeof caseRejectSchema>) =>
  request<CaseDetail>(`${BASE}/cases/${enc(caseId)}/reject`, { body });

/** VCASE-09 */
export const escalateCase = (caseId: string, body: z.input<typeof escalateSchema>) =>
  request<CaseDetail>(`${BASE}/cases/${enc(caseId)}/escalate`, { body });

/** VCASE-10 */
export const addNote = (caseId: string, body: string) =>
  request<InternalNote>(`${BASE}/cases/${enc(caseId)}/notes`, { body: { body }, idempotent: true });

/** VCASE-15 WF-086 Data Match: one row (reviewer value and / or Match-Check mark). */
export const updateDataMatch = (caseId: string, body: z.input<typeof dataMatchUpdateSchema>) =>
  request<CaseDetail>(`${BASE}/cases/${enc(caseId)}/data-match`, { method: "PUT", body });

/** VCASE-11 */
export const caseHistory = (caseId: string, cursor?: string, limit = 50) =>
  request<Page<AuditEvent>>(`${BASE}/cases/${enc(caseId)}/history${qs({ cursor, limit })}`);

export interface AuditQuery {
  supplierId?: string;
  caseId?: string;
  actorUserId?: string;
  action?: string;
  from?: string;
  to?: string;
  q?: string;
  cursor?: string;
  limit?: number;
}
/** VCASE-13 */
export const listAudit = (query: AuditQuery) => request<Page<VerificationAuditEntry>>(`${BASE}/audit${qs({ ...query })}`);

/** VCASE-14 URL (FF_EXTRA_EXPORTS; the browser downloads the CSV itself). */
export const auditExportUrl = (query: Omit<AuditQuery, "cursor" | "limit">) => `${BASE}/audit/export${qs({ ...query })}`;

/**
 * Every active staff member holding `role`, following AUSR-01's cursor to the last page. One page (100) is not
 * enough: a team with more reviewers would silently drop people from the pickers, including the signed-in reviewer.
 */
async function activeStaff(role: "verification" | "super_admin"): Promise<ApiResult<StaffUser[]>> {
  const all: StaffUser[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 50; i++) {
    const page = await request<Page<StaffUser>>(
      `/api/v1/admin/users${qs({ type: "staff", role, status: "active", sort: "name_asc", limit: 100, cursor })}`,
    );
    if (!page.ok) return page;
    all.push(...page.data.items);
    if (!page.data.nextCursor) break;
    cursor = page.data.nextCursor;
  }
  return { ok: true, data: all };
}

/**
 * Reviewers a case can be assigned or escalated to (VCASE-04/09 accept Super Admin or Verification staff), from
 * AUSR-01 (`admin.users.view`, held by both roles). Active staff only.
 */
export async function listReviewers(): Promise<ApiResult<StaffUser[]>> {
  const [ver, sa] = await Promise.all([activeStaff("verification"), activeStaff("super_admin")]);
  if (!ver.ok) return ver;
  if (!sa.ok) return sa;
  const seen = new Set<string>();
  const out: StaffUser[] = [];
  for (const u of [...ver.data, ...sa.data]) {
    if (seen.has(u.id)) continue;
    seen.add(u.id);
    out.push(u);
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  return { ok: true, data: out };
}
