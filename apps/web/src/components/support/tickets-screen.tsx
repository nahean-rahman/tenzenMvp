"use client";
// WF-078 Tickets List and WF-080 Queue Management `/support/tickets?view=` (spec 07 "Ticket list"; TKT-02, TKT-06,
// TKT-13, TKT-15/16).
// - Saved views (07): My open · Unassigned · Urgent · SLA at risk · Pending customer · Resolved (7d) · All, with the
//   server's `viewCounts`. Columns: ID, subject, requester (buyer / supplier badge), category, priority, status,
//   assignee, SLA indicator, related object, updated. Filters on top of a view: search, status, priority, category,
//   sort. Bulk (support.tickets.manage, BR-TKT-15): assign, change priority, merge, close; per-ticket results.
// - `view=queue` (WF-080 with FF_TICKET_AUTO_ROUTING off, B-30): unassigned tickets by category, open load per agent
//   and manual assignment. "Auto-assign Now" and routing rules are the proposed F-SUPP-05 and are not built.
// - `view=escalated` (scope G1): open escalations to the caller's team (TKT-15; Super Admin and Support see all), closed
//   by the target team with a note (TKT-16).
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { guardFocus, rowActionFallback } from "@tenzen/ui/focus";
import { Plus, Search } from "lucide-react";
import {
  TICKET_CATEGORIES,
  TICKET_PRIORITY_VALUES,
  TICKET_STATUSES,
  type SupportTicketSummary,
  type TicketBulkResult,
  type TicketPriority,
  type TicketStatus,
  type TicketView,
} from "@tenzen/shared";
import {
  Button,
  Card,
  CursorPagination,
  DataTable,
  DateText,
  Dialog,
  EmptyState,
  FormField,
  Input,
  QueueBoard,
  RecordId,
  Select,
  Textarea,
  TicketPriorityBadge,
  TicketStatusBadge,
  getStatus,
  ticketCategoryLabel,
  ticketPriorityLabel,
  useToast,
  type Column,
  type QueueGroup,
} from "@tenzen/ui";
import {
  assignTicket,
  bulkTickets,
  closeEscalation,
  listAgents,
  listEscalations,
  listTickets,
  type ApiFailure,
} from "./api";
import {
  FormError,
  LinkTabs,
  ListSkeleton,
  LoadFailure,
  PageHeader,
  RequesterLine,
  SlaCell,
  Stack,
  describeFailure,
  linkClass,
  useResource,
} from "./common";
import {
  ESCALATED_VIEW,
  ESCALATION_TEAM_LABELS,
  LIST_VIEWS,
  TICKET_VIEW_LABELS,
  humanise,
  ticketsUrl,
  type ScreenView,
} from "./labels";

const PAGE = 25;
type Agent = { id: string; name: string; open: number };

type Filters = { status: string; priority: string; category: string; sort: string };
const NO_FILTERS: Filters = { status: "any", priority: "any", category: "any", sort: "default" };
const SORTS = [
  { value: "default", label: "View default" },
  { value: "sla_asc", label: "Most urgent SLA first" },
  { value: "updated_desc", label: "Recently updated" },
  { value: "created_desc", label: "Newest first" },
  { value: "priority_desc", label: "Highest priority" },
];

export interface TicketsScreenProps {
  view: ScreenView;
  initialQ?: string | undefined;
  initialCategory?: string | undefined;
  /** support.tickets.manage: bulk actions, queue assignment, New Ticket. */
  canManage: boolean;
  /** support.tickets.work: close an escalation to the caller's team (TKT-16). */
  canWork: boolean;
}

export function TicketsScreen(props: TicketsScreenProps) {
  const { view, canManage } = props;
  const viewTabs = [
    ...LIST_VIEWS.map((v) => ({ value: v as string, label: TICKET_VIEW_LABELS[v], href: ticketsUrl(v) })),
    { value: "queue", label: "Queue", href: ticketsUrl("queue") },
    { value: ESCALATED_VIEW, label: "Escalated to My Team", href: ticketsUrl(ESCALATED_VIEW) },
  ];
  return (
    <div className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6" data-testid="support-tickets" data-view={view}>
      <PageHeader
        title={view === "queue" ? "Queue Management" : view === ESCALATED_VIEW ? "Escalations" : "Tickets"}
        subtitle={
          view === "queue"
            ? "Assign unassigned tickets and balance agent load."
            : view === ESCALATED_VIEW
              ? "Tickets escalated to your team. Close the escalation with a note when your team is done."
              : "All buyer and supplier tickets in your area."
        }
        actions={
          canManage ? (
            <Button asChild variant="primary">
              <Link href="/support/tickets/new" data-testid="tickets-new">
                <Plus aria-hidden="true" size={16} />
                New Ticket
              </Link>
            </Button>
          ) : null
        }
      />
      <LinkTabs label="Ticket views" items={viewTabs} current={view} testId="ticket-views" />
      {view === "queue" ? (
        <QueueView canManage={canManage} />
      ) : view === ESCALATED_VIEW ? (
        <EscalationsView canWork={props.canWork} />
      ) : (
        <ListView {...props} view={view} />
      )}
    </div>
  );
}

// ---- List views (WF-078) ---------------------------------------------------------------------------------------------

function ListView({
  view,
  initialQ,
  initialCategory,
  canManage,
}: TicketsScreenProps & { view: TicketView }) {
  const router = useRouter();
  const toast = useToast();
  const start: Filters = {
    ...NO_FILTERS,
    ...(initialCategory && (TICKET_CATEGORIES as readonly string[]).includes(initialCategory)
      ? { category: initialCategory }
      : {}),
  };
  const [filters, setFilters] = useState<Filters>(start);
  const [draftQ, setDraftQ] = useState(initialQ ?? "");
  const [q, setQ] = useState(initialQ ?? "");
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const cursor = cursors[cursors.length - 1];
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState<{ action: BulkAction; ids: string[] } | null>(null);
  const [bulkResult, setBulkResult] = useState<TicketBulkResult | null>(null);

  const { res, reload } = useResource(
    () =>
      listTickets({
        view,
        ...(filters.status !== "any" ? { status: [filters.status as TicketStatus] } : {}),
        ...(filters.priority !== "any" ? { priority: [filters.priority as TicketPriority] } : {}),
        ...(filters.category !== "any" ? { category: [filters.category] } : {}),
        ...(filters.sort !== "default" ? { sort: filters.sort as "sla_asc" } : {}),
        ...(q ? { q } : {}),
        cursor,
        limit: PAGE,
      }),
    [view, filters, q, cursor],
  );
  const agents = useResource(() => (canManage ? listAgents() : Promise.resolve({ ok: true as const, data: [] as Agent[] })), [canManage]);

  const setFilter = (k: keyof Filters, v: string) => {
    setFilters((f) => ({ ...f, [k]: v }));
    setCursors([undefined]);
    setSelected(new Set());
  };
  const filtered = q !== "" || JSON.stringify(filters) !== JSON.stringify(NO_FILTERS);
  const submitSearch = (e: FormEvent) => {
    e.preventDefault();
    const v = draftQ.trim();
    setQ(v);
    setCursors([undefined]);
    router.replace(ticketsUrl(view, v), { scroll: false });
  };
  const clear = () => {
    setFilters(NO_FILTERS);
    setDraftQ("");
    setQ("");
    setCursors([undefined]);
    router.replace(ticketsUrl(view), { scroll: false });
  };

  const columns: Column<SupportTicketSummary>[] = [
    {
      id: "ticket",
      header: "Ticket",
      hideable: false,
      mobile: "title",
      cell: (t) => (
        <Stack
          title={
            <Link href={`/support/tickets/${t.id}`} className={linkClass} data-testid={`ticket-link-${t.id}`}>
              {t.subject}
            </Link>
          }
          sub={<RecordId id={t.id} />}
        />
      ),
    },
    { id: "requester", header: "Requester", mobile: "field", cell: (t) => <RequesterLine r={t.requester} /> },
    { id: "category", header: "Category", defaultHidden: true, cell: (t) => ticketCategoryLabel(t.category) },
    { id: "priority", header: "Priority", mobile: "field", cell: (t) => <TicketPriorityBadge priority={t.priority} /> },
    { id: "status", header: "Status", mobile: "status", cell: (t) => <TicketStatusBadge status={t.status} /> },
    { id: "sla", header: "SLA", mobile: "field", cell: (t) => <SlaCell sla={t.sla} variant="text" /> },
    {
      id: "assignee",
      header: "Assignee",
      // M5 UX-2: from 1270 px beside the sidebar; the narrower table (from about 1150) leaves it to the Columns menu views.
      showFrom: "4xl",
      cell: (t) => (t.assignee ? <span className="[overflow-wrap:anywhere]">{t.assignee.name}</span> : <span className="text-ink-muted">Unassigned</span>),
    },
    {
      id: "related",
      header: "Related",
      showFrom: "5xl",
      cell: (t) =>
        t.related ? (
          <Stack title={<RecordId id={t.related.id} />} sub={humanise(t.related.type)} />
        ) : (
          <span className="text-ink-muted">—</span>
        ),
    },
    {
      id: "updated",
      header: "Updated",
      showFrom: "5xl",
      cell: (t) => <DateText value={t.updatedAt} />,
    },
  ];

  const counts = res.state === "ready" ? res.data.viewCounts : null;

  return (
    <Card className="flex min-w-0 flex-col gap-4">
      {counts ? (
        <p className="t-small text-ink-muted" data-testid="view-count">
          {TICKET_VIEW_LABELS[view]}: {counts[view] ?? 0} ticket{(counts[view] ?? 0) === 1 ? "" : "s"}
          {view !== "all" && counts.all !== undefined ? ` · ${counts.all} in your area` : ""}
        </p>
      ) : null}
      <form role="search" onSubmit={submitSearch} className="flex flex-wrap items-end gap-3">
        <FormField label="Search" className="min-w-0 flex-1 basis-64">
          <Input
            type="search"
            value={draftQ}
            onChange={(e) => setDraftQ(e.target.value)}
            placeholder="TKT- ID, subject, requester, company"
            maxLength={200}
            data-testid="tickets-search"
          />
        </FormField>
        <Button type="submit" variant="secondary">
          <Search aria-hidden="true" size={16} />
          Search
        </Button>
      </form>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-4">
        <FormField label="Status">
          <Select
            name="status"
            value={filters.status}
            onValueChange={(v) => setFilter("status", v)}
            options={[{ value: "any", label: "Any status" }, ...TICKET_STATUSES.map((s) => ({ value: s, label: getStatus("ticket", s).label }))]}
          />
        </FormField>
        <FormField label="Priority">
          <Select
            name="priority"
            value={filters.priority}
            onValueChange={(v) => setFilter("priority", v)}
            options={[{ value: "any", label: "Any priority" }, ...TICKET_PRIORITY_VALUES.map((p) => ({ value: p, label: ticketPriorityLabel(p) }))]}
          />
        </FormField>
        <FormField label="Category">
          <Select
            name="category"
            value={filters.category}
            onValueChange={(v) => setFilter("category", v)}
            options={[{ value: "any", label: "Any category" }, ...TICKET_CATEGORIES.map((c) => ({ value: c, label: ticketCategoryLabel(c) }))]}
          />
        </FormField>
        <FormField label="Sort">
          <Select name="sort" value={filters.sort} onValueChange={(v) => setFilter("sort", v)} options={SORTS} />
        </FormField>
      </div>
      {filtered ? (
        <div>
          <Button variant="ghost" size="sm" onClick={clear} data-testid="tickets-clear">
            Clear Filters
          </Button>
        </div>
      ) : null}

      {bulkResult ? <BulkSummary result={bulkResult} onDismiss={() => setBulkResult(null)} /> : null}

      {res.state === "loading" ? (
        <ListSkeleton label="Loading tickets" columns={7} />
      ) : res.state === "error" ? (
        <LoadFailure failure={res.failure} onRetry={() => void reload()} resource="tickets" next={ticketsUrl(view, q)} />
      ) : res.data.items.length === 0 ? (
        <div data-testid="tickets-empty">
          <EmptyState
            headingLevel={2}
            title={filtered ? "No tickets match these filters" : "No tickets in this view. Nice work."}
            description={filtered ? "Change or clear the filters to see more tickets." : "New tickets appear here as they arrive."}
            {...(filtered
              ? { action: <Button variant="secondary" onClick={clear}>Clear Filters</Button> }
              : {})}
          />
        </div>
      ) : (
        <>
          <div data-testid="tickets-table">
            <DataTable
              label={`${TICKET_VIEW_LABELS[view]} tickets`}
              columns={columns}
              rows={res.data.items}
              getRowId={(t) => t.id}
              getRowLabel={(t) => `${t.id} ${t.subject}`}
              manualSort
              tableFrom="3xl"
              selectable={canManage}
              selectedIds={selected}
              onSelectedIdsChange={setSelected}
              {...(canManage
                ? {
                    bulkActions: (ids: string[]) => (
                      <div className="flex flex-wrap gap-2" data-testid="tickets-bulk">
                        <Button size="sm" variant="secondary" onClick={() => setBulk({ action: "assign", ids })} data-testid="bulk-assign">
                          Assign
                        </Button>
                        <Button size="sm" variant="secondary" onClick={() => setBulk({ action: "set_priority", ids })} data-testid="bulk-priority">
                          Change Priority
                        </Button>
                        <Button size="sm" variant="secondary" onClick={() => setBulk({ action: "merge", ids })} data-testid="bulk-merge">
                          Merge
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => setBulk({ action: "close", ids })} data-testid="bulk-close">
                          Close
                        </Button>
                      </div>
                    ),
                  }
                : {})}
            />
          </div>
          {cursors.length > 1 || res.data.nextCursor ? (
            <CursorPagination
              hasPrev={cursors.length > 1}
              hasNext={!!res.data.nextCursor}
              onPrev={() => setCursors((c) => c.slice(0, -1))}
              onNext={() => {
                const n = res.data.nextCursor;
                if (n) setCursors((c) => [...c, n]);
              }}
            />
          ) : null}
        </>
      )}
      {bulk ? (
        <BulkDialog
          action={bulk.action}
          ids={bulk.ids}
          agents={agents.res.state === "ready" ? agents.res.data : []}
          onClose={() => setBulk(null)}
          onDone={(r) => {
            setBulk(null);
            setSelected(new Set());
            setBulkResult(r);
            const ok = r.results.filter((x) => x.ok).length;
            toast.toast({
              tone: ok === r.results.length ? "success" : "warning",
              title: `${ok} of ${r.results.length} ticket${r.results.length === 1 ? "" : "s"} updated`,
            });
            void reload({ quiet: true });
          }}
        />
      ) : null}
    </Card>
  );
}

type BulkAction = "assign" | "set_priority" | "merge" | "close";
const BULK_TITLE: Record<BulkAction, string> = {
  assign: "Assign",
  set_priority: "Change priority of",
  merge: "Merge",
  close: "Close",
};

function BulkDialog({
  action,
  ids,
  agents,
  onClose,
  onDone,
}: {
  action: BulkAction;
  ids: string[];
  agents: readonly Agent[];
  onClose: () => void;
  onDone: (r: TicketBulkResult) => void;
}) {
  const [assigneeId, setAssigneeId] = useState("");
  const [priority, setPriority] = useState("");
  const [target, setTarget] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [busy, setBusy] = useState(false);
  const n = ids.length;
  const title = `${BULK_TITLE[action]} ${n} ticket${n === 1 ? "" : "s"}?`;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setFailure(null);
    const t = target.trim().toUpperCase();
    if (action === "assign" && !assigneeId) return setError("Choose an agent.");
    if (action === "set_priority" && !priority) return setError("Choose a priority.");
    if (action === "merge" && !/^TKT-[0-9]{4,8}$/.test(t)) return setError("Enter the ticket to merge into, like TKT-8821.");
    if (action === "merge" && ids.includes(t)) return setError("The target must not be one of the selected tickets.");
    setBusy(true);
    const r = await bulkTickets({
      ticketIds: ids,
      action,
      ...(action === "assign" ? { assigneeId } : {}),
      ...(action === "set_priority" ? { priority: priority as TicketPriority } : {}),
      ...(action === "merge" ? { targetTicketId: t } : {}),
      ...(note.trim() && (action === "merge" || action === "close") ? { note: note.trim() } : {}),
    });
    setBusy(false);
    if (r.ok) onDone(r.data);
    else setFailure(r);
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o && !busy) onClose();
      }}
      title={title}
      description={
        action === "merge"
          ? "Each selected ticket is closed as a duplicate and its conversation shows on the target ticket."
          : action === "close"
            ? "Closed tickets stop their SLA clock. Requesters are notified."
            : "Each ticket is checked on its own; the result lists any that could not be changed."
      }
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="bulk-form" variant={action === "close" ? "danger" : "primary"} loading={busy} data-testid="bulk-confirm">
            {action === "assign" ? "Assign Tickets" : action === "set_priority" ? "Change Priority" : action === "merge" ? "Merge Tickets" : "Close Tickets"}
          </Button>
        </>
      }
    >
      <form id="bulk-form" noValidate onSubmit={submit} className="flex flex-col gap-4" data-testid="bulk-dialog">
        {action === "assign" ? (
          <FormField label="Agent" required error={error}>
            <Select
              name="assigneeId"
              placeholder="Choose an agent"
              value={assigneeId || undefined}
              onValueChange={setAssigneeId}
              invalid={!!error}
              options={agents.map((a) => ({ value: a.id, label: `${a.name} (${a.open} open)` }))}
            />
          </FormField>
        ) : null}
        {action === "set_priority" ? (
          <FormField label="Priority" required error={error} hint="SLA due times are recalculated from the new priority.">
            <Select
              name="priority"
              placeholder="Choose a priority"
              value={priority || undefined}
              onValueChange={setPriority}
              invalid={!!error}
              options={TICKET_PRIORITY_VALUES.map((p) => ({ value: p, label: ticketPriorityLabel(p) }))}
            />
          </FormField>
        ) : null}
        {action === "merge" ? (
          <FormField label="Merge into ticket" required error={error}>
            <Input value={target} onChange={(e) => setTarget(e.target.value)} placeholder="TKT-8821" autoCapitalize="characters" spellCheck={false} data-testid="bulk-target" />
          </FormField>
        ) : null}
        {action === "merge" || action === "close" ? (
          <FormField label="Note" optional hint="Recorded in the audit log.">
            <Textarea rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
          </FormField>
        ) : null}
        <FormError failure={failure} testId="bulk-error" next="/support/tickets" />
      </form>
    </Dialog>
  );
}

function BulkSummary({ result, onDismiss }: { result: TicketBulkResult; onDismiss: () => void }) {
  const failed = result.results.filter((r) => !r.ok);
  return (
    <div className="flex flex-col gap-2 rounded-md border border-line bg-surface-raised p-3" role="status" data-testid="bulk-result">
      <p className="t-body-strong text-ink">
        {result.results.length - failed.length} updated, {failed.length} not changed
      </p>
      {failed.length ? (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {failed.map((f) => (
            <li key={f.ticketId} className="t-small text-ink">
              <RecordId id={f.ticketId} />: {f.error?.reason ? humanise(f.error.reason) : humanise(f.error?.code?.toLowerCase() ?? "not changed")}
            </li>
          ))}
        </ul>
      ) : null}
      <div>
        <Button size="sm" variant="ghost" onClick={onDismiss}>
          Dismiss
        </Button>
      </div>
    </div>
  );
}

// ---- Queue (WF-080) -----------------------------------------------------------------------------------------------

function QueueView({ canManage }: { canManage: boolean }) {
  const toast = useToast();
  const { res, reload } = useResource(() => listTickets({ view: "queue", limit: 100 }), []);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ id: string; failure: ApiFailure } | null>(null);
  const boardRef = useRef<HTMLDivElement>(null);

  if (res.state === "loading") return <QueueBoard groups={[]} agents={[]} loading />;
  if (res.state === "error")
    return <LoadFailure failure={res.failure} onRetry={() => void reload()} resource="the ticket queues" next="/support/tickets?view=queue" />;

  const page = res.data;
  const byCat = new Map<string, SupportTicketSummary[]>();
  for (const t of page.items) byCat.set(t.category, [...(byCat.get(t.category) ?? []), t]);
  const groups: QueueGroup[] = (page.queue?.byCategory ?? []).map((g) => ({
    category: g.category,
    count: g.unassigned,
    href: `/support/tickets?view=unassigned&category=${g.category}`,
    tickets: (byCat.get(g.category) ?? []).map((t) => ({
      id: t.id,
      subject: t.subject,
      priority: t.priority,
      href: `/support/tickets/${t.id}`,
      requester: t.requester.kind === "user" ? null : { name: t.requester.name, kind: t.requester.kind },
      sla: t.sla.indicator === "stopped" ? null : { state: t.sla.indicator, dueAt: t.sla.firstRespondedAt ? t.sla.resolutionDue : (t.sla.firstResponseDue ?? t.sla.resolutionDue) },
    })),
  }));
  const agentLoad = page.queue?.agentLoad ?? [];
  const agents = agentLoad.flatMap((a) => (a.agent.id ? [{ id: a.agent.id, name: a.agent.name, openCount: a.open }] : []));

  const assign = async (ticketId: string) => {
    const agentId = picks[ticketId];
    if (!agentId) {
      setFailure({ id: ticketId, failure: { ok: false, status: 422, code: "VALIDATION_FAILED", reason: null, message: "Choose an agent first.", issues: [], requestId: null, details: {} } });
      return;
    }
    const trigger = document.getElementById(`queue-assign-${ticketId}`);
    const fallback = rowActionFallback(
      () => boardRef.current,
      ticketId,
      () => boardRef.current?.querySelector<HTMLElement>("h2, h3") ?? null,
    );
    setBusy(ticketId);
    setFailure(null);
    const r = await assignTicket(ticketId, agentId);
    setBusy(null);
    if (!r.ok) {
      setFailure({ id: ticketId, failure: r });
      return;
    }
    toast.toast({ tone: "success", title: `${ticketId} assigned to ${r.data.assignee?.name ?? "the agent"}` });
    // A11Y-1: the assigned ticket leaves the queue with its Assign button; focus moves to the next ticket's Assign, else
    // the Unassigned heading or the page h1, instead of <body>.
    guardFocus(trigger, fallback);
    void reload({ quiet: true });
  };

  return (
    <div ref={boardRef} data-testid="queue-board" className="flex flex-col gap-4">
      <p className="t-small text-ink-muted" data-testid="queue-manual-note">
        Tickets are assigned manually. Automatic routing rules are not switched on.
      </p>
      <QueueBoard
        groups={groups}
        agents={agents}
        linkComponent={Link}
        {...(canManage
          ? {
              renderTicketAction: (t) => (
                <div className="flex flex-col gap-1.5" data-row-actions={t.id}>
                  <div className="flex flex-wrap items-center gap-2">
                    <Select
                      aria-label={`Agent for ${t.id}`}
                      {...(failure?.id === t.id ? { invalid: true, "aria-describedby": `queue-error-${t.id}` } : {})}
                      placeholder="Choose an agent"
                      value={picks[t.id] || undefined}
                      onValueChange={(v) => setPicks((p) => ({ ...p, [t.id]: v }))}
                      options={agents.map((a) => ({ value: a.id, label: `${a.name} (${a.openCount} open)` }))}
                      className="min-w-0 flex-1"
                    />
                    <Button
                      id={`queue-assign-${t.id}`}
                      size="sm"
                      variant="secondary"
                      loading={busy === t.id}
                      onClick={() => void assign(t.id)}
                      aria-label={`Assign ${t.id}`}
                      data-row-primary
                      data-testid={`queue-assign-${t.id}`}
                    >
                      Assign
                    </Button>
                  </div>
                  {failure?.id === t.id ? (
                    <p id={`queue-error-${t.id}`} role="alert" className="t-small text-error-strong">
                      {failure.failure.message && failure.failure.status === 422 && !failure.failure.issues.length
                        ? failure.failure.message
                        : describeFailure(failure.failure)}
                    </p>
                  ) : null}
                </div>
              ),
            }
          : {})}
      />
    </div>
  );
}

// ---- Escalated to my team (scope G1; TKT-15/16) -------------------------------------------------------------------------

function EscalationsView({ canWork }: { canWork: boolean }) {
  const toast = useToast();
  const [status, setStatus] = useState<"open" | "closed">("open");
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const cursor = cursors[cursors.length - 1];
  const { res, reload } = useResource(() => listEscalations({ status, cursor }), [status, cursor]);
  const [closing, setClosing] = useState<{ id: string; ticketId: string } | null>(null);

  return (
    <Card className="flex min-w-0 flex-col gap-4" data-testid="escalations-view">
      <FormField label="Status" className="w-full md:w-56">
        <Select
          name="status"
          value={status}
          onValueChange={(v) => {
            setStatus(v as "open" | "closed");
            setCursors([undefined]);
          }}
          options={[
            { value: "open", label: "Open" },
            { value: "closed", label: "Closed" },
          ]}
        />
      </FormField>
      {res.state === "loading" ? (
        <ListSkeleton label="Loading escalations" columns={5} />
      ) : res.state === "error" ? (
        <LoadFailure failure={res.failure} onRetry={() => void reload()} resource="escalations" next="/support/tickets?view=escalated" />
      ) : res.data.items.length === 0 ? (
        <div data-testid="escalations-empty">
          <EmptyState
            headingLevel={2}
            title={status === "open" ? "No open escalations for your team" : "No closed escalations yet"}
            description="Support agents escalate tickets to Operations, Finance, Verification or Disputes when those teams need to act."
          />
        </div>
      ) : (
        <>
          <ul className="m-0 flex list-none flex-col gap-3 p-0" data-testid="escalations-list">
            {res.data.items.map((e) => (
              <li key={e.id} className="flex flex-col gap-2 rounded-md border border-line p-4" data-escalation={e.id}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <Stack
                    title={
                      <Link href={`/support/tickets/${e.ticket.id}`} className={linkClass}>
                        {e.ticket.subject}
                      </Link>
                    }
                    sub={
                      <>
                        <RecordId id={e.ticket.id} /> · {ticketCategoryLabel(e.ticket.category)} · To {ESCALATION_TEAM_LABELS[e.targetTeam]}
                      </>
                    }
                  />
                  <span className="flex flex-wrap gap-2">
                    <TicketPriorityBadge priority={e.ticket.priority} />
                    <TicketStatusBadge status={e.ticket.status} />
                  </span>
                </div>
                <p className="t-body break-words text-ink">{e.reason}</p>
                <p className="t-small text-ink-muted">
                  Escalated by {e.createdBy?.name ?? "Support"} on <DateText value={e.createdAt} />
                  {e.status === "closed" && e.closedAt ? (
                    <>
                      {" "}· Closed by {e.closedBy?.name ?? "staff"} on <DateText value={e.closedAt} />
                    </>
                  ) : null}
                </p>
                {e.closeNote ? <p className="t-small break-words text-ink">Close note: {e.closeNote}</p> : null}
                {e.status === "open" && canWork && e.canClose ? (
                  <div>
                    <Button size="sm" variant="secondary" onClick={() => setClosing({ id: e.id, ticketId: e.ticket.id })} data-testid={`escalation-close-${e.id}`}>
                      Close Escalation
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
          {cursors.length > 1 || res.data.nextCursor ? (
            <CursorPagination
              hasPrev={cursors.length > 1}
              hasNext={!!res.data.nextCursor}
              onPrev={() => setCursors((c) => c.slice(0, -1))}
              onNext={() => {
                const n = res.data.nextCursor;
                if (n) setCursors((c) => [...c, n]);
              }}
            />
          ) : null}
        </>
      )}
      {closing ? (
        <CloseEscalationDialog
          ticketId={closing.ticketId}
          onClose={() => setClosing(null)}
          onConfirm={async (note) => {
            const r = await closeEscalation(closing.id, note);
            if (!r.ok) return r;
            setClosing(null);
            toast.toast({ tone: "success", title: `Escalation on ${closing.ticketId} closed` });
            void reload({ quiet: true });
            return null;
          }}
        />
      ) : null}
    </Card>
  );
}

export function CloseEscalationDialog({
  ticketId,
  onClose,
  onConfirm,
}: {
  ticketId: string;
  onClose: () => void;
  onConfirm: (note: string) => Promise<ApiFailure | null>;
}) {
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (note.trim().length < 3) return setError("Write what your team did (at least 3 characters).");
    setError(null);
    setBusy(true);
    const f = await onConfirm(note.trim());
    setBusy(false);
    setFailure(f);
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o && !busy) onClose();
      }}
      title={`Close the escalation on ${ticketId}?`}
      description="The ticket stays with its support agent; your note is added to its activity."
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="close-escalation-form" variant="primary" loading={busy} data-testid="escalation-close-confirm">
            Close Escalation
          </Button>
        </>
      }
    >
      <form id="close-escalation-form" noValidate onSubmit={submit} className="flex flex-col gap-4">
        <FormField label="Note" required error={error} hint="Recorded in the audit log.">
          <Textarea rows={4} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} data-testid="escalation-close-note" />
        </FormField>
        <FormError failure={failure} testId="escalation-close-error" next="/support/tickets?view=escalated" />
      </form>
    </Dialog>
  );
}
