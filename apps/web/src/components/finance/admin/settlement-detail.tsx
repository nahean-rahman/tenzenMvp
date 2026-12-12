"use client";
// WF-102 settlement record `/admin/finance/settlements/:id` (STL-03…07): supplier, period, gross / fees / net with the
// USD snapshot and FX rate used, bank account last 4 (BR-FIN-14), payout reference, the two-person approval banner
// (BR-FIN-04/05), the orders in the batch, and history. The action buttons follow the server's `actions` (which already
// knows who approved first and the caller's keys); the server refuses anything else again. D-31 B-18: a Paid batch
// shows its bank-statement reconciliation and, with FF_BANK_RECONCILIATION on, Record Reconciliation (STL-08).
import Link from "next/link";
import { useState } from "react";
import {
  Breadcrumbs,
  Button,
  Card,
  DataTable,
  DateText,
  InlineAlert,
  PaymentStatusBadge,
  RecordId,
  SettlementStatusBadge,
  TwoPersonApprovalBanner,
  type Column,
} from "@tenzen/ui";
import { DetailSkeleton, LoadFailure, PageHeader, useResource } from "@/components/admin/common/ui";
import { getSettlement, type AdminSettlement } from "../api";
import { bankText, periodText } from "../format";
import { Amount, Field, TextLink } from "../ui";
import { HistoryList } from "./history";
import { SettlementActionDialog, approvalOf, type SettlementAction } from "./settlement-actions";

type Item = AdminSettlement["items"][number];

/**
 * The snapshot rate as people quote it (UX-12): "1 USD = 122.20 BDT" from the stored 1 BDT → USD factor. USD needs none.
 */
function fxRateText(currency: string, toUsd: string): string {
  const r = Number(toUsd);
  if (currency === "USD") return "Not needed (USD)";
  if (!Number.isFinite(r) || r <= 0) return toUsd;
  return `1 USD = ${(1 / r).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
}

export function SettlementDetailScreen({
  settlementId,
  viewerId,
  platformFee,
}: {
  settlementId: string;
  viewerId: string;
  /** FF_PLATFORM_FEE (B-17): fee lines hidden while off. */
  platformFee: boolean;
}) {
  const { res, reload, set } = useResource(() => getSettlement(settlementId), [settlementId]);
  const [act, setAct] = useState<SettlementAction | null>(null);
  const next = `/admin/finance/settlements/${encodeURIComponent(settlementId)}`;
  const crumbs = (
    <Breadcrumbs
      items={[
        { label: "Finance", href: "/admin/finance" },
        { label: "Settlements", href: "/admin/finance/settlements" },
        { label: settlementId },
      ]}
    />
  );
  if (res.state === "loading")
    return (
      <div className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6">
        {crumbs}
        <DetailSkeleton label="Loading the settlement" />
      </div>
    );
  if (res.state === "error")
    return (
      <div className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6">
        {crumbs}
        <LoadFailure
          failure={res.failure}
          onRetry={() => void reload()}
          resource="this settlement"
          next={next}
          headingLevel={1}
          notFoundExit={{ href: "/admin/finance/settlements", label: "Back to Settlements" }}
        />
      </div>
    );
  const s = res.data;
  const a = s.actions;
  const columns: Column<Item>[] = [
    {
      id: "order",
      header: "Order",
      hideable: false,
      mobile: "title",
      cell: (i) => (
        <TextLink href={`/admin/orders/${encodeURIComponent(i.order.id)}`}>
          <RecordId id={i.order.id} />
        </TextLink>
      ),
    },
    { id: "buyer", header: "Buyer", mobile: "field", cell: (i) => i.buyerName ?? "—" },
    {
      id: "gross",
      header: "Gross",
      align: "right",
      mobile: "field",
      cell: (i) => <Amount value={i.gross} masked={s.masked} align="end" />,
    },
    ...(platformFee
      ? [
          {
            id: "fee",
            header: "Fee",
            align: "right" as const,
            cell: (i: Item) => <Amount value={i.fee} masked={s.masked} align="end" />,
          },
        ]
      : []),
    {
      id: "net",
      header: "Net",
      align: "right",
      mobile: "field",
      cell: (i) => <Amount value={i.net} masked={s.masked} align="end" />,
    },
    {
      id: "payment",
      header: "Payment",
      mobile: "status",
      cell: (i) => (i.paymentStatus ? <PaymentStatusBadge status={i.paymentStatus} /> : "—"),
    },
  ];
  const anyAction = a.approve || a.markPaid || a.markFailed || a.retry || a.reconcile === true;

  return (
    <div
      className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6"
      data-testid="settlement-detail"
    >
      <PageHeader
        breadcrumb={crumbs}
        title={
          <>
            Settlement <RecordId id={s.id} className="t-h1" />
          </>
        }
        meta={<SettlementStatusBadge status={s.status} />}
        subtitle={`${s.supplier.name} · ${periodText(s.periodStart, s.periodEnd)}`}
        actions={
          anyAction ? (
            <>
              {a.approve ? (
                <Button
                  variant="primary"
                  onClick={() => setAct("approve")}
                  data-testid="settlement-approve"
                >
                  {s.requiresSecondApproval && s.firstApprovedBy
                    ? "Give Second Approval"
                    : "Approve"}
                </Button>
              ) : null}
              {a.markPaid ? (
                <Button
                  variant="primary"
                  onClick={() => setAct("mark_paid")}
                  data-testid="settlement-mark-paid"
                >
                  Mark Paid
                </Button>
              ) : null}
              {a.markFailed ? (
                <Button
                  variant="outline"
                  onClick={() => setAct("mark_failed")}
                  data-testid="settlement-mark-failed"
                >
                  Mark Failed
                </Button>
              ) : null}
              {a.retry ? (
                <Button
                  variant="outline"
                  onClick={() => setAct("retry")}
                  data-testid="settlement-retry"
                >
                  Retry Payout
                </Button>
              ) : null}
              {a.reconcile ? (
                <Button
                  variant="outline"
                  onClick={() => setAct("reconcile")}
                  data-testid="settlement-reconcile"
                >
                  Record Reconciliation
                </Button>
              ) : null}
            </>
          ) : undefined
        }
      />
      <TwoPersonApprovalBanner {...approvalOf(s)} viewerId={viewerId} settlementId={s.id} />
      {s.status === "failed" ? (
        <div data-testid="settlement-failed">
          <InlineAlert tone="error" title="The payout failed">
            {s.failedReason ?? "The bank did not complete the transfer."}
            {s.failedAt ? (
              <>
                {" "}
                (<DateText value={s.failedAt} />)
              </>
            ) : null}
            {s.retryCount
              ? ` Retried ${s.retryCount} time${s.retryCount === 1 ? "" : "s"} so far.`
              : ""}
          </InlineAlert>
        </div>
      ) : null}
      {!s.bankLast4 && (s.status === "scheduled" || s.status === "processing") ? (
        <InlineAlert tone="warning" title="No payout bank account on file">
          {s.supplier.name} has no payout bank account. Ask them to add one before the payout is
          sent.
        </InlineAlert>
      ) : null}
      <div className="grid gap-6 @4xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card className="flex flex-col gap-4">
            <h2 className="t-h3 text-ink">Amounts</h2>
            <dl className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Field label="Gross" testId="settlement-gross">
                <Amount value={s.gross} masked={s.masked} />
              </Field>
              {platformFee ? (
                <Field label="Fees">
                  <Amount value={s.fees} masked={s.masked} />
                </Field>
              ) : null}
              <Field label="Net payout" testId="settlement-net">
                <Amount value={s.net} masked={s.masked} />
              </Field>
              <Field label="Net in USD">
                <Amount value={s.netUsd} masked={s.masked} />
              </Field>
              <Field label="Exchange rate">
                <span className="tabular-nums" data-testid="settlement-fx">
                  {fxRateText(s.currency, s.fxRateToUsd)}
                </span>
                {s.fxRateEffectiveAt ? (
                  <span className="t-small block text-ink-muted">
                    Rate of <DateText value={s.fxRateEffectiveAt} />
                  </span>
                ) : null}
              </Field>
              <Field label="Payments">{s.paymentCount}</Field>
            </dl>
          </Card>
          <section aria-labelledby="stl-items" className="flex flex-col gap-3">
            <h2 id="stl-items" className="t-h3 text-ink">
              Orders in this settlement
            </h2>
            <DataTable<Item>
              tableFrom="3xl"
              label="Orders in this settlement"
              columns={columns}
              rows={s.items}
              getRowId={(i) => i.order.id}
              getRowLabel={(i) => i.order.id}
              columnToggle={false}
              maxHeightClass="max-h-none"
              empty={<p className="t-body text-ink-muted">No orders.</p>}
            />
          </section>
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <Card className="flex flex-col gap-4">
            <h2 className="t-h3 text-ink">Payout</h2>
            <dl className="flex flex-col gap-3">
              <Field label="Supplier">
                <Link
                  href={`/admin/suppliers?q=${encodeURIComponent(s.supplier.id)}`}
                  className="text-brand-orange-ink underline underline-offset-2"
                >
                  {s.supplier.name}
                </Link>
                <span className="t-small block text-ink-muted">{s.supplier.id}</span>
              </Field>
              <Field label="Bank account">{bankText(s.bankLast4)}</Field>
              <Field label="Payout reference" testId="settlement-reference">
                {s.payoutReference ?? "—"}
              </Field>
              <Field label="Paid on">{s.paidAt ? <DateText value={s.paidAt} /> : "—"}</Field>
              {s.reconciledAt ? (
                <Field label="Reconciled" testId="settlement-reconciled">
                  {s.reconcileReference ?? "—"}
                  <span className="t-small block text-ink-muted">
                    <Amount value={s.reconciledAmount ?? null} masked={s.masked} /> ·{" "}
                    <DateText value={s.reconciledAt} />
                  </span>
                </Field>
              ) : null}
              <Field label="Created">
                <DateText value={s.createdAt} />
                {s.createdBy ? (
                  <span className="t-small block text-ink-muted">by {s.createdBy.name}</span>
                ) : null}
              </Field>
            </dl>
          </Card>
          <Card className="flex flex-col gap-3">
            <h2 className="t-h3 text-ink">History</h2>
            <HistoryList events={s.history} label="Settlement history" />
          </Card>
        </div>
      </div>
      {act ? (
        <SettlementActionDialog
          action={act}
          settlement={s}
          viewerId={viewerId}
          onClose={() => setAct(null)}
          onDone={(updated) => {
            setAct(null);
            set(updated);
          }}
        />
      ) : null}
    </div>
  );
}
