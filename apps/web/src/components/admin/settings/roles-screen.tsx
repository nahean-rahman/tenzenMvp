"use client";
// `/admin/settings/roles` Roles & permissions (06 §14; F-ADM-33; ROLE-01…04; BR-ADM-04, M5 scope §9 D12). The seven
// system roles are spec 12's and read-only (a permission matrix); custom roles bundle existing staff keys and are given
// to active staff on top of their system role (staff 2FA and the 30-minute timeout still apply). Keys a custom role
// can't hold (impersonation, CLAUDE.md; console access) are listed but not offered. Every write is audit-logged.
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Check, Minus, Pencil, Plus, Trash2 } from "lucide-react";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Checkbox,
  ConfirmDialog,
  Drawer,
  EmptyState,
  FormField,
  InlineAlert,
  Input,
  Textarea,
  UnsavedChangesDialog,
  useToast,
} from "@tenzen/ui";
import { formatDate, roleLabel } from "@tenzen/shared";
import { describeFailure, listUsers, type AdminUser } from "@/components/admin/common/api";
import { DetailSkeleton, LoadFailure, PageHeader, useResource } from "@/components/admin/common/ui";
import {
  createCustomRole,
  deleteCustomRole,
  getRoleMatrix,
  updateCustomRole,
  type CustomRole,
  type RoleMatrix,
} from "./api";

const NEXT = "/admin/settings/roles";

/** `admin.finance` → `Admin · Finance`; `support.tickets` → `Support · Tickets`. */
export function areaLabel(area: string): string {
  return area
    .split(".")
    .map((p) => p.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()))
    .join(" · ");
}

/** Keys grouped by area, areas in first-seen order. */
export function groupByArea<T extends { key: string; area: string }>(keys: readonly T[]): [string, T[]][] {
  const out = new Map<string, T[]>();
  for (const k of keys) out.set(k.area, [...(out.get(k.area) ?? []), k]);
  return [...out];
}

export function RolesScreen() {
  const matrix = useResource(getRoleMatrix, []);
  const toast = useToast();
  const [editing, setEditing] = useState<CustomRole | "new" | null>(null);
  const [deleting, setDeleting] = useState<CustomRole | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const res = matrix.res;
  if (res.state === "loading") return <DetailSkeleton label="Loading roles and permissions" />;
  if (res.state === "error") {
    return <LoadFailure failure={res.failure} onRetry={() => void matrix.reload()} resource="roles and permissions" next={NEXT} headingLevel={1} />;
  }
  const m = res.data;
  return (
    <div className="flex flex-col gap-6" data-testid="roles-settings">
      <PageHeader
        title="Roles & Permissions"
        subtitle="System roles are fixed by the permission matrix. Custom roles add existing permissions to staff."
        actions={
          <Button variant="primary" onClick={() => setEditing("new")} data-testid="role-create">
            <Plus aria-hidden="true" size={16} /> Create Custom Role
          </Button>
        }
      />
      {deleteError ? (
        <div data-testid="role-delete-error">
          <InlineAlert tone="error" title="The role was not deleted" onDismiss={() => setDeleteError(null)}>
            {deleteError}
          </InlineAlert>
        </div>
      ) : null}

      <Card data-testid="custom-roles">
        <CardHeader headingLevel="h2" title="Custom roles" subtitle="Given to active staff on top of their system role." />
        {m.customRoles.length === 0 ? (
          <EmptyState
            headingLevel={3}
            title="No custom roles yet"
            description="Create one to give staff a set of existing permissions, for example read-only finance access."
            action={
              <Button variant="secondary" onClick={() => setEditing("new")}>
                Create Custom Role
              </Button>
            }
          />
        ) : (
          <ul className="m-0 flex list-none flex-col divide-y divide-line p-0">
            {m.customRoles.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0" data-testid="custom-role-row">
                <div className="min-w-0 flex-1">
                  <p className="t-body-strong break-words text-ink">{r.name}</p>
                  {r.description ? <p className="t-small break-words text-ink-muted">{r.description}</p> : null}
                  <p className="t-small mt-1 text-ink-muted">
                    {r.permissions.length} {r.permissions.length === 1 ? "permission" : "permissions"} ·{" "}
                    {r.assignedUserIds.length} staff · updated {formatDate(r.updatedAt)}
                    {r.updatedBy ? ` by ${r.updatedBy.name}` : ""}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" size="sm" onClick={() => setEditing(r)} aria-label={`Edit ${r.name}`} data-testid="role-edit">
                    <Pencil aria-hidden="true" size={14} /> Edit
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setDeleteError(null);
                      setDeleting(r);
                    }}
                    aria-label={`Delete ${r.name}`}
                    data-testid="role-delete"
                  >
                    <Trash2 aria-hidden="true" size={14} /> Delete
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <SystemRoleMatrix matrix={m} />

      {editing ? (
        <RoleEditor
          role={editing === "new" ? null : editing}
          matrix={m}
          onClose={() => setEditing(null)}
          onSaved={(saved, created) => {
            setEditing(null);
            toast.toast({ tone: "success", title: created ? `${saved.name} created` : `${saved.name} saved`, description: "Recorded in the audit log." });
            void matrix.reload({ quiet: true });
          }}
          onStale={() => void matrix.reload({ quiet: true })}
        />
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => {
          if (!o) setDeleting(null);
        }}
        title={`Delete ${deleting?.name ?? "this role"}?`}
        description="The role and its permissions are removed. A role still given to staff can't be deleted: remove its staff first."
        confirmLabel="Delete Role"
        tone="danger"
        onConfirm={async () => {
          if (!deleting) return;
          const r = await deleteCustomRole(deleting.id);
          const name = deleting.name;
          setDeleting(null);
          if (r.ok) {
            toast.toast({ tone: "success", title: `${name} deleted`, description: "Recorded in the audit log." });
            void matrix.reload({ quiet: true });
          } else {
            setDeleteError(
              r.reason === "role_in_use"
                ? `${name} is still given to staff. Edit the role and remove its staff first.`
                : describeFailure(r),
            );
          }
        }}
      />
    </div>
  );
}

function SystemRoleMatrix({ matrix }: { matrix: RoleMatrix }) {
  const roles = matrix.systemRoles;
  const held = useMemo(() => new Map(roles.map((r) => [r.role, new Set(r.permissions)])), [roles]);
  const groups = groupByArea(matrix.permissionKeys);
  return (
    <Card data-testid="system-role-matrix">
      <CardHeader
        headingLevel="h2"
        title="System roles"
        subtitle="Read-only: the permission matrix approved for V1 (spec 12). Open an area to see its permissions."
      />
      <div className="flex flex-col gap-2">
        {groups.map(([area, keys]) => (
          <details key={area} className="rounded-md border border-line" data-testid={`matrix-area-${area}`}>
            <summary className="t-body-strong flex min-h-11 cursor-pointer items-center justify-between gap-2 px-3 text-ink">
              <span>{areaLabel(area)}</span>
              <span className="t-small font-normal text-ink-muted">{keys.length} permissions</span>
            </summary>
            <div className="overflow-x-auto border-t border-line">
              <table className="w-full min-w-[720px] border-collapse text-left">
                <caption className="sr-only">Permissions in {areaLabel(area)} by system role</caption>
                <thead>
                  <tr className="border-b border-line">
                    <th scope="col" className="t-label-caps sticky left-0 bg-surface px-3 py-2 text-ink-muted uppercase">
                      Permission
                    </th>
                    {roles.map((r) => (
                      <th key={r.role} scope="col" className="t-label-caps px-2 py-2 text-center text-ink-muted uppercase">
                        {roleLabel(r.role)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {keys.map((k) => (
                    <tr key={k.key} className="border-b border-line last:border-b-0">
                      <th scope="row" className="sticky left-0 bg-surface px-3 py-2 font-normal">
                        <span className="t-mono-caps text-ink [overflow-wrap:anywhere]">{k.key}</span>
                        {!k.assignable ? <span className="t-small block text-ink-muted">Not for custom roles</span> : null}
                      </th>
                      {roles.map((r) => {
                        const on = held.get(r.role)?.has(k.key) ?? false;
                        return (
                          <td key={r.role} className="px-2 py-2 text-center">
                            {on ? (
                              <Check aria-hidden="true" size={16} className="inline text-success-strong" />
                            ) : (
                              <Minus aria-hidden="true" size={16} className="inline text-ink-subtle" />
                            )}
                            <span className="sr-only">{on ? "Granted" : "Not granted"}</span>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        ))}
      </div>
    </Card>
  );
}

/** Every active staff member (AUSR-01, type staff), at most 500. */
async function loadStaff(): Promise<{ ok: true; data: AdminUser[] } | { ok: false; message: string }> {
  const all: AdminUser[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 5; i++) {
    const r = await listUsers({ type: "staff", status: "active", limit: 100, ...(cursor ? { cursor } : {}) });
    if (!r.ok) return { ok: false, message: describeFailure(r, "load") };
    all.push(...r.data.items);
    if (!r.data.nextCursor) break;
    cursor = r.data.nextCursor;
  }
  return { ok: true, data: all };
}

interface RoleDraft {
  name: string;
  description: string;
  permissions: string[];
  assignedUserIds: string[];
}

function RoleEditor({
  role,
  matrix,
  onClose,
  onSaved,
  onStale,
}: {
  role: CustomRole | null;
  matrix: RoleMatrix;
  onClose: () => void;
  onSaved: (r: CustomRole, created: boolean) => void;
  onStale: () => void;
}) {
  const initial: RoleDraft = useMemo(
    () => ({
      name: role?.name ?? "",
      description: role?.description ?? "",
      permissions: [...(role?.permissions ?? [])].sort(),
      assignedUserIds: [...(role?.assignedUserIds ?? [])],
    }),
    [role],
  );
  const [draft, setDraft] = useState<RoleDraft>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [askDiscard, setAskDiscard] = useState(false);
  const [staff, setStaff] = useState<{ state: "loading" } | { state: "ready"; users: AdminUser[] } | { state: "error"; message: string }>({
    state: "loading",
  });
  const nameRef = useRef<HTMLInputElement>(null);
  const dirty = JSON.stringify({ ...draft, permissions: [...draft.permissions].sort() }) !== JSON.stringify(initial);

  useEffect(() => {
    let live = true;
    void loadStaff().then((r) => {
      if (!live) return;
      setStaff(r.ok ? { state: "ready", users: r.data } : { state: "error", message: r.message });
    });
    return () => {
      live = false;
    };
  }, []);

  const assignable = matrix.permissionKeys.filter((k) => k.assignable);
  const groups = groupByArea(assignable);
  const blocked = matrix.permissionKeys.filter((k) => !k.assignable).map((k) => k.key);

  const toggle = (list: "permissions" | "assignedUserIds", value: string, on: boolean) =>
    setDraft((d) => ({ ...d, [list]: on ? [...d[list], value] : d[list].filter((x) => x !== value) }));

  const close = () => {
    if (dirty && !busy) setAskDiscard(true);
    else onClose();
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (draft.name.trim().length < 2) errs.name = "Enter a name of at least 2 characters.";
    if (draft.name.trim().length > 60) errs.name = "Keep the name to 60 characters.";
    if (draft.description.trim().length > 500) errs.description = "Keep the description to 500 characters.";
    if (draft.permissions.length === 0) errs.permissions = "Choose at least one permission.";
    setErrors(errs);
    if (Object.keys(errs).length) {
      setFormError("Check the highlighted fields.");
      if (errs.name) nameRef.current?.focus();
      return;
    }
    setBusy(true);
    setFormError(null);
    const body = {
      name: draft.name.trim(),
      description: draft.description.trim(),
      permissions: [...draft.permissions].sort(),
      assignedUserIds: draft.assignedUserIds,
    };
    const r = role
      ? await updateCustomRole(role.id, { ...body, description: body.description || null, version: role.version })
      : await createCustomRole({ ...body, ...(body.description ? {} : { description: undefined }) });
    setBusy(false);
    if (r.ok) {
      onSaved(r.data, role === null);
      return;
    }
    const fe: Record<string, string> = {};
    for (const i of r.issues) {
      const top = i.path.replace(/^body\./, "").split(".")[0] ?? "";
      if (top) fe[top] ??= i.message;
    }
    if (r.status === 409 && r.reason === "already_exists") fe.name = r.message ?? "Another role already uses this name.";
    setErrors(fe);
    if (r.status === 409 && r.reason === "stale_version") {
      setFormError("Someone else changed this role while you were editing. Close and reopen it to see the latest version.");
      onStale();
    } else {
      setFormError(describeFailure(r));
    }
  };

  return (
    <>
      <Drawer
        open
        onOpenChange={(o) => {
          if (!o) close();
        }}
        title={role ? `Edit ${role.name}` : "Create custom role"}
        description="Custom roles use existing staff permissions only."
        width="lg"
        initialFocus={() => nameRef.current}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={close} disabled={busy}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" form="role-editor" loading={busy} data-testid="role-save">
              {role ? "Save Role" : "Create Role"}
            </Button>
          </div>
        }
      >
        <form id="role-editor" onSubmit={submit} noValidate className="flex flex-col gap-5" data-testid="role-editor">
          {formError ? (
            <InlineAlert tone="error" title="The role was not saved">
              {formError}
            </InlineAlert>
          ) : null}
          <FormField label="Role name" required error={errors.name}>
            <Input
              ref={nameRef}
              value={draft.name}
              onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
              maxLength={60}
              data-testid="role-name"
            />
          </FormField>
          <FormField label="Description" optional error={errors.description}>
            <Textarea
              value={draft.description}
              onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
              maxLength={500}
              rows={2}
              data-testid="role-description"
            />
          </FormField>

          <fieldset className="flex flex-col gap-3" data-testid="role-permissions">
            <legend className="t-body-strong mb-1 text-ink">
              Permissions <span className="text-error-strong">*</span>{" "}
              <span className="t-small font-normal text-ink-muted">({draft.permissions.length} selected)</span>
            </legend>
            {errors.permissions ? (
              <p className="t-small text-error-strong" role="alert">
                {errors.permissions}
              </p>
            ) : null}
            {groups.map(([area, keys]) => (
              <div key={area} className="flex flex-col gap-1 rounded-md border border-line p-3">
                <p className="t-small font-semibold text-ink-muted">{areaLabel(area)}</p>
                {keys.map((k) => (
                  <Checkbox
                    key={k.key}
                    label={<span className="t-mono-caps [overflow-wrap:anywhere]">{k.key}</span>}
                    checked={draft.permissions.includes(k.key)}
                    onCheckedChange={(c) => toggle("permissions", k.key, c === true)}
                  />
                ))}
              </div>
            ))}
            {blocked.length ? (
              <p className="t-small text-ink-muted">
                Not available for custom roles: {blocked.join(", ")}. Impersonation stays with Super Admin and Support.
              </p>
            ) : null}
          </fieldset>

          <fieldset className="flex flex-col gap-2" data-testid="role-assignees">
            <legend className="t-body-strong mb-1 text-ink">
              Staff with this role <span className="t-small font-normal text-ink-muted">(optional)</span>
            </legend>
            {errors.assignedUserIds ? (
              <p className="t-small text-error-strong" role="alert">
                {errors.assignedUserIds}
              </p>
            ) : null}
            {staff.state === "loading" ? (
              <p className="t-small text-ink-muted">Loading staff…</p>
            ) : staff.state === "error" ? (
              <InlineAlert tone="warning" title="We couldn't load the staff list">
                {staff.message} Current assignments are kept when you save.
              </InlineAlert>
            ) : staff.users.length === 0 ? (
              <p className="t-small text-ink-muted">No active staff members.</p>
            ) : (
              staff.users.map((u) => (
                <Checkbox
                  key={u.id}
                  label={
                    <span>
                      {u.name} <span className="text-ink-muted">· {u.roles.map(roleLabel).join(", ") || "Staff"}</span>
                    </span>
                  }
                  checked={draft.assignedUserIds.includes(u.id)}
                  onCheckedChange={(c) => toggle("assignedUserIds", u.id, c === true)}
                />
              ))
            )}
            {staff.state === "ready"
              ? initial.assignedUserIds
                  .filter((id) => !staff.users.some((u) => u.id === id))
                  .map((id) => (
                    <Checkbox
                      key={id}
                      label={
                        <span>
                          <Badge tone="neutral">Inactive</Badge> A staff member who is no longer active. Untick to remove.
                        </span>
                      }
                      checked={draft.assignedUserIds.includes(id)}
                      onCheckedChange={(c) => toggle("assignedUserIds", id, c === true)}
                    />
                  ))
              : null}
          </fieldset>
        </form>
      </Drawer>
      <UnsavedChangesDialog
        open={askDiscard}
        formName={role ? `Edit ${role.name}` : "Create custom role"}
        onKeepEditing={() => setAskDiscard(false)}
        onDiscard={() => {
          setAskDiscard(false);
          onClose();
        }}
      />
    </>
  );
}
