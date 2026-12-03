// ROLE-01…04 (T5-12; `/admin/settings/roles`, 06 §14; BR-ADM-04, CTO D12, ADR-011 item 11): the permission matrix and
// custom roles. `admin.settings.roles` (Super Admin) at the route.
// - System roles are spec 12's and stay read-only (no id here, so PATCH / DELETE on them is 404).
// - A custom role holds only CUSTOM_ROLE_ASSIGNABLE_KEYS: staff-workspace keys, never `admin.users.impersonate`
//   (CLAUDE.md: impersonation is Super Admin and Support only) nor the console access keys → 422
//   `permission_not_assignable`; an unknown key → 422 `unknown_permission`. The DB CHECK backs the impersonate refusal.
// - Assignees must be active users who already hold a system staff role (422 `not_staff`), so staff 2FA and the
//   30-minute idle timeout apply unchanged. This is a cross-table rule the database cannot enforce: it is checked here,
//   inside the write transaction. session.ts additionally grants custom keys to staff principals only.
// - Name unique ignoring case and surrounding blanks (409 `already_exists`, backed by `custom_roles_name_uq`);
//   ROLE-03 uses ADR-005 `version` (409 `stale_version`); ROLE-04 refuses a role still assigned (409 `role_in_use`).
// - Every write: BR-IMP-02 gate first (`assertWriteAllowed`), one transaction, audit row with before / after keys.
import { Prisma } from "@tenzen/db";
import {
  PERMISSION_KEYS,
  STAFF_ROLES,
  isCustomRoleAssignableKey,
  isPermissionKey,
  keysForRole,
  type CustomRoleCreateInput,
  type CustomRoleUpdateInput,
  type RoleCode,
} from "@tenzen/shared";
import { actorOf, audit, type RequestMeta } from "../audit";
import { bumpVersion, versionedUpdate } from "../concurrency";
import { db } from "../db";
import { conflict, notFound, validationFailed, type ValidationIssue } from "../http/errors";
import { assertWriteAllowed } from "../http/write-gate";
import type { SessionContext } from "../session";

type Tx = Prisma.TransactionClient;

const roleInclude = {
  permissions: { select: { permissionKey: true }, orderBy: { permissionKey: "asc" } },
  assignments: { select: { userId: true }, orderBy: { createdAt: "asc" } },
  updatedBy: { select: { id: true, name: true } },
} satisfies Prisma.CustomRoleInclude;
type RoleRow = Prisma.CustomRoleGetPayload<{ include: typeof roleInclude }>;

export function customRoleDto(r: RoleRow) {
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    permissions: r.permissions.map((p) => p.permissionKey),
    assignedUserIds: r.assignments.map((a) => a.userId),
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    updatedBy: r.updatedBy ? { id: r.updatedBy.id, name: r.updatedBy.name, kind: "staff" as const, role: null } : null,
    version: r.version,
  };
}

/** Prefix group of a key (`admin.finance.view` → `admin.finance`). */
const areaOf = (key: string) => key.split(".").slice(0, 2).join(".");

/** ROLE-01: the seven system roles (read-only), the custom roles and the staff keys with whether a custom role may hold them. */
export async function roleMatrix() {
  const roles = await db().customRole.findMany({ include: roleInclude, orderBy: [{ name: "asc" }, { id: "asc" }] });
  return {
    systemRoles: STAFF_ROLES.map((role) => ({
      role,
      permissions: [...keysForRole(`staff.${role}` as RoleCode)].sort(),
      editable: false,
    })),
    customRoles: roles.map(customRoleDto),
    permissionKeys: PERMISSION_KEYS.filter((k) => k.startsWith("admin.") || k.startsWith("support.")).map((key) => ({
      key,
      area: areaOf(key),
      assignable: isCustomRoleAssignableKey(key),
    })),
  };
}

/** 422 for keys a custom role may not hold; returns the keys sorted. */
export function checkPermissionKeys(keys: readonly string[]): string[] {
  const issues: ValidationIssue[] = [];
  keys.forEach((k, i) => {
    if (!isPermissionKey(k)) {
      issues.push({ path: `permissions.${i}`, code: "unknown_permission", message: `${k} is not a permission key.` });
    } else if (!isCustomRoleAssignableKey(k)) {
      issues.push({
        path: `permissions.${i}`,
        code: "permission_not_assignable",
        message:
          k === "admin.users.impersonate"
            ? "Impersonation is limited to Super Admin and Support and can't be given through a custom role."
            : `${k} can't be given through a custom role.`,
      });
    }
  });
  if (issues.length) throw validationFailed(issues);
  return [...keys].sort();
}

/** The cross-table rule: every assignee is an active, non-deleted user holding a system staff role (422 `not_staff`). */
async function assertStaffAssignees(tx: Tx, userIds: readonly string[]): Promise<void> {
  if (!userIds.length) return;
  const users = await tx.user.findMany({
    where: { id: { in: [...userIds] }, deletedAt: null, status: "active", staffRoles: { some: {} } },
    select: { id: true },
  });
  const ok = new Set(users.map((u) => u.id));
  const issues = userIds.flatMap((id, i) =>
    ok.has(id)
      ? []
      : [{ path: `assignedUserIds.${i}`, code: "not_staff", message: "Custom roles can only be given to active staff members." }],
  );
  if (issues.length) throw validationFailed(issues);
}

/** 409 `already_exists` when another role has the name (case and outer blanks ignored). */
async function assertNameFree(tx: Tx, name: string, exceptId?: string): Promise<void> {
  const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT id FROM custom_roles WHERE lower(btrim(name)) = lower(btrim(${name}))
    ${exceptId ? Prisma.sql`AND id <> ${exceptId}::uuid` : Prisma.empty} LIMIT 1`);
  if (rows.length) throw conflict("already_exists", "Another role already uses this name.");
}

const isUniqueViolation = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

function snapshot(r: { name: string; description: string | null; permissions: string[]; assignedUserIds: string[] }) {
  return { name: r.name, description: r.description, permissions: r.permissions, assignedUserIds: r.assignedUserIds };
}

async function loadRole(tx: Tx, id: string): Promise<RoleRow> {
  const r = await tx.customRole.findUnique({ where: { id }, include: roleInclude });
  if (!r) throw notFound("Role");
  return r;
}

/** ROLE-02 */
export async function createCustomRole(ctx: SessionContext, input: CustomRoleCreateInput, meta: RequestMeta) {
  assertWriteAllowed(ctx);
  const permissions = checkPermissionKeys(input.permissions);
  const assignees = input.assignedUserIds ?? [];
  try {
    const role = await db().$transaction(async (tx) => {
      await assertNameFree(tx, input.name);
      await assertStaffAssignees(tx, assignees);
      const created = await tx.customRole.create({
        data: {
          name: input.name.trim(),
          description: input.description?.trim() || null,
          createdById: ctx.user.id,
          updatedById: ctx.user.id,
          permissions: { create: permissions.map((permissionKey) => ({ permissionKey })) },
          assignments: { create: assignees.map((userId) => ({ userId, grantedById: ctx.user.id })) },
        },
        include: roleInclude,
      });
      const dto = customRoleDto(created);
      await audit(tx, {
        actor: actorOf(ctx),
        action: "custom_role.created",
        entityType: "CustomRole",
        entityId: created.id,
        after: snapshot(dto),
        meta,
      });
      return dto;
    });
    return role;
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict("already_exists", "Another role already uses this name.");
    throw e;
  }
}

/** ROLE-03: replaces the fields sent; `version` guards the whole write (ADR-005). */
export async function updateCustomRole(ctx: SessionContext, id: string, input: CustomRoleUpdateInput, meta: RequestMeta) {
  assertWriteAllowed(ctx);
  const permissions = input.permissions ? checkPermissionKeys(input.permissions) : undefined;
  try {
    return await db().$transaction(async (tx) => {
      const current = await loadRole(tx, id);
      const before = customRoleDto(current);
      if (input.name !== undefined) await assertNameFree(tx, input.name, id);
      if (input.assignedUserIds) {
        // Only new assignees must pass the staff check; keeping an existing one never fails the update.
        const existing = new Set(before.assignedUserIds);
        await assertStaffAssignees(tx, input.assignedUserIds.filter((u) => !existing.has(u)));
      }
      await versionedUpdate({
        what: "role",
        expected: input.version,
        update: () =>
          tx.customRole.updateMany({
            where: { id, version: input.version },
            data: {
              ...(input.name !== undefined ? { name: input.name.trim() } : {}),
              ...(input.description !== undefined ? { description: input.description?.trim() || null } : {}),
              updatedById: ctx.user.id,
              ...bumpVersion,
            },
          }),
        current: async () => (await tx.customRole.findUnique({ where: { id }, select: { version: true } }))?.version ?? null,
      });
      if (permissions) {
        await tx.customRolePermission.deleteMany({ where: { customRoleId: id, permissionKey: { notIn: permissions } } });
        await tx.customRolePermission.createMany({
          data: permissions.map((permissionKey) => ({ customRoleId: id, permissionKey })),
          skipDuplicates: true,
        });
      }
      if (input.assignedUserIds) {
        await tx.customRoleAssignment.deleteMany({ where: { customRoleId: id, userId: { notIn: input.assignedUserIds } } });
        await tx.customRoleAssignment.createMany({
          data: input.assignedUserIds.map((userId) => ({ customRoleId: id, userId, grantedById: ctx.user.id })),
          skipDuplicates: true,
        });
      }
      const after = customRoleDto(await loadRole(tx, id));
      await audit(tx, {
        actor: actorOf(ctx),
        action: "custom_role.updated",
        entityType: "CustomRole",
        entityId: id,
        before: snapshot(before),
        after: snapshot(after),
        metadata: { version: after.version },
        meta,
      });
      return after;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict("already_exists", "Another role already uses this name.");
    throw e;
  }
}

/** ROLE-04: only an unassigned role; a second delete is 404. */
export async function deleteCustomRole(ctx: SessionContext, id: string, meta: RequestMeta): Promise<void> {
  assertWriteAllowed(ctx);
  await db().$transaction(async (tx) => {
    // Row lock: a concurrent ROLE-03 assigning users cannot slip in between the check and the delete.
    const locked = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id FROM custom_roles WHERE id = ${id}::uuid FOR UPDATE`);
    if (!locked.length) throw notFound("Role");
    const role = await loadRole(tx, id);
    if (role.assignments.length) {
      throw conflict("role_in_use", "This role is still assigned. Remove it from every staff member first.", {
        assignedUserIds: role.assignments.map((a) => a.userId),
      });
    }
    const dto = customRoleDto(role);
    await tx.customRole.delete({ where: { id } });
    await audit(tx, {
      actor: actorOf(ctx),
      action: "custom_role.deleted",
      entityType: "CustomRole",
      entityId: id,
      before: snapshot(dto),
      meta,
    });
  });
}
