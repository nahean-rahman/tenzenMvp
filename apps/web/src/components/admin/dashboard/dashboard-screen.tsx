"use client";
// WF-058 Admin Dashboard `/admin` (06 §2; F-ADM-22; ADASH-01; M5 scope §9 D11). Every number comes from ADASH-01's
// live queries (BR-ADM-02); the metric definitions are BR-ADM-17 (B-100). Amounts arrive masked (null + `masked`) for
// staff without `admin.finance.amounts.view` and show as "Hidden" (BR-FIN-11). Scope rulings: no "past the
// 3-business-day target" alert (no rule), no Returns & Refunds / Carriers links (D-06, D-02). Currency: ADASH-01 reports
// USD only (orders.fx_rate_to_usd), so the 06 §2 currency filter is a fixed "USD" label, not a control.
import { usePathname, useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { AlertTriangle, ArrowRight, FileWarning, ShieldAlert, Wrench } from "lucide-react";
import {
  BarChart,
  Button,
  Card,
  CardHeader,
  EmptyState,
  FormField,
  InlineAlert,
  KpiTile,
  KpiTileGrid,
  LineChart,
  MaskedAmount,
  SegmentedControl,
  DatePicker,
  countryName,
  getStatus,
  tapTarget,
} from "@tenzen/ui";
import { DASHBOARD_RANGE_VALUES, type DashboardRange } from "@tenzen/shared";
import Link from "@/components/link";
import { LoadFailure, PageHeader, useResource } from "@/components/admin/common/ui";
import { getAdminDashboard, type AdminDashboard } from "./api";
import { actionLabel, actorRoleLabel, dateTime, entityTypeLabel, monthLabel, spansYears, usdWhole } from "./format";

/** Which linked queues the caller may open (hiding is a courtesy; every page checks again). */
export interface DashboardLinks {
  users: boolean;
  suppliers: boolean;
  verification: boolean;
  moderation: boolean;
  trade: boolean;
  orders: boolean;
  shipments: boolean;
  disputes: boolean;
  finance: boolean;
  tickets: boolean;
  audit: boolean;
}

const RANGE_LABEL: Record<DashboardRange, string> = {
  "7d": "7 days",
  "30d": "30 days",
  "90d": "90 days",
  custom: "Custom",
};

const ALERT_COPY: Record<
  AdminDashboard["alerts"][number]["kind"],
  { text: (n: number) => string; action: string; icon: ReactNode }
> = {
  settlement_failed: {
    text: (n) => `${n} settlement ${n === 1 ? "payout has" : "payouts have"} failed.`,
    action: "Review Settlements",
    icon: <AlertTriangle aria-hidden="true" size={16} />,
  },
  document_expiring: {
    text: (n) => `${n} supplier ${n === 1 ? "document is" : "documents are"} expiring soon.`,
    action: "Open Verification",
    icon: <FileWarning aria-hidden="true" size={16} />,
  },
  unusual_activity: {
    text: (n) => `${n} open ${n === 1 ? "flag hit needs" : "flag hits need"} review (flagging rules).`,
    action: "Open Moderation",
    icon: <ShieldAlert aria-hidden="true" size={16} />,
  },
  job_failed: {
    text: (n) => `${n} scheduled ${n === 1 ? "job run has" : "job runs have"} failed.`,
    action: "View Audit Logs",
    icon: <Wrench aria-hidden="true" size={16} />,
  },
};

/** Alert link → whether the caller may open it. */
function alertAllowed(link: string, links: DashboardLinks): boolean {
  if (link.startsWith("/admin/finance")) return links.finance;
  if (link.startsWith("/admin/verification")) return links.verification;
  if (link.startsWith("/admin/moderation")) return links.moderation;
  if (link.startsWith("/admin/audit")) return links.audit;
  return true;
}

export interface DashboardInitial {
  range: DashboardRange;
  from: string | null;
  to: string | null;
}

export function AdminDashboardScreen({
  firstName,
  amountsMasked,
  initial,
  links,
}: {
  firstName: string;
  /** Whether ADASH-01 masks amounts for this caller (same server rule); used until the response says so itself. */
  amountsMasked: boolean;
  initial: DashboardInitial;
  links: DashboardLinks;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [applied, setApplied] = useState<DashboardInitial>(initial);
  const [draft, setDraft] = useState({ from: initial.from ?? "", to: initial.to ?? "" });
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [mode, setMode] = useState<DashboardRange>(initial.range);
  const dash = useResource(() => getAdminDashboard(applied), [applied]);

  const syncUrl = (q: DashboardInitial) => {
    const p = new URLSearchParams();
    if (q.range !== "30d") p.set("range", q.range);
    if (q.range === "custom" && q.from) p.set("from", q.from);
    if (q.range === "custom" && q.to) p.set("to", q.to);
    const s = p.toString();
    router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
  };

  const pickRange = (v: string) => {
    const r = v as DashboardRange;
    setMode(r);
    setRangeError(null);
    if (r === "custom") return; // applied with the dates below
    const next = { range: r, from: null, to: null };
    setApplied(next);
    syncUrl(next);
  };

  const applyCustom = (e: FormEvent) => {
    e.preventDefault();
    if (!draft.from || !draft.to) {
      setRangeError("Choose both a start and an end date.");
      return;
    }
    if (draft.from > draft.to) {
      setRangeError("The end date must not be before the start date.");
      return;
    }
    setRangeError(null);
    const next = { range: "custom" as const, from: draft.from, to: draft.to };
    setApplied(next);
    syncUrl(next);
  };

  const res = dash.res;
  const data = res.state === "ready" ? res.data : null;
  const loading = res.state === "loading";
  const next = pathname;

  return (
    <div className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-8" data-testid="admin-dashboard">
      <PageHeader
        title="Command Center"
        subtitle={`Welcome back, ${firstName}. Platform-wide governance and performance insights.`}
      />

      <section aria-labelledby="dash-range" className="flex flex-col gap-3">
        <h2 id="dash-range" className="sr-only">
          Date range
        </h2>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <SegmentedControl
            label="Date range"
            size="sm"
            options={DASHBOARD_RANGE_VALUES.map((v) => ({ value: v, label: RANGE_LABEL[v] }))}
            value={mode}
            onValueChange={pickRange}
          />
          <p className="t-small text-ink-muted" data-testid="dash-currency">
            Amounts in USD
            {data ? ` · ${dateTime(data.range.from).split(",")[0]} – ${dateTime(data.range.to).split(",")[0]}` : ""}
          </p>
        </div>
        {mode === "custom" ? (
          <form
            onSubmit={applyCustom}
            noValidate
            className="flex flex-wrap items-end gap-3"
            data-testid="dash-custom-range"
          >
            <FormField label="From" className="w-full md:w-48">
              <DatePicker value={draft.from} onValueChange={(v) => setDraft((d) => ({ ...d, from: v }))} />
            </FormField>
            <FormField label="To" className="w-full md:w-48">
              <DatePicker value={draft.to} onValueChange={(v) => setDraft((d) => ({ ...d, to: v }))} />
            </FormField>
            <Button type="submit" variant="secondary" data-testid="dash-apply-range">
              Apply Range
            </Button>
            {rangeError ? (
              <p role="alert" className="t-small w-full text-error-strong" data-testid="dash-range-error">
                {rangeError}
              </p>
            ) : null}
          </form>
        ) : null}
      </section>

      {res.state === "error" ? (
        res.failure.status === 422 ? (
          <InlineAlert tone="error" title="We couldn't use this date range">
            {res.failure.issues[0]?.message ?? "Choose a range of at most 366 days."}
          </InlineAlert>
        ) : (
          <LoadFailure
            failure={res.failure}
            onRetry={() => void dash.reload()}
            resource="the Admin dashboard"
            next={next}
          />
        )
      ) : (
        <DashboardBody
          data={data}
          masked={data ? data.masked : amountsMasked}
          loading={loading}
          links={links}
          onRetry={() => void dash.reload()}
        />
      )}
    </div>
  );
}

function DashboardBody({
  data,
  masked,
  loading,
  links,
  onRetry,
}: {
  data: AdminDashboard | null;
  masked: boolean;
  loading: boolean;
  links: DashboardLinks;
  onRetry: () => void;
}) {
  const m = data?.marketplace;
  const a = data?.attention;
  const href = (ok: boolean, h: string) => (ok ? { href: h } : {});
  const tile = (label: string, value: number | undefined, extra: Partial<Parameters<typeof KpiTile>[0]> = {}) => (
    <li>
      <KpiTile label={label} value={value ?? 0} loading={loading} linkComponent={Link} {...extra} />
    </li>
  );

  const months = data?.charts.grossTradeValue.map((g) => g.month) ?? [];
  const withYear = spansYears(months);
  const statusBars = data
    ? Object.entries(data.charts.ordersByStatus)
        .filter(([, n]) => (n ?? 0) > 0)
        .map(([s, n]) => ({
          label: getStatus("order", s).label,
          value: n ?? 0,
          ...(links.orders ? { href: `/admin/orders?status=${s}` } : {}),
        }))
    : [];

  return (
    <>
      {masked ? (
        <div data-testid="dash-masked-notice">
          <InlineAlert tone="info" title="Amounts are hidden for your role">
            Gross trade value and clearance amounts need the Finance amounts permission. Counts are shown in full.
          </InlineAlert>
        </div>
      ) : null}

      <section aria-labelledby="dash-marketplace" className="flex flex-col gap-3" data-testid="dash-marketplace">
        <h2 id="dash-marketplace" className="t-h3 text-ink">
          Marketplace
        </h2>
        <KpiTileGrid label="Marketplace totals">
          {tile("Total buyers", m?.totalBuyers, href(links.users, "/admin/users?tab=buyers"))}
          {tile("Total suppliers", m?.totalSuppliers, href(links.suppliers, "/admin/suppliers"))}
          {tile("Verified suppliers", m?.verifiedSuppliers, href(links.suppliers, "/admin/suppliers"))}
          {tile("Approved products", m?.approvedProducts)}
          {tile("Open RFQs", m?.openRfqs, href(links.trade, "/admin/rfqs"))}
          {tile("Active orders", m?.activeOrders, {
            ...href(links.orders, "/admin/orders"),
            hint: "Accepted to Delivered, plus On Hold",
          })}
        </KpiTileGrid>
      </section>

      <section aria-labelledby="dash-attention" className="flex flex-col gap-3" data-testid="dash-attention">
        <h2 id="dash-attention" className="t-h3 text-ink">
          Needs attention
        </h2>
        <KpiTileGrid label="Queues that need attention">
          {tile("Pending verification", a?.pendingVerification, href(links.verification, "/admin/verification"))}
          {tile("Products awaiting moderation", a?.productsAwaitingModeration, href(links.moderation, "/admin/moderation"))}
          {tile("Shipments in transit", a?.shipmentsInTransit, {
            ...href(links.shipments, "/admin/shipments"),
            hint: a ? `${a.shipmentsDelayed.toLocaleString("en-US")} delayed` : undefined,
          })}
          {tile("Open support tickets", a?.openTickets, {
            ...href(links.tickets, "/support/tickets"),
            hint: a ? `${a.ticketsSlaAtRisk.toLocaleString("en-US")} SLA at risk` : undefined,
          })}
          {tile("Open disputes", a?.openDisputes, href(links.disputes, "/admin/disputes"))}
          {tile("Payments pending clearance", a?.paymentsPendingClearance, href(links.finance, "/admin/finance"))}
        </KpiTileGrid>
      </section>

      <section aria-labelledby="dash-charts" className="flex flex-col gap-3" data-testid="dash-charts">
        <h2 id="dash-charts" className="t-h3 text-ink">
          Growth &amp; volume
        </h2>
        <div className="grid gap-4 @container lg:grid-cols-2">
          {masked ? (
            <Card className="flex flex-col gap-2" data-testid="chart-gmv-masked">
              <h3 className="t-h4 text-ink">Gross trade value</h3>
              <MaskedAmount amountMinor={null} masked />
              <p className="t-small text-ink-muted">Monthly amounts are hidden for your role.</p>
            </Card>
          ) : (
            <LineChart
              title="Gross trade value"
              description="USD order totals of orders accepted in each month (Cancelled and Rejected excluded)."
              xLabels={months.map((mo) => monthLabel(mo, withYear))}
              series={[
                {
                  name: "Gross trade value",
                  values: data?.charts.grossTradeValue.map((g) => g.amountUsd?.amountMinor ?? null) ?? [],
                },
              ]}
              formatValue={usdWhole}
              loading={loading}
              onRetry={onRetry}
              emptyText="No accepted orders in this range."
            />
          )}
          <BarChart
            title="Orders by status"
            description="Orders in each status right now."
            data={statusBars}
            loading={loading}
            onRetry={onRetry}
            emptyText="No orders yet."
          />
          <LineChart
            title="New buyers vs suppliers"
            description="Companies registered in each month."
            xLabels={(data?.charts.newCompanies ?? []).map((c) => monthLabel(c.month, withYear))}
            series={[
              { name: "Buyers", values: data?.charts.newCompanies.map((c) => c.buyers) ?? [] },
              { name: "Suppliers", values: data?.charts.newCompanies.map((c) => c.suppliers) ?? [] },
            ]}
            loading={loading}
            onRetry={onRetry}
            emptyText="No new companies in this range."
          />
          <BarChart
            title="Top categories by RFQ volume"
            description="RFQs published in this range."
            data={(data?.charts.topCategoriesByRfqs ?? []).map((c) => ({ label: c.name, value: c.rfqs }))}
            loading={loading}
            onRetry={onRetry}
            emptyText="No RFQs published in this range."
          />
          <BarChart
            title="Buyer countries"
            description="Buyer companies by country."
            data={(data?.charts.buyerCountries ?? []).map((c) => ({
              label: countryName(c.country) ?? c.country,
              value: c.buyers,
            }))}
            loading={loading}
            onRetry={onRetry}
            emptyText="No buyer companies yet."
          />
          <ClearanceCard data={data} loading={loading} financeLink={links.finance} />
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <AlertsCard data={data} loading={loading} links={links} />
        <ActivityCard data={data} loading={loading} auditLink={links.audit} />
      </div>
    </>
  );
}

function ClearanceCard({
  data,
  loading,
  financeLink,
}: {
  data: AdminDashboard | null;
  loading: boolean;
  financeLink: boolean;
}) {
  const c = data?.clearance;
  const masked = data?.masked ?? false;
  const rows: { label: string; value: { amountMinor: number } | null | undefined; testId: string }[] = [
    { label: "Pending clearance", value: c?.pendingUsd, testId: "clearance-pending" },
    { label: "Cleared in range", value: c?.clearedUsd, testId: "clearance-cleared" },
    { label: "Exceptions (held or refunded)", value: c?.exceptionsUsd, testId: "clearance-exceptions" },
  ];
  return (
    <Card className="flex flex-col gap-3" data-testid="dash-clearance">
      <CardHeader
        headingLevel="h3"
        title="Payment clearance overview"
        actions={
          financeLink ? (
            <Link href="/admin/finance" className={`t-small inline-flex items-center gap-1 font-semibold ${tapTarget}`}>
              Open Finance <ArrowRight aria-hidden="true" size={14} />
            </Link>
          ) : null
        }
      />
      <dl className="m-0 grid gap-3 md:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3">
        {rows.map((r) => (
          <div key={r.label} className="flex flex-col gap-1 rounded-md border border-line p-3" data-testid={r.testId}>
            <dt className="t-label-caps text-ink-muted uppercase">{r.label}</dt>
            <dd className="t-h4 m-0 text-ink">
              {loading ? (
                <span className="text-ink-muted">…</span>
              ) : (
                <MaskedAmount amountMinor={r.value?.amountMinor ?? (masked ? null : 0)} masked={masked} />
              )}
            </dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

function AlertsCard({ data, loading, links }: { data: AdminDashboard | null; loading: boolean; links: DashboardLinks }) {
  return (
    <Card className="flex flex-col gap-3" data-testid="dash-alerts">
      <CardHeader headingLevel="h3" title="System alerts" />
      {loading ? (
        <p className="t-small text-ink-muted">Loading alerts…</p>
      ) : !data || data.alerts.length === 0 ? (
        <EmptyState headingLevel={3} title="No alerts" description="No failed settlements, expiring documents, open flag hits or failed jobs." />
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {data.alerts.map((al) => {
            const copy = ALERT_COPY[al.kind];
            const allowed = alertAllowed(al.link, links);
            return (
              <li
                key={al.kind}
                className="flex flex-wrap items-center gap-3 rounded-md border border-line p-3"
                data-testid={`dash-alert-${al.kind}`}
              >
                <span className="text-warning-strong">{copy.icon}</span>
                <span className="t-body min-w-0 flex-1 text-ink">
                  {copy.text(al.count)}
                  {al.latestAt ? <span className="t-small block text-ink-muted">Latest {dateTime(al.latestAt)}</span> : null}
                </span>
                {allowed ? (
                  <Button asChild variant="secondary" size="sm">
                    <Link href={al.link}>{copy.action}</Link>
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function ActivityCard({ data, loading, auditLink }: { data: AdminDashboard | null; loading: boolean; auditLink: boolean }) {
  return (
    <Card className="flex flex-col gap-3" data-testid="dash-activity">
      <CardHeader
        headingLevel="h3"
        title="Recent activity"
        actions={
          auditLink ? (
            <Link href="/admin/audit" className={`t-small inline-flex items-center gap-1 font-semibold ${tapTarget}`}>
              View Audit Logs <ArrowRight aria-hidden="true" size={14} />
            </Link>
          ) : null
        }
      />
      {loading ? (
        <p className="t-small text-ink-muted">Loading activity…</p>
      ) : !data || data.recentActivity.length === 0 ? (
        <EmptyState headingLevel={3} title="No recent activity" description="Staff and system actions appear here as they happen." />
      ) : (
        <ol className="m-0 flex list-none flex-col divide-y divide-line p-0">
          {data.recentActivity.map((e) => (
            <li key={e.id} className="flex flex-col gap-0.5 py-2" data-testid="dash-activity-row">
              <span className="t-body text-ink">
                <span className="font-semibold">{e.actor.name}</span>{" "}
                <span className="text-ink-muted">({actorRoleLabel(e.actor.role)})</span> · {actionLabel(e.action)}
              </span>
              <span className="t-small text-ink-muted">
                {entityTypeLabel(e.entityType)} ·{" "}
                <time dateTime={e.at}>{dateTime(e.at)}</time>
              </span>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}
