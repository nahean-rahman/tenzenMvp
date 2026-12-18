"use client";
// WF-077 Agent Dashboard `/support` (spec 07 "Support dashboard"; TKT-01). KPIs (Open, Unassigned, SLA at risk, SLA
// breached, Resolved today, Avg first response, CSAT placeholder), my queue (top 10 by SLA urgency), tickets by
// category (bar), volume trend (line) and "Escalations awaiting me" (B-96: listed, nobody is routed while
// FF_ESCALATION_ROUTING is off). Live data only; every tile links to the matching ticket view.
import Link from "next/link";
import { useState } from "react";
import { Plus } from "lucide-react";
import type { SupportDashboard } from "@tenzen/shared";
import {
  BarChart,
  Button,
  Card,
  DataTable,
  DateText,
  EmptyState,
  KpiTile,
  KpiTileGrid,
  LineChart,
  LoadingRegion,
  RecordId,
  Select,
  Skeleton,
  SkeletonTable,
  TicketPriorityBadge,
  TicketStatusBadge,
  ticketCategoryLabel,
  type Column,
  tapTarget,
} from "@tenzen/ui";
import { getSupportDashboard } from "./api";
import { LoadFailure, PageHeader, RequesterLine, SlaCell, Stack, linkClass, useResource } from "./common";
import { ESCALATION_TEAM_LABELS, dayLabel, minutesText } from "./labels";

const NEXT = "/support";
type Row = SupportDashboard["myQueue"][number];
type Escalation = SupportDashboard["escalationsAwaitingMe"][number];

const DAY_OPTIONS = [
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
];

function greeting(now: Date): string {
  const h = now.getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

export function SupportDashboardScreen({
  firstName,
  canCreate,
}: {
  firstName: string;
  /** support.tickets.manage: "New Ticket" (TKT-03). */
  canCreate: boolean;
}) {
  const [days, setDays] = useState(30);
  const { res, reload } = useResource(() => getSupportDashboard(days), [days]);
  const [hello] = useState(() => greeting(new Date()));

  const header = (
    <PageHeader
      title={`${hello}, ${firstName}`}
      subtitle="Your ticket queue, SLAs and escalations."
      actions={
        <>
          <Button asChild variant="outline">
            <Link href="/support/tickets?view=my_open" data-testid="dashboard-my-tickets">
              My Tickets
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/support/tickets" data-testid="dashboard-all-tickets">
              All Tickets
            </Link>
          </Button>
          {canCreate ? (
            <Button asChild variant="primary">
              <Link href="/support/tickets/new" data-testid="dashboard-new-ticket">
                <Plus aria-hidden="true" size={16} />
                New Ticket
              </Link>
            </Button>
          ) : null}
        </>
      }
    />
  );

  if (res.state === "loading")
    return (
      <div className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6" data-testid="support-dashboard">
        {header}
        <LoadingRegion label="Loading the support dashboard" className="flex flex-col gap-6">
          <div data-testid="page-loading" className="flex flex-col gap-6">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {Array.from({ length: 7 }, (_, i) => (
                <Skeleton key={i} className="h-24 w-full" />
              ))}
            </div>
            <SkeletonTable rows={5} columns={5} />
          </div>
        </LoadingRegion>
      </div>
    );
  if (res.state === "error")
    return (
      <div className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6" data-testid="support-dashboard">
        {header}
        <LoadFailure failure={res.failure} onRetry={() => void reload()} resource="the support dashboard" next={NEXT} />
      </div>
    );

  const d = res.data;
  const k = d.kpis;
  const columns: Column<Row>[] = [
    {
      id: "ticket",
      header: "Ticket",
      hideable: false,
      mobile: "title",
      cell: (t) => (
        <Stack
          title={
            <Link href={`/support/tickets/${t.id}`} className={linkClass} data-testid={`queue-ticket-${t.id}`}>
              {t.subject}
            </Link>
          }
          sub={<RecordId id={t.id} />}
        />
      ),
    },
    { id: "requester", header: "Requester", mobile: "field", cell: (t) => <RequesterLine r={t.requester} /> },
    { id: "priority", header: "Priority", mobile: "field", cell: (t) => <TicketPriorityBadge priority={t.priority} /> },
    { id: "sla", header: "SLA", mobile: "field", cell: (t) => <SlaCell sla={t.sla} /> },
    { id: "status", header: "Status", mobile: "status", cell: (t) => <TicketStatusBadge status={t.status} /> },
  ];

  return (
    <div className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6" data-testid="support-dashboard">
      {header}

      <KpiTileGrid label="Ticket KPIs">
        <li>
          <KpiTile label="Open" value={k.open} href="/support/tickets" hint="Not yet resolved" />
        </li>
        <li>
          <KpiTile label="Unassigned" value={k.unassigned} href="/support/tickets?view=unassigned" />
        </li>
        <li>
          <KpiTile label="SLA at risk" value={k.slaAtRisk} href="/support/tickets?view=sla_at_risk" hint="25% or less of the target left" />
        </li>
        <li>
          <KpiTile label="SLA breached" value={k.slaBreached} href="/support/tickets?view=sla_at_risk" hint="Past the target" />
        </li>
        <li>
          <KpiTile label="Resolved today" value={k.resolvedToday} href="/support/tickets?view=resolved_7d" />
        </li>
        <li>
          <KpiTile label="Avg first response" value={minutesText(k.avgFirstResponseMinutes)} hint={`Last ${days} days`} />
        </li>
        <li>
          <KpiTile label="CSAT" value="—" hint="Not collected yet" />
        </li>
      </KpiTileGrid>

      <div className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card as="section" aria-labelledby="my-queue-title" className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="my-queue-title" className="t-h3 text-ink">
              My queue
            </h2>
            <Link href="/support/tickets?view=my_open" className={`t-small ${linkClass} ${tapTarget}`}>
              View all my tickets
            </Link>
          </div>
          {d.myQueue.length === 0 ? (
            <div data-testid="my-queue-empty">
              <EmptyState
                headingLevel={3}
                title="No tickets in this view. Nice work."
                description="Tickets assigned to you appear here, most urgent SLA first."
              />
            </div>
          ) : (
            <div data-testid="my-queue">
              <DataTable
                label="My queue, most urgent SLA first"
                columns={columns}
                rows={d.myQueue}
                getRowId={(t) => t.id}
                getRowLabel={(t) => `${t.id} ${t.subject}`}
                manualSort
                columnToggle={false}
                tableFrom="3xl"
              />
            </div>
          )}
        </Card>

        <Card as="section" aria-labelledby="escalations-title" className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="escalations-title" className="t-h3 text-ink">
              Escalations awaiting me
            </h2>
            <Link href="/support/tickets?view=escalated" className={`t-small ${linkClass} ${tapTarget}`}>
              All escalations
            </Link>
          </div>
          <EscalationList items={d.escalationsAwaitingMe} />
        </Card>
      </div>

      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="t-h3 text-ink">Volume</h2>
        <label className="flex items-center gap-2">
          <span className="t-small text-ink-muted">Period</span>
          <Select
            aria-label="Period"
            options={DAY_OPTIONS}
            value={String(days)}
            onValueChange={(v) => setDays(Number(v))}
          />
        </label>
      </div>
      <div className="grid min-w-0 gap-6 lg:grid-cols-2">
        <Card className="min-w-0">
          <BarChart
            title="Open tickets by category"
            headingLevel={3}
            data={d.byCategory
              .filter((c) => c.open > 0)
              .map((c) => ({
                label: ticketCategoryLabel(c.category),
                value: c.open,
                href: `/support/tickets?category=${c.category}`,
              }))}
            emptyText="No open tickets."
          />
        </Card>
        <Card className="min-w-0">
          <LineChart
            title="Created vs resolved"
            description={`Per day, last ${days} days`}
            headingLevel={3}
            xLabels={d.trend.map((p) => dayLabel(p.date))}
            series={[
              { name: "Created", values: d.trend.map((p) => p.created) },
              { name: "Resolved", values: d.trend.map((p) => p.resolved) },
            ]}
            emptyText="No tickets in this period."
          />
        </Card>
      </div>
    </div>
  );
}

function EscalationList({ items }: { items: readonly Escalation[] }) {
  if (items.length === 0)
    return (
      <p className="t-body text-ink-muted" data-testid="escalations-empty">
        No open escalations on your tickets.
      </p>
    );
  return (
    <ul className="m-0 flex list-none flex-col gap-3 p-0" data-testid="escalations-awaiting">
      {items.map((e) => (
        <li key={e.id} className="flex flex-col gap-1 rounded-md border border-line p-3">
          <Link href={`/support/tickets/${e.ticket.id}`} className={`t-body-strong ${linkClass}`}>
            {e.ticket.subject}
          </Link>
          <span className="t-small text-ink-muted">
            <RecordId id={e.ticket.id} /> · To {ESCALATION_TEAM_LABELS[e.targetTeam]} · <DateText value={e.createdAt} />
          </span>
          <span className="t-small break-words text-ink">{e.reason}</span>
        </li>
      ))}
    </ul>
  );
}
