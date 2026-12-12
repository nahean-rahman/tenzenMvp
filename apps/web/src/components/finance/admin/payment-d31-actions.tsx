"use client";
// D-31 payment actions in the PAY-09 drawer (WF-071, Finance Exceptions):
// - PAY-10 "Add Instalment" (B-13 / BR-PAY-08 approved, FF_PAYMENT_INSTALMENTS): split part of an Awaiting payment into
//   a new instalment row, e.g. "Advance (30%)" / "Balance (70%)". Each row then records its own full receipt.
// - PAY-11 "Close Payment" (B-97 / BR-PAY-12 approved, FF_REFUND_OUTCOMES): close the payment row of an order cancelled
//   or rejected after acceptance; when money was received the refund is recorded in the same step.
// The server checks the state and the amounts again; refusals show inline and keep the input.
import { useRef, useState } from "react";
import type { Currency } from "@tenzen/shared";
import { FormField, Input, MoneyField, Textarea, useToast } from "@tenzen/ui";
import { addInstalment, closePayment, type AdminPayment, type AdminPaymentDetail } from "../api";
import { moneyText } from "../format";
import { FormDialog, failureText, issueMap } from "./payment-actions";

type P = AdminPayment | AdminPaymentDetail;

const ENDED_ORDER = ["cancelled", "rejected", "completed", "draft", "pending_supplier_acceptance"];

/** PAY-10 is offered on an Awaiting row with nothing received, of an order still in progress. */
export const mayAddInstalment = (p: P) =>
  p.status === "awaiting" && !p.closedAt && (p.receivedAmount?.amountMinor ?? 0) === 0 && !ENDED_ORDER.includes(p.order.status);

/** PAY-11 is offered for a row of a cancelled / rejected order that is not closed, refunded, cleared or settled. */
export const mayClose = (p: P) =>
  (p.order.status === "cancelled" || p.order.status === "rejected") &&
  !p.closedAt &&
  ["awaiting", "received", "pending_clearance", "on_hold"].includes(p.status);

export function AddInstalmentDialog({ payment: p, onClose, onDone }: { payment: P; onClose: () => void; onDone: (p: AdminPayment) => void }) {
  const toast = useToast();
  const currency = (p.amount?.currency ?? p.order.total.currency) as Currency;
  const [amount, setAmount] = useState<bigint | null>(null);
  const [amountError, setAmountError] = useState<string | null>(null);
  const [label, setLabel] = useState("Balance");
  const [sourceLabel, setSourceLabel] = useState(p.label ?? "Advance");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);
  const total = p.amount ? BigInt(p.amount.amountMinor) : null;
  const submit = async () => {
    const e: Record<string, string> = {};
    if (amount === null || amount <= 0n) e.amountMinor = amountError ?? "Enter the instalment amount.";
    else if (total !== null && amount >= total) e.amountMinor = "An instalment must be less than the payment amount.";
    if (!label.trim()) e.label = "Name the new instalment, e.g. Balance (70%).";
    setErrors(e);
    setError(null);
    if (Object.keys(e).length) return;
    setBusy(true);
    const r = await addInstalment(p.id, {
      amountMinor: Number(amount),
      label: label.trim(),
      ...(sourceLabel.trim() ? { sourceLabel: sourceLabel.trim() } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
    });
    setBusy(false);
    if (!r.ok) {
      const fe = issueMap(r);
      setErrors(fe);
      setError(Object.keys(fe).length ? null : failureText(r));
      return;
    }
    toast.toast({ tone: "success", title: "Instalment added", description: `${r.data.label ?? "Instalment"} for ${p.order.id}` });
    onDone(r.data);
  };
  return (
    <FormDialog
      open
      onClose={onClose}
      title={`Split the payment for ${p.order.id}`}
      description={`This row is ${moneyText(p.amount, p.masked)}. The amount you enter becomes a new instalment row; this row keeps the rest. Clearance needs every instalment received in full.`}
      confirmLabel="Add Instalment"
      busy={busy}
      error={error}
      onSubmit={() => void submit()}
      testId="instalment-dialog"
      initialFocus={() => first.current}
    >
      <FormField label="New instalment" required hint="e.g. Balance (70%)" error={errors.label}>
        <Input ref={first} value={label} maxLength={120} onChange={(e) => setLabel(e.target.value)} data-testid="instalment-dialog-label" />
      </FormField>
      <FormField label="Instalment amount" required error={errors.amountMinor}>
        <MoneyField
          valueMinor={amount}
          onValueChange={setAmount}
          onValidityChange={setAmountError}
          currency={currency}
          data-testid="instalment-dialog-amount"
        />
      </FormField>
      <FormField label="Name of this row" optional hint="e.g. Advance (30%)" error={errors.sourceLabel}>
        <Input value={sourceLabel} maxLength={120} onChange={(e) => setSourceLabel(e.target.value)} data-testid="instalment-dialog-source" />
      </FormField>
      <FormField label="Note" optional hint="Recorded in the audit log.">
        <Textarea value={note} rows={2} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
      </FormField>
    </FormDialog>
  );
}

export function ClosePaymentDialog({ payment: p, onClose, onDone }: { payment: P; onClose: () => void; onDone: (p: AdminPayment) => void }) {
  const toast = useToast();
  const received = p.status !== "awaiting" && (p.receivedAmount?.amountMinor ?? (p.receiptRecorded ? 1 : 0)) > 0;
  const [reason, setReason] = useState("");
  const [refundReference, setRefundReference] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const first = useRef<HTMLTextAreaElement>(null);
  const submit = async () => {
    const e: Record<string, string> = {};
    if (reason.trim().length < 3) e.reason = "Give a reason (at least 3 characters).";
    if (received && refundReference.trim().length < 3) e.refundReference = "Enter the bank reference of the refund.";
    setErrors(e);
    setError(null);
    if (Object.keys(e).length) return;
    setBusy(true);
    const r = await closePayment(p.id, { reason: reason.trim(), ...(received ? { refundReference: refundReference.trim() } : {}) });
    setBusy(false);
    if (!r.ok) {
      const fe = issueMap(r);
      setErrors(fe);
      setError(Object.keys(fe).length ? null : failureText(r));
      return;
    }
    toast.toast({ tone: "success", title: "Payment closed", description: p.order.id });
    onDone(r.data);
  };
  return (
    <FormDialog
      open
      onClose={onClose}
      title={`Close the payment for ${p.order.id}?`}
      description={
        received
          ? `The order is ${p.order.status}. ${moneyText(p.receivedAmount, p.masked)} was received: it is recorded as refunded to the buyer, then the payment is closed.`
          : `The order is ${p.order.status} and nothing was received. The payment is closed and leaves Finance Exceptions.`
      }
      confirmLabel="Close Payment"
      busy={busy}
      error={error}
      onSubmit={() => void submit()}
      testId="close-payment-dialog"
      initialFocus={() => first.current}
    >
      <FormField label="Reason" required hint="Recorded in the audit log." error={errors.reason}>
        <Textarea ref={first} value={reason} rows={2} maxLength={2000} onChange={(e) => setReason(e.target.value)} data-testid="close-payment-reason" />
      </FormField>
      {received ? (
        <FormField label="Refund reference" required hint="The bank reference of the refund to the buyer." error={errors.refundReference}>
          <Input value={refundReference} maxLength={120} onChange={(e) => setRefundReference(e.target.value)} data-testid="close-payment-refund" />
        </FormField>
      ) : null}
    </FormDialog>
  );
}
