"use client";
// WF-067 detail panels shared by the inquiry, RFQ and quotation pages (spec 06 §8): flags with Flag (ATRD-07; spam /
// off-platform payment attempt / abusive) and Clear Flag (ATRD-12), the case with Assign staff member (ATRD-09) and
// Escalate case (ATRD-08, FF_TRADE_ESCALATION), staff notes (ATRD-10, never shown to buyers or suppliers), and Release /
// Close held content (ATRD-13/14, FF_TRADE_HOLD). Every control follows the server's `actions` (BR-GEN-10): what the
// viewer's staff role cannot do is not shown. The server checks again on every call (BR-GEN-09).
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Flag, UserPlus } from "lucide-react";
import { roleLabel } from "@tenzen/shared";
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  DateText,
  Dialog,
  FormField,
  InlineAlert,
  Select,
  Textarea,
  useToast,
} from "@tenzen/ui";
import { describeFailure, type ApiFailure, type ApiResult } from "../common/api";
import { ReasonDialog as StaffReasonDialog, useResource } from "../common/ui";
import {
  addNote,
  assignRecord,
  clearFlag,
  closeHeld,
  escalateRecord,
  flagRecord,
  listAssignees,
  releaseHeld,
  type ActorRef,
  type TradeActions,
  type TradeCase,
  type TradeFlag,
  type TradeFlagReason,
  type TradeNote,
} from "./api";
import {
  FLAG_REASON_LABEL,
  FLAG_REASON_OPTIONS,
  FLAG_SOURCE_LABEL,
  FLAG_STATUS,
  KIND_NOUN,
  KIND_PATH,
  type TradeKind,
} from "./labels";

const NOTE_MAX = 5000;
const FLAG_NOTE_MAX = 1000;

/** A write's failure as one sentence (session expiry, 403 by role, 409 state, 422 fields). */
const failureText = (f: ApiFailure) => describeFailure(f);

// ---- Flags ---------------------------------------------------------------------------------------------------------

export function FlagsPanel({
  kind,
  recordId,
  flags,
  actions,
  onChanged,
}: {
  kind: TradeKind;
  recordId: string;
  flags: readonly TradeFlag[];
  actions: TradeActions;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [flagOpen, setFlagOpen] = useState(false);
  const [clearing, setClearing] = useState<TradeFlag | null>(null);
  const open = flags.filter((f) => f.status === "open");
  const closed = flags.filter((f) => f.status !== "open");

  return (
    <Card as="section" aria-labelledby="flags-h" className="flex flex-col gap-4" data-testid="trade-flags">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="flags-h" className="t-h3 text-ink">
          Flags
        </h2>
        {actions.flag ? (
          <Button
            variant="outline"
            size="sm"
            iconLeft={<Flag aria-hidden="true" size={14} />}
            onClick={() => setFlagOpen(true)}
            data-testid="trade-flag"
          >
            Flag
          </Button>
        ) : null}
      </div>
      {flags.length === 0 ? (
        <p className="t-body text-ink-muted" data-testid="flags-empty">
          No flags on this {KIND_NOUN[kind]}.
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {[...open, ...closed].map((f) => (
            <li
              key={f.id}
              className="flex flex-col gap-1.5 rounded-md border border-line p-3"
              data-testid="trade-flag-item"
              data-flag-status={f.status}
            >
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={FLAG_STATUS[f.status].tone}>{FLAG_STATUS[f.status].label}</Badge>
                <span className="t-body-strong text-ink">
                  {f.reason ? FLAG_REASON_LABEL[f.reason] : (f.ruleLabel ?? FLAG_SOURCE_LABEL[f.source])}
                </span>
                {f.holding ? <Badge tone="action">Holding</Badge> : null}
              </div>
              <p className="t-small text-ink-muted">
                {FLAG_SOURCE_LABEL[f.source]}
                {f.createdBy ? ` · ${f.createdBy.name}` : ""} · <DateText value={f.createdAt} />
                {f.entityType === "message" ? " · on a message" : ""}
              </p>
              {f.text ? <p className="t-body break-words text-ink">{f.text}</p> : null}
              {f.matchedText ? (
                <p className="t-small break-words text-ink-muted">
                  Matched: <q>{f.matchedText}</q>
                </p>
              ) : null}
              {f.status !== "open" && f.resolvedAt ? (
                <p className="t-small text-ink-muted">
                  Cleared{f.resolvedBy ? ` by ${f.resolvedBy.name}` : ""} · <DateText value={f.resolvedAt} />
                  {f.resolutionNote ? ` · ${f.resolutionNote}` : ""}
                </p>
              ) : null}
              {actions.clearFlag && f.status === "open" ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="self-start"
                  onClick={() => setClearing(f)}
                  data-testid="trade-clear-flag"
                >
                  Clear Flag
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {actions.flag ? (
        <FlagDialog
          open={flagOpen}
          onOpenChange={setFlagOpen}
          title={`Flag ${KIND_NOUN[kind]} ${recordId}?`}
          onConfirm={async (reason, note) => {
            const r = await flagRecord(KIND_PATH[kind], recordId, { reason, ...(note ? { note } : {}) });
            if (!r.ok) return r;
            toast.toast({ tone: "success", title: `${recordId} flagged`, description: FLAG_REASON_LABEL[reason] });
            onChanged();
            return null;
          }}
        />
      ) : null}
      {clearing ? (
        <ClearFlagDialog
          open
          onOpenChange={(o) => !o && setClearing(null)}
          title={`Clear this flag on ${recordId}?`}
          releases={clearing.holding}
          onConfirm={async (note) => {
            const r = await clearFlag(KIND_PATH[kind], recordId, clearing.id, note ? { note } : {});
            if (!r.ok) return r;
            toast.toast({
              tone: "success",
              title: clearing.holding ? "Flag cleared and content released" : "Flag cleared",
            });
            setClearing(null);
            onChanged();
            return null;
          }}
        />
      ) : null}
    </Card>
  );
}

function FlagDialog({
  open,
  onOpenChange,
  title,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  onConfirm: (reason: TradeFlagReason, note: string) => Promise<ApiFailure | null>;
}) {
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const close = () => {
    setReason("");
    setNote("");
    setError(null);
    setFormError(null);
    onOpenChange(false);
  };
  const submit = async () => {
    if (!reason) {
      setError("Choose a reason.");
      return;
    }
    setBusy(true);
    setFormError(null);
    const f = await onConfirm(reason as TradeFlagReason, note.trim());
    setBusy(false);
    if (f) setFormError(failureText(f));
    else close();
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => (busy ? undefined : o ? onOpenChange(true) : close())}
      title={title}
      description="The record keeps its status and nobody is notified. The flag shows in the Flagged signal until it is cleared."
      size="sm"
      mobileSheet="auto"
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()} data-testid="flag-dialog-confirm">
            Flag Record
          </Button>
        </>
      }
    >
      <form
        noValidate
        className="flex flex-col gap-4"
        data-testid="flag-dialog"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <FormField label="Reason" required error={error ?? undefined}>
          <Select
            options={FLAG_REASON_OPTIONS}
            value={reason}
            placeholder="Choose a reason"
            onValueChange={(v) => {
              setReason(v);
              setError(null);
            }}
          />
        </FormField>
        <FormField label="Note" optional hint="Recorded with the flag and in the audit log.">
          <Textarea value={note} rows={3} maxLength={FLAG_NOTE_MAX} onChange={(e) => setNote(e.target.value)} />
        </FormField>
        {formError ? (
          <p role="alert" className="t-body text-error-strong">
            {formError}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}

function ClearFlagDialog({
  open,
  onOpenChange,
  title,
  releases = false,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  /** The flag holds content: clearing it releases that content (B-70 edge c, D-31). */
  releases?: boolean;
  onConfirm: (note: string) => Promise<ApiFailure | null>;
}) {
  const [note, setNote] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    setFormError(null);
    const f = await onConfirm(note.trim());
    setBusy(false);
    if (f) setFormError(failureText(f));
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title={title}
      description={
        releases
          ? "This flag is holding content for review. Clearing it releases the content: the other party sees it and the held notifications are sent now."
          : "The flag is marked cleared with your name. Nobody is notified."
      }
      size="sm"
      mobileSheet="auto"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()} data-testid="clear-dialog-confirm">
            Clear Flag
          </Button>
        </>
      }
    >
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <FormField label="Note" optional hint="Why the flag no longer applies. Recorded in the audit log.">
          <Textarea value={note} rows={3} maxLength={FLAG_NOTE_MAX} onChange={(e) => setNote(e.target.value)} />
        </FormField>
        {formError ? (
          <p role="alert" className="t-body text-error-strong">
            {formError}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}

// ---- Case: assignee, escalation ------------------------------------------------------------------------------------

export function CasePanel({
  kind,
  recordId,
  tradeCase,
  actions,
  userId,
  onChanged,
}: {
  kind: TradeKind;
  recordId: string;
  tradeCase: TradeCase;
  actions: TradeActions;
  userId: string;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState<"me" | "other" | "none" | null>(null);
  const [other, setOther] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [escalating, setEscalating] = useState(false);
  const assignees = useResource<{ id: string; name: string }[] | null>(
    () => (actions.assign ? listAssignees() : Promise.resolve({ ok: true, data: null } as ApiResult<null>)),
    [actions.assign],
  );
  const current = tradeCase.assignee;
  const mine = current?.id === userId;

  const run = async (to: string | null, which: "me" | "other" | "none") => {
    setBusy(which);
    setError(null);
    const r = await assignRecord(KIND_PATH[kind], recordId, to);
    setBusy(null);
    if (!r.ok) {
      setError(r.issues.find((i) => i.path.endsWith("assigneeUserId"))?.message ?? failureText(r));
      return;
    }
    setOther("");
    toast.toast({
      tone: "success",
      title: r.data.assignee ? `Assigned to ${r.data.assignee.name}` : `${recordId} unassigned`,
    });
    onChanged();
  };

  const options =
    assignees.res.state === "ready" && assignees.res.data
      ? assignees.res.data.filter((u) => u.id !== current?.id).map((u) => ({ value: u.id, label: u.name }))
      : [];

  return (
    <Card as="section" aria-labelledby="case-h" className="flex flex-col gap-4" data-testid="trade-case">
      <h2 id="case-h" className="t-h3 text-ink">
        Case
      </h2>
      <dl className="flex flex-col gap-2">
        <div>
          <dt className="t-small text-ink-muted">Assignee</dt>
          <dd className="t-body text-ink" data-testid="case-assignee">
            {current ? current.name : "Unassigned"}
            {mine ? <span className="text-ink-muted"> (you)</span> : null}
            {current && tradeCase.assignedAt ? (
              <span className="t-small block text-ink-muted">
                Since <DateText value={tradeCase.assignedAt} />
              </span>
            ) : null}
          </dd>
        </div>
        {tradeCase.escalatedAt ? (
          <div>
            <dt className="t-small text-ink-muted">Escalated</dt>
            <dd className="t-body text-ink" data-testid="case-escalated">
              <DateText value={tradeCase.escalatedAt} />
              {tradeCase.escalatedBy ? ` by ${tradeCase.escalatedBy.name}` : ""}
              {tradeCase.escalationReason ? (
                <span className="t-small block text-ink-muted">{tradeCase.escalationReason}</span>
              ) : null}
            </dd>
          </div>
        ) : null}
      </dl>
      {actions.assign ? (
        <div className="flex flex-col gap-3" data-testid="assign-panel">
          <div className="flex flex-wrap gap-2">
            {!mine ? (
              <Button
                variant="outline"
                size="sm"
                iconLeft={<UserPlus aria-hidden="true" size={14} />}
                loading={busy === "me"}
                onClick={() => void run(userId, "me")}
                data-testid="assign-me"
              >
                Assign to Me
              </Button>
            ) : null}
            {current ? (
              <Button variant="ghost" size="sm" loading={busy === "none"} onClick={() => void run(null, "none")} data-testid="unassign">
                Unassign
              </Button>
            ) : null}
          </div>
          {assignees.res.state === "error" ? (
            <p className="t-small text-ink-muted">The staff list couldn&apos;t load; you can still assign yourself.</p>
          ) : (
            <div className="flex flex-wrap items-end gap-2">
              <FormField label="Assign staff member" className="min-w-48 flex-1">
                <Select
                  options={options}
                  value={other}
                  onValueChange={setOther}
                  placeholder={assignees.res.state === "loading" ? "Loading staff…" : "Choose a staff member"}
                  disabled={assignees.res.state === "loading"}
                />
              </FormField>
              <Button
                variant="outline"
                loading={busy === "other"}
                {...(other ? {} : { disabledReason: "Choose a staff member first." })}
                onClick={() => other && void run(other, "other")}
                data-testid="assign-other"
              >
                Assign
              </Button>
            </div>
          )}
          {error ? (
            <p role="alert" className="t-small text-error-strong" data-testid="assign-error">
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
      {actions.escalate ? (
        <>
          <Button variant="outline" size="sm" className="self-start" onClick={() => setEscalating(true)} data-testid="escalate">
            Escalate Case
          </Button>
          <StaffReasonDialog
            open={escalating}
            onOpenChange={setEscalating}
            title={`Escalate ${KIND_NOUN[kind]} ${recordId}?`}
            description="Every Super Admin is alerted in the console. The record keeps its status."
            confirmLabel="Escalate Case"
            testId="escalate-dialog"
            onConfirm={async (reason) => {
              const r = await escalateRecord(KIND_PATH[kind], recordId, reason);
              if (!r.ok) return r;
              toast.toast({ tone: "success", title: `${recordId} escalated` });
              onChanged();
              return null;
            }}
          />
        </>
      ) : null}
    </Card>
  );
}

// ---- Held content (FF_TRADE_HOLD) ----------------------------------------------------------------------------------

export function HeldPanel({
  kind,
  recordId,
  actions,
  onChanged,
}: {
  kind: "inquiry" | "rfq";
  recordId: string;
  actions: TradeActions;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [dialog, setDialog] = useState<"release" | "close" | null>(null);
  if (!actions.release && !actions.closeHeld) return null;
  const path = kind === "inquiry" ? "inquiries" : "rfqs";
  return (
    <InlineAlert
      tone="warning"
      title={`This ${KIND_NOUN[kind]} is held for review`}
      action={
        <div className="flex flex-wrap gap-2">
          {actions.release ? (
            <Button size="sm" variant="primary" onClick={() => setDialog("release")} data-testid="release-held">
              Release
            </Button>
          ) : null}
          {actions.closeHeld ? (
            <Button size="sm" variant="danger" onClick={() => setDialog("close")} data-testid="close-held">
              Close Held
            </Button>
          ) : null}
        </div>
      }
    >
      The other party can&apos;t see it and its notifications wait until it is released.
      <ConfirmDialog
        open={dialog === "release"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Release ${recordId}?`}
        description="It becomes visible to the other party and the held notifications are sent now."
        confirmLabel="Release"
        onConfirm={async () => {
          const r = await releaseHeld(path, recordId);
          if (!r.ok) throw new Error(failureText(r));
          toast.toast({ tone: "success", title: `${recordId} released` });
          onChanged();
        }}
      />
      <StaffReasonDialog
        open={dialog === "close"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Close held ${KIND_NOUN[kind]} ${recordId}?`}
        description={
          kind === "inquiry"
            ? "The inquiry moves to Closed. The sender is told why; the other party never sees it."
            : "The RFQ moves to Removed. The buyer is told why; suppliers never see it."
        }
        confirmLabel="Close Held"
        tone="danger"
        testId="close-held-dialog"
        onConfirm={async (reason) => {
          const r = await closeHeld(path, recordId, reason);
          if (!r.ok) return r;
          toast.toast({ tone: "success", title: `${recordId} closed` });
          onChanged();
          return null;
        }}
      />
    </InlineAlert>
  );
}

/**
 * Held thread messages (FF_TRADE_HOLD, B-70): each held message of the inquiry thread or the B-71 quotation thread with
 * Release (ATRD-13: delivered, plus the notices its sending endpoint deferred) and Close Held (ATRD-14: hidden, the
 * sender told why). Shown only while the server offers `releaseMessages`.
 */
export function HeldMessagesPanel({
  messages,
  actions,
  onChanged,
}: {
  messages: readonly { id: string; body: string; side: string; sender: ActorRef | null; heldAt: string | null; createdAt: string }[];
  actions: TradeActions;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [dialog, setDialog] = useState<{ kind: "release" | "close"; id: string } | null>(null);
  const held = messages.filter((m) => m.heldAt);
  if (!actions.releaseMessages || held.length === 0) return null;
  const sideLabel = (side: string) => (side === "buyer" ? "Buyer" : side === "supplier" ? "Supplier" : "Participant");
  return (
    <InlineAlert
      tone="warning"
      title={held.length === 1 ? "1 message is held for review" : `${held.length} messages are held for review`}
    >
      <p>The other party can&apos;t see a held message and its notifications wait until it is released.</p>
      <ul className="mt-3 flex flex-col gap-3" data-testid="held-messages">
        {held.map((m) => (
          <li key={m.id} className="flex flex-col gap-2 rounded-md border border-line bg-surface p-3" data-testid="held-message" data-message-id={m.id}>
            <p className="t-small text-ink-muted">
              {sideLabel(m.side)}
              {m.sender ? ` · ${m.sender.name}` : ""} · <DateText value={m.createdAt} />
            </p>
            <p className="t-body break-words text-ink">{m.body}</p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="primary" onClick={() => setDialog({ kind: "release", id: m.id })} data-testid="release-held-message">
                Release
              </Button>
              <Button size="sm" variant="danger" onClick={() => setDialog({ kind: "close", id: m.id })} data-testid="close-held-message">
                Close Held
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={dialog?.kind === "release"}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Release this message?"
        description="It becomes visible to the other party and the held notifications are sent now."
        confirmLabel="Release"
        onConfirm={async () => {
          if (!dialog) return;
          const r = await releaseHeld("messages", dialog.id);
          if (!r.ok) throw new Error(failureText(r));
          toast.toast({ tone: "success", title: "Message released" });
          setDialog(null);
          onChanged();
        }}
      />
      <StaffReasonDialog
        open={dialog?.kind === "close"}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Close this held message?"
        description="The message is hidden and never delivered. The sender is told why; the other party never sees it."
        confirmLabel="Close Held"
        tone="danger"
        testId="close-held-message-dialog"
        onConfirm={async (reason) => {
          if (!dialog) return null;
          const r = await closeHeld("messages", dialog.id, reason);
          if (!r.ok) return r;
          toast.toast({ tone: "success", title: "Message closed" });
          setDialog(null);
          onChanged();
          return null;
        }}
      />
    </InlineAlert>
  );
}

// ---- Staff notes ---------------------------------------------------------------------------------------------------

export function NotesPanel({
  kind,
  recordId,
  notes,
  canAdd,
  onChanged,
}: {
  kind: TradeKind;
  recordId: string;
  notes: readonly TradeNote[];
  canAdd: boolean;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const text = body.trim();
    if (!text) {
      setError("Write a note first.");
      return;
    }
    setBusy(true);
    setError(null);
    const r = await addNote(KIND_PATH[kind], recordId, text);
    setBusy(false);
    if (!r.ok) {
      setError(r.issues[0]?.message ?? failureText(r));
      return;
    }
    setBody("");
    toast.toast({ tone: "success", title: "Note added" });
    onChanged();
  };
  return (
    <Card as="section" aria-labelledby="notes-h" className="flex flex-col gap-4" data-testid="trade-notes">
      <div>
        <h2 id="notes-h" className="t-h3 text-ink">
          Staff notes
        </h2>
        <p className="t-small text-ink-muted">Only staff see these notes. Buyers and suppliers never do.</p>
      </div>
      {notes.length === 0 ? (
        <p className="t-body text-ink-muted">No notes yet.</p>
      ) : (
        <ol className="flex flex-col gap-3">
          {notes.map((n) => (
            <li key={n.id} className="flex flex-col gap-1 rounded-md border border-line p-3" data-testid="trade-note">
              <p className="t-small text-ink-muted">
                <span className="font-semibold text-ink">{n.author.name}</span>
                {n.author.role ? ` · ${roleLabel(n.author.role)}` : ""} · <DateText value={n.createdAt} />
              </p>
              <p className="t-body break-words whitespace-pre-wrap text-ink">{n.body}</p>
            </li>
          ))}
        </ol>
      )}
      {canAdd ? (
        <form
          noValidate
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <FormField label="Add a note" error={error ?? undefined}>
            <Textarea
              value={body}
              rows={3}
              maxLength={NOTE_MAX}
              onChange={(e) => {
                setBody(e.target.value);
                if (error) setError(null);
              }}
              data-testid="note-body"
            />
          </FormField>
          <Button type="submit" variant="outline" size="sm" className="self-start" loading={busy} data-testid="note-add">
            Add Note
          </Button>
        </form>
      ) : null}
    </Card>
  );
}

// ---- Parties -------------------------------------------------------------------------------------------------------

/** A definition row. */
export function Field({ label, children, testId }: { label: string; children: ReactNode; testId?: string }) {
  return (
    <div className="min-w-0">
      <dt className="t-small text-ink-muted">{label}</dt>
      <dd className="t-body break-words text-ink" data-testid={testId}>
        {children}
      </dd>
    </div>
  );
}

/** The posting user, linked to WF-060 for staff who can open user records. */
export function PostedBy({ user, canViewUsers }: { user: ActorRef | null | undefined; canViewUsers: boolean }) {
  if (!user?.id || !canViewUsers) return <>{user?.name ?? "—"}</>;
  return (
    <Link className="text-brand-orange-ink underline underline-offset-2 max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center" href={`/admin/users/${user.id}`}>
      {user.name}
    </Link>
  );
}

/**
 * "Suspend Buyer" (06 §8): a link to the posting user's WF-060 page, where AUSR-03 runs with its reason dialog; not an
 * action here. Shown only to staff whose role may suspend users (Super Admin, Operations).
 */
export function SuspendBuyerLink({ user }: { user: ActorRef | null | undefined }) {
  if (!user?.id) return null;
  return (
    <Button asChild variant="outline">
      <Link href={`/admin/users/${user.id}`} data-testid="suspend-buyer">
        Suspend Buyer
      </Link>
    </Button>
  );
}
