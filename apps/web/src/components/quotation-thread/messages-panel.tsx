"use client";
// B-71 quotation thread (BR-RFQ-18, approved D-31; FF_RFQ_MESSAGES): one thread per submitted RFQ quotation between the
// addressed buyer company and the quoting supplier. Shared by the buyer RFQ page (WF-017, BQT-08/09) and the supplier
// quotation page (WF-047/048, SQT-13/14); each side passes its own API calls. Newest page first, items oldest first,
// "Load older" pages back (INQ-04 paging). Attachments are `inquiry_attachment` uploads (BR-FILE-03, ≤ 5), served to
// both parties by UPL-05 (ADR-009 amendment). A message held by a D-09 rule (FF_TRADE_HOLD, B-70) is accepted but not
// listed until staff release it: the panel says so instead of showing it. The supplier sees buyer-side senders as
// "Buyer" (BR-RFQ-13); the server does that, the panel shows what it gets. No read receipts (B-71 default).
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Card,
  InlineAlert,
  MessageComposer,
  MessageThread,
  type FileRule,
  type MessageSendPayload,
  type ThreadMessage,
  type UploadContext,
} from "@tenzen/ui";
import type { ApiFailure, ApiResult } from "@/components/supplier/api";

/** components/schemas/InquiryMessage as BQT-08 / SQT-13 return it (quotation threads have no internal notes). */
export interface QuotationThreadMessage {
  id: string;
  body: string;
  side: "buyer" | "supplier" | "system";
  sender: { id: string | null; name: string } | null;
  isInternal: boolean;
  isMine: boolean;
  attachments: {
    uploadId: string;
    fileName: string;
    contentType: string | null;
    sizeBytes: number | null;
    contentUrl: string;
  }[];
  readAt: string | null;
  createdAt: string;
}
export interface QuotationThreadPage {
  items: QuotationThreadMessage[];
  nextCursor: string | null;
}
export interface QuotationThreadPostResult {
  message: QuotationThreadMessage;
  quotationId: string;
}

type Loaded = { state: "loading" } | { state: "error"; failure: ApiFailure } | { state: "ready"; data: QuotationThreadPage };

const toThread = (m: QuotationThreadMessage): ThreadMessage => ({
  id: m.id,
  body: m.body,
  side: m.side,
  sender: m.sender,
  isInternal: false,
  isMine: m.isMine,
  attachments: m.attachments.map((a) => ({
    uploadId: a.uploadId,
    fileName: a.fileName,
    contentType: a.contentType,
    sizeBytes: a.sizeBytes,
    contentUrl: a.contentUrl,
  })),
  readAt: null,
  createdAt: m.createdAt,
});

export interface QuotationMessagesPanelProps {
  /** The quotation (head) whose thread this is. Changing it reloads the panel. */
  quotationId: string;
  /** Heading level 2 or 3 for the panel title (the page decides its outline). */
  headingLevel?: 2 | 3;
  /** Who the messages go to: the supplier name (buyer side) or "Buyer" (supplier side, BR-RFQ-13). */
  counterpartyName: string;
  list: (quotationId: string, cursor: string | null) => Promise<ApiResult<QuotationThreadPage>>;
  send: (
    quotationId: string,
    body: { body: string; attachmentUploadIds?: string[] },
    idempotencyKey: string,
  ) => Promise<ApiResult<QuotationThreadPostResult>>;
  upload: (file: File, ctx: UploadContext) => Promise<string>;
  fileRules: readonly FileRule[];
  describe: (f: ApiFailure, fallback: string) => string;
  /** Why the composer is disabled (role, view-as, suspended company); undefined = the caller may write. */
  disabledReason?: string | undefined;
  /** Rendered above the thread (for example a supplier picker on the RFQ page). */
  header?: React.ReactNode;
}

/** The Messages panel of WF-017 / WF-047: thread, Load older, composer with attachments. */
export function QuotationMessagesPanel({
  quotationId,
  headingLevel = 2,
  counterpartyName,
  list,
  send,
  upload,
  fileRules,
  describe,
  disabledReason,
  header,
}: QuotationMessagesPanelProps) {
  const [thread, setThread] = useState<Loaded>({ state: "loading" });
  const [olderBusy, setOlderBusy] = useState(false);
  const [held, setHeld] = useState(false);
  const sendKey = useRef<{ fp: string; key: string } | null>(null);
  const seq = useRef(0);
  const H = headingLevel === 2 ? "h2" : "h3";

  const fetchThread = useCallback(() => {
    const n = ++seq.current;
    void list(quotationId, null).then((r) => {
      if (n !== seq.current) return;
      setThread(r.ok ? { state: "ready", data: r.data } : { state: "error", failure: r });
    });
  }, [list, quotationId]);
  useEffect(() => {
    fetchThread();
  }, [fetchThread]);

  const loadOlder = async () => {
    if (thread.state !== "ready" || !thread.data.nextCursor) return;
    setOlderBusy(true);
    const r = await list(quotationId, thread.data.nextCursor);
    setOlderBusy(false);
    if (!r.ok) return;
    setThread((prev) =>
      prev.state === "ready"
        ? { state: "ready", data: { items: [...r.data.items, ...prev.data.items], nextCursor: r.data.nextCursor } }
        : prev,
    );
  };

  const onSend = async (p: MessageSendPayload) => {
    const body = {
      body: p.body,
      ...(p.attachmentUploadIds.length ? { attachmentUploadIds: p.attachmentUploadIds } : {}),
    };
    // One Idempotency-Key per distinct payload, so a retry after a network error never posts twice.
    const fp = JSON.stringify(body);
    if (sendKey.current?.fp !== fp) sendKey.current = { fp, key: crypto.randomUUID() };
    const r = await send(quotationId, body, sendKey.current.key);
    if (!r.ok) throw new Error(describe(r, "We couldn't send the message. Try again."));
    sendKey.current = null;
    // A D-09 hold (B-70) accepts the message but keeps it out of the thread until staff release it: BQT-08 / SQT-13
    // do not list it. Re-read the newest page and say so when the message is not in it.
    const fresh = await list(quotationId, null);
    if (fresh.ok) {
      const listed = fresh.data.items.some((m) => m.id === r.data.message.id);
      setHeld(!listed);
      setThread((prev) => ({
        state: "ready",
        data: {
          items: prev.state === "ready" ? mergeNewest(prev.data.items, fresh.data.items) : fresh.data.items,
          nextCursor: prev.state === "ready" ? prev.data.nextCursor : fresh.data.nextCursor,
        },
      }));
    }
  };

  const messages = thread.state === "ready" ? thread.data.items.map(toThread) : [];
  return (
    <Card as="section" aria-labelledby={`qthread-${quotationId}`} className="flex min-w-0 flex-col gap-4" data-testid="quotation-messages">
      <div className="flex flex-col gap-1">
        <H id={`qthread-${quotationId}`} className={headingLevel === 2 ? "t-h2 text-ink" : "t-h3 text-ink"}>
          Messages
        </H>
        <p className="t-small text-ink-muted">
          Messages about quotation {quotationId}. Keep payment and contact details on Tenzen.
        </p>
      </div>
      {header}
      <MessageThread
        key={quotationId}
        label={`Messages with ${counterpartyName} about ${quotationId}`}
        messages={messages}
        counterpartyName={counterpartyName}
        loading={thread.state === "loading"}
        hasOlder={thread.state === "ready" && !!thread.data.nextCursor}
        onLoadOlder={() => void loadOlder()}
        loadingOlder={olderBusy}
        error={thread.state === "error" ? describe(thread.failure, "We couldn't load the messages.") : null}
        {...(thread.state === "error" && thread.failure.requestId ? { errorRef: thread.failure.requestId } : {})}
        onRetry={() => {
          setThread({ state: "loading" });
          fetchThread();
        }}
        emptyTitle="No messages yet"
        emptyDescription="Ask a question about this quotation. Both sides see the conversation."
        maxHeight="28rem"
      />
      {held ? (
        <div data-testid="quotation-message-held">
          <InlineAlert tone="info" title="Your message is waiting for review">
            Tenzen checks some messages before they are delivered. It appears here once it is released.
          </InlineAlert>
        </div>
      ) : null}
      <div data-testid="quotation-composer">
        <MessageComposer
          recipientName={counterpartyName}
          onSend={onSend}
          onUpload={async (file, ctx) => ({ id: await upload(file, ctx) })}
          fileRules={fileRules}
          maxAttachments={5}
          {...(disabledReason ? { disabledReason } : {})}
        />
      </div>
    </Card>
  );
}

/** The newest page merged into what is shown: known ids keep their place, new ones are appended in order. */
function mergeNewest(shown: readonly QuotationThreadMessage[], newest: readonly QuotationThreadMessage[]) {
  const ids = new Set(shown.map((m) => m.id));
  return [...shown, ...newest.filter((m) => !ids.has(m.id))];
}
