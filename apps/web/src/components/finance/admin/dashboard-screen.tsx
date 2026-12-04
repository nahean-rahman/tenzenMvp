"use client";
// WF-099 Finance Dashboard `/admin/finance` (PAY-01; 06 §11 payment status dashboard). Counts and USD amounts per
// payment status, invoiced vs cleared by month, and what needs attention (eligible to clear, second approvals, failed
// settlements, exceptions). Scope §1: the aging buckets are B-98 (not shown), unmatched bank lines B-18 (not shown) and
// the "Refund & Dispute Ledger" link is WF-104, deferred (D-08). Amounts are masked without
// `admin.finance.amounts.view` (BR-FIN-11): tiles then show counts only.
import Link from "next/link";
import { useState } from "react";
import { formatMoney } from "@tenzen/shared";
import {
  Button,
  Card,
  DateText,
  KpiTile,
  KpiTileGrid,
  LineChart,
  LoadingRegion,
  Skeleton,
} from "@tenzen/ui";
import { LoadFailure, PageHeader, useResource } from "@/components/admin/common/ui";
import { financeExportPath, getFinanceDashboard, type FinanceDashboard } from "../api";
import { DASHBOARD_STATUS_LABEL, monthLabel, moneyText } from "../format";
import { ExportDialog, FinanceNav } from "../ui";
import type { FinanceCaps } from "./payment-drawer";

const STATUS_HREF: Record<string, string> = {
  awaiting: "/admin/finance?tab=operations",
  received: "/admin/finance?tab=operations",
  pending_clearance: "/admin/finance?tab=operations",
  cleared: "/admin/finance/settlements",
  settled: "/admin/finance/settlements?status=paid",
  exceptions: "/admin/finance/exceptions",
};

export const FINANCE_REPORTS = [
  { value: "settlements", label: "Settlements" },
  { value: "clearances", label: "Clearances" },
  { value: "invoices", label: "Invoices" },
] as const;

const usd = (n: number) => formatMoney({ amountMinor: Math.round(n), currency: "USD" });

export function FinanceDashboardScreen({
  caps,
  showCurrency,
}: {
  caps: FinanceCaps;
  /** `admin.settings.fx_rates`: link to Payments & FX. */
  showCurrency: boolean;
}) {
  const { res, reload } = useResource(() => getFinanceDashboard(6), []);
  const [exporting, setExporting] = useState(false);
  return (
    <div
      className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6"
      data-testid="finance-dashboard"
    >
      <PageHeader
        title="Finance Dashboard"
        subtitle="Payments tracked between buyers and suppliers, clearance and settlements. Tenzen does not hold funds in V1."
        actions={
          <>
            <Button asChild variant="outline">
              <Link href="/admin/finance/invoices" data-testid="dashboard-invoices">
                Invoices
              </Link>
            </Button>
            {caps.export ? (
              <Button
                variant="outline"
                onClick={() => setExporting(true)}
                data-testid="finance-export"
              >
                Export
              </Button>
            ) : null}
          </>
        }
      />
      <FinanceNav current="dashboard" showCurrency={showCurrency} />
      {res.state === "loading" ? (
        <LoadingRegion label="Loading the finance dashboard" className="flex flex-col gap-6">
          <div data-testid="page-loading" className="flex flex-col gap-6">
            <KpiTileGrid label="Payment status">
              {Object.keys(DASHBOARD_STATUS_LABEL).map((k) => (
                <li key={k}>
                  <KpiTile label={DASHBOARD_STATUS_LABEL[k]!} value={0} loading />
                </li>
              ))}
            </KpiTileGrid>
            <Skeleton className="h-72 w-full" />
          </div>
        </LoadingRegion>
      ) : res.state === "error" ? (
        <LoadFailure
          failure={res.failure}
          onRetry={() => void reload()}
          resource="the finance dashboard"
          next="/admin/finance"
        />
      ) : (
        <DashboardBody data={res.data} showCurrency={showCurrency} />
      )}
      {exporting ? (
        <ExportDialog
          open
          onOpenChange={(o) => setExporting(o)}
          title="Export finance reports"
          description="Settlements, clearances or invoices for a date range, as CSV or XLSX. Exports are audit-logged."
          reports={FINANCE_REPORTS}
          defaultReport="settlements"
          formats={["csv", "xlsx"]}
          pathFor={financeExportPath}
          testId="finance-export-dialog"
        />
      ) : null}
    </div>
  );
}

function DashboardBody({ data, showCurrency }: { data: FinanceDashboard; showCurrency: boolean }) {
  const n = data.needsAttention;
  const attention = [
    {
      key: "eligible",
      count: n.eligibleToClear,
      text: (c: number) => `${c} payment${c === 1 ? " is" : "s are"} eligible to clear`,
      href: "/admin/finance?tab=operations&view=eligible",
      cta: "Open queue",
    },
    {
      key: "second",
      count: n.awaitingSecondApproval,
      text: (c: number) => `${c} settlement${c === 1 ? " needs" : "s need"} a second approval`,
      href: "/admin/finance/settlements?awaiting=1",
      cta: "Review",
    },
    {
      key: "failed",
      count: n.failedSettlements,
      text: (c: number) => `${c} settlement payout${c === 1 ? "" : "s"} failed`,
      href: "/admin/finance/settlements?status=failed",
      cta: "Review",
    },
    {
      key: "exceptions",
      count: n.exceptions,
      text: (c: number) => `${c} finance exception${c === 1 ? "" : "s"} open`,
      href: "/admin/finance/exceptions",
      cta: "Open",
    },
  ].filter((a) => a.count > 0);
  const months = data.byMonth;
  return (
    <>
      <p className="t-small text-ink-muted" data-testid="dashboard-as-of">
        As of <DateText value={data.asOf} />. Amounts in USD at the recorded exchange rates.
      </p>
      <KpiTileGrid label="Payment status">
        {data.statusTotals.map((t) => (
          <li key={t.status}>
            <KpiTile
              label={DASHBOARD_STATUS_LABEL[t.status] ?? t.status}
              value={t.count}
              hint={data.masked ? "Amount hidden" : moneyText(t.amountUsd)}
              {...(STATUS_HREF[t.status] ? { href: STATUS_HREF[t.status] } : {})}
              linkComponent={Link}
            />
          </li>
        ))}
      </KpiTileGrid>
      <div className="grid gap-6 @5xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        {data.masked ? (
          <Card data-testid="chart-masked">
            <h2 className="t-h3 text-ink">Invoiced vs Cleared</h2>
            <p className="t-body mt-2 text-ink-muted">
              Amounts are hidden for your role. Ask a Super Admin if you need to see finance
              amounts.
            </p>
          </Card>
        ) : (
          <LineChart
            title="Invoiced vs Cleared"
            description="Monthly totals in USD."
            headingLevel={2}
            xLabels={months.map((m) => monthLabel(m.month, true))}
            series={[
              { name: "Invoiced", values: months.map((m) => m.invoicedUsd?.amountMinor ?? null) },
              { name: "Cleared", values: months.map((m) => m.clearedUsd?.amountMinor ?? null) },
            ]}
            formatValue={usd}
            emptyText="No invoices or clearances in this period yet."
          />
        )}
        <div className="flex flex-col gap-6">
          <Card className="flex flex-col gap-3" data-testid="needs-attention">
            <h2 className="t-h3 text-ink">Needs attention</h2>
            {attention.length === 0 ? (
              <p className="t-body text-ink-muted" data-testid="needs-attention-empty">
                Nothing needs attention right now.
              </p>
            ) : (
              <ul className="flex flex-col divide-y divide-line">
                {attention.map((a) => (
                  <li
                    key={a.key}
                    className="flex flex-wrap items-center justify-between gap-2 py-2"
                    data-testid={`attention-${a.key}`}
                  >
                    <span className="t-body text-ink">{a.text(a.count)}</span>
                    <Button asChild variant="outline" size="sm">
                      <Link href={a.href}>{a.cta}</Link>
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card className="flex flex-col gap-3">
            <h2 className="t-h3 text-ink">Tools</h2>
            <ul className="flex flex-col gap-2">
              <li>
                <Link
                  className="t-body text-brand-orange-ink underline underline-offset-2"
                  href="/admin/finance?tab=operations"
                >
                  Settlement operations
                </Link>
              </li>
              <li>
                <Link
                  className="t-body text-brand-orange-ink underline underline-offset-2"
                  href="/admin/finance/exceptions"
                >
                  Finance exceptions
                </Link>
              </li>
              {showCurrency ? (
                <li>
                  <Link
                    className="t-body text-brand-orange-ink underline underline-offset-2"
                    href="/admin/settings/currency"
                  >
                    Payments &amp; FX rates
                  </Link>
                </li>
              ) : null}
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}
