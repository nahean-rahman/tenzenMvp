// Permission model (docs/ROLES_AND_PERMISSIONS.md). The data lives in permission-data.ts; this module answers
// "may this principal do X (to this resource)?". The server calls it on every endpoint; the UI may call it to
// hide or disable controls, but that is never the enforcement (BR-GEN-09, BR-GEN-10).
import { PERMISSION_DEFS, ROLE_PERMISSION_KEYS } from "./permission-data";

export { PERMISSION_DEFS, ROLE_PERMISSION_KEYS };

export const STAFF_ROLES = [
  "super_admin",
  "verification",
  "moderator",
  "operations",
  "finance",
  "disputes",
  "support",
] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export const BUYER_ROLES = ["owner", "manager", "viewer"] as const;
export type BuyerRole = (typeof BUYER_ROLES)[number];

export const SUPPLIER_ROLES = ["owner", "manager", "sales", "logistics", "finance", "viewer"] as const;
export type SupplierRole = (typeof SUPPLIER_ROLES)[number];

export type CompanyKind = "buyer" | "supplier";
export type MembershipRole = BuyerRole | SupplierRole;

export type PermissionDef = (typeof PERMISSION_DEFS)[number];
export type PermissionKey = PermissionDef["key"];
export type Ownership = PermissionDef["ownership"];
export type RoleCode = keyof typeof ROLE_PERMISSION_KEYS;

export const PERMISSION_KEYS: readonly PermissionKey[] = PERMISSION_DEFS.map((d) => d.key);

const DEF_BY_KEY = new Map<string, PermissionDef>(PERMISSION_DEFS.map((d) => [d.key, d]));
const KEYS_BY_ROLE = new Map<string, ReadonlySet<string>>(
  Object.entries(ROLE_PERMISSION_KEYS).map(([role, keys]) => [role, new Set<string>(keys)]),
);

/** Keys every signed-in user holds, even before onboarding ("any signed-in user" rows). */
export const SIGNED_IN_BASE_KEYS: readonly PermissionKey[] = [
  "public.catalog.view",
  "account.profile.manage",
  "account.security.manage",
  "account.notifications.manage",
  "account.workspace.switch",
];

/** Keys a guest holds. */
export const GUEST_KEYS: readonly PermissionKey[] = ["public.catalog.view"];

export function isPermissionKey(value: string): value is PermissionKey {
  return DEF_BY_KEY.has(value);
}

export function permissionDef(key: PermissionKey): PermissionDef {
  const def = DEF_BY_KEY.get(key);
  if (!def) throw new Error(`unknown permission key: ${key}`);
  return def;
}

/** Keys granted to one role code such as `staff.finance` or `buyer.viewer`. */
export function keysForRole(role: RoleCode): ReadonlySet<string> {
  return KEYS_BY_ROLE.get(role) ?? new Set();
}

export function roleGrants(role: RoleCode, key: PermissionKey): boolean {
  return keysForRole(role).has(key);
}

export interface PrincipalMembership {
  /** Membership uuid. */
  id?: string;
  companyKind: CompanyKind;
  /** Company uuid (buyer_companies.id or supplier_companies.id). */
  companyId: string;
  role: MembershipRole;
}

/** The authenticated caller as seen by authorization checks. */
export interface Principal {
  userId: string;
  staffRoles: readonly StaffRole[];
  memberships: readonly PrincipalMembership[];
  /** Staff only: TOTP passed in this session and not idle (STAFF_GLOBAL). Ignored for non-staff. */
  twoFactorVerified: boolean;
  /**
   * Read-only "view as" overlay (IMP-01, BR-IMP-02): the principal is the impersonated user, but only `*.view`
   * keys (and the public catalogue) are granted; every write is also refused by the /api/v1 wrapper.
   */
  impersonation?: { readOnly: true } | null;
  /**
   * BR-ADM-04 / ADR-011 item 11 (CTO D12): keys granted by the staff user's custom roles (`custom_roles`, loaded by
   * session.ts). Honoured only for a staff principal (one that already holds a system staff role, so 2FA and the
   * 30-minute idle limit apply) and only for keys in CUSTOM_ROLE_ASSIGNABLE_KEYS; never during impersonation.
   */
  customPermissions?: readonly PermissionKey[];
}

/** The resource being acted on, for ownership rules. Unset fields are "not applicable". */
export interface PermissionResource {
  /** SELF rules: user_id / requester_user_id / notification.user_id. */
  userId?: string | null;
  /** OWN_BUYER: the buyer company that owns the resource (resolved through the parent for children). */
  buyerCompanyId?: string | null;
  /** OWN_SUPPLIER: the supplier company that owns the resource. */
  supplierCompanyId?: string | null;
  /** Scoped staff keys (`Y*`): the ticket category of a ticket. */
  ticketCategory?: string | null;
  /** Scoped staff keys (`Y*`): the audit entity type (and document purpose) of an audit row. */
  auditEntityType?: string | null;
  /** RFQ_VISIBLE / RFQ_QUOTABLE input. */
  rfq?: RfqVisibilityInput;
  /** The supplier asking about the RFQ (for RFQ rules). */
  supplier?: RfqSupplierInput;
}

/**
 * Non-`.view` keys that are also the READ key of their area, because the spec defines no separate view key for it:
 * - `account.profile.manage`: ME-01, the overlay must read the viewed user's /me.
 * - `buyer.disputes.manage`: DSP-03/04 (and UPL-05 `dispute_evidence` buyer files) read with it; buyer viewers hold no
 *   dispute key (BR-DSP-03), so Support viewing as a buyer Owner / Manager must read their disputes through it, as the
 *   supplier side does through `supplier.disputes.view` (T5-13).
 * - `account.notifications.manage`: NTF-01 list, NTF-02 unread count and NPREF-01 read, plus the notification settings
 *   page (CTO D13: view-as is a read-only view of what the target sees). NTF-03/04 and NPREF-02 stay refused.
 * - `support.tickets.own`: RTKT-01 list and RTKT-03 detail of the target's own tickets (CTO D13). RTKT-02 create and
 *   RTKT-04 reply stay refused.
 * Writes stay refused during the overlay by the other two layers (ADR-011 item 10): `route()` refuses every mutating
 * method (403 `impersonation_read_only`, audited as `impersonation.write_refused`) and every state service calls
 * `assertWriteAllowed` first; `disputeWriteSide` answers null for an overlay.
 */
export const IMPERSONATION_READ_KEYS: readonly PermissionKey[] = [
  "account.profile.manage",
  "buyer.disputes.manage",
  "account.notifications.manage",
  "support.tickets.own",
];

/** Keys an impersonation overlay may use (BR-IMP-02, IMP-01 "every read uses the target's `*.view` keys only"). */
export function isReadOnlyKey(key: PermissionKey): boolean {
  return key.endsWith(".view") || key === "public.catalog.view" || IMPERSONATION_READ_KEYS.includes(key);
}

export function isStaff(p: Pick<Principal, "staffRoles"> | null | undefined): boolean {
  return !!p && p.staffRoles.length > 0;
}

/**
 * The ticket-category key the support scope compares: "Product listing" / "product-listing" / "product_listing" all
 * compare equal. The server's SQL list scope (`ticketScopeKeySql`, apps/web ticket-state/category-sql.ts) is the same
 * expression, so a scoped staff member lists exactly the tickets `can()` lets them open (WF-078).
 */
export const ticketScopeKey = (v: string | null | undefined): string => (v ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
const norm = ticketScopeKey;

/**
 * `admin.audit.view` own-area entity types (spec 12 `Y*`, scope §7; contract AUD-01/02 "Own-area rule"). Every other
 * staff role holding the key sees every entity type. AUD-01/02 (`audit-search.ts`) filter with this list (T5-13).
 */
export const AUDIT_AREA_ENTITY_TYPES: Readonly<
  Record<"verification" | "moderator", readonly string[]>
> = {
  verification: ["VerificationCase", "Document", "SupplierCompany", "FlagRule", "FlagHit"],
  moderator: ["Product", "ProductRevision", "ModerationAppeal", "Category", "CategoryAttribute"],
};

/** Scope for staff roles that hold a key only within an area (`Y*` cells). */
const SCOPED_STAFF: Record<string, Partial<Record<StaffRole, (r: PermissionResource) => boolean>>> = {
  "support.tickets.view": {
    verification: (r) => norm(r.ticketCategory) === "verification",
    moderator: (r) => norm(r.ticketCategory) === "product_listing",
  },
  "support.tickets.work": {
    verification: (r) => norm(r.ticketCategory) === "verification",
    moderator: (r) => norm(r.ticketCategory) === "product_listing",
  },
  "admin.audit.view": {
    verification: (r) => AUDIT_AREA_ENTITY_TYPES.verification.includes(r.auditEntityType ?? ""),
    moderator: (r) => AUDIT_AREA_ENTITY_TYPES.moderator.includes(r.auditEntityType ?? ""),
  },
};

/**
 * BR-ADM-04 / ADR-011 item 11 (CTO D12): the keys a custom role may grant. Staff-workspace keys only (`ownership:
 * staff`), never `admin.users.impersonate` (CLAUDE.md limits impersonation to Super Admin and Support) and never the
 * console access keys (a custom role adds rights to a staff member; it never opens a console the system roles keep
 * closed). ROLE-02/03 refuse anything else with 422 `permission_not_assignable`.
 * T5-28 (M5 security S3): nor the keys that grant or reset access, which would let a custom role escalate itself to
 * Super Admin or to impersonation: staff management (system roles, invitations), the role editor, the security settings
 * and resetting another user's access (password / 2FA). These stay with the system roles that hold them.
 */
export const CUSTOM_ROLE_REFUSED_KEYS: readonly PermissionKey[] = [
  "admin.users.impersonate",
  "console.admin.access",
  "console.support.access",
  "admin.staff.manage",
  "admin.settings.roles",
  "admin.settings.security",
  "admin.users.reset_access",
];
export const CUSTOM_ROLE_ASSIGNABLE_KEYS: readonly PermissionKey[] = PERMISSION_DEFS.filter(
  (d) => d.ownership === "staff" && !CUSTOM_ROLE_REFUSED_KEYS.includes(d.key),
).map((d) => d.key);

export function isCustomRoleAssignableKey(key: string): key is PermissionKey {
  return (CUSTOM_ROLE_ASSIGNABLE_KEYS as readonly string[]).includes(key);
}

/** A custom-role grant of `key` (no area scope: the role holds the key across the console). */
function customGrants(p: Principal, key: PermissionKey): boolean {
  return !!p.customPermissions?.includes(key) && isCustomRoleAssignableKey(key);
}

function staffMayUse(p: Principal, key: PermissionKey, resource?: PermissionResource): boolean {
  if (!p.twoFactorVerified) return false; // STAFF_GLOBAL: 2FA verified in this session
  if (customGrants(p, key)) return true;
  for (const role of p.staffRoles) {
    if (!roleGrants(`staff.${role}` as RoleCode, key)) continue;
    const scope = SCOPED_STAFF[key]?.[role];
    // A scoped grant without a resource answers "may the role use this area at all" (list screens filter).
    if (!scope || !resource || scope(resource)) return true;
  }
  return false;
}

function membershipGrants(m: PrincipalMembership, key: PermissionKey): boolean {
  return roleGrants(`${m.companyKind}.${m.role}` as RoleCode, key);
}

/**
 * Role check plus ownership check.
 * - Without a resource: "does any role of the caller hold the key?" (collection-level 403 check).
 * - With a resource: the key must be held through a role whose ownership rule matches the resource
 *   (OWN_BUYER/OWN_SUPPLIER company, SELF user id, RFQ_VISIBLE, staff area scope).
 */
export function can(
  principal: Principal | null | undefined,
  key: PermissionKey,
  resource?: PermissionResource,
): boolean {
  const def = permissionDef(key);
  if (!principal) return GUEST_KEYS.includes(key);
  if (principal.impersonation && !isReadOnlyKey(key)) return false;

  switch (def.ownership) {
    case "none":
      return true;
    case "self": {
      const holds =
        SIGNED_IN_BASE_KEYS.includes(key) ||
        principal.memberships.some((m) => membershipGrants(m, key)) ||
        (isStaff(principal) && staffMayUse(principal, key));
      if (!holds) return false;
      return !resource || resource.userId === undefined || resource.userId === principal.userId;
    }
    case "buyer":
    case "supplier": {
      const kind: CompanyKind = def.ownership;
      return principal.memberships.some((m) => {
        if (m.companyKind !== kind || !membershipGrants(m, key)) return false;
        if (!resource) return true;
        const owner = kind === "buyer" ? resource.buyerCompanyId : resource.supplierCompanyId;
        return owner === m.companyId;
      });
    }
    case "rfq_visible": {
      return principal.memberships.some((m) => {
        if (m.companyKind !== "supplier" || !membershipGrants(m, key)) return false;
        if (!resource) return true;
        if (!resource.rfq || !resource.supplier || resource.supplier.id !== m.companyId) return false;
        return isRfqVisible(resource.rfq, resource.supplier);
      });
    }
    case "staff":
      return isStaff(principal) && staffMayUse(principal, key, resource);
    default:
      return false;
  }
}

/** Every key the principal holds (ignoring resources). Useful for UI hints and ME-01 debugging. */
export function effectiveKeys(principal: Principal | null | undefined): Set<PermissionKey> {
  const out = new Set<PermissionKey>();
  for (const key of PERMISSION_KEYS) if (can(principal, key)) out.add(key);
  return out;
}

// ---- ownership helpers ------------------------------------------------------------------------------------

/** SELF: the resource belongs to the caller. */
export function ownsSelf(p: Principal, resourceUserId: string | null | undefined): boolean {
  return !!resourceUserId && resourceUserId === p.userId;
}

/** OWN_BUYER: the caller holds an active buyer membership of this company. */
export function ownsBuyerCompany(p: Principal, buyerCompanyId: string | null | undefined): boolean {
  return (
    !!buyerCompanyId &&
    p.memberships.some((m) => m.companyKind === "buyer" && m.companyId === buyerCompanyId)
  );
}

/** OWN_SUPPLIER: the caller holds an active supplier membership of this company. */
export function ownsSupplierCompany(
  p: Principal,
  supplierCompanyId: string | null | undefined,
): boolean {
  return (
    !!supplierCompanyId &&
    p.memberships.some((m) => m.companyKind === "supplier" && m.companyId === supplierCompanyId)
  );
}

export function membershipFor(p: Principal, kind: CompanyKind): PrincipalMembership | undefined {
  return p.memberships.find((m) => m.companyKind === kind);
}

const LEVEL_RANK = { unverified: 0, verified: 1, verified_exporter: 2, audited: 3 } as const;
export type VerificationLevel = keyof typeof LEVEL_RANK;

export interface RfqVisibilityInput {
  status: string;
  visibility: "all_verified" | "exporters_only" | "invited";
  invitedSupplierIds?: readonly string[];
  /** Supplier ids that already quoted on this RFQ (any status). */
  quotedSupplierIds?: readonly string[];
  deadline?: Date | string | null;
}

export interface RfqSupplierInput {
  id: string;
  status: "pending" | "active" | "suspended";
  verificationLevel: VerificationLevel;
  /**
   * B-81 (approved D-31): the company finished registration (`onboarding_completed_at` set). A `pending` company that
   * has sees `all_verified` RFQs read-only (never quotable: RFQ_QUOTABLE needs `active`).
   */
  onboarded?: boolean;
}

/** `all_verified` audience (RFQ_VISIBLE): an active company, or a pending one that finished registration (B-81). */
export function seesAllVerifiedRfqs(supplier: Pick<RfqSupplierInput, "status" | "onboarded">): boolean {
  return supplier.status === "active" || (supplier.status === "pending" && supplier.onboarded === true);
}

const RFQ_OPEN = ["published", "quotes_received", "shortlisted"];

/** RFQ_VISIBLE (ROLES_AND_PERMISSIONS "Ownership rules"). */
export function isRfqVisible(rfq: RfqVisibilityInput, supplier: RfqSupplierInput): boolean {
  const alreadyQuoted = rfq.quotedSupplierIds?.includes(supplier.id) ?? false;
  if (!RFQ_OPEN.includes(rfq.status) && !alreadyQuoted) return false;
  switch (rfq.visibility) {
    case "all_verified":
      return seesAllVerifiedRfqs(supplier);
    case "exporters_only":
      return LEVEL_RANK[supplier.verificationLevel] >= LEVEL_RANK.verified_exporter;
    case "invited":
      return rfq.invitedSupplierIds?.includes(supplier.id) ?? false;
    default:
      return false;
  }
}

/** RFQ_QUOTABLE: visible, open, before the deadline, supplier active and verified enough (BR-VER-13). */
export function isRfqQuotable(
  rfq: RfqVisibilityInput,
  supplier: RfqSupplierInput,
  now: Date,
): boolean {
  if (!isRfqVisible(rfq, supplier)) return false;
  if (!RFQ_OPEN.includes(rfq.status)) return false;
  if (!rfq.deadline || new Date(rfq.deadline).getTime() <= now.getTime()) return false;
  if (supplier.status !== "active") return false;
  const min = rfq.visibility === "exporters_only" ? "verified_exporter" : "verified";
  return LEVEL_RANK[supplier.verificationLevel] >= LEVEL_RANK[min];
}
