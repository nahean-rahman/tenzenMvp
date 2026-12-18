"use client";
// WF-059 User Management list: tabs All / Buyers / Supplier Users / Staff (AUSR-01) plus Staff Invites (AUSR-11..13,
// Super Admin), search and status filter, suspend / reactivate / deactivate with a reason (AUSR-03/04/10), Invite
// Staff (AUSR-09) and CSV export (AUSR-07, behind FF_EXTRA_EXPORTS, Super Admin).
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Download, Plus, Search } from "lucide-react";
import {
  Badge,
  Button,
  CursorPagination,
  DataTable,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  FormField,
  IconButton,
  Input,
  Select,
  Tabs,
  useToast,
  type Column,
  tapTarget,
} from "@tenzen/ui";
import { MoreVertical } from "lucide-react";
import {
  deactivateStaff,
  listUsers,
  reactivateUser,
  suspendUser,
  usersExportUrl,
  type AdminUser,
  type UserStatus,
  type UserType,
} from "../common/api";
import {
  ListSkeleton,
  LoadFailure,
  PageHeader,
  ReasonDialog,
  TYPE_LABEL,
  UserStatusBadge,
  rolesText,
  shortDate,
  useResource,
} from "../common/ui";
import { InviteStaffDialog } from "./invite-staff-dialog";
import { StaffInvitesPanel } from "./staff-invites-panel";

type TabKey = "all" | UserType | "invites";
const TABS: { value: TabKey; label: string }[] = [
  { value: "all", label: "All" },
  { value: "buyer", label: "Buyers" },
  { value: "supplier", label: "Supplier Users" },
  { value: "staff", label: "Staff" },
];

const STATUS_OPTIONS = [
  { value: "any", label: "Any" },
  { value: "active", label: "Active" },
  { value: "pending_email", label: "Email Unverified" },
  { value: "suspended", label: "Suspended" },
  { value: "deactivated", label: "Deactivated" },
];

type RowAction = { kind: "suspend" | "reactivate" | "deactivate"; user: AdminUser };

export function UsersScreen({
  selfId,
  canSuspend,
  canManageStaff,
  canExport,
  initial,
}: {
  selfId: string;
  canSuspend: boolean;
  canManageStaff: boolean;
  canExport: boolean;
  initial: { tab?: string | undefined; q?: string | undefined; status?: string | undefined };
}) {
  const router = useRouter();
  const tabs = canManageStaff
    ? [...TABS, { value: "invites" as const, label: "Staff Invites" }]
    : TABS;
  const startTab = (tabs.find((t) => t.value === initial.tab)?.value ?? "all") as TabKey;
  const [tab, setTab] = useState<TabKey>(startTab);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [invitesVersion, setInvitesVersion] = useState(0);

  const changeTab = (v: string) => {
    setTab(v as TabKey);
    const p = new URLSearchParams(window.location.search);
    if (v === "all") p.delete("tab");
    else p.set("tab", v);
    p.delete("cursor");
    const s = p.toString();
    router.replace(`/admin/users${s ? `?${s}` : ""}`, { scroll: false });
  };

  return (
    <div className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6" data-testid="admin-users">
      <PageHeader
        title="User Management"
        subtitle="Buyers, supplier users and Tenzen staff."
        actions={
          <>
            {canExport ? (
              <ExportButton type={tab === "all" || tab === "invites" ? undefined : tab} />
            ) : null}
            {canManageStaff ? (
              <Button
                variant="primary"
                iconLeft={<Plus aria-hidden="true" size={16} />}
                onClick={() => setInviteOpen(true)}
                data-testid="invite-staff"
              >
                Invite Staff
              </Button>
            ) : null}
          </>
        }
      />
      <Tabs
        label="User type"
        value={tab}
        onValueChange={changeTab}
        items={tabs.map((t) => ({
          value: t.value,
          label: t.label,
          content:
            t.value === "invites" ? (
              <StaffInvitesPanel key={invitesVersion} />
            ) : (
              <UsersPanel
                type={t.value === "all" ? undefined : t.value}
                selfId={selfId}
                canSuspend={canSuspend}
                canManageStaff={canManageStaff}
                initialQ={initial.q}
                initialStatus={initial.status}
              />
            ),
        }))}
      />
      {canManageStaff ? (
        <InviteStaffDialog
          open={inviteOpen}
          onOpenChange={setInviteOpen}
          onInvited={() => {
            setInvitesVersion((v) => v + 1);
            changeTab("invites");
          }}
        />
      ) : null}
    </div>
  );
}

function ExportButton({ type }: { type: UserType | undefined }) {
  // AUSR-07 answers text/csv with Content-Disposition: attachment, so a plain link downloads it with the session cookie.
  return (
    <Button asChild variant="outline" iconLeft={<Download aria-hidden="true" size={16} />}>
      <a href={usersExportUrl({ type })} download data-testid="export-users">
        Export CSV
      </a>
    </Button>
  );
}

function UsersPanel({
  type,
  selfId,
  canSuspend,
  canManageStaff,
  initialQ,
  initialStatus,
}: {
  type: UserType | undefined;
  selfId: string;
  canSuspend: boolean;
  canManageStaff: boolean;
  initialQ: string | undefined;
  initialStatus: string | undefined;
}) {
  const toast = useToast();
  const [draftQ, setDraftQ] = useState(initialQ ?? "");
  const [q, setQ] = useState(initialQ ?? "");
  const [status, setStatus] = useState<string>(
    STATUS_OPTIONS.some((o) => o.value === initialStatus) ? initialStatus! : "any",
  );
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const cursor = cursors[cursors.length - 1];
  const [action, setAction] = useState<RowAction | null>(null);

  const { res, reload } = useResource(
    () =>
      listUsers({
        type,
        q: q || undefined,
        status: status === "any" ? undefined : (status as UserStatus),
        cursor,
      }),
    [type, q, status, cursor],
  );

  const filtered = q !== "" || status !== "any";
  const clearFilters = () => {
    setDraftQ("");
    setQ("");
    setStatus("any");
    setCursors([undefined]);
  };

  const canAct = (u: AdminUser) => u.id !== selfId && (u.type !== "staff" || canManageStaff);
  const actionsFor = (u: AdminUser): RowAction["kind"][] => {
    const out: RowAction["kind"][] = [];
    if (!canAct(u)) return out;
    if (canSuspend && u.status === "active") out.push("suspend");
    if (canSuspend && u.status === "suspended") out.push("reactivate");
    if (canManageStaff && u.status === "deactivated") out.push("reactivate");
    if (canManageStaff && u.type === "staff" && u.status !== "deactivated") out.push("deactivate");
    return out;
  };

  const columns = useMemo<Column<AdminUser>[]>(
    () => [
      {
        id: "user",
        header: "User",
        hideable: false,
        mobile: "title",
        cell: (u) => (
          <div className="flex min-w-0 flex-col">
            <Link
              href={`/admin/users/${u.id}`}
              // `anywhere` (not break-word) lowers the min-content width, so a long unbreakable name wraps instead of
              // widening the table past its box at 1280 (T6-22).
              className={`t-body-strong text-ink underline-offset-2 [overflow-wrap:anywhere] hover:underline focus-visible:shadow-focus ${tapTarget}`}
              data-testid="user-link"
            >
              {u.name}
            </Link>
            {/* UX-29 (as UX-13 on WF-037): one line with an ellipsis and the full address on hover (the text itself is
                whole for screen readers). T6-22: capped at 160 px so the widest row (Supplier, Not enrolled, Email
                Unverified, View and the menu) still fits the table box at 1280. */}
            <span className="t-small block max-w-40 truncate text-ink-muted" title={u.email}>
              {u.email}
            </span>
          </div>
        ),
      },
      { id: "type", header: "Type", mobile: "field", cell: (u) => TYPE_LABEL[u.type] },
      {
        id: "org",
        header: "Organization",
        mobile: "field",
        cell: (u) =>
          u.company ? (
            // UX-34: a minimum width so company names wrap to two lines at most, not one word per line (112 px since
            // T6-22, so long test-namespace names can't push the row actions out of the box at 1280).
            <span className="flex min-w-0 flex-col @3xl:min-w-28">
              <span className="[overflow-wrap:anywhere]">{u.company.name}</span>
              <span className="t-mono-id text-ink-muted">{u.company.id}</span>
            </span>
          ) : u.type === "staff" ? (
            "Tenzen"
          ) : (
            "—"
          ),
      },
      { id: "role", header: "Role", mobile: "field", cell: (u) => rolesText(u.roles) },
      {
        id: "twofa",
        header: "2FA",
        // 2FA is mandatory for staff, so a staff account without it is flagged, not shown as a neutral "Off" (UX-16).
        cell: (u) =>
          u.twoFactorEnabled ? (
            <Badge tone="teal">On</Badge>
          ) : u.type === "staff" ? (
            <Badge tone="warning">Not enrolled</Badge>
          ) : (
            <Badge tone="neutral">Off</Badge>
          ),
      },
      {
        id: "lastActive",
        header: "Last Active",
        // UX-34: off by default so every column and the row actions fit the table box at 1280 (the Columns menu
        // shows it; WF-060 always shows it).
        defaultHidden: true,
        cell: (u) => <span className="t-small">{shortDate(u.lastActiveAt)}</span>,
      },
      {
        id: "status",
        header: "Status",
        mobile: "status",
        cell: (u) => <UserStatusBadge status={u.status} />,
      },
    ],
    [],
  );

  const runAction = async (a: RowAction, reason: string) => {
    const call =
      a.kind === "suspend" ? suspendUser : a.kind === "reactivate" ? reactivateUser : deactivateStaff;
    const r = await call(a.user.id, reason);
    if (!r.ok) return r;
    toast.toast({
      tone: "success",
      title:
        a.kind === "suspend"
          ? `${a.user.name} suspended`
          : a.kind === "reactivate"
            ? `${a.user.name} reactivated`
            : `${a.user.name} deactivated`,
      description:
        a.kind === "reactivate"
          ? "They can sign in again."
          : "Their sessions were signed out. The change is in the audit log.",
    });
    void reload({ quiet: true });
    return null;
  };

  return (
    <div className="flex flex-col gap-4">
      <form
        role="search"
        aria-label="Filter users"
        className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4 @2xl:flex-row @2xl:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          setQ(draftQ.trim());
          setCursors([undefined]);
        }}
      >
        <FormField label="Search" className="min-w-0 flex-1">
          <Input
            type="search"
            value={draftQ}
            onChange={(e) => setDraftQ(e.target.value)}
            placeholder="Search name or email"
            prefix={<Search aria-hidden="true" size={16} />}
            data-testid="users-search"
          />
        </FormField>
        <FormField label="Status" className="@2xl:w-56">
          <Select
            options={STATUS_OPTIONS}
            value={status}
            onValueChange={(v) => {
              setStatus(v);
              setCursors([undefined]);
            }}
          />
        </FormField>
        <Button type="submit" variant="outline" data-testid="users-search-submit">
          Search
        </Button>
      </form>

      {res.state === "loading" ? (
        <ListSkeleton label="Loading users" columns={7} />
      ) : res.state === "error" ? (
        <LoadFailure
          failure={res.failure}
          onRetry={() => void reload()}
          resource="the user directory"
          next="/admin/users"
        />
      ) : (
        <>
          <DataTable
            tableFrom="3xl"
            label="Users"
            columns={columns}
            rows={res.data.items}
            getRowId={(u) => u.id}
            getRowLabel={(u) => u.name}
            maxHeightClass="max-h-none"
            rowActions={(u) => {
              const acts = actionsFor(u);
              return (
                <div className="flex items-center justify-end gap-1 whitespace-nowrap" data-testid="user-row-actions">
                  <Button asChild variant="outline" size="sm">
                    <Link href={`/admin/users/${u.id}`} aria-label={`View ${u.name}`}>
                      View
                    </Link>
                  </Button>
                  {acts.length ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <IconButton
                          label={`More actions for ${u.name}`}
                          icon={<MoreVertical size={16} />}
                          size="sm"
                          tooltip={false}
                          data-testid="user-row-menu"
                        />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {acts.map((k) => (
                          <DropdownMenuItem
                            key={k}
                            onSelect={() => setAction({ kind: k, user: u })}
                            data-testid={`user-action-${k}`}
                          >
                            {k === "suspend"
                              ? "Suspend User"
                              : k === "reactivate"
                                ? "Reactivate User"
                                : "Deactivate Staff Account"}
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : (
                    // Keeps View in line with the rows that have a menu (UX-34).
                    <span aria-hidden="true" className="inline-block size-8 shrink-0 max-md:size-11" />
                  )}
                </div>
              );
            }}
            empty={
              filtered ? (
                <EmptyState
                  title="No users match these filters"
                  description="Try a different name or email, or clear the filters."
                  action={
                    <Button variant="outline" onClick={clearFilters} data-testid="clear-filters">
                      Clear Filters
                    </Button>
                  }
                />
              ) : (
                <EmptyState
                  title={type ? `No ${TYPE_LABEL[type].toLowerCase()} accounts yet` : "No users yet"}
                  description="Accounts appear here as soon as people sign up or are invited."
                />
              )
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

      <ReasonDialog
        open={action !== null}
        onOpenChange={(o) => !o && setAction(null)}
        title={
          action
            ? action.kind === "suspend"
              ? `Suspend ${action.user.name}?`
              : action.kind === "reactivate"
                ? `Reactivate ${action.user.name}?`
                : `Deactivate ${action.user.name}?`
            : ""
        }
        description={
          action?.kind === "suspend"
            ? "They are signed out everywhere and can't sign in until reactivated."
            : action?.kind === "deactivate"
              ? "The staff account loses console access permanently. Only a Super Admin can reactivate it."
              : "They can sign in again with their existing password."
        }
        confirmLabel={
          action?.kind === "suspend"
            ? "Suspend User"
            : action?.kind === "deactivate"
              ? "Deactivate Account"
              : "Reactivate User"
        }
        tone={action?.kind === "reactivate" ? "default" : "danger"}
        {...(action && action.kind !== "reactivate" ? { requireTyped: action.user.email } : {})}
        onConfirm={(reason) => (action ? runAction(action, reason) : Promise.resolve(null))}
        testId="user-action-dialog"
      />
    </div>
  );
}
