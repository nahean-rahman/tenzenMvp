// Resolves the caller from the Better Auth session cookie and applies Tenzen session rules:
// - suspended / deactivated users have no session (BR-AUTH-13),
// - staff sessions end after 30 minutes without activity, sliding (BR-AUTH-02; injectable clock),
// - staff must have passed TOTP in this session before any staff capability (BR-AUTH-01).
import type { Prisma } from "@tenzen/db";
import {
  STAFF_IDLE_TIMEOUT_SECONDS,
  resolveActiveWorkspace,
  workspacesFor,
  type MembershipRole,
  type Principal,
  type StaffRole,
  type Workspace,
} from "@tenzen/shared";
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
}

export async function sessionRules(): Promise<SessionRules> {
  const flags = await getFlags();
  return {
    staffNoCompany: flags.FF_STAFF_NO_COMPANY,
    supportNoAdminConsole: flags.FF_SUPPORT_NO_ADMIN_CONSOLE,
  };
}

export interface SessionContext {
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
  };
  const rules = await sessionRules();
  const workspaces = workspacesFor(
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
  return { ctx };
}
