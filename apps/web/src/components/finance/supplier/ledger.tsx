"use client";
// WF-053 "Ledger of cleared payments, adjustments and payouts" (SFIN-06; BR-FIN-19 approved D-31, B-18, shown only with
// FF_BANK_RECONCILIATION on): Date | Reference | Description | Debit | Credit | Balance, newest first, with the running
// balance per currency. Paid settlements are credits, platform fee lines (FF_PLATFORM_FEE, 0 % in V1) and debit
// adjustments are debits; ADJ- adjustments carry their reason. No payouts (D-03). Amounts show "Hidden" when masked.
import { useState } from "react";
import { CursorPagination, DataTable, DateText, EmptyState, LoadingRegion, RecordId, SkeletonTable, type Column } from "@tenzen/ui";
import { useResource } from "@/components/admin/common/ui";
import { Amount, PortalLoadFailure, SUPPLIER_FINANCE_RESTRICTED } from "../ui";
import { listSupplierLedger, type SupplierLedgerEntryView } from "./ledger-api";

type Row = SupplierLedgerEntryView & { key: string };

export function SupplierLedger() {
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const cursor = cursors[cursors.length - 1];
  const { res, reload } = useResource(() => listSupplierLedger({ ...(cursor ? { cursor } : {}), limit: 20 }), [cursor]);
  const columns = (masked: boolean): Column<Row>[] => {
    const money = (v: Row["debit"]) => (v ? <Amount value={v} masked={masked} align="end" /> : <span className="text-ink-muted">—</span>);
    return [
      { id: "date", header: "Date", mobile: "field", cell: (e) => <DateText value={e.date} /> },
      {
        id: "reference",
        header: "Reference",
        hideable: false,
        mobile: "title",
        cell: (e) => (
          <span data-testid="ledger-row" data-kind={e.kind} data-reference={e.reference}>
            <RecordId id={e.reference} />
          </span>
        ),
      },
      { id: "description", header: "Description", mobile: "field", cell: (e) => <span className="t-body text-ink">{e.description}</span> },
      { id: "debit", header: "Debit", align: "right", mobile: "field", cell: (e) => money(e.debit) },
      { id: "credit", header: "Credit", align: "right", mobile: "field", cell: (e) => money(e.credit) },
      {
        id: "balance",
        header: "Balance",
        align: "right",
        mobile: "field",
        cell: (e) => (
          <span data-testid="ledger-balance">
            {e.balance || masked ? <Amount value={e.balance} masked={masked} align="end" /> : <span className="text-ink-muted">—</span>}
          </span>
        ),
      },
    ];
  };
  return (
    <section aria-labelledby="ledger-heading" className="flex flex-col gap-4" data-testid="supplier-ledger">
      <div className="min-w-0">
        <h2 id="ledger-heading" className="t-h2 text-ink">
          Ledger
        </h2>
        <p className="t-small mt-1 text-ink-muted">Cleared payments settled to you, platform fees and adjustments recorded by Tenzen Finance.</p>
      </div>
      {res.state === "loading" ? (
        <LoadingRegion label="Loading your ledger">
          <SkeletonTable rows={5} columns={6} />
        </LoadingRegion>
      ) : res.state === "error" ? (
        <PortalLoadFailure
          failure={res.failure}
          onRetry={() => void reload()}
          resource="your ledger"
          next="/supplier/finance"
          restricted={SUPPLIER_FINANCE_RESTRICTED}
        />
      ) : (
        <>
          <DataTable<Row>
            tableFrom="4xl"
            mobileStatus="below"
            label="Ledger"
            columns={columns(res.data.masked)}
            rows={res.data.items.map((e, i) => ({ ...e, key: `${cursors.length}-${i}-${e.kind}-${e.reference}` }))}
            getRowId={(e) => e.key}
            getRowLabel={(e) => e.reference}
            columnToggle={false}
            mobileFieldLimit={5}
            empty={<EmptyState title="No ledger entries yet" description="Paid settlements and adjustments appear here." />}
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
