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
import type { Workspace } from "@tenzen/shared";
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
  /** SONB-03 only: legal fields sent to re-verification instead of applied (review M1 NF-8). */
  heldForReview?: string[];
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
  role: SupplierRoleValue;
  joinedAt: string;
  lastActiveAt: string | null;
}
export interface TeamInvitation {
  id: string;
  email: string;
  kind?: "supplier" | "buyer" | "staff";
  role: SupplierRoleValue | null;
  status: "pending" | "accepted" | "revoked" | "expired";
  invitedBy?: { id: string; name: string };
  expiresAt: string;
  createdAt: string;
}
export type SupplierRoleValue = "owner" | "manager" | "sales" | "logistics" | "finance" | "viewer";
export type InviteRoleValue = Exclude<SupplierRoleValue, "owner">;

/** components/schemas/InvitationPreview (TEAM-08). */
export interface InvitationPreview {
  kind: "supplier" | "buyer" | "staff";
  status: "pending" | "accepted" | "revoked" | "expired";
  email: string;
  company: { id: string; name: string; kind: "supplier" | "buyer" } | null;
  role: string | null;
  staffRoles: string[];
  invitedBy: { name: string };
  expiresAt: string;
  accountExists: boolean;
  requiresTwoFactorEnrolment: boolean;
}
/** components/schemas/InvitationRegisterResult (TEAM-09). */
export interface InvitationRegisterResult {
  userId: string;
  email: string;
  kind: "supplier" | "buyer" | "staff";
  next: "sign_in" | "staff_sign_in";
  requiresTwoFactorEnrolment: boolean;
}
/** components/schemas/InvitationAcceptResult (TEAM-06). */
export interface InvitationAcceptResult {
  membership: { companyKind: "supplier" | "buyer"; companyId: string; role: string } | null;
  staffRoles: string[];
  workspace: Workspace;
}

// ---- Products (PRD-*, HS-06, CAT-02) ---------------------------------------------------------------------------

export type ProductStatus =
  | "draft"
  | "pending_review"
  | "approved"
  | "rejected"
  | "changes_requested"
  | "archived";
export type ProductAction =
  | "edit"
  | "submit"
  | "archive"
  | "unarchive"
  | "delete"
  | "duplicate"
  | "appeal";
export interface MoneyValue {
  amountMinor: number;
  currency: "USD" | "BDT";
}

/** One row of PRD-01. */
export interface ProductListItem {
  id: string;
  name: string;
  sku: string | null;
  status: ProductStatus;
  category: { id: string; name: string };
  thumbnailUrl: string | null;
  priceMin: MoneyValue | null;
  priceMax: MoneyValue | null;
  moq: number | null;
  unit: string | null;
  hasPendingRevision: boolean;
  rejectionReason: string | null;
  views30d: number;
  inquiries30d: number;
  updatedAt: string;
}
export type ProductCounts = Record<ProductStatus | "all", number>;
export interface ProductList {
  items: ProductListItem[];
  nextCursor: string | null;
  counts: ProductCounts;
}

/** The editable fields (components/schemas/ProductFields) as the API returns them. */
export interface ProductFieldsValue {
  name: string;
  description: string | null;
  keywords: string[];
  hsCode: string | null;
  images: { uploadId: string; url: string; alt: string | null; position: number }[];
  videoUrl: string | null;
  documents: { uploadId: string; title: string; kind: ProductDocumentKind; contentUrl: string }[];
  attributes: Record<string, unknown>;
  customSpecs: { name: string; value: string }[];
  materials: string | null;
  certifications: string[];
  currency: "USD" | "BDT";
  priceType: "fixed" | "range" | "tiered" | null;
  priceMin: MoneyValue | null;
  priceMax: MoneyValue | null;
  priceTiers: { minQty: number; unitPrice: MoneyValue }[];
  moq: number | null;
  unit: string | null;
  availableQty: number | null;
  monthlyCapacity: number | null;
  leadTimeDays: number | null;
  leadTimeTiers: { minQty: number; days: number }[];
  packaging: string | null;
  exportMarkets: string[];
  portOfLoading: string | null;
  incoterms: string[];
  samplePolicy: string | null;
}
export type ProductDocumentKind = "spec_sheet" | "test_report" | "certificate" | "other";

export interface ModerationOutcome {
  decision: "approved" | "rejected" | "changes_requested";
  reasonCode: string | null;
  note: string | null;
  fieldComments?: Record<string, string>;
  decidedAt: string;
}

/** components/schemas/Product (PRD-03). */
export interface Product extends ProductFieldsValue {
  id: string;
  version: number;
  slug: string;
  status: ProductStatus;
  supplierId: string;
  sku: string | null;
  category: { id: string; name: string; path: string[] };
  featured: boolean;
  publishedAt: string | null;
  /** The working revision of a live product (BR-PRD-03); `snapshot` holds the edited fields. */
  pendingRevision: {
    id: string;
    status: "draft" | "pending_review" | "rejected" | "changes_requested";
    submittedAt: string | null;
    snapshot: Record<string, unknown>;
  } | null;
  moderation: ModerationOutcome | null;
  stats: { views30d: number; inquiries30d: number };
  allowedActions: ProductAction[];
  createdAt: string;
  updatedAt: string;
}

export interface ProductHistoryItem {
  at: string;
  type: string;
  actor: { id: string | null; name: string; kind: "user" | "staff" | "system"; role: string | null };
  reasonCode: string | null;
  note: string | null;
  fieldComments: Record<string, string> | null;
}

export interface CategoryAttribute {
  id?: string;
  key: string;
  name: string;
  type: "text" | "number" | "select" | "multiselect" | "unit";
  options?: string[];
  unit?: string | null;
  required: boolean;
}
/** components/schemas/CategoryDetail (CAT-02). */
export interface CategoryDetail {
  id: string;
  slug: string;
  name: string;
  hsHint: string | null;
  path: { id: string; slug: string; name: string }[];
  attributes: CategoryAttribute[];
  children: { id: string; slug: string; name: string }[];
}

export interface HsCode {
  id: string;
  code: string;
  description: string;
}

/** One row of a ProductImport report: `row` is 1-based, 0 for the whole file; `product` is the row's name, if any. */
export interface ProductImportIssue {
  row: number;
  product?: string | null;
  field?: string;
  message: string;
}

/** components/schemas/ProductImport (PRD-12..14). */
export interface ProductImport {
  id: string;
  status: "validating" | "ready" | "committed" | "failed";
  rowsTotal: number;
  rowsValid: number;
  rowsInvalid: number;
  errors: ProductImportIssue[];
  /** Non-blocking notes (for example an ignored unknown column); the rows still import. */
  warnings?: ProductImportIssue[];
  createdProductIds: string[];
  createdAt: string;
}

/** components/schemas/ModerationAppeal (PRD-16). */
export interface ModerationAppeal {
  id: string;
  product: { id: string; name: string };
  status: string;
  message: string;
  originalReason: string | null;
  decisionNote: string | null;
  createdAt: string;
  decidedAt: string | null;
  decisionDueAt?: string | null;
}

/** PRD-02 / PRD-04 request body (money as JSON numbers in minor units). */
export type ProductBody = Partial<{
  name: string;
  categoryId: string;
  description: string;
  keywords: string[];
  hsCode: string;
  images: { uploadId: string; alt?: string }[];
  videoUrl: string;
  documents: { uploadId: string; title: string; kind: ProductDocumentKind }[];
  attributes: Record<string, string | number | boolean | (string | number)[]>;
  customSpecs: { name: string; value: string }[];
  materials: string;
  certifications: string[];
  currency: "USD" | "BDT";
  priceType: "fixed" | "range" | "tiered";
  priceMin: MoneyValue;
  priceMax: MoneyValue;
  priceTiers: { minQty: number; unitPrice: MoneyValue }[];
  moq: number;
  unit: string;
  availableQty: number;
  monthlyCapacity: number;
  leadTimeDays: number;
  leadTimeTiers: { minQty: number; days: number }[];
  packaging: string;
  exportMarkets: string[];
  portOfLoading: string;
  incoterms: string[];
  samplePolicy: string;
}>;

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
export const inviteMember = (body: { email: string; role: InviteRoleValue }) =>
  request<TeamInvitation>("/api/v1/supplier/team/invitations", { body, idempotent: true });
const enc = encodeURIComponent;
/** TEAM-03 */
export const changeMemberRole = (membershipId: string, role: SupplierRoleValue) =>
  request<TeamMember>(`/api/v1/supplier/team/members/${enc(membershipId)}`, {
    method: "PATCH",
    body: { role },
  });
/** TEAM-04 */
export const removeMember = (membershipId: string) =>
  request<null>(`/api/v1/supplier/team/members/${enc(membershipId)}`, { method: "DELETE" });
/** TEAM-05 */
export const revokeInvitation = (invitationId: string) =>
  request<null>(`/api/v1/supplier/team/invitations/${enc(invitationId)}`, { method: "DELETE" });
/** TEAM-07 */
export const resendInvitation = (invitationId: string) =>
  request<TeamInvitation>(`/api/v1/supplier/team/invitations/${enc(invitationId)}/resend`, {
    body: {},
  });

/** TEAM-08 (public; the token travels in the body). */
export const lookupInvitation = (token: string) =>
  request<InvitationPreview>("/api/v1/invitations/lookup", { body: { token } });
/** TEAM-09 (public; creates the account and accepts). */
export const registerFromInvitation = (body: {
  token: string;
  name: string;
  password: string;
  phone?: string;
  acceptTerms: true;
}) => request<InvitationRegisterResult>("/api/v1/invitations/register", { body });
/** TEAM-06 (signed in as the invited email). */
export const acceptInvitation = (token: string) =>
  request<InvitationAcceptResult>("/api/v1/invitations/accept", { body: { token } });

/** PRD-01 */
export function listProducts(q: {
  status?: ProductStatus;
  categoryId?: string;
  certification?: string;
  q?: string;
  sort?: "updated_desc" | "created_desc" | "name_asc";
  cursor?: string;
  limit?: number;
}) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== "") sp.set(k, String(v));
  const qs = sp.toString();
  return request<ProductList>(`/api/v1/supplier/products${qs ? `?${qs}` : ""}`);
}
/** PRD-02 */
export const createProduct = (body: ProductBody) =>
  request<Product>("/api/v1/supplier/products", { body, idempotent: true });
/** PRD-03 */
export const getProduct = (id: string) =>
  request<Product>(`/api/v1/supplier/products/${enc(id)}`);
/** PRD-04 (ADR-005: the version read is sent back; 409 stale_version on a concurrent change) */
export const updateProduct = (id: string, body: ProductBody & { version: number }) =>
  request<Product>(`/api/v1/supplier/products/${enc(id)}`, { method: "PATCH", body });
/** PRD-05 */
export const submitProduct = (id: string) =>
  request<Product>(`/api/v1/supplier/products/${enc(id)}/submit`, { body: {} });
/** PRD-06 */
export const archiveProduct = (id: string) =>
  request<Product>(`/api/v1/supplier/products/${enc(id)}/archive`, { body: {} });
/** PRD-07 */
export const unarchiveProduct = (id: string) =>
  request<Product>(`/api/v1/supplier/products/${enc(id)}/unarchive`, { body: {} });
/** PRD-08 */
export const deleteProduct = (id: string) =>
  request<null>(`/api/v1/supplier/products/${enc(id)}`, { method: "DELETE" });
/** PRD-09 */
export const duplicateProduct = (id: string) =>
  request<Product>(`/api/v1/supplier/products/${enc(id)}/duplicate`, { body: {}, idempotent: true });
/** PRD-10 */
export const getProductHistory = (id: string) =>
  request<{ items: ProductHistoryItem[]; nextCursor: string | null }>(
    `/api/v1/supplier/products/${enc(id)}/history?limit=50`,
  );
/** PRD-11 */
export const bulkProducts = (action: "archive" | "submit", productIds: string[]) =>
  request<{ results: { id: string; ok: boolean; error: { code: string; message: string } | null }[] }>(
    "/api/v1/supplier/products/bulk",
    { body: { action, productIds } },
  );
/** PRD-12 (FF_PRODUCT_CSV_IMPORT) */
export const createProductImport = (body: { uploadId: string; categoryId: string }) =>
  request<ProductImport>("/api/v1/supplier/product-imports", { body, idempotent: true });
/** PRD-14 */
export const commitProductImport = (importId: string) =>
  request<ProductImport>(`/api/v1/supplier/product-imports/${enc(importId)}/commit`, { body: {} });
/** PRD-15: CSV template URL for a category (a plain download link). */
export const importTemplateUrl = (categoryId: string) =>
  `/api/v1/supplier/product-import-template?categoryId=${enc(categoryId)}`;
/** PRD-16 (FF_MODERATION_APPEALS) */
export const createAppeal = (id: string, body: { message: string; uploadIds?: string[] }) =>
  request<ModerationAppeal>(`/api/v1/supplier/products/${enc(id)}/appeals`, {
    body,
    idempotent: true,
  });
/** HS-06 (FF_HS_CODE_MAPPING) */
export function searchHsCodes(q: { q?: string; categoryId?: string }) {
  const sp = new URLSearchParams({ limit: "8" });
  if (q.q) sp.set("q", q.q);
  if (q.categoryId) sp.set("categoryId", q.categoryId);
  return request<{ items: HsCode[] }>(`/api/v1/hs-codes?${sp.toString()}`);
}
/** CAT-01 with sub-categories (product forms). */
export const getCategoryTree = () =>
  request<{ items: CategoryNode[] }>("/api/v1/categories?depth=3");
/** CAT-02 */
export const getCategory = (id: string) => request<CategoryDetail>(`/api/v1/categories/${enc(id)}`);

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
