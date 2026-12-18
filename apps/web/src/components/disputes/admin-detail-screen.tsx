"use client";
// WF-073 / WF-107 `/admin/disputes/:id` (T5-16; spec 06 §12; D-13 one implementation) with WF-108 (`?tab=mediation`)
// and WF-109 (`?tab=resolution`) as tabs of the same case. ADSP-02 detail: summary (order, parties, issue, claim and
// clearance held, masked per BR-FIN-11), evidence from both sides (+ staff evidence, ADSP-12), the staff timeline
// (staff-only rows tagged), the 3-way thread with internal notes (ADSP-10/11, BR-DSP-07; per-party channels, proposals
// and the 3-day party deadline are B-31 and not built). Case actions follow the API's `actions`
// (`admin.disputes.manage`: Super Admin, Disputes): assign (ADSP-03), start investigation (ADSP-04), request
// information naming the party (ADSP-05), resume (ADSP-06), escalate with a reason (ADSP-07; the Super Admin picker
// only with FF_ESCALATION_ROUTING, B-96), record the resolution (ADSP-08: BR-DSP-09 decision, notes, refund amount for
// refunds ≤ order total) and close (ADSP-09). Resolution notices (BR-NOT-12) are sent by the server; this page says
// who receives them.
import Link from "next/link";
import { useId, useState } from "react";
import type { Currency, DisputeDecision } from "@tenzen/shared";
import {
  Badge,
  Breadcrumbs,
  Button,
  Card,
  CaseThread,
  CaseTimeline,
  DateText,
  Dialog,
  DisputeStatusBadge,
  EvidenceGallery,
  FormField,
  InlineAlert,
  MaskedAmount,
  MoneyField,
  OrderStatusBadge,
  PaymentStatusBadge,
  RadioGroup,
  RecordId,
  Select,
  Skeleton,
  Textarea,
  UnsavedChangesDialog,
  useToast,
  useUnsavedChangesGuard,
  tapTarget,
} from "@tenzen/ui";
import { describeFailure } from "@/components/admin/common/api";
import {
  DetailSkeleton,
  LoadFailure,
  PageHeader,
  useResource,
  type Resource,
} from "@/components/admin/common/ui";
import { LinkTabs } from "@/components/admin/orders/shared";
import {
  addAdminDisputeEvidence,
  assignDispute,
  closeDispute,
  escalateDispute,
  getAdminDispute,
  listAdminDisputeMessages,
  listDisputeAssignees,
  listSuperAdmins,
  postAdminDisputeMessage,
  requestDisputeInfo,
  resolveDispute,
  resumeDispute,
  setDisputePriority,
  startInvestigation,
  type AdminDispute,
  type ApiFailure,
  type ApiResult,
  type DisputeMessagePage,
  type StaffOption,
} from "./api";
import { DISPUTE_TABS, disputeHref, type DisputeTab } from "./views";
import { TextActionDialog } from "./dialogs";
import { EvidenceForm, MessageComposer } from "./forms";
import {
  DISPUTE_DECISION_OPTIONS,
  ageText,
  categoryLabel,
  decisionLabel,
  decisionNeedsRefund,
  minorForBody,
  toCaseEvents,
  toCaseMessage,
  toEvidenceItems,
} from "./labels";
import { DisputeStages, Field } from "./parts";

const TAB_LABEL: Record<DisputeTab, string> = {
  case: "Evidence & Timeline",
  mediation: "Mediation",
  resolution: "Resolution",
};

type Message = DisputeMessagePage["items"][number];

/** All pages of ADSP-10 (oldest first), at most 10 × 100 messages. */
async function loadAllMessages(id: string): Promise<ApiResult<Message[]>> {
  const all: Message[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 10; i++) {
    const r = await listAdminDisputeMessages(id, cursor);
    if (!r.ok) return r;
    all.push(...r.data.items);
    if (!r.data.nextCursor) break;
    cursor = r.data.nextCursor;
  }
  return { ok: true, data: all };
}

const describe = (f: ApiFailure) => describeFailure(f);

export function AdminDisputeScreen({
  id,
  tab,
  escalationRouting,
  fromSupport = false,
}: {
  id: string;
  tab: DisputeTab;
  /** FF_ESCALATION_ROUTING (B-96): escalation picks a Super Admin. */
  escalationRouting: boolean;
  /** UX-10: a Support agent's breadcrumb starts at the Support console. */
  fromSupport?: boolean;
}) {
  const { res, reload, set } = useResource(() => getAdminDispute(id), [id]);
  const msgs = useResource(() => loadAllMessages(id), [id]);
  if (res.state === "loading") return <DetailSkeleton label="Loading dispute" />;
  if (res.state === "error") {
    return (
      <LoadFailure
        failure={res.failure}
        onRetry={() => void reload()}
        resource="this dispute"
        next={disputeHref(id, tab)}
        headingLevel={1}
        notFoundExit={{ href: "/admin/disputes", label: "Back to Disputes" }}
      />
    );
  }
  const d = res.data;
  const refresh = (next?: AdminDispute) => {
    if (next) set(next);
    else void reload({ quiet: true });
    void msgs.reload({ quiet: true });
  };
  return (
    <div
      className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6"
      data-testid="dispute-detail"
    >
      <PageHeader
        breadcrumb={
          <Breadcrumbs
            linkComponent={Link}
            items={[
              ...(fromSupport ? [{ label: "Support console", href: "/support" }] : []),
              { label: "Disputes", href: "/admin/disputes" },
              { label: d.id },
            ]}
          />
        }
        title={d.id}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <span>{categoryLabel(d.category)}</span>
            <span aria-hidden="true">·</span>
            <Link
              href={`/admin/orders/${encodeURIComponent(d.order.id)}`}
              className="text-ink underline underline-offset-2"
            >
              {d.order.id}
            </Link>
            <span aria-hidden="true">·</span>
            <span>
              {d.buyer.name} vs {d.supplier.name}
            </span>
            <span data-testid="dispute-status">
              <DisputeStatusBadge status={d.status} />
            </span>
            {d.escalated ? (
              <Badge tone="error" data-testid="dispute-escalated">
                Escalated
              </Badge>
            ) : null}
          </span>
        }
      />
      <LinkTabs
        label="Dispute sections"
        testId="dispute-tabs"
        current={tab}
        items={DISPUTE_TABS.map((t) => ({
          value: t,
          label: TAB_LABEL[t],
          href: disputeHref(d.id, t),
        }))}
      />
      {d.otherOpenDisputeIds.length ? (
        <InlineAlert tone="info" title="Other open disputes on this order">
          <span className="flex flex-wrap gap-2">
            {d.otherOpenDisputeIds.map((o) => (
              <Link key={o} href={disputeHref(o)} className="underline underline-offset-2">
                {o}
              </Link>
            ))}
          </span>
        </InlineAlert>
      ) : null}
      <div className="grid gap-6 @4xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-6">
          {tab === "case" ? (
            <CaseTab d={d} messages={msgs.res} onChanged={refresh} />
          ) : tab === "mediation" ? (
            <MediationTab
              d={d}
              messages={msgs.res}
              onRetry={() => void msgs.reload()}
              onChanged={refresh}
            />
          ) : (
            <ResolutionTab d={d} onChanged={refresh} />
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <StatusCard d={d} onChanged={refresh} />
          <ActionsCard
            d={d}
            onChanged={refresh}
            escalationRouting={escalationRouting}
            onMediationTab={tab === "mediation"}
          />
        </div>
      </div>
    </div>
  );
}

// ---- Side: status rail and actions ------------------------------------------------------------------------------------

const PRIORITY_OPTIONS = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
] as const;

/**
 * BR-DSP-14 (B-31, approved D-31, ungated): the priority Disputes staff set (ADSP-14; editable while they may assign,
 * i.e. `admin.disputes.manage` on an open dispute) and the 48 h first-response target (WF-105).
 */
function TriageFields({ d, onChanged }: { d: AdminDispute; onChanged: (next?: AdminDispute) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const priority = d.priority ?? "medium";
  const label = PRIORITY_OPTIONS.find((o) => o.value === priority)?.label ?? priority;
  const due = d.firstResponseDue ? new Date(d.firstResponseDue) : null;
  const [renderedAt] = useState(() => Date.now());
  const overdue = !!due && due.getTime() < renderedAt && (d.status === "open" || d.status === "investigating");
  const change = async (v: string) => {
    if (v === priority) return;
    setBusy(true);
    const r = await setDisputePriority(d.id, v as "low" | "medium" | "high");
    setBusy(false);
    if (!r.ok) {
      toast.toast({ tone: "error", title: "Couldn't change the priority", description: describeFailure(r) });
      return;
    }
    toast.toast({ tone: "success", title: `Priority set to ${PRIORITY_OPTIONS.find((o) => o.value === v)?.label ?? v}` });
    onChanged(r.data);
  };
  return (
    <>
      <Field label="Priority" testId="dispute-priority">
        {d.actions.assign ? (
          <Select
            name="priority"
            aria-label="Priority"
            value={priority}
            onValueChange={(v) => void change(v)}
            disabled={busy}
            options={PRIORITY_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
            data-testid="dispute-priority-select"
          />
        ) : (
          <span data-testid="dispute-priority-value">{label}</span>
        )}
      </Field>
      {due ? (
        <Field label="First response due" testId="dispute-first-response">
          <DateText value={d.firstResponseDue!} />
          <span className="t-small block text-ink-muted">Target: 48 hours from opening</span>
          {overdue ? <Badge tone="warning">Overdue</Badge> : null}
        </Field>
      ) : null}
    </>
  );
}

function StatusCard({ d, onChanged }: { d: AdminDispute; onChanged: (next?: AdminDispute) => void }) {
  const hid = useId();
  return (
    <Card
      as="section"
      aria-labelledby={hid}
      className="flex flex-col gap-4"
      data-testid="dispute-status-rail"
    >
      <h2 id={hid} className="t-h3 text-ink">
        Status
      </h2>
      <DisputeStages
        status={d.status}
        infoRequested={d.infoRequestedAt != null}
        headingId={hid}
        dates={{
          open: <DateText value={d.openedAt} />,
          ...(d.investigationStartedAt
            ? { investigating: <DateText value={d.investigationStartedAt} /> }
            : {}),
          ...(d.infoRequestedAt ? { waiting_info: <DateText value={d.infoRequestedAt} /> } : {}),
          ...(d.resolvedAt ? { resolved: <DateText value={d.resolvedAt} /> } : {}),
          ...(d.closedAt ? { closed: <DateText value={d.closedAt} /> } : {}),
        }}
      />
      <dl className="grid gap-3">
        <Field label="Owner" testId="dispute-owner">
          {d.owner ? d.owner.name : <span className="text-ink-muted">Unassigned</span>}
          {d.assignedAt ? (
            <span className="t-small block text-ink-muted">
              since <DateText value={d.assignedAt} />
            </span>
          ) : null}
        </Field>
        <TriageFields d={d} onChanged={onChanged} />
        <Field label="Age">{ageText(d.openedAt)}</Field>
        {d.status === "waiting_info" && d.infoRequestedFrom ? (
          <Field label="Waiting for">The {d.infoRequestedFrom}</Field>
        ) : null}
        {d.escalation ? (
          <Field label="Escalated" testId="dispute-escalation">
            <DateText value={d.escalation.at} />
            {d.escalation.by ? ` by ${d.escalation.by.name}` : ""}
            {d.escalation.to ? ` to ${d.escalation.to.name}` : ""}
            <span className="t-small block whitespace-pre-line text-ink-muted">
              {d.escalation.reason}
            </span>
          </Field>
        ) : null}
      </dl>
      {d.status === "resolved" ? (
        <p className="t-small text-ink-muted">
          A resolved dispute closes automatically 7 days after resolution.
        </p>
      ) : null}
    </Card>
  );
}

type Pending = null | "assign" | "start" | "request" | "resume" | "escalate" | "close";

function ActionsCard({
  d,
  onChanged,
  escalationRouting,
  onMediationTab,
}: {
  d: AdminDispute;
  onChanged: (next?: AdminDispute) => void;
  escalationRouting: boolean;
  /** UX-12: the link to the mediation workspace is not offered while it is the open tab. */
  onMediationTab: boolean;
}) {
  const toast = useToast();
  const hid = useId();
  const [pending, setPending] = useState<Pending>(null);
  const [party, setParty] = useState<"buyer" | "supplier" | "">("");
  const [escalateTo, setEscalateTo] = useState("");
  const [superAdmins, setSuperAdmins] = useState<StaffOption[] | null>(null);
  const a = d.actions;
  const any =
    a.assign ||
    a.startInvestigation ||
    a.requestInfo ||
    a.resume ||
    a.escalate ||
    a.resolve ||
    a.close;

  const done = (r: ApiResult<AdminDispute>, title: string) => {
    if (!r.ok) return r;
    toast.toast({ tone: "success", title });
    onChanged(r.data);
    return null;
  };
  const close = (o: boolean) => {
    if (!o) {
      setPending(null);
      setParty("");
      setEscalateTo("");
    }
  };

  return (
    <Card
      as="section"
      aria-labelledby={hid}
      className="flex flex-col gap-3"
      data-testid="dispute-actions"
    >
      <h2 id={hid} className="t-h3 text-ink">
        Case Actions
      </h2>
      {!any ? (
        <p className="t-small text-ink-muted" data-testid="no-actions">
          {d.status === "closed"
            ? "This dispute is closed."
            : "No case actions are available to your role at this stage."}
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {a.assign ? (
            <Button
              variant="outline"
              onClick={() => setPending("assign")}
              data-testid="action-assign"
            >
              {d.owner ? "Reassign Owner" : "Assign Owner"}
            </Button>
          ) : null}
          {a.startInvestigation ? (
            <Button
              variant="primary"
              onClick={() => setPending("start")}
              data-testid="action-start"
            >
              Start Investigation
            </Button>
          ) : null}
          {a.requestInfo ? (
            <Button
              variant="outline"
              onClick={() => setPending("request")}
              data-testid="action-request-info"
            >
              Request Information
            </Button>
          ) : null}
          {a.resume ? (
            <Button
              variant="outline"
              onClick={() => setPending("resume")}
              data-testid="action-resume"
            >
              Resume Investigation
            </Button>
          ) : null}
          {a.resolve ? (
            <Button asChild variant="primary">
              <Link href={disputeHref(d.id, "resolution")} data-testid="action-resolve">
                Record Resolution
              </Link>
            </Button>
          ) : null}
          {a.escalate ? (
            <Button
              variant="outline"
              onClick={() => {
                setPending("escalate");
                if (escalationRouting && superAdmins === null)
                  void listSuperAdmins().then((r) => setSuperAdmins(r.ok ? r.data : []));
              }}
              data-testid="action-escalate"
            >
              Escalate to Super Admin
            </Button>
          ) : null}
          {a.close ? (
            <Button
              variant="outline"
              onClick={() => setPending("close")}
              data-testid="action-close"
            >
              Close Dispute
            </Button>
          ) : null}
        </div>
      )}
      {onMediationTab ? null : (
        <Button asChild variant="ghost" size="sm" className="self-start">
          <Link href={disputeHref(d.id, "mediation")}>Open Mediation Workspace</Link>
        </Button>
      )}

      {pending === "assign" ? (
        <AssignDialog
          d={d}
          onClose={() => setPending(null)}
          onConfirm={async (ownerId, name) =>
            done(await assignDispute(d.id, { ownerId }), `${d.id} assigned to ${name}`)
          }
        />
      ) : null}
      <TextActionDialog
        open={pending === "start"}
        onOpenChange={close}
        title={`Start investigating ${d.id}?`}
        description="The case moves to Investigating. Both parties are told the case is being reviewed."
        confirmLabel="Start Investigation"
        field={{
          label: "Note",
          hint: "Recorded on the case timeline.",
          min: 0,
          max: 2000,
          name: "note",
        }}
        describe={describe}
        testId="start-dialog"
        onConfirm={async (note) =>
          done(await startInvestigation(d.id, note ? { note } : {}), `${d.id} is now Investigating`)
        }
      />
      <TextActionDialog
        open={pending === "request"}
        onOpenChange={close}
        title={`Request information on ${d.id}`}
        description="The case moves to Waiting for Information. The party you choose gets your message in the conversation and a notice."
        confirmLabel="Send Request"
        field={{ label: "What do you need?", min: 3, max: 5000, name: "message" }}
        precheck={() => (party ? null : "Choose who to ask.")}
        describe={describe}
        testId="request-info-dialog"
        onConfirm={async (message) => {
          if (!party) return null;
          return done(
            await requestDisputeInfo(d.id, { from: party, message }),
            `Information requested from the ${party}`,
          );
        }}
      >
        <FormField label="Ask" required>
          <RadioGroup
            options={[
              { value: "buyer", label: `Buyer (${d.buyer.name})` },
              { value: "supplier", label: `Supplier (${d.supplier.name})` },
            ]}
            value={party}
            onValueChange={(v) => setParty(v as "buyer" | "supplier")}
            name="from"
          />
        </FormField>
      </TextActionDialog>
      <TextActionDialog
        open={pending === "resume"}
        onOpenChange={close}
        title={`Resume investigating ${d.id}?`}
        description="The case moves back to Investigating."
        confirmLabel="Resume Investigation"
        field={{
          label: "Note",
          hint: "For example, what was received.",
          min: 0,
          max: 2000,
          name: "note",
        }}
        describe={describe}
        testId="resume-dialog"
        onConfirm={async (note) =>
          done(await resumeDispute(d.id, note ? { note } : {}), `${d.id} is Investigating again`)
        }
      />
      <TextActionDialog
        open={pending === "escalate"}
        onOpenChange={close}
        title={`Escalate ${d.id}?`}
        description={
          escalationRouting
            ? "The Super Admin you choose is assigned and every Super Admin is notified. The status does not change."
            : "The escalation is recorded on the case for Super Admin review. The status does not change. A case can be escalated once."
        }
        confirmLabel="Escalate"
        field={{ label: "Reason", hint: "Staff only.", min: 3, max: 1000, name: "reason" }}
        precheck={() => (escalationRouting && !escalateTo ? "Choose a Super Admin." : null)}
        describe={describe}
        testId="escalate-dialog"
        onConfirm={async (reason) =>
          done(
            await escalateDispute(d.id, {
              reason,
              ...(escalationRouting && escalateTo ? { escalateToId: escalateTo } : {}),
            }),
            `${d.id} escalated`,
          )
        }
      >
        {escalationRouting ? (
          <FormField label="Escalate to" required>
            {superAdmins === null ? (
              <Skeleton className="h-10 w-full" />
            ) : (
              <Select
                options={superAdmins.map((s) => ({ value: s.id, label: s.name }))}
                value={escalateTo}
                placeholder="Choose a Super Admin"
                onValueChange={setEscalateTo}
                aria-label="Escalate to"
              />
            )}
          </FormField>
        ) : null}
      </TextActionDialog>
      <TextActionDialog
        open={pending === "close"}
        onOpenChange={close}
        title={`Close ${d.id}?`}
        description="Closing ends the case. The conversation becomes read only."
        confirmLabel="Close Dispute"
        field={{ label: "Note", min: 0, max: 2000, name: "note" }}
        describe={describe}
        testId="close-dialog"
        onConfirm={async (note) =>
          done(await closeDispute(d.id, note ? { note } : {}), `${d.id} closed`)
        }
      />
    </Card>
  );
}

function AssignDialog({
  d,
  onClose,
  onConfirm,
}: {
  d: AdminDispute;
  onClose: () => void;
  onConfirm: (ownerId: string, name: string) => Promise<ApiFailure | null>;
}) {
  const { res, reload } = useResource(() => listDisputeAssignees(), []);
  const [owner, setOwner] = useState(d.owner?.id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const formId = useId();
  const options = res.state === "ready" ? res.data : [];
  const submit = async () => {
    const pick = options.find((o) => o.id === owner);
    if (!pick) {
      setError("Choose who owns the case.");
      return;
    }
    setBusy(true);
    setError(null);
    const f = await onConfirm(pick.id, pick.name);
    setBusy(false);
    if (!f) onClose();
    else setError(describe(f));
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o && !busy) onClose();
      }}
      title={d.owner ? `Reassign ${d.id}` : `Assign ${d.id}`}
      description="Only Super Admin and Disputes staff can own a dispute."
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            loading={busy}
            data-testid="assign-dialog-confirm"
          >
            Assign
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        className="flex flex-col gap-4"
        data-testid="assign-dialog"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {res.state === "loading" ? (
          <Skeleton className="h-10 w-full" />
        ) : res.state === "error" ? (
          <InlineAlert
            tone="error"
            title="We couldn't load the staff list"
            action={
              <Button size="sm" variant="outline" onClick={() => void reload()}>
                Try Again
              </Button>
            }
          >
            {describeFailure(res.failure, "load")}
          </InlineAlert>
        ) : options.length === 0 ? (
          <p className="t-body text-ink-muted">
            No active Super Admin or Disputes staff to assign.
          </p>
        ) : (
          <FormField label="Owner" required error={error}>
            <Select
              options={options.map((o) => ({ value: o.id, label: o.name }))}
              value={owner}
              placeholder="Choose a staff member"
              onValueChange={(v) => {
                setOwner(v);
                setError(null);
              }}
              aria-label="Owner"
            />
          </FormField>
        )}
        {error && res.state !== "ready" ? (
          <p role="alert" className="t-body text-error-strong">
            {error}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}

// ---- Case tab (WF-073 / WF-107) ---------------------------------------------------------------------------------------

type MessagesRes = Resource<Message[]>;

function CaseTab({
  d,
  messages,
  onChanged,
}: {
  d: AdminDispute;
  messages: MessagesRes;
  onChanged: (next?: AdminDispute) => void;
}) {
  const toast = useToast();
  const currency = d.orderContext.total.currency as Currency;
  const notes = messages.state === "ready" ? messages.data.filter((m) => m.internal) : [];
  return (
    <>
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
          <Field label="Order">
            <Link
              href={`/admin/orders/${encodeURIComponent(d.order.id)}`}
              className="text-ink underline underline-offset-2"
            >
              <RecordId id={d.order.id} />
            </Link>
            <span className="mt-1 block">
              <OrderStatusBadge
                status={d.orderContext.status}
                hasOpenDispute={d.orderContext.hasOpenDispute}
              />
            </span>
          </Field>
          <Field label="Order total">
            <MaskedAmount amountMinor={d.orderContext.total.amountMinor} currency={currency} />
          </Field>
          <Field label="Buyer">
            {d.buyer.name}
            <span className="t-small block text-ink-muted">{d.buyer.id}</span>
          </Field>
          <Field label="Supplier">
            {d.supplier.name}
            <span className="t-small block text-ink-muted">{d.supplier.id}</span>
          </Field>
          <Field label="Issue">
            {categoryLabel(d.category)}
            <span className="t-small block text-ink-muted">
              Opened by the {d.openedBy} on <DateText value={d.openedAt} />
            </span>
          </Field>
          <Field label="Claim" testId="dispute-claim">
            <MaskedAmount
              amountMinor={d.amountAtStake?.amountMinor ?? null}
              currency={(d.amountAtStake?.currency as Currency) ?? currency}
              masked={d.masked}
            />
          </Field>
          <Field label="Clearance held" testId="dispute-clearance-held">
            <MaskedAmount
              amountMinor={d.clearanceHeld?.amountMinor ?? null}
              currency={(d.clearanceHeld?.currency as Currency) ?? currency}
              masked={d.masked}
            />
          </Field>
          <Field label="Payment" testId="dispute-payment">
            {d.payment ? (
              <span className="flex flex-col gap-1">
                <PaymentStatusBadge status={d.payment.status} />
                {d.payment.hold ? (
                  <span className="t-small text-ink-muted">
                    {d.payment.hold.source === "dispute"
                      ? "Held by an open dispute"
                      : "Held by Finance"}{" "}
                    since <DateText value={d.payment.hold.heldAt} />
                  </span>
                ) : null}
              </span>
            ) : (
              <span className="text-ink-muted">No payment record yet</span>
            )}
          </Field>
        </dl>
        <div className="flex flex-col gap-1">
          <h3 className="t-small text-ink-muted">Description</h3>
          <p className="t-body whitespace-pre-line break-words text-ink">{d.description}</p>
        </div>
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
          emptyDescription="Files the buyer, the supplier or staff add appear here."
        />
        {d.actions.addEvidence ? (
          <div className="flex flex-col gap-2 border-t border-line pt-4">
            <h3 className="t-body-strong text-ink">Add Staff Evidence</h3>
            <EvidenceForm
              workspaceKey={null}
              describe={describe}
              onSubmit={async (uploadIds, note) => {
                const r = await addAdminDisputeEvidence(d.id, {
                  uploadIds,
                  ...(note ? { note } : {}),
                });
                if (!r.ok) return r;
                toast.toast({ tone: "success", title: "Evidence added" });
                onChanged();
                return null;
              }}
            />
          </div>
        ) : null}
      </Card>

      <Card
        as="section"
        aria-labelledby="notes-h"
        className="flex flex-col gap-3"
        data-testid="dispute-internal-notes"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="notes-h" className="t-h3 text-ink">
            Internal Notes
          </h2>
          <Link
            href={disputeHref(d.id, "mediation")}
            className={`t-small text-brand-orange-ink underline underline-offset-2 ${tapTarget}`}
          >
            Add a note in Mediation
          </Link>
        </div>
        {messages.state === "loading" ? (
          <Skeleton className="h-16 w-full" />
        ) : messages.state === "error" ? (
          <p className="t-small text-ink-muted">
            Notes couldn&apos;t be loaded. Open the Mediation tab to try again.
          </p>
        ) : notes.length === 0 ? (
          <p className="t-small text-ink-muted">No internal notes yet. Only staff see them.</p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {notes.map((n) => (
              <li key={n.id} className="rounded-md border border-line bg-slate-teal-50 p-3">
                <p className="t-body whitespace-pre-line break-words text-ink">{n.body}</p>
                <p className="t-small mt-1 text-ink-muted">
                  {n.author.name} · <DateText value={n.createdAt} />
                </p>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card
        as="section"
        aria-labelledby="timeline-h"
        className="flex flex-col gap-4"
        data-testid="dispute-timeline"
      >
        <h2 id="timeline-h" className="t-h3 text-ink">
          Case Timeline
        </h2>
        <CaseTimeline
          entity="dispute"
          label={`Timeline of ${d.id}`}
          showVisibility
          events={toCaseEvents(d.timeline)}
        />
      </Card>
    </>
  );
}

// ---- Mediation tab (WF-108) -------------------------------------------------------------------------------------------

function MediationTab({
  d,
  messages,
  onRetry,
  onChanged,
}: {
  d: AdminDispute;
  messages: MessagesRes;
  onRetry: () => void;
  onChanged: (next?: AdminDispute) => void;
}) {
  const toast = useToast();
  return (
    <Card
      as="section"
      aria-labelledby="mediation-h"
      className="flex flex-col gap-4"
      data-testid="dispute-mediation"
    >
      <div className="flex flex-col gap-1">
        <h2 id="mediation-h" className="t-h3 text-ink">
          Mediation Workspace
        </h2>
        <p className="t-small text-ink-muted">
          One conversation between the buyer, the supplier and Tenzen. Internal notes are visible to
          staff only.
        </p>
      </div>
      <CaseThread
        label={`Conversation on ${d.id}`}
        viewer="staff"
        maxHeight="36rem"
        messages={
          messages.state === "ready" ? messages.data.map((m) => toCaseMessage(m, "staff")) : []
        }
        loading={messages.state === "loading"}
        error={messages.state === "error" ? describeFailure(messages.failure, "load") : null}
        {...(messages.state === "error" && messages.failure.requestId
          ? { errorRef: messages.failure.requestId }
          : {})}
        onRetry={onRetry}
        emptyTitle="No messages yet"
        emptyDescription="Write to both parties or add an internal note."
      />
      {d.actions.message ? (
        <MessageComposer
          workspaceKey={null}
          allowInternal
          label="Message to both parties"
          describe={describe}
          testId="staff-composer"
          onSend={async (body, uploadIds, internal) => {
            const r = await postAdminDisputeMessage(d.id, {
              body,
              ...(internal ? { internal: true } : {}),
              ...(uploadIds.length ? { attachmentUploadIds: uploadIds } : {}),
            });
            if (!r.ok) return r;
            toast.toast({
              tone: "success",
              title: internal ? "Internal note added" : "Message sent",
            });
            onChanged();
            return null;
          }}
        />
      ) : (
        <p className="t-small text-ink-muted">
          {d.status === "closed"
            ? "This dispute is closed. The conversation is read only."
            : "Read only for your role."}
        </p>
      )}
    </Card>
  );
}

// ---- Resolution tab (WF-109) ------------------------------------------------------------------------------------------

function ResolutionTab({
  d,
  onChanged,
}: {
  d: AdminDispute;
  onChanged: (next?: AdminDispute) => void;
}) {
  const currency = d.orderContext.total.currency as Currency;
  return (
    <>
      {d.decision ? (
        <Card
          as="section"
          aria-labelledby="outcome-h"
          className="flex flex-col gap-4"
          data-testid="dispute-outcome"
        >
          <h2 id="outcome-h" className="t-h3 text-ink">
            Resolution Outcome
          </h2>
          <dl className="grid gap-4 @2xl:grid-cols-2">
            <Field label="Decision" testId="dispute-decision">
              {decisionLabel(d.decision)}
            </Field>
            <Field label="Refund amount" testId="dispute-refund">
              {decisionNeedsRefund(d.decision) ? (
                <MaskedAmount
                  amountMinor={d.refundAmount?.amountMinor ?? null}
                  currency={(d.refundAmount?.currency as Currency) ?? currency}
                  masked={d.masked}
                />
              ) : (
                "No refund"
              )}
            </Field>
            {d.decidedBy ? <Field label="Decided by">{d.decidedBy.name}</Field> : null}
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
              <h3 className="t-small text-ink-muted">Notes shared with both parties</h3>
              <p className="t-body whitespace-pre-line break-words text-ink">{d.resolutionNotes}</p>
            </div>
          ) : null}
          {decisionNeedsRefund(d.decision) ? (
            <p className="t-small text-ink-muted">
              Finance records the refund on the order payment. There is no credit note.
            </p>
          ) : null}
        </Card>
      ) : d.actions.resolve ? (
        <ResolveForm d={d} currency={currency} onChanged={onChanged} />
      ) : (
        <div data-testid="resolve-unavailable">
          <InlineAlert tone="info" title="No decision recorded yet">
            {d.status === "open"
              ? "Start the investigation before recording a decision."
              : "Only Super Admin and Disputes staff record decisions, while the case is Investigating or Waiting for Information."}
          </InlineAlert>
        </div>
      )}
      <NoticesCard />
    </>
  );
}

function NoticesCard() {
  const rows: { who: string; how: string }[] = [
    { who: "Buyer", how: "Email + in-app" },
    { who: "Supplier", how: "Email + in-app" },
    { who: "Disputes team", how: "In-app" },
  ];
  return (
    <Card
      as="section"
      aria-labelledby="notices-h"
      className="flex flex-col gap-3"
      data-testid="dispute-notices"
    >
      <h2 id="notices-h" className="t-h3 text-ink">
        Notifications
      </h2>
      <p className="t-small text-ink-muted">
        Sent automatically when the case is resolved or closed. Buyer and supplier members receive
        email according to their notification settings.
      </p>
      <dl className="grid gap-2">
        {rows.map((r) => (
          <div
            key={r.who}
            className="flex flex-wrap justify-between gap-2 border-b border-line pb-2 last:border-0"
          >
            <dt className="t-body text-ink">{r.who}</dt>
            <dd className="t-small text-ink-muted">{r.how}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

function ResolveForm({
  d,
  currency,
  onChanged,
}: {
  d: AdminDispute;
  currency: Currency;
  onChanged: (next?: AdminDispute) => void;
}) {
  const toast = useToast();
  const formId = useId();
  const [decision, setDecision] = useState<DisputeDecision | "">("");
  const [notes, setNotes] = useState("");
  const [refund, setRefund] = useState<bigint | null>(null);
  const [refundText, setRefundText] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const needsRefund = decision !== "" && decisionNeedsRefund(decision);
  const total = BigInt(d.orderContext.total.amountMinor);
  const changed = [decision !== "", notes.trim() !== "", refund !== null].filter(Boolean).length;
  const guard = useUnsavedChangesGuard(changed > 0 && !busy);

  const validate = () => {
    const e: Record<string, string> = {};
    if (!decision) e.decision = "Choose a decision.";
    const n = notes.trim();
    if (n.length < 3) e.notes = "Explain the decision in at least 3 characters.";
    else if (n.length > 5000) e.notes = "Use 5,000 characters or fewer.";
    if (needsRefund) {
      if (refundText) e.refundAmountMinor = refundText;
      else if (refund === null || minorForBody(refund) === null)
        e.refundAmountMinor = "Enter the refund amount.";
      else if (refund > total)
        e.refundAmountMinor = "The refund can't be more than the order total.";
    }
    return e;
  };

  const send = async () => {
    setBusy(true);
    const r = await resolveDispute(d.id, {
      decision: decision as DisputeDecision,
      notes: notes.trim(),
      ...(needsRefund && refund !== null ? { refundAmountMinor: minorForBody(refund)! } : {}),
    });
    setBusy(false);
    if (r.ok) {
      toast.toast({
        tone: "success",
        title: `${d.id} resolved`,
        description: "Both parties have been notified.",
      });
      setConfirming(false);
      onChanged(r.data);
      return;
    }
    setConfirming(false);
    if (r.status === 422 && r.issues.length) {
      const fe: Record<string, string> = {};
      for (const i of r.issues) {
        const k = i.path.replace(/^body\./, "").split(".")[0] ?? "";
        if (k && !fe[k]) fe[k] = i.message;
      }
      setErrors(fe);
    }
    setFormError(describe(r));
  };

  return (
    <Card
      as="section"
      aria-labelledby={`${formId}-h`}
      className="flex flex-col gap-4"
      data-testid="resolve-form"
    >
      <h2 id={`${formId}-h`} className="t-h3 text-ink">
        Record Resolution
      </h2>
      <form
        id={formId}
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          const v = validate();
          setErrors(v);
          if (Object.keys(v).length) {
            setFormError("Check the highlighted fields.");
            return;
          }
          setFormError(null);
          setConfirming(true);
        }}
      >
        <FormField label="Decision" required error={errors.decision}>
          <RadioGroup
            name="decision"
            options={DISPUTE_DECISION_OPTIONS}
            value={decision}
            onValueChange={(v) => {
              setDecision(v as DisputeDecision);
              setErrors(({ decision: _d, refundAmountMinor: _r, ...rest }) => rest);
            }}
          />
        </FormField>
        {needsRefund ? (
          <FormField
            label="Refund amount"
            required
            hint={
              <>
                Up to the order total of{" "}
                <MaskedAmount amountMinor={d.orderContext.total.amountMinor} currency={currency} />.
                {decision === "full_refund" ? " A full refund is normally the order total." : ""}
              </>
            }
            error={errors.refundAmountMinor}
          >
            <MoneyField
              name="refundAmount"
              currency={currency}
              valueMinor={refund}
              onValueChange={setRefund}
              onValidityChange={setRefundText}
              invalid={!!errors.refundAmountMinor}
              data-testid="resolve-refund"
            />
          </FormField>
        ) : null}
        <FormField
          label="Resolution notes"
          required
          hint="Shared with the buyer and the supplier in the resolution notice."
          error={errors.notes}
        >
          <Textarea
            name="notes"
            value={notes}
            rows={5}
            maxLength={5000}
            onChange={(e) => setNotes(e.target.value)}
            data-testid="resolve-notes"
          />
        </FormField>
        {formError ? (
          <p role="alert" className="t-body text-error-strong" data-testid="resolve-error">
            {formError}
          </p>
        ) : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="submit" variant="primary" data-testid="resolve-submit">
            Resolve &amp; Notify
          </Button>
        </div>
      </form>
      <Dialog
        open={confirming}
        onOpenChange={(o) => {
          if (!o && !busy) setConfirming(false);
        }}
        title={`Resolve ${d.id}?`}
        description={
          <>
            Decision: {decision ? decisionLabel(decision) : "—"}
            {needsRefund && refund !== null ? (
              <>
                {" "}
                · refund <MaskedAmount amountMinor={refund} currency={currency} />
              </>
            ) : null}
            . The case moves to Resolved, both parties are notified, and the dispute hold on the
            payment is released when no other dispute on the order is open.
          </>
        }
        size="sm"
        alert
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirming(false)} disabled={busy}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={busy}
              onClick={() => void send()}
              data-testid="resolve-confirm"
            >
              Resolve &amp; Notify
            </Button>
          </>
        }
      />
      <UnsavedChangesDialog
        {...guard.dialogProps}
        formName="Record Resolution"
        changedCount={changed}
      />
    </Card>
  );
}
