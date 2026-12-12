"use client";
// WF-067 detail pages (spec 06 §8: "full message history (read-only), parties, linked records"):
// `/admin/inquiries/:id` (ATRD-02), `/admin/rfqs/:id` (ATRD-04) and `/admin/quotations/:id` (ATRD-06). The inquiry
// thread is read-only (MessageThread); supplier-team internal notes never reach staff (BR-INQ-09, the API excludes
// them). Remove RFQ (ATRD-11) confirms with the DS ReasonDialog (reason required, BR-GEN-14). "Suspend Buyer" links to
// the posting user's WF-060 page. Orders are plain text (CTO D2 wording; trade staff may not hold admin.orders.view). The side column
// holds the case, flags and staff notes (detail-parts.tsx); every control follows the server's `actions`.
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { formatMoney, type Currency } from "@tenzen/shared";
import {
  Breadcrumbs,
  Button,
  Card,
  DateText,
  InlineAlert,
  MessageThread,
  ReasonDialog,
  RecordId,
  StatusBadge,
  StatusTimeline,
  VerificationBadge,
  VersionDiff,
  countryName,
  getStatus,
  sanitiseRichTextHtml,
  useToast,
  type ThreadMessage,
  type TimelineEntry,
} from "@tenzen/ui";
import { termRows, versionDiffRows } from "@/components/supplier/quotations/quotation-model";
import { describeFailure } from "../common/api";
import { DetailSkeleton, LoadFailure, PageHeader, useResource } from "../common/ui";
import {
  getInquiry,
  getQuotation,
  getRfq,
  removeRfq,
  type AdminInquiry,
  type AdminQuotation,
  type AdminRfq,
  type AdminTradeMessage,
  type ApiFailure,
  type ApiResult,
  type Money,
  type TradeActions,
  type TradeCase,
  type TradeFlag,
  type TradeNote,
  type TradeSupplierRef,
} from "./api";
import { CasePanel, Field, FlagsPanel, HeldMessagesPanel, HeldPanel, NotesPanel, PostedBy, SuspendBuyerLink } from "./detail-parts";
import { KIND_TITLE, LIST_HREF, SOURCE_LABEL, VISIBILITY_LABEL, detailHref, type TradeKind } from "./labels";
import { SignalBadges } from "./shared";

export interface DetailCaps {
  /** The viewer (Assign to Me). */
  userId: string;
  /** admin.users.view: the posting user links to WF-060. */
  canViewUsers: boolean;
  /** admin.users.suspend: "Suspend Buyer" (a link to WF-060). */
  canSuspendUsers: boolean;
}

const money = (m: Money | null | undefined) =>
  m ? formatMoney({ amountMinor: m.amountMinor, currency: m.currency as Currency }) : "—";
const orderText = (o: { id: string; status: string }) => `${o.id} · ${getStatus("order", o.status).label}`;

function SupplierName({ s }: { s: TradeSupplierRef }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {s.name} <span className="t-small text-ink-muted">{s.id}</span>
      {s.verificationLevel !== "unverified" ? <VerificationBadge level={s.verificationLevel} /> : null}
    </span>
  );
}

/** Loads one record and renders the shared detail frame around it. */
function useDetail<T>(load: () => Promise<ApiResult<T>>, id: string) {
  return useResource(load, [id]);
}

function DetailFrame({
  kind,
  id,
  heading,
  status,
  signals,
  openFlagCount,
  headerActions,
  alerts,
  main,
  record,
  caps,
  onChanged,
}: {
  kind: TradeKind;
  id: string;
  heading: ReactNode;
  status: ReactNode;
  signals: AdminInquiry["signals"];
  openFlagCount: number;
  headerActions?: ReactNode;
  alerts?: ReactNode;
  main: ReactNode;
  record: { case: TradeCase; flags: TradeFlag[]; notes: TradeNote[]; actions: TradeActions };
  caps: DetailCaps;
  onChanged: () => void;
}) {
  return (
    <div className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6" data-testid={`trade-detail-${kind}`}>
      <PageHeader
        breadcrumb={
          <Breadcrumbs linkComponent={Link} items={[{ label: KIND_TITLE[kind], href: LIST_HREF[kind] }, { label: id }]} />
        }
        title={heading}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <RecordId id={id} className="text-ink-muted" />
            <span data-testid="trade-status">{status}</span>
            <SignalBadges signals={signals} flagCount={openFlagCount} />
          </span>
        }
        actions={headerActions}
      />
      {alerts}
      <div className="grid gap-6 @4xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-6">{main}</div>
        <div className="flex min-w-0 flex-col gap-6">
          <CasePanel
            kind={kind}
            recordId={id}
            tradeCase={record.case}
            actions={record.actions}
            userId={caps.userId}
            onChanged={onChanged}
          />
          <FlagsPanel kind={kind} recordId={id} flags={record.flags} actions={record.actions} onChanged={onChanged} />
          <NotesPanel kind={kind} recordId={id} notes={record.notes} canAdd={record.actions.note} onChanged={onChanged} />
        </div>
      </div>
    </div>
  );
}

// ---- Inquiry (ATRD-02) ---------------------------------------------------------------------------------------------

/** Staff read the thread as a bystander: nothing is "mine", each sender is labelled with their side. */
function threadMessages(messages: readonly AdminTradeMessage[]): ThreadMessage[] {
  return messages.map((m) => ({
    id: m.id,
    body: m.body,
    side: m.side,
    sender: m.sender
      ? { id: m.sender.id, name: `${m.sender.name} (${m.side === "buyer" ? "Buyer" : "Supplier"})` }
      : null,
    isInternal: false,
    isMine: false,
    attachments: m.attachments.map((a) => ({
      uploadId: a.uploadId,
      fileName: a.fileName,
      contentType: a.contentType,
      sizeBytes: a.sizeBytes,
      contentUrl: a.contentUrl,
    })),
    readAt: m.readAt,
    createdAt: m.createdAt,
  }));
}

export function InquiryDetailScreen({ inquiryId, caps }: { inquiryId: string; caps: DetailCaps }) {
  const { res, reload } = useDetail(() => getInquiry(inquiryId), inquiryId);
  if (res.state === "loading") return <DetailSkeleton label="Loading inquiry" />;
  if (res.state === "error") {
    return (
      <LoadFailure
        failure={res.failure}
        onRetry={() => void reload()}
        resource="this inquiry"
        next={detailHref("inquiry", inquiryId)}
        headingLevel={1}
      />
    );
  }
  const d: AdminInquiry = res.data;
  const refresh = () => void reload({ quiet: true });
  return (
    <DetailFrame
      kind="inquiry"
      id={d.id}
      heading={d.product?.name ?? `Inquiry to ${d.supplier.name}`}
      status={<StatusBadge domain="inquiry" status={d.status} />}
      signals={d.signals}
      openFlagCount={d.openFlagCount}
      headerActions={caps.canSuspendUsers ? <SuspendBuyerLink user={d.postedBy} /> : null}
      alerts={
        <>
          <HeldPanel kind="inquiry" recordId={d.id} actions={d.actions} onChanged={refresh} />
          <HeldMessagesPanel messages={d.messages} actions={d.actions} onChanged={refresh} />
        </>
      }
      record={d}
      caps={caps}
      onChanged={refresh}
      main={
        <>
          <Card as="section" aria-labelledby="parties-h" className="flex flex-col gap-4">
            <h2 id="parties-h" className="t-h3 text-ink">
              Parties
            </h2>
            <dl className="grid gap-4 @2xl:grid-cols-2">
              <Field label="Buyer" testId="trade-buyer">
                {d.buyer.companyName} <span className="t-small text-ink-muted">{d.buyer.id}</span>
                {d.buyer.country ? <span className="t-small block text-ink-muted">{countryName(d.buyer.country)}</span> : null}
              </Field>
              <Field label="Sent by">
                <PostedBy user={d.postedBy} canViewUsers={caps.canViewUsers} />
              </Field>
              <Field label="Supplier">
                <SupplierName s={d.supplier} />
              </Field>
              <Field label="Product">{d.product ? `${d.product.name} (${d.product.id})` : "—"}</Field>
              <Field label="Quantity">{d.quantity !== null ? `${d.quantity.toLocaleString("en-US")} ${d.unit ?? ""}`.trim() : "—"}</Field>
              <Field label="Sent">
                <DateText value={d.createdAt} />
              </Field>
              <Field label="First reply">{d.firstRepliedAt ? <DateText value={d.firstRepliedAt} /> : "No reply yet"}</Field>
              {d.closedAt ? (
                <Field label="Closed">
                  <DateText value={d.closedAt} />
                </Field>
              ) : null}
            </dl>
          </Card>
          <Card as="section" aria-labelledby="thread-h" className="flex flex-col gap-4">
            <div>
              <h2 id="thread-h" className="t-h3 text-ink">
                Messages
              </h2>
              <p className="t-small text-ink-muted">Read-only. Staff can&apos;t reply in this thread.</p>
            </div>
            <div data-testid="trade-thread">
              <MessageThread
                label={`Messages on ${d.id}`}
                messages={threadMessages(d.messages)}
                counterpartyName="Participant"
                emptyTitle="No messages"
                emptyDescription="This inquiry has no messages."
                maxHeight="32rem"
              />
            </div>
          </Card>
          <LinkedRecords
            rfq={d.rfq}
            quotations={d.quotations.map((q) => ({ id: q.id, status: q.status, version: q.version, total: q.total, order: q.order }))}
            orders={d.orders}
          />
        </>
      }
    />
  );
}

function LinkedRecords({
  rfq,
  quotations,
  orders,
}: {
  rfq: { id: string; status: string } | null;
  quotations: { id: string; status: string; version: number; total: Money | null; order: { id: string; status: string } | null }[];
  orders: { id: string; status: string }[];
}) {
  return (
    <Card as="section" aria-labelledby="linked-h" className="flex flex-col gap-4" data-testid="trade-linked">
      <h2 id="linked-h" className="t-h3 text-ink">
        Linked records
      </h2>
      {!rfq && !quotations.length && !orders.length ? (
        <p className="t-body text-ink-muted">No quotations, RFQs or orders yet.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {rfq ? (
            <li className="flex flex-wrap items-center gap-2">
              <span className="t-small text-ink-muted">RFQ</span>
              <Link className="text-brand-orange-ink underline underline-offset-2 max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center" href={detailHref("rfq", rfq.id)}>
                {rfq.id}
              </Link>
              <StatusBadge domain="rfq" status={rfq.status} />
            </li>
          ) : null}
          {quotations.map((q) => (
            <li key={q.id} className="flex flex-wrap items-center gap-2">
              <span className="t-small text-ink-muted">Quotation</span>
              <Link className="text-brand-orange-ink underline underline-offset-2 max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center" href={detailHref("quotation", q.id)}>
                {q.id}
              </Link>
              <span className="t-small text-ink-muted">v{q.version}</span>
              <StatusBadge domain="quotation" status={q.status} />
              <span className="tabular-nums">{money(q.total)}</span>
            </li>
          ))}
          {orders.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center gap-2">
              <span className="t-small text-ink-muted">Order</span>
              <span>{orderText(o)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

// ---- RFQ (ATRD-04, ATRD-11) ----------------------------------------------------------------------------------------

export function RfqDetailScreen({ rfqId, caps }: { rfqId: string; caps: DetailCaps }) {
  const toast = useToast();
  const { res, reload, set } = useDetail(() => getRfq(rfqId), rfqId);
  const [removing, setRemoving] = useState(false);
  if (res.state === "loading") return <DetailSkeleton label="Loading RFQ" />;
  if (res.state === "error") {
    return (
      <LoadFailure
        failure={res.failure}
        onRetry={() => void reload()}
        resource="this RFQ"
        next={detailHref("rfq", rfqId)}
        headingLevel={1}
      />
    );
  }
  const d: AdminRfq = res.data;
  const refresh = () => void reload({ quiet: true });
  const timeline: TimelineEntry[] = d.timeline.map((e, i) => ({
    id: `${i}-${e.status}`,
    action: e.status === "order_created" ? "Order created" : getStatus("rfq", e.status).label,
    ...(e.actor ? { actor: e.actor.name } : {}),
    at: e.at,
    ...(e.status === "order_created" && d.order ? { note: orderText(d.order) } : {}),
    current: i === d.timeline.length - 1,
  }));
  return (
    <DetailFrame
      kind="rfq"
      id={d.id}
      heading={d.title}
      status={<StatusBadge domain="rfq" status={d.status} />}
      signals={d.signals}
      openFlagCount={d.openFlagCount}
      headerActions={
        d.actions.remove || caps.canSuspendUsers ? (
          <>
            {d.actions.remove ? (
              <Button variant="danger" onClick={() => setRemoving(true)} data-testid="remove-rfq">
                Remove RFQ
              </Button>
            ) : null}
            {caps.canSuspendUsers ? <SuspendBuyerLink user={d.postedBy} /> : null}
          </>
        ) : null
      }
      alerts={
        <>
          {d.status === "removed" && d.removedReason ? (
            <InlineAlert tone="error" title="Removed for a policy violation">
              <span data-testid="removed-reason">{d.removedReason}</span>
            </InlineAlert>
          ) : null}
          <HeldPanel kind="rfq" recordId={d.id} actions={d.actions} onChanged={refresh} />
        </>
      }
      record={d}
      caps={caps}
      onChanged={refresh}
      main={
        <>
          <Card as="section" aria-labelledby="rfq-h" className="flex flex-col gap-4">
            <h2 id="rfq-h" className="t-h3 text-ink">
              RFQ details
            </h2>
            <dl className="grid gap-4 @2xl:grid-cols-2">
              <Field label="Buyer" testId="trade-buyer">
                {d.buyer.companyName} <span className="t-small text-ink-muted">{d.buyer.id}</span>
                {d.buyer.country ? <span className="t-small block text-ink-muted">{countryName(d.buyer.country)}</span> : null}
              </Field>
              <Field label="Posted by">
                <PostedBy user={d.postedBy} canViewUsers={caps.canViewUsers} />
              </Field>
              <Field label="Posted">{d.publishedAt ? <DateText value={d.publishedAt} /> : "—"}</Field>
              <Field label="Deadline">{d.deadline ? <DateText value={d.deadline} /> : "—"}</Field>
              <Field label="Quotes" testId="rfq-quote-count">
                {d.quoteCount}
              </Field>
              <Field label="Visibility">{VISIBILITY_LABEL[d.visibility]}</Field>
              <Field label="Category">{d.category?.name ?? "—"}</Field>
              <Field label="Quantity">{d.quantity !== null ? `${d.quantity.toLocaleString("en-US")} ${d.unit ?? ""}`.trim() : "—"}</Field>
              <Field label="Target unit price">{money(d.targetUnitPrice)}</Field>
              <Field label="Destination">
                {[countryName(d.destinationCountry), d.destinationPort].filter(Boolean).join(" · ") || "—"}
                {d.incoterm ? <span className="t-small block text-ink-muted">{d.incoterm}</span> : null}
              </Field>
            </dl>
            {d.description ? (
              <div
                className="t-body text-ink [&_a]:text-brand-orange-ink [&_a]:underline [&_li]:my-0.5 [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:my-1 [&_ul]:list-disc [&_ul]:pl-6"
                // Sanitised on the server (RFQ-02 rich-text allow-list) and again here before rendering.
                dangerouslySetInnerHTML={{ __html: sanitiseRichTextHtml(d.description) }}
              />
            ) : null}
            {d.invitedSuppliers.length ? (
              <div>
                <h3 className="t-body-strong text-ink">Invited suppliers</h3>
                <ul className="flex flex-col gap-1">
                  {d.invitedSuppliers.map((s) => (
                    <li key={s.id}>
                      <SupplierName s={s} />
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {d.order ? <p className="t-body text-ink">Order: {orderText(d.order)}</p> : null}
          </Card>
          <Card as="section" aria-labelledby="quotes-h" className="flex flex-col gap-4" data-testid="rfq-quotations">
            <h2 id="quotes-h" className="t-h3 text-ink">
              Quotations
            </h2>
            {d.quotations.length === 0 ? (
              <div data-testid="rfq-no-quotations">
                <p className="t-body-strong text-ink">No quotations yet</p>
                <p className="t-body text-ink-muted">Suppliers have not quoted on this RFQ.</p>
              </div>
            ) : (
              <ul className="flex flex-col gap-2">
                {d.quotations.map((q) => (
                  <li key={q.id} className="flex flex-wrap items-center gap-2 border-b border-line pb-2 last:border-b-0">
                    <Link className="text-brand-orange-ink underline underline-offset-2 max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center" href={detailHref("quotation", q.id)}>
                      {q.id}
                    </Link>
                    <span>{q.supplier.name}</span>
                    <StatusBadge domain="quotation" status={q.status} />
                    <span className="tabular-nums">{money(q.total)}</span>
                    <span className="t-small text-ink-muted">v{q.version}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {timeline.length ? (
            <Card as="section" aria-labelledby="timeline-h" className="flex flex-col gap-4">
              <h2 id="timeline-h" className="t-h3 text-ink">
                Status history
              </h2>
              <StatusTimeline label="RFQ status history" entries={timeline} />
            </Card>
          ) : null}
          <ReasonDialog
            open={removing}
            onOpenChange={setRemoving}
            action="remove"
            entity="rfq"
            recordId={d.id}
            objectName={d.title}
            onConfirm={async ({ reason }) => {
              const r = await removeRfq(d.id, reason ?? "");
              if (!r.ok) throw new Error(removeFailure(r));
              set(r.data);
              toast.toast({ tone: "success", title: `${d.id} removed` });
            }}
          />
        </>
      }
    />
  );
}

function removeFailure(f: ApiFailure): string {
  if (f.status === 409 && f.details.currentStatus) {
    return `This RFQ is already ${getStatus("rfq", String(f.details.currentStatus)).label}; it can't be removed. Reload to see the latest.`;
  }
  return describeFailure(f);
}

// ---- Quotation (ATRD-06) -------------------------------------------------------------------------------------------

export function QuotationDetailScreen({ quotationId, caps }: { quotationId: string; caps: DetailCaps }) {
  const { res, reload } = useDetail(() => getQuotation(quotationId), quotationId);
  if (res.state === "loading") return <DetailSkeleton label="Loading quotation" />;
  if (res.state === "error") {
    return (
      <LoadFailure
        failure={res.failure}
        onRetry={() => void reload()}
        resource="this quotation"
        next={detailHref("quotation", quotationId)}
        headingLevel={1}
      />
    );
  }
  const d: AdminQuotation = res.data;
  const refresh = () => void reload({ quiet: true });
  const current = d.versions.at(-1) ?? null;
  const previous = d.versions.length > 1 ? d.versions[d.versions.length - 2]! : null;
  return (
    <DetailFrame
      kind="quotation"
      id={d.id}
      heading={`Quotation ${d.id}`}
      status={<StatusBadge domain="quotation" status={d.status} />}
      signals={d.signals}
      openFlagCount={d.openFlagCount}
      record={{ ...d, notes: d.staffNotes }}
      alerts={d.messages ? <HeldMessagesPanel messages={d.messages} actions={d.actions} onChanged={refresh} /> : null}
      caps={caps}
      onChanged={refresh}
      main={
        <>
          <Card as="section" aria-labelledby="qt-h" className="flex flex-col gap-4">
            <h2 id="qt-h" className="t-h3 text-ink">
              Parties and source
            </h2>
            <dl className="grid gap-4 @2xl:grid-cols-2">
              <Field label="Supplier">
                <SupplierName s={d.supplier} />
              </Field>
              <Field label="Buyer" testId="trade-buyer">
                {d.buyer.companyName} <span className="t-small text-ink-muted">{d.buyer.id}</span>
              </Field>
              <Field label="Source">
                {SOURCE_LABEL[d.source.kind]}{" "}
                {d.source.rfq ? (
                  <Link className="text-brand-orange-ink underline underline-offset-2 max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center" href={detailHref("rfq", d.source.rfq.id)}>
                    {d.source.rfq.id}
                  </Link>
                ) : d.source.inquiry ? (
                  <Link
                    className="text-brand-orange-ink underline underline-offset-2 max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center"
                    href={detailHref("inquiry", d.source.inquiry.id)}
                  >
                    {d.source.inquiry.id}
                  </Link>
                ) : null}
                {d.source.rfq ? <span className="t-small block text-ink-muted">{d.source.rfq.title}</span> : null}
              </Field>
              <Field label="Version">v{d.version}</Field>
              <Field label="Submitted">{d.submittedAt ? <DateText value={d.submittedAt} /> : "Not submitted"}</Field>
              <Field label="Order">{d.order ? orderText(d.order) : "—"}</Field>
            </dl>
            {d.revisionRequest ? (
              <InlineAlert tone="info" title="Buyer asked for a revision">
                {d.revisionRequest.note}
              </InlineAlert>
            ) : null}
            {d.decision.rejectReason || d.decision.rejectNote ? (
              <InlineAlert tone="warning" title="Rejected by the buyer">
                {[d.decision.rejectReason, d.decision.rejectNote].filter(Boolean).join(" · ")}
              </InlineAlert>
            ) : null}
            {d.decision.withdrawReason ? (
              <InlineAlert tone="warning" title="Withdrawn by the supplier">
                {d.decision.withdrawReason}
              </InlineAlert>
            ) : null}
          </Card>
          <Card as="section" aria-labelledby="terms-h" className="flex flex-col gap-4" data-testid="quotation-terms">
            <h2 id="terms-h" className="t-h3 text-ink">
              Terms
            </h2>
            <dl className="grid gap-4 @2xl:grid-cols-2">
              {termRows(d).map((r) => (
                <Field key={r.key} label={r.label}>
                  {r.value ?? "—"}
                </Field>
              ))}
            </dl>
          </Card>
          {current && previous ? (
            <Card as="section" aria-labelledby="versions-h" className="flex flex-col gap-4">
              <h2 id="versions-h" className="t-h3 text-ink">
                Changes in version {current.version}
              </h2>
              <VersionDiff
                recordId={d.id}
                from={{ version: previous.version, submittedAt: previous.submittedAt }}
                to={{ version: current.version, submittedAt: current.submittedAt }}
                fields={versionDiffRows(previous, current)}
              />
            </Card>
          ) : null}
          {d.messages ? (
            <Card as="section" aria-labelledby="qthread-h" className="flex flex-col gap-4">
              <h2 id="qthread-h" className="t-h3 text-ink">
                Messages
              </h2>
              <MessageThread
                label={`Messages on ${d.id}`}
                messages={threadMessages(d.messages)}
                counterpartyName="Participant"
                emptyTitle="No messages"
                emptyDescription="Nobody has written on this quotation."
                maxHeight="32rem"
              />
            </Card>
          ) : null}
        </>
      }
    />
  );
}
