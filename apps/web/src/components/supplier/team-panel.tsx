"use client";
import { Plus } from "lucide-react";
import { useState } from "react";
import { roleLabel, supplierInvitationCreateSchema } from "@tenzen/shared";
import {
  Badge,
  Button,
  FormField,
  InlineAlert,
  Input,
  LoadingRegion,
  Select,
  SkeletonTableRows,
  useToast,
} from "@tenzen/ui";
import { describeFailure, getTeam, inviteMember } from "./api";
import { useResource } from "./states";

const INVITE_ROLES = ["manager", "sales", "logistics", "finance", "viewer"] as const;
type InviteRole = (typeof INVITE_ROLES)[number];

/** WF-033 team block: current members and pending invitations (TEAM-01) and an invite form (TEAM-02). */
export function TeamPanel({ ownerName, ownerEmail }: { ownerName: string; ownerEmail: string }) {
  const toast = useToast();
  const team = useResource(getTeam);
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<InviteRole>("sales");
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const invite = async () => {
    setFormError(null);
    const parsed = supplierInvitationCreateSchema.safeParse({ email: email.trim(), role });
    if (!email.trim()) return setError("Enter the colleague's email address.");
    if (!parsed.success) return setError("Enter an email address like name@company.com.bd.");
    setError(null);
    setBusy(true);
    const r = await inviteMember(parsed.data);
    setBusy(false);
    if (!r.ok) {
      if (r.status === 422 && r.issues[0]) return setError(r.issues[0].message);
      return setFormError(describeFailure(r));
    }
    toast.toast({ tone: "success", title: `Invitation sent to ${r.data.email}` });
    setEmail("");
    setOpen(false);
    void team.reload({ quiet: true });
  };

  const rows =
    team.res.state === "ready"
      ? [
          ...team.res.data.members.map((m) => ({
            key: m.membershipId,
            name: m.name,
            email: m.email,
            role: roleLabel(m.role),
            pending: false,
          })),
          ...team.res.data.invitations.map((i) => ({
            key: i.id,
            // UX-29: an invitation has no name yet; the email is the row's label (the badge says it is pending).
            name: null,
            email: i.email,
            role: roleLabel(i.role ?? "viewer"),
            pending: true,
          })),
        ]
      : [{ key: "me", name: ownerName, email: ownerEmail, role: "Owner", pending: false }];

  return (
    <div className="flex flex-col gap-4" data-testid="team-panel">
      {team.res.state === "loading" ? (
        <LoadingRegion label="Loading team">
          <table className="w-full">
            <tbody>
              <SkeletonTableRows rows={2} columns={3} />
            </tbody>
          </table>
        </LoadingRegion>
      ) : team.res.state === "error" ? (
        <InlineAlert
          tone="error"
          action={
            <Button size="sm" variant="secondary" onClick={() => void team.reload()}>
              Try Again
            </Button>
          }
        >
          {describeFailure(team.res.failure, "load")}
        </InlineAlert>
      ) : (
        <ul
          className="flex flex-col divide-y divide-line rounded-lg border border-line"
          aria-label="Team members"
        >
          {rows.map((r) => (
            <li key={r.key} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
              {r.name ? (
                <>
                  <span className="t-body-strong min-w-0 flex-1 basis-40 text-ink">{r.name}</span>
                  {/* UX-29 (as UX-13): one line with an ellipsis and the full address on hover, no mid-word break. */}
                  <span className="t-body min-w-0 flex-1 basis-48 truncate text-ink-muted" title={r.email}>
                    {r.email}
                  </span>
                </>
              ) : (
                <span className="t-body-strong min-w-0 flex-[2] basis-48 truncate text-ink" title={r.email}>
                  {r.email}
                </span>
              )}
              <span className="flex items-center gap-2">
                <span className="t-body text-ink">{r.role}</span>
                {r.pending ? <Badge tone="info">Invitation Pending</Badge> : null}
              </span>
            </li>
          ))}
        </ul>
      )}
      {open ? (
        <div
          className="grid grid-cols-1 items-start gap-4 md:grid-cols-[1fr_200px_auto]"
          data-testid="team-invite-form"
        >
          <FormField label="Colleague's email" error={error ?? undefined}>
            <Input
              type="email"
              autoComplete="off"
              autoCapitalize="none"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void invite();
                }
              }}
            />
          </FormField>
          <FormField label="Role">
            <Select
              name="inviteRole"
              options={INVITE_ROLES.map((r) => ({ value: r, label: roleLabel(r) }))}
              value={role}
              onValueChange={(v) => setRole(v as InviteRole)}
            />
          </FormField>
          <div className="flex gap-2 md:pt-7">
            <Button
              variant="secondary"
              loading={busy}
              onClick={() => void invite()}
              data-testid="team-invite-send"
            >
              Send Invitation
            </Button>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
          {formError ? (
            <div className="md:col-span-3">
              <InlineAlert tone="error">{formError}</InlineAlert>
            </div>
          ) : null}
        </div>
      ) : (
        <div>
          <Button
            variant="secondary"
            iconLeft={<Plus aria-hidden="true" size={16} />}
            onClick={() => setOpen(true)}
            data-testid="team-add"
          >
            Add Team Member
          </Button>
        </div>
      )}
    </div>
  );
}
