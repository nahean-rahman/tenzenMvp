// ME-01 / ME-02: current user, memberships, staff context and the role-aware workspace switcher (D-13).
import { writeAudit } from "@tenzen/db";
import { STAFF_IDLE_TIMEOUT_SECONDS, type FlagKey, type Workspace } from "@tenzen/shared";
import { auditMetadata, requestActor } from "../audit";
import { db } from "../db";
import { forbidden } from "../http/errors";
import type { MembershipInfo, SessionContext, SessionUser } from "../session";

const E164 = /^\+[1-9][0-9]{6,14}$/;

export function membershipDto(m: MembershipInfo) {
  return {
    id: m.id,
    companyKind: m.companyKind,
    companyId: m.companyPublicId,
    companyName: m.companyName,
    role: m.role,
    companyStatus: m.companyStatus,
    verificationLevel: m.verificationLevel,
  };
}

/**
 * components/schemas/MeUser (ME-01 `user`, ME-03 response). `units` (BR-ACC-16, B-64, approved D-31) is present only
 * while FF_UNIT_PREFERENCE is on (`unitsOn`); with the flag off the field is absent, as before.
 */
export function meUserDto(u: SessionUser, unitsOn = false) {
  return {
    ...(unitsOn ? { units: u.units === "imperial" ? ("imperial" as const) : ("metric" as const) } : {}),
    id: u.id,
    email: u.email,
    name: u.name,
    phone: u.phone && E164.test(u.phone) ? u.phone : null,
    avatarUrl: u.image && /^https?:\/\//.test(u.image) ? u.image : null,
    emailVerified: u.emailVerified,
    status: u.status,
    locale: "en" as const, // D-04: English only at launch
    currency: u.currency === "BDT" ? ("BDT" as const) : ("USD" as const),
    timezone: u.timezone,
    twoFactorEnabled: u.twoFactorEnabled,
    createdAt: u.createdAt.toISOString(),
  };
}

export function meDto(ctx: SessionContext, features: Record<FlagKey, boolean>) {
  return {
    user: meUserDto(ctx.user, features.FF_UNIT_PREFERENCE),
    memberships: ctx.memberships.map(membershipDto),
    staff: ctx.isStaff
      ? {
          roles: ctx.staffRoles,
          twoFactorEnrolled: ctx.user.twoFactorEnabled,
          twoFactorVerifiedThisSession: ctx.session.twoFactorVerified,
          idleTimeoutSeconds: STAFF_IDLE_TIMEOUT_SECONDS,
        }
      : null,
    workspaces: ctx.workspaces,
    activeWorkspace: ctx.activeWorkspace?.key ?? null,
    features,
    // IMP-01 overlay: the target's view (user, memberships, workspaces) plus the banner data (BR-IMP-03).
    impersonation: ctx.impersonation
      ? {
          active: true,
          targetUserId: ctx.impersonation.targetUserId,
          readOnly: true as const,
          startedAt: ctx.impersonation.startedAt.toISOString(),
          expiresAt: ctx.impersonation.expiresAt.toISOString(),
        }
      : null,
  };
}

/** ME-02: only one of the caller's own workspaces may be selected (403 otherwise). */
export async function setActiveWorkspace(
  ctx: SessionContext,
  key: string,
  meta: { ip: string | null; userAgent: string | null },
): Promise<Workspace> {
  const ws = ctx.workspaces.find((w) => w.key === key);
  if (!ws) throw forbidden("workspace_not_allowed", "You don't have access to that workspace.");
  const before = ctx.session.activeWorkspace;
  if (before !== ws.key) {
    await db().$transaction(async (tx) => {
      await tx.session.update({ where: { id: ctx.session.id }, data: { activeWorkspace: ws.key } });
      const actor = requestActor(ctx, { id: ctx.user.id, role: ctx.isStaff ? "staff" : "self" });
      await writeAudit(tx, {
        actor,
        metadata: auditMetadata(actor, undefined),
        action: "session.workspace_switched",
        entityType: "Session",
        entityId: ctx.session.id,
        before: { activeWorkspace: before },
        after: { activeWorkspace: ws.key },
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
    });
  }
  ctx.session.activeWorkspace = ws.key;
  ctx.activeWorkspace = ws;
  return ws;
}
