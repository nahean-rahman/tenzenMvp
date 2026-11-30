"use client";
import { Mail, RotateCw, Send, Trash2, UserX } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { focusAfter, pickShown } from "@/lib/focus-after";
import {
  SUPPLIER_ROLES,
  roleGrants,
  roleLabel,
  supplierInvitationCreateSchema,
  type PermissionKey,
  type RoleCode,
} from "@tenzen/shared";
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  DateText,
  EmptyState,
  FormField,
  InlineAlert,
  Input,
  Select,
  useToast,
} from "@tenzen/ui";
import {
  changeMemberRole,
  describeFailure,
  getTeam,
  inviteMember,
  removeMember,
  resendInvitation,
  revokeInvitation,
  type ApiFailure,
  type InviteRoleValue,
  type SupplierRoleValue,
  type TeamInvitation,
  type TeamMember,
} from "./api";
import { LoadFailure, PageSkeleton, SessionExpired, useResource } from "./states";

const NEXT = "/supplier/settings/team";
const INVITE_ROLES = SUPPLIER_ROLES.filter((r) => r !== "owner") as InviteRoleValue[];

/**
 * WF-037 "Role Permissions" rows. Yes / No comes from the shared permission table (spec 12, @tenzen/shared), the
 * same one the API enforces, so the matrix can never drift from what the server allows.
 */
const MATRIX: { label: string; key: PermissionKey }[] = [
  { label: "Edit company profile", key: "supplier.company.edit" },
  { label: "Add and edit products", key: "supplier.products.write" },
  { label: "Archive, delete, bulk-edit and import products", key: "supplier.products.manage" },
  { label: "Reply to inquiries & quote RFQs", key: "supplier.quotations.write" },
  { label: "Accept / reject orders", key: "supplier.orders.decide" },
  { label: "Manage shipments", key: "supplier.shipments.write" },
  { label: "View ledger & request payouts", key: "supplier.finance.view" },
  { label: "Manage team", key: "supplier.team.manage" },
  { label: "View company, products and orders", key: "supplier.company.view" },
];

type Pending =
  | { kind: "role"; member: TeamMember; role: SupplierRoleValue }
  | { kind: "remove"; member: TeamMember }
  | { kind: "revoke"; invite: TeamInvitation };

/** WF-037 Team & Access (TEAM-01..05, TEAM-07). Owner only (supplier.team.manage); the page guard checks first. */
export function TeamAccess({ currentUserId }: { currentUserId: string }) {
  const toast = useToast();
  const team = useResource(getTeam);
  const [pending, setPending] = useState<Pending | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const [resending, setResending] = useState<string | null>(null);

  if (team.res.state === "loading") return <PageSkeleton label="Loading your team" cards={2} />;
  if (team.res.state === "error") {
    return (
      <LoadFailure
        failure={team.res.failure}
        onRetry={() => void team.reload()}
        resource="team & access"
        next={NEXT}
        exit={{ href: "/supplier", label: "Go to Supplier Dashboard" }}
      />
    );
  }
  const { invitations } = team.res.data;
  // The Owner is listed first (UX-13); everyone else keeps the API order.
  const members = [...team.res.data.members].sort((a, b) => Number(b.role === "owner") - Number(a.role === "owner"));

  /** Throws the plain-language message so ConfirmDialog keeps itself open and shows it. */
  const failOrThrow = (r: ApiFailure, what: string): never => {
    if (r.status === 401) setExpired(true);
    if (r.status === 409 && r.reason === "last_owner") {
      throw new Error("Your company needs at least one Owner. Make someone else Owner first.");
    }
    throw new Error(describeFailure(r, what));
  };

  const confirm = async () => {
    if (!pending) return;
    setRowError(null);
    if (pending.kind === "role") {
      const r = await changeMemberRole(pending.member.membershipId, pending.role);
      if (!r.ok) failOrThrow(r, "change that role");
      toast.toast({
        tone: "success",
        title: `${pending.member.name} is now ${roleLabel(pending.role)}`,
      });
    } else if (pending.kind === "remove") {
      const r = await removeMember(pending.member.membershipId);
      if (!r.ok) failOrThrow(r, "remove that member");
      toast.toast({ tone: "success", title: `${pending.member.name} was removed from the team` });
    } else {
      const r = await revokeInvitation(pending.invite.id);
      if (!r.ok) failOrThrow(r, "revoke that invitation");
      toast.toast({ tone: "success", title: `Invitation to ${pending.invite.email} revoked` });
    }
    if (pending.kind !== "role") {
      // A11Y-04: the row (and the button that opened the dialog) is gone; focus the team table's first row action.
      focusAfter(() => pickShown('[data-testid="team-table"] tbody button', 0, "h1"));
    }
    await team.reload({ quiet: true });
  };

  const resend = async (i: TeamInvitation) => {
    setRowError(null);
    setResending(i.id);
    const r = await resendInvitation(i.id);
    setResending(null);
    if (!r.ok) {
      if (r.status === 401) return setExpired(true);
      return setRowError(describeFailure(r, "resend that invitation"));
    }
    toast.toast({
      tone: "success",
      title: `Invitation re-sent to ${i.email}`,
      description: "The earlier link no longer works.",
    });
    void team.reload({ quiet: true });
  };

  const onlyOwner = members.length <= 1 && invitations.length === 0;

  return (
    <div className="flex flex-col gap-6" data-testid="team-access">
      <header className="flex flex-col gap-1">
        <h1 className="t-h1 text-ink">Team & Access</h1>
        <p className="t-body text-ink-muted">
          Control who can quote, accept orders and see finances.
        </p>
      </header>
      {expired ? <SessionExpired next={NEXT} /> : null}
      {rowError ? (
        <div data-testid="team-row-error">
          <InlineAlert tone="error" onDismiss={() => setRowError(null)}>
            {rowError}
          </InlineAlert>
        </div>
      ) : null}

      <Card className="flex flex-col gap-4 overflow-hidden p-0 @2xl:p-0">
        <table className="w-full border-collapse text-left" data-testid="team-table">
          <caption className="sr-only">Team members and pending invitations</caption>
          <thead className="bg-slate-teal-25 @max-3xl:sr-only">
            <tr>
              <th scope="col" className="t-label-caps px-4 py-3 text-ink-muted">
                Member
              </th>
              <th scope="col" className="t-label-caps px-4 py-3 text-ink-muted">
                Role
              </th>
              <th scope="col" className="t-label-caps px-4 py-3 text-ink-muted">
                Last Active
              </th>
              <th scope="col" className="t-label-caps px-4 py-3 text-ink-muted">
                Status
              </th>
              <th scope="col" className="px-4 py-3">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {members.map((m) => {
              const self = m.userId === currentUserId;
              return (
                <tr
                  key={m.membershipId}
                  data-testid="team-member"
                  data-email={m.email}
                  className="border-t border-line @max-3xl:flex @max-3xl:flex-col @max-3xl:gap-2 @max-3xl:px-4 @max-3xl:py-3"
                >
                  <td className="px-4 py-3 align-middle @max-3xl:p-0">
                    <span className="t-body-strong block text-ink">
                      {m.name}
                      {self ? <span className="t-small text-ink-muted"> (you)</span> : null}
                    </span>
                    <span className="t-small block max-w-full truncate text-ink-muted @3xl:max-w-64" title={m.email}>
                      {m.email}
                    </span>
                  </td>
                  <td className="px-4 py-3 align-middle @max-3xl:p-0">
                    {self ? (
                      <span className="t-body text-ink" data-testid="team-role">
                        <span className="@3xl:sr-only">Role: </span>
                        {roleLabel(m.role)}
                      </span>
                    ) : (
                      <div className="w-full @3xl:w-44">
                        <Select
                          name={`role-${m.membershipId}`}
                          aria-label={`Role for ${m.name}`}
                          options={SUPPLIER_ROLES.map((r) => ({ value: r, label: roleLabel(r) }))}
                          value={m.role}
                          onValueChange={(v) => {
                            if (v !== m.role)
                              setPending({ kind: "role", member: m, role: v as SupplierRoleValue });
                          }}
                        />
                      </div>
                    )}
                  </td>
                  <td className="t-body px-4 py-3 align-middle text-ink @max-3xl:p-0">
                    <span className="t-small text-ink-muted @3xl:sr-only">Last active: </span>
                    {m.lastActiveAt ? <DateText value={m.lastActiveAt} /> : "Not yet"}
                  </td>
                  <td className="px-4 py-3 align-middle @max-3xl:p-0">
                    <Badge tone="success">Active</Badge>
                  </td>
                  <td className="px-4 py-3 text-right align-middle @max-3xl:p-0 @max-3xl:text-left">
                    {self ? null : (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-error-strong"
                        iconLeft={<UserX aria-hidden="true" size={16} />}
                        onClick={() => setPending({ kind: "remove", member: m })}
                      >
                        Remove<span className="sr-only"> {m.name}</span>
                      </Button>
                    )}
                  </td>
                </tr>
              );
            })}
            {invitations.map((i) => (
              <tr
                key={i.id}
                data-testid="team-invitation"
                data-email={i.email}
                className="border-t border-line @max-3xl:flex @max-3xl:flex-col @max-3xl:gap-2 @max-3xl:px-4 @max-3xl:py-3"
              >
                <td className="px-4 py-3 align-middle @max-3xl:p-0">
                  <span className="t-body-strong flex items-center gap-2 text-ink">
                    <Mail aria-hidden="true" size={16} className="text-ink-muted" />
                    <span className="min-w-0 truncate @3xl:max-w-64" title={i.email}>
                      {i.email}
                    </span>
                  </span>
                  <span className="t-small block text-ink-muted">
                    {i.status === "expired" ? "Expired " : "Expires "}
                    <DateText value={i.expiresAt} />
                  </span>
                </td>
                <td className="t-body px-4 py-3 align-middle text-ink @max-3xl:p-0">
                  <span className="@3xl:sr-only">Role: </span>
                  {roleLabel(i.role ?? "viewer")}
                </td>
                <td className="t-body px-4 py-3 align-middle text-ink-muted @max-3xl:hidden">
                  <span aria-hidden="true">—</span>
                  <span className="sr-only">Not joined yet</span>
                </td>
                <td className="px-4 py-3 align-middle @max-3xl:p-0">
                  {i.status === "expired" ? (
                    <Badge tone="warning">Invitation Expired</Badge>
                  ) : (
                    <Badge tone="info">Invited</Badge>
                  )}
                </td>
                <td className="px-4 py-3 text-right align-middle @max-3xl:p-0 @max-3xl:text-left">
                  <div className="flex flex-wrap gap-1 @3xl:justify-end">
                    <Button
                      variant="ghost"
                      size="sm"
                      loading={resending === i.id}
                      iconLeft={<RotateCw aria-hidden="true" size={16} />}
                      onClick={() => void resend(i)}
                    >
                      Resend<span className="sr-only"> invitation to {i.email}</span>
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-error-strong"
                      iconLeft={<Trash2 aria-hidden="true" size={16} />}
                      onClick={() => setPending({ kind: "revoke", invite: i })}
                    >
                      Revoke<span className="sr-only"> invitation to {i.email}</span>
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {onlyOwner ? (
          <div className="px-4 pb-4" data-testid="team-empty">
            <EmptyState
              title="You're the only member so far"
              description="Invite colleagues so sales, logistics and finance can work in Tenzen with their own sign-in."
              headingLevel={2}
            />
          </div>
        ) : null}
      </Card>

      <InviteForm onInvited={() => void team.reload({ quiet: true })} onExpired={() => setExpired(true)} />

      <Card className="flex flex-col gap-4" data-testid="role-matrix">
        <h2 className="t-h3 text-ink">Role Permissions</h2>
        <div
          className="relative overflow-x-auto rounded-sm focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
          tabIndex={0}
          role="region"
          aria-label="Role permissions table"
        >
          {/* UX-22: below 768 px of content each permission stacks into a two-column grid of "Role  Yes/No"
              pairs instead of a 640 px table that hides the last roles behind a sideways scroll. */}
          <table className="w-full border-collapse text-left @3xl:min-w-[640px]">
            <caption className="sr-only">What each role can do</caption>
            <thead className="@max-3xl:sr-only">
              <tr>
                <th scope="col" className="t-label-caps px-3 py-2 text-ink-muted">
                  Permission
                </th>
                {SUPPLIER_ROLES.map((r) => (
                  <th key={r} scope="col" className="t-label-caps px-3 py-2 text-ink-muted">
                    {roleLabel(r)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {MATRIX.map((row) => (
                <tr
                  key={row.key}
                  className="border-t border-line @max-3xl:grid @max-3xl:grid-cols-2 @max-3xl:gap-x-4 @max-3xl:gap-y-1 @max-3xl:py-3"
                >
                  <th
                    scope="row"
                    className="t-body px-3 py-2 font-normal text-ink @max-3xl:col-span-2 @max-3xl:font-semibold @max-3xl:px-0 @max-3xl:pt-0"
                  >
                    {row.label}
                  </th>
                  {SUPPLIER_ROLES.map((r) => {
                    const yes = roleGrants(`supplier.${r}` as RoleCode, row.key);
                    return (
                      <td
                        key={r}
                        className="px-3 py-2 @max-3xl:flex @max-3xl:items-center @max-3xl:justify-between @max-3xl:gap-2 @max-3xl:px-0 @max-3xl:py-1"
                        data-role={r}
                        data-grant={yes ? "yes" : "no"}
                      >
                        <span className="t-small text-ink-muted @3xl:sr-only">{roleLabel(r)}</span>
                        <Badge tone={yes ? "success" : "neutral"}>{yes ? "Yes" : "No"}</Badge>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(o) => !o && setPending(null)}
        title={
          pending?.kind === "role"
            ? `Change ${pending.member.name}'s role to ${roleLabel(pending.role)}?`
            : pending?.kind === "remove"
              ? `Remove ${pending.member.name} from the team?`
              : pending?.kind === "revoke"
                ? `Revoke the invitation to ${pending.invite.email}?`
                : "Confirm"
        }
        description={
          pending?.kind === "role"
            ? "Their access changes right away, the next time they open a page."
            : pending?.kind === "remove"
              ? "They lose access to your company immediately. You can invite them again later."
              : "The link in their email stops working. You can send a new invitation later."
        }
        confirmLabel={
          pending?.kind === "role"
            ? "Change Role"
            : pending?.kind === "remove"
              ? "Remove Member"
              : "Revoke Invitation"
        }
        tone={pending?.kind === "role" ? "default" : "danger"}
        onConfirm={confirm}
      />
    </div>
  );
}

function InviteForm({ onInvited, onExpired }: { onInvited: () => void; onExpired: () => void }) {
  const toast = useToast();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<InviteRoleValue>("sales");
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const value = email.trim();
    const parsed = supplierInvitationCreateSchema.safeParse({ email: value, role });
    if (!value || !parsed.success) {
      setError(
        !value
          ? "Enter your colleague's email address."
          : "Enter an email address like name@company.com.bd.",
      );
      emailRef.current?.focus();
      return;
    }
    setError(null);
    setBusy(true);
    const r = await inviteMember(parsed.data);
    setBusy(false);
    if (!r.ok) {
      if (r.status === 401) return onExpired();
      if (r.status === 422 && r.issues[0]) {
        setError(r.issues[0].message);
        emailRef.current?.focus();
        return;
      }
      if (r.status === 409) {
        setError(
          r.message ?? "This person is already a member or has a pending invitation.",
        );
        emailRef.current?.focus();
        return;
      }
      return setFormError(describeFailure(r, "send that invitation"));
    }
    toast.toast({
      tone: "success",
      title: `Invitation sent to ${r.data.email}`,
      description: "The link works once and expires in 7 days.",
    });
    setEmail("");
    onInvited();
  };

  return (
    <Card className="flex flex-col gap-4">
      <h2 className="t-h3 text-ink">Invite a Team Member</h2>
      <form
        noValidate
        onSubmit={submit}
        className="grid grid-cols-1 items-start gap-4 @2xl:grid-cols-[minmax(0,1fr)_200px_auto]"
        data-testid="team-invite-form"
      >
        <FormField label="Work email" error={error ?? undefined} required>
          <Input
            ref={emailRef}
            type="email"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (error) setError(null);
            }}
            data-testid="team-invite-email"
          />
        </FormField>
        <FormField label="Role">
          <Select
            name="inviteRole"
            options={INVITE_ROLES.map((r) => ({ value: r, label: roleLabel(r) }))}
            value={role}
            onValueChange={(v) => setRole(v as InviteRoleValue)}
          />
        </FormField>
        <div className="@2xl:pt-7">
          <Button
            type="submit"
            variant="primary"
            loading={busy}
            iconLeft={<Send aria-hidden="true" size={16} />}
            data-testid="team-invite-send"
            className="@max-2xl:w-full"
          >
            Send Invite
          </Button>
        </div>
        {formError ? (
          <div className="@2xl:col-span-3">
            <InlineAlert tone="error">{formError}</InlineAlert>
          </div>
        ) : null}
      </form>
      <p className="t-small text-ink-muted">
        Owners can&apos;t be invited directly. Invite a Manager, then change their role here once they
        join.
      </p>
    </Card>
  );
}
