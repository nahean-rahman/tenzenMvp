// Resolves the caller from the Better Auth session cookie and applies Tenzen session rules:
// - suspended / deactivated users have no session (BR-AUTH-13),
// - staff sessions end after 30 minutes without activity, sliding (BR-AUTH-02; injectable clock),
// - staff must have passed TOTP in this session before any staff capability (BR-AUTH-01).
import { writeAudit, type Prisma } from "@tenzen/db";
import {
  STAFF_IDLE_TIMEOUT_SECONDS,
  isCustomRoleAssignableKey,
  type PermissionKey,
  resolveActiveWorkspace,
  workspacesFor,
  type MembershipRole,
  type Principal,
  type StaffRole,
  type Workspace,
} from "@tenzen/shared";
import { marketplaceGates } from "@/components/shell/nav-config";
import { withRoleHomes, type ReleaseGates } from "@/lib/workspace-home";
import { getAuth } from "./auth";
import { now } from "./clock";
import { db } from "./db";
import { getFlags } from "./flags";

/** Activity is written at most this often (keeps reads cheap while the window slides). */
const ACTIVITY_WRITE_EVERY_MS = 15_000;

export interface MembershipInfo {
  id: string;
  companyKind: "buyer" | "supplier";
  /** Company uuid. */
  companyId: string;
  companyPublicId: string;
  companyName: string;
  role: MembershipRole;
  companyStatus: string | null;
  verificationLevel: string | null;
}

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
  status: "pending_email" | "active" | "suspended" | "deactivated";
  phone: string | null;
  image: string | null;
  locale: string;
  currency: string;
  timezone: string;
  twoFactorEnabled: boolean;
  signupAccountType: string | null;
  createdAt: Date;
}

export interface SessionInfo {
  id: string;
  token: string;
  expiresAt: Date;
  createdAt: Date;
  activeWorkspace: string | null;
  twoFactorVerified: boolean;
  lastActiveAt: Date | null;
}

/**
 * Account-model rules that are `proposed` and therefore switched by feature flags (default off, CLAUDE.md).
 * Resolved once per request so the pure guard (decideAccess) and the services read the same values.
 */
export interface SessionRules {
  /** FF_STAFF_NO_COMPANY (BR-ACC-05, B-29): staff accounts hold no buyer/supplier company. */
  staffNoCompany: boolean;
  /** FF_SUPPORT_NO_ADMIN_CONSOLE (BR-ACC-13, B-46): a support-only user does not hold the Admin console. */
  supportNoAdminConsole: boolean;
  /** D2 release switches (FF_RELEASE_M3/M4/M5_*): staff console homes skip pages behind an off switch (M3 D4). */
  releaseGates: ReleaseGates;
}

export async function sessionRules(): Promise<SessionRules> {
  const flags = await getFlags();
  return {
    staffNoCompany: flags.FF_STAFF_NO_COMPANY,
    supportNoAdminConsole: flags.FF_SUPPORT_NO_ADMIN_CONSOLE,
    releaseGates: marketplaceGates(flags),
  };
}

/**
 * Active read-only "view as" overlay (IMP-01, BR-IMP-02..05). While it is set, the context describes the TARGET user
 * (user, memberships, workspaces, principal with `impersonation`), and `staff` keeps the impersonating staff member's
 * own context for IMP-02/IMP-03, audit actor ids and rate limiting.
 */
export interface ImpersonationInfo {
  id: string;
  reason: string;
  startedAt: Date;
  expiresAt: Date;
  targetUserId: string;
  staff: SessionContext;
}

export interface SessionContext {
  /** Set only on an impersonation overlay (see ImpersonationInfo). */
  impersonation?: ImpersonationInfo | null;
  session: SessionInfo;
  user: SessionUser;
  staffRoles: StaffRole[];
  memberships: MembershipInfo[];
  isStaff: boolean;
  /** Staff: TOTP passed in this session. Always true for buyers/suppliers (2FA optional for them). */
  twoFactorSatisfied: boolean;
  principal: Principal;
  workspaces: Workspace[];
  activeWorkspace: Workspace | null;
  rules: SessionRules;
}

export type SessionResolution =
  | { ctx: SessionContext; reason?: undefined }
  | { ctx: null; reason?: "session_idle_timeout" | "account_suspended" };

const userSelect = {
  id: true,
  email: true,
  name: true,
  emailVerified: true,
  status: true,
  phone: true,
  image: true,
  locale: true,
  currency: true,
  timezone: true,
  twoFactorEnabled: true,
  signupAccountType: true,
  createdAt: true,
  deletedAt: true,
  staffRoles: { select: { role: true }, orderBy: { createdAt: "asc" } },
  // BR-ADM-04 / ADR-011 item 11 (CTO D12): custom roles add staff keys on top of the system staff roles.
  customRoles: { select: { customRole: { select: { permissions: { select: { permissionKey: true } } } } } },
  memberships: {
    select: {
      id: true,
      companyKind: true,
      role: true,
      buyerCompany: { select: { id: true, publicId: true, name: true, deletedAt: true } },
      supplierCompany: {
        select: {
          id: true,
          publicId: true,
          legalName: true,
          brandName: true,
          status: true,
          verificationLevel: true,
          deletedAt: true,
        },
      },
    },
  },
} satisfies Prisma.UserSelect;

type LoadedUser = Prisma.UserGetPayload<{ select: typeof userSelect }>;

function toMemberships(u: LoadedUser): MembershipInfo[] {
  const out: MembershipInfo[] = [];
  for (const m of u.memberships) {
    if (m.companyKind === "buyer" && m.buyerCompany && !m.buyerCompany.deletedAt) {
      out.push({
        id: m.id,
        companyKind: "buyer",
        companyId: m.buyerCompany.id,
        companyPublicId: m.buyerCompany.publicId,
        companyName: m.buyerCompany.name,
        role: m.role,
        companyStatus: "active",
        verificationLevel: null,
      });
    } else if (m.companyKind === "supplier" && m.supplierCompany && !m.supplierCompany.deletedAt) {
      out.push({
        id: m.id,
        companyKind: "supplier",
        companyId: m.supplierCompany.id,
        companyPublicId: m.supplierCompany.publicId,
        companyName: m.supplierCompany.brandName ?? m.supplierCompany.legalName,
        role: m.role,
        companyStatus: m.supplierCompany.status,
        verificationLevel: m.supplierCompany.verificationLevel,
      });
    }
  }
  return out.sort((a, b) => (a.companyKind === "buyer" ? -1 : b.companyKind === "buyer" ? 1 : 0));
}

/**
 * The union of the user's custom-role keys (ADR-011 item 11), limited to CUSTOM_ROLE_ASSIGNABLE_KEYS: a stored key that
 * is not assignable (e.g. `admin.users.impersonate`) never grants. Only staff users get them (the caller checks), so 2FA
 * and the 30-minute idle limit apply unchanged.
 */
function customRoleKeys(u: LoadedUser): PermissionKey[] {
  const keys = u.customRoles.flatMap((a) => a.customRole.permissions.map((p) => p.permissionKey));
  return [...new Set(keys)].filter(isCustomRoleAssignableKey);
}

/** Loads the Tenzen view of a user + session (no Better Auth calls). */
export async function buildSessionContext(
  userId: string,
  session: SessionInfo,
): Promise<SessionContext | null> {
  const u = await db().user.findUnique({ where: { id: userId }, select: userSelect });
  if (!u || u.deletedAt) return null;
  const staffRoles = u.staffRoles.map((s) => s.role);
  const memberships = toMemberships(u);
  const isStaff = staffRoles.length > 0;
  const twoFactorSatisfied = !isStaff || session.twoFactorVerified;
  const principal: Principal = {
    userId: u.id,
    staffRoles,
    memberships: memberships.map((m) => ({
      id: m.id,
      companyKind: m.companyKind,
      companyId: m.companyId,
      role: m.role,
    })),
    twoFactorVerified: session.twoFactorVerified,
    impersonation: null,
    customPermissions: isStaff ? customRoleKeys(u) : [],
  };
  const rules = await sessionRules();
  // T1-00: staff console homes are the first nav item the role can see (the same function the shell uses), so ME-01,
  // ME-02 and the /auth/continue redirect never send a role to a console dashboard it is denied.
  const workspaces = withRoleHomes(
    workspacesFor(
      {
        memberships: memberships.map((m) => ({
          companyKind: m.companyKind,
          companyPublicId: m.companyPublicId,
          companyName: m.companyName,
          role: m.role,
        })),
        staffRoles,
      },
      { supportNoAdminConsole: rules.supportNoAdminConsole },
    ),
    principal,
    rules.releaseGates,
  );
  return {
    session,
    user: {
      id: u.id,
      email: u.email,
      name: u.name,
      emailVerified: u.emailVerified,
      status: u.status,
      phone: u.phone,
      image: u.image,
      locale: u.locale,
      currency: u.currency,
      timezone: u.timezone,
      twoFactorEnabled: u.twoFactorEnabled,
      signupAccountType: u.signupAccountType,
      createdAt: u.createdAt,
    },
    staffRoles,
    memberships,
    isStaff,
    twoFactorSatisfied,
    principal,
    workspaces,
    activeWorkspace: resolveActiveWorkspace(session.activeWorkspace, workspaces),
    rules,
  };
}

/**
 * Staff only: seconds left before the 30-minute idle limit (BR-AUTH-02), from the server's own lastActiveAt and the
 * injectable clock. The server stays authoritative; clients use this to time the warning modal (spec 06 §1). Null for
 * buyers and suppliers (no idle timeout).
 */
export function idleRemainingSeconds(ctx: SessionContext, at: Date = now()): number | null {
  if (!ctx.isStaff) return null;
  const last = (ctx.session.lastActiveAt ?? ctx.session.createdAt).getTime();
  const left = STAFF_IDLE_TIMEOUT_SECONDS - Math.floor((at.getTime() - last) / 1000);
  return Math.max(0, Math.min(STAFF_IDLE_TIMEOUT_SECONDS, left));
}

/** Response header carrying idleRemainingSeconds on every authenticated /api/v1 response to a staff session. */
export const IDLE_REMAINING_HEADER = "X-Session-Idle-Remaining";

/**
 * Resolves the session from request headers (cookie). Deletes the session when a staff session has been idle
 * for more than 30 minutes or the user is suspended, and reports why.
 */
export async function resolveSession(headers: Headers): Promise<SessionResolution> {
  const cookie = headers.get("cookie") ?? "";
  if (!cookie.includes("session_token")) return { ctx: null };
  const auth = await getAuth();
  const found = await auth.api.getSession({ headers });
  if (!found) return { ctx: null };
  const s = found.session as typeof found.session & {
    activeWorkspace?: string | null;
    twoFactorVerified?: boolean | null;
    lastActiveAt?: Date | string | null;
  };
  const session: SessionInfo = {
    id: s.id,
    token: s.token,
    expiresAt: new Date(s.expiresAt),
    createdAt: new Date(s.createdAt),
    activeWorkspace: s.activeWorkspace ?? null,
    twoFactorVerified: s.twoFactorVerified === true,
    lastActiveAt: s.lastActiveAt ? new Date(s.lastActiveAt) : null,
  };
  const ctx = await buildSessionContext(found.user.id, session);
  if (!ctx) return { ctx: null };

  if (ctx.user.status === "suspended" || ctx.user.status === "deactivated") {
    await db().session.deleteMany({ where: { userId: ctx.user.id } });
    return { ctx: null, reason: "account_suspended" };
  }

  const t = now().getTime();
  const last = (session.lastActiveAt ?? session.createdAt).getTime();
  if (ctx.isStaff && t - last > STAFF_IDLE_TIMEOUT_SECONDS * 1000) {
    await db().session.deleteMany({ where: { id: session.id } });
    return { ctx: null, reason: "session_idle_timeout" };
  }
  if (t - last >= ACTIVITY_WRITE_EVERY_MS) {
    const at = new Date(t);
    await db().session.updateMany({ where: { id: session.id }, data: { lastActiveAt: at } });
    ctx.session.lastActiveAt = at;
  }
  if (ctx.isStaff && ctx.twoFactorSatisfied) {
    const overlay = await impersonationOverlay(ctx);
    if (overlay) return { ctx: overlay };
  }
  return { ctx };
}

/** BR-IMP-05 (proposed default B-37): a view-as session lasts 30 minutes. */
export const IMPERSONATION_TTL_SECONDS = 30 * 60;

/**
 * The caller's active impersonation, applied as a read-only overlay. Sessions that are past expiry, or that were
 * started before this sign-in session existed (a new sign-in never inherits an old view-as), are ended here with an
 * `impersonation.ended` audit row (contract IMP-03: expiry is recorded on the next request).
 */
async function impersonationOverlay(staff: SessionContext): Promise<SessionContext | null> {
  const imp = await db().impersonationSession.findFirst({
    where: { staffId: staff.user.id, endedAt: null },
    orderBy: { startedAt: "desc" },
  });
  if (!imp) return null;
  const at = now();
  const stale = imp.startedAt.getTime() < staff.session.createdAt.getTime();
  if (imp.expiresAt.getTime() <= at.getTime() || stale) {
    await endImpersonationRow(imp.id, staff, stale ? "session_ended" : "expired", null);
    return null;
  }
  const target = await buildSessionContext(imp.targetId, { ...staff.session });
  if (!target || target.isStaff || target.user.status !== "active") {
    await endImpersonationRow(imp.id, staff, "target_unavailable", null);
    return null;
  }
  return {
    ...target,
    isStaff: false,
    staffRoles: [],
    twoFactorSatisfied: true,
    principal: { ...target.principal, staffRoles: [], customPermissions: [], impersonation: { readOnly: true } },
    impersonation: {
      id: imp.id,
      reason: imp.reason,
      startedAt: imp.startedAt,
      expiresAt: imp.expiresAt,
      targetUserId: imp.targetId,
      staff,
    },
  };
}

/** Ends one impersonation row (conditional on still being open) and writes `impersonation.ended`. */
export async function endImpersonationRow(
  id: string,
  staff: SessionContext,
  endedReason: "ended_by_staff" | "expired" | "session_ended" | "target_unavailable",
  meta: { ip: string | null; userAgent: string | null } | null,
): Promise<boolean> {
  return db().$transaction(async (tx) => {
    const at = now();
    const r = await tx.impersonationSession.updateMany({
      where: { id, endedAt: null },
      data: { endedAt: at, endedReason },
    });
    if (r.count !== 1) return false;
    const row = await tx.impersonationSession.findUniqueOrThrow({
      where: { id },
      select: { targetId: true, reason: true, startedAt: true },
    });
    await writeAudit(tx, {
      actor: { id: staff.user.id, role: `staff:${staff.staffRoles.join(",")}` },
      action: "impersonation.ended",
      entityType: "ImpersonationSession",
      entityId: id,
      before: { active: true },
      after: { active: false, endedReason, endedAt: at.toISOString() },
      metadata: { targetUserId: row.targetId, startedAt: row.startedAt.toISOString() },
      ip: meta?.ip ?? null,
      userAgent: meta?.userAgent ?? null,
    });
    return true;
  });
}
