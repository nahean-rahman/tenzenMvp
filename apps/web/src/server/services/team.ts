// TEAM-01..05, TEAM-07 (supplier team, WF-037), BTEAM-01..06 (buyer team, WF-029 /buyer/settings/team, CTO decision D5) and TEAM-06/08/09 (invitation acceptance for supplier, buyer and staff
// invitations; route /auth/invite/[token], CTO decision 4).
// Tokens: 32 random bytes (base64url) e-mailed once; only the SHA-256 is stored; single use (accept flips the row
// from pending in a conditional update); expiry 7 days (BR-ACC-06, proposed default B-29); resend rotates the token.
// Ownership: team endpoints act only on the caller's own supplier or buyer company; another company's member or
// invitation is 404.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Prisma, type DbOrTx } from "@tenzen/db";
import {
  PASSWORD_EQUALS_EMAIL_MESSAGE,
  passwordEqualsEmail,
  can,
  effectiveInvitationStatus,
  roleLabel,
  workspacesFor,
  type InvitationRegisterInput,
  type BuyerRole,
  type InvitationStatusValue,
  type MembershipRole,
  type StaffRole,
  type Workspace,
} from "@tenzen/shared";
import { actorOf, audit, transition, type RequestMeta } from "../audit";
import { getAuthPolicy } from "../auth";
import { primaryBaseUrl } from "../base-url";
import { now } from "../clock";
import { db } from "../db";
import { invitationEmail, sendEmail } from "../email";
import { conflict, forbidden, notFound, validationFailed } from "../http/errors";
import { hashPassword } from "../password";
import type { SessionContext } from "../session";
import { membershipDto } from "./me";
import { supplierMembership } from "./supplier-company";
import { assertSuspendedSupplierMayWrite } from "./supplier-suspension";

/** BR-ACC-06 (proposed default, B-29): invitations expire after 7 days; resend renews. */
export const INVITATION_TTL_DAYS = 7;
const DAY_MS = 86_400_000;

type InviteRow = Prisma.TeamInviteGetPayload<{
  include: {
    invitedBy: { select: { id: true; name: true } };
    supplierCompany: { select: { id: true; publicId: true; legalName: true; brandName: true } };
    buyerCompany: { select: { id: true; publicId: true; name: true } };
  };
}>;
const inviteInclude = {
  invitedBy: { select: { id: true, name: true } },
  supplierCompany: { select: { id: true, publicId: true, legalName: true, brandName: true } },
  buyerCompany: { select: { id: true, publicId: true, name: true } },
} as const;

export function hashInvitationToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function newInvitationToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, tokenHash: hashInvitationToken(token) };
}

const inviteUrl = (token: string) => `${primaryBaseUrl()}/auth/invite/${token}`;
/** Staff invitations (AUSR-09/13) use the same acceptance route (CTO decision 4, M-8). */
export const staffInviteUrl = inviteUrl;
const kindOf = (i: { companyKind: "buyer" | "supplier" | null }) => i.companyKind ?? ("staff" as const);
const statusOf = (i: { status: InvitationStatusValue; expiresAt: Date }) => effectiveInvitationStatus(i.status, i.expiresAt, now());
const companyNameOf = (i: InviteRow) =>
  i.supplierCompany ? (i.supplierCompany.brandName ?? i.supplierCompany.legalName) : (i.buyerCompany?.name ?? null);

/**
 * Every staff role of a staff invitation (AUSR-09 may invite with several): `team_invites.staff_roles`, whose first
 * element is the compatibility column `staff_role` (team_invites_staff_roles_ck). Company invitations have none.
 */
export function staffRolesOf(i: { staffRole: StaffRole | null; staffRoles: StaffRole[] }): StaffRole[] {
  if (i.staffRoles.length) return [...new Set(i.staffRoles)];
  return i.staffRole ? [i.staffRole] : [];
}

export function invitationDto(i: InviteRow) {
  return {
    id: i.id,
    email: i.email,
    kind: kindOf(i),
    role: i.role,
    staffRoles: staffRolesOf(i),
    status: statusOf(i),
    invitedBy: { id: i.invitedBy.id, name: i.invitedBy.name, kind: "user" as const, role: null },
    expiresAt: i.expiresAt.toISOString(),
    createdAt: i.createdAt.toISOString(),
  };
}

async function sendInvitationEmail(i: InviteRow, token: string, inviterName: string) {
  const role = i.staffRole ? roleLabel(i.staffRole) : roleLabel(i.role ?? "viewer");
  await sendEmail({
    to: i.email,
    ...invitationEmail({ inviterName, companyName: companyNameOf(i), roleLabel: role, url: inviteUrl(token), days: INVITATION_TTL_DAYS }),
  });
}

// ---- Company scope (supplier TEAM-*, buyer BTEAM-*, CTO decision D5) ----------------------------------------------
// Both teams share one implementation; the scope names the company kind and the caller's company. Ownership: rows are
// always filtered by the scope, so another company's member or invitation is 404.

interface TeamScope {
  kind: "buyer" | "supplier";
  companyId: string;
  companyPublicId: string;
}

function supplierScope(ctx: SessionContext): TeamScope {
  const m = supplierMembership(ctx);
  return { kind: "supplier", companyId: m.companyId, companyPublicId: m.companyPublicId };
}

/** The caller's buyer company (one buyer membership per user, BR-ACC-05); none → 403 like a missing key. */
export function buyerMembership(ctx: SessionContext) {
  const m = ctx.memberships.find((x) => x.companyKind === "buyer");
  if (!m) throw forbidden("missing_permission");
  return m;
}

function buyerScope(ctx: SessionContext): TeamScope {
  const m = buyerMembership(ctx);
  return { kind: "buyer", companyId: m.companyId, companyPublicId: m.companyPublicId };
}

function scopeWhere(s: TeamScope) {
  return s.kind === "supplier"
    ? { companyKind: "supplier" as const, supplierCompanyId: s.companyId }
    : { companyKind: "buyer" as const, buyerCompanyId: s.companyId };
}

/** Locks the company's owner rows so two concurrent demotions/removals cannot both pass the last-owner check. */
async function lockOwners(tx: DbOrTx, s: TeamScope): Promise<void> {
  if (s.kind === "supplier") {
    await tx.$queryRaw`SELECT id FROM memberships WHERE supplier_company_id = ${s.companyId}::uuid AND role = 'owner' FOR UPDATE`;
  } else {
    await tx.$queryRaw`SELECT id FROM memberships WHERE buyer_company_id = ${s.companyId}::uuid AND role = 'owner' FOR UPDATE`;
  }
}

// ---- TEAM-01 / BTEAM-01 -------------------------------------------------------------------------------------------

async function listTeam(s: TeamScope) {
  const [members, invites] = await Promise.all([
    db().membership.findMany({
      where: { ...scopeWhere(s), user: { deletedAt: null } },
      include: { user: { select: { id: true, name: true, email: true, lastLoginAt: true } } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
    db().teamInvite.findMany({
      where: { ...scopeWhere(s), status: { in: ["pending", "expired"] } },
      include: inviteInclude,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    }),
  ]);
  return {
    members: members.map(memberDto),
    invitations: invites.map((i) => invitationDto(i)),
  };
}

export async function listSupplierTeam(ctx: SessionContext) {
  return listTeam(supplierScope(ctx));
}

/** BTEAM-01: every buyer role views the team; `canManage` mirrors buyer.team.manage for the caller's company. */
export async function listBuyerTeam(ctx: SessionContext) {
  const s = buyerScope(ctx);
  const team = await listTeam(s);
  return { ...team, canManage: can(ctx.principal, "buyer.team.manage", { buyerCompanyId: s.companyId }) };
}

function memberDto(x: { id: string; role: MembershipRole; createdAt: Date; user: { id: string; name: string; email: string; lastLoginAt: Date | null } }) {
  return {
    membershipId: x.id,
    userId: x.user.id,
    name: x.user.name,
    email: x.user.email,
    role: x.role,
    joinedAt: x.createdAt.toISOString(),
    lastActiveAt: x.user.lastLoginAt ? x.user.lastLoginAt.toISOString() : null,
  };
}

// ---- TEAM-02 / BTEAM-02 -------------------------------------------------------------------------------------------

async function inviteMember(ctx: SessionContext, s: TeamScope, input: { email: string; role: Exclude<MembershipRole, "owner"> }, meta: RequestMeta) {
  const email = input.email.toLowerCase();
  const actor = actorOf(ctx, s.kind);
  const { token, tokenHash } = newInvitationToken();
  const invite = await db().$transaction(async (tx) => {
    const member = await tx.membership.count({
      where: { ...scopeWhere(s), user: { email, deletedAt: null } },
    });
    if (member) throw conflict("already_exists", "This person is already a member of your team.");
    const pending = await tx.teamInvite.findFirst({
      where: { ...scopeWhere(s), email, status: "pending", expiresAt: { gt: now() } },
      select: { id: true },
    });
    if (pending) throw conflict("already_exists", "An invitation is already pending for this email. Resend it instead.", { invitationId: pending.id });
    const at = now();
    const row = await tx.teamInvite.create({
      data: {
        id: randomUUID(),
        ...scopeWhere(s),
        email,
        role: input.role,
        tokenHash,
        status: "pending",
        invitedById: ctx.user.id,
        expiresAt: new Date(at.getTime() + INVITATION_TTL_DAYS * DAY_MS),
        sendCount: 1,
        lastSentAt: at,
      },
      include: inviteInclude,
    });
    await audit(tx, {
      actor,
      action: "invitation.created",
      entityType: "Invitation",
      entityId: row.id,
      entityPublicId: s.companyPublicId,
      after: { email, role: input.role, kind: s.kind, expiresAt: row.expiresAt.toISOString() },
      meta,
    });
    return row;
  });
  await sendInvitationEmail(invite, token, ctx.user.name);
  return invitationDto(invite);
}

export async function inviteSupplierMember(
  ctx: SessionContext,
  input: { email: string; role: Exclude<MembershipRole, "owner"> },
  meta: RequestMeta,
) {
  await assertSuspendedSupplierMayWrite(ctx, "team"); // BR-SUP-06 (FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS)
  return inviteMember(ctx, supplierScope(ctx), input, meta);
}

/** BTEAM-02: `manager` or `viewer` (the owner role is not invitable, BR-ACC-11). */
export async function inviteBuyerMember(ctx: SessionContext, input: { email: string; role: "manager" | "viewer" }, meta: RequestMeta) {
  return inviteMember(ctx, buyerScope(ctx), input, meta);
}

// ---- TEAM-03 / TEAM-04 / BTEAM-03 / BTEAM-04 ------------------------------------------------------------------------

async function findMember(tx: DbOrTx, s: TeamScope, membershipId: string) {
  const row = await tx.membership.findFirst({
    where: { id: membershipId, ...scopeWhere(s) },
    include: { user: { select: { id: true, name: true, email: true, lastLoginAt: true } } },
  });
  if (!row) throw notFound("Team member");
  return row;
}

async function assertNotLastOwner(tx: DbOrTx, s: TeamScope, membershipId: string) {
  const others = await tx.membership.count({
    where: { ...scopeWhere(s), role: "owner", id: { not: membershipId } },
  });
  if (others === 0) throw conflict("last_owner", "A company needs at least one Owner. Make someone else Owner first.");
}

async function updateMember(ctx: SessionContext, s: TeamScope, membershipId: string, role: MembershipRole, meta: RequestMeta) {
  return db().$transaction(async (tx) => {
    await lockOwners(tx, s);
    const row = await findMember(tx, s, membershipId);
    if (row.role === role) return memberDto(row);
    if (row.role === "owner") await assertNotLastOwner(tx, s, row.id);
    const updated = await tx.membership.update({
      where: { id: row.id },
      data: { role },
      include: { user: { select: { id: true, name: true, email: true, lastLoginAt: true } } },
    });
    await audit(tx, {
      actor: actorOf(ctx, s.kind),
      action: "membership.role_changed",
      entityType: "Membership",
      entityId: row.id,
      entityPublicId: s.companyPublicId,
      before: { userId: row.userId, role: row.role },
      after: { userId: row.userId, role },
      meta,
    });
    return memberDto(updated);
  });
}

async function removeMember(ctx: SessionContext, s: TeamScope, membershipId: string, meta: RequestMeta) {
  await db().$transaction(async (tx) => {
    await lockOwners(tx, s);
    const row = await findMember(tx, s, membershipId);
    if (row.role === "owner") await assertNotLastOwner(tx, s, row.id);
    await tx.membership.delete({ where: { id: row.id } });
    await audit(tx, {
      actor: actorOf(ctx, s.kind),
      action: "membership.removed",
      entityType: "Membership",
      entityId: row.id,
      entityPublicId: s.companyPublicId,
      before: { userId: row.userId, email: row.user.email, role: row.role },
      meta,
    });
  });
}

export async function updateSupplierMember(ctx: SessionContext, membershipId: string, role: MembershipRole, meta: RequestMeta) {
  await assertSuspendedSupplierMayWrite(ctx, "team"); // BR-SUP-06 (FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS)
  return updateMember(ctx, supplierScope(ctx), membershipId, role, meta);
}

export async function removeSupplierMember(ctx: SessionContext, membershipId: string, meta: RequestMeta) {
  await assertSuspendedSupplierMayWrite(ctx, "team"); // BR-SUP-06 (FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS)
  return removeMember(ctx, supplierScope(ctx), membershipId, meta);
}

/** BTEAM-03: one role per membership (BR-ACC-03); the last Owner can't be demoted (BR-ACC-04 default, B-29). */
export async function updateBuyerMember(ctx: SessionContext, membershipId: string, role: BuyerRole, meta: RequestMeta) {
  return updateMember(ctx, buyerScope(ctx), membershipId, role, meta);
}

/** BTEAM-04: ends the membership; the last Owner can't be removed. */
export async function removeBuyerMember(ctx: SessionContext, membershipId: string, meta: RequestMeta) {
  return removeMember(ctx, buyerScope(ctx), membershipId, meta);
}

// ---- TEAM-05 / TEAM-07 / BTEAM-05 / BTEAM-06 ------------------------------------------------------------------------

async function findCompanyInvite(tx: DbOrTx, s: TeamScope, invitationId: string) {
  const row = await tx.teamInvite.findFirst({
    where: { id: invitationId, ...scopeWhere(s) },
    include: inviteInclude,
  });
  if (!row) throw notFound("Invitation");
  return row;
}

async function revokeInvitation(ctx: SessionContext, s: TeamScope, invitationId: string, meta: RequestMeta) {
  await db().$transaction(async (tx) => {
    const row = await findCompanyInvite(tx, s, invitationId);
    const from = statusOf(row);
    await transition(tx, {
      entity: "invitation",
      entityId: row.id,
      entityPublicId: s.companyPublicId,
      from,
      to: "revoked",
      action: "revoke",
      actor: actorOf(ctx, s.kind),
      before: { email: row.email },
      meta,
    });
    const r = await tx.teamInvite.updateMany({
      where: { id: row.id, status: "pending" },
      data: { status: "revoked", revokedAt: now() },
    });
    if (r.count !== 1) throw conflict("invalid_state_transition", "This invitation is no longer pending.", { currentStatus: from, attemptedAction: "revoke" });
  });
}

async function resendInvitation(ctx: SessionContext, s: TeamScope, invitationId: string, meta: RequestMeta) {
  const { token, tokenHash } = newInvitationToken();
  const updated = await db().$transaction(async (tx) => {
    const row = await findCompanyInvite(tx, s, invitationId);
    const from = statusOf(row);
    const actor = actorOf(ctx, s.kind);
    const at = now();
    const expiresAt = new Date(at.getTime() + INVITATION_TTL_DAYS * DAY_MS);
    if (from === "pending") {
      await audit(tx, {
        actor,
        action: "invitation.resent",
        entityType: "Invitation",
        entityId: row.id,
        entityPublicId: s.companyPublicId,
        before: { status: from, expiresAt: row.expiresAt.toISOString(), sendCount: row.sendCount },
        after: { status: "pending", expiresAt: expiresAt.toISOString(), sendCount: row.sendCount + 1 },
        meta,
      });
    } else {
      // expired → pending is legal; accepted / revoked throw invalid_state_transition (409).
      await transition(tx, {
        entity: "invitation",
        entityId: row.id,
        entityPublicId: s.companyPublicId,
        from,
        to: "pending",
        action: "resend",
        actor,
        before: { expiresAt: row.expiresAt.toISOString(), sendCount: row.sendCount },
        after: { expiresAt: expiresAt.toISOString(), sendCount: row.sendCount + 1 },
        meta,
      });
    }
    const r = await tx.teamInvite.updateMany({
      where: { id: row.id, status: { in: ["pending", "expired"] }, tokenHash: row.tokenHash },
      data: { tokenHash, status: "pending", expiresAt, sendCount: { increment: 1 }, lastSentAt: at },
    });
    if (r.count !== 1) throw conflict("invalid_state_transition", "This invitation changed meanwhile.", { currentStatus: from, attemptedAction: "resend" });
    return tx.teamInvite.findUniqueOrThrow({ where: { id: row.id }, include: inviteInclude });
  });
  await sendInvitationEmail(updated, token, ctx.user.name);
  return invitationDto(updated);
}

export async function revokeSupplierInvitation(ctx: SessionContext, invitationId: string, meta: RequestMeta) {
  await assertSuspendedSupplierMayWrite(ctx, "team"); // BR-SUP-06 (FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS)
  return revokeInvitation(ctx, supplierScope(ctx), invitationId, meta);
}

export async function resendSupplierInvitation(ctx: SessionContext, invitationId: string, meta: RequestMeta) {
  await assertSuspendedSupplierMayWrite(ctx, "team"); // BR-SUP-06 (FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS)
  return resendInvitation(ctx, supplierScope(ctx), invitationId, meta);
}

/** BTEAM-05: only a pending, unexpired invitation can be revoked (409 invalid_state_transition otherwise). */
export async function revokeBuyerInvitation(ctx: SessionContext, invitationId: string, meta: RequestMeta) {
  return revokeInvitation(ctx, buyerScope(ctx), invitationId, meta);
}

/** BTEAM-06 (mirrors TEAM-07, BR-ACC-06 default B-29): new token, new 7-day expiry, new e-mail; not idempotent. */
export async function resendBuyerInvitation(ctx: SessionContext, invitationId: string, meta: RequestMeta) {
  return resendInvitation(ctx, buyerScope(ctx), invitationId, meta);
}

// ---- TEAM-08 / TEAM-06 / TEAM-09 ---------------------------------------------------------------------------------

async function findByToken(tx: DbOrTx, token: string): Promise<InviteRow> {
  const row = await tx.teamInvite.findUnique({ where: { tokenHash: hashInvitationToken(token) }, include: inviteInclude });
  if (!row) throw notFound("Invitation");
  return row;
}

function assertPending(i: InviteRow): void {
  const s = statusOf(i);
  if (s === "expired") throw conflict("invitation_expired", "This invitation has expired. Ask for a new one.", { currentStatus: s });
  if (s === "revoked") throw conflict("invitation_revoked", "This invitation was withdrawn.", { currentStatus: s });
  if (s === "accepted") throw conflict("invitation_accepted", "This invitation has already been used.", { currentStatus: s });
}

export async function lookupInvitation(token: string) {
  const i = await findByToken(db(), token);
  const accountExists = (await db().user.count({ where: { email: i.email, deletedAt: null } })) > 0;
  const company = i.supplierCompany
    ? { id: i.supplierCompany.publicId, name: i.supplierCompany.brandName ?? i.supplierCompany.legalName, kind: "supplier" as const }
    : i.buyerCompany
      ? { id: i.buyerCompany.publicId, name: i.buyerCompany.name, kind: "buyer" as const }
      : null;
  return {
    kind: kindOf(i),
    status: statusOf(i),
    email: i.email,
    company,
    role: i.role,
    staffRoles: staffRolesOf(i),
    invitedBy: { name: i.invitedBy.name },
    expiresAt: i.expiresAt.toISOString(),
    accountExists,
    requiresTwoFactorEnrolment: !i.companyKind,
  };
}

interface Joined {
  membership: { id: string; companyKind: "buyer" | "supplier"; companyId: string; companyPublicId: string; companyName: string; role: MembershipRole } | null;
  staffRoles: StaffRole[];
}

/** Applies a pending invitation to `userId` inside `tx` (membership or staff roles) and marks it accepted. */
async function applyInvitation(tx: DbOrTx, i: InviteRow, userId: string, actorRole: string, meta: RequestMeta): Promise<Joined> {
  const actor = { id: userId, role: actorRole };
  await transition(tx, {
    entity: "invitation",
    entityId: i.id,
    entityPublicId: i.supplierCompany?.publicId ?? i.buyerCompany?.publicId ?? null,
    from: "pending",
    to: "accepted",
    action: "accept",
    actor,
    after: { acceptedById: userId },
    meta,
  });
  // Single use: only one caller can flip the row from pending.
  const r = await tx.teamInvite.updateMany({
    where: { id: i.id, status: "pending", tokenHash: i.tokenHash, expiresAt: { gt: now() } },
    data: { status: "accepted", acceptedAt: now(), acceptedById: userId },
  });
  if (r.count !== 1) throw conflict("invitation_accepted", "This invitation has already been used.", { currentStatus: "accepted" });

  if (i.companyKind) {
    const kind = i.companyKind;
    const companyId = kind === "supplier" ? i.supplierCompanyId! : i.buyerCompanyId!;
    try {
      const mem = await tx.membership.create({
        data: {
          id: randomUUID(),
          userId,
          companyKind: kind,
          ...(kind === "supplier" ? { supplierCompanyId: companyId } : { buyerCompanyId: companyId }),
          role: i.role!,
        },
      });
      const publicId = i.supplierCompany?.publicId ?? i.buyerCompany?.publicId ?? "";
      await audit(tx, {
        actor,
        action: "membership.created",
        entityType: "Membership",
        entityId: mem.id,
        entityPublicId: publicId,
        after: { userId, companyKind: kind, role: i.role, invitationId: i.id },
        meta,
      });
      return {
        membership: { id: mem.id, companyKind: kind, companyId, companyPublicId: publicId, companyName: companyNameOf(i) ?? "", role: i.role! },
        staffRoles: [],
      };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        throw conflict("already_exists", `You already belong to a ${kind} company.`);
      }
      throw e;
    }
  }
  const before = (await tx.staffRoleAssignment.findMany({ where: { userId }, select: { role: true } })).map((x) => x.role);
  const invited = staffRolesOf(i);
  await tx.staffRoleAssignment.createMany({
    skipDuplicates: true,
    data: invited.map((role) => ({ id: randomUUID(), userId, role, grantedById: i.invitedById })),
  });
  const after = [...new Set([...before, ...invited])];
  await audit(tx, {
    actor,
    action: "staff.roles_changed",
    entityType: "User",
    entityId: userId,
    before: { roles: before },
    after: { roles: after },
    metadata: { invitationId: i.id, grantedById: i.invitedById },
    meta,
  });
  return { membership: null, staffRoles: after };
}

function workspaceFor(joined: Joined, staffNoSupportAdmin: boolean): Workspace {
  const list = workspacesFor(
    {
      memberships: joined.membership
        ? [{ companyKind: joined.membership.companyKind, companyPublicId: joined.membership.companyPublicId, companyName: joined.membership.companyName, role: joined.membership.role }]
        : [],
      staffRoles: joined.staffRoles,
    },
    { supportNoAdminConsole: staffNoSupportAdmin },
  );
  const ws = joined.membership ? list.find((w) => w.kind === joined.membership!.companyKind) : (list.find((w) => w.kind === "admin") ?? list.find((w) => w.kind === "support"));
  if (!ws) throw new Error("no workspace for an accepted invitation");
  return ws;
}

export async function acceptInvitation(ctx: SessionContext, token: string, meta: RequestMeta) {
  const i = await findByToken(db(), token);
  if (!ctx.user.emailVerified) throw forbidden("email_not_verified", "Verify your email address first.");
  if (ctx.user.email.toLowerCase() !== i.email.toLowerCase()) {
    throw forbidden("invitation_email_mismatch", "This invitation was sent to a different email address. Sign in with that account.");
  }
  assertPending(i);
  if (i.companyKind && ctx.memberships.some((m) => m.companyKind === i.companyKind)) {
    throw conflict("already_exists", `You already belong to a ${i.companyKind} company.`);
  }
  // BR-ACC-05 (proposed, B-29): staff hold no company — only while FF_STAFF_NO_COMPANY is on.
  if (i.companyKind && ctx.isStaff && ctx.rules.staffNoCompany) {
    throw forbidden("staff_account", "Staff accounts can't join a company.");
  }
  const actorRole = i.companyKind ? `${i.companyKind}:${i.role}` : `staff:${i.staffRole}`;
  const joined = await db().$transaction(async (tx) => {
    const j = await applyInvitation(tx, i, ctx.user.id, actorRole, meta);
    if (j.membership) {
      const ws = workspaceFor(j, ctx.rules.supportNoAdminConsole);
      await tx.session.update({ where: { id: ctx.session.id }, data: { activeWorkspace: ws.key } });
    }
    return j;
  });
  return {
    membership: joined.membership
      ? membershipDto({
          ...joined.membership,
          companyStatus: null,
          verificationLevel: null,
        })
      : null,
    staffRoles: joined.staffRoles,
    workspace: workspaceFor(joined, ctx.rules.supportNoAdminConsole),
  };
}

export async function registerFromInvitation(input: InvitationRegisterInput, meta: RequestMeta) {
  const i = await findByToken(db(), input.token);
  assertPending(i);
  const policy = await getAuthPolicy();
  if (input.password.length < policy.passwordMinLength) {
    throw validationFailed([
      { path: "password", code: "too_small", message: `Use at least ${policy.passwordMinLength} characters.` },
    ]);
  }
  // BR-AUTH-12 (FF_AUTH_POLICY): never the invited e-mail. The invitee already holds the token, so this tells nothing new.
  if (policy.passwordNotEmail && passwordEqualsEmail(input.password, i.email)) {
    throw validationFailed([{ path: "password", code: "password_equals_email", message: PASSWORD_EQUALS_EMAIL_MESSAGE }]);
  }
  if ((await db().user.count({ where: { email: i.email } })) > 0) {
    throw conflict("account_exists", "An account already exists for this email. Sign in to accept the invitation.");
  }
  const passwordHash = await hashPassword(input.password);
  const userId = randomUUID();
  const kind = kindOf(i);
  try {
    await db().$transaction(async (tx) => {
      const at = now();
      await tx.user.create({
        data: {
          id: userId,
          email: i.email,
          name: input.name,
          phone: input.phone ?? null,
          // The single-use token e-mailed to this address proves the mailbox.
          emailVerified: true,
          status: "active",
          termsAcceptedAt: at,
          signupAccountType: i.companyKind,
        },
      });
      await tx.account.create({
        data: { id: randomUUID(), accountId: userId, providerId: "credential", userId, password: passwordHash },
      });
      await audit(tx, {
        actor: { id: userId, role: "self" },
        action: "user.signed_up",
        entityType: "User",
        entityId: userId,
        after: { via: "invitation", invitationId: i.id, kind, emailVerified: true },
        meta,
      });
      await applyInvitation(tx, i, userId, i.companyKind ? `${i.companyKind}:${i.role}` : `staff:${i.staffRole}`, meta);
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      throw conflict("account_exists", "An account already exists for this email. Sign in to accept the invitation.");
    }
    throw e;
  }
  return {
    userId,
    email: i.email,
    kind,
    next: kind === "staff" ? ("staff_sign_in" as const) : ("sign_in" as const),
    requiresTwoFactorEnrolment: kind === "staff",
  };
}

