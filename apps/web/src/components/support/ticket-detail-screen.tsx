"use client";
// WF-079 Ticket Detail `/support/tickets/:id` (spec 07 "Ticket detail"; TKT-04…12, TKT-15/16, KB-07, KB-08, UPL-01/02/05).
// - Header: TKT- id and subject, opened date and channel, category / related / status / priority badges, and the
//   actions the server allows (`actions`): Assign, Mark Pending / Resume, Resolve (type + summary, BR-TKT-04), Close,
//   Reopen (BR-TKT-06: a ticket closed > 30 days opens a new linked ticket), Merge, Escalate (BR-TKT-07). "Convert to
//   Dispute" is not built (scope: disputes are opened by the parties, BR-DSP-03).
// - Conversation (CaseThread, internal notes marked, BR-TKT-08) with a composer: Reply / Internal note, canned
//   responses ("Insert Suggested Reply", KB-08), attachments (UPL `ticket_attachment`), unsaved-changes guard.
// - Side: assignment, SLA (first response / resolution, BR-TKT-03), properties (priority, category: TKT-05 with
//   `version`), requester and related record with lookup links, previous / merged / linked tickets, escalations
//   (close with a note, TKT-16), KB suggestions with "Insert Link" (KB-07), and the activity timeline.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { focusFirstInvalid } from "@tenzen/ui/focus";
import { ArrowUpRight, Lock, Search, Send } from "lucide-react";
import {
  TICKET_CATEGORIES,
  TICKET_ESCALATION_TARGET_VALUES,
  TICKET_PRIORITY_VALUES,
  TICKET_RESOLUTION_TYPE_VALUES,
  type CannedResponse,
  type SupportTicket,
  type SupportTicketMessage,
  type TicketEscalationTarget,
  type TicketPriority,
  type TicketResolutionType,
} from "@tenzen/shared";
import {
  Badge,
  Breadcrumbs,
  Button,
  Card,
  CaseThread,
  CaseTimeline,
  DateText,
  Dialog,
  FormField,
  InlineAlert,
  Input,
  KbArticleCard,
  MaskedAmount,
  RadioGroup,
  RecordId,
  Select,
  Textarea,
  TicketPriorityBadge,
  TicketStatusBadge,
  UnsavedChangesDialog,
  ticketCategoryLabel,
  ticketPriorityLabel,
  useToast,
  useUnsavedChangesGuard,
  type UploadItem,
} from "@tenzen/ui";
import { attachmentState, TicketAttachments } from "@/components/buyer/ticket-attachments";
import { startImpersonation } from "@/components/admin/common/api";
import { ReasonDialog } from "@/components/admin/common/ui";
import {
  assignTicket,
  unassignTicket,
  changeTicketStatus,
  closeEscalation,
  escalateTicket,
  getTicket,
  listAgents,
  listCannedResponses,
  listTicketMessages,
  mergeTicket,
  postTicketMessage,
  reopenTicket,
  suggestKbArticles,
  updateTicket,
  type ApiFailure,
  type ApiResult,
} from "./api";
import {
  DetailSkeleton,
  FormError,
  LoadFailure,
  SessionExpired,
  SlaCell,
  Stack,
  describeFailure,
  fieldErrors,
  isSessionExpired,
  linkClass,
  useResource,
} from "./common";
import {
  CHANNEL_LABELS,
  ESCALATION_TEAM_LABELS,
  REQUESTER_KIND_LABELS,
  RESOLUTION_TYPE_LABELS,
  dateText,
  humanise,
} from "./labels";
import { CloseEscalationDialog } from "./tickets-screen";
import {
  appendToDraft,
  kbLinkText,
  lookupHref,
  newestFirst,
  toCaseEvent,
  toCaseMessage,
} from "./ticket-thread";

const MAX_MESSAGE_PAGES = 20;

async function loadAllMessages(id: string): Promise<ApiResult<SupportTicketMessage[]>> {
  const all: SupportTicketMessage[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < MAX_MESSAGE_PAGES; i++) {
    const r = await listTicketMessages(id, cursor);
    if (!r.ok) return r;
    all.push(...r.data.items);
    cursor = r.data.nextCursor;
    if (!cursor) break;
  }
  return { ok: true, data: all };
}

export interface TicketDetailProps {
  ticketId: string;
  userId: string;
  /** support.tickets.work: reply, notes, status, priority / category, escalate, close escalations. */
  canWork: boolean;
  /** support.tickets.manage: assign, merge, reopen. */
  canManage: boolean;
  /** support.kb.manage + FF_KB_EDITOR: "Edit" on KB suggestions. */
  canEditKb: boolean;
  /** admin.users.impersonate: "View as Requester" (IMP-01, read-only; B-46 leaves Support no Admin user page). */
  canImpersonate?: boolean;
}

type ActionDialog =
  | { kind: "assign" }
  | { kind: "unassign" }
  | { kind: "pending" }
  | { kind: "resume" }
  | { kind: "resolve" }
  | { kind: "close" }
  | { kind: "reopen" }
  | { kind: "merge" }
  | { kind: "escalate" }
  | { kind: "close_escalation"; id: string };

export function TicketDetailScreen(props: TicketDetailProps) {
  const { ticketId } = props;
  const next = `/support/tickets/${ticketId}`;
  const ticket = useResource(() => getTicket(ticketId), [ticketId]);
  const messages = useResource(() => loadAllMessages(ticketId), [ticketId]);

  if (ticket.res.state === "loading")
    return (
      <div className="mx-auto w-full max-w-(--layout-content-max)">
        <DetailSkeleton label="Loading the ticket" />
      </div>
    );
  if (ticket.res.state === "error")
    return (
      <div className="mx-auto w-full max-w-(--layout-content-max)">
        <LoadFailure
          failure={ticket.res.failure}
          onRetry={() => void ticket.reload()}
          resource="this ticket"
          next={next}
          headingLevel={1}
          notFoundExit={{ href: "/support/tickets", label: "Back to Tickets" }}
        />
      </div>
    );

  return (
    <Loaded
      {...props}
      t={ticket.res.data}
      onTicket={ticket.set}
      reloadTicket={async () => {
        await ticket.reload({ quiet: true });
      }}
      messages={messages}
    />
  );
}

function Loaded({
  t,
  onTicket,
  reloadTicket,
  messages,
  ...props
}: TicketDetailProps & {
  t: SupportTicket;
  onTicket: (t: SupportTicket) => void;
  reloadTicket: () => Promise<void>;
  messages: ReturnType<typeof useResource<SupportTicketMessage[]>>;
}) {
  const router = useRouter();
  const toast = useToast();
  const next = `/support/tickets/${t.id}`;
  const [dialog, setDialog] = useState<ActionDialog | null>(null);
  const [draft, setDraft] = useState("");
  const [mode, setMode] = useState<"reply" | "note">("reply");
  const a = t.actions;

  const refreshAll = async () => {
    await Promise.all([reloadTicket(), messages.reload({ quiet: true })]);
  };
  const done = (title: string, updated?: SupportTicket) => {
    setDialog(null);
    toast.toast({ tone: "success", title });
    if (updated) onTicket(updated);
    void refreshAll();
  };

  const statusButtons = (
    <>
      {a.assign && props.canManage ? (
        <Button variant="outline" onClick={() => setDialog({ kind: "assign" })} data-testid="ticket-assign">
          {t.assignee ? "Reassign Ticket" : "Assign Ticket"}
        </Button>
      ) : null}
      {a.setPending ? (
        <Button variant="outline" onClick={() => setDialog({ kind: "pending" })} data-testid="ticket-pending">
          Mark Pending
        </Button>
      ) : null}
      {a.resume ? (
        <Button variant="outline" onClick={() => setDialog({ kind: "resume" })} data-testid="ticket-resume">
          Resume
        </Button>
      ) : null}
      {a.escalate ? (
        <Button variant="outline" onClick={() => setDialog({ kind: "escalate" })} data-testid="ticket-escalate">
          <ArrowUpRight aria-hidden="true" size={16} />
          Escalate
        </Button>
      ) : null}
      {a.merge && props.canManage ? (
        <Button variant="outline" onClick={() => setDialog({ kind: "merge" })} data-testid="ticket-merge">
          Merge
        </Button>
      ) : null}
      {a.reopen && props.canManage ? (
        <Button variant="outline" onClick={() => setDialog({ kind: "reopen" })} data-testid="ticket-reopen">
          Reopen
        </Button>
      ) : null}
      {a.close ? (
        <Button variant="outline" onClick={() => setDialog({ kind: "close" })} data-testid="ticket-close">
          Close
        </Button>
      ) : null}
      {a.resolve ? (
        <Button variant="primary" onClick={() => setDialog({ kind: "resolve" })} data-testid="ticket-resolve">
          Resolve
        </Button>
      ) : null}
    </>
  );

  return (
    <div
      className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6"
      data-testid="support-ticket-detail"
      data-ticket={t.id}
      data-status={t.status}
    >
      <Breadcrumbs items={[{ label: "Tickets", href: "/support/tickets" }, { label: t.id }]} />
      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="t-h1 break-words text-ink" data-testid="ticket-title">
              <span className="sr-only">Ticket </span>
              {t.id} · {t.subject}
            </h1>
            <p className="t-body mt-1 text-ink-muted">
              Opened <DateText value={t.createdAt} /> · via {CHANNEL_LABELS[t.channel]}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2" data-testid="ticket-actions">
            {statusButtons}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2" data-testid="ticket-badges">
          <Badge tone="neutral">{ticketCategoryLabel(t.category)}</Badge>
          {t.related ? (
            <Link href={lookupHref(t.related.type, t.related.id)} className={linkClass}>
              <RecordId id={t.related.id} />
            </Link>
          ) : null}
          <TicketStatusBadge status={t.status} />
          <TicketPriorityBadge priority={t.priority} />
          {t.openEscalations > 0 ? (
            <Badge tone="warning">
              {t.openEscalations} open escalation{t.openEscalations === 1 ? "" : "s"}
            </Badge>
          ) : null}
        </div>
        {t.mergedInto ? (
          <InlineAlert tone="info" title="This ticket was merged">
            Its conversation continues on{" "}
            <Link href={`/support/tickets/${t.mergedInto}`} className={linkClass} data-testid="ticket-merged-into">
              {t.mergedInto}
            </Link>
            .
          </InlineAlert>
        ) : null}
        {t.resolution ? (
          <div data-testid="ticket-resolution">
            <InlineAlert tone="success" title={`Resolved: ${RESOLUTION_TYPE_LABELS[t.resolution.type]}`}>
              <span className="whitespace-pre-wrap break-words">{t.resolution.summary}</span>
              <span className="t-small mt-1 block text-ink-muted">
                <DateText value={t.resolution.at} />
              </span>
            </InlineAlert>
          </div>
        ) : null}
      </header>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card as="section" aria-labelledby="conversation-title" className="flex min-w-0 flex-col gap-4">
            <h2 id="conversation-title" className="t-h3 text-ink">
              Conversation
            </h2>
            <div data-testid="ticket-thread">
              <CaseThread
                label={`Conversation for ${t.id}`}
                viewer="staff"
                messages={
                  messages.res.state === "ready"
                    ? messages.res.data.map((m) => toCaseMessage(m, t.requesterDetail.kind, props.userId))
                    : []
                }
                loading={messages.res.state === "loading"}
                {...(messages.res.state === "error"
                  ? {
                      error: describeFailure(messages.res.failure, "load"),
                      ...(messages.res.failure.requestId ? { errorRef: messages.res.failure.requestId } : {}),
                      onRetry: () => void messages.reload(),
                    }
                  : {})}
                emptyDescription="Messages between the requester and Tenzen Support appear here."
                maxHeight="40rem"
              />
            </div>
            {a.reply && props.canWork ? (
              <Composer
                t={t}
                next={next}
                draft={draft}
                setDraft={setDraft}
                mode={mode}
                setMode={setMode}
                onSent={(internal) => {
                  toast.toast({ tone: "success", title: internal ? "Internal note added" : "Reply sent" });
                  void refreshAll();
                }}
                onConflict={refreshAll}
              />
            ) : (
              <p className="t-small text-ink-muted" data-testid="ticket-readonly">
                {t.status === "closed"
                  ? "This ticket is closed. Reopen it to reply."
                  : "Your staff role can read this ticket but not reply to it."}
              </p>
            )}
          </Card>

          <Card as="section" aria-labelledby="activity-title" className="flex min-w-0 flex-col gap-4">
            <h2 id="activity-title" className="t-h3 text-ink">
              Activity
            </h2>
            <div data-testid="ticket-timeline">
              <CaseTimeline
                entity="ticket"
                label={`Activity for ${t.id}`}
                showVisibility
                events={newestFirst(t.timeline.map((e) => toCaseEvent(e, t.requesterDetail.kind)))}
              />
            </div>
          </Card>
        </div>

        <aside className="flex min-w-0 flex-col gap-6" aria-label="Ticket details">
          <SidePanel title="Assignment" testId="ticket-assignment">
            <p className="t-body text-ink" data-testid="ticket-assignee">
              {t.assignee?.name ?? <span className="text-ink-muted">Unassigned</span>}
            </p>
            {(a.assign || a.unassign) && props.canManage ? (
              <div className="flex flex-wrap gap-2">
                {a.assign ? (
                  <Button size="sm" variant="outline" onClick={() => setDialog({ kind: "assign" })}>
                    {t.assignee ? "Reassign Ticket" : "Assign Ticket"}
                  </Button>
                ) : null}
                {a.unassign ? (
                  <Button size="sm" variant="ghost" onClick={() => setDialog({ kind: "unassign" })} data-testid="ticket-unassign">
                    Unassign
                  </Button>
                ) : null}
              </div>
            ) : null}
          </SidePanel>

          <SidePanel title="SLA" testId="ticket-sla">
            <SlaCell sla={t.sla} resolvedAt={t.resolution?.at ?? null} />
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
              <dt className="t-small text-ink-muted">First response due</dt>
              <dd className="t-small text-ink">{dateTimeText(t.sla.firstResponseDue)}</dd>
              <dt className="t-small text-ink-muted">First response</dt>
              <dd className="t-small text-ink">
                {t.sla.firstRespondedAt
                  ? dateTimeText(t.sla.firstRespondedAt)
                  : "Not yet"}
                {t.sla.firstResponseBreached ? " (late)" : ""}
              </dd>
              <dt className="t-small text-ink-muted">Resolution due</dt>
              <dd className="t-small text-ink">{dateTimeText(t.sla.resolutionDue)}</dd>
              {t.sla.pausedSince ? (
                <>
                  <dt className="t-small text-ink-muted">Paused since</dt>
                  <dd className="t-small text-ink">{dateTimeText(t.sla.pausedSince)}</dd>
                </>
              ) : null}
            </dl>
          </SidePanel>

          <PropertiesPanel key={`${t.version}-${t.priority}-${t.category}`} t={t} canPriority={props.canWork && a.changePriority} canCategory={props.canWork && a.changeCategory} next={next} onSaved={(u) => done("Ticket updated", u)} onConflict={refreshAll} />

          <SidePanel title="Requester" testId="ticket-requester">
            <Stack
              title={
                <Link href={lookupHref("user", t.requesterDetail.userId)} className={linkClass}>
                  {t.requesterDetail.name}
                </Link>
              }
              sub={t.requesterDetail.email}
            />
            <p className="flex flex-wrap gap-2">
              <Badge tone="neutral">{REQUESTER_KIND_LABELS[t.requesterDetail.kind]}</Badge>
              {t.requesterDetail.accountStatus !== "active" ? (
                <Badge tone="warning">Account {humanise(t.requesterDetail.accountStatus).toLowerCase()}</Badge>
              ) : null}
            </p>
            {t.requesterDetail.company ? (
              <Stack
                title={
                  <Link
                    href={lookupHref(
                      t.requesterDetail.company.id.startsWith("SUP-") ? "supplier" : "buyer",
                      t.requesterDetail.company.id,
                    )}
                    className={linkClass}
                    data-testid="ticket-company-link"
                  >
                    {t.requesterDetail.company.name}
                  </Link>
                }
                sub={
                  <>
                    <RecordId id={t.requesterDetail.company.id} />
                    {t.requesterDetail.company.country ? ` · ${t.requesterDetail.company.country}` : ""}
                    {t.requesterDetail.company.verificationLevel
                      ? ` · ${humanise(t.requesterDetail.company.verificationLevel)}`
                      : ""}
                  </>
                }
              />
            ) : null}
            {props.canImpersonate && t.requesterDetail.kind !== "staff" && t.requesterDetail.accountStatus === "active" ? (
              <ViewAsRequester
                userId={t.requesterDetail.userId}
                name={t.requesterDetail.name}
                workspaceKind={
                  t.requesterDetail.kind === "buyer" || t.requesterDetail.kind === "supplier" ? t.requesterDetail.kind : undefined
                }
                ticketId={t.id}
              />
            ) : null}
          </SidePanel>

          {t.related ? (
            <SidePanel title="Related record" testId="ticket-related">
              <Stack
                title={
                  <Link href={lookupHref(t.related.type, t.related.id)} className={linkClass}>
                    {t.related.label}
                  </Link>
                }
                sub={
                  <>
                    {humanise(t.related.type)}
                    {t.related.status ? ` · ${humanise(t.related.status)}` : ""}
                  </>
                }
              />
              {t.related.amount ? (
                <p className="t-small text-ink">
                  Order total: <MaskedAmount amountMinor={t.related.amount.amountMinor} currency={t.related.amount.currency} />
                </p>
              ) : null}
            </SidePanel>
          ) : null}

          <LinkedTickets t={t} />

          <EscalationsPanel
            t={t}
            canWork={props.canWork}
            onClose={(id) => setDialog({ kind: "close_escalation", id })}
          />

          <KbPanel
            ticketId={t.id}
            subject={t.subject}
            canInsert={a.reply && props.canWork}
            canEditKb={props.canEditKb}
            onInsert={(text) => {
              setMode("reply");
              setDraft((d) => appendToDraft(d, text));
              document.querySelector<HTMLTextAreaElement>('[data-testid="composer-body"]')?.focus();
            }}
          />
        </aside>
      </div>

      {dialog?.kind === "assign" ? (
        <AssignDialog t={t} next={next} onClose={() => setDialog(null)} onDone={(u) => done(`${t.id} assigned to ${u.assignee?.name ?? "the agent"}`, u)} />
      ) : null}
      {dialog?.kind === "unassign" ? (
        <UnassignDialog t={t} next={next} onClose={() => setDialog(null)} onDone={(u) => done(`${t.id} is back in the queue`, u)} onConflict={refreshAll} />
      ) : null}
      {dialog?.kind === "pending" || dialog?.kind === "resume" || dialog?.kind === "close" ? (
        <NoteStatusDialog
          t={t}
          to={dialog.kind === "pending" ? "pending" : dialog.kind === "resume" ? "assigned" : "closed"}
          next={next}
          onClose={() => setDialog(null)}
          onDone={(u) =>
            done(
              dialog.kind === "pending"
                ? "Ticket is pending the customer"
                : dialog.kind === "resume"
                  ? "Ticket resumed"
                  : "Ticket closed",
              u,
            )
          }
          onConflict={refreshAll}
        />
      ) : null}
      {dialog?.kind === "resolve" ? (
        <ResolveDialog t={t} next={next} onClose={() => setDialog(null)} onDone={(u) => done("Ticket resolved", u)} onConflict={refreshAll} />
      ) : null}
      {dialog?.kind === "reopen" ? (
        <ReopenDialog
          t={t}
          next={next}
          onClose={() => setDialog(null)}
          onDone={(u) => {
            if (u.id !== t.id) {
              setDialog(null);
              toast.toast({
                tone: "success",
                title: `New ticket ${u.id} created`,
                description: "The ticket was closed more than 30 days ago, so a new linked ticket was opened.",
              });
              router.push(`/support/tickets/${u.id}`);
              return;
            }
            done("Ticket reopened", u);
          }}
        />
      ) : null}
      {dialog?.kind === "merge" ? (
        <MergeDialog
          t={t}
          next={next}
          onClose={() => setDialog(null)}
          onDone={(targetId) => {
            setDialog(null);
            toast.toast({ tone: "success", title: `${t.id} merged into ${targetId}` });
            router.push(`/support/tickets/${targetId}`);
          }}
        />
      ) : null}
      {dialog?.kind === "escalate" ? (
        <EscalateDialog t={t} next={next} onClose={() => setDialog(null)} onDone={(team) => done(`Escalated to ${ESCALATION_TEAM_LABELS[team]}`)} />
      ) : null}
      {dialog?.kind === "close_escalation" ? (
        <CloseEscalationDialog
          ticketId={t.id}
          onClose={() => setDialog(null)}
          onConfirm={async (note) => {
            const r = await closeEscalation(dialog.id, note);
            if (!r.ok) return r;
            done("Escalation closed");
            return null;
          }}
        />
      ) : null}
    </div>
  );
}

function dateTimeText(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${dateText(iso)}, ${hh}:${mm} UTC`;
}

function SidePanel({ title, testId, children }: { title: string; testId: string; children: React.ReactNode }) {
  const id = `${testId}-title`;
  return (
    <Card as="section" aria-labelledby={id} className="flex min-w-0 flex-col gap-3" data-testid={testId}>
      <h2 id={id} className="t-h4 text-ink">
        {title}
      </h2>
      {children}
    </Card>
  );
}

// ---- Composer (TKT-09, KB-08) ---------------------------------------------------------------------------------------

function Composer({
  t,
  next,
  draft,
  setDraft,
  mode,
  setMode,
  onSent,
  onConflict,
}: {
  t: SupportTicket;
  next: string;
  draft: string;
  setDraft: (v: string | ((d: string) => string)) => void;
  mode: "reply" | "note";
  setMode: (m: "reply" | "note") => void;
  onSent: (internal: boolean) => void;
  onConflict: () => Promise<void>;
}) {
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<readonly UploadItem[]>([]);
  const [resetKey, setResetKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [cannedOpen, setCannedOpen] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const att = attachmentState(items);
  const dirty = draft.trim().length > 0 || items.length > 0;
  const { dialogProps } = useUnsavedChangesGuard(dirty && !busy);
  const internal = mode === "note";

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFailure(null);
    const v = draft.trim();
    if (!v) {
      setError(internal ? "Write the note before saving." : "Write a reply before sending.");
      ref.current?.focus();
      return;
    }
    if (v.length > 5000) {
      setError("Use 5,000 characters or fewer.");
      ref.current?.focus();
      return;
    }
    if (att.uploading) {
      setError("Wait for the attachments to finish uploading.");
      return;
    }
    setError(null);
    setBusy(true);
    const r = await postTicketMessage(t.id, {
      body: v,
      internal,
      ...(att.uploadIds.length ? { attachmentUploadIds: att.uploadIds } : {}),
    });
    setBusy(false);
    if (r.ok) {
      setDraft("");
      setItems([]);
      setResetKey((k) => k + 1);
      onSent(internal);
      return;
    }
    if (r.status === 409) await onConflict();
    if (r.status === 422 && r.issues[0]) {
      setError(
        r.issues[0].path.includes("attachment")
          ? "One of the attachments couldn't be used. Remove it and upload it again."
          : r.issues[0].message,
      );
      ref.current?.focus();
      return;
    }
    setFailure(r);
  };

  return (
    <div className="flex flex-col gap-3 border-t border-line pt-4" data-testid="ticket-composer" data-mode={mode}>
      {/* A11Y-3 (WAI-ARIA radio group): one Tab stop on the checked option; arrow keys move and select. */}
      <div
        role="radiogroup"
        aria-label="Message type"
        className="flex flex-wrap gap-2"
        onKeyDown={(e) => {
          const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
          if (!step) return;
          e.preventDefault();
          const modes = ["reply", "note"] as const;
          const nextMode = modes[(modes.indexOf(mode) + step + modes.length) % modes.length] ?? "reply";
          setMode(nextMode);
          e.currentTarget.querySelector<HTMLElement>(`[data-testid="composer-mode-${nextMode}"]`)?.focus();
        }}
      >
        {(["reply", "note"] as const).map((m) => (
          <Button
            key={m}
            type="button"
            size="sm"
            role="radio"
            aria-checked={mode === m}
            tabIndex={mode === m ? 0 : -1}
            variant={mode === m ? "secondary" : "ghost"}
            onClick={() => setMode(m)}
            data-testid={`composer-mode-${m}`}
          >
            {m === "note" ? <Lock aria-hidden="true" size={14} /> : null}
            {m === "reply" ? "Reply to requester" : "Internal note"}
          </Button>
        ))}
      </div>
      {internal ? (
        <p className="t-small text-ink-muted">Internal notes are visible to Tenzen staff only. The requester is not notified.</p>
      ) : null}
      {failure ? (
        <div data-testid="composer-error">
          {isSessionExpired(failure) ? (
            <SessionExpired next={next} />
          ) : (
            <InlineAlert tone="error" title={internal ? "Your note wasn't saved" : "Your reply wasn't sent"}>
              {describeFailure(failure)}
            </InlineAlert>
          )}
        </div>
      ) : null}
      <form noValidate onSubmit={submit} className="flex flex-col gap-3">
        <FormField label={internal ? "Internal note" : "Reply"} error={error ?? undefined} required>
          <Textarea
            ref={ref}
            rows={5}
            value={draft}
            maxLength={5000}
            onChange={(e) => {
              setDraft(e.target.value);
              if (error) setError(null);
            }}
            data-testid="composer-body"
          />
        </FormField>
        <TicketAttachments workspaceKey={null} onChange={setItems} resetKey={resetKey} label={internal ? "note attachments" : "reply attachments"} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button type="button" variant="outline" onClick={() => setCannedOpen(true)} data-testid="composer-canned">
            Insert Suggested Reply
          </Button>
          <Button type="submit" variant="primary" loading={busy} data-testid="composer-send">
            <Send aria-hidden="true" size={16} />
            {internal ? "Add Note" : "Send"}
          </Button>
        </div>
      </form>
      {cannedOpen ? (
        <CannedDialog
          category={t.category}
          onClose={() => setCannedOpen(false)}
          onPick={(c) => {
            setCannedOpen(false);
            setDraft((d) => appendToDraft(d, c.body));
            ref.current?.focus();
          }}
        />
      ) : null}
      <UnsavedChangesDialog {...dialogProps} formName={internal ? "Internal note" : "Reply"} />
    </div>
  );
}

function CannedDialog({
  category,
  onClose,
  onPick,
}: {
  category: string;
  onClose: () => void;
  onPick: (c: CannedResponse) => void;
}) {
  const [q, setQ] = useState("");
  const [applied, setApplied] = useState("");
  const { res, reload } = useResource(
    () => listCannedResponses({ status: ["published"], ...(applied ? { q: applied } : {}) }),
    [applied],
  );
  const items =
    res.state === "ready"
      ? [...res.data.items].sort((a, b) => Number(b.category === category) - Number(a.category === category))
      : [];
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title="Insert a suggested reply"
      description="Published canned responses. Replies for this ticket's category are listed first."
      size="md"
      footer={
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
      }
    >
      <div className="flex flex-col gap-4" data-testid="canned-dialog">
        <form
          role="search"
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setApplied(q.trim());
          }}
        >
          <FormField label="Search replies" className="min-w-0 flex-1">
            <Input type="search" value={q} maxLength={200} onChange={(e) => setQ(e.target.value)} />
          </FormField>
          <Button type="submit" variant="secondary">
            <Search aria-hidden="true" size={16} />
            Search
          </Button>
        </form>
        {res.state === "loading" ? (
          <p className="t-body text-ink-muted" role="status">
            Loading suggested replies…
          </p>
        ) : res.state === "error" ? (
          <LoadFailure failure={res.failure} onRetry={() => void reload()} resource="suggested replies" next="/support/tickets" />
        ) : items.length === 0 ? (
          <p className="t-body text-ink-muted" data-testid="canned-empty">
            {applied ? "No suggested replies match this search." : "No suggested replies are published yet."}
          </p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {items.map((c) => (
              <li key={c.id} className="flex flex-col gap-2 rounded-md border border-line p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="t-body-strong text-ink">{c.title}</span>
                  {c.category ? <Badge tone="neutral">{ticketCategoryLabel(c.category)}</Badge> : null}
                </div>
                <p className="t-small line-clamp-3 whitespace-pre-wrap break-words text-ink-muted">{c.body}</p>
                <div>
                  <Button size="sm" variant="secondary" onClick={() => onPick(c)} data-testid={`canned-use-${c.id}`}>
                    Use in Reply
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}

// ---- Properties (TKT-05) --------------------------------------------------------------------------------------------

function PropertiesPanel({
  t,
  canPriority,
  canCategory,
  next,
  onSaved,
  onConflict,
}: {
  t: SupportTicket;
  canPriority: boolean;
  canCategory: boolean;
  next: string;
  onSaved: (t: SupportTicket) => void;
  onConflict: () => Promise<void>;
}) {
  const [priority, setPriority] = useState<TicketPriority>(t.priority);
  const [category, setCategory] = useState<string>(t.category);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const dirty = priority !== t.priority || category !== t.category;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!dirty) return;
    setBusy(true);
    setFailure(null);
    const r = await updateTicket(t.id, {
      version: t.version,
      ...(priority !== t.priority ? { priority } : {}),
      ...(category !== t.category ? { category: category as (typeof TICKET_CATEGORIES)[number] } : {}),
    });
    setBusy(false);
    if (r.ok) return onSaved(r.data);
    if (r.status === 409) await onConflict();
    setFailure(r);
  };

  return (
    <SidePanel title="Properties" testId="ticket-properties">
      {canPriority || canCategory ? (
        <form noValidate onSubmit={save} className="flex flex-col gap-3">
          {canPriority ? (
            <FormField label="Priority" hint="Changing it recalculates the SLA due times.">
              <Select
                name="priority"
                value={priority}
                onValueChange={(v) => setPriority(v as TicketPriority)}
                options={TICKET_PRIORITY_VALUES.map((p) => ({ value: p, label: ticketPriorityLabel(p) }))}
                data-testid="ticket-priority-select"
              />
            </FormField>
          ) : (
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
              <dt className="t-small text-ink-muted">Priority</dt>
              <dd className="t-small text-ink" data-testid="ticket-priority-value">
                {ticketPriorityLabel(t.priority)}
              </dd>
            </dl>
          )}
          {canCategory ? (
            <FormField label="Category">
              <Select
                name="category"
                value={category}
                onValueChange={setCategory}
                options={TICKET_CATEGORIES.map((c) => ({ value: c, label: ticketCategoryLabel(c) }))}
                data-testid="ticket-category-select"
              />
            </FormField>
          ) : (
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
              <dt className="t-small text-ink-muted">Category</dt>
              <dd className="t-small text-ink">{ticketCategoryLabel(t.category)}</dd>
            </dl>
          )}
          <FormError failure={failure} testId="properties-error" next={next} />
          <div>
            <Button type="submit" size="sm" variant="secondary" disabled={!dirty} loading={busy} data-testid="ticket-properties-save">
              Save Changes
            </Button>
          </div>
        </form>
      ) : (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
          <dt className="t-small text-ink-muted">Priority</dt>
          <dd className="t-small text-ink">{ticketPriorityLabel(t.priority)}</dd>
          <dt className="t-small text-ink-muted">Category</dt>
          <dd className="t-small text-ink">{ticketCategoryLabel(t.category)}</dd>
          <dt className="t-small text-ink-muted">Channel</dt>
          <dd className="t-small text-ink">{CHANNEL_LABELS[t.channel]}</dd>
        </dl>
      )}
    </SidePanel>
  );
}

// ---- Linked tickets, escalations, KB ------------------------------------------------------------------------------------

function LinkedTickets({ t }: { t: SupportTicket }) {
  const any = t.linkedTicket || t.mergedTicketIds.length || t.previousTickets.length;
  if (!any) return null;
  return (
    <SidePanel title="Linked tickets" testId="ticket-linked">
      {t.linkedTicket ? (
        <p className="t-small text-ink">
          Follow-up of{" "}
          <Link href={`/support/tickets/${t.linkedTicket}`} className={linkClass}>
            {t.linkedTicket}
          </Link>
        </p>
      ) : null}
      {t.mergedTicketIds.length ? (
        <p className="t-small text-ink">
          Merged into this ticket:{" "}
          {t.mergedTicketIds.map((id, i) => (
            <span key={id}>
              {i ? ", " : ""}
              <Link href={`/support/tickets/${id}`} className={linkClass}>
                {id}
              </Link>
            </span>
          ))}
        </p>
      ) : null}
      {t.previousTickets.length ? (
        <div className="flex flex-col gap-2">
          <h3 className="t-small-strong text-ink">Previous tickets from this requester</h3>
          <ul className="m-0 flex list-none flex-col gap-2 p-0" data-testid="ticket-previous">
            {t.previousTickets.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2">
                <Stack
                  title={
                    <Link href={`/support/tickets/${p.id}`} className={linkClass}>
                      {p.subject}
                    </Link>
                  }
                  sub={
                    <>
                      <RecordId id={p.id} /> · <DateText value={p.createdAt} />
                    </>
                  }
                />
                <TicketStatusBadge status={p.status} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </SidePanel>
  );
}

function EscalationsPanel({
  t,
  canWork,
  onClose,
}: {
  t: SupportTicket;
  canWork: boolean;
  onClose: (id: string) => void;
}) {
  if (!t.escalations.length) return null;
  return (
    <SidePanel title="Escalations" testId="ticket-escalations">
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {t.escalations.map((e) => (
          <li key={e.id} className="flex flex-col gap-1 rounded-md border border-line p-3" data-escalation={e.id} data-status={e.status}>
            <p className="flex flex-wrap items-center gap-2">
              <span className="t-body-strong text-ink">To {ESCALATION_TEAM_LABELS[e.targetTeam]}</span>
              <Badge tone={e.status === "open" ? "warning" : "neutral"}>{e.status === "open" ? "Open" : "Closed"}</Badge>
            </p>
            <p className="t-small whitespace-pre-wrap break-words text-ink">{e.reason}</p>
            <p className="t-small text-ink-muted">
              {e.createdBy?.name ?? "Support"} · <DateText value={e.createdAt} />
            </p>
            {e.closeNote ? <p className="t-small break-words text-ink">Close note: {e.closeNote}</p> : null}
            {e.status === "open" && canWork && e.canClose ? (
              <div>
                <Button size="sm" variant="secondary" onClick={() => onClose(e.id)} data-testid={`ticket-escalation-close-${e.id}`}>
                  Close Escalation
                </Button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </SidePanel>
  );
}

function KbPanel({
  ticketId,
  subject,
  canInsert,
  canEditKb,
  onInsert,
}: {
  ticketId: string;
  subject: string;
  canInsert: boolean;
  canEditKb: boolean;
  onInsert: (text: string) => void;
}) {
  const [q, setQ] = useState("");
  const [applied, setApplied] = useState("");
  const { res, reload } = useResource(
    () => suggestKbArticles(ticketId, applied || undefined),
    [ticketId, applied],
  );
  return (
    <SidePanel title="Knowledge base" testId="ticket-kb">
      <form
        role="search"
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setApplied(q.trim());
        }}
      >
        <FormField label="Search articles" className="min-w-0 flex-1">
          <Input type="search" value={q} maxLength={200} placeholder={subject.slice(0, 40)} onChange={(e) => setQ(e.target.value)} data-testid="ticket-kb-search" />
        </FormField>
        <Button type="submit" variant="secondary" size="sm">
          <Search aria-hidden="true" size={14} />
          Search
        </Button>
      </form>
      {res.state === "loading" ? (
        <p className="t-small text-ink-muted" role="status">
          Finding articles…
        </p>
      ) : res.state === "error" ? (
        <p className="t-small text-error-strong" role="alert">
          {describeFailure(res.failure, "load")}{" "}
          <Button variant="ghost" size="sm" onClick={() => void reload()}>
            Try Again
          </Button>
        </p>
      ) : res.data.items.length === 0 ? (
        <p className="t-small text-ink-muted" data-testid="ticket-kb-empty">
          No matching articles. Try other words.
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0" data-testid="ticket-kb-list">
          {res.data.items.map((k) => (
            <li key={k.id}>
              <KbArticleCard
                variant="compact"
                headingLevel={3}
                linkComponent={Link}
                article={{
                  id: k.id,
                  publicId: k.publicId ?? null,
                  title: k.title,
                  category: k.category,
                  status: k.status,
                  updatedAt: k.updatedAt,
                  href: `/support/kb/${k.id}`,
                }}
                {...(canInsert && k.status === "published"
                  ? {
                      onInsertLink: () =>
                        onInsert(kbLinkText(k.title, `/help/${k.slug}`, window.location.origin)),
                    }
                  : {})}
                {...(canEditKb
                  ? {
                      actions: (
                        <Button asChild size="sm" variant="ghost">
                          <Link href={`/support/kb/${k.id}`}>Edit</Link>
                        </Button>
                      ),
                    }
                  : {})}
              />
            </li>
          ))}
        </ul>
      )}
    </SidePanel>
  );
}

// ---- Action dialogs --------------------------------------------------------------------------------------------------

function ActionDialog({
  title,
  description,
  confirm,
  tone = "primary",
  busy,
  onClose,
  formId,
  onSubmit,
  children,
}: {
  title: string;
  description: React.ReactNode;
  confirm: string;
  tone?: "primary" | "danger";
  busy: boolean;
  onClose: () => void;
  formId: string;
  onSubmit: (e: FormEvent) => void;
  children: React.ReactNode;
}) {
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o && !busy) onClose();
      }}
      title={title}
      description={description}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form={formId} variant={tone} loading={busy} data-testid={`${formId}-confirm`}>
            {confirm}
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={onSubmit} className="flex flex-col gap-4" data-testid={formId}>
        {children}
      </form>
    </Dialog>
  );
}

function AssignDialog({
  t,
  next,
  onClose,
  onDone,
}: {
  t: SupportTicket;
  next: string;
  onClose: () => void;
  onDone: (t: SupportTicket) => void;
}) {
  const agents = useResource(() => listAgents(), []);
  const [agent, setAgent] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!agent) return setError("Choose an agent.");
    setError(null);
    setBusy(true);
    const r = await assignTicket(t.id, agent);
    setBusy(false);
    if (r.ok) return onDone(r.data);
    const fe = fieldErrors(r);
    if (r.status === 422 && fe.assigneeId) return setError(fe.assigneeId);
    setFailure(r);
  };
  return (
    <ActionDialog
      title={`${t.assignee ? "Reassign" : "Assign"} ${t.id}`}
      description="The agent is notified. The ticket moves to Assigned."
      confirm="Assign Ticket"
      busy={busy}
      onClose={onClose}
      formId="assign-form"
      onSubmit={submit}
    >
      {agents.res.state === "error" ? (
        <FormError failure={agents.res.failure} testId="assign-agents-error" next={next} />
      ) : (
        <FormField label="Agent" required error={error}>
          <Select
            name="assigneeId"
            placeholder={agents.res.state === "loading" ? "Loading agents…" : "Choose an agent"}
            value={agent || undefined}
            onValueChange={setAgent}
            invalid={!!error}
            options={
              agents.res.state === "ready"
                ? agents.res.data
                    .filter((x) => x.id !== t.assignee?.id)
                    .map((x) => ({ value: x.id, label: `${x.name} (${x.open} open)` }))
                : []
            }
            data-testid="assign-agent"
          />
        </FormField>
      )}
      <FormError failure={failure} testId="assign-error" next={next} />
    </ActionDialog>
  );
}

/** TKT-17 (B-30 update, approved D-31): Assigned → Open, the assignee is cleared and the ticket waits in the queue. */
function UnassignDialog({
  t,
  next,
  onClose,
  onDone,
  onConflict,
}: {
  t: SupportTicket;
  next: string;
  onClose: () => void;
  onDone: (t: SupportTicket) => void;
  onConflict: () => void;
}) {
  const [note, setNote] = useState("");
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const r = await unassignTicket(t.id, note.trim() || undefined);
    setBusy(false);
    if (r.ok) return onDone(r.data);
    if (r.status === 409) onConflict();
    setFailure(r);
  };
  return (
    <ActionDialog
      title={`Unassign ${t.id}`}
      description={`${t.assignee?.name ?? "The agent"} is removed and the ticket goes back to Open in the queue.`}
      confirm="Unassign"
      busy={busy}
      onClose={onClose}
      formId="unassign-form"
      onSubmit={submit}
    >
      <FormField label="Note" optional hint="Staff only. Shown on the ticket timeline.">
        <Textarea rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} data-testid="unassign-note" />
      </FormField>
      <FormError failure={failure} testId="unassign-error" next={next} />
    </ActionDialog>
  );
}

function NoteStatusDialog({
  t,
  to,
  next,
  onClose,
  onDone,
  onConflict,
}: {
  t: SupportTicket;
  to: "pending" | "assigned" | "closed";
  next: string;
  onClose: () => void;
  onDone: (t: SupportTicket) => void;
  onConflict: () => Promise<void>;
}) {
  const [note, setNote] = useState("");
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [busy, setBusy] = useState(false);
  const copy = {
    pending: {
      title: `Mark ${t.id} as pending the customer?`,
      description: "The SLA clock pauses until the requester replies.",
      confirm: "Mark Pending",
    },
    assigned: {
      title: `Resume work on ${t.id}?`,
      description: "The ticket goes back to Assigned and the SLA clock runs again.",
      confirm: "Resume",
    },
    closed: {
      title: `Close ${t.id}?`,
      description: "Closed tickets stop their SLA clock. The requester is notified.",
      confirm: "Close Ticket",
    },
  }[to];
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFailure(null);
    const r = await changeTicketStatus(t.id, { to, ...(note.trim() ? { note: note.trim() } : {}) });
    setBusy(false);
    if (r.ok) return onDone(r.data);
    if (r.status === 409) await onConflict();
    setFailure(r);
  };
  return (
    <ActionDialog
      title={copy.title}
      description={copy.description}
      confirm={copy.confirm}
      tone={to === "closed" ? "danger" : "primary"}
      busy={busy}
      onClose={onClose}
      formId="status-form"
      onSubmit={submit}
    >
      <FormField label="Note" optional hint="Recorded in the activity and the audit log.">
        <Textarea rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} data-testid="status-note" />
      </FormField>
      <FormError failure={failure} testId="status-error" next={next} />
    </ActionDialog>
  );
}

function ResolveDialog({
  t,
  next,
  onClose,
  onDone,
  onConflict,
}: {
  t: SupportTicket;
  next: string;
  onClose: () => void;
  onDone: (t: SupportTicket) => void;
  onConflict: () => Promise<void>;
}) {
  const [type, setType] = useState<TicketResolutionType | "">("");
  const [summary, setSummary] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!type) errs.resolutionType = "Choose how the ticket was resolved.";
    if (summary.trim().length < 3) errs.resolutionSummary = "Write a short resolution summary (at least 3 characters).";
    setErrors(errs);
    if (Object.keys(errs).length || !type) return focusFirstInvalid(() => document.getElementById("resolve-form"));
    setBusy(true);
    setFailure(null);
    const r = await changeTicketStatus(t.id, { to: "resolved", resolutionType: type, resolutionSummary: summary.trim() });
    setBusy(false);
    if (r.ok) return onDone(r.data);
    if (r.status === 409) await onConflict();
    if (r.status === 422) {
      const fe = fieldErrors(r);
      if (fe.resolutionType || fe.resolutionSummary) {
        setErrors(fe);
        return focusFirstInvalid(() => document.getElementById("resolve-form"));
      }
    }
    setFailure(r);
  };
  return (
    <ActionDialog
      title={`Resolve ${t.id}?`}
      description="The requester is notified. A resolved ticket closes automatically after 5 days without a reply."
      confirm="Resolve Ticket"
      busy={busy}
      onClose={onClose}
      formId="resolve-form"
      onSubmit={submit}
    >
      <FormField label="Resolution type" required error={errors.resolutionType}>
        <RadioGroup
          name="resolutionType"
          value={type}
          onValueChange={(v) => setType(v as TicketResolutionType)}
          options={TICKET_RESOLUTION_TYPE_VALUES.map((v) => ({ value: v, label: RESOLUTION_TYPE_LABELS[v] }))}
        />
      </FormField>
      <FormField label="Resolution summary" required error={errors.resolutionSummary} hint="Shown on the ticket and kept for reporting.">
        <Textarea rows={4} maxLength={5000} value={summary} onChange={(e) => setSummary(e.target.value)} data-testid="resolve-summary" />
      </FormField>
      <FormError failure={failure} testId="resolve-error" next={next} />
    </ActionDialog>
  );
}

function ReopenDialog({
  t,
  next,
  onClose,
  onDone,
}: {
  t: SupportTicket;
  next: string;
  onClose: () => void;
  onDone: (t: SupportTicket) => void;
}) {
  const [reason, setReason] = useState("");
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFailure(null);
    const r = await reopenTicket(t.id, reason.trim() || undefined);
    setBusy(false);
    if (r.ok) return onDone(r.data);
    setFailure(r);
  };
  return (
    <ActionDialog
      title={`Reopen ${t.id}?`}
      description="The ticket goes back to Assigned. A ticket closed more than 30 days ago opens a new linked ticket instead."
      confirm="Reopen Ticket"
      busy={busy}
      onClose={onClose}
      formId="reopen-form"
      onSubmit={submit}
    >
      <FormField label="Reason" optional>
        <Textarea rows={3} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="reopen-reason" />
      </FormField>
      <FormError failure={failure} testId="reopen-error" next={next} />
    </ActionDialog>
  );
}

function MergeDialog({
  t,
  next,
  onClose,
  onDone,
}: {
  t: SupportTicket;
  next: string;
  onClose: () => void;
  /** TKT-11 answers with the merged (source) ticket; the caller moves to the target the user entered. */
  onDone: (targetId: string) => void;
}) {
  const [target, setTarget] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const id = target.trim().toUpperCase();
    if (!/^TKT-[0-9]{4,8}$/.test(id)) return setError("Enter the ticket to merge into, like TKT-8821.");
    if (id === t.id) return setError("A ticket can't be merged into itself.");
    setError(null);
    setBusy(true);
    setFailure(null);
    const r = await mergeTicket(t.id, { targetTicketId: id, ...(note.trim() ? { note: note.trim() } : {}) });
    setBusy(false);
    if (r.ok) return onDone(r.data.mergedInto ?? id);
    const fe = fieldErrors(r);
    if (r.status === 422 && fe.targetTicketId) return setError(fe.targetTicketId);
    setFailure(r);
  };
  return (
    <ActionDialog
      title={`Merge ${t.id} into another ticket?`}
      description="This ticket is closed as a duplicate and its conversation shows on the target ticket. This can't be undone."
      confirm="Merge Ticket"
      tone="danger"
      busy={busy}
      onClose={onClose}
      formId="merge-form"
      onSubmit={submit}
    >
      <FormField label="Merge into ticket" required error={error}>
        <Input value={target} onChange={(e) => setTarget(e.target.value)} placeholder="TKT-8821" spellCheck={false} autoCapitalize="characters" data-testid="merge-target" />
      </FormField>
      <FormField label="Note" optional>
        <Textarea rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
      </FormField>
      <FormError failure={failure} testId="merge-error" next={next} />
    </ActionDialog>
  );
}

function EscalateDialog({
  t,
  next,
  onClose,
  onDone,
}: {
  t: SupportTicket;
  next: string;
  onClose: () => void;
  onDone: (team: TicketEscalationTarget) => void;
}) {
  const [team, setTeam] = useState<TicketEscalationTarget | "">("");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!team) errs.targetTeam = "Choose the team to escalate to.";
    if (reason.trim().length < 3) errs.reason = "Tell the team what they need to do (at least 3 characters).";
    setErrors(errs);
    if (Object.keys(errs).length || !team) return;
    setBusy(true);
    setFailure(null);
    const r = await escalateTicket(t.id, { targetTeam: team, reason: reason.trim() });
    setBusy(false);
    if (r.ok) return onDone(team);
    if (r.status === 422) {
      const fe = fieldErrors(r);
      if (fe.targetTeam || fe.reason) return setErrors(fe);
    }
    setFailure(r);
  };
  return (
    <ActionDialog
      title={`Escalate ${t.id}`}
      description="The ticket stays with you. The team gets a linked case and closes it with a note when they are done."
      confirm="Escalate"
      busy={busy}
      onClose={onClose}
      formId="escalate-form"
      onSubmit={submit}
    >
      <FormField label="Team" required error={errors.targetTeam}>
        <RadioGroup
          name="targetTeam"
          value={team}
          onValueChange={(v) => setTeam(v as TicketEscalationTarget)}
          options={TICKET_ESCALATION_TARGET_VALUES.map((v) => ({ value: v, label: ESCALATION_TEAM_LABELS[v] }))}
        />
      </FormField>
      <FormField label="Reason" required error={errors.reason}>
        <Textarea rows={4} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="escalate-reason" />
      </FormField>
      <FormError failure={failure} testId="escalate-error" next={next} />
    </ActionDialog>
  );
}

/**
 * IMP-01 from the Support console (CLAUDE.md: Super Admin and Support may impersonate, read-only, audit-logged). With
 * FF_SUPPORT_NO_ADMIN_CONSOLE (B-46, D-31) a support-only agent has no Admin user page, so the requester panel offers
 * the same read-only view here. The server checks `admin.users.impersonate`, 2FA and the target again.
 */
function ViewAsRequester({
  userId,
  name,
  workspaceKind,
  ticketId,
}: {
  userId: string;
  name: string;
  /** The ticket's workspace; undefined lets IMP-01 pick the requester's only workspace. Staff are never viewed (B-37). */
  workspaceKind: "buyer" | "supplier" | undefined;
  ticketId: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)} data-testid="ticket-view-as">
        View as Requester (Read-only)
      </Button>
      <ReasonDialog
        open={open}
        onOpenChange={setOpen}
        title={`View as ${name}?`}
        description="You see their workspace exactly as they do, read-only. Every change is blocked, the session ends after 30 minutes and it is audit-logged with your reason."
        confirmLabel="Start Read-only View"
        reasonLabel="Reason for viewing"
        reasonHint={`For example: checking the issue in ticket ${ticketId}. Recorded in the audit log.`}
        testId="ticket-view-as-dialog"
        onConfirm={async (reason) => {
          const r = await startImpersonation({ targetUserId: userId, ...(workspaceKind ? { workspaceKind } : {}), reason });
          if (!r.ok) return r;
          // Full navigation: the next server render resolves the read-only overlay and shows the banner.
          window.location.href = r.data.workspace?.homePath ?? "/";
          return null;
        }}
      >
        <InlineAlert tone="info" title="Read-only">
          Actions are disabled while you view as this user. Use End Session in the banner to come back.
        </InlineAlert>
      </ReasonDialog>
    </>
  );
}
