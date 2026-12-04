// AUSR-01..13 (WF-059, WF-060): the Admin console user directory, account actions and staff invitations (M-8).
// Cross-tenant console: the staff role check is the authorization (route permission keys); there is no company
// ownership. Safety controls:
// - not self (409 `self_action`) for suspend, deactivate and role changes,
// - BR-ADM-14 (proposed safety control, B-53, no flag): the last active Super Admin cannot be suspended, deactivated
//   or lose the role (409 `last_owner`); the super_admin assignment rows are locked FOR UPDATE so two concurrent
//   demotions cannot both pass the check,
// - staff targets of suspend / reactivate / access reset need `admin.staff.manage` as well (AUSR-03 contract).
// Every status change goes through transition() (user status machine) with its audit row in the same transaction.
import { randomUUID } from "node:crypto";
import type { DbOrTx, Prisma } from "@tenzen/db";
import {
  STAFF_ROLES,
  can,
  effectiveInvitationStatus,
  roleLabel,
  type MembershipRole,
  type StaffRole,
} from "@tenzen/shared";
import { actorOf, audit, transition, type RequestMeta } from "../audit";
import { getAuth } from "../auth";
import { now } from "../clock";
import { db } from "../db";
import { invitationEmail, sendEmail } from "../email";
import { conflict, forbidden, notFound, toApiError, validationFailed } from "../http/errors";
import type { SessionContext } from "../session";
import { decodeCursor, encodeCursor } from "./uploads";
import { INVITATION_TTL_DAYS, invitationDto, newInvitationToken, staffInviteUrl, staffRolesOf } from "./team";
import { pagedCsvStream } from "./csv-stream";
import { containsText } from "./like";

const DAY_MS = 86_400_000;
export const USER_EXPORT_MAX_ROWS = 50_000;

// ---- DTOs --------------------------------------------------------------------------------------------------------

const userInclude = {
  staffRoles: { select: { role: true }, orderBy: { createdAt: "asc" } },
  memberships: {
    select: {
      id: true,
      companyKind: true,
      role: true,
      buyerCompany: { select: { id: true, publicId: true, name: true, country: true, deletedAt: true } },
      supplierCompany: {
        select: {
          id: true,
          publicId: true,
          legalName: true,
          brandName: true,
          country: true,
          status: true,
          verificationLevel: true,
          deletedAt: true,
        },
      },
    },
  },
  sessions: { select: { lastActiveAt: true }, orderBy: { lastActiveAt: { sort: "desc", nulls: "last" } }, take: 1 },
} satisfies Prisma.UserInclude;

type UserRow = Prisma.UserGetPayload<{ include: typeof userInclude }>;
type UserType = "buyer" | "supplier" | "staff";

function liveMemberships(u: UserRow) {
  return u.memberships.filter((m) => (m.companyKind === "buyer" ? m.buyerCompany && !m.buyerCompany.deletedAt : m.supplierCompany && !m.supplierCompany.deletedAt));
}

function typeOf(u: UserRow, prefer?: UserType): UserType {
  if (u.staffRoles.length > 0) return "staff";
  const kinds = liveMemberships(u).map((m) => m.companyKind);
  if (prefer && prefer !== "staff" && kinds.includes(prefer)) return prefer;
  if (kinds.includes("supplier")) return "supplier";
  if (kinds.includes("buyer")) return "buyer";
  return u.signupAccountType === "supplier" ? "supplier" : "buyer";
}

export function adminUserSummary(u: UserRow, prefer?: UserType) {
  const type = typeOf(u, prefer);
  const m = type === "staff" ? undefined : liveMemberships(u).find((x) => x.companyKind === type);
  const company = m
    ? m.companyKind === "supplier"
      ? { id: m.supplierCompany!.publicId, name: m.supplierCompany!.brandName ?? m.supplierCompany!.legalName, kind: "supplier" as const }
      : { id: m.buyerCompany!.publicId, name: m.buyerCompany!.name, kind: "buyer" as const }
    : null;
  const country = (m?.companyKind === "supplier" ? m.supplierCompany?.country : m?.buyerCompany?.country) ?? u.signupCountry ?? null;
  const lastActive = u.sessions[0]?.lastActiveAt ?? u.lastLoginAt ?? null;
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    type,
    company,
    country: country ? country.trim() : null,
    roles: type === "staff" ? u.staffRoles.map((s) => s.role) : m ? [m.role] : [],
    status: u.status,
    verificationLevel: m?.companyKind === "supplier" ? m.supplierCompany!.verificationLevel : null,
    emailVerified: u.emailVerified,
    twoFactorEnabled: u.twoFactorEnabled,
    joinedAt: u.createdAt.toISOString(),
    lastActiveAt: lastActive ? lastActive.toISOString() : null,
  };
}

async function loadUser(tx: DbOrTx, userId: string): Promise<UserRow> {
  const u = await tx.user.findFirst({ where: { id: userId, deletedAt: null }, include: userInclude });
  if (!u) throw notFound("User");
  return u;
}

// ---- AUSR-01 / AUSR-07 filters -----------------------------------------------------------------------------------

export interface UserFilters {
  type?: UserType;
  status?: "pending_email" | "active" | "suspended" | "deactivated";
  country?: string;
  role?: string;
  verificationLevel?: "unverified" | "verified" | "verified_exporter" | "audited";
  joinedFrom?: string;
  joinedTo?: string;
  q?: string;
}

function userWhere(f: UserFilters): Prisma.UserWhereInput {
  const and: Prisma.UserWhereInput[] = [{ deletedAt: null }];
  if (f.type === "staff") and.push({ staffRoles: { some: {} } });
  else if (f.type) and.push({ staffRoles: { none: {} }, memberships: { some: { companyKind: f.type } } });
  if (f.status) and.push({ status: f.status });
  if (f.country) {
    const c = f.country.toUpperCase();
    and.push({
      OR: [
        { memberships: { some: { buyerCompany: { country: c } } } },
        { memberships: { some: { supplierCompany: { country: c } } } },
        { memberships: { none: {} }, signupCountry: c },
      ],
    });
  }
  if (f.role) {
    if ((STAFF_ROLES as readonly string[]).includes(f.role) && f.type !== "buyer" && f.type !== "supplier") {
      and.push({ staffRoles: { some: { role: f.role as StaffRole } } });
    } else {
      const kind = f.type === "buyer" || f.type === "supplier" ? { companyKind: f.type } : {};
      and.push({ memberships: { some: { ...kind, role: f.role as MembershipRole } } });
    }
  }
  if (f.verificationLevel) and.push({ memberships: { some: { supplierCompany: { verificationLevel: f.verificationLevel } } } });
  if (f.joinedFrom) and.push({ createdAt: { gte: new Date(`${f.joinedFrom}T00:00:00.000Z`) } });
  if (f.joinedTo) and.push({ createdAt: { lt: new Date(new Date(`${f.joinedTo}T00:00:00.000Z`).getTime() + DAY_MS) } });
  if (f.q) and.push({ OR: [{ name: containsText(f.q) }, { email: containsText(f.q) }] });
  return { AND: and };
}

/** Role filter values that exist (anything else is a 422, not an empty page). */
const ROLE_VALUES = new Set<string>([...STAFF_ROLES, "owner", "manager", "sales", "logistics", "finance", "viewer"]);

function assertFilters(f: UserFilters): void {
  if (f.role && !ROLE_VALUES.has(f.role)) {
    throw validationFailed([{ path: "role", code: "invalid_value", message: "Unknown role." }]);
  }
  if (f.joinedFrom && f.joinedTo && f.joinedFrom > f.joinedTo) {
    throw validationFailed([{ path: "joinedTo", code: "invalid_range", message: "joinedTo must not be before joinedFrom." }]);
  }
}

// Offset cursor (admin directory; ordering by several sort keys makes keyset cursors awkward and the list is staff-only).
function decodeOffset(cursor: string | undefined): number {
  if (!cursor) return 0;
  const m = /^o:(\d{1,9})$/.exec(Buffer.from(cursor, "base64url").toString("utf8"));
  if (!m) throw validationFailed([{ path: "cursor", code: "invalid_cursor", message: "Invalid cursor." }]);
  return Number(m[1]);
}
const encodeOffset = (n: number) => Buffer.from(`o:${n}`).toString("base64url");

const ORDER: Record<string, Prisma.UserOrderByWithRelationInput[]> = {
  joined_desc: [{ createdAt: "desc" }, { id: "desc" }],
  joined_asc: [{ createdAt: "asc" }, { id: "asc" }],
  last_active_desc: [{ lastLoginAt: { sort: "desc", nulls: "last" } }, { id: "desc" }],
  name_asc: [{ name: "asc" }, { id: "asc" }],
};

export async function listUsers(q: UserFilters & { sort?: string; cursor?: string; limit: number }) {
  assertFilters(q);
  const offset = decodeOffset(q.cursor);
  const rows = await db().user.findMany({
    where: userWhere(q),
    include: userInclude,
    orderBy: ORDER[q.sort ?? "joined_desc"],
    skip: offset,
    take: q.limit + 1,
  });
  const page = rows.slice(0, q.limit);
  return {
    items: page.map((u) => adminUserSummary(u, q.type)),
    nextCursor: rows.length > q.limit ? encodeOffset(offset + q.limit) : null,
  };
}

const csvCell = (v: unknown): string => {
  let s = v === null || v === undefined ? "" : String(v);
  // CSV injection: a cell that a spreadsheet would treat as a formula is prefixed with an apostrophe.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const USER_EXPORT_HEADER = ["id", "name", "email", "type", "company_id", "company_name", "country", "roles", "status", "verification_level", "email_verified", "two_factor_enabled", "joined_at", "last_active_at"];

/**
 * AUSR-07: CSV of the filtered users (newest first, at most 50,000 rows), audited as `user.exported` before the response
 * starts. The body is streamed in keyset pages (KNOWN_ISSUES M5 "exports still buffered", T6-07); the bytes are the
 * same as the buffered form.
 */
export async function exportUsers(
  ctx: SessionContext,
  f: UserFilters,
  meta: RequestMeta,
  opts: { batchRows?: number } = {},
): Promise<{ stream: ReadableStream<Uint8Array>; rows: number }> {
  assertFilters(f);
  const where = userWhere(f);
  const total = Math.min(await db().user.count({ where }), USER_EXPORT_MAX_ROWS);
  const page = (after: UserRow | null, take: number) =>
    db().user.findMany({
      where: after
        ? { AND: [where, { OR: [{ createdAt: { lt: after.createdAt } }, { createdAt: after.createdAt, id: { lt: after.id } }] }] }
        : where,
      include: userInclude,
      orderBy: ORDER.joined_desc,
      take,
    });
  const stream = await pagedCsvStream({
    header: USER_EXPORT_HEADER,
    total,
    page,
    lines: (rows) =>
      rows.map((u) => {
        const s = adminUserSummary(u, f.type);
        return [s.id, s.name, s.email, s.type, s.company?.id, s.company?.name, s.country, s.roles.join(" "), s.status, s.verificationLevel, s.emailVerified, s.twoFactorEnabled, s.joinedAt, s.lastActiveAt]
          .map(csvCell)
          .join(",");
      }),
    batchRows: opts.batchRows,
  });
  await audit(db(), {
    actor: actorOf(ctx),
    action: "user.exported",
    entityType: "User",
    metadata: { filters: f, rows: total },
    meta,
  });
  return { stream, rows: total };
}

// ---- AUSR-02 -------------------------------------------------------------------------------------------------------

function maskIp(ip: string | null): string | null {
  if (!ip) return null;
  if (ip.includes(".")) return ip.replace(/\.\d+$/, ".x");
  return ip.replace(/:[0-9a-f]*:[0-9a-f]*$/i, ":x:x");
}

type AllowedAction = "suspend" | "reactivate" | "reset_access" | "send_reset_link" | "assign_roles" | "impersonate";

function allowedActions(ctx: SessionContext, u: UserRow): AllowedAction[] {
  const p = ctx.principal;
  const staffTarget = u.staffRoles.length > 0;
  const self = u.id === ctx.user.id;
  const manageStaff = can(p, "admin.staff.manage");
  const out: AllowedAction[] = [];
  if (!self && u.status === "active" && can(p, "admin.users.suspend") && (!staffTarget || manageStaff)) out.push("suspend");
  if (
    (u.status === "suspended" && can(p, "admin.users.suspend") && (!staffTarget || manageStaff)) ||
    (u.status === "deactivated" && manageStaff)
  ) {
    out.push("reactivate");
  }
  if (can(p, "admin.users.reset_access") && (!staffTarget || manageStaff)) out.push("reset_access");
  if (can(p, "admin.users.reset_access") || can(p, "admin.users.send_reset_link")) out.push("send_reset_link");
  if (staffTarget && !self && manageStaff) out.push("assign_roles");
  if (!staffTarget && u.status === "active" && liveMemberships(u).length > 0 && can(p, "admin.users.impersonate")) out.push("impersonate");
  return out;
}

export async function getUserDetail(ctx: SessionContext, userId: string) {
  const u = await loadUser(db(), userId);
  const [sessions, orders, rfqs, inquiries, tickets, activity] = await Promise.all([
    db().session.findMany({
      where: { userId, expiresAt: { gt: now() } },
      orderBy: [{ createdAt: "desc" }],
      take: 20,
      select: { id: true, createdAt: true, lastActiveAt: true, ipAddress: true, userAgent: true },
    }),
    db().order.count({ where: { createdById: userId } }),
    db().rfq.count({ where: { createdById: userId } }),
    db().inquiry.count({ where: { createdById: userId } }),
    db().ticket.count({ where: { requesterId: userId } }),
    db().auditLog.findMany({
      where: { OR: [{ entityId: userId }, { actorId: userId }] },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 20,
    }),
  ]);
  const actorIds = [...new Set(activity.map((a) => a.actorId).filter((x): x is string => !!x))];
  const names = new Map(
    (await db().user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true } })).map((x) => [x.id, x.name]),
  );
  const asObject = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
  return {
    user: adminUserSummary(u),
    memberships: liveMemberships(u).map((m) => ({
      id: m.id,
      companyKind: m.companyKind,
      companyId: m.companyKind === "supplier" ? m.supplierCompany!.publicId : m.buyerCompany!.publicId,
      companyName: m.companyKind === "supplier" ? (m.supplierCompany!.brandName ?? m.supplierCompany!.legalName) : m.buyerCompany!.name,
      role: m.role,
      companyStatus: m.companyKind === "supplier" ? m.supplierCompany!.status : "active",
      verificationLevel: m.companyKind === "supplier" ? m.supplierCompany!.verificationLevel : null,
    })),
    staffRoles: u.staffRoles.map((s) => s.role),
    sessions: sessions.map((s) => ({
      id: s.id,
      createdAt: s.createdAt.toISOString(),
      lastActiveAt: s.lastActiveAt ? s.lastActiveAt.toISOString() : null,
      ipMasked: maskIp(s.ipAddress),
      userAgent: s.userAgent,
    })),
    linked: { orders, rfqs, inquiries, tickets },
    recentActivity: activity.map((a) => {
      const after = asObject(a.after);
      const metadata = asObject(a.metadata);
      const reason = (after?.reason ?? metadata?.reason) as unknown;
      return {
        id: a.id,
        at: a.createdAt.toISOString(),
        actor: a.actorId
          ? { id: a.actorId, name: names.get(a.actorId) ?? "Unknown user", kind: (a.actorRole?.startsWith("staff") ? "staff" : "user") as "staff" | "user", role: a.actorRole }
          : { id: null, name: "System", kind: "system" as const, role: a.actorRole },
        action: a.action,
        entityType: a.entityType,
        entityId: a.entityId ?? "",
        before: asObject(a.before),
        after,
        reason: typeof reason === "string" ? reason : null,
      };
    }),
    allowedActions: allowedActions(ctx, u),
  };
}

// ---- guards ------------------------------------------------------------------------------------------------------

function assertNotSelf(ctx: SessionContext, userId: string, what: string): void {
  if (ctx.user.id === userId) throw conflict("self_action", `You can't ${what} your own account.`);
}

function assertMayActOnStaff(ctx: SessionContext, u: UserRow): void {
  if (u.staffRoles.length > 0 && !can(ctx.principal, "admin.staff.manage")) {
    throw forbidden("missing_permission", "Only a Super Admin can change a staff account.");
  }
}

/**
 * BR-ADM-14: `userId` must not be the last ACTIVE Super Admin. Locks every super_admin assignment row first, so a
 * concurrent suspension / deactivation / demotion of the other Super Admin waits and then sees this change.
 */
async function assertNotLastSuperAdmin(tx: DbOrTx, userId: string, action: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM staff_role_assignments WHERE role = 'super_admin' FOR UPDATE`;
  const isActiveSa = await tx.staffRoleAssignment.count({
    where: { userId, role: "super_admin", user: { status: "active", deletedAt: null } },
  });
  if (!isActiveSa) return;
  const others = await tx.staffRoleAssignment.count({
    where: { role: "super_admin", userId: { not: userId }, user: { status: "active", deletedAt: null } },
  });
  if (others === 0) {
    throw conflict("last_owner", `This is the last active Super Admin and can't be ${action}. Make someone else Super Admin first.`);
  }
}

/** Ends every open impersonation the user takes part in (as staff or as target) when the account is locked out. */
async function endImpersonationsFor(tx: DbOrTx, userId: string, ctx: SessionContext, reason: string, meta: RequestMeta) {
  const open = await tx.impersonationSession.findMany({
    where: { endedAt: null, OR: [{ staffId: userId }, { targetId: userId }] },
    select: { id: true, staffId: true, targetId: true },
  });
  for (const s of open) {
    await tx.impersonationSession.update({ where: { id: s.id }, data: { endedAt: now(), endedReason: reason } });
    await audit(tx, {
      actor: actorOf(ctx),
      action: "impersonation.ended",
      entityType: "ImpersonationSession",
      entityId: s.id,
      before: { active: true },
      after: { active: false, endedReason: reason },
      metadata: { staffUserId: s.staffId, targetUserId: s.targetId },
      meta,
    });
  }
}

// ---- AUSR-03 / AUSR-08 / AUSR-04 / AUSR-10 ------------------------------------------------------------------------

async function suspendIn(tx: DbOrTx, ctx: SessionContext, userId: string, reason: string, meta: RequestMeta) {
  const u = await loadUser(tx, userId);
  assertMayActOnStaff(ctx, u);
  assertNotSelf(ctx, userId, "suspend");
  await assertNotLastSuperAdmin(tx, userId, "suspended");
  await transition(tx, {
    entity: "user",
    entityId: u.id,
    from: u.status,
    to: "suspended",
    action: "suspend",
    actor: actorOf(ctx),
    after: { reason },
    metadata: { reason },
    meta,
  });
  const r = await tx.user.updateMany({ where: { id: u.id, status: u.status }, data: { status: "suspended" } });
  if (r.count !== 1) throw conflict("invalid_state_transition", "This account changed meanwhile.", { currentStatus: u.status, attemptedAction: "suspend" });
  // BR-AUTH-13: suspension revokes every session.
  const revoked = await tx.session.deleteMany({ where: { userId: u.id } });
  await endImpersonationsFor(tx, u.id, ctx, "account_suspended", meta);
  return { sessionsRevoked: revoked.count, user: await loadUser(tx, u.id) };
}

export async function suspendUser(ctx: SessionContext, userId: string, reason: string, meta: RequestMeta) {
  const { user } = await db().$transaction((tx) => suspendIn(tx, ctx, userId, reason, meta));
  return adminUserSummary(user);
}

export async function bulkSuspend(ctx: SessionContext, userIds: string[], reason: string, meta: RequestMeta) {
  const results: { id: string; ok: boolean; error: { code: string; message: string } | null }[] = [];
  for (const id of userIds) {
    try {
      await db().$transaction((tx) => suspendIn(tx, ctx, id, reason, meta));
      results.push({ id, ok: true, error: null });
    } catch (e) {
      // Per-item failures (404, 403, 409 self_action / last_owner / invalid_state_transition) are reported; anything
      // unexpected still fails the request.
      const err = toApiError(e);
      if (err.code === "INTERNAL_ERROR") throw e;
      results.push({ id, ok: false, error: { code: err.code, message: err.message } });
    }
  }
  return { results };
}

export async function reactivateUser(ctx: SessionContext, userId: string, reason: string, meta: RequestMeta) {
  const user = await db().$transaction(async (tx) => {
    const u = await loadUser(tx, userId);
    if (u.status === "deactivated") {
      if (!can(ctx.principal, "admin.staff.manage")) {
        throw forbidden("missing_permission", "Only a Super Admin can reactivate a deactivated staff account.");
      }
    } else {
      if (!can(ctx.principal, "admin.users.suspend")) throw forbidden("missing_permission");
      assertMayActOnStaff(ctx, u);
    }
    await transition(tx, {
      entity: "user",
      entityId: u.id,
      from: u.status,
      to: "active",
      action: "reactivate",
      actor: actorOf(ctx),
      after: { reason },
      metadata: { reason },
      meta,
    });
    const r = await tx.user.updateMany({ where: { id: u.id, status: u.status }, data: { status: "active" } });
    if (r.count !== 1) throw conflict("invalid_state_transition", "This account changed meanwhile.", { currentStatus: u.status, attemptedAction: "reactivate" });
    return loadUser(tx, u.id);
  });
  return adminUserSummary(user);
}

export async function deactivateStaff(ctx: SessionContext, userId: string, reason: string, meta: RequestMeta) {
  const user = await db().$transaction(async (tx) => {
    const u = await loadUser(tx, userId);
    if (u.staffRoles.length === 0) {
      throw validationFailed([{ path: "userId", code: "not_staff", message: "Only staff accounts can be deactivated." }]);
    }
    assertNotSelf(ctx, userId, "deactivate");
    await assertNotLastSuperAdmin(tx, userId, "deactivated");
    await transition(tx, {
      entity: "user",
      entityId: u.id,
      from: u.status,
      to: "deactivated",
      action: "deactivate",
      actor: actorOf(ctx),
      after: { reason },
      metadata: { reason },
      meta,
    });
    const r = await tx.user.updateMany({ where: { id: u.id, status: u.status }, data: { status: "deactivated" } });
    if (r.count !== 1) throw conflict("invalid_state_transition", "This account changed meanwhile.", { currentStatus: u.status, attemptedAction: "deactivate" });
    await tx.session.deleteMany({ where: { userId: u.id } });
    await endImpersonationsFor(tx, u.id, ctx, "account_deactivated", meta);
    return loadUser(tx, u.id);
  });
  return adminUserSummary(user);
}

// ---- AUSR-05 -------------------------------------------------------------------------------------------------------

export async function resetAccess(
  ctx: SessionContext,
  userId: string,
  input: { sendResetLink?: boolean; revokeSessions?: boolean; resetTwoFactor?: boolean; reason: string },
  meta: RequestMeta,
) {
  const full = can(ctx.principal, "admin.users.reset_access");
  const linkOnly = can(ctx.principal, "admin.users.send_reset_link");
  if (!full && !linkOnly) throw forbidden("missing_permission");
  if (!full && (input.revokeSessions || input.resetTwoFactor)) {
    throw forbidden("missing_permission", "You can only send a password reset link.");
  }
  if (!input.sendResetLink && !input.revokeSessions && !input.resetTwoFactor) {
    throw validationFailed([{ path: "", code: "no_action", message: "Choose at least one action." }]);
  }
  const u = await loadUser(db(), userId);
  if (input.revokeSessions || input.resetTwoFactor) assertMayActOnStaff(ctx, u);

  let sessionsRevoked = 0;
  let twoFactorReset = false;
  if (input.revokeSessions || input.resetTwoFactor) {
    await db().$transaction(async (tx) => {
      if (input.revokeSessions || input.resetTwoFactor) {
        sessionsRevoked = (await tx.session.deleteMany({ where: { userId: u.id } })).count;
      }
      if (input.resetTwoFactor) {
        await tx.twoFactor.deleteMany({ where: { userId: u.id } });
        await tx.user.update({ where: { id: u.id }, data: { twoFactorEnabled: false } });
        twoFactorReset = true;
      }
      await audit(tx, {
        actor: actorOf(ctx),
        action: "user.access_reset",
        entityType: "User",
        entityId: u.id,
        before: { twoFactorEnabled: u.twoFactorEnabled },
        after: { sessionsRevoked, twoFactorReset, twoFactorEnabled: twoFactorReset ? false : u.twoFactorEnabled },
        metadata: { reason: input.reason, staffTarget: u.staffRoles.length > 0 },
        meta,
      });
    });
  }
  let resetLinkSent = false;
  if (input.sendResetLink) {
    const auth = await getAuth();
    const portal = u.staffRoles.length > 0 ? "?portal=staff" : "";
    await auth.api.requestPasswordReset({ body: { email: u.email, redirectTo: `/auth/reset${portal}` } });
    resetLinkSent = true;
    await audit(db(), {
      actor: actorOf(ctx),
      action: "user.reset_link_sent",
      entityType: "User",
      entityId: u.id,
      metadata: { reason: input.reason },
      meta,
    });
  }
  return { resetLinkSent, sessionsRevoked, twoFactorReset };
}

// ---- AUSR-06 -------------------------------------------------------------------------------------------------------

export async function setStaffRoles(ctx: SessionContext, userId: string, roles: StaffRole[], reason: string, meta: RequestMeta) {
  await db().$transaction(async (tx) => {
    const u = await loadUser(tx, userId);
    if (u.staffRoles.length === 0) {
      throw validationFailed([{ path: "userId", code: "not_staff", message: "Roles can only be assigned to staff accounts. Invite them as staff first." }]);
    }
    assertNotSelf(ctx, userId, "change the roles of");
    const before = u.staffRoles.map((s) => s.role);
    if (before.includes("super_admin") && !roles.includes("super_admin")) await assertNotLastSuperAdmin(tx, userId, "demoted");
    const remove = before.filter((r) => !roles.includes(r));
    const add = roles.filter((r) => !before.includes(r));
    if (remove.length === 0 && add.length === 0) return;
    await tx.staffRoleAssignment.deleteMany({ where: { userId, role: { in: remove } } });
    if (add.length) {
      await tx.staffRoleAssignment.createMany({ data: add.map((role) => ({ id: randomUUID(), userId, role, grantedById: ctx.user.id })) });
    }
    await audit(tx, {
      actor: actorOf(ctx),
      action: "staff.roles_changed",
      entityType: "User",
      entityId: userId,
      before: { roles: before },
      after: { roles: [...before.filter((r) => !remove.includes(r)), ...add] },
      metadata: { reason },
      meta,
    });
  });
  return getUserDetail(ctx, userId);
}

// ---- AUSR-09 / AUSR-11 / AUSR-12 / AUSR-13 (staff invitations, M-8) -------------------------------------------------

const staffInviteInclude = {
  invitedBy: { select: { id: true, name: true } },
  supplierCompany: { select: { id: true, publicId: true, legalName: true, brandName: true } },
  buyerCompany: { select: { id: true, publicId: true, name: true } },
} as const;

async function sendStaffInvitationEmail(email: string, roles: StaffRole[], token: string, inviterName: string) {
  await sendEmail({
    to: email,
    ...invitationEmail({
      inviterName,
      companyName: null,
      roleLabel: roles.map((r) => roleLabel(r)).join(", "),
      url: staffInviteUrl(token),
      days: INVITATION_TTL_DAYS,
    }),
  });
}

export async function inviteStaff(ctx: SessionContext, input: { email: string; name: string; roles: StaffRole[] }, meta: RequestMeta) {
  const email = input.email.toLowerCase();
  const roles = [...new Set(input.roles)];
  const { token, tokenHash } = newInvitationToken();
  const row = await db().$transaction(async (tx) => {
    // Serialise invitations for one address (no unique index covers "one pending staff invite per email").
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`staff-invite:${email}`}))`;
    const staff = await tx.staffRoleAssignment.count({ where: { user: { email, deletedAt: null } } });
    if (staff) throw conflict("already_exists", "This person already has a staff account. Change their roles instead.");
    const pending = await tx.teamInvite.findFirst({
      where: { companyKind: null, email, status: "pending", expiresAt: { gt: now() } },
      select: { id: true },
    });
    if (pending) throw conflict("already_exists", "A staff invitation is already pending for this email. Resend it instead.", { invitationId: pending.id });
    const at = now();
    const created = await tx.teamInvite.create({
      data: {
        id: randomUUID(),
        companyKind: null,
        email,
        // Every invited role (TEAM-09 grants them all); `staff_role` keeps the first for compatibility.
        staffRole: roles[0]!,
        staffRoles: roles,
        tokenHash,
        status: "pending",
        invitedById: ctx.user.id,
        expiresAt: new Date(at.getTime() + INVITATION_TTL_DAYS * DAY_MS),
        sendCount: 1,
        lastSentAt: at,
      },
      include: staffInviteInclude,
    });
    await audit(tx, {
      actor: actorOf(ctx),
      action: "invitation.created",
      entityType: "Invitation",
      entityId: created.id,
      after: { email, name: input.name, kind: "staff", staffRoles: roles, expiresAt: created.expiresAt.toISOString() },
      meta,
    });
    return created;
  });
  await sendStaffInvitationEmail(email, roles, token, ctx.user.name);
  return invitationDto(row);
}

export async function listStaffInvitations(q: { status: "pending" | "accepted" | "revoked" | "expired"; q?: string; cursor?: string; limit: number }) {
  const at = now();
  const statusWhere: Prisma.TeamInviteWhereInput =
    q.status === "pending"
      ? { status: "pending", expiresAt: { gt: at } }
      : q.status === "expired"
        ? { OR: [{ status: "expired" }, { status: "pending", expiresAt: { lte: at } }] }
        : { status: q.status };
  const and: Prisma.TeamInviteWhereInput[] = [{ companyKind: null }, statusWhere];
  if (q.q) and.push({ email: containsText(q.q) });
  const cursor = decodeCursor(q.cursor);
  if (cursor) and.push({ OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }] });
  const rows = await db().teamInvite.findMany({
    where: { AND: and },
    include: staffInviteInclude,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: q.limit + 1,
  });
  const page = rows.slice(0, q.limit);
  const last = page[page.length - 1];
  return {
    items: page.map((r) => invitationDto(r)),
    nextCursor: rows.length > q.limit && last ? encodeCursor(last.createdAt, last.id) : null,
  };
}

async function findStaffInvite(tx: DbOrTx, invitationId: string) {
  const row = await tx.teamInvite.findFirst({ where: { id: invitationId, companyKind: null }, include: staffInviteInclude });
  if (!row) throw notFound("Invitation");
  return row;
}

export async function revokeStaffInvitation(ctx: SessionContext, invitationId: string, meta: RequestMeta) {
  await db().$transaction(async (tx) => {
    const row = await findStaffInvite(tx, invitationId);
    const from = effectiveInvitationStatus(row.status, row.expiresAt, now());
    await transition(tx, {
      entity: "invitation",
      entityId: row.id,
      // Contract: a pending invitation, or one whose expiry passed (computed `expired`), can be revoked.
      from: from === "expired" && row.status === "pending" ? "pending" : from,
      to: "revoked",
      action: "revoke",
      actor: actorOf(ctx),
      before: { email: row.email, kind: "staff", reportedStatus: from },
      meta,
    });
    const r = await tx.teamInvite.updateMany({ where: { id: row.id, status: "pending" }, data: { status: "revoked", revokedAt: now() } });
    if (r.count !== 1) throw conflict("invalid_state_transition", "This invitation is no longer pending.", { currentStatus: from, attemptedAction: "revoke" });
  });
}

export async function resendStaffInvitation(ctx: SessionContext, invitationId: string, meta: RequestMeta) {
  const { token, tokenHash } = newInvitationToken();
  const { row, roles } = await db().$transaction(async (tx) => {
    const inv = await findStaffInvite(tx, invitationId);
    const from = effectiveInvitationStatus(inv.status, inv.expiresAt, now());
    const at = now();
    const expiresAt = new Date(at.getTime() + INVITATION_TTL_DAYS * DAY_MS);
    if (from === "pending") {
      await audit(tx, {
        actor: actorOf(ctx),
        action: "invitation.resent",
        entityType: "Invitation",
        entityId: inv.id,
        before: { status: from, expiresAt: inv.expiresAt.toISOString(), sendCount: inv.sendCount },
        after: { status: "pending", expiresAt: expiresAt.toISOString(), sendCount: inv.sendCount + 1 },
        meta,
      });
    } else {
      await transition(tx, {
        entity: "invitation",
        entityId: inv.id,
        from,
        to: "pending",
        action: "resend",
        actor: actorOf(ctx),
        before: { expiresAt: inv.expiresAt.toISOString(), sendCount: inv.sendCount },
        after: { expiresAt: expiresAt.toISOString(), sendCount: inv.sendCount + 1 },
        meta,
      });
    }
    const r = await tx.teamInvite.updateMany({
      where: { id: inv.id, status: { in: ["pending", "expired"] }, tokenHash: inv.tokenHash },
      data: { tokenHash, status: "pending", expiresAt, sendCount: { increment: 1 }, lastSentAt: at },
    });
    if (r.count !== 1) throw conflict("invalid_state_transition", "This invitation changed meanwhile.", { currentStatus: from, attemptedAction: "resend" });
    const updated = await tx.teamInvite.findUniqueOrThrow({ where: { id: inv.id }, include: staffInviteInclude });
    return { row: updated, roles: staffRolesOf(updated) };
  });
  await sendStaffInvitationEmail(row.email, roles, token, ctx.user.name);
  return invitationDto(row);
}

/** Exposed for unit tests. */
export const __private = { maskIp, csvCell, assertNotLastSuperAdmin };
