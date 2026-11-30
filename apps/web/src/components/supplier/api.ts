"use client";
// Typed browser client for the supplier screens (WF-031..036, WF-087). Mirrors the documented contract in
// docs/api/openapi.yaml (x-api-id SONB-01..04, SUP-01..05, VER-01..05, TEAM-01/02, CAT-01, UPL-01/02/07); request
// bodies use the same Zod-inferred types as the server (@tenzen/shared). Same-origin, cookie session. Never throws:
// callers render loading / error / conflict / permission / session-expired states from the result.
import type {
  SupplierCompanyBasicsInput,
  SupplierCompanyUpdateInput,
  SupplierOnboardingStepInput,
  UploadPurpose,
} from "@tenzen/shared";
import type { UploadContext } from "@tenzen/ui";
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
  /** `error.details.reason`, e.g. stale_version, locked, missing_permission. */
  reason: string | null;
  message: string | null;
  issues: FieldIssue[];
  requestId: string | null;
  details: Record<string, unknown>;
}

export type ApiResult<T> = { ok: true; data: T } | ApiFailure;

type Json = Record<string, unknown>;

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
  if (res.status === 401 && typeof window !== "undefined") {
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

function failure(status: number, message: string | null = null): ApiFailure {
  return {
    ok: false,
    status,
    code: null,
    reason: null,
    message,
    issues: [],
    requestId: null,
    details: {},
  };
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
export type OnboardingStep = "company" | "legal_bank" | "factory_team";

export interface LicenseInfo {
  number: string;
  issuingAuthority?: string;
  expiresAt?: string;
}

/** components/schemas/BankAccount (masked: last 4 only, D-25 J4). */
export interface BankAccount {
  accountName: string;
  bankName: string;
  branchName: string;
  last4: string;
  swiftCode: string | null;
  updatedAt: string;
}

/** components/schemas/SupplierCompany (SUP-01). */
export interface SupplierCompany {
  id: string;
  version: number;
  legalName: string;
  brandName: string | null;
  slug: string;
  companyType: SupplierCompanyBasicsInput["companyType"];
  establishedYear: number | null;
  website: string | null;
  address: {
    division: string;
    district: string;
    area?: string;
    addressLine?: string;
    postcode?: string;
  };
  contactPerson?: {
    name: string;
    designation?: string;
    phone: string;
    whatsapp?: string;
    email: string;
  };
  legal: {
    registrationNumber?: string;
    tradeLicense?: LicenseInfo;
    erc?: LicenseInfo;
    irc?: LicenseInfo;
    tinBin?: string;
  };
  factory: {
    factoryAreaSqft?: number;
    productionLines?: number;
    machinery?: string;
    qcProcess?: string;
    monthlyCapacity?: { quantity: number; unit: string };
    employeeRange?: string;
  };
  mainCategoryIds: string[];
  mainProducts: string[];
  exportMarkets: string[];
  annualExportRange: string | null;
  about: string | null;
  logoUrl: string | null;
  coverUrl: string | null;
  photos: { uploadId: string; url: string; caption?: string; kind?: string }[];
  certifications: { name: string; issuer?: string; number?: string; expiresAt?: string }[];
  catalogs: { uploadId: string; title: string }[];
  verificationLevel: VerificationLevel;
  status: string;
  contactVisibility: string;
  /** Legal fields locked while the verification case is in review (BR-VER-08). */
  lockedFields: string[];
  bankAccount: BankAccount | null;
  onboarding: { completedSteps: OnboardingStep[]; completedAt: string | null };
  createdAt: string;
  updatedAt: string;
}

/** components/schemas/SupplierOnboarding (SONB-01..04). */
export interface SupplierOnboarding {
  company: SupplierCompany;
  completedSteps: OnboardingStep[];
  nextStep: OnboardingStep | "terms" | null;
  bankAccount: BankAccount | null;
  warnings?: { code: string; message: string }[];
}

/** components/schemas/VerificationDocument */
export interface VerificationDocument {
  id: string;
  kind: string;
  uploadId: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  contentUrl: string;
  number: string | null;
  issuer: string | null;
  issuedAt: string | null;
  expiresAt: string | null;
  status: string;
  rejectReasonCode: string | null;
  adminComment: string | null;
  supplierNote: string | null;
  uploadedAt: string;
  reviewedAt: string | null;
}

export interface ChecklistEntry {
  kind: string;
  label: string;
  requiredFor: RequestableLevel | "optional";
  status: string;
  documentId: string | null;
}

/** components/schemas/SupplierVerification (VER-01, VER-05). */
export interface SupplierVerification {
  caseId: string;
  status: CaseStatus;
  currentLevel: VerificationLevel;
  levelRequested: RequestableLevel;
  submittedAt: string | null;
  decidedAt: string | null;
  checklist: ChecklistEntry[];
  documents: VerificationDocument[];
  lastInfoRequest: { message: string; requestedAt: string; documentIds: string[] } | null;
  timeline: { at: string; type: string; actorLabel: string; comment: string | null }[];
}

/** components/schemas/SupplierDashboard (SUP-05). */
export interface SupplierDashboard {
  verification: {
    level: VerificationLevel;
    caseStatus: CaseStatus;
    progressPercent: number;
    missingItems: string[];
  };
  kpis: {
    productsApproved: number;
    productsTotal: number;
    pendingApprovals: number;
    newInquiries: number;
    openMatchingRfqs: number;
    submittedQuotations: number;
    activeOrders: number;
    shipmentsNeedingUpdate: number;
    pendingClearance:
      { amountMinor: number; currency: "USD" | "BDT" } | { masked: true; currency: string };
  };
  todos: { type: string; label: string; link: string; priority: number; dueAt: string | null }[];
  recentActivity: {
    id: string;
    at: string;
    actor: {
      id: string | null;
      name: string;
      kind: "user" | "staff" | "system";
      role: string | null;
    };
    action: string;
    entityType: string;
    entityId: string;
  }[];
}

export interface TeamMember {
  membershipId: string;
  userId: string;
  name: string;
  email: string;
  role: string;
  joinedAt: string;
  lastActiveAt: string | null;
}
export interface TeamInvitation {
  id: string;
  email: string;
  role: string | null;
  status: "pending" | "accepted" | "revoked" | "expired";
  expiresAt: string;
  createdAt: string;
}

export interface CategoryNode {
  id: string;
  slug: string;
  name: string;
  children: CategoryNode[];
}

// ---- Endpoints --------------------------------------------------------------------------------------------------

/** SONB-02 */
export const getOnboarding = () => request<SupplierOnboarding>("/api/v1/onboarding/supplier");
/** SONB-01 */
export const startOnboarding = (body: SupplierCompanyBasicsInput) =>
  request<SupplierOnboarding>("/api/v1/onboarding/supplier", { body, idempotent: true });
/** SONB-03 */
export const saveOnboardingStep = (body: SupplierOnboardingStepInput) =>
  request<SupplierOnboarding>("/api/v1/onboarding/supplier", { method: "PATCH", body });
/** SONB-04 */
export const completeOnboarding = () =>
  request<SupplierOnboarding>("/api/v1/onboarding/supplier/complete", {
    body: {
      acceptSupplierAgreement: true,
      acceptProhibitedItemsPolicy: true,
      acceptDataProcessing: true,
    },
  });

/** SUP-01 */
export const getCompany = () => request<SupplierCompany>("/api/v1/supplier/company");
/** SUP-02 */
export const updateCompany = (body: SupplierCompanyUpdateInput) =>
  request<SupplierCompany>("/api/v1/supplier/company", { method: "PATCH", body });
/** SUP-05 */
export const getDashboard = () => request<SupplierDashboard>("/api/v1/supplier/dashboard");

/** VER-01 */
export const getVerification = () => request<SupplierVerification>("/api/v1/supplier/verification");
/** VER-02 */
export const addDocument = (body: {
  kind: string;
  uploadId: string;
  number?: string;
  expiresAt?: string;
  note?: string;
}) =>
  request<VerificationDocument>("/api/v1/supplier/verification/documents", {
    body,
    idempotent: true,
  });
/** VER-03 */
export const replaceDocument = (
  documentId: string,
  body: { uploadId: string; number?: string; expiresAt?: string; note?: string },
) =>
  request<VerificationDocument>(
    `/api/v1/supplier/verification/documents/${encodeURIComponent(documentId)}`,
    { method: "PUT", body },
  );
/** VER-05 */
export const submitVerification = (body: { levelRequested: RequestableLevel; note?: string }) =>
  request<SupplierVerification>("/api/v1/supplier/verification/submit", { body });

/** TEAM-01 */
export const getTeam = () =>
  request<{ members: TeamMember[]; invitations: TeamInvitation[] }>("/api/v1/supplier/team");
/** TEAM-02 */
export const inviteMember = (body: {
  email: string;
  role: "manager" | "sales" | "logistics" | "finance" | "viewer";
}) => request<TeamInvitation>("/api/v1/supplier/team/invitations", { body, idempotent: true });

/** CAT-01 */
export const getCategories = () => request<{ items: CategoryNode[] }>("/api/v1/categories?depth=1");

/** ME-02 (switch to the supplier workspace before an upload whose purpose needs it). */
const setActiveWorkspace = (key: string) =>
  request<unknown>("/api/v1/me/active-workspace", { method: "PUT", body: { workspace: key } });

// ---- Uploads (UPL-01 intent → bytes → UPL-02 complete) --------------------------------------------------------

interface UploadIntent {
  uploadId: string;
  method: "vercel-blob-client-put" | "local-put";
  pathname: string;
  clientToken: string;
  contentType: string;
  access: "private" | "public";
  uploadUrl?: string;
}

/** Plain-language upload error carrying the API failure (FileUpload shows `message`). */
export class UploadError extends Error {
  constructor(
    message: string,
    readonly failure: ApiFailure | null,
  ) {
    super(message);
    this.name = "UploadError";
  }
}

async function createIntent(
  file: File,
  purpose: UploadPurpose,
  workspaceKey: string | null,
): Promise<UploadIntent> {
  const body = { purpose, fileName: file.name, contentType: file.type, sizeBytes: file.size };
  let r = await request<UploadIntent>("/api/v1/uploads", { body, idempotent: true });
  // Uploads are allowed per active workspace: a user who also holds a buyer workspace switches once and retries.
  if (!r.ok && r.status === 403 && r.reason === "purpose_not_allowed" && workspaceKey) {
    const sw = await setActiveWorkspace(workspaceKey);
    if (sw.ok) r = await request<UploadIntent>("/api/v1/uploads", { body, idempotent: true });
  }
  if (!r.ok) throw new UploadError(describeFailure(r, "upload"), r);
  return r.data;
}

/**
 * Uploads one file for `purpose` and returns its upload id once UPL-02 confirmed the stored bytes. Progress is
 * reported coarsely (intent, bytes, verification); cancel aborts before the next step.
 */
export async function uploadFile(
  file: File,
  purpose: UploadPurpose,
  ctx: UploadContext,
  workspaceKey: string | null,
): Promise<string> {
  const intent = await createIntent(file, purpose, workspaceKey);
  ctx.onProgress(10);
  if (ctx.signal.aborted) throw new UploadError("Upload cancelled.", null);
  if (intent.method === "local-put" && intent.uploadUrl) {
    let res: Response;
    try {
      res = await fetch(intent.uploadUrl, {
        method: "PUT",
        body: file,
        signal: ctx.signal,
        headers: { authorization: `Bearer ${intent.clientToken}`, "content-type": file.type },
      });
    } catch {
      throw new UploadError(
        "We couldn't upload the file. Check your connection and try again.",
        null,
      );
    }
    if (!res.ok)
      throw new UploadError("The file couldn't be stored. Try again.", failure(res.status));
  } else {
    const { put } = await import("@vercel/blob/client");
    try {
      await put(intent.pathname, file, {
        access: intent.access,
        token: intent.clientToken,
        contentType: intent.contentType,
        abortSignal: ctx.signal,
        onUploadProgress: (e) => ctx.onProgress(10 + Math.round(e.percentage * 0.8)),
      });
    } catch {
      throw new UploadError(
        "We couldn't upload the file. Check your connection and try again.",
        null,
      );
    }
  }
  ctx.onProgress(90);
  const done = await request<{ id: string }>(
    `/api/v1/uploads/${encodeURIComponent(intent.uploadId)}/complete`,
    { body: {} },
  );
  if (!done.ok) throw new UploadError(describeFailure(done, "upload"), done);
  ctx.onProgress(100);
  return intent.uploadId;
}

// ---- Copy -------------------------------------------------------------------------------------------------------

/** Plain-language text for a failure. Never blames the user (spec 10); 5xx carry the reference. */
export function describeFailure(f: ApiFailure, what = "save"): string {
  if (f.status === 0) return "We couldn't reach Tenzen. Check your connection and try again.";
  if (f.status === 401) return "Your session has ended. Sign in again to continue.";
  if (f.status === 429) return "Too many requests in a short time. Wait a moment and try again.";
  if (f.status === 403) {
    if (f.reason === "purpose_not_allowed") {
      return "Uploads for this step aren't available in your current workspace. Switch to your supplier workspace and try again.";
    }
    return "Your role doesn't allow this action. Ask your company Owner for access.";
  }
  if (f.status === 409) {
    if (f.reason === "stale_version")
      return "Someone else changed this record. Reload to see the latest version.";
    if (f.reason === "locked" || f.reason === "case_in_review") {
      return f.message ?? "This is locked while verification is in review.";
    }
    return f.message ?? "This record changed meanwhile. Reload and try again.";
  }
  if (f.status === 413 || (f.status === 422 && f.issues.some((i) => i.code === "too_big"))) {
    return "This file is larger than allowed. Images can be up to 10 MB and PDF documents up to 20 MB.";
  }
  if (f.status === 422) {
    return f.issues[0]?.message ?? f.message ?? "Check the highlighted fields.";
  }
  if (f.status === 503) return `File storage is not available right now. Try again later${ref(f)}.`;
  if (f.status >= 500) return `Something went wrong on our side. Try again in a moment${ref(f)}.`;
  return f.message ?? `We couldn't ${what} that. Try again.`;
}

const ref = (f: ApiFailure) => (f.requestId ? ` (reference ${f.requestId})` : "");

/** Maps server issue paths (e.g. `data.legal.tinBin`) to keys, dropping a prefix. */
export function issuesByPath(issues: readonly FieldIssue[], prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of issues) {
    const p = prefix && i.path.startsWith(prefix) ? i.path.slice(prefix.length) : i.path;
    if (p && !out[p]) out[p] = i.message;
  }
  return out;
}
