"use client";
import {
  Check,
  CheckCheck,
  FileText,
  Lock,
  MessageSquare,
  Paperclip,
  Send,
  StickyNote,
} from "lucide-react";
import {
  Fragment,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { cn } from "../cn";
import { formatBytes, type FileRule } from "../lib/file-validation";
import {
  INTERNAL_NOTE_LABEL,
  MESSAGE_MAX_ATTACHMENTS,
  MESSAGE_MAX_LENGTH,
  dayKey,
  firstUnreadIndex,
  formatClock,
  formatDayKey,
  formatMessageTime,
  readState,
} from "../lib/messaging";
import { Button } from "./button";
import { SegmentedControl } from "./discovery-filters";
import { FileUpload, type FileUploadProps, type UploadItem } from "./file-upload";
import { Textarea } from "./inputs";
import { SkeletonThread } from "./skeleton";
import { EmptyState, ErrorState } from "./states";
import { focusRing } from "./ui-classes";

/* ------------------------------------------------------------------- Types */
/** components/schemas/TradeAttachment. */
export interface ThreadAttachment {
  uploadId: string;
  fileName: string;
  contentType?: string | null;
  sizeBytes?: number | null;
  /** Authorised UPL-05 path; rendered as a download link. */
  contentUrl: string;
}

/** components/schemas/InquiryMessage (also fits RFQ / quotation messages). */
export interface ThreadMessage {
  id: string;
  body: string;
  side: "buyer" | "supplier" | "system";
  sender?: { id?: string | null; name: string } | null;
  /** Supplier-team note (BR-INQ-09). Never present in buyer responses. */
  isInternal: boolean;
  isMine: boolean;
  attachments: readonly ThreadAttachment[];
  /** When the other party read it; null for notes and unread messages. */
  readAt?: string | null;
  createdAt: string;
}

/* ------------------------------------------------------------ MessageThread */
export interface MessageThreadProps {
  messages: readonly ThreadMessage[];
  /** Accessible name of the conversation: "Conversation with Rupsha Jute Mills". */
  label: string;
  /** Messages from the other side the caller had not read when the page loaded (inbox `unreadCount`). */
  unreadCount?: number;
  /** Name for the other side when a message has no sender ("Buyer", the supplier name). */
  counterpartyName?: string;
  /** Older pages (InquiryMessagePage.nextCursor !== null). */
  hasOlder?: boolean;
  onLoadOlder?: () => void;
  loadingOlder?: boolean;
  loading?: boolean;
  error?: string | null;
  errorRef?: string;
  onRetry?: () => void;
  emptyTitle?: string;
  emptyDescription?: ReactNode;
  /** IANA zone for times (default UTC so server and client agree). */
  timeZone?: string;
  /** Max height of the scrolling log (CSS length). Without it the thread grows with the page. */
  maxHeight?: string;
  className?: string;
}

function AttachmentLink({ a }: { a: ThreadAttachment }) {
  const meta = [
    a.contentType?.split("/")[1]?.toUpperCase(),
    a.sizeBytes ? formatBytes(a.sizeBytes) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <li>
      <a
        href={a.contentUrl}
        download={a.fileName}
        className={cn(
          "t-small inline-flex max-w-full min-h-10 items-center gap-2 rounded-md border border-line bg-surface-raised px-3 py-1.5 text-ink hover:border-ink-subtle",
          focusRing,
        )}
      >
        <FileText aria-hidden="true" size={16} className="shrink-0 text-ink-muted" />
        <span className="min-w-0 truncate font-semibold">{a.fileName}</span>
        {meta ? <span className="shrink-0 text-ink-muted">{meta}</span> : null}
        <span className="sr-only">(download)</span>
      </a>
    </li>
  );
}

function MessageItem({
  m,
  counterpartyName,
  timeZone,
}: {
  m: ThreadMessage;
  counterpartyName: string;
  timeZone: string;
}) {
  const time = formatMessageTime(m.createdAt, timeZone);
  if (m.side === "system") {
    return (
      <li data-kind="system" className="flex justify-center">
        <p className="t-small max-w-prose rounded-pill bg-neutral-100 px-3 py-1 text-center text-ink-muted">
          {m.body} <span className="sr-only">at</span>{" "}
          <time dateTime={m.createdAt}>{formatClock(m.createdAt, timeZone)}</time>
        </p>
      </li>
    );
  }
  const who = m.isMine ? "You" : (m.sender?.name ?? counterpartyName);
  const state = readState(m);
  return (
    <li
      data-kind={m.isInternal ? "note" : m.isMine ? "mine" : "theirs"}
      className={cn("flex", m.isMine ? "justify-end" : "justify-start")}
    >
      <article
        aria-label={`${m.isInternal ? "Internal note" : "Message"} from ${who}, ${time}`}
        className={cn(
          "flex max-w-[min(36rem,92%)] min-w-0 flex-col gap-2 rounded-lg border px-4 py-3",
          m.isInternal
            ? "border-dashed border-caution bg-caution-tint"
            : m.isMine
              ? "border-slate-teal-200 bg-slate-teal-50"
              : "border-line bg-surface-raised",
        )}
      >
        {m.isInternal ? (
          <p className="t-small inline-flex items-center gap-1.5 font-semibold text-caution">
            <Lock aria-hidden="true" size={14} />
            {INTERNAL_NOTE_LABEL}
          </p>
        ) : null}
        <p className="t-small flex flex-wrap items-baseline gap-x-2 text-ink-muted">
          <span className="font-semibold text-ink">{who}</span>
          <time dateTime={m.createdAt}>{time}</time>
        </p>
        <p className="t-body break-words whitespace-pre-wrap text-ink">{m.body}</p>
        {m.attachments.length ? (
          <ul aria-label="Attachments" className="flex flex-col gap-1.5">
            {m.attachments.map((a) => (
              <AttachmentLink key={a.uploadId} a={a} />
            ))}
          </ul>
        ) : null}
        {state ? (
          <p
            data-read-state={state}
            className="t-small inline-flex items-center gap-1 self-end text-ink-muted"
          >
            {state === "read" ? (
              <>
                <CheckCheck aria-hidden="true" size={14} />
                Read <span className="sr-only">at</span>
                <time dateTime={m.readAt!} className="sr-only">
                  {formatMessageTime(m.readAt!, timeZone)}
                </time>
              </>
            ) : (
              <>
                <Check aria-hidden="true" size={14} />
                Sent
              </>
            )}
          </p>
        ) : null}
      </article>
    </li>
  );
}

/**
 * Conversation log (WF-017 Messages, WF-019, WF-045): day separators, the caller's messages on the right with a
 * Sent / Read state in text, internal notes as dashed yellow cards labelled "Internal note — only your team can see
 * this" (BR-INQ-09), attachments as download links, a "New messages" divider from `unreadCount`, and "Load earlier
 * messages". A polite status announces messages that arrive after the first render (not older pages).
 */
export function MessageThread({
  messages,
  label,
  unreadCount,
  counterpartyName = "Other party",
  hasOlder,
  onLoadOlder,
  loadingOlder,
  loading,
  error,
  errorRef,
  onRetry,
  emptyTitle = "No messages yet",
  emptyDescription = "Messages you send and receive appear here.",
  timeZone = "UTC",
  maxHeight,
  className,
}: MessageThreadProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const lastId = useRef<string | null>(null);
  const [announce, setAnnounce] = useState("");
  // The divider position is fixed at first render so it doesn't jump while the person reads.
  const [unreadAt] = useState(() => firstUnreadIndex(messages, unreadCount));
  const unreadId = unreadAt >= 0 ? messages[unreadAt]?.id : undefined;

  const last = messages[messages.length - 1];
  useEffect(() => {
    if (!last) return;
    const prev = lastId.current;
    lastId.current = last.id;
    const el = scroller.current;
    if (prev === null) {
      if (el && maxHeight) el.scrollTop = el.scrollHeight;
      return;
    }
    if (prev === last.id) return; // older page prepended or nothing new at the end
    const who = last.isMine ? "You" : (last.sender?.name ?? counterpartyName);
    setAnnounce(
      last.isInternal
        ? `Internal note added by ${who}.`
        : last.isMine
          ? "Message sent."
          : `New message from ${who}.`,
    );
    if (el && maxHeight) {
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      el.scrollTo({ top: el.scrollHeight, behavior: reduce ? "auto" : "smooth" });
    }
  }, [last, maxHeight, counterpartyName]);

  if (loading) {
    return (
      <div role="status" aria-busy="true" className={className}>
        <span className="sr-only">Loading messages</span>
        <SkeletonThread />
      </div>
    );
  }
  if (error) {
    return (
      <ErrorState
        title="Messages couldn't load"
        message={error}
        {...(errorRef ? { errorRef } : {})}
        {...(onRetry ? { onRetry } : {})}
        headingLevel={3}
        className={className}
      />
    );
  }

  let prevDay = "";
  return (
    <section aria-label={label} className={cn("flex min-w-0 flex-col", className)}>
      <p role="status" aria-live="polite" className="sr-only">
        {announce}
      </p>
      {messages.length === 0 ? (
        <EmptyState
          icon={<MessageSquare size={24} />}
          title={emptyTitle}
          description={emptyDescription}
          headingLevel={3}
        />
      ) : (
        <div
          ref={scroller}
          data-testid="message-log"
          {...(maxHeight
            ? {
                tabIndex: 0,
                role: "region",
                "aria-label": `${label}, messages`,
                style: { maxHeight },
              }
            : {})}
          className={cn(
            "flex min-w-0 flex-col gap-4",
            maxHeight && "overflow-y-auto pr-1",
            focusRing,
          )}
        >
          {hasOlder && onLoadOlder ? (
            <div className="flex justify-center">
              <Button variant="outline" size="sm" loading={loadingOlder} onClick={onLoadOlder}>
                Load Earlier Messages
              </Button>
            </div>
          ) : null}
          <ol className="flex min-w-0 flex-col gap-4">
            {messages.map((m) => {
              const day = dayKey(m.createdAt, timeZone);
              const showDay = day !== prevDay;
              prevDay = day;
              return (
                <Fragment key={m.id}>
                  {showDay ? (
                    <li aria-hidden="true" className="flex items-center gap-3" data-kind="day">
                      <span className="h-px flex-1 bg-line" />
                      <span className="t-mono-caps text-ink-muted">{formatDayKey(day)}</span>
                      <span className="h-px flex-1 bg-line" />
                    </li>
                  ) : null}
                  {m.id === unreadId ? (
                    <li className="flex items-center gap-3" data-kind="unread">
                      <span aria-hidden="true" className="h-px flex-1 bg-brand-orange-ink" />
                      <span className="t-small font-semibold text-brand-orange-ink">
                        New messages
                      </span>
                      <span aria-hidden="true" className="h-px flex-1 bg-brand-orange-ink" />
                    </li>
                  ) : null}
                  <MessageItem m={m} counterpartyName={counterpartyName} timeZone={timeZone} />
                </Fragment>
              );
            })}
          </ol>
        </div>
      )}
    </section>
  );
}

/* --------------------------------------------------------- MessageComposer */
export interface MessageSendPayload {
  body: string;
  /** Upload ids (InquiryMessageCreate.attachmentUploadIds, max 5). */
  attachmentUploadIds: string[];
  /** SupplierInquiryMessageCreate.internal: true = internal note (BR-INQ-09). */
  internal: boolean;
}

export interface MessageComposerProps {
  /** Sends the message; throw to keep the text and show the error. */
  onSend: (payload: MessageSendPayload) => Promise<void> | void;
  /** Who the reply goes to, for the label: "Reply to Rupsha Jute Mills". */
  recipientName: string;
  /** Uploads one attachment (UPL-01/02); must resolve `{ id }` = the upload id. Omit to hide attachments. */
  onUpload?: FileUploadProps["onUpload"];
  fileRules?: readonly FileRule[];
  /** Supplier team only: shows the Reply / Internal note switch (SINQ note, BR-INQ-09). */
  allowInternal?: boolean;
  /** Initial mode when `allowInternal`. */
  defaultMode?: "reply" | "note";
  maxLength?: number;
  maxAttachments?: number;
  /** Composer blocked (closed inquiry, missing permission): the reason is shown instead of the form. */
  disabledReason?: string;
  placeholder?: string;
  className?: string;
  /**
   * `secondary` when the page already has its one orange action (spec 02 orange budget, M4 UX-9: e.g. Accept Order on
   * WF-050). Default `primary`.
   */
  sendVariant?: "primary" | "secondary";
  /**
   * Text to insert (WF-045 saved replies, B-73): each new `key` inserts `text` at the caret (or appends it, on its own
   * paragraph, when the box was not focused), within `maxLength`, and focuses the box. The text stays editable.
   */
  insertText?: { text: string; key: number } | null;
}

/** `body` with `text` inserted at [start, end) (on its own paragraph when appended), clipped to `max`. */
export function insertIntoBody(body: string, text: string, start: number | null, end: number | null, max: number) {
  const at = start ?? body.length;
  const to = end ?? at;
  const before = body.slice(0, at);
  const sep = start === null && before.trim() ? (before.endsWith("\n") ? "\n" : "\n\n") : "";
  const room = Math.max(0, max - (before.length + sep.length + (body.length - to)));
  const piece = text.slice(0, room);
  return { body: `${before}${sep}${piece}${body.slice(to)}`, caret: before.length + sep.length + piece.length };
}

/**
 * Reply box for threads: labelled textarea (Ctrl/⌘+Enter sends), attachments through the shared `FileUpload`
 * (WF-120) behind an "Attach Files" toggle, and for supplier teams a Reply / Internal note switch. Note mode
 * changes the label, the button ("Add Internal Note") and the frame (dashed yellow) so a note is never sent to
 * the buyer by mistake. Send waits for uploads to finish; failures keep the text and show an alert.
 */
export function MessageComposer({
  onSend,
  recipientName,
  sendVariant = "primary",
  onUpload,
  fileRules,
  allowInternal,
  defaultMode = "reply",
  maxLength = MESSAGE_MAX_LENGTH,
  maxAttachments = MESSAGE_MAX_ATTACHMENTS,
  disabledReason,
  placeholder,
  className,
  insertText = null,
}: MessageComposerProps) {
  const uid = useId();
  const [mode, setMode] = useState<"reply" | "note">(allowInternal ? defaultMode : "reply");
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  // Bumped on every failed send, so focus moves to Retry again after a repeat failure with the same message.
  const [failures, setFailures] = useState(0);
  const [busy, setBusy] = useState(false);
  const [attachOpen, setAttachOpen] = useState(false);
  const [uploads, setUploads] = useState<readonly UploadItem[]>([]);
  const [uploadKey, setUploadKey] = useState(0);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const retryRef = useRef<HTMLButtonElement>(null);
  const note = allowInternal && mode === "note";

  // BR-INQ-15: after a failed send, focus moves to the inline Retry control (the alert is announced as it appears).
  useEffect(() => {
    if (failures > 0) retryRef.current?.focus();
  }, [failures]);

  // Saved replies (B-73): insert at the caret, then focus with the caret after the inserted text.
  const insertKey = insertText?.key ?? null;
  useEffect(() => {
    if (insertKey === null || !insertText) return;
    const el = textRef.current;
    const focused = typeof document !== "undefined" && el !== null && document.activeElement === el;
    setBody((prev) => {
      const r = insertIntoBody(prev, insertText.text, focused ? el!.selectionStart : null, focused ? el!.selectionEnd : null, maxLength);
      requestAnimationFrame(() => {
        el?.focus();
        el?.setSelectionRange(r.caret, r.caret);
      });
      return r.body;
    });
    setError(null);
    // Only a new key inserts (`insertText` and `maxLength` are read for that key only).
  }, [insertKey]);

  if (disabledReason) {
    return (
      <p
        role="note"
        className={cn(
          "t-body flex items-center gap-2 rounded-md border border-line bg-surface px-4 py-3 text-ink-muted",
          className,
        )}
      >
        <Lock aria-hidden="true" size={16} />
        {disabledReason}
      </p>
    );
  }

  const uploading = uploads.some((u) => u.status === "uploading");
  const ids = uploads.filter((u) => u.status === "done" && u.result?.id).map((u) => u.result!.id!);
  const label = note ? INTERNAL_NOTE_LABEL : `Reply to ${recipientName}`;
  const errorId = `${uid}-error`;

  const send = async () => {
    if (busy) return;
    const text = body.trim();
    if (!text) {
      setError(note ? "Write the note before adding it." : "Write a message before sending.");
      textRef.current?.focus();
      return;
    }
    setBusy(true);
    // The failure alert (and its Retry control, which may hold focus) stays until a send succeeds.
    try {
      await onSend({ body: text, attachmentUploadIds: ids, internal: Boolean(note) });
      setSendError(null);
      setBody("");
      setUploads([]);
      setUploadKey((k) => k + 1);
      setAttachOpen(false);
      textRef.current?.focus();
    } catch (e) {
      setSendError(
        e instanceof Error && e.message ? e.message : "Your message wasn't sent. Try again.",
      );
      setFailures((n) => n + 1);
    } finally {
      setBusy(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      void send();
    }
  };

  return (
    <form
      aria-label={note ? "Add internal note" : `Reply to ${recipientName}`}
      data-mode={note ? "note" : "reply"}
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
      className={cn(
        "flex min-w-0 flex-col gap-3 rounded-lg border p-3 md:p-4",
        note ? "border-dashed border-caution bg-caution-tint" : "border-line bg-surface-raised",
        className,
      )}
    >
      {allowInternal ? (
        <SegmentedControl
          label="Message type"
          size="sm"
          value={mode}
          onValueChange={(v) => {
            setMode(v as "reply" | "note");
            setError(null);
          }}
          options={[
            { value: "reply", label: "Reply", icon: <Send size={14} /> },
            { value: "note", label: "Internal Note", icon: <StickyNote size={14} /> },
          ]}
          className="self-start"
        />
      ) : null}
      <div className="flex flex-col gap-1.5">
        <label
          htmlFor={`${uid}-body`}
          className={cn(
            "t-body-strong inline-flex items-center gap-1.5",
            note ? "text-caution" : "text-ink",
          )}
        >
          {note ? <Lock aria-hidden="true" size={14} /> : null}
          {label}
        </label>
        <Textarea
          ref={textRef}
          id={`${uid}-body`}
          value={body}
          rows={3}
          maxLength={maxLength}
          showCount={body.length > maxLength * 0.8}
          placeholder={placeholder}
          invalid={Boolean(error)}
          aria-describedby={[error ? errorId : null, `${uid}-hint`].filter(Boolean).join(" ")}
          onChange={(e) => {
            setBody(e.target.value);
            if (error && e.target.value.trim()) setError(null);
          }}
          onKeyDown={onKeyDown}
          // Read-only (not disabled) while sending, so the textarea keeps focus and the next message can be typed
          // right after sending without tabbing back from the top of the page (A11Y-02, WCAG 2.4.3).
          readOnly={busy}
          aria-busy={busy || undefined}
        />
        <p id={`${uid}-hint`} className="t-small text-ink-muted">
          Press Ctrl+Enter (⌘+Enter on Mac) to {note ? "add the note" : "send"}.
        </p>
        {error ? (
          <p id={errorId} role="alert" className="t-small text-error-strong">
            {error}
          </p>
        ) : null}
      </div>

      {onUpload && attachOpen ? (
        <div id={`${uid}-attach`}>
          <FileUpload
            key={uploadKey}
            label="message attachments"
            onUpload={onUpload}
            {...(fileRules ? { rules: fileRules } : {})}
            maxFiles={maxAttachments}
            onItemsChange={setUploads}
          />
        </div>
      ) : null}

      {sendError ? (
        // BR-INQ-15 (spec 04 §8 "failed send → retry inline"): the text stays in the box; Retry sends it again.
        <div
          className="flex flex-col gap-2 rounded-md border border-error/30 bg-error-tint px-3 py-2 md:flex-row md:items-center md:justify-between"
          data-testid="composer-send-error"
        >
          <p role="alert" className="t-body text-error-strong">
            {sendError}
          </p>
          <Button
            ref={retryRef}
            variant="outline"
            loading={busy}
            className="self-start md:self-auto"
            onClick={() => void send()}
          >
            Retry
          </Button>
        </div>
      ) : null}

      <div className="flex flex-col-reverse gap-2 md:flex-row md:items-center md:justify-between">
        {onUpload ? (
          <Button
            variant="ghost"
            iconLeft={<Paperclip aria-hidden="true" size={16} />}
            aria-expanded={attachOpen}
            aria-controls={attachOpen ? `${uid}-attach` : undefined}
            onClick={() => setAttachOpen((o) => !o)}
          >
            {attachOpen ? "Hide Attachments" : "Attach Files"}
            {ids.length ? ` (${ids.length})` : ""}
          </Button>
        ) : (
          <span />
        )}
        <Button
          type="submit"
          variant={sendVariant}
          loading={busy}
          iconLeft={
            note ? (
              <StickyNote aria-hidden="true" size={16} />
            ) : (
              <Send aria-hidden="true" size={16} />
            )
          }
          {...(uploading
            ? { disabledReason: "Wait for the attachments to finish uploading." }
            : {})}
        >
          {note ? "Add Internal Note" : "Send Reply"}
        </Button>
      </div>
    </form>
  );
}
