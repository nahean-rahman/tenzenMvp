"use client";
import { Mail, RotateCw, Send, Trash2, UserX } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import {
  BUYER_INVITE_ROLES,
  BUYER_ROLES,
  buyerInvitationCreateSchema,
  roleGrants,
  roleLabel,
  type PermissionKey,
  type RoleCode,
} from "@tenzen/shared";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  DateText,
  EmptyState,
  FormField,
  InlineAlert,
  Input,
  Select,
  useToast,
} from "@tenzen/ui";
import { focusAfter, pickShown } from "@/lib/focus-after";
import {
  changeMemberRole,
  describeFailure,
  getTeam,
  inviteMember,
  removeMember,
  resendInvitation,
  revokeInvitation,
  type ApiFailure,
  type BuyerInvitation,
  type BuyerRole,
  type BuyerTeamMember,
} from "./api";
import { PanelLoadFailure, PanelSkeleton, SessionExpired, useResource } from "./states";

const NEXT = "/buyer/settings/team";
type InviteRole = (typeof BUYER_INVITE_ROLES)[number];

/** What each buyer role can do, read from the shared permission table the API enforces (spec 12). */
const MATRIX: { label: string; key: PermissionKey }[] = [
  { label: "Edit company profile and addresses", key: "buyer.company.manage" },
  { label: "Manage team", key: "buyer.team.manage" },
  { label: "Send inquiries and post RFQs", key: "buyer.rfqs.write" },
  { label: "Accept quotations and place orders", key: "buyer.orders.place" },
  { label: "View company, RFQs and orders", key: "buyer.company.view" },
];

type Pending =
  | { kind: "role"; member: BuyerTeamMember; role: BuyerRole }
  | { kind: "remove"; member: BuyerTeamMember }
  | { kind: "revoke"; invite: BuyerInvitation };

/**
 * WF-029 "Team & Roles" at `/buyer/settings/team` (CTO decision D5): BTEAM-01 for every buyer role; the Owner
 * (`canManage`, buyer.team.manage) invites (BTEAM-02), changes roles (BTEAM-03), removes (BTEAM-04), revokes
 * (BTEAM-05) and resends (BTEAM-06). Manager and Viewer see the list read-only.
 */
export function TeamSettings({ currentUserId }: { currentUserId: string }) {
  const toast = useToast();
  const team = useResource(getTeam);
  const [pending, setPending] = useState<Pending | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const [resending, setResending] = useState<string | null>(null);

  if (team.res.state === "loading") return <PanelSkeleton label="Loading your team" cards={2} />;
  if (team.res.state === "error") {
    return (
      <PanelLoadFailure
        failure={team.res.failure}
        onRetry={() => void team.reload()}
        resource="your team"
        next={NEXT}
      />
    );
  }
  const { invitations, canManage } = team.res.data;
  const members = [...team.res.data.members].sort(
    (a, b) => Number(b.role === "owner") - Number(a.role === "owner"),
  );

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
      // A11Y-04: the row and the button that opened the dialog are gone; focus the table's first row action.
      focusAfter(() => pickShown('[data-testid="team-table"] tbody button', 0, "#team-title"));
    }
    await team.reload({ quiet: true });
  };

  const resend = async (i: BuyerInvitation) => {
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
    <div
      className="flex flex-col gap-6"
      data-testid="team-settings"
      data-can-manage={canManage ? "true" : "false"}
    >
      {!canManage ? (
        <div data-testid="team-read-only">
          <InlineAlert tone="info" title="View only">
            Only your company Owner can invite people or change roles.
          </InlineAlert>
        </div>
      ) : null}
      {expired ? <SessionExpired next={NEXT} /> : null}
      {rowError ? (
        <div data-testid="team-row-error">
          <InlineAlert tone="error" onDismiss={() => setRowError(null)}>
            {rowError}
          </InlineAlert>
        </div>
      ) : null}

      <Card
        as="section"
        aria-labelledby="team-title"
        className="flex flex-col gap-4 overflow-hidden p-0 @2xl:p-0"
      >
        <div className="px-4 pt-4 @2xl:px-6 @2xl:pt-6">
          <CardHeader
            title={
              <span id="team-title" tabIndex={-1} className="outline-none">
                Team & Roles
              </span>
            }
            subtitle="People who can work in your buyer account with their own sign-in."
          />
        </div>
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
              const editable = canManage && !self;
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
                    <span
                      className="t-small block max-w-full truncate text-ink-muted @3xl:max-w-64"
                      title={m.email}
                    >
                      {m.email}
                    </span>
                  </td>
                  <td className="px-4 py-3 align-middle @max-3xl:p-0">
                    {editable ? (
                      <div className="w-full @3xl:w-40">
                        <Select
                          name={`role-${m.membershipId}`}
                          aria-label={`Role for ${m.name}`}
                          options={BUYER_ROLES.map((r) => ({ value: r, label: roleLabel(r) }))}
                          value={m.role}
                          onValueChange={(v) => {
                            if (v !== m.role)
                              setPending({ kind: "role", member: m, role: v as BuyerRole });
                          }}
                        />
                      </div>
                    ) : (
                      <span className="t-body text-ink" data-testid="team-role">
                        <span className="@3xl:sr-only">Role: </span>
                        {roleLabel(m.role)}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 align-middle @max-3xl:p-0">
                    <Badge tone="success">Active</Badge>
                  </td>
                  <td className="px-4 py-3 text-right align-middle @max-3xl:p-0 @max-3xl:text-left">
                    {editable ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-error-strong"
                        iconLeft={<UserX aria-hidden="true" size={16} />}
                        onClick={() => setPending({ kind: "remove", member: m })}
                      >
                        Remove<span className="sr-only"> {m.name}</span>
                      </Button>
                    ) : null}
                  </td>
                </tr>
              );
            })}
            {invitations.map((i) => (
              <tr
                key={i.id}
                data-testid="team-invitation"
                data-email={i.email}
                data-status={i.status}
                className="border-t border-line @max-3xl:flex @max-3xl:flex-col @max-3xl:gap-2 @max-3xl:px-4 @max-3xl:py-3"
              >
                <td className="px-4 py-3 align-middle @max-3xl:p-0">
                  <span className="t-body-strong flex items-center gap-2 text-ink">
                    <Mail aria-hidden="true" size={16} className="shrink-0 text-ink-muted" />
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
                <td className="px-4 py-3 align-middle @max-3xl:p-0">
                  {i.status === "expired" ? (
                    <Badge tone="warning">Invitation Expired</Badge>
                  ) : (
                    <Badge tone="info">Invited</Badge>
                  )}
                </td>
                <td className="px-4 py-3 text-right align-middle @max-3xl:p-0 @max-3xl:text-left">
                  {canManage ? (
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
                      {i.status === "pending" ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-error-strong"
                          iconLeft={<Trash2 aria-hidden="true" size={16} />}
                          onClick={() => setPending({ kind: "revoke", invite: i })}
                        >
                          Revoke<span className="sr-only"> invitation to {i.email}</span>
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {onlyOwner ? (
          <div className="px-4 pb-4" data-testid="team-empty">
            <EmptyState
              title="You're the only member so far"
              description={
                canManage
                  ? "Invite colleagues so they can send inquiries, compare quotations and follow orders with their own sign-in."
                  : "Your company Owner can invite more colleagues."
              }
              headingLevel={3}
            />
          </div>
        ) : (
          <div className="pb-2" />
        )}
      </Card>

      {canManage ? (
        <InviteForm
          onInvited={() => void team.reload({ quiet: true })}
          onExpired={() => setExpired(true)}
        />
      ) : null}

      <Card
        as="section"
        aria-labelledby="buyer-roles-title"
        className="flex flex-col gap-4"
        data-testid="role-matrix"
      >
        <h2 id="buyer-roles-title" className="t-h3 text-ink">
          What each role can do
        </h2>
        <table className="w-full border-collapse text-left">
          <caption className="sr-only">What each buyer role can do</caption>
          <thead className="@max-2xl:sr-only">
            <tr>
              <th scope="col" className="t-label-caps px-3 py-2 text-ink-muted">
                Permission
              </th>
              {BUYER_ROLES.map((r) => (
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
                className="border-t border-line @max-2xl:grid @max-2xl:grid-cols-3 @max-2xl:gap-x-2 @max-2xl:gap-y-1 @max-2xl:py-3"
              >
                <th
                  scope="row"
                  className="t-body px-3 py-2 font-normal text-ink @max-2xl:col-span-3 @max-2xl:px-0 @max-2xl:pt-0 @max-2xl:font-semibold"
                >
                  {row.label}
                </th>
                {BUYER_ROLES.map((r) => {
                  const yes = roleGrants(`buyer.${r}` as RoleCode, row.key);
                  return (
                    <td
                      key={r}
                      className="px-3 py-2 @max-2xl:flex @max-2xl:flex-col @max-2xl:items-start @max-2xl:gap-1 @max-2xl:px-0 @max-2xl:py-1"
                      data-role={r}
                      data-grant={yes ? "yes" : "no"}
                    >
                      <span className="t-small text-ink-muted @2xl:sr-only">{roleLabel(r)}</span>
                      <Badge tone={yes ? "success" : "neutral"}>{yes ? "Yes" : "No"}</Badge>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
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
  const [role, setRole] = useState<InviteRole>("manager");
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const value = email.trim();
    const parsed = buyerInvitationCreateSchema.safeParse({ email: value, role });
    if (!value || !parsed.success) {
      setError(
        !value
          ? "Enter your colleague's email address."
          : "Enter an email address like name@company.com.",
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
        setError("This person is already a member or has a pending invitation.");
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
    <Card as="section" aria-labelledby="invite-title" className="flex flex-col gap-4">
      <h2 id="invite-title" className="t-h3 text-ink">
        Invite a Team Member
      </h2>
      <form
        noValidate
        onSubmit={submit}
        className="grid grid-cols-1 items-start gap-4 @2xl:grid-cols-[minmax(0,1fr)_180px_auto]"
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
            options={BUYER_INVITE_ROLES.map((r) => ({ value: r, label: roleLabel(r) }))}
            value={role}
            onValueChange={(v) => setRole(v as InviteRole)}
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
        Owners can&apos;t be invited directly. Invite a Manager, then change their role here once
        they join.
      </p>
    </Card>
  );
}
