"use client";
// Typed browser client for the M1 admin console screens (WF-059..061, WF-063..066, WF-090). Mirrors the documented
// contract in docs/api/openapi.yaml (x-api-id AUSR-01..13, IMP-01..03, ASUP-01..04/09, MOD-01..07, FLAG-01..06,
// ACAT-01..08, HS-01..07); request bodies use the Zod-inferred types from @tenzen/shared. Same-origin, cookie session.
// Never throws: callers render loading / error / conflict / permission / session-expired states from the result.
import type { StaffRole } from "@tenzen/shared";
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
  /** `error.details.reason`, e.g. stale_version, last_owner, self_action. */
  reason: string | null;
  message: string | null;
  issues: FieldIssue[];
  requestId: string | null;
  details: Record<string, unknown>;
}

export type ApiResult<T> = { ok: true; data: T } | ApiFailure;

type Json = Record<string, unknown>;

type Query = Record<string, string | number | boolean | null | undefined>;

export function qs(q: Query): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) {
    if (v === undefined || v === null || v === "") continue;
    p.set(k, String(v));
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
  const issues = Array.isArray(details.issues) ? (details.issues as FieldIssue[]) : [];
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
    issues,
    requestId: err?.requestId ?? res.headers.get("x-request-id"),
    details,
  };
}

function failure(status: number): ApiFailure {
  return {
    ok: false,
    status,
    code: null,
    reason: null,
    message: null,
    issues: [],
    requestId: null,
    details: {},
  };
}

/** True when the visitor must sign in again (spec 10 session-expired state). */
export function isSessionExpired(f: ApiFailure): boolean {
  return (
    f.status === 401 ||
    (f.status === 403 && (f.reason === "session_idle_timeout" || f.reason === "two_factor_required"))
  );
}

/** Plain-language sentence for a failed call (never blames the user; spec 10). */
export function describeFailure(f: ApiFailure, verb: "load" | "save" = "save"): string {
  if (f.status === 0) return "We couldn't reach Tenzen. Check your connection and try again.";
  if (isSessionExpired(f)) return "Your session has ended. Sign in again to continue.";
  if (f.status === 403) return "Your staff role doesn't allow this action.";
  if (f.status === 404) return "This record no longer exists or was removed.";
  if (f.status === 429) return "Too many requests in a short time. Wait a minute and try again.";
  if (f.status === 409 && f.message) return f.message;
  if (f.status === 422 && f.issues.length) return f.issues.map((i) => i.message).join(" ");
  if (f.status === 422 && f.message) return f.message;
  return verb === "load"
    ? "Something went wrong on our side while loading this page."
    : "Something went wrong on our side. Your change was not saved.";
}

/** Field errors keyed by the last path segment ("reason", "config.keywords" → "keywords" and the full path). */
export function fieldErrors(f: ApiFailure): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of f.issues) {
    const full = i.path.replace(/^body\./, "");
    out[full] ??= i.message;
    const last = full.split(".").pop() ?? full;
    out[last] ??= i.message;
  }
  return out;
}

// ---- Shared types ------------------------------------------------------------------------------------------------

export type Page<T> = { items: T[]; nextCursor: string | null };
export type VerificationLevel = "unverified" | "verified" | "verified_exporter" | "audited";
export type UserStatus = "pending_email" | "active" | "suspended" | "deactivated";
export type UserType = "buyer" | "supplier" | "staff";
export interface Actor {
  id: string | null;
  name: string;
  kind: "user" | "staff" | "system";
  role: string | null;
}

// ---- Users (AUSR) ----------------------------------------------------------------------------------------------

/** components/schemas/AdminUserSummary */
export interface AdminUser {
  id: string;
  name: string;
  email: string;
  type: UserType;
  company: { id: string; name: string; kind: "buyer" | "supplier" } | null;
  country: string | null;
  roles: string[];
  status: UserStatus;
  verificationLevel: VerificationLevel | null;
  emailVerified: boolean;
  twoFactorEnabled: boolean;
  joinedAt: string;
  lastActiveAt: string | null;
}

export type UserAction =
  | "suspend"
  | "reactivate"
  | "reset_access"
  | "send_reset_link"
  | "assign_roles"
  | "impersonate";

/** components/schemas/AdminUserDetail (AUSR-02) */
export interface AdminUserDetail {
  user: AdminUser;
  memberships: {
    id: string;
    companyKind: "buyer" | "supplier";
    companyId: string;
    companyName: string;
    role: string;
    companyStatus: string;
    verificationLevel: VerificationLevel | null;
  }[];
  staffRoles: StaffRole[];
  sessions: {
    id: string;
    createdAt: string;
    lastActiveAt: string | null;
    ipMasked: string | null;
    userAgent: string | null;
  }[];
  linked: { orders: number; rfqs: number; inquiries: number; tickets: number };
  recentActivity: {
    id: string;
    at: string;
    actor: Actor;
    action: string;
    entityType: string;
    entityId: string;
    reason: string | null;
  }[];
  allowedActions: UserAction[];
}

export interface StaffInvitation {
  id: string;
  email: string;
  kind: string;
  role: string | null;
  staffRoles: StaffRole[];
  status: "pending" | "accepted" | "revoked" | "expired";
  invitedBy: Actor;
  expiresAt: string;
  createdAt: string;
}

export interface UserListQuery {
  type?: UserType | undefined;
  status?: UserStatus | undefined;
  q?: string | undefined;
  sort?: "joined_desc" | "joined_asc" | "last_active_desc" | "name_asc" | undefined;
  cursor?: string | undefined;
  limit?: number | undefined;
}

/** AUSR-01 */
export const listUsers = (q: UserListQuery) =>
  request<Page<AdminUser>>(`/api/v1/admin/users${qs({ limit: 25, ...q })}`);
/** AUSR-07 (CSV download URL; Super Admin only). */
export const usersExportUrl = (q: Pick<UserListQuery, "type" | "status" | "q">) =>
  `/api/v1/admin/users/export${qs(q)}`;
/** AUSR-02 */
export const getUser = (id: string) =>
  request<AdminUserDetail>(`/api/v1/admin/users/${encodeURIComponent(id)}`);
/** AUSR-03 */
export const suspendUser = (id: string, reason: string) =>
  request<AdminUser>(`/api/v1/admin/users/${encodeURIComponent(id)}/suspend`, { body: { reason } });
/** AUSR-04 */
export const reactivateUser = (id: string, reason: string) =>
  request<AdminUser>(`/api/v1/admin/users/${encodeURIComponent(id)}/reactivate`, {
    body: { reason },
  });
/** AUSR-10 */
export const deactivateStaff = (id: string, reason: string) =>
  request<AdminUser>(`/api/v1/admin/users/${encodeURIComponent(id)}/deactivate`, {
    body: { reason },
  });
/** AUSR-05 */
export const resetAccess = (
  id: string,
  body: { sendResetLink?: boolean; revokeSessions?: boolean; resetTwoFactor?: boolean; reason: string },
) =>
  request<unknown>(`/api/v1/admin/users/${encodeURIComponent(id)}/reset-access`, { body });
/** AUSR-06 */
export const setStaffRoles = (id: string, roles: StaffRole[], reason: string) =>
  request<unknown>(`/api/v1/admin/users/${encodeURIComponent(id)}/staff-roles`, {
    method: "PUT",
    body: { roles, reason },
  });
/** AUSR-09 */
export const inviteStaff = (body: { email: string; name: string; roles: StaffRole[] }) =>
  request<StaffInvitation>("/api/v1/admin/staff-invitations", { body, idempotent: true });
/** AUSR-11 */
export const listStaffInvitations = (q: {
  status: StaffInvitation["status"];
  q?: string | undefined;
  cursor?: string | undefined;
}) => request<Page<StaffInvitation>>(`/api/v1/admin/staff-invitations${qs({ limit: 25, ...q })}`);
/** AUSR-12 */
export const revokeStaffInvitation = (id: string) =>
  request<null>(`/api/v1/admin/staff-invitations/${encodeURIComponent(id)}`, { method: "DELETE" });
/** AUSR-13 */
export const resendStaffInvitation = (id: string) =>
  request<StaffInvitation>(`/api/v1/admin/staff-invitations/${encodeURIComponent(id)}/resend`, {
    method: "POST",
  });

// ---- Impersonation (IMP) -----------------------------------------------------------------------------------------

export interface ImpersonationSession {
  id: string;
  target: { id: string; name: string; email: string; type: "buyer" | "supplier" };
  workspace: { key: string; kind: string; label: string; homePath: string } | null;
  reason: string;
  startedAt: string;
  expiresAt: string;
  readOnly: true;
}

/** IMP-01 */
export const startImpersonation = (body: {
  targetUserId: string;
  workspaceKind?: "buyer" | "supplier";
  reason: string;
}) => request<ImpersonationSession>("/api/v1/admin/impersonation", { body });
/** IMP-03 */
export const endImpersonation = () =>
  request<null>("/api/v1/admin/impersonation", { method: "DELETE" });

// ---- Suppliers (ASUP) --------------------------------------------------------------------------------------------

export interface RiskFlag {
  id?: string;
  label?: string;
  severity?: string;
  [k: string]: unknown;
}

/** components/schemas/AdminSupplierSummary (ASUP-01) */
export interface AdminSupplier {
  id: string;
  legalName: string;
  brandName: string | null;
  companyType: string;
  division: string;
  district: string;
  verificationLevel: VerificationLevel;
  status: string;
  caseStatus: string;
  products: { approved: number; total: number };
  orders: number;
  inquiries30d: number;
  responseRate: number | null;
  riskFlags: RiskFlag[];
  createdAt: string;
}

export interface AdminSupplierDetail {
  company: { id: string; legalName: string; brandName: string | null; status: string };
  owner: AdminUser | null;
  team: { membershipId: string; userId: string; name: string; email: string; role: string }[];
  verificationCase: { id: string | null; status: string; levelRequested: string | null };
  counts: {
    productsApproved: number;
    productsTotal: number;
    orders: number;
    inquiries30d: number;
    rfqQuotes: number;
  };
  riskFlags: RiskFlag[];
  allowedActions: string[];
}

export interface SupplierListQuery {
  verificationLevel?: VerificationLevel | undefined;
  status?: string | undefined;
  flagged?: boolean | undefined;
  q?: string | undefined;
  sort?: "created_desc" | "name_asc" | "response_rate_desc" | undefined;
  cursor?: string | undefined;
}

/** ASUP-01 */
export const listSuppliers = (q: SupplierListQuery) =>
  request<Page<AdminSupplier>>(`/api/v1/admin/suppliers${qs({ limit: 25, ...q })}`);
/** ASUP-09 (CSV download URL; FF_EXTRA_EXPORTS, Super Admin). */
export const suppliersExportUrl = (q: Omit<SupplierListQuery, "cursor" | "sort">) =>
  `/api/v1/admin/suppliers/export${qs(q)}`;
/** ASUP-02 */
export const getSupplier = (id: string) =>
  request<AdminSupplierDetail>(`/api/v1/admin/suppliers/${encodeURIComponent(id)}`);
/** ASUP-03 */
export const suspendSupplier = (id: string, reason: string) =>
  request<AdminSupplier>(`/api/v1/admin/suppliers/${encodeURIComponent(id)}/suspend`, {
    body: { reason },
  });
/** ASUP-04 */
export const reactivateSupplier = (id: string, reason: string) =>
  request<AdminSupplier>(`/api/v1/admin/suppliers/${encodeURIComponent(id)}/reactivate`, {
    body: { reason },
  });

// ---- Flag hits / rules (FLAG) ------------------------------------------------------------------------------------

export interface FlagHit {
  id: string;
  ruleId: string | null;
  label: string;
  severity: "low" | "medium" | "high";
  action: string;
  status: "open" | "dismissed" | "actioned";
  targetType: string;
  targetId: string;
  matchedText: string | null;
  createdAt: string;
  resolvedAt: string | null;
  resolvedBy: Actor | null;
  resolutionNote: string | null;
}

export type FlagTarget = "product" | "supplier" | "buyer" | "inquiry" | "rfq" | "message";
export type FlagMatchType = "keyword_any" | "field_missing" | "numeric_range" | "document_expired";
export type FlagSeverity = "low" | "medium" | "high";
export type FlagAction = "flag" | "hold" | "warn";
export interface FlagRuleConfig {
  keywords?: string[];
  fields?: string[];
  field?: string;
  min?: number;
  max?: number;
}

export interface FlagRule {
  id: string;
  name: string;
  description: string | null;
  target: FlagTarget;
  matchType: FlagMatchType;
  config: FlagRuleConfig;
  severity: FlagSeverity;
  action: FlagAction;
  enabled: boolean;
  hitCount30d: number;
  openHitCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface FlagRuleInput {
  name: string;
  description?: string;
  target: FlagTarget;
  matchType: FlagMatchType;
  config: FlagRuleConfig;
  severity: FlagSeverity;
  action: FlagAction;
  enabled?: boolean;
}

/** FLAG-01 */
export const listFlagRules = (q: { target?: FlagTarget | undefined; cursor?: string | undefined }) =>
  request<Page<FlagRule>>(`/api/v1/admin/flag-rules${qs({ limit: 50, ...q })}`);
/** FLAG-02 */
export const createFlagRule = (body: FlagRuleInput) =>
  request<FlagRule>("/api/v1/admin/flag-rules", { body, idempotent: true });
/** FLAG-03 */
export const updateFlagRule = (
  id: string,
  body: Partial<Omit<FlagRuleInput, "target" | "matchType" | "description">> & {
    description?: string | null;
  },
) => request<FlagRule>(`/api/v1/admin/flag-rules/${encodeURIComponent(id)}`, { method: "PATCH", body });
/** FLAG-04 */
export const deleteFlagRule = (id: string) =>
  request<null>(`/api/v1/admin/flag-rules/${encodeURIComponent(id)}`, { method: "DELETE" });
/** FLAG-05 (FF_FLAG_RULE_EXTRAS) */
export const dryRunFlagRule = (body: {
  ruleId?: string;
  target: FlagTarget;
  matchType: FlagMatchType;
  config: FlagRuleConfig;
}) => request<{
  windowDays: number;
  matchCount: number;
  samples: { targetType: string; targetId: string; label: string; matchedText: string | null }[];
}>(
  "/api/v1/admin/flag-rules/dry-run",
  { body },
);
/** FLAG-06 */
export const resolveFlagHit = (id: string, body: { resolution: "dismissed" | "actioned"; note: string }) =>
  request<FlagHit>(`/api/v1/admin/flag-hits/${encodeURIComponent(id)}/resolve`, { body });

// ---- Moderation (MOD) --------------------------------------------------------------------------------------------

export interface ModerationQueueItem {
  productId: string;
  name: string;
  supplier: { id: string; name: string; verificationLevel: VerificationLevel };
  category: { id: string; name: string };
  kind: "new" | "edit" | "appeal";
  priority?: "high" | "normal";
  submittedAt: string;
  ageHours: number;
  thumbnailUrl: string | null;
  flags: FlagHit[];
}

export interface MoneyJ {
  amountMinor: number;
  currency: string;
}

export interface ModerationProduct {
  id: string;
  version: number;
  status: string;
  supplierId: string;
  name: string;
  category: { id: string; name: string; path: string[] };
  description: string | null;
  keywords: string[];
  hsCode: string | null;
  images: { uploadId: string; url: string; alt: string | null; position: number }[];
  currency: string;
  priceType: string | null;
  priceMin: MoneyJ | null;
  priceMax: MoneyJ | null;
  priceTiers: { minQty: number; unitPrice: MoneyJ }[];
  moq: number | null;
  unit: string | null;
  leadTimeDays: number | null;
  exportMarkets: string[];
  incoterms: string[];
  featured: boolean;
  moderation: {
    decision: string;
    reasonCode: string | null;
    note: string | null;
    decidedAt: string;
  } | null;
  [k: string]: unknown;
}

export interface ModerationHistoryItem {
  at: string;
  type: string;
  actor: Actor;
  reasonCode: string | null;
  note: string | null;
  fieldComments: Record<string, string> | null;
}

/** components/schemas/ModerationItem (MOD-02) */
export interface ModerationDetail {
  kind: "new" | "edit";
  live: ModerationProduct | null;
  submitted: ModerationProduct;
  diff: { field: string; before: unknown; after: unknown }[];
  flags: FlagHit[];
  history: ModerationHistoryItem[];
  supplier: { id: string; name: string; verificationLevel: VerificationLevel; status: string };
  allowedActions: string[];
}

export interface ModerationQueueQuery {
  kind?: "new" | "edit" | undefined;
  flagged?: boolean | undefined;
  categoryId?: string | undefined;
  q?: string | undefined;
  sort?: "oldest" | "newest" | "priority" | undefined;
  cursor?: string | undefined;
  limit?: number | undefined;
}

/** MOD-01 */
export const moderationQueue = (q: ModerationQueueQuery) =>
  request<Page<ModerationQueueItem>>(`/api/v1/admin/moderation/queue${qs({ limit: 25, ...q })}`);
/** MOD-02 */
export const getModerationItem = (productId: string) =>
  request<ModerationDetail>(`/api/v1/admin/moderation/products/${encodeURIComponent(productId)}`);
/** MOD-03 */
export const approveProduct = (productId: string, note?: string) =>
  request<ModerationDetail>(
    `/api/v1/admin/moderation/products/${encodeURIComponent(productId)}/approve`,
    { body: note ? { note } : {} },
  );
/** MOD-04 */
export const rejectProduct = (productId: string, body: { reasonCode: string; note: string }) =>
  request<ModerationDetail>(
    `/api/v1/admin/moderation/products/${encodeURIComponent(productId)}/reject`,
    { body },
  );
/** MOD-05 */
export const requestProductChanges = (
  productId: string,
  body: { fieldComments: Record<string, string>; note?: string },
) =>
  request<ModerationDetail>(
    `/api/v1/admin/moderation/products/${encodeURIComponent(productId)}/request-changes`,
    { body },
  );

// ---- Categories (ACAT) and HS codes (HS) -------------------------------------------------------------------------

export interface CategoryAttribute {
  id?: string;
  key: string;
  name: string;
  type: "text" | "number" | "select" | "multiselect" | "unit";
  options: string[];
  unit: string | null;
  required: boolean;
  filterable: boolean;
  showOnCard: boolean;
  position?: number;
}

/** components/schemas/AdminCategory (ACAT-01) */
export interface AdminCategory {
  id: string;
  version: number;
  slug: string;
  name: string;
  parentId: string | null;
  position: number;
  icon: string | null;
  description: string | null;
  hsHint: string | null;
  visibility: "visible" | "hidden";
  status: "active" | "archived";
  productCount: number;
  liveProductCount: number;
  attributes: CategoryAttribute[];
  children: AdminCategory[];
}

export interface CategoryUpdate {
  version: number;
  name?: string;
  slug?: string;
  parentId?: string | null;
  description?: string | null;
  hsHint?: string | null;
  visibility?: "visible" | "hidden";
}

/** ACAT-01 */
export const adminCategories = () => request<{ items: AdminCategory[] }>("/api/v1/admin/categories");
/** ACAT-02 */
export const createCategory = (body: {
  name: string;
  parentId?: string | null;
  slug?: string;
  description?: string;
  visibility?: "visible" | "hidden";
}) => request<AdminCategory>("/api/v1/admin/categories", { body, idempotent: true });
/** ACAT-03 */
export const updateCategory = (id: string, body: CategoryUpdate) =>
  request<AdminCategory>(`/api/v1/admin/categories/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body,
  });
/** ACAT-04 */
export const reorderCategories = (body: { parentId: string | null; orderedIds: string[] }) =>
  request<unknown>("/api/v1/admin/categories/reorder", { body });
/** ACAT-06 */
export const archiveCategory = (id: string, reason: string) =>
  request<AdminCategory>(`/api/v1/admin/categories/${encodeURIComponent(id)}/archive`, {
    body: { reason },
  });
/** ACAT-07 */
export const setCategoryAttributes = (
  id: string,
  body: { version: number; attributes: Omit<CategoryAttribute, "id" | "position">[] },
) =>
  request<AdminCategory>(`/api/v1/admin/categories/${encodeURIComponent(id)}/attributes`, {
    method: "PUT",
    body,
  });
/** ACAT-08 (FF_CATEGORY_DELETE) */
export const deleteCategory = (id: string, version: number) =>
  request<null>(`/api/v1/admin/categories/${encodeURIComponent(id)}${qs({ version })}`, {
    method: "DELETE",
  });

export interface HsCode {
  id: string;
  code: string;
  description: string;
  notes: string | null;
  dutyNotes: { eu: string | null; us: string | null };
  categoryIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface HsCodeInput {
  code: string;
  description: string;
  notes?: string;
  dutyNotes?: { eu?: string | null; us?: string | null };
  categoryIds?: string[];
}

/** HS-01 */
export const listHsCodes = (q: { q?: string | undefined; categoryId?: string | undefined; cursor?: string | undefined }) =>
  request<Page<HsCode>>(`/api/v1/admin/hs-codes${qs({ limit: 50, ...q })}`);
/** HS-02 */
export const createHsCode = (body: HsCodeInput) =>
  request<HsCode>("/api/v1/admin/hs-codes", { body, idempotent: true });
/** HS-03 */
export const updateHsCode = (
  id: string,
  body: {
    description?: string;
    notes?: string | null;
    dutyNotes?: { eu?: string | null; us?: string | null };
    categoryIds?: string[];
  },
) => request<HsCode>(`/api/v1/admin/hs-codes/${encodeURIComponent(id)}`, { method: "PATCH", body });
/** HS-04 */
export const deleteHsCode = (id: string) =>
  request<null>(`/api/v1/admin/hs-codes/${encodeURIComponent(id)}`, { method: "DELETE" });
/** HS-07 */
export const importHsCodes = (body: {
  rows: {
    code: string;
    description: string;
    notes?: string;
    dutyNotes?: { eu?: string; us?: string };
    categorySlugs?: string[];
  }[];
  mode: "skip_existing" | "upsert";
  dryRun: boolean;
}) =>
  request<{
    created: number;
    updated: number;
    skipped: number;
    errors: { row: number; field?: string; message: string }[];
    dryRun?: boolean;
  }>("/api/v1/admin/hs-codes/import", { body, idempotent: true });

// ---- Public catalogue (CAT-01), for category filters on staff screens ------------------------------------------

export interface PublicCategory {
  id: string;
  slug: string;
  name: string;
  children: PublicCategory[];
}

/** CAT-01 (visible, active categories). */
export const publicCategories = () =>
  request<{ items: PublicCategory[] }>("/api/v1/categories?depth=2");

/** MOD-08 (FF_MODERATION_APPEALS) */
export interface ModerationAppeal {
  id: string;
  product: { id: string; name: string };
  supplier: { id: string; name: string };
  status: "open" | "upheld" | "overturned";
  message: string;
  originalReason: string | null;
  decisionNote: string | null;
  createdAt: string;
  decidedAt: string | null;
}
export const listAppeals = (q: { status?: ModerationAppeal["status"]; cursor?: string | undefined }) =>
  request<Page<ModerationAppeal>>(`/api/v1/admin/moderation/appeals${qs({ limit: 50, ...q })}`);
/** MOD-09 */
export const decideAppeal = (id: string, body: { decision: "uphold" | "overturn"; note: string }) =>
  request<ModerationAppeal>(`/api/v1/admin/moderation/appeals/${encodeURIComponent(id)}/decide`, { body });
