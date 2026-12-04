"use client";
// Settlement batches table (STL-01 rows; WF-071 operations tab and WF-102 list): settlement, supplier, period, net
// (masked per BR-FIN-11), approvals ("1 of 2 approvals · 2nd approval needed"), status (08 §I: Scheduled, Processing,
// Paid, Failed; "Held" and "Reconciled" are not settlement states) and the row actions a `admin.finance.settle` holder
// may try. The detail page offers the server's own `actions`.
import Link from "next/link";
import type { ReactNode } from "react";
import {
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
}: {
  rows: readonly SettlementRow[];
  canSettle: boolean;
  viewerId: string | null;
  onAction: (action: SettlementAction, s: SettlementRow) => void;
  empty: ReactNode;
  label?: string;
}) {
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
      cell: (s) => <SettlementStatusBadge status={s.status} />,
    },
  ];
  return (
    <DataTable<SettlementRow>
      tableFrom="5xl"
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
        );
        return (
          <span className="flex flex-wrap gap-2">
            {a.approve ? (
              <Button
                variant="primary"
                size="sm"
                onClick={() => onAction("approve", s)}
                aria-label={`${s.requiresSecondApproval && s.firstApprovedBy ? "Second Approval" : "Approve"} ${s.id}`}
                data-testid={`approve-${s.id}`}
              >
                {s.requiresSecondApproval && s.firstApprovedBy ? "Second Approval" : "Approve"}
              </Button>
            ) : null}
            {a.markPaid ? (
              <Button
                variant="primary"
                size="sm"
                onClick={() => onAction("mark_paid", s)}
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
                onClick={() => onAction("mark_failed", s)}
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
                onClick={() => onAction("retry", s)}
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
  );
}
