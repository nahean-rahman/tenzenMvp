// IMP-01..03 (WF-060 "View as user", WF-115 banner). Super Admin and Support only (`admin.users.impersonate`,
// BR-IMP-01). The session is an overlay on the caller's own 2FA-verified staff session (session.ts
// impersonationOverlay): /api/v1 then answers as the target, reads use the target's `*.view` keys only and every
// write is refused with 403 `impersonation_read_only` (BR-IMP-02, route.ts) except IMP-03. Staff accounts cannot be
// impersonated and a session lasts 30 minutes (BR-IMP-05, proposed default B-37). Start and end are audit-logged
// with actor, target and reason (BR-IMP-04).
import { randomUUID } from "node:crypto";
import { workspacesFor, type Workspace } from "@tenzen/shared";
import { actorOf, audit, type RequestMeta } from "../audit";
import { now } from "../clock";
import { db } from "../db";
import { conflict, notFound, validationFailed } from "../http/errors";
import { IMPERSONATION_TTL_SECONDS, endImpersonationRow, type SessionContext } from "../session";

type TargetKind = "buyer" | "supplier";

async function loadTarget(targetUserId: string) {
  const u = await db().user.findFirst({
    where: { id: targetUserId, deletedAt: null },
    select: {
      id: true,
      name: true,
      email: true,
      status: true,
      staffRoles: { select: { role: true } },
      memberships: {
        select: {
          companyKind: true,
          role: true,
          buyerCompany: { select: { publicId: true, name: true, deletedAt: true } },
          supplierCompany: { select: { publicId: true, legalName: true, brandName: true, deletedAt: true } },
        },
      },
    },
  });
  if (!u) throw notFound("User");
  return u;
}

type Target = Awaited<ReturnType<typeof loadTarget>>;

function targetWorkspaces(t: Target): Workspace[] {
  type M = { companyKind: "buyer" | "supplier"; companyPublicId: string; companyName: string; role: (typeof t.memberships)[number]["role"] };
  const memberships = t.memberships.flatMap((m): M[] => {
    if (m.companyKind === "buyer" && m.buyerCompany && !m.buyerCompany.deletedAt) {
      return [{ companyKind: "buyer", companyPublicId: m.buyerCompany.publicId, companyName: m.buyerCompany.name, role: m.role }];
    }
    if (m.companyKind === "supplier" && m.supplierCompany && !m.supplierCompany.deletedAt) {
      return [{ companyKind: "supplier", companyPublicId: m.supplierCompany.publicId, companyName: m.supplierCompany.brandName ?? m.supplierCompany.legalName, role: m.role }];
    }
    return [];
  });
  return workspacesFor({ memberships, staffRoles: [] }, { supportNoAdminConsole: false });
}

function dto(row: { id: string; reason: string; startedAt: Date; expiresAt: Date }, staff: SessionContext, target: { id: string; name: string; email: string; type: TargetKind }, workspace: Workspace | null) {
  return {
    id: row.id,
    staff: { id: staff.user.id, name: staff.user.name, kind: "staff" as const, role: staff.staffRoles.join(",") || null },
    target,
    workspace,
    reason: row.reason,
    startedAt: row.startedAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    readOnly: true as const,
  };
}

/** IMP-01. `staff` is the caller's own staff context (route `impersonationControl`). */
export async function startImpersonation(
  staff: SessionContext,
  input: { targetUserId: string; workspaceKind?: TargetKind; reason: string },
  meta: RequestMeta,
) {
  if (staff.impersonation) {
    throw conflict("already_exists", "You are already viewing as another user. End that session first.");
  }
  const t = await loadTarget(input.targetUserId);
  if (t.id === staff.user.id || t.staffRoles.length > 0) {
    throw validationFailed([{ path: "targetUserId", code: "target_is_staff", message: "Staff accounts can't be impersonated." }]);
  }
  if (t.status !== "active") {
    throw validationFailed([{ path: "targetUserId", code: "target_inactive", message: "Only active accounts can be viewed." }]);
  }
  const workspaces = targetWorkspaces(t);
  const workspace = input.workspaceKind ? workspaces.find((w) => w.kind === input.workspaceKind) : workspaces[0];
  if (!workspace) {
    throw validationFailed([
      {
        path: input.workspaceKind ? "workspaceKind" : "targetUserId",
        code: "no_workspace",
        message: input.workspaceKind ? `This user has no ${input.workspaceKind} workspace.` : "This user has no buyer or supplier workspace to view.",
      },
    ]);
  }
  const at = now();
  const row = await db().$transaction(async (tx) => {
    // One active session per staff user; serialise concurrent starts for this staff member.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`impersonation:${staff.user.id}`}))`;
    const open = await tx.impersonationSession.findFirst({ where: { staffId: staff.user.id, endedAt: null, expiresAt: { gt: at } }, select: { id: true } });
    if (open) throw conflict("already_exists", "You are already viewing as another user. End that session first.");
    // Expired-but-open rows are closed first (recorded as `expired`, like the next-request check in session.ts).
    const expired = await tx.impersonationSession.findMany({ where: { staffId: staff.user.id, endedAt: null }, select: { id: true, targetId: true } });
    for (const e of expired) {
      await tx.impersonationSession.update({ where: { id: e.id }, data: { endedAt: at, endedReason: "expired" } });
      await audit(tx, {
        actor: actorOf(staff),
        action: "impersonation.ended",
        entityType: "ImpersonationSession",
        entityId: e.id,
        before: { active: true },
        after: { active: false, endedReason: "expired" },
        metadata: { targetUserId: e.targetId },
        meta,
      });
    }
    const created = await tx.impersonationSession.create({
      data: {
        id: randomUUID(),
        staffId: staff.user.id,
        targetId: t.id,
        reason: input.reason,
        startedAt: at,
        expiresAt: new Date(at.getTime() + IMPERSONATION_TTL_SECONDS * 1000),
        ip: meta.ip,
        userAgent: meta.userAgent,
      },
    });
    // The overlay opens in the chosen workspace; IMP-03 hands the staff session back to its console.
    await tx.session.update({ where: { id: staff.session.id }, data: { activeWorkspace: workspace.key } });
    await audit(tx, {
      actor: actorOf(staff),
      action: "impersonation.started",
      entityType: "ImpersonationSession",
      entityId: created.id,
      after: { active: true, readOnly: true, expiresAt: created.expiresAt.toISOString() },
      metadata: { targetUserId: t.id, targetEmail: t.email, workspace: workspace.key, reason: input.reason },
      meta,
    });
    return created;
  });
  return dto(row, staff, { id: t.id, name: t.name, email: t.email, type: workspace.kind as TargetKind }, workspace);
}

/** IMP-02: the caller's active, unexpired session (the overlay resolved it) or null. */
export async function currentImpersonation(staff: SessionContext) {
  const imp = staff.impersonation;
  if (!imp) return null;
  const t = await loadTarget(imp.targetUserId);
  const ws = targetWorkspaces(t);
  const workspace = ws.find((w) => w.key === staff.session.activeWorkspace) ?? ws[0] ?? null;
  return dto(imp, staff, { id: t.id, name: t.name, email: t.email, type: (workspace?.kind ?? "buyer") as TargetKind }, workspace);
}

/** IMP-03: ends the caller's session; idempotent (204 and no audit row when nothing is open). */
export async function endImpersonation(staff: SessionContext, meta: RequestMeta): Promise<void> {
  const open = await db().impersonationSession.findMany({ where: { staffId: staff.user.id, endedAt: null }, select: { id: true } });
  let ended = false;
  for (const o of open) ended = (await endImpersonationRow(o.id, staff, "ended_by_staff", meta)) || ended;
  if (ended) {
    // Back to the console: clear the target workspace so ME-01 resolves the staff default again.
    await db().session.updateMany({ where: { id: staff.session.id }, data: { activeWorkspace: null } });
  }
}
