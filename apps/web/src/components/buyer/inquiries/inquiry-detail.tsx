"use client";
import { FileText, MoreHorizontal, Paperclip } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatDate, QUOTATION_OPEN } from "@tenzen/shared";
import {
  Button,
  Card,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  IconButton,
  InlineAlert,
  InquiryStatusBadge,
  LoadingRegion,
  MessageComposer,
  MessageThread,
  Money,
  QuotationStatusBadge,
  ReasonDialog,
  RecordId,
  SkeletonDetailPage,
  SkeletonThread,
  ValidityChip,
  VerificationBadge,
  type MessageSendPayload,
} from "@tenzen/ui";
import Link from "@/components/link";
import { OrderRef } from "@/components/buyer/orders/order-ref";
import { RequestOrderButton } from "@/components/buyer/orders/request-order-button";
import type { ActionViewer } from "@/components/inquiry/viewer";
import { useRecordArrival } from "@/lib/record-arrival";
import { INQUIRY_FILE_RULES } from "@/components/inquiry/inquiry-modal";
import { LoadFailure } from "@/components/supplier/states";
import {
  getQuotation,
  type BuyerQuotation,
  type QuotationAcceptResult,
} from "@/components/buyer/rfqs/api";
import { orderText } from "@/components/buyer/rfqs/labels";
import { QuotationDialogs, type QuotationDialog } from "@/components/buyer/rfqs/quotation-actions";
import { QuotationDrawer } from "@/components/buyer/rfqs/quotation-drawer";
import {
  closeInquiry,
  convertInquiryToRfq,
  getInquiry,
  listInquiryMessages,
  markInquiryRead,
  requestInquiryQuotation,
  sendInquiryMessage,
  uploadInquiryFile,
  type ApiFailure,
  type BuyerInquiry,
  type InquiryMessage,
  type InquiryQuotationCard,
} from "./api";
import { ConvertToRfqDialog, ReportInquiryDialog } from "./inquiry-dialogs";
import { describeInquiryFailure, productPath, supplierPath } from "./labels";

type Load<T> =
  { state: "loading" } | { state: "error"; failure: ApiFailure } | { state: "ready"; data: T };
type Notice = { tone: "success" | "warning"; title: string; body?: string } | null;
type Thread = { items: InquiryMessage[]; nextCursor: string | null };

// Display only (validity chip); every action comes from the server's `actions`.
const OPEN_QUOTE: readonly string[] = QUOTATION_OPEN;

const qtyText = (n: number | null, unit: string | null) =>
  n === null ? null : `${n.toLocaleString("en-US")}${unit ? ` ${unit}` : ""}`;

/** Newest first-page messages merged with older pages already loaded (no duplicates, oldest first). */
function mergeThread(prev: Thread | null, page: Thread): Thread {
  if (!prev) return page;
  const ids = new Set(page.items.map((m) => m.id));
  const firstNew = page.items[0]?.createdAt ?? "";
  const older = prev.items.filter((m) => !ids.has(m.id) && m.createdAt < firstNew);
  return {
    items: [...older, ...page.items],
    nextCursor: older.length ? prev.nextCursor : page.nextCursor,
  };
}

/**
 * WF-019 `/buyer/inquiries/:id` thread and context panel (INQ-03..10; spec 04 §8): header with the supplier, status and
 * actions (Request Quotation, Convert to RFQ, Close Inquiry, Report: each only when the server's `actions` say so),
 * quotation cards (BQT-02 for the card's own actions: Request Changes / Accept Quotation through T3-23's dialogs, one
 * Idempotency-Key per accept attempt; the order is plain text "ORD-… · Pending Supplier Acceptance", CTO D2), the
 * DS MessageThread (never internal notes: INQ-04 filters them, BR-INQ-09) with the read state, the DS MessageComposer
 * with `inquiry_attachment` uploads (one Idempotency-Key per message attempt, so a retried send never posts twice,
 * BR-INQ-15), and the context panel (product, supplier, quantity and requirements, attachments). Opening the thread
 * marks the supplier's messages read (INQ-06). "Request order" (D-01, ORD-01) shows for a public product.
 */
export function InquiryDetail({
  inquiryId,
  readOnly,
  workspaceKey,
  onInboxChange,
  orderViewer = null,
  acceptShipTo = false,
}: {
  inquiryId: string;
  /** FF_ACCEPT_SHIP_TO (B-69): the accept modal shows the ship-to snapshot. */
  acceptShipTo?: boolean;
  /** Support "view as" (impersonation): every write is refused, so no action is offered. */
  readOnly: boolean;
  workspaceKey: string | null;
  /**
   * D-01 "Request order" (ORD-01, CTO D6) for the inquiry's product: who may use it; null hides the button.
   */
  orderViewer?: ActionViewer | null;
  /** The inbox pane refetches (unread counts, last message, status). */
  onInboxChange?: () => void;
}) {
  const router = useRouter();
  const [inq, setInq] = useState<Load<BuyerInquiry>>({ state: "loading" });
  const [thread, setThread] = useState<Load<Thread>>({ state: "loading" });
  const [olderBusy, setOlderBusy] = useState(false);
  const [quotes, setQuotes] = useState<Record<string, BuyerQuotation>>({});
  const [notice, setNotice] = useState<Notice>(null);
  const [dialog, setDialog] = useState<"close" | "convert" | "report" | null>(null);
  const [qDialog, setQDialog] = useState<QuotationDialog>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState<"request" | null>(null);
  /** Unread supplier messages when the thread was opened: the "New messages" divider (fixed for this visit). */
  const [unreadAtOpen, setUnreadAtOpen] = useState(0);
  const noticeRef = useRef<HTMLDivElement>(null);
  const seq = useRef(0);
  const marked = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const opened = useRef(false);
  const sendKey = useRef<{ fp: string; key: string } | null>(null);
  const requestKey = useRef<string | null>(null);
  const convertKey = useRef<string | null>(null);

  /** Loads the inquiry, the newest messages and each quotation card's BQT-02 view; a newer load wins (`seq`). */
  const fetchAll = useCallback(async () => {
    const n = ++seq.current;
    const [r, m] = await Promise.all([getInquiry(inquiryId), listInquiryMessages(inquiryId)]);
    if (n !== seq.current) return;
    // The "New messages" divider is fixed at the unread count when the thread was opened (before INQ-06).
    if (r.ok && !opened.current) {
      opened.current = true;
      setUnreadAtOpen(r.data.unreadCount);
    }
    setInq(r.ok ? { state: "ready", data: r.data } : { state: "error", failure: r });
    setThread((prev) =>
      m.ok
        ? { state: "ready", data: mergeThread(prev.state === "ready" ? prev.data : null, m.data) }
        : { state: "error", failure: m },
    );
    setVersion((v) => v + 1);
    if (!r.ok) return;
    const views = await Promise.all(r.data.quotations.map((q) => getQuotation(q.id)));
    if (n !== seq.current) return;
    const next: Record<string, BuyerQuotation> = {};
    for (const v of views) if (v.ok) next[v.data.id] = v.data;
    setQuotes(next);
  }, [inquiryId]);

  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

  // INQ-06 once per visit, after the first load, when the supplier wrote something unread. Impersonation is refused
  // by the API (403), so it is not attempted.
  useEffect(() => {
    if (inq.state !== "ready" || marked.current) return;
    marked.current = true;
    if (readOnly || inq.data.unreadCount === 0) return;
    void markInquiryRead(inquiryId).then((r) => {
      if (r.ok && r.data.markedCount > 0) onInboxChange?.();
    });
  }, [inq, inquiryId, readOnly, onInboxChange]);

  // A11Y-03: the tab title names the record; focus moves to its heading when navigation left it on <body>.
  const recordTitle =
    inq.state === "ready"
      ? [inq.data.id, inq.data.product?.name ?? inq.data.supplier.name, "Inquiry"]
          .filter(Boolean)
          .join(" · ")
      : null;
  useRecordArrival(headingRef, recordTitle, '[data-testid="inquiry-inbox"]');

  const reload = () => {
    void fetchAll();
    onInboxChange?.();
  };
  const announce = (n: NonNullable<Notice>) => {
    setNotice(n);
    requestAnimationFrame(() => noticeRef.current?.focus());
  };
  const fail = (
    title: string,
    f: ApiFailure,
    action: Parameters<typeof describeInquiryFailure>[1],
  ) => {
    announce({ tone: "warning", title, body: describeInquiryFailure(f, action) });
    if (f.status === 409) reload();
  };

  if (inq.state === "loading") {
    return (
      <LoadingRegion label="Loading the inquiry">
        <SkeletonDetailPage />
      </LoadingRegion>
    );
  }
  if (inq.state === "error") {
    if (inq.failure.status === 404) {
      return (
        <div data-testid="inquiry-not-found">
          <EmptyState
            headingLevel={1}
            title="Inquiry not found"
            description="This inquiry doesn't exist or belongs to another company."
            action={
              <Button asChild variant="secondary">
                <Link href="/buyer/inquiries">Go to Inquiries</Link>
              </Button>
            }
          />
        </div>
      );
    }
    return (
      <LoadFailure
        failure={inq.failure}
        onRetry={() => {
          setInq({ state: "loading" });
          void fetchAll();
        }}
        resource="this inquiry"
        next={`/buyer/inquiries/${inquiryId}`}
        exit={{ href: "/buyer/inquiries", label: "Go to Inquiries" }}
      />
    );
  }

  const r = inq.data;
  const act = readOnly ? null : r.actions;
  const product = r.product;
  const pPath = product?.public ? productPath(product) : null;

  const send = async (p: MessageSendPayload) => {
    const body = { body: p.body, attachmentUploadIds: p.attachmentUploadIds };
    const fp = JSON.stringify(body);
    if (sendKey.current?.fp !== fp) sendKey.current = { fp, key: crypto.randomUUID() };
    const res = await sendInquiryMessage(inquiryId, body, sendKey.current.key);
    if (!res.ok) {
      if (res.status === 409) reload();
      throw new Error(describeInquiryFailure(res, "message"));
    }
    sendKey.current = null;
    setThread((prev) =>
      prev.state === "ready"
        ? {
            state: "ready",
            data: {
              ...prev.data,
              items: prev.data.items.some((m) => m.id === res.data.message.id)
                ? prev.data.items
                : [...prev.data.items, res.data.message],
            },
          }
        : prev,
    );
    // Quiet refresh: status, the context panel's attachments and the quotation cards follow the new message.
    if (res.data.inquiry.status !== r.status || p.attachmentUploadIds.length) void fetchAll();
    onInboxChange?.();
  };

  const loadOlder = async () => {
    if (thread.state !== "ready" || !thread.data.nextCursor) return;
    setOlderBusy(true);
    const res = await listInquiryMessages(inquiryId, thread.data.nextCursor);
    setOlderBusy(false);
    if (!res.ok) {
      announce({
        tone: "warning",
        title: "We couldn't load earlier messages",
        body: describeInquiryFailure(res, "message"),
      });
      return;
    }
    setThread((prev) =>
      prev.state === "ready"
        ? {
            state: "ready",
            data: {
              items: [
                ...res.data.items.filter((m) => !prev.data.items.some((x) => x.id === m.id)),
                ...prev.data.items,
              ],
              nextCursor: res.data.nextCursor,
            },
          }
        : prev,
    );
  };

  const requestQuote = async () => {
    requestKey.current ??= crypto.randomUUID();
    setBusy("request");
    const res = await requestInquiryQuotation(inquiryId, requestKey.current);
    setBusy(null);
    if (!res.ok) {
      if (res.status !== 0 && res.status < 500) requestKey.current = null;
      fail("We couldn't request a quotation", res, "request_quotation");
      return;
    }
    requestKey.current = null;
    setInq({ state: "ready", data: res.data });
    announce({
      tone: "success",
      title: `Quotation requested from ${r.supplier.name}`,
      body: "They'll be notified and can send a quotation in this inquiry.",
    });
    onInboxChange?.();
  };

  const convert = async (): Promise<string | null> => {
    convertKey.current ??= crypto.randomUUID();
    const res = await convertInquiryToRfq(inquiryId, convertKey.current);
    if (!res.ok) {
      if (res.status !== 0 && res.status < 500) convertKey.current = null;
      if (res.status === 409) reload();
      return describeInquiryFailure(res, "convert_to_rfq");
    }
    router.push(`/buyer/rfqs/new?draft=${encodeURIComponent(res.data.rfq.id)}`);
    return null;
  };

  const quotationDone = (message: string, accept?: QuotationAcceptResult) => {
    setViewing(null);
    announce(
      accept
        ? {
            tone: "success",
            title: message,
            body: `Order ${orderText(accept.order)}. The supplier is asked to accept it by ${formatDate(accept.order.acceptanceDeadline)}.`,
          }
        : { tone: "success", title: message },
    );
    reload();
  };

  // "Request order" needs a product that is still public (ORD-01 refuses others, BR-DISC-05) and an open inquiry.
  const orderable =
    !readOnly && orderViewer && product?.public && r.status !== "closed" ? product : null;
  const headerActions =
    orderable || (act && (act.requestQuotation || act.convertToRfq || act.close || act.report)) ? (
      <div className="flex flex-wrap items-center gap-2" data-testid="inquiry-actions">
        {orderable && orderViewer ? (
          <RequestOrderButton
            target={{
              supplierId: r.supplier.id,
              productId: orderable.id,
              quantity: r.quantity ?? null,
            }}
            viewer={orderViewer}
            testId="inquiry-request-order"
          />
        ) : null}
        {act?.requestQuotation ? (
          <Button
            variant="secondary"
            loading={busy === "request"}
            onClick={() => void requestQuote()}
            data-testid="inquiry-request-quotation"
          >
            Request Quotation
          </Button>
        ) : null}
        {act?.convertToRfq ? (
          <Button
            variant="outline"
            onClick={() => setDialog("convert")}
            data-testid="inquiry-convert"
          >
            Convert to RFQ
          </Button>
        ) : null}
        {act && (act.close || act.report) ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton
                variant="outline"
                label={`More actions for ${r.id}`}
                icon={<MoreHorizontal aria-hidden="true" size={18} />}
                data-testid="inquiry-more"
              />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {act.close ? (
                <DropdownMenuItem onSelect={() => setDialog("close")}>
                  Close Inquiry
                </DropdownMenuItem>
              ) : null}
              {act.report ? (
                <DropdownMenuItem onSelect={() => setDialog("report")}>Report</DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
    ) : null;

  const composerBlocked = readOnly
    ? "You're viewing this account as support. Changes are turned off."
    : r.actions.message
      ? undefined
      : r.status === "closed"
        ? "This inquiry is closed. Start a new inquiry to continue the conversation."
        : "Your role can read this inquiry but not reply. Ask your company Owner for access.";

  return (
    <div className="flex min-w-0 flex-col gap-6" data-testid="inquiry-detail">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h1
              ref={headingRef}
              tabIndex={-1}
              className="t-h1 min-w-0 text-ink outline-none [overflow-wrap:anywhere]"
            >
              {r.supplier.name}
            </h1>
            <VerificationBadge level={r.supplier.verificationLevel} />
          </div>
          <p className="flex flex-wrap items-center gap-2">
            <RecordId id={r.id} />
            <span data-testid="inquiry-status">
              <InquiryStatusBadge status={r.status} />
            </span>
            {r.quoteRequested ? (
              <span className="t-small text-ink-muted" data-testid="inquiry-quote-requested">
                Quotation requested
              </span>
            ) : null}
          </p>
          {product ? (
            <p className="t-body text-ink-muted [overflow-wrap:anywhere]">About {product.name}</p>
          ) : null}
          {r.order ? (
            <p className="t-body-strong text-ink" data-testid="inquiry-order">
              <OrderRef order={r.order} testId="inquiry-order" />
            </p>
          ) : null}
          {r.rfq ? (
            <p className="t-body text-ink" data-testid="inquiry-rfq">
              Converted to{" "}
              <Link
                href={
                  r.rfq.status === "draft"
                    ? `/buyer/rfqs/new?draft=${encodeURIComponent(r.rfq.id)}`
                    : `/buyer/rfqs/${encodeURIComponent(r.rfq.id)}`
                }
                className="rounded-sm font-semibold underline underline-offset-2 hover:text-brand-orange-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
              >
                {r.rfq.id}
              </Link>
            </p>
          ) : null}
        </div>
        {headerActions}
      </header>

      <div
        ref={noticeRef}
        tabIndex={-1}
        className="outline-none"
        aria-live="polite"
        data-testid="inquiry-notice"
      >
        {notice ? (
          <InlineAlert tone={notice.tone} title={notice.title} onDismiss={() => setNotice(null)}>
            {notice.body}
          </InlineAlert>
        ) : null}
      </div>

      <div className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,1fr)_17rem]">
        <div className="flex min-w-0 flex-col gap-6">
          {r.quotations.length ? (
            <section
              aria-labelledby="inq-quotes-h"
              className="flex flex-col gap-3"
              data-testid="inquiry-quotations"
            >
              <h2 id="inq-quotes-h" className="t-h3 text-ink">
                Quotations ({r.quotations.length})
              </h2>
              <ul className="flex flex-col gap-3">
                {r.quotations.map((q) => (
                  <QuotationCard
                    key={q.id}
                    card={q}
                    view={quotes[q.id] ?? null}
                    readOnly={readOnly}
                    supplierName={r.supplier.name}
                    onView={() => setViewing(q.id)}
                    onOpen={(kind) =>
                      setQDialog({
                        kind,
                        q: { id: q.id, supplierName: r.supplier.name, total: q.total },
                      })
                    }
                  />
                ))}
              </ul>
            </section>
          ) : null}

          <section aria-labelledby="inq-thread-h" className="flex min-w-0 flex-col gap-4">
            <h2 id="inq-thread-h" className="sr-only">
              Messages
            </h2>
            {thread.state === "loading" ? (
              <LoadingRegion label="Loading messages">
                <SkeletonThread />
              </LoadingRegion>
            ) : (
              <MessageThread
                key={inquiryId}
                label={`Conversation with ${r.supplier.name}`}
                messages={thread.state === "ready" ? thread.data.items : []}
                unreadCount={unreadAtOpen}
                counterpartyName={r.supplier.name}
                hasOlder={thread.state === "ready" && !!thread.data.nextCursor}
                onLoadOlder={() => void loadOlder()}
                loadingOlder={olderBusy}
                error={
                  thread.state === "error"
                    ? describeInquiryFailure(thread.failure, "message")
                    : null
                }
                {...(thread.state === "error" && thread.failure.requestId
                  ? { errorRef: thread.failure.requestId }
                  : {})}
                onRetry={() => {
                  setThread({ state: "loading" });
                  void fetchAll();
                }}
                maxHeight="36rem"
              />
            )}
            <div data-testid="inquiry-composer">
              <MessageComposer
                recipientName={r.supplier.name}
                onSend={send}
                onUpload={async (file, ctx) => ({
                  id: await uploadInquiryFile(file, ctx, workspaceKey),
                })}
                fileRules={INQUIRY_FILE_RULES}
                {...(composerBlocked ? { disabledReason: composerBlocked } : {})}
              />
            </div>
          </section>
        </div>

        <aside
          aria-label="Inquiry details"
          className="flex min-w-0 flex-col gap-4"
          data-testid="inquiry-context"
        >
          <Card className="flex flex-col gap-3">
            <h2 className="t-h3 text-ink">Product</h2>
            {product ? (
              <div className="flex min-w-0 items-start gap-3">
                {product.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- authorised UPL-05 / public file URL
                  <img
                    src={product.imageUrl}
                    alt=""
                    width={56}
                    height={56}
                    className="size-14 shrink-0 rounded-md border border-line object-cover"
                  />
                ) : null}
                <div className="flex min-w-0 flex-col gap-1">
                  <p className="t-body-strong text-ink [overflow-wrap:anywhere]">{product.name}</p>
                  <RecordId id={product.id} />
                  {pPath ? (
                    <Link
                      href={pPath}
                      className="t-small self-start rounded-sm max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center text-ink underline underline-offset-2 hover:text-brand-orange-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
                    >
                      View Product
                    </Link>
                  ) : null}
                </div>
              </div>
            ) : (
              <p className="t-body text-ink-muted">General inquiry, no product selected.</p>
            )}
          </Card>
          <Card className="flex flex-col gap-2">
            <h2 className="t-h3 text-ink">Supplier</h2>
            <p className="t-body-strong text-ink [overflow-wrap:anywhere]">{r.supplier.name}</p>
            <VerificationBadge level={r.supplier.verificationLevel} />
            <Link
              href={supplierPath(r.supplier)}
              className="t-small self-start rounded-sm max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center text-ink underline underline-offset-2 hover:text-brand-orange-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
            >
              View Supplier
            </Link>
          </Card>
          <Card className="flex flex-col gap-2">
            <h2 className="t-h3 text-ink">Quantity &amp; requirements</h2>
            <p className="t-body text-ink" data-testid="inquiry-quantity">
              {qtyText(r.quantity, r.unit) ?? <span className="text-ink-muted">Not given</span>}
            </p>
            {r.requirements ? (
              <p className="t-body text-ink whitespace-pre-line [overflow-wrap:anywhere]">
                {r.requirements}
              </p>
            ) : null}
          </Card>
          <Card className="flex flex-col gap-2">
            <h2 className="t-h3 text-ink">Attachments</h2>
            {r.attachments.length ? (
              <ul className="flex flex-col gap-1.5" data-testid="inquiry-attachments">
                {r.attachments.map((f) => (
                  <li key={f.uploadId} className="min-w-0">
                    <a
                      href={f.contentUrl}
                      download={f.fileName}
                      className="t-body inline-flex max-w-full items-center gap-1.5 rounded-sm text-ink underline underline-offset-2 hover:text-brand-orange-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
                    >
                      <FileText aria-hidden="true" size={14} className="shrink-0" />
                      <span className="min-w-0 truncate">{f.fileName}</span>
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="t-body inline-flex items-center gap-1.5 text-ink-muted">
                <Paperclip aria-hidden="true" size={14} />
                No files yet
              </p>
            )}
          </Card>
        </aside>
      </div>

      {act ? (
        <>
          <ReasonDialog
            open={dialog === "close"}
            onOpenChange={(o) => !o && setDialog(null)}
            action="close"
            entity="inquiry"
            recordId={r.id}
            objectName={r.supplier.name}
            onConfirm={async () => {
              const res = await closeInquiry(inquiryId);
              if (!res.ok) {
                if (res.status === 409) reload();
                throw new Error(describeInquiryFailure(res, "close"));
              }
              setInq({ state: "ready", data: res.data });
              announce({ tone: "success", title: `Inquiry ${r.id} closed` });
              onInboxChange?.();
            }}
          />
          {dialog === "convert" ? (
            <ConvertToRfqDialog
              inquiryId={r.id}
              open
              onClose={() => setDialog(null)}
              onConfirm={convert}
            />
          ) : null}
          {dialog === "report" ? (
            <ReportInquiryDialog
              inquiryId={r.id}
              supplierName={r.supplier.name}
              open
              onClose={() => setDialog(null)}
              onConflict={() => undefined}
              onDone={() => {
                setDialog(null);
                announce({
                  tone: "success",
                  title: `Inquiry ${r.id} reported`,
                  body: "Tenzen staff will review it. The supplier isn't notified.",
                });
              }}
            />
          ) : null}
        </>
      ) : null}
      <QuotationDialogs
        dialog={qDialog}
        onClose={() => setQDialog(null)}
        reasonCodes={false}
        acceptConsequence="An order is created for the supplier to accept. This can't be undone."
        // An inquiry quotation has no RFQ destination: the default ship-to address, else to be agreed (BR-ORD-32).
        shipTo={acceptShipTo ? { rfqDestination: null } : null}
        revisionConsequence="The supplier is notified and can send a revised quotation."
        onDone={quotationDone}
        onConflict={reload}
      />
      <QuotationDrawer
        key={viewing ?? "none"}
        quotationId={viewing}
        reloadKey={version}
        readOnly
        onClose={() => setViewing(null)}
        onShortlist={() => undefined}
        onOpenDialog={() => undefined}
      />
    </div>
  );
}

/**
 * One quotation sent on the inquiry (spec 04 §8 "quotation card": Accept / Request changes). The card shows the
 * INQ-03 summary; its buttons come from the quotation's own BQT-02 `actions` (requestRevision, accept). View opens the
 * T3-23 drawer read-only (terms, versions and diff).
 */
function QuotationCard({
  card,
  view,
  readOnly,
  supplierName,
  onView,
  onOpen,
}: {
  card: InquiryQuotationCard;
  view: BuyerQuotation | null;
  readOnly: boolean;
  supplierName: string;
  onView: () => void;
  onOpen: (kind: "revision" | "accept") => void;
}) {
  const a = view && !readOnly ? view.actions : null;
  return (
    <li>
      <Card className="flex flex-col gap-3" data-testid={`quotation-card-${card.id}`}>
        <div className="flex flex-wrap items-center gap-2">
          <RecordId id={card.id} />
          <span data-testid="quotation-status">
            <QuotationStatusBadge status={card.status} />
          </span>
          {card.version > 1 ? (
            <span className="t-small text-ink-muted">Version {card.version}</span>
          ) : null}
          {card.validUntil && OPEN_QUOTE.includes(card.status) ? (
            <ValidityChip until={card.validUntil} />
          ) : null}
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          {card.unitPrice ? (
            <>
              <dt className="t-small text-ink-muted">Unit price</dt>
              <dd className="t-body text-ink">
                <Money
                  amountMinor={card.unitPrice.amountMinor}
                  currency={card.unitPrice.currency}
                />
              </dd>
            </>
          ) : null}
          <dt className="t-small text-ink-muted">Total</dt>
          <dd className="t-body-strong text-ink">
            <Money amountMinor={card.total.amountMinor} currency={card.total.currency} />
          </dd>
          {view?.leadTimeDays ? (
            <>
              <dt className="t-small text-ink-muted">Lead time</dt>
              <dd className="t-body text-ink">
                {view.leadTimeDays} {view.leadTimeDays === 1 ? "day" : "days"}
              </dd>
            </>
          ) : null}
        </dl>
        {card.order ? (
          <p className="t-body-strong text-ink" data-testid="quotation-order">
            <OrderRef order={card.order} testId="quotation-order" />
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2" data-testid={`quotation-actions-${card.id}`}>
          <Button
            variant="ghost"
            onClick={onView}
            aria-label={`View quotation ${card.id} from ${supplierName}`}
          >
            View
          </Button>
          {a?.requestRevision ? (
            <Button variant="outline" onClick={() => onOpen("revision")}>
              Request Changes
            </Button>
          ) : null}
          {a?.accept ? (
            <Button variant="primary" onClick={() => onOpen("accept")}>
              Accept Quotation
            </Button>
          ) : null}
        </div>
      </Card>
    </li>
  );
}
