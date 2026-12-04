"use client";
// WF-071 Settlement Operations `/admin/finance?tab=operations` (06 §11; F-ADM-24, F-ADM-30): the clearance queue
// (PAY-04: Clear, Hold with reason, Release, Record Payment Receipt), open settlement batches (STL-01: Scheduled,
// Processing, Failed) with Approve (two-person rule over $50,000, BR-FIN-04/05), Mark Paid, Mark Failed and Retry,
// Create Settlement (STL-02) and exports (STL-10). The two-person banner explains a pending second approval.
// Scope §1: "Post Adjustment" and "Reconciliation" are B-18 (FF_BANK_RECONCILIATION off) and not shown; "Held" and
// "Reconciled" are not settlement states (08 §I): payment holds show in the clearance queue.
import { useState } from "react";
import { Button, EmptyState, TwoPersonApprovalBanner } from "@tenzen/ui";
import { FocusFallbackProvider, type FocusFallback } from "@tenzen/ui/focus";
import { ListSkeleton, LoadFailure, PageHeader, useResource } from "@/components/admin/common/ui";
import { financeExportPath, listSettlements, type ClearanceView } from "../api";
import { ExportDialog, FinanceNav, TextLink } from "../ui";
import { ClearanceQueue } from "./clearance-queue";
import { CreateSettlementDialog } from "./create-settlement";
import { FINANCE_REPORTS } from "./dashboard-screen";
import type { FinanceCaps } from "./payment-drawer";
import { SettlementActionDialog, approvalOf, type SettlementAction } from "./settlement-actions";
import { SettlementTable, type SettlementRow } from "./settlement-table";

export function FinanceOperationsScreen({
  view,
  caps,
  viewerId,
  platformFee,
  showCurrency,
}: {
  view: ClearanceView;
  caps: FinanceCaps;
  viewerId: string;
  platformFee: boolean;
  showCurrency: boolean;
}) {
  const [creating, setCreating] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [act, setAct] = useState<{
    action: SettlementAction;
    s: SettlementRow;
    fallback: FocusFallback;
  } | null>(null);
  const open = useResource(
    () => listSettlements({ status: ["scheduled", "processing", "failed"], limit: 50 }),
    [],
  );
  const awaiting =
    open.res.state === "ready"
      ? open.res.data.items.filter(
          (s) => s.status === "scheduled" && s.requiresSecondApproval && !!s.firstApprovedBy,
        )
      : [];
  const refresh = () => void open.reload({ quiet: true });
  const hrefFor = (v: ClearanceView) =>
    `/admin/finance?tab=operations${v !== "all" ? `&view=${v}` : ""}`;

  return (
    <div
      className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6"
      data-testid="finance-operations"
    >
      <PageHeader
        title="Settlement Operations"
        subtitle="Clear payments, approve settlements and record payouts."
        actions={
          <>
            {caps.export ? (
              <Button
                variant="outline"
                onClick={() => setExporting(true)}
                data-testid="finance-export"
              >
                Export
              </Button>
            ) : null}
            {caps.settle ? (
              <Button
                variant="primary"
                onClick={() => setCreating(true)}
                data-testid="create-settlement"
              >
                Create Settlement
              </Button>
            ) : null}
          </>
        }
      />
      <FinanceNav current="operations" showCurrency={showCurrency} />
      {awaiting.length > 0 ? (
        <div className="flex flex-col gap-3" data-testid="two-person-banners">
          {awaiting.slice(0, 3).map((s) => (
            <TwoPersonApprovalBanner
              key={s.id}
              {...approvalOf(s)}
              viewerId={viewerId}
              settlementId={s.id}
            />
          ))}
          {awaiting.length > 3 ? (
            <TextLink href="/admin/finance/settlements?awaiting=1">
              {`See all ${awaiting.length} settlements waiting for a second approval`}
            </TextLink>
          ) : null}
        </div>
      ) : null}

      <ClearanceQueue
        view={view}
        caps={caps}
        platformFee={platformFee}
        hrefFor={hrefFor}
        onChanged={refresh}
      />

      <section
        aria-labelledby="batches-heading"
        className="flex flex-col gap-4"
        data-testid="settlement-batches"
      >
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div className="flex flex-col gap-1">
            <h2 id="batches-heading" className="t-h2 text-ink">
              Settlement batches
            </h2>
            <p className="t-body text-ink-muted">
              Scheduled, processing and failed settlements. Settlements over $50,000 need two
              Finance approvals from different people.
            </p>
          </div>
          <TextLink href="/admin/finance/settlements">All settlements</TextLink>
        </div>
        {open.res.state === "loading" ? (
          <ListSkeleton label="Loading settlements" columns={6} />
        ) : open.res.state === "error" ? (
          <LoadFailure
            failure={open.res.failure}
            onRetry={() => void open.reload()}
            resource="the settlements"
            next="/admin/finance?tab=operations"
          />
        ) : (
          <SettlementTable
            rows={open.res.data.items}
            canSettle={caps.settle}
            viewerId={viewerId}
            onAction={(action, s, fallback) => setAct({ action, s, fallback })}
            headingId="batches-heading"
            label="Open settlements"
            empty={
              <EmptyState
                title="No open settlements"
                description="Create a settlement from cleared payments; it appears here until it is paid."
                {...(caps.settle
                  ? {
                      action: (
                        <Button variant="outline" onClick={() => setCreating(true)}>
                          Create Settlement
                        </Button>
                      ),
                    }
                  : {})}
              />
            }
          />
        )}
      </section>

      {creating ? (
        <CreateSettlementDialog
          onClose={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            refresh();
          }}
        />
      ) : null}
      {act ? (
        <FocusFallbackProvider value={act.fallback}>
          <SettlementActionDialog
            action={act.action}
            settlement={act.s}
            viewerId={viewerId}
            onClose={() => setAct(null)}
            onDone={() => {
              setAct(null);
              refresh();
            }}
          />
        </FocusFallbackProvider>
      ) : null}
      {exporting ? (
        <ExportDialog
          open
          onOpenChange={(o) => setExporting(o)}
          title="Export finance reports"
          description="Settlements, clearances or invoices for a date range, as CSV or XLSX. Exports are audit-logged."
          reports={FINANCE_REPORTS}
          defaultReport="clearances"
          formats={["csv", "xlsx"]}
          pathFor={financeExportPath}
          testId="finance-export-dialog"
        />
      ) : null}
    </div>
  );
}
