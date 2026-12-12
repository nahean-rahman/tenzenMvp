"use client";
// WF-102 Settlements `/admin/finance/settlements` (STL-01…07; 06 §11 settlement records and approvals). D-31 B-18
// (BR-FIN-19 approved; FF_BANK_RECONCILIATION): with the flag on, the bank-statement import, manual line matching and
// fee differences (STL-13…16, `reconciliation.tsx`) follow the settlement records; no automatic matching. Filters: status (with the server's
// counts), awaiting a second approval, search; Create Settlement (STL-02) and the row actions for
// `admin.finance.settle`.
import { useState } from "react";
import { Search } from "lucide-react";
import { SETTLEMENT_STATUSES, type SettlementStatus } from "@tenzen/shared";
import {
  Button,
  Checkbox,
  CursorPagination,
  EmptyState,
  FormField,
  Input,
  Select,
  getStatus,
} from "@tenzen/ui";
import { FocusFallbackProvider, type FocusFallback } from "@tenzen/ui/focus";
import { ListSkeleton, LoadFailure, PageHeader, useResource } from "@/components/admin/common/ui";
import { listSettlements } from "../api";
import { FinanceNav } from "../ui";
import { CreateSettlementDialog } from "./create-settlement";
import { BankReconciliation } from "./reconciliation";
import type { FinanceCaps } from "./payment-drawer";
import { SettlementActionDialog, type SettlementAction } from "./settlement-actions";
import { SettlementTable, type SettlementRow } from "./settlement-table";

export function SettlementsScreen({
  caps,
  viewerId,
  showCurrency,
  initialStatus,
  initialAwaiting,
}: {
  caps: FinanceCaps;
  viewerId: string;
  showCurrency: boolean;
  initialStatus?: string | undefined;
  initialAwaiting?: boolean;
}) {
  const startStatus =
    initialStatus && (SETTLEMENT_STATUSES as readonly string[]).includes(initialStatus)
      ? initialStatus
      : "any";
  const [status, setStatus] = useState<string>(startStatus);
  const [awaiting, setAwaiting] = useState(!!initialAwaiting);
  const [draftQ, setDraftQ] = useState("");
  const [q, setQ] = useState("");
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const cursor = cursors[cursors.length - 1];
  const [creating, setCreating] = useState(false);
  const [act, setAct] = useState<{
    action: SettlementAction;
    s: SettlementRow;
    fallback: FocusFallback;
  } | null>(null);
  const { res, reload } = useResource(
    () =>
      listSettlements({
        ...(status !== "any" ? { status: [status as SettlementStatus] } : {}),
        ...(awaiting ? { awaitingSecondApproval: true } : {}),
        ...(q ? { q } : {}),
        ...(cursor ? { cursor } : {}),
        limit: 25,
      }),
    [status, awaiting, q, cursor],
  );
  const counts = res.state === "ready" ? res.data.statusCounts : null;
  const filtered = status !== "any" || awaiting || q !== "";
  const resetPage = () => setCursors([undefined]);
  const clear = () => {
    setStatus("any");
    setAwaiting(false);
    setDraftQ("");
    setQ("");
    resetPage();
  };

  return (
    <div
      className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6"
      data-testid="settlements-screen"
    >
      <PageHeader
        title="Settlements"
        subtitle="Settlement records per supplier, their approvals and payouts."
        actions={
          caps.settle ? (
            <Button
              variant="primary"
              onClick={() => setCreating(true)}
              data-testid="create-settlement"
            >
              Create Settlement
            </Button>
          ) : undefined
        }
      />
      <FinanceNav current="settlements" showCurrency={showCurrency} />
      <div className="flex flex-col gap-3 @3xl:flex-row @3xl:flex-wrap @3xl:items-end">
        <FormField label="Status" className="@3xl:w-56">
          <Select
            options={[
              { value: "any", label: "Any status" },
              ...SETTLEMENT_STATUSES.map((s) => ({
                value: s,
                label: `${getStatus("settlement", s).label}${counts ? ` (${counts[s]})` : ""}`,
              })),
            ]}
            value={status}
            onValueChange={(v) => {
              setStatus(v);
              resetPage();
            }}
          />
        </FormField>
        <form
          role="search"
          aria-label="Search settlements"
          className="flex min-w-0 flex-1 items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setQ(draftQ.trim());
            resetPage();
          }}
        >
          <FormField label="Search" className="min-w-0 flex-1">
            <Input
              type="search"
              value={draftQ}
              onChange={(e) => setDraftQ(e.target.value)}
              placeholder="STL ID or supplier"
              prefix={<Search aria-hidden="true" size={16} />}
              data-testid="settlement-search"
            />
          </FormField>
          <Button type="submit" variant="outline" data-testid="settlement-search-submit">
            Search
          </Button>
        </form>
        <div className="@3xl:pb-2.5" data-testid="filter-awaiting">
          <Checkbox
            label="Awaiting second approval"
            checked={awaiting}
            onCheckedChange={(c) => {
              setAwaiting(c === true);
              resetPage();
            }}
          />
        </div>
      </div>
      {res.state === "loading" ? (
        <ListSkeleton label="Loading settlements" columns={6} />
      ) : res.state === "error" ? (
        <LoadFailure
          failure={res.failure}
          onRetry={() => void reload()}
          resource="the settlements"
          next="/admin/finance/settlements"
        />
      ) : (
        <>
          <SettlementTable
            rows={res.data.items}
            canSettle={caps.settle}
            viewerIsFinance={caps.financeRole ?? true}
            viewerId={viewerId}
            onAction={(action, s, fallback) => setAct({ action, s, fallback })}
            empty={
              filtered ? (
                <EmptyState
                  title="No settlements match"
                  description="Try another status, or clear the filters."
                  action={
                    <Button variant="outline" onClick={clear} data-testid="clear-filters">
                      Clear Filters
                    </Button>
                  }
                />
              ) : (
                <EmptyState
                  title="No settlements yet"
                  description="Settlements batch cleared payments per supplier. Create one from the cleared payments."
                />
              )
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
      {caps.reconciliation ? <BankReconciliation canSettle={caps.settle} /> : null}
      {creating ? (
        <CreateSettlementDialog
          onClose={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            void reload({ quiet: true });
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
              void reload({ quiet: true });
            }}
          />
        </FocusFallbackProvider>
      ) : null}
    </div>
  );
}
