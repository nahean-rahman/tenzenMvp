"use client";
import { MoreHorizontal, Paperclip } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatDate, QUOTATION_OPEN, RFQ_LIVE } from "@tenzen/shared";
import {
  Breadcrumbs,
  Button,
  Card,
  DataTable,
  DateText,
  DeadlineCountdown,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  ErrorState,
  IconButton,
  InlineAlert,
  LoadingRegion,
  Money,
  QuotationStatusBadge,
  ReasonDialog,
  Select,
  RecordId,
  RfqStatusBadge,
  sanitiseRichTextHtml,
  SkeletonDetailPage,
  StatusTimeline,
  SummaryRail,
  ValidityChip,
  VerificationBadge,
  type Column,
  type TimelineEntry,
} from "@tenzen/ui";
import Link from "@/components/link";
import { OrderRef } from "@/components/buyer/orders/order-ref";
import { LoadFailure } from "@/components/supplier/states";
import { INQUIRY_FILE_RULES } from "@/components/inquiry/inquiry-modal";
import { uploadInquiryFile } from "@/components/buyer/inquiries/api";
import { QuotationMessagesPanel } from "@/components/quotation-thread/messages-panel";
import {
  cancelRfq,
  closeRfq,
  getRfq,
  listQuotationMessages,
  listRfqResponses,
  sendQuotationMessage,
  type ApiFailure,
  type QuotationAcceptResult,
  type Rfq,
  type RfqQuotationRow,
} from "./api";
import {
  countryLabel,
  describeActionFailure,
  FREQUENCY_LABELS,
  orderText,
  PAYMENT_PREFERENCE_LABELS,
  SHIPPING_METHOD_LABELS,
  timelineLabel,
  VISIBILITY_LABELS,
} from "./labels";
import { compareCount, compareHref } from "./compare-url";
import {
  QuotationDialogs,
  runShortlist,
  type QuotationDialog,
  type QuotationRef,
} from "./quotation-actions";
import { QuotationDrawer } from "./quotation-drawer";
import { DeleteDraftAction, EditRfqDialog, ExtendDeadlineDialog } from "./rfq-dialogs";

type Load<T> =
  { state: "loading" } | { state: "error"; failure: ApiFailure } | { state: "ready"; data: T };
type Notice = { tone: "success" | "warning"; title: string; body?: string } | null;

// Display only (countdown, validity chip, empty-state copy); every action comes from the server's `actions`.
const LIVE: readonly string[] = RFQ_LIVE;
const OPEN_QUOTE: readonly string[] = QUOTATION_OPEN;

const qtyText = (n: number | null, unit: string | null) =>
  n === null ? null : `${n.toLocaleString("en-US")}${unit ? ` ${unit}` : ""}`;

const refOf = (q: RfqQuotationRow): QuotationRef => ({
  id: q.id,
  supplierName: q.supplier.name,
  total: q.total,
});

/**
 * WF-017 `/buyer/rfqs/:id` (RFQ-05, RFQ-06; spec 04 §9): summary, status timeline, the supplier responses table with
 * View / Shortlist / Request revision / Reject / Accept (BQT-02..06), and Edit / Extend deadline / Close / Cancel /
 * Delete draft (RFQ-02, RFQ-08, RFQ-09, RFQ-10). Every button is shown only when the server's `actions` (RFQ) or row
 * `actions` (quotation) say so; the UI re-derives no rule. After accept the order shows as
 * "Order ORD-… · Pending Supplier Acceptance" with the id linking to WF-026 (OrderRef). A 409 reloads the page data
 * and says what changed. With FF_RFQ_MESSAGES on (B-71, BR-RFQ-18) the Messages panel holds one thread per submitted
 * quotation (BQT-08/09; pick the supplier); off, there is no panel. "Compare Quotes" (T3-24) opens
 * WF-018 with the 2–4 selected rows (BR-RFQ-15) when the server's `actions.compare` allows it (a read, so viewers too).
 */
export function RfqDetail({
  rfqId,
  readOnly,
  reasonCodes,
  formPath,
  messages = null,
  acceptShipTo = false,
}: {
  rfqId: string;
  readOnly: boolean;
  reasonCodes: boolean;
  /** The RFQ form (WF-014/015, T3-22); a draft is continued there (`?draft=RFQ-…`) rather than in the edit dialog. */
  formPath?: string;
  /**
   * FF_RFQ_MESSAGES on (B-71): the Messages panel. `canWrite` = buyer.quotations.respond and not a view-as session
   * (BQT-09 checks the same on the server); `workspaceKey` scopes attachment uploads.
   */
  messages?: { canWrite: boolean; workspaceKey: string | null } | null;
  /** FF_ACCEPT_SHIP_TO (B-69): the accept modal shows the ship-to snapshot. */
  acceptShipTo?: boolean;
}) {
  const router = useRouter();
  const [rfq, setRfq] = useState<Load<Rfq>>({ state: "loading" });
  const [rows, setRows] = useState<Load<RfqQuotationRow[]>>({ state: "loading" });
  const [notice, setNotice] = useState<Notice>(null);
  const [dialog, setDialog] = useState<QuotationDialog>(null);
  const [rfqDialog, setRfqDialog] = useState<"edit" | "extend" | "close" | "cancel" | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [compareHint, setCompareHint] = useState(false);
  const noticeRef = useRef<HTMLDivElement>(null);
  const seq = useRef(0);

  /** Loads the RFQ and its responses together; a newer load wins (`seq`). */
  const fetchAll = useCallback(() => {
    const n = ++seq.current;
    return Promise.all([getRfq(rfqId), listRfqResponses(rfqId)]).then(([r, q]) => {
      if (n !== seq.current) return;
      setRfq(r.ok ? { state: "ready", data: r.data } : { state: "error", failure: r });
      setRows(q.ok ? { state: "ready", data: q.data.items } : { state: "error", failure: q });
      setVersion((v) => v + 1);
    });
  }, [rfqId]);
  useEffect(() => {
    // The initial state is already "loading".
    void fetchAll();
  }, [fetchAll]);
  const load = (quiet: boolean) => {
    if (!quiet) {
      setRfq({ state: "loading" });
      setRows({ state: "loading" });
    }
    return fetchAll();
  };

  const reload = () => void load(true);
  const announce = (n: NonNullable<Notice>) => {
    setNotice(n);
    requestAnimationFrame(() => noticeRef.current?.focus());
  };
  const conflict = () => reload();

  const shortlist = async (id: string) => {
    const f = await runShortlist(id);
    if (f) {
      announce({
        tone: "warning",
        title: "We couldn't shortlist this quotation",
        body: describeActionFailure(f, "quotation"),
      });
      if (f.status === 409) reload();
      return;
    }
    announce({ tone: "success", title: `Quotation ${id} shortlisted` });
    reload();
  };

  const done = (message: string, accept?: QuotationAcceptResult) => {
    setViewing(null);
    if (accept) {
      announce({
        tone: "success",
        title: message,
        body: `Order ${orderText(accept.order)}. The supplier is asked to accept it by ${formatDate(accept.order.acceptanceDeadline)}.`,
      });
    } else announce({ tone: "success", title: message });
    reload();
  };

  // A11Y: the loading state is announced (polite status), as on the WF-019 inquiry thread.
  if (rfq.state === "loading") {
    return (
      <LoadingRegion label="Loading the RFQ">
        <SkeletonDetailPage />
      </LoadingRegion>
    );
  }
  if (rfq.state === "error") {
    if (rfq.failure.status === 404) {
      return (
        <div data-testid="rfq-not-found">
          <EmptyState
            headingLevel={1}
            title="RFQ not found"
            description="This RFQ doesn't exist or belongs to another company."
            action={
              <Button asChild variant="secondary">
                <Link href="/buyer/rfqs">Go to My RFQs</Link>
              </Button>
            }
          />
        </div>
      );
    }
    return (
      <LoadFailure
        failure={rfq.failure}
        onRetry={() => void load(false)}
        resource="this RFQ"
        next={`/buyer/rfqs/${rfqId}`}
        exit={{ href: "/buyer", label: "Go to Buyer Dashboard" }}
      />
    );
  }

  const r = rfq.data;
  const act = readOnly ? null : r.actions;
  const live = LIVE.includes(r.status);
  const timeline: TimelineEntry[] = r.timeline.map((e, i) => ({
    id: `${i}-${e.status}`,
    action: timelineLabel(e.status),
    ...(e.actor ? { actor: e.actor.name } : {}),
    at: e.at,
    ...(e.status === "order_created" && r.order ? { note: orderText(r.order) } : {}),
    current: i === r.timeline.length - 1,
  }));

  const columns: Column<RfqQuotationRow>[] = [
    {
      id: "supplier",
      header: "Supplier",
      mobile: "title",
      hideable: false,
      cell: (q) => (
        <div className="flex min-w-0 flex-col gap-1">
          <span className="t-body-strong text-ink">{q.supplier.name}</span>
          <span className="flex flex-wrap items-center gap-2">
            <RecordId id={q.id} />
            <VerificationBadge level={q.supplier.verificationLevel} />
          </span>
        </div>
      ),
    },
    // UX-1: unit price and total share one column (total below), so every spec 04 §9 column fits beside the sidebar
    // from 1280 px; on cards they stay one field and MOQ joins the card fields.
    {
      id: "price",
      header: "Unit / Total",
      align: "right",
      mobile: "field",
      cell: (q) => (
        <span className="flex flex-col items-end">
          <Money amountMinor={q.unitPrice.amountMinor} currency={q.unitPrice.currency} />
          <span className="t-small text-ink-muted">
            <Money amountMinor={q.total.amountMinor} currency={q.total.currency} />
            <span className="sr-only"> total</span>
          </span>
        </span>
      ),
    },
    {
      id: "moq",
      header: "MOQ",
      align: "right",
      mobile: "field",
      cell: (q) => (q.moq === null ? "—" : q.moq.toLocaleString("en-US")),
    },
    {
      id: "lead",
      header: "Lead Time",
      align: "right",
      mobile: "field",
      cell: (q) => (q.leadTimeDays === null ? "—" : `${q.leadTimeDays} days`),
    },
    {
      id: "valid",
      header: "Valid Until",
      cell: (q) =>
        q.validUntil ? (
          OPEN_QUOTE.includes(q.status) ? (
            <ValidityChip until={q.validUntil} />
          ) : (
            <DateText value={`${q.validUntil}T00:00:00Z`} />
          )
        ) : (
          "—"
        ),
    },
    {
      id: "status",
      header: "Status",
      mobile: "status",
      cell: (q) => (
        <span className="flex flex-col items-start gap-1" data-testid="quotation-status">
          <QuotationStatusBadge status={q.status} />
          {q.shortlisted ? (
            <span className="t-mono-caps rounded-sm bg-slate-teal-100 px-1.5 text-slate-teal-700 uppercase">
              Shortlisted
            </span>
          ) : null}
        </span>
      ),
    },
  ];

  const rowActions = (q: RfqQuotationRow) => {
    const a = readOnly ? null : q.actions;
    const any = a && (a.shortlist || a.requestRevision || a.reject || a.accept);
    return (
      <div
        className="flex items-center justify-end gap-1"
        data-testid={`quotation-actions-${q.id}`}
      >
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setViewing(q.id)}
          aria-label={`View quotation ${q.id}`}
        >
          View
        </Button>
        {any ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton
                label={`More actions for ${q.id}`}
                icon={<MoreHorizontal size={16} />}
                variant="ghost"
                size="sm"
                tooltip={false}
                data-testid="quotation-menu"
              />
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              {a.shortlist ? (
                <DropdownMenuItem onSelect={() => void shortlist(q.id)}>Shortlist</DropdownMenuItem>
              ) : null}
              {a.requestRevision ? (
                <DropdownMenuItem onSelect={() => setDialog({ kind: "revision", q: refOf(q) })}>
                  Request Revision
                </DropdownMenuItem>
              ) : null}
              {a.reject ? (
                <DropdownMenuItem
                  danger
                  onSelect={() => setDialog({ kind: "reject", q: refOf(q) })}
                >
                  Reject
                </DropdownMenuItem>
              ) : null}
              {a.accept ? (
                <DropdownMenuItem onSelect={() => setDialog({ kind: "accept", q: refOf(q) })}>
                  Accept Quotation
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
    );
  };

  const compareOn = r.actions.compare && rows.state === "ready" && rows.data.length >= 2;
  const compare = () => {
    if (rows.state !== "ready") return;
    const ids = rows.data.map((q) => q.id).filter((id) => selected.has(id));
    if (compareCount(ids.length) !== "ok") {
      setCompareHint(true);
      return;
    }
    router.push(compareHref(r.id, ids));
  };

  const summary = [
    { label: "Quantity", value: qtyText(r.quantity, r.unit) },
    {
      label: "Target price",
      value: r.targetUnitPrice ? (
        <>
          <Money
            amountMinor={r.targetUnitPrice.amountMinor}
            currency={r.targetUnitPrice.currency}
          />
          {r.unit ? ` / ${r.unit}` : ""}
        </>
      ) : null,
    },
    {
      label: "Frequency",
      value: r.frequency ? (FREQUENCY_LABELS[r.frequency] ?? r.frequency) : null,
    },
    { label: "Incoterm", value: r.incoterm },
    {
      label: "Destination",
      value:
        [r.destinationPort, countryLabel(r.destinationCountry)].filter(Boolean).join(", ") || null,
    },
    {
      label: "Shipping method",
      value: r.shippingMethod
        ? (SHIPPING_METHOD_LABELS[r.shippingMethod] ?? r.shippingMethod)
        : null,
    },
    {
      label: "Delivery by",
      value: r.requiredBy ? <DateText value={`${r.requiredBy}T00:00:00Z`} /> : null,
    },
    {
      label: "Payment",
      value: r.paymentPreference
        ? (PAYMENT_PREFERENCE_LABELS[r.paymentPreference] ?? r.paymentPreference)
        : null,
    },
    { label: "Quote deadline", value: r.deadline ? <DateText value={r.deadline} /> : null },
    { label: "Visibility", value: VISIBILITY_LABELS[r.visibility] ?? r.visibility },
    { label: "Sample required", value: r.sampleRequired ? "Yes" : "No" },
  ];

  const headerActions =
    act && (act.edit || act.extendDeadline || act.close || act.cancel || act.delete) ? (
      <div className="flex flex-wrap gap-2" data-testid="rfq-actions">
        {act.edit && r.status === "draft" && formPath ? (
          <Button asChild variant="primary">
            <Link
              href={`${formPath}?draft=${encodeURIComponent(r.id)}`}
              data-testid="rfq-continue-draft"
            >
              Continue Draft
            </Link>
          </Button>
        ) : act.edit ? (
          <Button variant="outline" onClick={() => setRfqDialog("edit")} data-testid="rfq-edit">
            Edit RFQ
          </Button>
        ) : null}
        {act.extendDeadline ? (
          <Button variant="outline" onClick={() => setRfqDialog("extend")} data-testid="rfq-extend">
            Extend Deadline
          </Button>
        ) : null}
        {act.close ? (
          <Button variant="outline" onClick={() => setRfqDialog("close")} data-testid="rfq-close">
            Close RFQ
          </Button>
        ) : null}
        {act.cancel ? (
          <Button variant="outline" onClick={() => setRfqDialog("cancel")} data-testid="rfq-cancel">
            Cancel RFQ
          </Button>
        ) : null}
        {act.delete ? (
          <DeleteDraftAction
            rfqId={r.id}
            title={r.title}
            variant="outline"
            onDeleted={() => router.push("/buyer/rfqs?tab=draft")}
          />
        ) : null}
      </div>
    ) : null;

  return (
    <div
      className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6"
      data-testid="rfq-detail"
    >
      <Breadcrumbs
        items={[
          { label: "Dashboard", href: "/buyer" },
          { label: "RFQs", href: "/buyer/rfqs" },
          { label: r.id },
        ]}
      />
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="t-h1 min-w-0 break-words text-ink">{r.title}</h1>
            <span data-testid="rfq-status">
              <RfqStatusBadge status={r.status} />
            </span>
          </div>
          <p className="t-body text-ink-muted">
            <RecordId id={r.id} />
            {r.publishedAt ? (
              <>
                {" · Posted "}
                <DateText value={r.publishedAt} />
              </>
            ) : (
              <>
                {" · Created "}
                <DateText value={r.createdAt} />
              </>
            )}
            {r.createdBy ? ` by ${r.createdBy.name}` : ""}
            {r.category ? ` · ${r.category.name}` : ""}
          </p>
          {r.order ? (
            <p className="t-body-strong text-ink" data-testid="rfq-order">
              <OrderRef order={r.order} testId="rfq-order" />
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
        data-testid="rfq-notice"
      >
        {notice ? (
          <InlineAlert tone={notice.tone} title={notice.title} onDismiss={() => setNotice(null)}>
            {notice.body}
          </InlineAlert>
        ) : null}
      </div>
      {r.status === "cancelled" && r.cancelReason ? (
        <InlineAlert tone="info" title="This RFQ was cancelled">
          {r.cancelReason}
        </InlineAlert>
      ) : null}
      {r.status === "removed" && r.removedReason ? (
        <InlineAlert tone="warning" title="Tenzen removed this RFQ">
          {r.removedReason}
        </InlineAlert>
      ) : null}

      {/* UX-1 (M3 UX review): the responses span the full width under the requirements and the rail, so the table with
          every spec 04 §9 column (incl. MOQ and Valid Until) fits beside the sidebar from 1280 px; narrower, cards. DOM order
          (requirements, responses, rail) is the reading and focus order on narrow screens; the rail is placed top right. */}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card className="flex flex-col gap-3">
            <h2 className="t-h2 text-ink">Requirements</h2>
            {r.description ? (
              <div
                className="t-body text-ink [&_a]:text-brand-orange-ink [&_a]:underline [&_li]:my-0.5 [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:my-1 [&_ul]:list-disc [&_ul]:pl-6"
                // Sanitised on the server (RFQ-02 rich-text allow-list) and again here before rendering.
                dangerouslySetInnerHTML={{ __html: sanitiseRichTextHtml(r.description) }}
              />
            ) : (
              <p className="t-body text-ink-muted italic">No description yet.</p>
            )}
            {r.packaging ? (
              <div>
                <h3 className="t-body-strong text-ink">Packaging</h3>
                <p className="t-body text-ink whitespace-pre-line">{r.packaging}</p>
              </div>
            ) : null}
            {r.certificationsRequired.length ? (
              <div>
                <h3 className="t-body-strong text-ink">Certifications required</h3>
                <p className="t-body text-ink">{r.certificationsRequired.join(", ")}</p>
              </div>
            ) : null}
            {r.attachments.length ? (
              <div>
                <h3 className="t-body-strong text-ink">Attachments</h3>
                <ul className="flex flex-col gap-1">
                  {r.attachments.map((f) => (
                    <li key={f.uploadId}>
                      <a
                        href={f.contentUrl}
                        className="t-body inline-flex items-center gap-1 rounded-sm text-ink underline underline-offset-2 hover:text-brand-orange-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
                      >
                        <Paperclip aria-hidden="true" size={14} />
                        {f.fileName}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {r.visibility === "invited" && r.invitedSuppliers.length ? (
              <div>
                <h3 className="t-body-strong text-ink">Invited suppliers</h3>
                <p className="t-body text-ink">
                  {r.invitedSuppliers.map((s) => s.name).join(", ")}
                </p>
              </div>
            ) : null}
          </Card>
        </div>

        <Card
          className="flex min-w-0 flex-col gap-4 md:p-4 lg:col-span-2"
          data-testid="rfq-responses"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="t-h2 text-ink">
              Supplier Responses
              {rows.state === "ready" ? (
                <span className="text-ink-muted"> ({rows.data.length})</span>
              ) : null}
            </h2>
            {compareOn ? (
              <Button variant="outline" onClick={compare} data-testid="rfq-compare">
                Compare Quotes
              </Button>
            ) : null}
          </div>
          {compareOn ? (
            compareHint ? (
              <p
                key="alert"
                role="alert"
                className="t-body text-error-strong"
                data-testid="rfq-compare-hint"
              >
                {`Select 2 to 4 quotations to compare. ${selected.size} selected.`}
              </p>
            ) : (
              <p key="hint" className="t-small text-ink-muted" data-testid="rfq-compare-hint">
                Select 2 to 4 quotations, then Compare Quotes.
              </p>
            )
          ) : null}
          {rows.state === "loading" ? (
            <p className="t-body text-ink-muted">Loading quotations…</p>
          ) : rows.state === "error" ? (
            <ErrorState
              headingLevel={3}
              title="We couldn't load the quotations"
              message={describeActionFailure(rows.failure, "quotation")}
              {...(rows.failure.requestId ? { errorRef: rows.failure.requestId } : {})}
              onRetry={reload}
            />
          ) : rows.data.length === 0 ? (
            <div data-testid="rfq-responses-empty">
              <EmptyState
                headingLevel={3}
                title={r.status === "draft" ? "Not published yet" : "No quotations yet"}
                description={
                  r.status === "draft"
                    ? "Suppliers can quote once this RFQ is published."
                    : live
                      ? "Matching suppliers have been notified. Quotations appear here as soon as they're submitted."
                      : "No supplier quoted on this RFQ."
                }
              />
            </div>
          ) : (
            <DataTable
              label={`Quotations for ${r.id}`}
              columns={columns}
              rows={rows.data}
              getRowId={(q) => q.id}
              getRowLabel={(q) => `${q.id} ${q.supplier.name}`}
              rowActions={rowActions}
              {...(compareOn
                ? {
                    selectable: true,
                    selectedIds: selected,
                    onSelectedIdsChange: (ids: Set<string>) => {
                      setSelected(ids);
                      setCompareHint(false);
                    },
                  }
                : {})}
              manualSort
              columnToggle={false}
              tableFrom="3xl"
            />
          )}
        </Card>

        {messages && rows.state === "ready" && rows.data.length > 0 ? (
          <div className="min-w-0 lg:col-span-2">
            <RfqMessages
              rows={rows.data}
              canWrite={messages.canWrite && !readOnly}
              readOnly={readOnly}
              workspaceKey={messages.workspaceKey}
            />
          </div>
        ) : null}

        <div className="flex min-w-0 flex-col gap-6 lg:col-start-2 lg:row-start-1">
          {live && r.deadline ? (
            <Card>
              <DeadlineCountdown until={r.deadline} />
            </Card>
          ) : null}
          <SummaryRail title="RFQ Summary" items={summary} sticky={false} />
          <Card className="flex flex-col gap-3">
            <h2 className="t-h3 text-ink">RFQ Timeline</h2>
            <StatusTimeline label="RFQ status history" entries={timeline} />
          </Card>
        </div>
      </div>

      <QuotationDrawer
        key={viewing ?? "closed"}
        quotationId={viewing}
        reloadKey={version}
        readOnly={readOnly}
        onClose={() => setViewing(null)}
        onShortlist={(id) => void shortlist(id)}
        onOpenDialog={setDialog}
      />
      <QuotationDialogs
        dialog={dialog}
        onClose={() => setDialog(null)}
        reasonCodes={reasonCodes}
        onDone={done}
        onConflict={conflict}
        shipTo={acceptShipTo ? { rfqDestination: { destinationCountry: r.destinationCountry, destinationPort: r.destinationPort } } : null}
      />
      <EditRfqDialog
        key={rfqDialog === "edit" ? `edit-${r.version}` : "edit"}
        rfq={r}
        open={rfqDialog === "edit"}
        onOpenChange={(o) => setRfqDialog(o ? "edit" : null)}
        onSaved={(next) => {
          setRfq({ state: "ready", data: next });
          announce({ tone: "success", title: `${r.id} updated` });
        }}
        onConflict={conflict}
      />
      <ExtendDeadlineDialog
        key={rfqDialog === "extend" ? `extend-${r.version}` : "extend"}
        rfq={r}
        open={rfqDialog === "extend"}
        onOpenChange={(o) => setRfqDialog(o ? "extend" : null)}
        onSaved={(next) => {
          setRfq({ state: "ready", data: next });
          announce({ tone: "success", title: "Deadline extended" });
          reload();
        }}
        onConflict={conflict}
      />
      <ReasonDialog
        open={rfqDialog === "close"}
        onOpenChange={(o) => setRfqDialog(o ? "close" : null)}
        action="close"
        entity="rfq"
        recordId={r.id}
        objectName={r.title}
        onConfirm={async () => {
          const res = await closeRfq(r.id);
          if (!res.ok) {
            if (res.status === 409) conflict();
            throw new Error(describeActionFailure(res, "rfq"));
          }
          announce({
            tone: "success",
            title: `${r.id} is now ${res.data.status === "closed" ? "closed" : "cancelled"}`,
          });
          reload();
        }}
      />
      <ReasonDialog
        open={rfqDialog === "cancel"}
        onOpenChange={(o) => setRfqDialog(o ? "cancel" : null)}
        action="cancel"
        entity="rfq"
        recordId={r.id}
        objectName={r.title}
        onConfirm={async (res) => {
          const out = await cancelRfq(r.id, res.reason);
          if (!out.ok) {
            if (out.status === 409) conflict();
            throw new Error(describeActionFailure(out, "rfq"));
          }
          announce({ tone: "success", title: `${r.id} cancelled` });
          reload();
        }}
      />
    </div>
  );
}

/**
 * WF-017 Messages (B-71): one thread per submitted quotation (BQT-08/09). The buyer picks which supplier's thread to
 * read; the first response is shown first. Writes need buyer.quotations.respond (viewers read only).
 */
function RfqMessages({
  rows,
  canWrite,
  readOnly,
  workspaceKey,
}: {
  rows: readonly RfqQuotationRow[];
  canWrite: boolean;
  readOnly: boolean;
  workspaceKey: string | null;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const current = rows.find((q) => q.id === picked) ?? rows[0]!;
  return (
    <QuotationMessagesPanel
      key={current.id}
      quotationId={current.id}
      counterpartyName={current.supplier.name}
      list={listQuotationMessages}
      send={sendQuotationMessage}
      upload={(file, ctx) => uploadInquiryFile(file, ctx, workspaceKey)}
      fileRules={INQUIRY_FILE_RULES}
      describe={(f, fallback) => describeActionFailure(f, "quotation") || fallback}
      disabledReason={
        readOnly
          ? "You're viewing as this user, which is read-only."
          : canWrite
            ? undefined
            : "Your role can read these messages but not reply. Ask your company Owner for access."
      }
      header={
        rows.length > 1 ? (
          <div className="w-full max-w-sm" data-testid="quotation-messages-picker">
            <Select
              aria-label="Conversation with"
              value={current.id}
              onValueChange={setPicked}
              options={rows.map((q) => ({ value: q.id, label: `${q.supplier.name} · ${q.id}` }))}
            />
          </div>
        ) : (
          <p className="t-body text-ink" data-testid="quotation-messages-with">
            Conversation with {current.supplier.name} about {current.id}
          </p>
        )
      }
    />
  );
}
