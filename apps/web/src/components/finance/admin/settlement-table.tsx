"use client";
// Settlement batches table (STL-01 rows; WF-071 operations tab and WF-102 list): settlement, supplier, period, net
// (masked per BR-FIN-11), approvals ("1 of 2 approvals · 2nd approval needed"), status (08 §I: Scheduled, Processing,
// Paid, Failed; "Held" is not a settlement state; a Paid batch matched to the bank statement shows "Reconciled", B-18)
// and the row actions a `admin.finance.settle` holder may try (B-106: a second approval only for Finance users). The
// detail page offers the server's own `actions`.
import Link from "next/link";
import { useRef, type ReactNode } from "react";
import { rowActionFallback, type FocusFallback } from "@tenzen/ui/focus";
import {
  Badge,
  Button,
  DataTable,
  RecordId,
  SettlementApprovalChip,
  SettlementStatusBadge,
  type Column,
} from "@tenzen/ui";
import type { SettlementSummary } from "@tenzen/shared";
import { periodText, settlementRowActions } from "../format";
import { Amount, Stack } from "../ui";
import { approvalOf, type SettlementAction } from "./settlement-actions";

export type SettlementRow = SettlementSummary;

export const settlementHref = (id: string) =>
  `/admin/finance/settlements/${encodeURIComponent(id)}`;

export function SettlementTable({
  rows,
  canSettle,
  viewerId,
  onAction,
  empty,
  label = "Settlements",
  headingId,
  viewerIsFinance = true,
}: {
  rows: readonly SettlementRow[];
  canSettle: boolean;
  viewerId: string | null;
  /** B-106: the viewer holds the Finance role. */
  viewerIsFinance?: boolean;
  /**
   * `fallback` (A11Y-1): where focus goes when the action removes its button (Approve becomes Mark Paid) or the row:
   * the row's (or the next row's) first action, else the heading `headingId`, else the page h1. Hand it to the
   * dialog through `FocusFallbackProvider`.
   */
  onAction: (action: SettlementAction, s: SettlementRow, fallback: FocusFallback) => void;
  empty: ReactNode;
  label?: string;
  headingId?: string;
}) {
  const scope = useRef<HTMLDivElement>(null);
  const act = (action: SettlementAction, s: SettlementRow) =>
    onAction(
      action,
      s,
      rowActionFallback(
        () => scope.current,
        s.id,
        () => (headingId ? document.getElementById(headingId) : null),
      ),
    );
  const columns: Column<SettlementRow>[] = [
    {
      id: "settlement",
      header: "Settlement",
      hideable: false,
      mobile: "title",
      cell: (s) => (
        <Stack
          title={
            <Link
              href={settlementHref(s.id)}
              className="text-ink underline-offset-2 hover:underline"
              data-testid={`settlement-link-${s.id}`}
            >
              <RecordId id={s.id} />
            </Link>
          }
          sub={`${s.paymentCount} payment${s.paymentCount === 1 ? "" : "s"}`}
        />
      ),
    },
    {
      id: "supplier",
      header: "Supplier",
      mobile: "field",
      cell: (s) => <Stack title={s.supplier.name} sub={s.supplier.id} />,
    },
    {
      id: "period",
      header: "Period",
      showFrom: "5xl",
      cell: (s) => (
        <span className="whitespace-nowrap">{periodText(s.periodStart, s.periodEnd)}</span>
      ),
    },
    {
      id: "net",
      header: "Net payout",
      align: "right",
      mobile: "field",
      cell: (s) => (
        <span className="flex flex-col items-end">
          <Amount value={s.net} masked={s.masked} align="end" />
          {s.currency !== "USD" ? (
            <span className="t-small text-ink-muted">
              <Amount value={s.netUsd} masked={s.masked} align="end" />
            </span>
          ) : null}
        </span>
      ),
    },
    {
      id: "approval",
      header: "Approval",
      mobile: "field",
      cell: (s) => <SettlementApprovalChip {...approvalOf(s)} />,
    },
    {
      id: "status",
      header: "Status",
      mobile: "status",
      cell: (s) => (
        <span className="flex flex-wrap items-center gap-1">
          <SettlementStatusBadge status={s.status} />
          {s.reconciledAt ? (
            <Badge tone="success" data-testid={`reconciled-${s.id}`}>
              Reconciled
            </Badge>
          ) : null}
        </span>
      ),
    },
  ];
  return (
    <div ref={scope} className="min-w-0">
      <DataTable<SettlementRow>
        tableFrom="52rem"
        mobileStatus="below"
        label={label}
        columns={columns}
        rows={rows}
        getRowId={(s) => s.id}
        getRowLabel={(s) => s.id}
        columnToggle={false}
        mobileFieldLimit={3}
        maxHeightClass="max-h-none"
        rowActions={(s) => {
          const a = settlementRowActions(
            {
              ...s,
              firstApprovedBy: s.firstApprovedBy ? { id: s.firstApprovedBy.id ?? null } : null,
            },
            canSettle,
            viewerId,
            viewerIsFinance,
          );
          return (
            <span className="flex flex-wrap gap-2" data-row-actions={s.id}>
              {a.approve ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => act("approve", s)}
                  aria-label={`${s.requiresSecondApproval && s.firstApprovedBy ? "Second Approval" : "Approve"} ${s.id}`}
                  data-testid={`approve-${s.id}`}
                >
                  {s.requiresSecondApproval && s.firstApprovedBy ? "Second Approval" : "Approve"}
                </Button>
              ) : null}
              {a.markPaid ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => act("mark_paid", s)}
                  aria-label={`Mark Paid: ${s.id}`}
                  data-testid={`mark-paid-${s.id}`}
                >
                  Mark Paid
                </Button>
              ) : null}
              {a.markFailed ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => act("mark_failed", s)}
                  aria-label={`Mark Failed: ${s.id}`}
                  data-testid={`mark-failed-${s.id}`}
                >
                  Mark Failed
                </Button>
              ) : null}
              {a.retry ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => act("retry", s)}
                  aria-label={`Retry the payout for ${s.id}`}
                  data-testid={`retry-${s.id}`}
                >
                  Retry
                </Button>
              ) : null}
              <Button asChild variant="ghost" size="sm">
                <Link
                  href={settlementHref(s.id)}
                  aria-label={`Review ${s.id}`}
                  data-testid={`review-${s.id}`}
                >
                  Review
                </Link>
              </Button>
            </span>
          );
        }}
        empty={empty}
      />
    </div>
  );
}
