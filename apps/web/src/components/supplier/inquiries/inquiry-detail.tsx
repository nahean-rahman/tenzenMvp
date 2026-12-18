"use client";
import { BadgeCheck, Clock, FileText, PackagePlus, Send, UserRound } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { QUOTATION_OPEN } from "@tenzen/shared";
import {
  Badge,
  Button,
  Card,
  DateText,
  EmptyState,
  FormField,
  InlineAlert,
  InquiryStatusBadge,
  LoadingRegion,
  MessageComposer,
  MessageThread,
  Money,
  QuotationStatusBadge,
  ReasonDialog,
  RecordId,
  Select,
  SkeletonDetailPage,
  ValidityChip,
  replyDueState,
  type MessageSendPayload,
  tapTarget,
} from "@tenzen/ui";
import Link from "@/components/link";
import { useRecordArrival } from "@/lib/record-arrival";
import { INQUIRY_FILE_RULES } from "@/components/inquiry/inquiry-modal";
import { LoadFailure } from "@/components/supplier/states";
import {
  assignInquiry,
  closeInquiry,
  getInquiry,
  listMessages,
  markRead,
  postMessage,
  uploadInquiryFile,
  type ApiFailure,
  type InquiryMessage,
  type SupplierInquiry,
  type TradeAttachment,
} from "./api";
import { ConvertOrderDrawer } from "./convert-order-drawer";
import {
  LIST_PATH,
  businessTypeLabel,
  countryLabel,
  describeInquiryFailure,
  productPath,
  qtyText,
  quotationHref,
  sendQuotationHref,
} from "./labels";
import { SavedRepliesPanel } from "./saved-replies";

type Load<T> =
  { state: "loading" } | { state: "error"; failure: ApiFailure } | { state: "ready"; data: T };
type Notice = { tone: "success" | "warning"; title: string; body?: string } | null;
type Thread = { items: InquiryMessage[]; nextCursor: string | null };

// Display only (validity chip); every action comes from the server's `actions`.
const OPEN_QUOTE: readonly string[] = QUOTATION_OPEN;
const UNASSIGNED = "unassigned";

const linkClass =
  "rounded-sm font-semibold text-ink underline underline-offset-2 hover:text-brand-orange-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent";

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

function Section({
  title,
  children,
  testId,
}: {
  title: string;
  children: ReactNode;
  testId: string;
}) {
  return (
    <Card
      as="section"
      aria-label={title}
      className="flex min-w-0 flex-col gap-3"
      data-testid={testId}
    >
      <h2 className="t-h4 text-ink">{title}</h2>
      {children}
    </Card>
  );
}

function Fact({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="t-small text-ink-muted">{term}</dt>
      <dd className="t-body text-ink [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

function AttachmentList({ files }: { files: readonly TradeAttachment[] }) {
  return (
    <ul className="flex flex-col gap-1.5" aria-label="Inquiry attachments">
      {files.map((a) => (
        <li key={a.uploadId} className="flex min-w-0 items-center gap-2">
          <FileText aria-hidden="true" size={16} className="shrink-0 text-ink-muted" />
          <a href={a.contentUrl} download={a.fileName} className={`t-body min-w-0 ${linkClass}`}>
            <span className="[overflow-wrap:anywhere]">{a.fileName}</span>
            <span className="sr-only"> (download)</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/**
 * WF-045 `/supplier/inquiries/:id` (SINQ-02..07; spec 05 §7): header with the buyer, status, the 24 h reply sentence
 * (BR-INQ-11; the response rate only when the server returns one, FF_SUPPLIER_METRICS) and the actions the server's
 * `actions` allow: Send Quotation (→ the T3-28 composer prefilled from the inquiry) and Close Inquiry (ReasonDialog,
 * no reason in the SINQ-07 contract, BR-GEN-14). The DS MessageThread shows the buyer, the team's replies and the
 * team's internal notes (dashed yellow, "Internal note — only your team can see this", BR-INQ-09); the DS
 * MessageComposer switches between Reply and Internal Note (`allowInternal`) and attaches the caller's own
 * `inquiry_attachment` uploads, with one Idempotency-Key per send attempt. The context panel holds the assignee
 * (SINQ-06, same-company members, BR-INQ-10), the buyer (business card only when the buyer shared it, "Email
 * verified"), the request (product, quantity, requirements, attachments) and this company's quotations with links.
 * Opening the thread marks the buyer's messages read (SINQ-05). With FF_SAVED_REPLIES on (B-73) the Saved Replies
 * panel (SINQ-09…12) inserts a reply into the composer and lets the team manage them. Convert to order (SINQ-08, D7, T4-32) opens the WF-121 drawer when the server's `actions.convertToOrder` allows
 * it (unconditional since the M4 orders release switch was removed, T5-00, M5 D1); success links to the Draft order
 * (WF-050).
 */
export function InquiryDetail({
  inquiryId,
  readOnly,
  canWrite,
  canViewQuotations,
  workspaceKey,
  members,
  meId,
  onInboxChange,
  savedReplies = false,
}: {
  inquiryId: string;
  /** FF_SAVED_REPLIES (B-73): the Saved Replies panel, for members who may reply (not in view-as sessions). */
  savedReplies?: boolean;
  /** Support "view as" (impersonation): every write is refused, so no action is offered. */
  readOnly: boolean;
  /** The caller holds supplier.inquiries.write (for the wording when the composer is off). */
  canWrite: boolean;
  /**
   * The caller holds supplier.quotations.view: quotation IDs link to WF-048, else plain text (Logistics, no button
   * that leads to a denial). Send Quotation follows the server's `actions.sendQuotation` (supplier.quotations.write).
   */
  canViewQuotations: boolean;
  workspaceKey: string | null;
  members: readonly { id: string; name: string }[];
  meId: string;
  onInboxChange?: () => void;
}) {
  const [inq, setInq] = useState<Load<SupplierInquiry>>({ state: "loading" });
  const [thread, setThread] = useState<Load<Thread>>({ state: "loading" });
  const [olderBusy, setOlderBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [insert, setInsert] = useState<{ text: string; key: number } | null>(null);
  const [closing, setClosing] = useState(false);
  const [converting, setConverting] = useState(false);
  const [convertKey, setConvertKey] = useState(0);
  const [converted, setConverted] = useState<string | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [unreadAtOpen, setUnreadAtOpen] = useState(0);
  const [threadVersion, setThreadVersion] = useState(0);
  const noticeRef = useRef<HTMLDivElement>(null);
  const seq = useRef(0);
  const marked = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const opened = useRef(false);
  const sendKey = useRef<{ fp: string; key: string } | null>(null);
  const [now] = useState(() => Date.now());

  /** Loads the inquiry and the newest messages; a newer load wins (`seq`). */
  const fetchAll = useCallback(async () => {
    const n = ++seq.current;
    const [r, m] = await Promise.all([getInquiry(inquiryId), listMessages(inquiryId)]);
    if (n !== seq.current) return;
    // The "New messages" divider is fixed at the unread count when the thread was opened (before SINQ-05).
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
    setThreadVersion((v) => v + 1);
  }, [inquiryId]);

  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

  // SINQ-05 once per visit, after the first load, when the buyer wrote something unread. Impersonation is refused by
  // the API (403), so it is not attempted.
  useEffect(() => {
    if (inq.state !== "ready" || marked.current) return;
    marked.current = true;
    if (readOnly || inq.data.unreadCount === 0) return;
    void markRead(inquiryId).then((r) => {
      if (r.ok && r.data.markedCount > 0) onInboxChange?.();
    });
  }, [inq, inquiryId, readOnly, onInboxChange]);

  // A11Y-03: the tab title names the record; focus moves to its heading when navigation left it on <body>.
  const recordTitle =
    inq.state === "ready"
      ? [inq.data.id, inq.data.product?.name ?? inq.data.buyerInfo.companyName, "Inquiry"]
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

  if (inq.state === "loading") {
    return (
      <LoadingRegion label="Loading the inquiry">
        <SkeletonDetailPage />
      </LoadingRegion>
    );
  }
  if (inq.state === "error") {
    // 404: another company's or a missing inquiry; 422: not an inquiry id at all.
    if (inq.failure.status === 404 || inq.failure.status === 422) {
      return (
        <div data-testid="inquiry-not-found">
          <EmptyState
            headingLevel={1}
            title="Inquiry not found"
            description="This inquiry doesn't exist or belongs to another company."
            action={
              <Button asChild variant="secondary">
                <Link href={LIST_PATH}>Go to Inquiries</Link>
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
        next={`${LIST_PATH}/${encodeURIComponent(inquiryId)}`}
        exit={{ href: LIST_PATH, label: "Go to Inquiries" }}
      />
    );
  }

  const r = inq.data;
  const act = readOnly ? null : r.actions;
  const product = r.product;
  const pPath = product ? productPath(product) : null;
  const due = replyDueState(r.timing, now, r.responseRate ?? null);
  const buyer = r.buyerInfo;
  const buyerCountry = countryLabel(buyer.country);
  const contact = buyer.contact ?? null;

  const send = async (p: MessageSendPayload) => {
    const body = {
      body: p.body,
      attachmentUploadIds: p.attachmentUploadIds,
      internal: p.internal,
    };
    const fp = JSON.stringify(body);
    if (sendKey.current?.fp !== fp) sendKey.current = { fp, key: crypto.randomUUID() };
    const res = await postMessage(inquiryId, body, sendKey.current.key);
    if (!res.ok) {
      if (res.status !== 0 && res.status < 500) sendKey.current = null;
      if (res.status === 409) reload();
      throw new Error(describeInquiryFailure(res, p.internal ? "note" : "reply"));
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
    if (res.data.inquiry.status !== r.status || (!p.internal && !r.timing.firstRepliedAt)) {
      // Status (sent / awaiting_supplier → replied, BR-INQ-03) and the reply window change with the first reply.
      void fetchAll();
    }
    if (!p.internal) onInboxChange?.();
  };

  const loadOlder = async () => {
    if (thread.state !== "ready" || !thread.data.nextCursor) return;
    setOlderBusy(true);
    const res = await listMessages(inquiryId, thread.data.nextCursor);
    setOlderBusy(false);
    if (!res.ok) {
      announce({
        tone: "warning",
        title: "We couldn't load earlier messages",
        body: describeInquiryFailure(res, "load"),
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

  const assign = async (value: string) => {
    const target = value === UNASSIGNED ? null : value;
    if (target === (r.assignedTo?.id ?? null)) return;
    setAssigning(true);
    const res = await assignInquiry(inquiryId, target);
    setAssigning(false);
    if (!res.ok) {
      announce({
        tone: "warning",
        title: "We couldn't change the assignee",
        body: describeInquiryFailure(res, "assign"),
      });
      if (res.status === 409 || res.status === 422) reload();
      return;
    }
    setInq({ state: "ready", data: res.data });
    announce({
      tone: "success",
      title: res.data.assignedTo
        ? `Assigned to ${res.data.assignedTo.id === meId ? "you" : res.data.assignedTo.name}`
        : "The inquiry is unassigned",
    });
    onInboxChange?.();
  };

  const memberOptions = [
    { value: UNASSIGNED, label: "Unassigned" },
    ...members.map((m) => ({ value: m.id, label: m.id === meId ? `${m.name} (you)` : m.name })),
  ];
  if (r.assignedTo && !memberOptions.some((o) => o.value === r.assignedTo!.id))
    memberOptions.push({ value: r.assignedTo.id, label: r.assignedTo.name });

  const composerBlocked = readOnly
    ? "You're viewing this account as support. Changes are turned off."
    : r.actions.reply || r.actions.note
      ? undefined
      : r.status === "closed"
        ? "This inquiry is closed, so replies and internal notes are turned off."
        : !canWrite
          ? "Your role can read this inquiry but not reply. Ask your company Owner for access."
          : "Replies are turned off for this inquiry.";

  const canConvert = !!act?.convertToOrder;
  const headerActions =
    act && (act.sendQuotation || act.close || canConvert) ? (
      <div className="flex flex-wrap items-center gap-2" data-testid="inquiry-actions">
        {act.sendQuotation ? (
          // WF-045 draws the quotation action as `tz-btn-secondary`; the composer's Send Reply is the one orange button
          // of the screen (spec 02 orange budget; UX-6).
          <Button asChild variant="secondary">
            <Link href={sendQuotationHref(r.id)} data-testid="inquiry-send-quotation">
              <Send aria-hidden="true" size={16} />
              Send Quotation
            </Link>
          </Button>
        ) : null}
        {canConvert ? (
          <Button
            variant="secondary"
            onClick={() => {
              setConvertKey((k) => k + 1);
              setConverting(true);
            }}
            data-testid="inquiry-convert-order"
          >
            <PackagePlus aria-hidden="true" size={16} />
            Convert to Order
          </Button>
        ) : null}
        {act.close ? (
          <Button variant="outline" onClick={() => setClosing(true)} data-testid="inquiry-close">
            Close Inquiry
          </Button>
        ) : null}
      </div>
    ) : null;

  return (
    <div className="@container flex min-w-0 flex-col gap-6" data-testid="inquiry-detail">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-2">
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="t-h1 min-w-0 text-ink outline-none [overflow-wrap:anywhere]"
          >
            {buyer.companyName}
          </h1>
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
          {due ? (
            <p
              className="t-body inline-flex items-start gap-2 text-ink"
              data-testid="inquiry-reply-due"
              data-reply-due={due.tone}
            >
              <Clock aria-hidden="true" size={16} className="mt-0.5 shrink-0 text-ink-muted" />
              {due.sentence}
            </p>
          ) : null}
        </div>
        {headerActions}
      </header>

      {notice ? (
        <div ref={noticeRef} tabIndex={-1} className="outline-none" data-testid="inquiry-notice">
          <InlineAlert tone={notice.tone} title={notice.title} onDismiss={() => setNotice(null)}>
            {notice.body}
          </InlineAlert>
        </div>
      ) : null}

      {converted ? (
        <div data-testid="inquiry-converted">
          <InlineAlert
            tone="success"
            title={`Draft order ${converted} created`}
            onDismiss={() => setConverted(null)}
            action={
              <Button asChild variant="secondary" size="sm">
                <Link
                  href={`/supplier/orders/${encodeURIComponent(converted)}`}
                  data-testid="inquiry-converted-link"
                >
                  Open Draft Order
                </Link>
              </Button>
            }
          >
            The buyer is notified and can review, change quantities and place the order.
          </InlineAlert>
        </div>
      ) : null}

      <div className="grid min-w-0 gap-6 @4xl:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <div data-testid="inquiry-thread">
            <MessageThread
              key={threadVersion === 0 ? "loading" : "ready"}
              label={`Conversation with ${buyer.companyName}`}
              messages={thread.state === "ready" ? thread.data.items : []}
              unreadCount={unreadAtOpen}
              counterpartyName={buyer.companyName}
              hasOlder={thread.state === "ready" && !!thread.data.nextCursor}
              onLoadOlder={() => void loadOlder()}
              loadingOlder={olderBusy}
              loading={thread.state === "loading"}
              error={
                thread.state === "error" ? describeInquiryFailure(thread.failure, "load") : null
              }
              {...(thread.state === "error" && thread.failure.requestId
                ? { errorRef: thread.failure.requestId }
                : {})}
              onRetry={reload}
              emptyDescription="Messages with the buyer and your team's internal notes appear here."
            />
          </div>
          <div data-testid="inquiry-composer">
            <MessageComposer
              recipientName={buyer.companyName}
              allowInternal={!!act?.note}
              onSend={send}
              onUpload={(file, ctx) =>
                uploadInquiryFile(file, ctx, workspaceKey).then((id) => ({ id }))
              }
              fileRules={INQUIRY_FILE_RULES}
              insertText={insert}
              {...(composerBlocked ? { disabledReason: composerBlocked } : {})}
            />
          </div>
        </div>

        <aside aria-label="Inquiry details" className="flex min-w-0 flex-col gap-4">
          <Section title="Assignment" testId="inquiry-assignment">
            {act?.assign ? (
              <FormField label="Assigned to">
                <Select
                  value={r.assignedTo?.id ?? UNASSIGNED}
                  options={memberOptions}
                  onValueChange={(v) => void assign(v)}
                  disabled={assigning}
                  className="w-full"
                />
              </FormField>
            ) : (
              <p
                className="t-body inline-flex items-center gap-2 text-ink"
                data-testid="inquiry-assignee"
              >
                <UserRound aria-hidden="true" size={16} className="text-ink-muted" />
                {r.assignedTo
                  ? r.assignedTo.id === meId
                    ? "Assigned to you"
                    : `Assigned to ${r.assignedTo.name}`
                  : "Unassigned"}
              </p>
            )}
          </Section>

          <Section title="Buyer" testId="inquiry-buyer">
            <dl className="flex flex-col gap-3">
              <Fact term="Company">{buyer.companyName}</Fact>
              {buyerCountry ? <Fact term="Country">{buyerCountry}</Fact> : null}
              {businessTypeLabel(buyer.businessType) ? (
                <Fact term="Business type">{businessTypeLabel(buyer.businessType)}</Fact>
              ) : null}
              <Fact term="Member since">
                <DateText value={`${buyer.memberSince}T00:00:00Z`} />
              </Fact>
              <Fact term="Past orders with you">{buyer.pastOrdersWithYou}</Fact>
            </dl>
            <p className="flex flex-wrap gap-1.5">
              {buyer.emailVerified ? (
                <Badge
                  tone="success"
                  icon={<BadgeCheck size={12} />}
                  data-testid="inquiry-email-verified"
                >
                  Email verified
                </Badge>
              ) : (
                <Badge tone="neutral" data-testid="inquiry-email-unverified">
                  Email not verified
                </Badge>
              )}
              {buyer.phoneVerified ? (
                <Badge tone="success" icon={<BadgeCheck size={12} />}>
                  Phone verified
                </Badge>
              ) : null}
            </p>
            {contact ? (
              <dl
                className="flex flex-col gap-3 border-t border-line pt-3"
                data-testid="inquiry-contact"
              >
                <Fact term="Contact">{contact.name}</Fact>
                {contact.email ? (
                  <Fact term="Email">
                    <a href={`mailto:${contact.email}`} className={linkClass}>
                      {contact.email}
                    </a>
                  </Fact>
                ) : null}
                {contact.phone ? (
                  <Fact term="Phone">
                    <a href={`tel:${contact.phone}`} className={linkClass}>
                      {contact.phone}
                    </a>
                  </Fact>
                ) : null}
              </dl>
            ) : (
              <p className="t-small text-ink-muted" data-testid="inquiry-contact-hidden">
                The buyer hasn&apos;t shared contact details. Reply here to continue.
              </p>
            )}
          </Section>

          <Section title="Request" testId="inquiry-request">
            <dl className="flex flex-col gap-3">
              {product ? (
                <Fact term="Product">
                  {pPath ? (
                    <Link href={pPath} className={linkClass}>
                      {product.name}
                    </Link>
                  ) : (
                    product.name
                  )}
                </Fact>
              ) : null}
              {qtyText(r.quantity, r.unit) ? (
                <Fact term="Quantity">{qtyText(r.quantity, r.unit)}</Fact>
              ) : null}
              <Fact term="Received">
                <DateText value={r.timing.receivedAt} />
              </Fact>
              {r.requirements ? (
                <Fact term="Requirements">
                  <span className="whitespace-pre-wrap">{r.requirements}</span>
                </Fact>
              ) : null}
            </dl>
            {r.attachments.length ? (
              <div className="flex flex-col gap-1.5" data-testid="inquiry-attachments">
                <h3 className="t-small font-semibold text-ink">Attachments</h3>
                <AttachmentList files={r.attachments} />
              </div>
            ) : null}
          </Section>

          <Section title="Quotations" testId="inquiry-quotations">
            {r.quotations.length ? (
              <ul className="flex flex-col">
                {r.quotations.map((q) => (
                  <li
                    key={q.id}
                    className="flex flex-col gap-1.5 border-b border-line py-3 first:pt-0 last:border-b-0 last:pb-0"
                    data-testid={`inquiry-quotation-${q.id}`}
                  >
                    <span className="flex flex-wrap items-center justify-between gap-2">
                      {canViewQuotations ? (
                        <Link
                          href={quotationHref(q.id)}
                          className={`${linkClass} max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center`}
                        >
                          <RecordId id={q.id} />
                          <span className="sr-only"> (open quotation)</span>
                        </Link>
                      ) : (
                        <RecordId id={q.id} />
                      )}
                      <QuotationStatusBadge status={q.status} />
                    </span>
                    <span className="t-body flex flex-wrap items-center gap-x-2 text-ink">
                      <Money amountMinor={q.total.amountMinor} currency={q.total.currency} />
                      {q.version > 1 ? (
                        <span className="t-small text-ink-muted">Version {q.version}</span>
                      ) : null}
                    </span>
                    {q.validUntil && OPEN_QUOTE.includes(q.status) ? (
                      <ValidityChip until={q.validUntil} />
                    ) : null}
                    {q.order ? (
                      <Link
                        href={`/supplier/orders/${encodeURIComponent(q.order.id)}`}
                        className={`${linkClass} ${tapTarget}`}
                      >
                        View Order {q.order.id}
                      </Link>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="t-body text-ink-muted">No quotations on this inquiry yet.</p>
            )}
          </Section>
          {/* WF-045 draws Saved Replies at the end of the context column. */}
          {savedReplies && canWrite && !readOnly ? (
            <SavedRepliesPanel
              canInsert={!composerBlocked}
              canManage
              onInsert={(text) => setInsert((p) => ({ text, key: (p?.key ?? 0) + 1 }))}
            />
          ) : null}
        </aside>
      </div>

      {canConvert || converting ? (
        <ConvertOrderDrawer
          key={convertKey}
          open={converting}
          onOpenChange={setConverting}
          inquiry={r}
          onConflict={reload}
          onConverted={(res) => {
            setConverting(false);
            setConverted(res.order.id);
            requestAnimationFrame(() =>
              document
                .querySelector<HTMLElement>('[data-testid="inquiry-converted-link"]')
                ?.focus(),
            );
            reload();
          }}
        />
      ) : null}

      <ReasonDialog
        open={closing}
        onOpenChange={setClosing}
        action="close"
        entity="inquiry"
        recordId={r.id}
        objectName={buyer.companyName}
        onConfirm={async () => {
          const res = await closeInquiry(inquiryId);
          if (!res.ok) {
            if (res.status === 409) reload();
            throw new Error(describeInquiryFailure(res, "close"));
          }
          setInq({ state: "ready", data: res.data });
          announce({ tone: "success", title: `Inquiry ${r.id} is closed` });
          onInboxChange?.();
        }}
      />
    </div>
  );
}
