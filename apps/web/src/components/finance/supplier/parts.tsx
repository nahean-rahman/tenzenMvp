"use client";
// Shared pieces of the supplier finance screens (WF-053, WF-054; 05 §12): the Finance section links, the order payment
// table (SFIN-02) and the settlement table (SFIN-03). Amounts may be masked during a staff view-as session (BR-FIN-11):
// they show "Hidden", never a value.
import Link from "next/link";
import type { ReactNode } from "react";
import {
  Button,
  ClearanceEligibility,
  DataTable,
  DateText,
  PaymentStatusBadge,
  RecordId,
  SettlementStatusBadge,
  cn,
  type Column,
} from "@tenzen/ui";
import type { SupplierPaymentRowView, SupplierSettlementSummaryView } from "../api";
import { periodText } from "../format";
import { Amount, Stack, TextLink } from "../ui";

export type SupplierFinanceSection = "overview" | "settlements" | "payouts" | "invoices";

const SECTIONS: { value: SupplierFinanceSection; label: string; href: string }[] = [
  { value: "overview", label: "Overview", href: "/supplier/finance" },
  { value: "settlements", label: "Settlements", href: "/supplier/finance/settlements" },
  { value: "payouts", label: "Payment History", href: "/supplier/finance/payouts" },
  { value: "invoices", label: "Invoices", href: "/supplier/finance/invoices" },
];

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-transparent focus-visible:shadow-focus focus-visible:outline-offset-0";

export function SupplierFinanceNav({ current }: { current: SupplierFinanceSection }) {
  return (
    <nav aria-label="Finance sections" data-testid="supplier-finance-nav">
      <ul className="flex gap-6 overflow-x-auto border-b border-line">
        {SECTIONS.map((s) => (
          <li key={s.value}>
            <Link
              href={s.href}
              aria-current={s.value === current ? "page" : undefined}
              data-section={s.value}
              className={cn(
                "t-body-strong -mb-px inline-flex min-h-10 items-center border-b-2 px-1 whitespace-nowrap max-md:min-h-11",
                s.value === current
                  ? "border-brand-orange text-ink"
                  : "border-transparent text-ink-muted hover:text-ink",
                focusRing,
              )}
            >
              {s.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export const supplierSettlementHref = (id: string) =>
  `/supplier/finance/settlements/${encodeURIComponent(id)}`;

export function SupplierPaymentsTable({
  rows,
  empty,
}: {
  rows: readonly SupplierPaymentRowView[];
  empty: ReactNode;
}) {
  const columns: Column<SupplierPaymentRowView>[] = [
    {
      id: "order",
      header: "Order",
      hideable: false,
      mobile: "title",
      cell: (p) => (
        <Stack
          title={
            <TextLink href={`/supplier/orders/${encodeURIComponent(p.order.id)}`}>
              <RecordId id={p.order.id} />
            </TextLink>
          }
          sub={p.buyer.name}
        />
      ),
    },
    {
      id: "amount",
      header: "Amount",
      align: "right",
      mobile: "field",
      cell: (p) => <Amount value={p.amount} masked={p.masked} align="end" />,
    },
    {
      id: "clearance",
      header: "Clearance",
      mobile: "field",
      cell: (p) =>
        p.status === "pending_clearance" || p.status === "on_hold" ? (
          <ClearanceEligibility {...p.clearance} />
        ) : p.clearedAt ? (
          <span className="t-small text-ink-muted">
            Cleared <DateText value={p.clearedAt} />
          </span>
        ) : (
          <span className="text-ink-muted">—</span>
        ),
    },
    {
      id: "settlement",
      header: "Settlement",
      mobile: "field",
      cell: (p) =>
        p.settlement ? (
          <TextLink href={supplierSettlementHref(p.settlement.id)}>
            <RecordId id={p.settlement.id} />
          </TextLink>
        ) : (
          <span className="text-ink-muted">—</span>
        ),
    },
    {
      id: "status",
      header: "Status",
      mobile: "status",
      cell: (p) => <PaymentStatusBadge status={p.status} />,
    },
  ];
  return (
    <DataTable<SupplierPaymentRowView>
      tableFrom="4xl"
      mobileStatus="below"
      label="Order payments"
      columns={columns}
      rows={rows}
      getRowId={(p) => p.id}
      getRowLabel={(p) => p.order.id}
      columnToggle={false}
      mobileFieldLimit={3}
      maxHeightClass="max-h-none"
      empty={empty}
    />
  );
}

export function SupplierSettlementsTable({
  rows,
  empty,
  platformFee,
}: {
  rows: readonly SupplierSettlementSummaryView[];
  empty: ReactNode;
  platformFee: boolean;
}) {
  const columns: Column<SupplierSettlementSummaryView>[] = [
    {
      id: "settlement",
      header: "Settlement",
      hideable: false,
      mobile: "title",
      cell: (s) => (
        <Stack
          title={
            <TextLink href={supplierSettlementHref(s.id)} testId={`settlement-link-${s.id}`}>
              <RecordId id={s.id} />
            </TextLink>
          }
          sub={`${s.paymentCount} order${s.paymentCount === 1 ? "" : "s"}`}
        />
      ),
    },
    {
      id: "period",
      header: "Period",
      mobile: "field",
      cell: (s) => (
        <span className="whitespace-nowrap">{periodText(s.periodStart, s.periodEnd)}</span>
      ),
    },
    {
      id: "gross",
      header: "Gross",
      align: "right",
      cell: (s) => <Amount value={s.gross} masked={s.masked} align="end" />,
    },
    ...(platformFee
      ? [
          {
            id: "fees",
            header: "Fees",
            align: "right" as const,
            cell: (s: SupplierSettlementSummaryView) => (
              <Amount value={s.fees} masked={s.masked} align="end" />
            ),
          },
        ]
      : []),
    {
      id: "net",
      header: "Net payout",
      align: "right",
      mobile: "field",
      cell: (s) => <Amount value={s.net} masked={s.masked} align="end" />,
    },
    {
      id: "paid",
      header: "Paid on",
      mobile: "field",
      cell: (s) =>
        s.paidAt ? <DateText value={s.paidAt} /> : <span className="text-ink-muted">—</span>,
    },
    {
      id: "status",
      header: "Status",
      mobile: "status",
      cell: (s) => <SettlementStatusBadge status={s.status} />,
    },
  ];
  return (
    <DataTable<SupplierSettlementSummaryView>
      tableFrom="4xl"
      mobileStatus="below"
      label="Settlements"
      columns={columns}
      rows={rows}
      getRowId={(s) => s.id}
      getRowLabel={(s) => s.id}
      columnToggle={false}
      mobileFieldLimit={3}
      maxHeightClass="max-h-none"
      rowActions={(s) => (
        <Button asChild variant="outline" size="sm">
          <Link href={supplierSettlementHref(s.id)} aria-label={`View ${s.id}`}>
            View
          </Link>
        </Button>
      )}
      empty={empty}
    />
  );
}
