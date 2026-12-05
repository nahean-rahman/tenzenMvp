"use client";
// WF-081 SLA Dashboard & Escalation Rules `/support/sla` (F-SUPP-06, D-10; SLA-01, SLA-02, SLA-04…07).
// - SLA dashboard (SLA-01, FF_SLA_ESCALATION_RULES): first-response and resolution met %, at risk, breached, per-priority
//   table and recent breaches.
// - SLA targets (SLA-02, always): BR-TKT-02 values, read-only. The wireframe's "Medium 48 hours" is BR-TKT-14 (rejected):
//   the API's 3 business days are shown. "Edit Targets" is B-101 and not built (SLA-03 stays 404).
// - Escalation rules (SLA-04…07, Super Admin `support.settings.manage`): add, edit, enable / disable, delete. Rules notify
//   the Super Admin and / or Support roles only (no "team lead" role, scope §9 D8).
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Plus } from "lucide-react";
import {
  ESCALATION_RULE_TRIGGER_VALUES,
  TICKET_CATEGORIES,
  TICKET_ESCALATION_TARGET_VALUES,
  TICKET_PRIORITY_VALUES,
  type EscalationRule,
  type EscalationRuleAction,
  type EscalationRuleTrigger,
  type SlaDashboard,
  type SupportTicketSummary,
  type TicketEscalationTarget,
  type TicketPriority,
} from "@tenzen/shared";
import {
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  DataTable,
  DateText,
  Dialog,
  EmptyState,
  FormField,
  Input,
  KpiTile,
  KpiTileGrid,
  LoadingRegion,
  RadioGroup,
  RecordId,
  Select,
  SkeletonTable,
  Switch,
  TicketPriorityBadge,
  TicketStatusBadge,
  ticketCategoryLabel,
  ticketPriorityLabel,
  useToast,
  type Column,
} from "@tenzen/ui";
import {
  createEscalationRule,
  deleteEscalationRule,
  getSlaDashboard,
  getSlaPolicies,
  listEscalationRules,
  updateEscalationRule,
  type ApiFailure,
} from "./api";
import {
  FeatureOff,
  FormError,
  ListSkeleton,
  LoadFailure,
  PageHeader,
  RequesterLine,
  SlaCell,
  Stack,
  fieldErrors,
  linkClass,
  useResource,
} from "./common";
import { ESCALATION_TEAM_LABELS, minutesText, pctText, targetText } from "./labels";
import { ruleThenText, ruleWhenText } from "./sla-rules";

const NEXT = "/support/sla";
const DAY_OPTIONS = [
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
];

export function SlaScreen({
  dashboardOn,
  canManageRules,
}: {
  /** FF_SLA_ESCALATION_RULES (SLA-01 and the rules). */
  dashboardOn: boolean;
  /** support.settings.manage (Super Admin). */
  canManageRules: boolean;
}) {
  return (
    <div className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6" data-testid="support-sla">
      <PageHeader title="SLA Dashboard & Escalations" subtitle="Service levels across all queues." />
      {dashboardOn ? (
        <SlaDashboardSection />
      ) : (
        <FeatureOff title="The SLA dashboard is switched off">
          Service-level reporting and escalation rules are not enabled on this environment. Ticket SLA indicators still work.
        </FeatureOff>
      )}
      <TargetsSection />
      {dashboardOn && canManageRules ? <RulesSection /> : null}
    </div>
  );
}

// ---- SLA-01 ------------------------------------------------------------------------------------------------------------

function SlaDashboardSection() {
  const [days, setDays] = useState(30);
  const { res, reload } = useResource(() => getSlaDashboard(days), [days]);
  return (
    <section aria-labelledby="sla-dash-title" className="flex flex-col gap-4" data-testid="sla-dashboard">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id="sla-dash-title" className="t-h3 text-ink">
          Performance
        </h2>
        <FormField label="Period" className="w-full md:w-48">
          <Select name="days" value={String(days)} onValueChange={(v) => setDays(Number(v))} options={DAY_OPTIONS} />
        </FormField>
      </div>
      {res.state === "loading" ? (
        <LoadingRegion label="Loading SLA performance" className="flex flex-col gap-4">
          <SkeletonTable rows={4} columns={5} />
        </LoadingRegion>
      ) : res.state === "error" ? (
        <LoadFailure failure={res.failure} onRetry={() => void reload()} resource="the SLA dashboard" next={NEXT} />
      ) : (
        <SlaDashboardBody d={res.data} days={days} />
      )}
    </section>
  );
}

function SlaDashboardBody({ d, days }: { d: SlaDashboard; days: number }) {
  const prioCols: Column<SlaDashboard["byPriority"][number]>[] = [
    { id: "priority", header: "Priority", mobile: "title", hideable: false, cell: (r) => <TicketPriorityBadge priority={r.priority} /> },
    { id: "open", header: "Open", mobile: "field", cell: (r) => r.open },
    { id: "atRisk", header: "At risk", mobile: "field", cell: (r) => r.atRisk },
    { id: "breached", header: "Breached", mobile: "field", cell: (r) => r.breached },
    { id: "avg", header: "Avg first response", mobile: "field", cell: (r) => minutesText(r.avgFirstResponseMinutes) },
  ];
  const breachCols: Column<SupportTicketSummary>[] = [
    {
      id: "ticket",
      header: "Ticket",
      mobile: "title",
      hideable: false,
      cell: (t) => (
        <Stack
          title={
            <Link href={`/support/tickets/${t.id}`} className={linkClass}>
              {t.subject}
            </Link>
          }
          sub={<RecordId id={t.id} />}
        />
      ),
    },
    { id: "requester", header: "Requester", mobile: "field", cell: (t) => <RequesterLine r={t.requester} /> },
    { id: "priority", header: "Priority", mobile: "field", cell: (t) => <TicketPriorityBadge priority={t.priority} /> },
    { id: "status", header: "Status", mobile: "status", cell: (t) => <TicketStatusBadge status={t.status} /> },
    { id: "sla", header: "SLA", mobile: "field", cell: (t) => <SlaCell sla={t.sla} variant="text" /> },
    { id: "assignee", header: "Assignee", showFrom: "5xl", cell: (t) => (t.assignee ? <span className="[overflow-wrap:anywhere]">{t.assignee.name}</span> : <span className="text-ink-muted">Unassigned</span>) },
  ];
  return (
    <>
      <KpiTileGrid label="SLA performance">
        <li>
          <KpiTile label="First response met" value={pctText(d.firstResponseMetPct)} hint={`Last ${days} days`} />
        </li>
        <li>
          <KpiTile label="Resolution met" value={pctText(d.resolutionMetPct)} hint={`Last ${days} days`} />
        </li>
        <li>
          <KpiTile label="At risk now" value={d.atRisk} href="/support/tickets?view=sla_at_risk" />
        </li>
        <li>
          <KpiTile label="Breached now" value={d.breached} href="/support/tickets?view=sla_at_risk" />
        </li>
      </KpiTileGrid>
      <Card className="flex min-w-0 flex-col gap-3">
        <h3 className="t-h4 text-ink">By priority</h3>
        <DataTable label="SLA by priority" columns={prioCols} rows={d.byPriority} getRowId={(r) => r.priority} getRowLabel={(r) => ticketPriorityLabel(r.priority)} manualSort tableFrom="3xl" />
      </Card>
      <Card className="flex min-w-0 flex-col gap-3" data-testid="sla-recent-breaches">
        <h3 className="t-h4 text-ink">Recent breaches</h3>
        {d.recentBreaches.length === 0 ? (
          <EmptyState headingLevel={3} title="No breaches in this period" description="Tickets that miss a target appear here." />
        ) : (
          <DataTable label="Recent SLA breaches" columns={breachCols} rows={d.recentBreaches} getRowId={(t) => t.id} getRowLabel={(t) => `${t.id} ${t.subject}`} manualSort tableFrom="3xl" />
        )}
      </Card>
    </>
  );
}

// ---- SLA-02 ------------------------------------------------------------------------------------------------------------

function TargetsSection() {
  const { res, reload } = useResource(() => getSlaPolicies(), []);
  return (
    <Card as="section" aria-labelledby="sla-targets-title" className="flex min-w-0 flex-col gap-3" data-testid="sla-targets">
      <h2 id="sla-targets-title" className="t-h3 text-ink">
        SLA Targets
      </h2>
      {res.state === "loading" ? (
        <ListSkeleton label="Loading SLA targets" columns={3} />
      ) : res.state === "error" ? (
        <LoadFailure failure={res.failure} onRetry={() => void reload()} resource="the SLA targets" next={NEXT} />
      ) : (
        <>
          <DataTable
            label="SLA targets by priority"
            columns={[
              { id: "priority", header: "Priority", mobile: "title", hideable: false, cell: (p) => <TicketPriorityBadge priority={p.priority} /> },
              { id: "first", header: "First response", mobile: "field", cell: (p) => targetText(p.firstResponseMinutes) },
              { id: "resolution", header: "Resolution", mobile: "field", cell: (p) => targetText(p.resolutionMinutes, p.resolutionBusinessDays) },
            ]}
            rows={res.data.items}
            getRowId={(p) => p.priority}
            getRowLabel={(p) => ticketPriorityLabel(p.priority)}
            manualSort
            tableFrom="2xl"
          />
          <p className="t-small text-ink-muted">
            Business hours: {res.data.calendar.days.map((d) => d.charAt(0).toUpperCase() + d.slice(1)).join(", ")}, {res.data.calendar.start}–{res.data.calendar.end} ({res.data.calendar.timezone}). Targets are fixed by the platform&apos;s support rules and can&apos;t be edited here.
          </p>
        </>
      )}
    </Card>
  );
}

// ---- SLA-04…07 ---------------------------------------------------------------------------------------------------------

function RulesSection() {
  const toast = useToast();
  const { res, reload } = useResource(() => listEscalationRules(), []);
  const [editing, setEditing] = useState<EscalationRule | "new" | null>(null);
  const [deleting, setDeleting] = useState<EscalationRule | null>(null);
  const [toggling, setToggling] = useState<string | null>(null);
  const [failure, setFailure] = useState<ApiFailure | null>(null);

  const toggle = async (r: EscalationRule, enabled: boolean) => {
    setToggling(r.id);
    setFailure(null);
    const u = await updateEscalationRule(r.id, { enabled });
    setToggling(null);
    if (!u.ok) return setFailure(u);
    toast.toast({ tone: "success", title: `${r.name} ${enabled ? "enabled" : "disabled"}` });
    void reload({ quiet: true });
  };

  return (
    <Card as="section" aria-labelledby="sla-rules-title" className="flex min-w-0 flex-col gap-4" data-testid="sla-rules">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="sla-rules-title" className="t-h3 text-ink">
          Escalation Rules
        </h2>
        <Button variant="secondary" onClick={() => setEditing("new")} data-testid="rule-add">
          <Plus aria-hidden="true" size={16} />
          Add Rule
        </Button>
      </div>
      <p className="t-small text-ink-muted">Rules run with the SLA check every few minutes, in the order shown.</p>
      <FormError failure={failure} testId="rules-error" next={NEXT} />
      {res.state === "loading" ? (
        <ListSkeleton label="Loading escalation rules" columns={4} />
      ) : res.state === "error" ? (
        <LoadFailure failure={res.failure} onRetry={() => void reload()} resource="the escalation rules" next={NEXT} />
      ) : res.data.items.length === 0 ? (
        <div data-testid="rules-empty">
          <EmptyState headingLevel={3} title="No escalation rules yet" description="Add a rule to notify or escalate when tickets near or pass their SLA." />
        </div>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0" data-testid="rules-list">
          {[...res.data.items]
            .sort((a, b) => a.position - b.position)
            .map((r) => (
              <li key={r.id} className="grid grid-cols-1 gap-3 rounded-md border border-line p-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]" data-rule={r.id}>
                <Stack title={r.name} sub={<>When: {ruleWhenText(r)}</>} />
                <p className="t-body text-ink">Then: {ruleThenText(r)}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <Switch
                    label={r.enabled ? "Enabled" : "Disabled"}
                    checked={r.enabled}
                    disabled={toggling === r.id}
                    onCheckedChange={(v) => void toggle(r, v)}
                  />
                  <Button size="sm" variant="secondary" onClick={() => setEditing(r)} data-testid={`rule-edit-${r.id}`}>
                    Edit
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setDeleting(r)} data-testid={`rule-delete-${r.id}`}>
                    Delete
                  </Button>
                </div>
                {r.updatedBy ? (
                  <p className="t-small text-ink-muted md:col-span-3">
                    Last changed by {r.updatedBy.name} on <DateText value={r.updatedAt} />
                  </p>
                ) : null}
              </li>
            ))}
        </ul>
      )}
      {editing ? (
        <RuleDialog
          rule={editing === "new" ? null : editing}
          nextPosition={res.state === "ready" ? res.data.items.reduce((m, r) => Math.max(m, r.position + 1), 0) : 0}
          onClose={() => setEditing(null)}
          onSaved={(r) => {
            setEditing(null);
            toast.toast({ tone: "success", title: `Rule "${r.name}" saved` });
            void reload({ quiet: true });
          }}
        />
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => {
          if (!o) setDeleting(null);
        }}
        title={`Delete the rule "${deleting?.name ?? ""}"?`}
        description="It stops running immediately. This can't be undone."
        confirmLabel="Delete Rule"
        tone="danger"
        onConfirm={async () => {
          if (!deleting) return;
          const r = await deleteEscalationRule(deleting.id);
          const name = deleting.name;
          setDeleting(null);
          if (!r.ok) return setFailure(r);
          toast.toast({ tone: "success", title: `Rule "${name}" deleted` });
          void reload({ quiet: true });
        }}
      />
    </Card>
  );
}

const TRIGGER_LABELS: Record<EscalationRuleTrigger, string> = {
  sla_at_risk: "SLA at risk (share of the target used)",
  sla_breached: "SLA breached",
  open_for_hours: "Open longer than a number of hours",
};
const ACTION_LABELS: Record<EscalationRuleAction, string> = {
  notify: "Notify roles",
  reassign: "Ask for a reassignment (notifies; the assignee stays)",
  escalate: "Escalate to a team",
};

function RuleDialog({
  rule,
  nextPosition,
  onClose,
  onSaved,
}: {
  rule: EscalationRule | null;
  nextPosition: number;
  onClose: () => void;
  onSaved: (r: EscalationRule) => void;
}) {
  const [name, setName] = useState(rule?.name ?? "");
  const [trigger, setTrigger] = useState<EscalationRuleTrigger>(rule?.trigger ?? "sla_at_risk");
  const [threshold, setThreshold] = useState(String(rule?.thresholdPercent ?? 75));
  const [hours, setHours] = useState(String(rule?.openForHours ?? 24));
  const [priorities, setPriorities] = useState<TicketPriority[]>(rule?.priorities ?? []);
  const [category, setCategory] = useState<string>(rule?.category ?? "any");
  const [action, setAction] = useState<EscalationRuleAction>(rule?.action ?? "notify");
  const [roles, setRoles] = useState<("super_admin" | "support")[]>(rule?.notifyRoles ?? ["support"]);
  const [team, setTeam] = useState<TicketEscalationTarget | "">(rule?.targetTeam ?? "");
  const [raise, setRaise] = useState(rule?.raisePriority ?? false);
  const [enabled, setEnabled] = useState(rule?.enabled ?? true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    const th = Number(threshold);
    const hr = Number(hours);
    if (name.trim().length < 3) errs.name = "Name the rule (at least 3 characters).";
    if (trigger === "sla_at_risk" && !(Number.isInteger(th) && th >= 1 && th <= 99)) errs.thresholdPercent = "Enter a whole percentage from 1 to 99.";
    if (trigger === "open_for_hours" && !(Number.isInteger(hr) && hr >= 1 && hr <= 720)) errs.openForHours = "Enter whole hours from 1 to 720.";
    if (action === "notify" && roles.length === 0) errs.notifyRoles = "Choose who to notify.";
    if (action === "escalate" && !team) errs.targetTeam = "Choose the team.";
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    setFailure(null);
    const common = {
      name: name.trim(),
      priorities,
      category: category === "any" ? null : (category as (typeof TICKET_CATEGORIES)[number]),
      action,
      notifyRoles: action === "notify" ? roles : [],
      raisePriority: raise,
      enabled,
    };
    const r = rule
      ? await updateEscalationRule(rule.id, {
          ...common,
          thresholdPercent: trigger === "sla_at_risk" ? th : null,
          openForHours: trigger === "open_for_hours" ? hr : null,
          targetTeam: action === "escalate" && team ? team : null,
        })
      : await createEscalationRule({
          ...common,
          trigger,
          position: nextPosition,
          ...(trigger === "sla_at_risk" ? { thresholdPercent: th } : {}),
          ...(trigger === "open_for_hours" ? { openForHours: hr } : {}),
          ...(action === "escalate" && team ? { targetTeam: team } : {}),
        });
    setBusy(false);
    if (r.ok) return onSaved(r.data);
    if (r.status === 422 && r.issues.length) return setErrors(fieldErrors(r));
    setFailure(r);
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o && !busy) onClose();
      }}
      title={rule ? `Edit rule "${rule.name}"` : "Add escalation rule"}
      description="Applied to open tickets by the SLA check. Each rule acts once per ticket."
      size="md"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="rule-form" variant="primary" loading={busy} data-testid="rule-save">
            Save Rule
          </Button>
        </>
      }
    >
      <form id="rule-form" noValidate onSubmit={submit} className="flex flex-col gap-4" data-testid="rule-form">
        <FormField label="Name" required error={errors.name}>
          <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} invalid={!!errors.name} data-testid="rule-name" />
        </FormField>
        <FormField label="When" required hint={rule ? "The trigger can't be changed. Delete the rule and add a new one instead." : undefined} error={errors.trigger}>
          <Select
            name="trigger"
            value={trigger}
            disabled={!!rule}
            onValueChange={(v) => setTrigger(v as EscalationRuleTrigger)}
            options={ESCALATION_RULE_TRIGGER_VALUES.map((t) => ({ value: t, label: TRIGGER_LABELS[t] }))}
          />
        </FormField>
        {trigger === "sla_at_risk" ? (
          <FormField label="Share of the SLA used (%)" required error={errors.thresholdPercent}>
            <Input type="number" inputMode="numeric" min={1} max={99} value={threshold} onChange={(e) => setThreshold(e.target.value)} invalid={!!errors.thresholdPercent} />
          </FormField>
        ) : null}
        {trigger === "open_for_hours" ? (
          <FormField label="Open for (hours)" required error={errors.openForHours}>
            <Input type="number" inputMode="numeric" min={1} max={720} value={hours} onChange={(e) => setHours(e.target.value)} invalid={!!errors.openForHours} />
          </FormField>
        ) : null}
        <fieldset className="flex flex-col gap-2">
          <legend className="t-small-strong text-ink">Priorities (none chosen = all)</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {TICKET_PRIORITY_VALUES.map((p) => (
              <Checkbox
                key={p}
                label={ticketPriorityLabel(p)}
                checked={priorities.includes(p)}
                onCheckedChange={(c) =>
                  setPriorities((cur) => (c === true ? TICKET_PRIORITY_VALUES.filter((x) => x === p || cur.includes(x)) : cur.filter((x) => x !== p)))
                }
              />
            ))}
          </div>
        </fieldset>
        <FormField label="Category" optional>
          <Select
            name="category"
            value={category}
            onValueChange={setCategory}
            options={[{ value: "any", label: "Any category" }, ...TICKET_CATEGORIES.map((c) => ({ value: c, label: ticketCategoryLabel(c) }))]}
          />
        </FormField>
        <FormField label="Then" required error={errors.action}>
          <RadioGroup name="action" value={action} onValueChange={(v) => setAction(v as EscalationRuleAction)} options={(["notify", "reassign", "escalate"] as const).map((a) => ({ value: a, label: ACTION_LABELS[a] }))} />
        </FormField>
        {action === "notify" ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="t-small-strong text-ink">Notify</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {(["support", "super_admin"] as const).map((r) => (
                <Checkbox
                  key={r}
                  label={r === "support" ? "Support role" : "Super Admin role"}
                  checked={roles.includes(r)}
                  onCheckedChange={(c) => setRoles((cur) => (c === true ? [...new Set([...cur, r])] : cur.filter((x) => x !== r)))}
                />
              ))}
            </div>
            {errors.notifyRoles ? (
              <p role="alert" className="t-small text-error-strong">
                {errors.notifyRoles}
              </p>
            ) : null}
          </fieldset>
        ) : null}
        {action === "escalate" ? (
          <FormField label="Team" required error={errors.targetTeam}>
            <Select
              name="targetTeam"
              placeholder="Choose a team"
              value={team || undefined}
              onValueChange={(v) => setTeam(v as TicketEscalationTarget)}
              invalid={!!errors.targetTeam}
              options={TICKET_ESCALATION_TARGET_VALUES.map((t) => ({ value: t, label: ESCALATION_TEAM_LABELS[t] }))}
            />
          </FormField>
        ) : null}
        <Switch label="Also raise the priority one level" checked={raise} onCheckedChange={setRaise} />
        <Switch label="Rule enabled" checked={enabled} onCheckedChange={setEnabled} />
        <FormError failure={failure} testId="rule-error" next={NEXT} />
      </form>
    </Dialog>
  );
}

