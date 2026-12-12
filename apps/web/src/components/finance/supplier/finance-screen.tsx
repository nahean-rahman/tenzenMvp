"use client";
// WF-053 Finance & Settlements `/supplier/finance` (SFIN-01, SFIN-02, SFIN-03, SFIN-05; 05 §12). Built to 05 §12: the
// four tiles (pending clearance, cleared in 30 days, settled this year, exceptions), the explainer, order payments with
// a status filter and search, recent settlements and the export. The debit / credit running-balance ledger with ADJ-
// adjustments (SFIN-06, ./ledger.tsx) is B-18 (BR-FIN-19 approved D-31), shown while FF_BANK_RECONCILIATION is on;
// "Request Payout" and PAY- payouts are removed (D-03, BR-FIN-17 rejected); fee lines show only with FF_PLATFORM_FEE
// on (B-17, 0 % in V1); the bank shows "•••• 4417" only
// (BR-FIN-14). Export (SFIN-05) only with FF_EXTRA_EXPORTS for `supplier.finance.manage`, outside view-as sessions.
import { useState } from "react";
import { Search } from "lucide-react";
import type { PaymentStatus } from "@tenzen/shared";
import {
  Button,
  CursorPagination,
  EmptyState,
  FormField,
  InlineAlert,
  Input,
  KpiTile,
  KpiTileGrid,
  LoadingRegion,
  Select,
  Skeleton,
  SkeletonTable,
} from "@tenzen/ui";
import { useResource } from "@/components/admin/common/ui";
import {
  getSupplierFinanceSummary,
  listSupplierPayments,
  listSupplierSettlements,
  supplierExportPath,
  type SupplierFinanceSummaryView,
} from "../api";
import { bankText, totalsText } from "../format";
import { ExportDialog, PortalLoadFailure, SUPPLIER_FINANCE_RESTRICTED, TextLink } from "../ui";
import { SupplierLedger } from "./ledger";
import { SupplierFinanceNav, SupplierPaymentsTable, SupplierSettlementsTable } from "./parts";

const PAYMENT_FILTERS: { value: string; label: string; status?: PaymentStatus[] }[] = [
  { value: "any", label: "Any status" },
  { value: "awaiting", label: "Awaiting payment", status: ["awaiting"] },
  { value: "received", label: "Received", status: ["received"] },
  { value: "pending_clearance", label: "Pending clearance", status: ["pending_clearance"] },
  { value: "on_hold", label: "On hold", status: ["on_hold"] },
  { value: "cleared", label: "Cleared", status: ["cleared"] },
  { value: "settled", label: "Settled", status: ["settled"] },
  { value: "refunded", label: "Refunded", status: ["refunded", "partially_refunded"] },
];

export function SupplierFinanceScreen({
  canExport,
  platformFee,
  ledger = false,
  initialStatus,
}: {
  /** `supplier.finance.manage` + FF_EXTRA_EXPORTS, outside a view-as session. */
  canExport: boolean;
  platformFee: boolean;
  /** FF_BANK_RECONCILIATION (B-18): the SFIN-06 ledger. */
  ledger?: boolean;
  /** `?status=` (e.g. from the Pending clearance tile). */
  initialStatus?: string | undefined;
}) {
  const summary = useResource(() => getSupplierFinanceSummary(), []);
  const [exporting, setExporting] = useState(false);
  return (
    <div
      className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6"
      data-testid="supplier-finance"
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="t-h1 text-ink">Finance &amp; Settlements</h1>
          <p className="t-body-lg mt-1 text-ink-muted">
            Payment status of your orders, clearance and settlements recorded by Tenzen Finance.
          </p>
        </div>
        {canExport ? (
          <Button
            variant="outline"
            onClick={() => setExporting(true)}
            data-testid="supplier-finance-export"
          >
            Export CSV
          </Button>
        ) : null}
      </div>
      <SupplierFinanceNav current="overview" />
      {summary.res.state === "loading" ? (
        <LoadingRegion label="Loading your finance summary">
          <div data-testid="page-loading" className="flex flex-col gap-6">
            <KpiTileGrid label="Finance summary">
              {["Pending clearance", "Cleared (30 days)", "Settled this year", "Exceptions"].map(
                (l) => (
                  <li key={l}>
                    <KpiTile label={l} value={0} loading />
                  </li>
                ),
              )}
            </KpiTileGrid>
            <SkeletonTable rows={5} columns={5} />
          </div>
        </LoadingRegion>
      ) : summary.res.state === "error" ? (
        <PortalLoadFailure
          failure={summary.res.failure}
          onRetry={() => void summary.reload()}
          resource="Finance"
          next="/supplier/finance"
          restricted={SUPPLIER_FINANCE_RESTRICTED}
          headingLevel={2}
        />
      ) : (
        <>
          <Summary s={summary.res.data} />
          {ledger ? <SupplierLedger /> : null}
          <PaymentsSection initialStatus={initialStatus} />
          <RecentSettlements platformFee={platformFee} />
        </>
      )}
      {exporting ? (
        <ExportDialog
          open
          onOpenChange={(o) => setExporting(o)}
          title="Export finance records"
          description="Your order payments or settlements for a date range, as CSV."
          reports={[
            { value: "payments", label: "Order payments" },
            { value: "settlements", label: "Settlements" },
          ]}
          defaultReport="payments"
          pathFor={({ report, from, to }) => supplierExportPath({ report, from, to })}
          testId="supplier-export-dialog"
        />
      ) : null}
    </div>
  );
}

function Summary({ s }: { s: SupplierFinanceSummaryView }) {
  const masked = !!s.masked || s.pendingClearance.masked === true;
  const tile = (t: SupplierFinanceSummaryView["pendingClearance"]) =>
    t.masked ? "Amounts hidden" : totalsText(t.totals);
  return (
    <>
      <InlineAlert tone="info" title="How payments reach you">
        Buyers pay directly to your bank. Tenzen records clearance {s.clearanceDays} days after the
        buyer confirms delivery; an open dispute holds clearance. Finance then records a settlement
        for your cleared payments.
      </InlineAlert>
      {masked ? (
        <div data-testid="finance-masked">
          <InlineAlert tone="warning" title="Amounts are hidden">
            Finance amounts are hidden during a Tenzen staff view-as session.
          </InlineAlert>
        </div>
      ) : null}
      <KpiTileGrid label="Finance summary">
        <li>
          <KpiTile
            label="Pending clearance"
            value={s.pendingClearance.count}
            hint={tile(s.pendingClearance)}
            href="/supplier/finance?status=pending_clearance"
          />
        </li>
        <li>
          <KpiTile label="Cleared (30 days)" value={s.cleared30d.count} hint={tile(s.cleared30d)} />
        </li>
        <li>
          <KpiTile
            label="Settled this year"
            value={s.settledYtd.count}
            hint={tile(s.settledYtd)}
            href="/supplier/finance/settlements"
          />
        </li>
        <li>
          <KpiTile label="Exceptions" value={s.exceptions.count} hint={tile(s.exceptions)} />
        </li>
      </KpiTileGrid>
      <p className="t-body text-ink" data-testid="supplier-bank">
        <span className="text-ink-muted">Payout bank account: </span>
        {bankText(s.bankLast4)}
        {!s.bankLast4 ? (
          <>
            {" · "}
            <TextLink href="/supplier/company">Add it in your company profile</TextLink>
          </>
        ) : null}
      </p>
    </>
  );
}

function PaymentsSection({ initialStatus }: { initialStatus?: string | undefined }) {
  const [filter, setFilter] = useState(
    initialStatus && PAYMENT_FILTERS.some((f) => f.value === initialStatus) ? initialStatus : "any",
  );
  const [draftQ, setDraftQ] = useState("");
  const [q, setQ] = useState("");
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const cursor = cursors[cursors.length - 1];
  const status = PAYMENT_FILTERS.find((f) => f.value === filter)?.status;
  const { res, reload } = useResource(
    () =>
      listSupplierPayments({
        ...(status ? { status } : {}),
        ...(q ? { q } : {}),
        ...(cursor ? { cursor } : {}),
        limit: 20,
      }),
    [filter, q, cursor],
  );
  const filtered = filter !== "any" || q !== "";
  return (
    <section
      aria-labelledby="payments-heading"
      className="flex flex-col gap-4"
      data-testid="supplier-payments"
    >
      <h2 id="payments-heading" className="t-h2 text-ink">
        Order payments
      </h2>
      <div className="flex flex-col gap-3 md:flex-row md:items-end">
        <FormField label="Status" className="md:w-56">
          <Select
            options={PAYMENT_FILTERS.map((f) => ({ value: f.value, label: f.label }))}
            value={filter}
            onValueChange={(v) => {
              setFilter(v);
              setCursors([undefined]);
            }}
          />
        </FormField>
        <form
          role="search"
          aria-label="Search order payments"
          className="flex min-w-0 flex-1 items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setQ(draftQ.trim());
            setCursors([undefined]);
          }}
        >
          <FormField label="Search" className="min-w-0 flex-1">
            <Input
              type="search"
              value={draftQ}
              onChange={(e) => setDraftQ(e.target.value)}
              placeholder="ORD ID or buyer"
              prefix={<Search aria-hidden="true" size={16} />}
              data-testid="supplier-payment-search"
            />
          </FormField>
          <Button type="submit" variant="outline">
            Search
          </Button>
        </form>
      </div>
      {res.state === "loading" ? (
        <LoadingRegion label="Loading order payments">
          <SkeletonTable rows={5} columns={5} />
        </LoadingRegion>
      ) : res.state === "error" ? (
        <PortalLoadFailure
          failure={res.failure}
          onRetry={() => void reload()}
          resource="your order payments"
          next="/supplier/finance"
          restricted={SUPPLIER_FINANCE_RESTRICTED}
        />
      ) : (
        <>
          <SupplierPaymentsTable
            rows={res.data.items}
            empty={
              <EmptyState
                title={filtered ? "No payments match" : "No order payments yet"}
                description={
                  filtered
                    ? "Try another status or search."
                    : "Payments appear here once your orders are accepted."
                }
              />
            }
          />
          {cursors.length > 1 || res.data.nextCursor ? (
            <CursorPagination
              hasPrev={cursors.length > 1}
              hasNext={!!res.data.nextCursor}
              onPrev={() => setCursors((c) => c.slice(0, -1))}
              onNext={() => setCursors((c) => [...c, res.data.nextCursor ?? undefined])}
              summary={`Page ${cursors.length}`}
            />
          ) : null}
        </>
      )}
    </section>
  );
}

function RecentSettlements({ platformFee }: { platformFee: boolean }) {
  const { res, reload } = useResource(() => listSupplierSettlements({ limit: 5 }), []);
  return (
    <section
      aria-labelledby="recent-stl-heading"
      className="flex flex-col gap-4"
      data-testid="supplier-recent-settlements"
    >
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h2 id="recent-stl-heading" className="t-h2 text-ink">
          Recent settlements
        </h2>
        <TextLink href="/supplier/finance/settlements">All settlements</TextLink>
      </div>
      {res.state === "loading" ? (
        <Skeleton className="h-32 w-full" />
      ) : res.state === "error" ? (
        <PortalLoadFailure
          failure={res.failure}
          onRetry={() => void reload()}
          resource="your settlements"
          next="/supplier/finance"
          restricted={SUPPLIER_FINANCE_RESTRICTED}
        />
      ) : (
        <SupplierSettlementsTable
          rows={res.data.items}
          platformFee={platformFee}
          empty={
            <EmptyState
              title="No settlements yet"
              description="Finance records a settlement once your payments are cleared."
            />
          }
        />
      )}
    </section>
  );
}
