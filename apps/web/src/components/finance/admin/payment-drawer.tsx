"use client";
// PAY-09 order-level financial detail (06 §11: amount, fees, FX rate used, net to supplier, receipts, holds, refunds;
// scope §3 G2): a drawer opened from the WF-071 clearance queue, the exceptions list and the payments list. Offers the
// payment actions the caller's keys and the payment's status allow; the server decides again.
import Link from "next/link";
import { useState } from "react";
import {
  Button,
  ClearanceEligibility,
  DateText,
  Drawer,
  PaymentStatusBadge,
  RecordId,
  SettlementStatusBadge,
  Skeleton,
} from "@tenzen/ui";
import { useResource } from "@/components/admin/common/ui";
import { describeFailure } from "@/components/admin/common/api";
import { getPayment, type AdminPayment } from "../api";
import { HOLD_SOURCE_LABEL, invoiceTypeLabel, paymentActions } from "../format";
import { Amount, Field, TextLink } from "../ui";
import { HistoryList } from "./history";
import { PaymentActionDialog, type PaymentAction } from "./payment-actions";

export interface FinanceCaps {
  clear: boolean;
  settle: boolean;
  export: boolean;
  refund: boolean;
}

export function PaymentDrawer({
  paymentId,
  onClose,
  caps,
  platformFee,
  onChanged,
}: {
  paymentId: string;
  onClose: () => void;
  caps: FinanceCaps;
  /** FF_PLATFORM_FEE (B-17): the fee line is hidden while it is off. */
  platformFee: boolean;
  /** A payment action succeeded (the list refreshes). */
  onChanged: (p: AdminPayment) => void;
}) {
  const { res, reload } = useResource(() => getPayment(paymentId), [paymentId]);
  const [act, setAct] = useState<PaymentAction | null>(null);
  const p = res.state === "ready" ? res.data : null;
  const a = p ? paymentActions(p, caps.clear) : null;
  const canRefund =
    !!p &&
    caps.refund &&
    !p.refundDisputeId &&
    ["received", "pending_clearance", "cleared", "settled", "on_hold"].includes(p.status) &&
    p.disputes.some((d) => d.status === "resolved" || d.status === "closed");
  const footer =
    p && a && (a.recordReceipt || a.clear || a.hold || a.release || canRefund) ? (
      <div className="flex flex-wrap gap-2">
        {a.clear ? (
          <Button variant="primary" onClick={() => setAct("clear")} data-testid="drawer-clear">
            Clear Payment
          </Button>
        ) : null}
        {a.recordReceipt ? (
          <Button
            variant="outline"
            onClick={() => setAct("record_receipt")}
            data-testid="drawer-receipt"
          >
            Record Payment Receipt
          </Button>
        ) : null}
        {a.hold ? (
          <Button variant="outline" onClick={() => setAct("hold")} data-testid="drawer-hold">
            Put On Hold
          </Button>
        ) : null}
        {a.release ? (
          <Button variant="outline" onClick={() => setAct("release")} data-testid="drawer-release">
            Release Hold
          </Button>
        ) : null}
        {canRefund ? (
          <Button
            variant="outline"
            onClick={() => setAct("record_refund")}
            data-testid="drawer-refund"
          >
            Record Refund
          </Button>
        ) : null}
      </div>
    ) : undefined;

  return (
    <Drawer
      open
      onOpenChange={(o) => (!o ? onClose() : undefined)}
      title={p ? `Payment for ${p.order.id}` : "Payment details"}
      description={p ? `${p.order.buyer.name} → ${p.order.supplier.name}` : undefined}
      width="lg"
      {...(footer ? { footer } : {})}
    >
      <div className="flex flex-col gap-6" data-testid="payment-drawer">
        {res.state === "loading" ? (
          <div className="flex flex-col gap-3" data-testid="drawer-loading" aria-busy="true">
            <Skeleton className="h-6 w-48" />
            <Skeleton className="h-32 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : res.state === "error" ? (
          <div className="flex flex-col items-start gap-3" data-testid="drawer-error">
            <p role="alert" className="t-body text-error-strong">
              {describeFailure(res.failure, "load")}
            </p>
            <Button variant="outline" onClick={() => void reload()}>
              Try Again
            </Button>
          </div>
        ) : p ? (
          <>
            <section aria-labelledby="pd-status" className="flex flex-col gap-3">
              <h3 id="pd-status" className="t-h4 text-ink">
                Status
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <PaymentStatusBadge status={p.status} />
                <ClearanceEligibility variant="inline" {...p.clearance} />
              </div>
              {p.hold ? (
                <p className="t-body text-ink" data-testid="drawer-hold-info">
                  {HOLD_SOURCE_LABEL[p.hold.source] ?? "On hold"} since{" "}
                  <DateText value={p.hold.heldAt} />
                  {p.hold.reason ? `: ${p.hold.reason}` : ""}
                  {p.hold.disputeIds?.length ? ` (${p.hold.disputeIds.join(", ")})` : ""}
                </p>
              ) : null}
              {!p.receiptRecorded && p.status !== "awaiting" ? (
                <p className="t-small text-ink-muted" data-testid="no-receipt">
                  No receipt recorded.
                </p>
              ) : null}
            </section>
            <section aria-labelledby="pd-amounts" className="flex flex-col gap-3">
              <h3 id="pd-amounts" className="t-h4 text-ink">
                Amounts
              </h3>
              <dl className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <Field label="Payment amount">
                  <Amount value={p.amount} masked={p.masked} />
                </Field>
                <Field label="Order total">
                  <Amount value={p.order.total} masked={p.masked} />
                </Field>
                <Field label="Received">
                  <Amount value={p.receivedAmount} masked={p.masked} />
                  {p.receivedAt ? (
                    <span className="t-small block text-ink-muted">
                      <DateText value={p.receivedAt} />
                      {p.receivedReference ? ` · ${p.receivedReference}` : ""}
                    </span>
                  ) : null}
                </Field>
                <Field label="Refunded">
                  <Amount value={p.refundedAmount} masked={p.masked} />
                  {p.refundDisputeId ? (
                    <span className="t-small block text-ink-muted">{p.refundDisputeId}</span>
                  ) : null}
                </Field>
                <Field label="FX rate to USD">
                  <span className="tabular-nums">{p.fxRateToUsd}</span>
                </Field>
                <Field label="Amount in USD">
                  <Amount value={p.amountUsd} masked={p.masked} />
                </Field>
                {platformFee ? (
                  <Field label={`Platform fee (${p.fees.platformFeePercent}%)`}>
                    <Amount value={p.fees.platformFee} masked={p.masked} />
                  </Field>
                ) : null}
                <Field label="Net to supplier">
                  <Amount value={p.netToSupplier} masked={p.masked} />
                </Field>
              </dl>
            </section>
            <section aria-labelledby="pd-links" className="flex flex-col gap-3">
              <h3 id="pd-links" className="t-h4 text-ink">
                Linked records
              </h3>
              <dl className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <Field label="Order">
                  <TextLink href={`/admin/orders/${encodeURIComponent(p.order.id)}`}>
                    {p.order.id}
                  </TextLink>
                </Field>
                <Field label="Settlement">
                  {p.settlement ? (
                    <span className="inline-flex flex-wrap items-center gap-2">
                      <TextLink
                        href={`/admin/finance/settlements/${encodeURIComponent(p.settlement.id)}`}
                      >
                        {p.settlement.id}
                      </TextLink>
                      <SettlementStatusBadge status={p.settlement.status} />
                    </span>
                  ) : (
                    "Not in a settlement"
                  )}
                </Field>
                <Field label="Invoices">
                  {p.invoices.length ? (
                    <ul className="flex flex-col gap-1">
                      {p.invoices.map((i) => (
                        <li key={i.id}>
                          <TextLink href={`/admin/finance/invoices/${encodeURIComponent(i.id)}`}>
                            {i.id}
                          </TextLink>{" "}
                          <span className="t-small text-ink-muted">{invoiceTypeLabel(i.type)}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    "None recorded"
                  )}
                </Field>
                <Field label="Disputes">
                  {p.disputes.length ? (
                    <ul className="flex flex-col gap-1">
                      {p.disputes.map((d) => (
                        <li key={d.id}>
                          <Link
                            href={`/admin/disputes/${encodeURIComponent(d.id)}`}
                            className="text-brand-orange-ink underline underline-offset-2"
                          >
                            <RecordId id={d.id} />
                          </Link>{" "}
                          <span className="t-small text-ink-muted">
                            {d.status.replace(/_/g, " ")}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    "None"
                  )}
                </Field>
              </dl>
              {p.receipts.length ? (
                <div className="flex flex-col gap-1" data-testid="drawer-receipts">
                  <h4 className="t-body-strong text-ink">Buyer receipts</h4>
                  <ul className="flex flex-col gap-1">
                    {p.receipts.map((r) => (
                      <li key={r.id} className="t-body text-ink">
                        {r.number} · <DateText value={r.issuedAt} /> ·{" "}
                        <Amount value={r.amount} masked={p.masked} />
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </section>
            <section aria-labelledby="pd-history" className="flex flex-col gap-3">
              <h3 id="pd-history" className="t-h4 text-ink">
                History
              </h3>
              <HistoryList events={p.history} label="Payment history" />
            </section>
          </>
        ) : null}
      </div>
      {act && p ? (
        <PaymentActionDialog
          action={act}
          payment={p}
          disputes={p.disputes}
          onClose={() => setAct(null)}
          onDone={(updated) => {
            setAct(null);
            onChanged(updated);
            void reload({ quiet: true });
          }}
        />
      ) : null}
    </Drawer>
  );
}
