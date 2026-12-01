"use client";
// Typed browser client for the buyer settings (WF-029), requester ticket (WF-030), saved (WF-012, WF-013) and recently
// viewed screens. Mirrors the documented contract in docs/api/openapi.yaml (x-api-id ME-01, ME-03, NPREF-01/02,
// BUY-01..06, BTEAM-01..06, AUTH-09/10, AUTH-12..15, RTKT-01..04, UPL-01/02, SAVE-01..07, RECV-01); request bodies use the same Zod-inferred types as the server (@tenzen/shared).
// Same-origin, cookie session. Never throws: callers render loading / error / conflict / permission / session-expired
// states from the result. The failure shape, copy and upload helper are the shared portal ones (supplier/api.ts).
import type {
  AddressCreateInput,
  AddressUpdateInput,
  BuyerCompanyUpdateInput,
  ContactRequestCreateInput,
  MeUpdateInput,
  MyTicketCreateInput,
  MyTicketReplyInput,
  NotificationPreferencesUpdateInput,
  SAVED_ITEM_SORTS,
  SavedSearchUpdateInput,
  SearchQueryInput,
} from "@tenzen/shared";
import type { ProductCardDto, SupplierCardDto } from "@/components/discovery/catalog-view";
import { SESSION_EXPIRED_EVENT } from "@/components/shell/client-api";
import type { ApiFailure, ApiResult, FieldIssue } from "@/components/supplier/api";

export type { ApiFailure, ApiResult, FieldIssue };
export { describeFailure, issuesByPath, uploadFile, UploadError } from "@/components/supplier/api";

type Json = Record<string, unknown>;

async function request<T>(
  path: string,
  init: { method?: string; body?: unknown; idempotent?: boolean } = {},
): Promise<ApiResult<T>> {
  // Better Auth answers a wrong password or code with 401 too, which is not an ended session.
  const authPath = path.startsWith("/api/auth/");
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
  let json: Json | Json[] | null = null;
  try {
    const text = await res.text();
    json = text ? (JSON.parse(text) as Json) : null;
  } catch {
    json = null;
  }
  if (res.ok) return { ok: true, data: (json ?? null) as T };
  const obj = (json && !Array.isArray(json) ? json : {}) as Json;
  // /api/v1 errors are `{ error: { code, message, requestId, details } }`; Better Auth (/api/auth) answers
  // `{ code, message }` (BetterAuthError), with Tenzen's `issues` on VALIDATION_ERROR.
  const err = (obj.error ?? null) as {
    code?: string;
    message?: string;
    requestId?: string;
    details?: Json;
  } | null;
  const details = err?.details ?? {};
  const rawIssues = Array.isArray(details.issues)
    ? details.issues
    : Array.isArray(obj.issues)
      ? obj.issues
      : [];
  const reason =
    typeof details.reason === "string"
      ? details.reason
      : !err && typeof obj.code === "string"
        ? obj.code
        : null;
  if (res.status === 401 && !authPath && typeof window !== "undefined") {
    window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
  }
  return {
    ok: false,
    status: res.status,
    code: err?.code ?? (typeof obj.code === "string" ? obj.code : null),
    reason,
    message: err?.message ?? (typeof obj.message === "string" ? obj.message : null),
    issues: rawIssues as FieldIssue[],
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

const enc = encodeURIComponent;

// ---- Response types (OpenAPI components) ----------------------------------------------------------------------

export type CurrencyCode = "USD" | "BDT";
export type UnitSystem = "metric" | "imperial";

/** components/schemas/MeUser */
export interface MeUser {
  id: string;
  email: string;
  name: string;
  phone?: string | null;
  avatarUrl?: string | null;
  emailVerified: boolean;
  status: string;
  locale: "en";
  currency: CurrencyCode;
  timezone: string;
  twoFactorEnabled: boolean;
  units?: UnitSystem;
  createdAt: string;
}
/** components/schemas/Me (the fields these screens read). */
export interface MeContext {
  user: MeUser;
  memberships: {
    companyKind: "buyer" | "supplier";
    companyId: string;
    role: string;
    companyName?: string;
  }[];
  features: Record<string, boolean>;
}

/** components/schemas/MySession (AUTH-13, token stripped). */
export interface MySession {
  id: string;
  createdAt: string;
  updatedAt?: string;
  expiresAt: string;
  ipAddress?: string | null;
  userAgent?: string | null;
  current: boolean;
}

export type NotificationAudience = "buyer" | "supplier" | "staff";
/** components/schemas/NotificationPreferenceRow */
export interface NotificationPreferenceRow {
  event: NotificationPreferencesUpdateInput["items"][number]["event"];
  audience: NotificationAudience;
  inApp: boolean;
  email: boolean;
}
export interface NotificationPreferences {
  items: NotificationPreferenceRow[];
}

/** components/schemas/BuyerCompanyDetail */
export interface BuyerCompany {
  id: string;
  name: string;
  businessType: NonNullable<BuyerCompanyUpdateInput["businessType"]>;
  industry: string | null;
  website: string | null;
  size: string | null;
  country: string;
  region: string | null;
  city: string;
  address: string | null;
  contactName: string;
  contactJobTitle: string | null;
  contactPhone: string;
  contactEmail: string;
  annualVolumeRange: string | null;
  sourcingCategoryIds: string[];
  targetMarkets: string[];
  version: number;
  canEdit: boolean;
  createdAt: string;
  updatedAt?: string;
}

export type AddressType = "ship_to" | "bill_to";
/** components/schemas/Address */
export interface Address {
  id: string;
  version: number;
  type: AddressType;
  label: string;
  contactName: string | null;
  contactPhone: string | null;
  line1: string;
  line2: string | null;
  city: string;
  region: string | null;
  postcode: string | null;
  country: string;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}
export interface AddressPage {
  items: Address[];
  nextCursor: string | null;
}

export type BuyerRole = "owner" | "manager" | "viewer";
/** components/schemas/TeamMember */
export interface BuyerTeamMember {
  membershipId: string;
  userId: string;
  name: string;
  email: string;
  role: BuyerRole;
  joinedAt: string;
  lastActiveAt?: string | null;
}
/** components/schemas/Invitation */
export interface BuyerInvitation {
  id: string;
  email: string;
  kind: "buyer" | "supplier" | "staff";
  role: BuyerRole | null;
  status: "pending" | "accepted" | "revoked" | "expired";
  invitedBy?: { id: string; name: string };
  expiresAt: string;
  createdAt: string;
}
/** components/schemas/BuyerTeam */
export interface BuyerTeam {
  members: BuyerTeamMember[];
  invitations: BuyerInvitation[];
  canManage: boolean;
}

export type TicketStatus = "open" | "assigned" | "pending" | "resolved" | "closed";
export type TicketCategory = MyTicketCreateInput["category"];
/** components/schemas/MyTicketSummary */
export interface MyTicketSummary {
  id: string;
  subject: string;
  category: TicketCategory;
  status: TicketStatus;
  workspace: "buyer" | "supplier" | null;
  relatedOrderId?: string | null;
  lastMessageAt?: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface MyTicketPage {
  items: MyTicketSummary[];
  nextCursor: string | null;
}
/** components/schemas/TicketAttachment */
export interface TicketAttachment {
  uploadId: string;
  fileName: string;
  sizeBytes?: number | null;
  contentUrl: string;
}
/** components/schemas/TicketMessagePublic */
export interface TicketMessage {
  id: string;
  body: string;
  author: { kind: "requester" | "agent" | "system"; name: string };
  attachments: TicketAttachment[];
  createdAt: string;
}
/** components/schemas/MyTicket */
export interface MyTicket extends MyTicketSummary {
  description: string | null;
  messages: TicketMessage[];
  canReply: boolean;
  linkedTicketId?: string | null;
  resolvedAt?: string | null;
  closedAt?: string | null;
}
export interface MyTicketReplyResult {
  message: TicketMessage;
  ticket: MyTicket;
}

/** AUTH-09 response (components/schemas/TwoFactorEnableResponse). */
export interface TwoFactorEnableResponse {
  totpURI: string;
  backupCodes: string[];
}

// ---- Me, profile, region, notifications (ME-01, ME-03, NPREF-01/02) -------------------------------------------

export const getMe = () => request<MeContext>("/api/v1/me");
export const updateMe = (body: MeUpdateInput) =>
  request<MeUser>("/api/v1/me", { method: "PATCH", body, idempotent: true });
export const getNotificationPreferences = () =>
  request<NotificationPreferences>("/api/v1/me/notification-preferences");
export const updateNotificationPreferences = (body: NotificationPreferencesUpdateInput) =>
  request<NotificationPreferences>("/api/v1/me/notification-preferences", {
    method: "PUT",
    body,
    idempotent: true,
  });

// ---- Security (AUTH-09/10, AUTH-12..15; Better Auth through the Tenzen wrapper) -------------------------------

export const changePassword = (body: {
  currentPassword: string;
  newPassword: string;
  revokeOtherSessions: boolean;
}) => request<{ token: string | null }>("/api/auth/change-password", { body });
export const listSessions = () => request<MySession[]>("/api/auth/list-sessions");
export const revokeSession = (sessionId: string) =>
  request<{ status: boolean }>("/api/auth/revoke-session", { body: { sessionId } });
export const enableTwoFactor = (password: string) =>
  request<TwoFactorEnableResponse>("/api/auth/two-factor/enable", { body: { password } });
export const verifyTotp = (code: string) =>
  request<unknown>("/api/auth/two-factor/verify-totp", { body: { code } });
export const disableTwoFactor = (password: string) =>
  request<{ status: boolean }>("/api/auth/two-factor/disable", { body: { password } });

// ---- Buyer company and addresses (BUY-01..06) ------------------------------------------------------------------

export const getCompany = () => request<BuyerCompany>("/api/v1/buyer/company");
export const updateCompany = (body: BuyerCompanyUpdateInput) =>
  request<BuyerCompany>("/api/v1/buyer/company", { method: "PATCH", body, idempotent: true });
export const listAddresses = (cursor?: string) =>
  request<AddressPage>(
    `/api/v1/buyer/addresses?limit=100${cursor ? `&cursor=${enc(cursor)}` : ""}`,
  );
export const createAddress = (body: AddressCreateInput) =>
  request<Address>("/api/v1/buyer/addresses", { body, idempotent: true });
export const updateAddress = (id: string, body: AddressUpdateInput) =>
  request<Address>(`/api/v1/buyer/addresses/${enc(id)}`, { method: "PATCH", body });
export const deleteAddress = (id: string, version: number) =>
  request<null>(`/api/v1/buyer/addresses/${enc(id)}?version=${version}`, { method: "DELETE" });

// ---- Buyer team (BTEAM-01..06) ---------------------------------------------------------------------------------

export const getTeam = () => request<BuyerTeam>("/api/v1/buyer/team");
export const inviteMember = (body: { email: string; role: "manager" | "viewer" }) =>
  request<BuyerInvitation>("/api/v1/buyer/team/invitations", { body, idempotent: true });
export const changeMemberRole = (membershipId: string, role: BuyerRole) =>
  request<BuyerTeamMember>(`/api/v1/buyer/team/members/${enc(membershipId)}`, {
    method: "PATCH",
    body: { role },
  });
export const removeMember = (membershipId: string) =>
  request<null>(`/api/v1/buyer/team/members/${enc(membershipId)}`, { method: "DELETE" });
export const revokeInvitation = (invitationId: string) =>
  request<null>(`/api/v1/buyer/team/invitations/${enc(invitationId)}`, { method: "DELETE" });
export const resendInvitation = (invitationId: string) =>
  request<BuyerInvitation>(`/api/v1/buyer/team/invitations/${enc(invitationId)}/resend`, {
    body: {},
  });

// ---- Requester tickets (RTKT-01..04) ---------------------------------------------------------------------------

export function listMyTickets(q: {
  status?: TicketStatus[];
  cursor?: string | null;
  limit?: number;
}) {
  const p = new URLSearchParams({ workspace: "buyer", limit: String(q.limit ?? 20) });
  for (const s of q.status ?? []) p.append("status", s);
  if (q.cursor) p.set("cursor", q.cursor);
  return request<MyTicketPage>(`/api/v1/me/tickets?${p.toString()}`);
}
export const createMyTicket = (body: MyTicketCreateInput) =>
  request<MyTicket>("/api/v1/me/tickets", { body, idempotent: true });
export const getMyTicket = (id: string) => request<MyTicket>(`/api/v1/me/tickets/${enc(id)}`);
export const replyMyTicket = (id: string, body: MyTicketReplyInput) =>
  request<MyTicketReplyResult>(`/api/v1/me/tickets/${enc(id)}/messages`, {
    body,
    idempotent: true,
  });

/** CONT-01 Contact Us form (served only while FF_CONTACT_FORM_TICKETS is on; 404 otherwise). */
export const sendContactRequest = (body: ContactRequestCreateInput) =>
  request<{ received: true; ticketId: string | null }>("/api/v1/contact-requests", { body });

// ---- Saved items, saved searches, recently viewed (SAVE-01..07, RECV-01; WF-012, WF-013, /buyer/recent) ---------

export type SavedItemType = "product" | "supplier";
/** components/schemas/SavedItem: the card is the public catalog card (null if the item changed meanwhile). */
export interface SavedItem {
  id: string;
  itemType: SavedItemType;
  itemId: string;
  savedAt: string;
  product: ProductCardDto | null;
  supplier: SupplierCardDto | null;
}
export interface SavedItemPage {
  items: SavedItem[];
  nextCursor: string | null;
  /** Saved items of each type that pass BR-DISC-05 now. */
  counts: { products: number; suppliers: number };
}
export type SavedSearchKind = "search" | "filter_set";
/** components/schemas/SavedSearch */
export interface SavedSearch {
  id: string;
  name: string;
  kind: SavedSearchKind;
  query: SearchQueryInput;
  alertsEnabled: boolean;
  newMatchCount: number;
  lastRunAt: string | null;
  lastSeenAt: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface SavedSearchPage {
  items: SavedSearch[];
  nextCursor: string | null;
}
/** components/schemas/RecentView */
export interface RecentView {
  productId: string;
  viewedAt: string;
  product: ProductCardDto;
}
export interface RecentViewPage {
  items: RecentView[];
  nextCursor: string | null;
}

export type SavedItemSort = (typeof SAVED_ITEM_SORTS)[number];

export function listSavedItems(q: {
  itemType: SavedItemType;
  cursor?: string | null;
  limit?: number;
  currency?: string | null;
  /** SAVE-01 `sort` (products only; a cursor is valid only with the sort that issued it). */
  sort?: SavedItemSort;
}) {
  const p = new URLSearchParams({ itemType: q.itemType, limit: String(q.limit ?? 24) });
  if (q.sort && q.sort !== "recent") p.set("sort", q.sort);
  if (q.cursor) p.set("cursor", q.cursor);
  if (q.currency) p.set("currency", q.currency);
  return request<SavedItemPage>(`/api/v1/me/saved-items?${p.toString()}`);
}
export const saveItem = (itemType: SavedItemType, itemId: string) =>
  request<SavedItem>("/api/v1/me/saved-items", { body: { itemType, itemId } });
export const unsaveItem = (savedItemId: string) =>
  request<null>(`/api/v1/me/saved-items/${enc(savedItemId)}`, { method: "DELETE" });

export function listSavedSearches(q: {
  kind?: SavedSearchKind;
  cursor?: string | null;
  limit?: number;
}) {
  const p = new URLSearchParams({ limit: String(q.limit ?? 50) });
  if (q.kind) p.set("kind", q.kind);
  if (q.cursor) p.set("cursor", q.cursor);
  return request<SavedSearchPage>(`/api/v1/me/saved-searches?${p.toString()}`);
}
export const updateSavedSearch = (id: string, body: SavedSearchUpdateInput) =>
  request<SavedSearch>(`/api/v1/me/saved-searches/${enc(id)}`, { method: "PATCH", body });
export const deleteSavedSearch = (id: string) =>
  request<null>(`/api/v1/me/saved-searches/${enc(id)}`, { method: "DELETE" });

export function listRecentlyViewed(q: {
  cursor?: string | null;
  limit?: number;
  currency?: string | null;
}) {
  const p = new URLSearchParams({ limit: String(q.limit ?? 24) });
  if (q.cursor) p.set("cursor", q.cursor);
  if (q.currency) p.set("currency", q.currency);
  return request<RecentViewPage>(`/api/v1/me/recently-viewed?${p.toString()}`);
}
