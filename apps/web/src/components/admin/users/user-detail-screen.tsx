"use client";
// WF-060 User detail: profile, memberships, linked records, sessions, recent activity (AUSR-02) and admin actions the
// server allows for this caller (`allowedActions`): suspend / reactivate (AUSR-03/04), reset access (AUSR-05), staff
// roles (AUSR-06), deactivate staff (AUSR-10) and read-only impersonation (IMP-01; Super Admin and Support only,
// BR-IMP-01). Starting a view-as session opens the target's workspace with the read-only banner and End Session.
import Link from "next/link";
import { focusAfter, pickShown } from "@/lib/focus-after";
import { useState, type ReactNode } from "react";
import { Eye, ShieldCheck } from "lucide-react";
import { STAFF_ROLES, roleLabel, type StaffRole } from "@tenzen/shared";
import {
  Badge,
  Breadcrumbs,
  Button,
  Card,
  Checkbox,
  DataTable,
  DateText,
  EmptyState,
  FormField,
  InlineAlert,
  RadioGroup,
  RecordId,
  useToast,
  type Column,
} from "@tenzen/ui";
import {
  deactivateStaff,
  getUser,
  reactivateUser,
  resetAccess,
  setStaffRoles,
  startImpersonation,
  suspendUser,
  type AdminUserDetail,
} from "../common/api";
import {
  DetailSkeleton,
  LoadFailure,
  PageHeader,
  ReasonDialog,
  TYPE_LABEL,
  UserStatusBadge,
  rolesText,
  shortDate,
  useResource,
} from "../common/ui";

type Dialog = "suspend" | "reactivate" | "deactivate" | "reset" | "roles" | "impersonate" | null;

const ACTIVITY_LABEL: Record<string, string> = {
  "user.suspended": "Account suspended",
  "user.reactivated": "Account reactivated",
  "user.deactivated": "Staff account deactivated",
  "user.access_reset": "Access reset",
  "user.staff_roles_changed": "Staff roles changed",
  "impersonation.started": "View-as session started",
  "impersonation.ended": "View-as session ended",
};

const activityLabel = (a: string) =>
  ACTIVITY_LABEL[a] ??
  a
    .replace(/[._]/g, " ")
    .replace(/^\w/, (c) => c.toUpperCase());

export function UserDetailScreen({
  userId,
  selfId,
  canManageStaff,
}: {
  userId: string;
  selfId: string;
  canManageStaff: boolean;
}) {
  const toast = useToast();
  const here = `/admin/users/${userId}`;
  const { res, reload } = useResource(() => getUser(userId), [userId]);
  const [dialog, setDialog] = useState<Dialog>(null);

  if (res.state === "loading") return <DetailSkeleton label="Loading user" />;
  if (res.state === "error") {
    return (
      <div className="mx-auto max-w-(--layout-content-max)">
        <LoadFailure
          failure={res.failure}
          onRetry={() => void reload()}
          resource="this user"
          next={here}
          headingLevel={1}
        />
      </div>
    );
  }

  const d = res.data;
  const u = d.user;
  const can = (a: AdminUserDetail["allowedActions"][number]) => d.allowedActions.includes(a);
  const canDeactivate =
    canManageStaff && u.type === "staff" && u.id !== selfId && u.status !== "deactivated";
  const done = (title: string, description?: string) => {
    toast.toast({ tone: "success", title, ...(description ? { description } : {}) });
    // A11Y-04: Suspend turns into Reactivate (and back), so the dialog's trigger is gone: focus the first action
    // left in the panel, or the panel heading.
    focusAfter(() => pickShown('[data-testid="admin-actions"] button', 0, "#actions-h"));
    void reload({ quiet: true });
  };

  const activityColumns: Column<AdminUserDetail["recentActivity"][number]>[] = [
    { id: "when", header: "When", mobile: "field", cell: (a) => <DateText value={a.at} /> },
    {
      id: "event",
      header: "Event",
      mobile: "title",
      hideable: false,
      cell: (a) => (
        <span className="flex flex-col">
          <span>{activityLabel(a.action)}</span>
          {a.reason ? <span className="t-small text-ink-muted">{a.reason}</span> : null}
        </span>
      ),
    },
    { id: "by", header: "By", mobile: "field", cell: (a) => <span className="[overflow-wrap:anywhere]">{a.actor.name}</span> },
    {
      id: "object",
      header: "Object",
      mobile: "field",
      cell: (a) => <span className="t-mono-id break-all">{a.entityType}</span>,
    },
  ];

  const primaryCompany = d.memberships[0];
  return (
    <div className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6" data-testid="admin-user-detail">
      <PageHeader
        breadcrumb={
          <Breadcrumbs
            linkComponent={Link}
            items={[{ label: "Users", href: "/admin/users" }, { label: u.name }]}
          />
        }
        title={u.name}
        subtitle={
          <span className="flex flex-wrap items-center gap-x-2">
            {primaryCompany ? <RecordId id={primaryCompany.companyId} /> : null}
            {primaryCompany ? <span aria-hidden="true">·</span> : null}
            <span>{TYPE_LABEL[u.type]}</span>
          </span>
        }
        actions={
          <>
            <UserStatusBadge status={u.status} />
            {can("impersonate") ? (
              <Button
                variant="secondary"
                iconLeft={<Eye aria-hidden="true" size={16} />}
                onClick={() => setDialog("impersonate")}
                data-testid="impersonate"
              >
                Impersonate (View Only)
              </Button>
            ) : null}
          </>
        }
      />

      <div className="grid gap-6 @3xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card as="section" aria-labelledby="profile-h" className="p-4 @2xl:p-6">
            <h2 id="profile-h" className="t-h3 mb-4 text-ink">
              Profile
            </h2>
            <dl className="grid gap-x-6 gap-y-3 @2xl:grid-cols-2" data-testid="user-profile">
              <Field label="Email">
                <span className="break-all">{u.email}</span>{" "}
                {u.emailVerified ? null : <Badge tone="warning">Unverified</Badge>}
              </Field>
              <Field label="Organization">
                {d.memberships.length
                  ? d.memberships.map((m) => `${m.companyName} · ${m.companyId}`).join("; ")
                  : u.type === "staff"
                    ? "Tenzen"
                    : "—"}
              </Field>
              <Field label="Country">{u.country ?? "—"}</Field>
              <Field label="Role">{rolesText(u.roles)}</Field>
              <Field label="Joined">
                <DateText value={u.joinedAt} />
              </Field>
              <Field label="Last active">{shortDate(u.lastActiveAt)}</Field>
              <Field label="2FA">
                {u.twoFactorEnabled ? (
                  "On"
                ) : u.type === "staff" ? (
                  <Badge tone="warning">Not enrolled</Badge>
                ) : (
                  "Off"
                )}
              </Field>
            </dl>
          </Card>

          <Card as="section" aria-labelledby="linked-h" className="p-4 @2xl:p-6">
            <h2 id="linked-h" className="t-h3 mb-4 text-ink">
              Linked records
            </h2>
            <ul className="grid grid-cols-2 gap-3 @2xl:grid-cols-4" data-testid="user-linked">
              {(
                [
                  ["Orders", d.linked.orders],
                  ["RFQs", d.linked.rfqs],
                  ["Inquiries", d.linked.inquiries],
                  ["Tickets", d.linked.tickets],
                ] as const
              ).map(([label, n]) => (
                <li key={label} className="rounded-md border border-line p-3">
                  <p className="t-small text-ink-muted">{label}</p>
                  <p className="t-kpi text-ink">{n}</p>
                </li>
              ))}
            </ul>
          </Card>

          <Card as="section" aria-labelledby="activity-h" className="p-4 @2xl:p-6">
            <h2 id="activity-h" className="t-h3 mb-4 text-ink">
              Recent Activity
            </h2>
            <DataTable
              label="Recent activity"
              columns={activityColumns}
              rows={d.recentActivity}
              getRowId={(a) => a.id}
              columnToggle={false}
              maxHeightClass="max-h-none"
              empty={<EmptyState title="No activity yet" description="Actions by or on this account appear here." />}
            />
          </Card>

          <Card as="section" aria-labelledby="sessions-h" className="p-4 @2xl:p-6">
            <h2 id="sessions-h" className="t-h3 mb-4 text-ink">
              Active sessions
            </h2>
            {d.sessions.length === 0 ? (
              <p className="t-body text-ink-muted">No active sessions.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-line" data-testid="user-sessions">
                {d.sessions.map((s) => (
                  <li key={s.id} className="flex flex-col gap-0.5 py-2">
                    <span className="t-body break-words">{s.userAgent ?? "Unknown device"}</span>
                    <span className="t-small text-ink-muted">
                      Signed in <DateText value={s.createdAt} />
                      {s.ipMasked ? ` · IP ${s.ipMasked}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          <Card as="section" aria-labelledby="actions-h" className="p-4 @2xl:p-6" data-testid="admin-actions">
            <h2 id="actions-h" className="t-h3 mb-4 text-ink">
              Admin Actions
            </h2>
            <div className="flex flex-col gap-2">
              {can("send_reset_link") || can("reset_access") ? (
                <Button variant="outline" fullWidth onClick={() => setDialog("reset")} data-testid="action-reset">
                  {can("reset_access") ? "Reset Access" : "Send Reset Password Link"}
                </Button>
              ) : null}
              {can("assign_roles") ? (
                <Button variant="outline" fullWidth onClick={() => setDialog("roles")} data-testid="action-roles">
                  Change Staff Roles
                </Button>
              ) : null}
              {can("suspend") ? (
                <Button variant="danger" fullWidth onClick={() => setDialog("suspend")} data-testid="action-suspend">
                  Suspend User
                </Button>
              ) : null}
              {can("reactivate") ? (
                <Button variant="primary" fullWidth onClick={() => setDialog("reactivate")} data-testid="action-reactivate">
                  Reactivate User
                </Button>
              ) : null}
              {canDeactivate ? (
                <Button variant="outline" fullWidth onClick={() => setDialog("deactivate")} data-testid="action-deactivate">
                  Deactivate Staff Account
                </Button>
              ) : null}
              {d.allowedActions.length === 0 && !canDeactivate ? (
                <p className="t-body text-ink-muted" data-testid="no-actions">
                  {u.id === selfId
                    ? "You can't change your own account here."
                    : "Your staff role can view this account but not change it."}
                </p>
              ) : null}
            </div>
            <p className="t-small mt-4 flex items-start gap-1.5 text-ink-muted">
              <ShieldCheck aria-hidden="true" size={16} className="mt-0.5 shrink-0" />
              Impersonation is limited to Super Admin and Support roles, is read-only and is audit-logged.
            </p>
          </Card>

          {u.type === "staff" ? (
            <Card as="section" aria-labelledby="roles-h" className="p-4 @2xl:p-6">
              <h2 id="roles-h" className="t-h3 mb-3 text-ink">
                Staff roles
              </h2>
              <ul className="flex flex-wrap gap-2" data-testid="staff-roles">
                {d.staffRoles.map((r) => (
                  <li key={r}>
                    <Badge tone="teal">{roleLabel(r)}</Badge>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          {d.memberships.length ? (
            <Card as="section" aria-labelledby="memberships-h" className="p-4 @2xl:p-6">
              <h2 id="memberships-h" className="t-h3 mb-3 text-ink">
                Companies
              </h2>
              <ul className="flex flex-col gap-3">
                {d.memberships.map((m) => (
                  <li key={m.id} className="flex flex-col">
                    <span className="t-body-strong">{m.companyName}</span>
                    <span className="t-small text-ink-muted">
                      <RecordId id={m.companyId} /> · {m.companyKind === "buyer" ? "Buyer" : "Supplier"} ·{" "}
                      {roleLabel(m.role)}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>
      </div>

      <ReasonDialog
        open={dialog === "suspend"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Suspend ${u.name}?`}
        description="They are signed out everywhere and can't sign in until reactivated."
        confirmLabel="Suspend User"
        tone="danger"
        requireTyped={u.email}
        testId="suspend-dialog"
        onConfirm={async (reason) => {
          const r = await suspendUser(u.id, reason);
          if (!r.ok) return r;
          done(`${u.name} suspended`, "Their sessions were signed out. The change is in the audit log.");
          return null;
        }}
      />
      <ReasonDialog
        open={dialog === "reactivate"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Reactivate ${u.name}?`}
        description="They can sign in again with their existing password."
        confirmLabel="Reactivate User"
        testId="reactivate-dialog"
        onConfirm={async (reason) => {
          const r = await reactivateUser(u.id, reason);
          if (!r.ok) return r;
          done(`${u.name} reactivated`);
          return null;
        }}
      />
      <ReasonDialog
        open={dialog === "deactivate"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Deactivate ${u.name}?`}
        description="The staff account loses console access. Only a Super Admin can reactivate it."
        confirmLabel="Deactivate Account"
        tone="danger"
        requireTyped={u.email}
        testId="deactivate-dialog"
        onConfirm={async (reason) => {
          const r = await deactivateStaff(u.id, reason);
          if (!r.ok) return r;
          done(`${u.name} deactivated`);
          return null;
        }}
      />
      <ResetAccessDialog
        open={dialog === "reset"}
        onOpenChange={(o) => !o && setDialog(null)}
        detail={d}
        onDone={done}
      />
      <StaffRolesDialog
        open={dialog === "roles"}
        onOpenChange={(o) => !o && setDialog(null)}
        detail={d}
        onDone={done}
      />
      <ImpersonateDialog
        open={dialog === "impersonate"}
        onOpenChange={(o) => !o && setDialog(null)}
        detail={d}
      />
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="t-small text-ink-muted">{label}</dt>
      <dd className="t-body text-ink">{children}</dd>
    </div>
  );
}

function ResetAccessDialog({
  open,
  onOpenChange,
  detail,
  onDone,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  detail: AdminUserDetail;
  onDone: (title: string, description?: string) => void;
}) {
  const full = detail.allowedActions.includes("reset_access");
  const [link, setLink] = useState(true);
  const [revoke, setRevoke] = useState(false);
  const [twofa, setTwofa] = useState(false);
  return (
    <ReasonDialog
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          setLink(true);
          setRevoke(false);
          setTwofa(false);
        }
        onOpenChange(o);
      }}
      title={full ? `Reset access for ${detail.user.name}?` : `Send a password reset link to ${detail.user.name}?`}
      description={
        full
          ? "Choose what to reset. The person is told by email."
          : "They get an email with a link to choose a new password."
      }
      confirmLabel={full ? "Reset Access" : "Send Reset Link"}
      testId="reset-dialog"
      onConfirm={async (reason) => {
        if (full && !link && !revoke && !twofa) {
          return {
            ok: false,
            status: 422,
            code: "VALIDATION_FAILED",
            reason: null,
            message: "Choose at least one action.",
            issues: [],
            requestId: null,
            details: {},
          };
        }
        const r = await resetAccess(detail.user.id, {
          ...(link || !full ? { sendResetLink: true } : {}),
          ...(full && revoke ? { revokeSessions: true } : {}),
          ...(full && twofa ? { resetTwoFactor: true } : {}),
          reason,
        });
        if (!r.ok) return r;
        onDone("Access reset", full ? "The person was told by email." : "The reset link is on its way.");
        return null;
      }}
    >
      {full ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="t-body-strong mb-1 text-ink">Actions</legend>
          <Checkbox label="Send a password reset link" checked={link} onCheckedChange={(c) => setLink(c === true)} />
          <Checkbox label="Sign out all sessions" checked={revoke} onCheckedChange={(c) => setRevoke(c === true)} />
          <Checkbox
            label="Reset two-factor authentication"
            hint="They enrol 2FA again on next sign-in."
            checked={twofa}
            onCheckedChange={(c) => setTwofa(c === true)}
          />
        </fieldset>
      ) : null}
    </ReasonDialog>
  );
}

function StaffRolesDialog({
  open,
  onOpenChange,
  detail,
  onDone,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  detail: AdminUserDetail;
  onDone: (title: string, description?: string) => void;
}) {
  const [roles, setRoles] = useState<StaffRole[]>(detail.staffRoles);
  return (
    <ReasonDialog
      open={open}
      onOpenChange={(o) => {
        if (o) setRoles(detail.staffRoles);
        onOpenChange(o);
      }}
      title={`Change roles for ${detail.user.name}`}
      description="Roles decide which console areas and actions this person has."
      confirmLabel="Save Roles"
      testId="roles-dialog"
      onConfirm={async (reason) => {
        if (roles.length === 0) {
          return {
            ok: false,
            status: 422,
            code: "VALIDATION_FAILED",
            reason: null,
            message: "Choose at least one role.",
            issues: [],
            requestId: null,
            details: {},
          };
        }
        const r = await setStaffRoles(detail.user.id, roles, reason);
        if (!r.ok) return r;
        onDone("Staff roles saved", "They apply from the person's next request.");
        return null;
      }}
    >
      <fieldset className="flex flex-col gap-2">
        <legend className="t-body-strong mb-1 text-ink">Roles</legend>
        {STAFF_ROLES.map((r) => (
          <Checkbox
            key={r}
            label={roleLabel(r)}
            checked={roles.includes(r)}
            onCheckedChange={(c) =>
              setRoles((cur) => (c === true ? [...cur.filter((x) => x !== r), r] : cur.filter((x) => x !== r)))
            }
          />
        ))}
      </fieldset>
    </ReasonDialog>
  );
}

function ImpersonateDialog({
  open,
  onOpenChange,
  detail,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  detail: AdminUserDetail;
}) {
  const kinds = [...new Set(detail.memberships.map((m) => m.companyKind))];
  const [kind, setKind] = useState<"buyer" | "supplier">(kinds[0] ?? "buyer");
  return (
    <ReasonDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`View as ${detail.user.name}?`}
      description="You see their workspace exactly as they do, read-only. Every change is blocked, the session ends after 30 minutes and it is audit-logged with your reason."
      confirmLabel="Start Read-only View"
      reasonLabel="Reason for viewing"
      reasonHint="For example the ticket you are working on. Recorded in the audit log."
      testId="impersonate-dialog"
      onConfirm={async (reason) => {
        const r = await startImpersonation({
          targetUserId: detail.user.id,
          ...(kinds.length > 1 ? { workspaceKind: kind } : {}),
          reason,
        });
        if (!r.ok) return r;
        // Full navigation: the next server render resolves the read-only overlay and shows the banner.
        window.location.href = r.data.workspace?.homePath ?? "/";
        return null;
      }}
    >
      <InlineAlert tone="info" title="Read-only">
        Actions are disabled while you view as this user. Use End Session in the banner to come back.
      </InlineAlert>
      {kinds.length > 1 ? (
        <FormField label="Workspace">
          <RadioGroup
            options={kinds.map((k) => ({ value: k, label: k === "buyer" ? "Buyer workspace" : "Supplier workspace" }))}
            value={kind}
            onValueChange={(v) => setKind(v as "buyer" | "supplier")}
          />
        </FormField>
      ) : null}
    </ReasonDialog>
  );
}
