"use client";
// WF-059 Staff Invites tab (Super Admin): AUSR-11 list by status, AUSR-13 resend (pending or expired, new 7-day
// link), AUSR-12 revoke (pending) behind a named confirmation.
import { useMemo, useState } from "react";
import {
  Badge,
  Button,
  ConfirmDialog,
  CursorPagination,
  DataTable,
  EmptyState,
  FormField,
  Select,
  useToast,
  type BadgeTone,
  type Column,
} from "@tenzen/ui";
import {
  describeFailure,
  listStaffInvitations,
  resendStaffInvitation,
  revokeStaffInvitation,
  type StaffInvitation,
} from "../common/api";
import { ListSkeleton, LoadFailure, rolesText, shortDate, useResource } from "../common/ui";

const STATUS: Record<StaffInvitation["status"], { label: string; tone: BadgeTone }> = {
  pending: { label: "Pending", tone: "info" },
  accepted: { label: "Accepted", tone: "success" },
  revoked: { label: "Revoked", tone: "neutral" },
  expired: { label: "Expired", tone: "warning" },
};

export function StaffInvitesPanel() {
  const toast = useToast();
  const [status, setStatus] = useState<StaffInvitation["status"]>("pending");
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const cursor = cursors[cursors.length - 1];
  const [revoking, setRevoking] = useState<StaffInvitation | null>(null);
  const [resending, setResending] = useState<string | null>(null);
  const { res, reload } = useResource(() => listStaffInvitations({ status, cursor }), [status, cursor]);

  const columns = useMemo<Column<StaffInvitation>[]>(
    () => [
      {
        id: "email",
        header: "Email",
        hideable: false,
        mobile: "title",
        cell: (i) => (
          <span className="t-body-strong block max-w-64 truncate" title={i.email}>
            {i.email}
          </span>
        ),
      },
      { id: "roles", header: "Roles", mobile: "field", cell: (i) => rolesText(i.staffRoles) },
      { id: "by", header: "Invited By", mobile: "field", cell: (i) => i.invitedBy.name },
      { id: "sent", header: "Sent", cell: (i) => shortDate(i.createdAt) },
      { id: "expires", header: "Expires", mobile: "field", cell: (i) => shortDate(i.expiresAt) },
      {
        id: "status",
        header: "Status",
        mobile: "status",
        cell: (i) => (
          <Badge tone={STATUS[i.status].tone} dot>
            {STATUS[i.status].label}
          </Badge>
        ),
      },
    ],
    [],
  );

  const resend = async (i: StaffInvitation) => {
    setResending(i.id);
    const r = await resendStaffInvitation(i.id);
    setResending(null);
    if (!r.ok) {
      toast.toast({ tone: "error", title: "Invitation not resent", description: describeFailure(r) });
      return;
    }
    toast.toast({ tone: "success", title: `Invitation resent to ${i.email}`, description: "The new link expires in 7 days." });
    void reload({ quiet: true });
  };

  return (
    <div className="flex flex-col gap-4" data-testid="staff-invites">
      <div className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4 @2xl:flex-row @2xl:items-end">
        <FormField label="Invitation status" className="@2xl:w-64">
          <Select
            options={(Object.keys(STATUS) as StaffInvitation["status"][]).map((s) => ({
              value: s,
              label: STATUS[s].label,
            }))}
            value={status}
            onValueChange={(v) => {
              setStatus(v as StaffInvitation["status"]);
              setCursors([undefined]);
            }}
          />
        </FormField>
      </div>
      {res.state === "loading" ? (
        <ListSkeleton label="Loading staff invitations" columns={6} />
      ) : res.state === "error" ? (
        <LoadFailure
          failure={res.failure}
          onRetry={() => void reload()}
          resource="staff invitations"
          next="/admin/users?tab=invites"
        />
      ) : (
        <>
          <DataTable
            label="Staff invitations"
            columns={columns}
            rows={res.data.items}
            getRowId={(i) => i.id}
            getRowLabel={(i) => i.email}
            columnToggle={false}
            maxHeightClass="max-h-none"
            rowActions={(i) =>
              i.status === "pending" || i.status === "expired" ? (
                <div className="flex items-center justify-end gap-1">
                  <Button
                    variant="outline"
                    size="sm"
                    loading={resending === i.id}
                    onClick={() => void resend(i)}
                    aria-label={`Resend invitation to ${i.email}`}
                    data-testid="invite-resend"
                  >
                    Resend
                  </Button>
                  {i.status === "pending" ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setRevoking(i)}
                      aria-label={`Revoke invitation to ${i.email}`}
                      data-testid="invite-revoke"
                    >
                      Revoke
                    </Button>
                  ) : null}
                </div>
              ) : null
            }
            empty={
              <EmptyState
                title={`No ${STATUS[status].label.toLowerCase()} invitations`}
                description={
                  status === "pending"
                    ? "Use Invite Staff to add a colleague to the Admin or Support console."
                    : "Choose another status to see other invitations."
                }
              />
            }
          />
          {cursors.length > 1 || res.data.nextCursor ? (
            <CursorPagination
              hasPrev={cursors.length > 1}
              hasNext={!!res.data.nextCursor}
              onPrev={() => setCursors((c) => c.slice(0, -1))}
              onNext={() => setCursors((c) => [...c, res.data.nextCursor ?? undefined])}
              summary={`Page ${cursors.length}`}
            />
          ) : null}
        </>
      )}
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(o) => !o && setRevoking(null)}
        title={revoking ? `Revoke the invitation to ${revoking.email}?` : "Revoke invitation?"}
        description="The link stops working at once. You can send a new invitation later."
        confirmLabel="Revoke Invitation"
        tone="danger"
        onConfirm={async () => {
          if (!revoking) return;
          const r = await revokeStaffInvitation(revoking.id);
          if (!r.ok) throw new Error(describeFailure(r));
          toast.toast({ tone: "success", title: `Invitation to ${revoking.email} revoked` });
          void reload({ quiet: true });
        }}
      />
    </div>
  );
}
