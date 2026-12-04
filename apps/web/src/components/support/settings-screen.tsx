"use client";
// WF-084 Support Settings & Team `/support/settings` (F-SUPP-09, D-10; SSET-01…04 behind FF_SUPPORT_SETTINGS; Super
// Admin `support.settings.manage`).
// - Team (SSET-01/02): every active staff user who works tickets, roles, queues, max load, open load, availability.
//   Queues and max load only drive automatic routing (FF_TICKET_AUTO_ROUTING, B-30). "Invite Agent" is the M1 staff
//   invite in the Admin console (AUSR), shown to holders of `admin.staff.manage`. The wireframe's 2FA column is not
//   in SupportAgent (staff 2FA is mandatory for everyone) and is not built.
// - Hours (B-30 calendar, read-only), auto-reply (sandboxed e-mail on staging, BR-NOT-18) and routing mode (SSET-03/04;
//   `auto` only with FF_TICKET_AUTO_ROUTING).
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { TICKET_CATEGORIES, type SupportAgent, type SupportSettings } from "@tenzen/shared";
import {
  Badge,
  Button,
  Card,
  Checkbox,
  DataTable,
  Dialog,
  EmptyState,
  FormField,
  Input,
  RadioGroup,
  Switch,
  Textarea,
  UnsavedChangesDialog,
  ticketCategoryLabel,
  useToast,
  useUnsavedChangesGuard,
  type Column,
} from "@tenzen/ui";
import { getSupportSettings, getSupportTeam, updateSupportAgent, updateSupportSettings, type ApiFailure } from "./api";
import { FeatureOff, FormError, ListSkeleton, LoadFailure, PageHeader, Stack, fieldErrors, useResource } from "./common";
import { humanise } from "./labels";

const NEXT = "/support/settings";
const DAY_NAMES: Record<string, string> = { sun: "Sun", mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat" };

export function SupportSettingsScreen({
  featureOn,
  canInvite,
  autoRoutingOn,
}: {
  /** FF_SUPPORT_SETTINGS */
  featureOn: boolean;
  /** admin.staff.manage: link to the staff invite. */
  canInvite: boolean;
  /** FF_TICKET_AUTO_ROUTING */
  autoRoutingOn: boolean;
}) {
  return (
    <div className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6" data-testid="support-settings">
      <PageHeader
        title="Support Settings & Team"
        subtitle="Agents, queues, hours and auto-reply."
        actions={
          featureOn && canInvite ? (
            <Button asChild variant="primary">
              <Link href="/admin/users" data-testid="settings-invite">
                Invite Agent
              </Link>
            </Button>
          ) : null
        }
      />
      {featureOn ? (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <TeamSection autoRoutingOn={autoRoutingOn} />
          <div className="flex min-w-0 flex-col gap-6">
            <SettingsSection autoRoutingOn={autoRoutingOn} />
            <Card as="section" aria-labelledby="related-title" className="flex flex-col gap-2">
              <h2 id="related-title" className="t-h4 text-ink">
                Related
              </h2>
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                <li>
                  <Link href="/support/sla" className="t-body inline-flex min-h-11 items-center underline-offset-2 hover:underline md:min-h-8">
                    SLA Targets
                  </Link>
                </li>
                <li>
                  <Link href="/support/tickets?view=queue" className="t-body inline-flex min-h-11 items-center underline-offset-2 hover:underline md:min-h-8">
                    Queue Routing
                  </Link>
                </li>
              </ul>
            </Card>
          </div>
        </div>
      ) : (
        <FeatureOff title="Support settings are switched off">
          Team queues, auto-reply and routing settings are not enabled on this environment. Tickets are assigned manually.
        </FeatureOff>
      )}
    </div>
  );
}

// ---- Team (SSET-01/02) -----------------------------------------------------------------------------------------------

function TeamSection({ autoRoutingOn }: { autoRoutingOn: boolean }) {
  const toast = useToast();
  const { res, reload } = useResource(() => getSupportTeam(), []);
  const [editing, setEditing] = useState<SupportAgent | null>(null);
  const columns: Column<SupportAgent>[] = [
    { id: "agent", header: "Agent", mobile: "title", hideable: false, cell: (a) => <Stack title={a.user.name} sub={a.user.email} /> },
    { id: "roles", header: "Role", mobile: "field", cell: (a) => a.roles.map(humanise).join(", ") },
    {
      id: "queues",
      header: "Queues",
      mobile: "field",
      cell: (a) => (a.queues.length ? a.queues.map(ticketCategoryLabel).join(", ") : <span className="text-ink-muted">All</span>),
    },
    { id: "max", header: "Max load", mobile: "field", cell: (a) => a.maxLoad ?? <span className="text-ink-muted">No limit</span> },
    { id: "open", header: "Open", mobile: "field", cell: (a) => a.openTickets },
    {
      id: "status",
      header: "Status",
      mobile: "status",
      cell: (a) => <Badge tone={a.available ? "success" : "neutral"}>{a.available ? "Available" : "Away"}</Badge>,
    },
  ];
  return (
    <Card as="section" aria-labelledby="team-title" className="flex min-w-0 flex-col gap-4" data-testid="settings-team">
      <h2 id="team-title" className="t-h3 text-ink">
        Team
      </h2>
      {!autoRoutingOn ? (
        <p className="t-small text-ink-muted">Queues and max load are saved now and take effect when automatic routing is switched on.</p>
      ) : null}
      {res.state === "loading" ? (
        <ListSkeleton label="Loading the team" columns={6} />
      ) : res.state === "error" ? (
        <LoadFailure failure={res.failure} onRetry={() => void reload()} resource="the support team" next={NEXT} />
      ) : res.data.items.length === 0 ? (
        <EmptyState headingLevel={3} title="No agents yet" description="Staff with a role that works tickets appear here." />
      ) : (
        <DataTable
          label="Support team"
          columns={columns}
          rows={res.data.items}
          getRowId={(a) => a.user.id}
          getRowLabel={(a) => a.user.name}
          manualSort
          tableFrom="4xl"
          // Row actions render in both the table and the 375/768 card view (WF-084: Edit on every layout).
          rowActions={(a) => (
            <Button size="sm" variant="ghost" onClick={() => setEditing(a)} aria-label={`Edit ${a.user.name}`} data-testid={`agent-edit-${a.user.id}`}>
              Edit
            </Button>
          )}
        />
      )}
      {editing ? (
        <AgentDialog
          agent={editing}
          onClose={() => setEditing(null)}
          onSaved={(a) => {
            setEditing(null);
            toast.toast({ tone: "success", title: `${a.user.name} updated` });
            void reload({ quiet: true });
          }}
        />
      ) : null}
    </Card>
  );
}

function AgentDialog({
  agent,
  onClose,
  onSaved,
}: {
  agent: SupportAgent;
  onClose: () => void;
  onSaved: (a: SupportAgent) => void;
}) {
  const [queues, setQueues] = useState<string[]>(agent.queues);
  const [maxLoad, setMaxLoad] = useState(agent.maxLoad === null ? "" : String(agent.maxLoad));
  const [available, setAvailable] = useState(agent.available);
  const [error, setError] = useState<string | null>(null);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const n = maxLoad.trim() === "" ? null : Number(maxLoad);
    if (n !== null && !(Number.isInteger(n) && n >= 1 && n <= 500)) return setError("Enter a whole number from 1 to 500, or leave it empty for no limit.");
    setError(null);
    setBusy(true);
    setFailure(null);
    const r = await updateSupportAgent(agent.user.id, {
      queues: queues as (typeof TICKET_CATEGORIES)[number][],
      maxLoad: n,
      available,
    });
    setBusy(false);
    if (r.ok) return onSaved(r.data);
    const fe = fieldErrors(r);
    if (r.status === 422 && fe.maxLoad) return setError(fe.maxLoad);
    setFailure(r);
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o && !busy) onClose();
      }}
      title={`Edit ${agent.user.name}`}
      description="Queues limit which categories automatic routing sends to this agent. Leave all unticked for every category."
      size="md"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="agent-form" variant="primary" loading={busy} data-testid="agent-save">
            Save Agent
          </Button>
        </>
      }
    >
      <form id="agent-form" noValidate onSubmit={submit} className="flex flex-col gap-4" data-testid="agent-form">
        <fieldset className="flex flex-col gap-2">
          <legend className="t-small-strong text-ink">Queues</legend>
          <div className="grid grid-cols-1 gap-x-4 gap-y-1 md:grid-cols-2">
            {TICKET_CATEGORIES.map((c) => (
              <Checkbox
                key={c}
                label={ticketCategoryLabel(c)}
                checked={queues.includes(c)}
                onCheckedChange={(v) => setQueues((cur) => (v === true ? TICKET_CATEGORIES.filter((x) => x === c || cur.includes(x)) : cur.filter((x) => x !== c)))}
              />
            ))}
          </div>
        </fieldset>
        <FormField label="Max load" optional hint="Open tickets (Assigned + Pending) at most. Empty = no limit." error={error}>
          <Input type="number" inputMode="numeric" min={1} max={500} value={maxLoad} onChange={(e) => setMaxLoad(e.target.value)} invalid={!!error} data-testid="agent-max-load" />
        </FormField>
        <Switch label="Available for new tickets" checked={available} onCheckedChange={setAvailable} />
        <FormError failure={failure} testId="agent-error" next={NEXT} />
      </form>
    </Dialog>
  );
}

// ---- Hours, auto-reply, routing (SSET-03/04) -------------------------------------------------------------------------

function SettingsSection({ autoRoutingOn }: { autoRoutingOn: boolean }) {
  const { res, reload, set } = useResource(() => getSupportSettings(), []);
  if (res.state === "loading")
    return (
      <Card>
        <ListSkeleton label="Loading support settings" columns={2} />
      </Card>
    );
  if (res.state === "error")
    return (
      <Card>
        <LoadFailure failure={res.failure} onRetry={() => void reload()} resource="the support settings" next={NEXT} />
      </Card>
    );
  return <SettingsForm key={JSON.stringify(res.data)} s={res.data} autoRoutingOn={autoRoutingOn} onSaved={set} />;
}

function SettingsForm({
  s,
  autoRoutingOn,
  onSaved,
}: {
  s: SupportSettings;
  autoRoutingOn: boolean;
  onSaved: (s: SupportSettings) => void;
}) {
  const toast = useToast();
  const [enabled, setEnabled] = useState(s.autoReply.enabled);
  const [subject, setSubject] = useState(s.autoReply.subject ?? "");
  const [body, setBody] = useState(s.autoReply.body ?? "");
  const [mode, setMode] = useState(s.routing.mode);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty =
    enabled !== s.autoReply.enabled || subject !== (s.autoReply.subject ?? "") || body !== (s.autoReply.body ?? "") || mode !== s.routing.mode;
  const { dialogProps } = useUnsavedChangesGuard(dirty && !busy);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (enabled && !subject.trim()) errs.subject = "Write the auto-reply subject.";
    if (enabled && !body.trim()) errs.body = "Write the auto-reply text.";
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    setFailure(null);
    const r = await updateSupportSettings({
      autoReply: { enabled, subject: subject.trim() || null, body: body.trim() || null },
      routing: { mode },
    });
    setBusy(false);
    if (r.ok) {
      onSaved(r.data);
      toast.toast({ tone: "success", title: "Support settings saved" });
      return;
    }
    if (r.status === 422 && r.issues.length) return setErrors(fieldErrors(r));
    setFailure(r);
  };

  return (
    <Card as="section" aria-labelledby="hours-title" className="flex min-w-0 flex-col gap-4" data-testid="settings-hours">
      <h2 id="hours-title" className="t-h3 text-ink">
        Hours &amp; Auto-reply
      </h2>
      <div className="flex flex-col gap-1">
        <h3 className="t-small-strong text-ink">Business hours</h3>
        <p className="t-body text-ink" data-testid="settings-hours-text">
          {s.hours.days.map((d) => DAY_NAMES[d] ?? d).join(", ")}, {s.hours.start}–{s.hours.end} ({s.hours.timezone})
        </p>
        <p className="t-small text-ink-muted">SLA clocks run in these hours. They are fixed for V1.</p>
      </div>
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        <Switch label="Send an auto-reply when a ticket is created" checked={enabled} onCheckedChange={setEnabled} />
        {enabled ? (
          <>
            <FormField label="Subject" required error={errors.subject || errors["autoReply.subject"]}>
              <Input value={subject} maxLength={160} onChange={(e) => setSubject(e.target.value)} invalid={!!errors.subject} data-testid="settings-autoreply-subject" />
            </FormField>
            <FormField label="Message" required error={errors.body || errors["autoReply.body"]} hint="On staging, e-mails go to the sandbox, never to real customers.">
              <Textarea rows={5} maxLength={5000} value={body} onChange={(e) => setBody(e.target.value)} invalid={!!errors.body} data-testid="settings-autoreply-body" />
            </FormField>
          </>
        ) : null}
        <FormField label="Routing" error={errors.mode || errors["routing.mode"]} hint={autoRoutingOn ? undefined : "Automatic routing is not available yet. Tickets are assigned manually."}>
          <RadioGroup
            name="routing"
            value={mode}
            onValueChange={(v) => setMode(v as "manual" | "auto")}
            options={[
              { value: "manual", label: "Manual assignment" },
              { value: "auto", label: "Automatic routing", disabled: !autoRoutingOn },
            ]}
          />
        </FormField>
        <FormError failure={failure} testId="settings-error" next={NEXT} />
        <div>
          <Button type="submit" variant="primary" loading={busy} disabled={!dirty} data-testid="settings-save">
            Save Settings
          </Button>
        </div>
      </form>
      <UnsavedChangesDialog {...dialogProps} formName="Support settings" />
    </Card>
  );
}

