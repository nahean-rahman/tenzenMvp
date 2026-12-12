"use client";
// WF-105 `/buyer/orders/:id/dispute` and `/supplier/orders/:id/dispute` (T5-16; spec 06 §12, scope §1 WF-105, CTO D7).
// One route for intake and the case view: without `?case=` it shows the intake form (category BR-DSP-06, description,
// optional amount claimed in the order currency, `dispute_evidence` uploads per D-25 J5) for callers who may open
// (buyer Owner / Manager, `buyer.disputes.manage`; supplier Owner / Manager, `supplier.disputes.open`) inside the
// BR-DSP-04 window (the API decides: 409 outside it). After DSP-01/02 the page shows the case (`?case=DSP-…`): status
// stages, summary, decision once Resolved (WF-109 party side), the non-internal 3-way thread with reply (DSP-05/06),
// evidence from both sides with add evidence (DSP-07/08), the party timeline, and Appeal only when the API offers it
// (FF_DISPUTE_APPEAL, proposed). Hidden by ruling: the 48 h first-response target (B-31), "Request a Return Instead"
// (D-06). Amounts follow the API's `masked`. View-as sessions are read-only (writes also 403 on the server).
import { useRouter } from "next/navigation";
import { useId, useRef, useState, type ReactNode } from "react";
import { focusFirstInvalid } from "@tenzen/ui/focus";
import type { Currency, DisputeCategory, DisputeStatus, OrderStatus } from "@tenzen/shared";
import {
  Breadcrumbs,
  Button,
  Card,
  CaseThread,
  CaseTimeline,
  DateText,
  DisputeStatusBadge,
  EmptyState,
  EvidenceGallery,
  FormField,
  InlineAlert,
  MaskedAmount,
  MoneyField,
  OrderStatusBadge,
  RecordId,
  Select,
  Textarea,
  UnsavedChangesDialog,
  useToast,
  useUnsavedChangesGuard,
  type UploadItem,
} from "@tenzen/ui";
import Link from "@/components/link";
import { describeFailure as describeBase } from "@/components/shell/api-failure";
import { LoadFailure, PageSkeleton, useResource } from "@/components/supplier/states";
import { getOrder as getBuyerOrder } from "@/components/buyer/orders/api";
import { getOrder as getSupplierOrder } from "@/components/supplier/orders/api";
import {
  addPartyEvidence,
  appealDispute,
  getPartyDispute,
  openDispute,
  postPartyMessage,
  type ApiFailure,
  type ApiResult,
  type DisputeSide,
  type PartyDispute,
} from "./api";
import { TextActionDialog } from "./dialogs";
import { EvidenceForm, MessageComposer } from "./forms";
import {
  DISPUTE_CATEGORY_OPTIONS,
  categoryLabel,
  decisionLabel,
  minorForBody,
  otherSide,
  partyWindowOpen,
  toCaseEvents,
  toCaseMessage,
  toEvidenceItems,
} from "./labels";
import { DisputeStages, EvidenceUploader, Field, evidenceState } from "./parts";

const DESCRIPTION_MIN = 10;
const DESCRIPTION_MAX = 5000;
const NOTE_MAX = 1000;

export interface PartyDisputeScreenProps {
  side: DisputeSide;
  orderId: string;
  /** `?case=DSP-…`: show this case; absent → intake. */
  caseId: string | null;
  /** The caller's key to open (buyer.disputes.manage / supplier.disputes.open). */
  canOpen: boolean;
  /** View-as session: no writes offered. */
  readOnly: boolean;
  workspaceKey: string | null;
  /** FF_DISPUTE_WINDOW_EXTENDED (BR-DSP-05, proposed): only explains the window; the server decides. */
  windowExtended: boolean;
}

const orderHref = (side: DisputeSide, id: string) => `/${side}/orders/${encodeURIComponent(id)}`;
const pageHref = (side: DisputeSide, orderId: string, caseId?: string | null) =>
  `${orderHref(side, orderId)}/dispute${caseId ? `?case=${encodeURIComponent(caseId)}` : ""}`;

/** Portal wording for a failed dispute call (never blames the user; spec 10). */
export function describePartyFailure(f: ApiFailure): string {
  if (f.status === 403 && f.reason === "impersonation_read_only")
    return "You're viewing this account as staff. Changes aren't allowed in a view-as session.";
  if (f.status === 403)
    return "Your role in this company doesn't allow this. Ask your company Owner for access.";
  if (f.status === 404) return "This dispute or order is no longer available.";
  if (f.status === 409 && f.code === "invalid_state_transition")
    return f.message ?? "This can't be done in the current status. Reload to see the latest state.";
  return describeBase(f);
}

export function PartyDisputeScreen(props: PartyDisputeScreenProps) {
  const [caseId, setCaseId] = useState(props.caseId);
  const [opened, setOpened] = useState<PartyDispute | null>(null);
  const router = useRouter();
  if (caseId) {
    return (
      <PartyCase
        key={caseId}
        {...props}
        caseId={caseId}
        initial={opened && opened.id === caseId ? opened : null}
      />
    );
  }
  return (
    <Intake
      {...props}
      onOpened={(d) => {
        setOpened(d);
        setCaseId(d.id);
        router.replace(pageHref(props.side, d.order.id, d.id), { scroll: false });
      }}
    />
  );
}

// ---- Intake -----------------------------------------------------------------------------------------------------------

interface OrderBrief {
  id: string;
  status: OrderStatus;
  effectiveStatus: OrderStatus;
  hasOpenDispute: boolean;
  currency: Currency;
  total: { amountMinor: number; currency: string };
  counterparty: string;
  /** ORD-06 / SORD-02 `disputes`: the order's cases the caller may read, oldest first (T5-19). */
  disputes: { id: string; status: DisputeStatus }[];
}

async function loadOrder(side: DisputeSide, id: string): Promise<ApiResult<OrderBrief>> {
  if (side === "buyer") {
    const r = await getBuyerOrder(id);
    if (!r.ok) return r;
    const o = r.data;
    return {
      ok: true,
      data: {
        id: o.id,
        status: o.status,
        effectiveStatus: o.effectiveStatus,
        hasOpenDispute: o.hasOpenDispute,
        currency: o.currency as Currency,
        total: o.total,
        counterparty: o.supplier.name,
        disputes: o.disputes,
      },
    };
  }
  const r = await getSupplierOrder(id);
  if (!r.ok) return r;
  const o = r.data;
  return {
    ok: true,
    data: {
      id: o.id,
      status: o.status,
      effectiveStatus: o.effectiveStatus,
      hasOpenDispute: o.hasOpenDispute,
      currency: o.currency as Currency,
      total: o.total,
      counterparty: o.buyer.company.name,
      disputes: o.disputes,
    },
  };
}

function Crumbs({ side, orderId, last }: { side: DisputeSide; orderId: string; last: string }) {
  return (
    <Breadcrumbs
      linkComponent={Link}
      items={[
        { label: "Orders", href: `/${side}/orders` },
        { label: orderId, href: orderHref(side, orderId) },
        { label: last },
      ]}
    />
  );
}

function Intake({
  side,
  orderId,
  canOpen,
  readOnly,
  workspaceKey,
  windowExtended,
  onOpened,
}: PartyDisputeScreenProps & { onOpened: (d: PartyDispute) => void }) {
  const { res, reload } = useResource(() => loadOrder(side, orderId));
  const next = pageHref(side, orderId);
  if (res.state === "loading") return <PageSkeleton label="Loading the order" />;
  if (res.state === "error") {
    if (res.failure.status === 404) {
      return (
        <div data-testid="not-found">
          <EmptyState
            headingLevel={1}
            title="We couldn't find this order"
            description="It may have been removed, or the link is out of date."
            action={
              <Button asChild variant="secondary">
                <Link href={`/${side}/orders`}>Back to Orders</Link>
              </Button>
            }
          />
        </div>
      );
    }
    return (
      <LoadFailure
        failure={res.failure}
        onRetry={() => void reload()}
        resource="this order"
        next={next}
        exit={{ href: `/${side}`, label: "Go to Dashboard" }}
      />
    );
  }
  const o = res.data;
  const inWindow = partyWindowOpen(side, o.effectiveStatus, windowExtended);
  const stagesId = "dispute-stages-h";
  let blocked: ReactNode = null;
  if (readOnly) {
    blocked = (
      <InlineAlert tone="info" title="View-as session">
        Staff viewing this account can&apos;t open disputes.
      </InlineAlert>
    );
  } else if (!canOpen) {
    blocked = (
      <InlineAlert tone="info" title="Your role can't open disputes">
        {side === "supplier"
          ? "Only the company Owner or a Manager can open a dispute. You can reply and add evidence once a dispute is open."
          : "Only the company Owner or a Manager can open a dispute. Ask one of them to raise it."}
      </InlineAlert>
    );
  } else if (!inWindow) {
    blocked = (
      <InlineAlert tone="info" title="This order can't be disputed right now">
        {side === "buyer"
          ? windowExtended
            ? "Buyers can raise a dispute from Accepted until Payment Cleared."
            : "Buyers can raise a dispute while the order is In Transit or Delivered."
          : "Suppliers can raise a dispute from Accepted until Payment Cleared."}
      </InlineAlert>
    );
  }

  return (
    <div
      className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6"
      data-testid="dispute-intake"
    >
      <Crumbs side={side} orderId={o.id} last="Dispute" />
      <div className="flex flex-col gap-1">
        <h1 className="t-h1 text-ink">Raise a Dispute</h1>
        <p className="t-body-lg text-ink-muted">
          Tenzen&apos;s disputes team reviews evidence from both sides.
        </p>
      </div>
      <div className="grid gap-6 @4xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card
            as="section"
            aria-labelledby="order-h"
            className="flex flex-col gap-4"
            data-testid="dispute-order"
          >
            <h2 id="order-h" className="t-h3 text-ink">
              Order
            </h2>
            <dl className="grid gap-4 @2xl:grid-cols-3">
              <Field label="Order">
                <Link
                  href={orderHref(side, o.id)}
                  className="text-ink underline underline-offset-2"
                >
                  <RecordId id={o.id} />
                </Link>
              </Field>
              <Field label={side === "buyer" ? "Supplier" : "Buyer"}>{o.counterparty}</Field>
              <Field label="Status">
                <OrderStatusBadge
                  status={o.status}
                  effectiveStatus={o.effectiveStatus}
                  hasOpenDispute={o.hasOpenDispute}
                />
              </Field>
            </dl>
          </Card>
          {o.hasOpenDispute ? (
            <div data-testid="existing-dispute">
              <InlineAlert tone="info" title="This order already has an open dispute">
                {o.disputes.length > 0
                  ? "Open the case below to reply or add evidence. Raise a new dispute only for a different problem."
                  : "Open it from the link in your dispute notification to reply or add evidence. Raise a new dispute only for a different problem."}
              </InlineAlert>
            </div>
          ) : null}
          {o.disputes.length > 0 ? (
            <Card
              as="section"
              aria-labelledby="order-cases-h"
              className="flex flex-col gap-3"
              data-testid="order-cases"
            >
              <h2 id="order-cases-h" className="t-h3 text-ink">
                Disputes on this order
              </h2>
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {o.disputes.map((d) => (
                  <li key={d.id} className="flex flex-wrap items-center gap-2">
                    <RecordId id={d.id} />
                    <DisputeStatusBadge status={d.status} />
                    <Link
                      href={pageHref(side, o.id, d.id)}
                      className="t-body ms-auto text-ink underline underline-offset-2 max-md:inline-flex max-md:min-h-11 max-md:items-center"
                      data-testid="order-case-link"
                    >
                      Open case<span className="sr-only"> {d.id}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
          {blocked ? (
            <div data-testid="intake-blocked">{blocked}</div>
          ) : (
            <IntakeForm
              side={side}
              order={o}
              workspaceKey={workspaceKey}
              onOpened={onOpened}
              onCancelHref={orderHref(side, o.id)}
            />
          )}
        </div>
        <Card as="section" aria-labelledby={stagesId} className="flex h-fit flex-col gap-4">
          <h2 id={stagesId} className="t-h3 text-ink">
            Dispute Stages
          </h2>
          <DisputeStages status={null} headingId={stagesId} />
        </Card>
      </div>
    </div>
  );
}

function IntakeForm({
  side,
  order,
  workspaceKey,
  onOpened,
  onCancelHref,
}: {
  side: DisputeSide;
  order: OrderBrief;
  workspaceKey: string | null;
  onOpened: (d: PartyDispute) => void;
  onCancelHref: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const formId = useId();
  const [category, setCategory] = useState<DisputeCategory | "">("");
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState<bigint | null>(null);
  const [amountText, setAmountText] = useState<string | null>(null);
  const [files, setFiles] = useState<readonly UploadItem[]>([]);
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const descRef = useRef<HTMLTextAreaElement>(null);
  const changed = [
    category !== "",
    description.trim() !== "",
    amount !== null,
    files.length > 0,
    note.trim() !== "",
  ].filter(Boolean).length;
  const guard = useUnsavedChangesGuard(changed > 0 && !busy);

  const validate = () => {
    const e: Record<string, string> = {};
    if (!category) e.category = "Choose what went wrong.";
    const d = description.trim();
    if (d.length < DESCRIPTION_MIN)
      e.description = `Describe the problem in at least ${DESCRIPTION_MIN} characters.`;
    else if (d.length > DESCRIPTION_MAX)
      e.description = `Use ${DESCRIPTION_MAX.toLocaleString("en-US")} characters or fewer.`;
    if (amountText) e.amountClaimedMinor = amountText;
    else if (amount !== null && minorForBody(amount) === null)
      e.amountClaimedMinor = "Enter an amount above zero.";
    // B-105: the server refuses a claim above the order total (422 exceeds_order_total); say so before sending.
    else if (amount !== null && amount > BigInt(order.total.amountMinor))
      e.amountClaimedMinor = "The claimed amount can't be more than the order total.";
    if (note.trim().length > NOTE_MAX)
      e.evidenceNote = `Use ${NOTE_MAX.toLocaleString("en-US")} characters or fewer.`;
    return e;
  };

  const submit = async () => {
    const e = validate();
    const ev = evidenceState(files);
    setErrors(e);
    if (Object.keys(e).length) {
      setFormError("Check the highlighted fields.");
      // A11Y-4: the first highlighted field in form order (the category comes before the description).
      focusFirstInvalid(() => document.getElementById(formId));
      return;
    }
    if (ev.uploading) {
      setFormError("Wait for the files to finish uploading.");
      return;
    }
    if (ev.failed) {
      setFormError("Remove or retry the files that failed to upload.");
      return;
    }
    setBusy(true);
    setFormError(null);
    const claimed = minorForBody(amount);
    const r = await openDispute(side, order.id, {
      category: category as DisputeCategory,
      description: description.trim(),
      ...(claimed !== null ? { amountClaimedMinor: claimed } : {}),
      ...(ev.uploadIds.length ? { evidenceUploadIds: ev.uploadIds } : {}),
      ...(note.trim() ? { evidenceNote: note.trim() } : {}),
    });
    setBusy(false);
    if (r.ok) {
      toast.toast({
        tone: "success",
        title: `Dispute ${r.data.id} opened`,
        description: "The disputes team and the other party have been notified.",
      });
      onOpened(r.data);
      return;
    }
    if (r.status === 422 && r.issues.length) {
      const fe: Record<string, string> = {};
      for (const i of r.issues) {
        const k = i.path.replace(/^body\./, "").split(".")[0] ?? "";
        if (k && !fe[k]) fe[k] = i.message;
      }
      setErrors(fe);
      setFormError("Check the highlighted fields.");
      focusFirstInvalid(() => document.getElementById(formId));
      return;
    }
    setFormError(describePartyFailure(r));
  };

  return (
    <Card as="section" aria-labelledby={`${formId}-h`} className="flex flex-col gap-5">
      <h2 id={`${formId}-h`} className="t-h3 text-ink">
        What went wrong?
      </h2>
      <form
        id={formId}
        noValidate
        className="flex flex-col gap-5"
        data-testid="dispute-intake-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <FormField label="Issue category" required error={errors.category}>
          <Select
            options={DISPUTE_CATEGORY_OPTIONS}
            value={category}
            placeholder="Choose a category"
            onValueChange={(v) => {
              setCategory(v as DisputeCategory);
              setErrors(({ category: _c, ...rest }) => rest);
            }}
            invalid={!!errors.category}
            name="category"
            aria-label="Issue category"
          />
        </FormField>
        <FormField
          label="Description"
          required
          hint="What you expected, what you received, and any quantities or dates."
          error={errors.description}
        >
          <Textarea
            ref={descRef}
            name="description"
            value={description}
            rows={6}
            maxLength={DESCRIPTION_MAX}
            onChange={(e) => setDescription(e.target.value)}
            data-testid="dispute-description"
          />
        </FormField>
        <FormField
          label="Amount claimed"
          optional
          hint={
            <>
              In the order currency. Order total{" "}
              <MaskedAmount amountMinor={order.total.amountMinor} currency={order.currency} />.
            </>
          }
          error={errors.amountClaimedMinor}
        >
          <MoneyField
            name="amountClaimed"
            currency={order.currency}
            valueMinor={amount}
            onValueChange={setAmount}
            onValidityChange={setAmountText}
            invalid={!!errors.amountClaimedMinor}
            data-testid="dispute-amount"
          />
        </FormField>
        <div className="flex flex-col gap-2">
          <h3 className="t-body-strong text-ink">Evidence</h3>
          <p className="t-small text-ink-muted" id={`${formId}-ev`}>
            Photos, receiving report, packing list. JPG, PNG or WebP up to 10 MB, PDF up to 20 MB;
            up to 10 files.
          </p>
          <EvidenceUploader
            workspaceKey={workspaceKey}
            onChange={setFiles}
            resetKey={0}
            disabled={busy}
          />
        </div>
        <FormField
          label="Evidence note"
          optional
          hint="What the files show."
          error={errors.evidenceNote}
        >
          <Textarea
            name="evidenceNote"
            value={note}
            rows={2}
            maxLength={NOTE_MAX}
            onChange={(e) => setNote(e.target.value)}
            data-testid="dispute-evidence-note"
          />
        </FormField>
        <div data-testid="dispute-hold-notice">
          <InlineAlert tone="warning">
            {side === "buyer"
              ? "Opening a dispute holds the supplier's payment clearance for this order until it is resolved."
              : "Opening a dispute holds payment clearance for this order until it is resolved."}{" "}
            {/* BR-DSP-14 (B-31, approved D-31, WF-105). */}
            <span data-testid="dispute-first-response-target">Target first response: 48 hours.</span>
          </InlineAlert>
        </div>
        {formError ? (
          <p role="alert" className="t-body text-error-strong" data-testid="dispute-intake-error">
            {formError}
          </p>
        ) : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => guard.requestLeave(() => router.push(onCancelHref))}
            data-testid="dispute-cancel"
          >
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={busy} data-testid="dispute-submit">
            Submit Dispute
          </Button>
        </div>
      </form>
      <UnsavedChangesDialog
        {...guard.dialogProps}
        formName="Raise a Dispute"
        changedCount={changed}
      />
    </Card>
  );
}

// ---- Case view --------------------------------------------------------------------------------------------------------

function PartyCase({
  side,
  orderId,
  caseId,
  readOnly,
  workspaceKey,
  initial,
}: PartyDisputeScreenProps & { caseId: string; initial: PartyDispute | null }) {
  const { res, reload, set } = useResource<PartyDispute>(() =>
    initial ? Promise.resolve({ ok: true as const, data: initial }) : getPartyDispute(side, caseId),
  );
  const next = pageHref(side, orderId, caseId);
  if (res.state === "loading") return <PageSkeleton label="Loading the dispute" cards={3} />;
  if (res.state === "error") {
    if (res.failure.status === 404) {
      return (
        <div data-testid="not-found">
          <EmptyState
            headingLevel={1}
            title="We couldn't find this dispute"
            description="It may belong to another order, or the link is out of date."
            action={
              <Button asChild variant="secondary">
                <Link href={orderHref(side, orderId)}>Back to {orderId}</Link>
              </Button>
            }
          />
        </div>
      );
    }
    return (
      <LoadFailure
        failure={res.failure}
        onRetry={() => void reload()}
        resource="this dispute"
        next={next}
        exit={{ href: orderHref(side, orderId), label: "Back to the order" }}
      />
    );
  }
  return (
    <CaseView
      d={res.data}
      side={side}
      readOnly={readOnly}
      workspaceKey={workspaceKey}
      onChanged={(d) => (d ? set(d) : void reload({ quiet: true }))}
    />
  );
}

function CaseView({
  d,
  side,
  readOnly,
  workspaceKey,
  onChanged,
}: {
  d: PartyDispute;
  side: DisputeSide;
  readOnly: boolean;
  workspaceKey: string | null;
  onChanged: (d?: PartyDispute) => void;
}) {
  const toast = useToast();
  const [appealing, setAppealing] = useState(false);
  const currency = d.order.total.currency as Currency;
  const other = otherSide(side);
  const askedMe = d.status === "waiting_info" && d.infoRequestedFrom === side;
  const canReply = d.actions.reply && !readOnly;
  const canEvidence = d.actions.addEvidence && !readOnly;
  const stagesId = "dispute-stages-h";
  const infoRequested =
    d.infoRequestedAt != null || d.timeline.some((e) => e.kind === "info_requested");

  return (
    <div
      className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6"
      data-testid="dispute-case"
    >
      <Crumbs side={side} orderId={d.order.id} last={d.id} />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="t-h1 text-ink break-words">
            Dispute <RecordId id={d.id} />
          </h1>
          <p className="t-body-lg mt-1 flex flex-wrap items-center gap-2 text-ink-muted">
            <span>{categoryLabel(d.category)}</span>
            <span aria-hidden="true">·</span>
            <Link
              href={orderHref(side, d.order.id)}
              className="text-ink underline underline-offset-2"
            >
              {d.order.id}
            </Link>
            <span data-testid="dispute-status">
              <DisputeStatusBadge status={d.status} />
            </span>
          </p>
        </div>
        {d.actions.appeal && !readOnly ? (
          <Button variant="outline" onClick={() => setAppealing(true)} data-testid="dispute-appeal">
            Appeal Decision
          </Button>
        ) : null}
      </div>

      {askedMe ? (
        <div data-testid="info-requested">
          <InlineAlert tone="warning" title="Tenzen needs more information from you">
            Reply in the conversation below or add evidence
            {d.infoRequestedAt ? (
              <>
                {" "}
                (requested <DateText value={d.infoRequestedAt} />)
              </>
            ) : null}
            .
          </InlineAlert>
        </div>
      ) : d.status === "waiting_info" && d.infoRequestedFrom ? (
        <InlineAlert tone="info" title={`Waiting for information from the ${d.infoRequestedFrom}`}>
          The disputes team asked the {d.infoRequestedFrom} for more information.
        </InlineAlert>
      ) : null}
      {d.status === "open" || d.status === "investigating" || d.status === "waiting_info" ? (
        <InlineAlert tone="info">
          Payment clearance for this order is on hold until the dispute is resolved.
        </InlineAlert>
      ) : null}

      <div className="grid gap-6 @4xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-6">
          {d.decision ? (
            <Card
              as="section"
              aria-labelledby="outcome-h"
              className="flex flex-col gap-4"
              data-testid="dispute-outcome"
            >
              <h2 id="outcome-h" className="t-h3 text-ink">
                Resolution
              </h2>
              <dl className="grid gap-4 @2xl:grid-cols-3">
                <Field label="Decision" testId="dispute-decision">
                  {decisionLabel(d.decision)}
                </Field>
                {d.refundAmount ||
                d.decision === "full_refund" ||
                d.decision === "partial_refund" ? (
                  <Field label="Refund amount">
                    <MaskedAmount
                      amountMinor={d.refundAmount?.amountMinor ?? null}
                      currency={(d.refundAmount?.currency as Currency) ?? currency}
                      masked={d.masked}
                    />
                  </Field>
                ) : null}
                {d.resolvedAt ? (
                  <Field label="Resolved">
                    <DateText value={d.resolvedAt} />
                  </Field>
                ) : null}
                {d.closedAt ? (
                  <Field label="Closed">
                    <DateText value={d.closedAt} />
                  </Field>
                ) : null}
              </dl>
              {d.resolutionNotes ? (
                <div className="flex flex-col gap-1">
                  <h3 className="t-small text-ink-muted">Notes from Tenzen</h3>
                  <p className="t-body whitespace-pre-line text-ink">{d.resolutionNotes}</p>
                </div>
              ) : null}
              {d.refundAmount ? (
                <p className="t-small text-ink-muted">
                  Tenzen Finance records the refund on the order payment.
                </p>
              ) : null}
              {d.appealUntil && d.actions.appeal ? (
                <p className="t-small text-ink-muted">
                  You can appeal until <DateText value={d.appealUntil} />.
                </p>
              ) : null}
            </Card>
          ) : null}

          <Card
            as="section"
            aria-labelledby="summary-h"
            className="flex flex-col gap-4"
            data-testid="dispute-summary"
          >
            <h2 id="summary-h" className="t-h3 text-ink">
              Case Summary
            </h2>
            <dl className="grid gap-4 @2xl:grid-cols-2">
              <Field label="Issue">{categoryLabel(d.category)}</Field>
              <Field label="Opened">
                <DateText value={d.openedAt} /> by{" "}
                {d.openedBy.side === side ? "you" : `the ${d.openedBy.side}`}
                {d.openedBy.side !== side ? ` (${d.openedBy.name})` : ""}
              </Field>
              <Field label="Amount claimed" testId="dispute-claim">
                <MaskedAmount
                  amountMinor={d.amountClaimed?.amountMinor ?? null}
                  currency={(d.amountClaimed?.currency as Currency) ?? currency}
                  masked={d.masked}
                />
              </Field>
              <Field label="Order total">
                <MaskedAmount amountMinor={d.order.total.amountMinor} currency={currency} />
              </Field>
              <Field label={side === "buyer" ? "Supplier" : "Buyer"}>{d.order[other].name}</Field>
              <Field label="Order status">
                <OrderStatusBadge status={d.order.status} hasOpenDispute={d.order.hasOpenDispute} />
              </Field>
            </dl>
            <div className="flex flex-col gap-1">
              <h3 className="t-small text-ink-muted">Description</h3>
              <p
                className="t-body whitespace-pre-line break-words text-ink"
                data-testid="dispute-description"
              >
                {d.description}
              </p>
            </div>
          </Card>

          <Card
            as="section"
            aria-labelledby="thread-h"
            className="flex flex-col gap-4"
            data-testid="dispute-thread"
          >
            <h2 id="thread-h" className="t-h3 text-ink">
              Conversation
            </h2>
            <p className="t-small text-ink-muted">
              One conversation between you, the {other} and the Tenzen disputes team.
            </p>
            <CaseThread
              label={`Conversation on ${d.id}`}
              viewer="party"
              maxHeight="32rem"
              messages={d.messages.map((m) => toCaseMessage(m, side))}
              emptyTitle="No messages yet"
              emptyDescription="Messages from you, the other party and Tenzen appear here."
            />
            {canReply ? (
              <MessageComposer
                workspaceKey={workspaceKey}
                describe={describePartyFailure}
                onSend={async (body, uploadIds) => {
                  const r = await postPartyMessage(side, d.id, {
                    body,
                    ...(uploadIds.length ? { attachmentUploadIds: uploadIds } : {}),
                  });
                  if (!r.ok) return r;
                  toast.toast({ tone: "success", title: "Message sent" });
                  onChanged();
                  return null;
                }}
              />
            ) : d.status === "closed" ? (
              <p className="t-small text-ink-muted">
                This dispute is closed. The conversation is read only.
              </p>
            ) : readOnly ? (
              <p className="t-small text-ink-muted">Read only in a view-as session.</p>
            ) : null}
          </Card>

          <Card
            as="section"
            aria-labelledby="evidence-h"
            className="flex flex-col gap-4"
            data-testid="dispute-evidence"
          >
            <h2 id="evidence-h" className="t-h3 text-ink">
              Evidence ({d.evidence.length})
            </h2>
            <EvidenceGallery
              label={`Evidence on ${d.id}`}
              items={toEvidenceItems(d.evidence)}
              groupBy="party"
              headingLevel={3}
              emptyTitle="No evidence yet"
              emptyDescription="Files either party or Tenzen adds appear here."
            />
            {canEvidence ? (
              <div className="flex flex-col gap-2 border-t border-line pt-4">
                <h3 className="t-body-strong text-ink">Add Evidence</h3>
                <EvidenceForm
                  workspaceKey={workspaceKey}
                  describe={describePartyFailure}
                  onSubmit={async (uploadIds, note) => {
                    const r = await addPartyEvidence(side, d.id, {
                      uploadIds,
                      ...(note ? { note } : {}),
                    });
                    if (!r.ok) return r;
                    toast.toast({
                      tone: "success",
                      title:
                        r.data.items.length === 1
                          ? "Evidence added"
                          : `${r.data.items.length} files added`,
                    });
                    onChanged();
                    return null;
                  }}
                />
              </div>
            ) : null}
          </Card>
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          <Card as="section" aria-labelledby={stagesId} className="flex flex-col gap-4">
            <h2 id={stagesId} className="t-h3 text-ink">
              Dispute Stages
            </h2>
            <DisputeStages
              status={d.status}
              infoRequested={infoRequested}
              headingId={stagesId}
              dates={{
                open: <DateText value={d.openedAt} />,
                ...(d.infoRequestedAt
                  ? { waiting_info: <DateText value={d.infoRequestedAt} /> }
                  : {}),
                ...(d.resolvedAt ? { resolved: <DateText value={d.resolvedAt} /> } : {}),
                ...(d.closedAt ? { closed: <DateText value={d.closedAt} /> } : {}),
              }}
            />
            {d.status === "resolved" ? (
              <p className="t-small text-ink-muted" data-testid="auto-close-note">
                A resolved dispute closes automatically 7 days after resolution.
              </p>
            ) : null}
          </Card>
          <Card
            as="section"
            aria-labelledby="timeline-h"
            className="flex flex-col gap-4"
            data-testid="dispute-timeline"
          >
            <h2 id="timeline-h" className="t-h3 text-ink">
              Timeline
            </h2>
            <CaseTimeline
              entity="dispute"
              label={`Timeline of ${d.id}`}
              events={toCaseEvents(d.timeline)}
            />
          </Card>
        </div>
      </div>

      <TextActionDialog
        open={appealing}
        onOpenChange={setAppealing}
        title={`Appeal the decision on ${d.id}?`}
        description="The disputes team reopens the investigation and reviews your reason."
        confirmLabel="Send Appeal"
        field={{ label: "Reason for the appeal", min: 10, max: 2000, name: "reason" }}
        describe={describePartyFailure}
        testId="appeal-dialog"
        onConfirm={async (reason) => {
          const r = await appealDispute(side, d.id, { reason });
          if (!r.ok) return r;
          toast.toast({ tone: "success", title: "Appeal sent" });
          onChanged(r.data);
          return null;
        }}
      />
    </div>
  );
}
