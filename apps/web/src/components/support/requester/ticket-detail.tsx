"use client";
// Supplier copy of the WF-030 requester ticket screen for `/supplier/support` (F-SUP-08; RTKT-01…04, spec 03 §D).
// Same API and behaviour as the buyer screen in components/buyer (the RTKT endpoints scope to the active
// workspace); only the routes differ. Consolidate with the buyer file when that lane takes a base-path prop.
import { FileText, Headset, Plus, Send, User } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Breadcrumbs,
  Button,
  Card,
  DateText,
  FormField,
  InlineAlert,
  RecordId,
  SkeletonThread,
  LoadingRegion,
  StatusBadge,
  Textarea,
  UnsavedChangesDialog,
  useToast,
  useUnsavedChangesGuard,
  cn,
  type UploadItem,
} from "@tenzen/ui";
import { SubmitButton } from "@/components/auth/submit-button";
import {
  describeFailure,
  getMyTicket,
  replyMyTicket,
  type ApiFailure,
  type MyTicket,
  type TicketMessage,
} from "@/components/buyer/api";
import { PanelLoadFailure, SessionExpired, useResource } from "@/components/buyer/states";
import { attachmentState, TicketAttachments } from "@/components/buyer/ticket-attachments";
import { TICKET_CATEGORY_LABELS, TICKET_STATUS_HINTS } from "@/components/buyer/ticket-labels";

/**
 * WF-030 ticket detail at `/supplier/support/:id` (RTKT-03 read, RTKT-04 reply with attachments). Public messages only
 * (internal notes never reach the requester, BR-TKT-08). A reply to a Pending or Resolved ticket moves it back to
 * Assigned (server). A Closed ticket is read-only while FF_TICKET_CUSTOMER_REOPEN is off (`canReply` false): the page
 * offers "Create a New Ticket" instead (B-64).
 */
export function SupplierTicketDetail({
  ticketId,
  workspaceKey,
}: {
  ticketId: string;
  workspaceKey: string | null;
}) {
  const ticket = useResource(() => getMyTicket(ticketId));
  const router = useRouter();
  const next = `/supplier/support/${ticketId}`;
  if (ticket.res.state === "loading") {
    return (
      <LoadingRegion label="Loading the ticket" className="flex flex-col gap-6">
        <SkeletonThread />
      </LoadingRegion>
    );
  }
  if (ticket.res.state === "error") {
    const f = ticket.res.failure;
    if (f.status === 404) {
      return (
        <div data-testid="ticket-not-found" className="flex flex-col gap-4">
          <h1 className="t-h1 text-ink">Ticket not found</h1>
          <p className="t-body text-ink-muted">
            We couldn&apos;t find ticket {ticketId} in your account. It may belong to someone else,
            or the link is wrong.
          </p>
          <div>
            <Button asChild variant="secondary">
              <Link href="/supplier/support">Back to My Tickets</Link>
            </Button>
          </div>
        </div>
      );
    }
    return (
      <PanelLoadFailure
        failure={f}
        onRetry={() => void ticket.reload()}
        resource="this ticket"
        next={next}
        headingLevel={1}
        exit={{ href: "/supplier/support", label: "Back to My Tickets" }}
      />
    );
  }
  const t = ticket.res.data;
  return (
    <TicketView
      ticket={t}
      workspaceKey={workspaceKey}
      next={next}
      onChanged={(nt) => {
        ticket.set(nt);
        // BR-TKT-06 (FF_TICKET_CUSTOMER_REOPEN): a reply to a ticket closed over 30 days ago starts a new linked
        // ticket; show it at its own address.
        if (nt.id !== ticketId) router.replace(`/supplier/support/${encodeURIComponent(nt.id)}`);
      }}
      onReload={() => ticket.reload({ quiet: true }).then(() => undefined)}
    />
  );
}

function TicketView({
  ticket: t,
  workspaceKey,
  next,
  onChanged,
  onReload,
}: {
  ticket: MyTicket;
  workspaceKey: string | null;
  next: string;
  onChanged: (t: MyTicket) => void;
  onReload: () => Promise<void>;
}) {
  const closedReadOnly = !t.canReply;
  return (
    <div
      className="mx-auto flex w-full max-w-4xl flex-col gap-6"
      data-testid="ticket-detail"
      data-status={t.status}
    >
      <Breadcrumbs items={[{ label: "Support", href: "/supplier/support" }, { label: t.id }]} />
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <RecordId id={t.id} />
          <StatusBadge domain="ticket" status={t.status} data-testid="ticket-status" />
        </div>
        <h1 className="t-h1 break-words text-ink">{t.subject}</h1>
        <p className="t-small text-ink-muted">
          {TICKET_CATEGORY_LABELS[t.category] ?? t.category} · Opened{" "}
          <DateText value={t.createdAt} />
          {t.relatedOrderId ? (
            <>
              {" "}
              · Order <RecordId id={t.relatedOrderId} />
            </>
          ) : null}
        </p>
        <p className="t-body text-ink" data-testid="ticket-status-hint">
          {TICKET_STATUS_HINTS[t.status]}
        </p>
      </header>

      <Card as="section" aria-labelledby="conv-title" className="flex flex-col gap-4">
        <h2 id="conv-title" className="t-h3 text-ink">
          Conversation
        </h2>
        {/* RTKT-03: the description is stored as the first message (with the creation attachments). */}
        <ol className="flex flex-col gap-4" data-testid="ticket-messages">
          {t.messages.map((m) => (
            <li key={m.id}>
              <Message m={m} />
            </li>
          ))}
        </ol>
        {t.messages.length === 0 ? (
          <p className="t-body break-words whitespace-pre-wrap text-ink">
            {t.description ?? "No messages yet."}
          </p>
        ) : null}
      </Card>

      {closedReadOnly ? (
        <div data-testid="ticket-closed">
          <InlineAlert
            tone="info"
            title="This ticket is closed"
            action={
              <Button asChild variant="secondary" size="sm">
                <Link
                  href={`/supplier/support/new?from=${encodeURIComponent(t.id)}`}
                  data-testid="ticket-create-new"
                >
                  <Plus aria-hidden="true" size={16} />
                  Create a New Ticket
                </Link>
              </Button>
            }
          >
            Closed tickets can&apos;t get new replies. If you still need help, create a new ticket
            and mention {t.id}.
          </InlineAlert>
        </div>
      ) : (
        <ReplyForm
          ticket={t}
          workspaceKey={workspaceKey}
          next={next}
          onChanged={onChanged}
          onReload={onReload}
        />
      )}
    </div>
  );
}

function Message({ m }: { m: TicketMessage }) {
  const mine = m.author.kind === "requester";
  return (
    <article
      className={cn(
        "flex flex-col gap-2 rounded-lg border p-4",
        mine ? "border-line bg-surface-raised" : "border-slate-teal-100 bg-slate-teal-25",
      )}
      data-testid="ticket-message"
      data-author={m.author.kind}
      aria-label={`${mine ? "You" : m.author.name}, message`}
    >
      <header className="flex flex-wrap items-center gap-2">
        {mine ? (
          <User aria-hidden="true" size={16} className="text-ink-muted" />
        ) : (
          <Headset aria-hidden="true" size={16} className="text-slate-teal-700" />
        )}
        <span className="t-body-strong text-ink">{mine ? "You" : m.author.name}</span>
        {m.author.kind === "agent" ? (
          <span className="t-small text-ink-muted">Tenzen Support</span>
        ) : null}
        <span className="t-small text-ink-muted">
          <DateText value={m.createdAt} />
        </span>
      </header>
      <p className="t-body break-words whitespace-pre-wrap text-ink">{m.body}</p>
      {m.attachments.length ? (
        <ul className="flex flex-wrap gap-2" aria-label="Attachments">
          {m.attachments.map((a) => (
            <li key={a.uploadId}>
              <a
                href={a.contentUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="t-small inline-flex min-h-11 items-center gap-1 rounded-sm text-brand-orange-ink underline underline-offset-2 focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent @2xl:min-h-8"
                data-testid="ticket-attachment"
              >
                <FileText aria-hidden="true" size={14} />
                {a.fileName}
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </article>
  );
}

function ReplyForm({
  ticket: t,
  workspaceKey,
  next,
  onChanged,
  onReload,
}: {
  ticket: MyTicket;
  workspaceKey: string | null;
  next: string;
  onChanged: (t: MyTicket) => void;
  onReload: () => Promise<void>;
}) {
  const toast = useToast();
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<readonly UploadItem[]>([]);
  const [resetKey, setResetKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);
  const att = attachmentState(items);
  const dirty = body.trim().length > 0 || items.length > 0;
  const { dialogProps } = useUnsavedChangesGuard(dirty && !busy);
  const [sentAt, setSentAt] = useState(0);
  useEffect(() => {
    if (!sentAt) return;
    // Focus the new message so the reply is announced and the keyboard stays in the conversation (A11Y-04).
    const last = [
      ...document.querySelectorAll<HTMLElement>(
        '[data-testid="ticket-messages"] [data-testid="ticket-message"]',
      ),
    ].at(-1);
    if (last) {
      last.setAttribute("tabindex", "-1");
      last.focus();
    }
  }, [sentAt]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFailure(null);
    const v = body.trim();
    if (!v) {
      setError("Write a message before sending.");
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
    const r = await replyMyTicket(t.id, {
      body: v,
      ...(att.uploadIds.length ? { attachmentUploadIds: att.uploadIds } : {}),
    });
    setBusy(false);
    if (r.ok) {
      setBody("");
      setItems([]);
      setResetKey((k) => k + 1);
      toast.toast({
        tone: "success",
        title: "Reply sent",
        ...(r.data.ticket.status !== t.status
          ? { description: "The ticket is back with support." }
          : {}),
      });
      onChanged(r.data.ticket);
      setSentAt(Date.now());
      return;
    }
    if (r.status === 409) {
      // The ticket changed (e.g. it was closed meanwhile): show its current state.
      await onReload();
    }
    if (r.status === 422 && r.issues[0]) {
      setError(
        r.issues[0].path.startsWith("attachment")
          ? "One of the attachments couldn't be used. Remove it and upload it again."
          : r.issues[0].message,
      );
      ref.current?.focus();
      return;
    }
    setFailure(r);
  };

  return (
    <Card as="section" aria-labelledby="reply-title" className="flex flex-col gap-4">
      <h2 id="reply-title" className="t-h3 text-ink">
        Reply
      </h2>
      {failure ? (
        <div data-testid="ticket-reply-error">
          {failure.status === 401 ? (
            <SessionExpired next={next} />
          ) : (
            <InlineAlert tone="error" title="Your reply wasn't sent">
              {failure.status === 409
                ? "This ticket changed while you were writing. Check its status above."
                : describeFailure(failure, "send")}
            </InlineAlert>
          )}
        </div>
      ) : null}
      <form
        noValidate
        onSubmit={submit}
        className="flex flex-col gap-4"
        data-testid="ticket-reply-form"
      >
        <FormField label="Your message" error={error ?? undefined} required>
          <Textarea
            ref={ref}
            rows={4}
            value={body}
            maxLength={5000}
            onChange={(e) => {
              setBody(e.target.value);
              if (error) setError(null);
            }}
            data-testid="ticket-reply-body"
          />
        </FormField>
        <TicketAttachments
          workspaceKey={workspaceKey}
          onChange={setItems}
          resetKey={resetKey}
          label="reply attachments"
        />
        <div className="flex justify-end">
          <SubmitButton
            variant="primary"
            loading={busy}
            iconLeft={<Send aria-hidden="true" size={16} />}
            data-testid="ticket-reply-send"
          >
            Send Reply
          </SubmitButton>
        </div>
      </form>
      <UnsavedChangesDialog {...dialogProps} formName="Reply" />
    </Card>
  );
}
