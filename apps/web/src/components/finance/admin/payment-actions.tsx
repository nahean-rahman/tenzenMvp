"use client";
// Finance actions on one order payment (WF-071, WF-101; D-24 tracking only, the platform moves no money):
// PAY-03 Record Payment Receipt, PAY-05 Clear (confirm, CTO D2: allowed without a receipt, the dialog says so),
// PAY-06 Hold (reason), PAY-07 Release a Finance hold, PAY-08 Record Refund from a resolved dispute. Every dialog shows
// the server's refusal inline (409 / 422 field errors) and keeps the user's input.
import { useId, useRef, useState, type ReactNode } from "react";
import type { Currency } from "@tenzen/shared";
import {
  Button,
  DatePicker,
  Dialog,
  FormField,
  InlineAlert,
  Input,
  MoneyField,
  Select,
  Textarea,
  useToast,
} from "@tenzen/ui";
import { ReasonDialog } from "@/components/admin/common/ui";
import { describeFailure } from "@/components/admin/common/api";
import {
  clearPayment,
  holdPayment,
  recordReceived,
  recordRefund,
  releasePayment,
  type AdminPayment,
  type AdminPaymentDetail,
  type ApiFailure,
} from "../api";
import { clearRefusalText, moneyText } from "../format";

export type PaymentAction = "record_receipt" | "clear" | "hold" | "release" | "record_refund";

const today = () => new Date().toISOString().slice(0, 10);

/** Field errors keyed by the last path segment of the server's issues. */
export function issueMap(f: ApiFailure): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of f.issues) {
    const key =
      i.path
        .replace(/^body\./, "")
        .split(".")
        .pop() ?? i.path;
    out[key] ??= i.message;
  }
  return out;
}

export function failureText(f: ApiFailure): string {
  if (f.status === 409) {
    const blocked = clearRefusalText(f.details.blockedBy);
    if (blocked) return blocked;
    if (f.reason === "impersonation_read_only" || f.code === "impersonation_read_only")
      return "View-as sessions are read-only.";
  }
  if (
    f.status === 403 &&
    (f.reason === "impersonation_read_only" || f.code === "impersonation_read_only")
  )
    return "View-as sessions are read-only.";
  return describeFailure(f);
}

/** Dialog with one form, Cancel + one primary action, and an inline error line. */
export function FormDialog({
  open,
  onClose,
  title,
  description,
  confirmLabel,
  busy,
  error,
  onSubmit,
  children,
  testId,
  initialFocus,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  busy: boolean;
  error: string | null;
  onSubmit: () => void;
  children?: ReactNode;
  testId: string;
  initialFocus?: () => HTMLElement | null;
}) {
  const formId = useId();
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => (!o && !busy ? onClose() : undefined)}
      title={title}
      description={description}
      size="sm"
      mobileSheet="auto"
      {...(initialFocus ? { initialFocus } : {})}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            loading={busy}
            data-testid={`${testId}-confirm`}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        className="flex flex-col gap-4"
        data-testid={testId}
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit();
        }}
      >
        {children}
        {error ? (
          <p role="alert" className="t-body text-error-strong" data-testid={`${testId}-error`}>
            {error}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}

export interface PaymentActionDialogProps {
  action: PaymentAction;
  payment: AdminPayment | AdminPaymentDetail;
  /** Disputes of the order (PAY-09), for Record Refund. */
  disputes?: AdminPaymentDetail["disputes"];
  onClose: () => void;
  /** Called with the updated payment after a successful action. */
  onDone: (p: AdminPayment) => void;
}

/** One payment action dialog; mount it only while the action is open (fresh state each time). */
export function PaymentActionDialog(props: PaymentActionDialogProps) {
  switch (props.action) {
    case "clear":
      return <ClearDialog {...props} />;
    case "hold":
      return <HoldDialog {...props} />;
    case "release":
      return <ReleaseDialog {...props} />;
    case "record_receipt":
      return <ReceiptDialog {...props} />;
    case "record_refund":
      return <RefundDialog {...props} />;
  }
}

function ClearDialog({ payment: p, onClose, onDone }: PaymentActionDialogProps) {
  const toast = useToast();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    const r = await clearPayment(p.id, note.trim() ? { note: note.trim() } : {});
    setBusy(false);
    if (!r.ok) {
      setError(failureText(r));
      return;
    }
    toast.toast({
      tone: "success",
      title: "Payment cleared",
      description: `${r.data.order.id} is now ${r.data.order.status === "completed" ? "Completed" : "Payment Cleared"}. The buyer and supplier are notified.`,
    });
    onDone(r.data.payment);
  };
  return (
    <FormDialog
      open
      onClose={onClose}
      title={`Clear the payment for ${p.order.id}?`}
      description={`The order moves to Payment Cleared and then Completed, and ${p.order.supplier.name} becomes eligible for a settlement. This can't be undone.`}
      confirmLabel="Clear Payment"
      busy={busy}
      error={error}
      onSubmit={() => void submit()}
      testId="clear-dialog"
    >
      <dl className="grid grid-cols-2 gap-3">
        <div>
          <dt className="t-small text-ink-muted">Amount</dt>
          <dd className="t-body-strong text-ink">{moneyText(p.amount, p.masked)}</dd>
        </div>
        <div>
          <dt className="t-small text-ink-muted">Supplier</dt>
          <dd className="t-body text-ink">{p.order.supplier.name}</dd>
        </div>
      </dl>
      {!p.receiptRecorded ? (
        <InlineAlert tone="warning" title="No receipt recorded">
          Finance hasn&apos;t recorded a payment receipt for this order. You can still clear it
          based on your own check; record the receipt later from the payment details.
        </InlineAlert>
      ) : null}
      <FormField label="Note" optional hint="Recorded in the audit log.">
        <Textarea
          value={note}
          rows={2}
          maxLength={1000}
          onChange={(e) => setNote(e.target.value)}
          data-testid="clear-dialog-note"
        />
      </FormField>
    </FormDialog>
  );
}

function HoldDialog({ payment: p, onClose, onDone }: PaymentActionDialogProps) {
  const toast = useToast();
  return (
    <ReasonDialog
      open
      onOpenChange={(o) => (!o ? onClose() : undefined)}
      title={`Put the payment for ${p.order.id} on hold?`}
      description="The payment can't be cleared or settled until Finance releases the hold. Nobody outside Finance is notified."
      confirmLabel="Put On Hold"
      reasonHint="Why the payment is held. Recorded in the audit log."
      testId="hold-dialog"
      onConfirm={async (reason) => {
        const r = await holdPayment(p.id, { reason });
        if (!r.ok) return r;
        toast.toast({ tone: "success", title: "Payment on hold", description: p.order.id });
        onDone(r.data);
        return null;
      }}
    />
  );
}

function ReleaseDialog({ payment: p, onClose, onDone }: PaymentActionDialogProps) {
  const toast = useToast();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    const r = await releasePayment(p.id, note.trim() ? { note: note.trim() } : {});
    setBusy(false);
    if (!r.ok) {
      setError(
        r.status === 409 && r.details.holdSource === "dispute"
          ? "This is a dispute hold. It is released when the order's last open dispute is resolved or closed."
          : failureText(r),
      );
      return;
    }
    toast.toast(
      r.data.status === "on_hold"
        ? {
            tone: "info",
            title: "Finance hold released; dispute hold remains",
            description: `${p.order.id} still has an open dispute, so the payment stays on hold.`,
          }
        : { tone: "success", title: "Hold released", description: p.order.id },
    );
    onDone(r.data);
  };
  return (
    <FormDialog
      open
      onClose={onClose}
      title={`Release the hold on ${p.order.id}?`}
      description="The payment returns to the status it had before the hold. If the order has an open dispute, the dispute keeps holding it."
      confirmLabel="Release Hold"
      busy={busy}
      error={error}
      onSubmit={() => void submit()}
      testId="release-dialog"
    >
      {p.hold?.reason ? (
        <p className="t-body text-ink">
          <span className="text-ink-muted">Hold reason: </span>
          {p.hold.reason}
        </p>
      ) : null}
      <FormField label="Note" optional hint="Recorded in the audit log.">
        <Textarea
          value={note}
          rows={2}
          maxLength={1000}
          onChange={(e) => setNote(e.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

function ReceiptDialog({ payment: p, onClose, onDone }: PaymentActionDialogProps) {
  const toast = useToast();
  const currency = (p.amount?.currency ?? p.order.total.currency) as Currency;
  const [amount, setAmount] = useState<bigint | null>(
    p.amount ? BigInt(p.amount.amountMinor) : null,
  );
  const [amountError, setAmountError] = useState<string | null>(null);
  const [receivedAt, setReceivedAt] = useState(today());
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refInput = useRef<HTMLInputElement>(null);
  const submit = async () => {
    const e: Record<string, string> = {};
    if (reference.trim().length < 3)
      e.reference = "Enter the bank reference (at least 3 characters).";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(receivedAt))
      e.receivedAt = "Choose the date the payment arrived.";
    else if (receivedAt > today()) e.receivedAt = "The date can't be in the future.";
    if (amount !== null && amount <= 0n) e.amountMinor = "Enter an amount greater than 0.";
    if (amountError) e.amountMinor = amountError;
    setErrors(e);
    setError(null);
    if (Object.keys(e).length) {
      if (e.reference) refInput.current?.focus();
      return;
    }
    setBusy(true);
    const r = await recordReceived(p.id, {
      receivedAt: `${receivedAt}T00:00:00Z`,
      reference: reference.trim(),
      ...(amount !== null ? { amountMinor: Number(amount) } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
    });
    setBusy(false);
    if (!r.ok) {
      const fe = issueMap(r);
      setErrors(fe);
      setError(Object.keys(fe).length ? null : failureText(r));
      return;
    }
    toast.toast({ tone: "success", title: "Payment receipt recorded", description: p.order.id });
    onDone(r.data);
  };
  return (
    <FormDialog
      open
      onClose={onClose}
      title={`Record the payment receipt for ${p.order.id}`}
      description="Record what Finance saw arrive at the supplier's bank. Tenzen does not move money; this is a tracking record."
      confirmLabel="Record Receipt"
      busy={busy}
      error={error}
      onSubmit={() => void submit()}
      testId="receipt-dialog"
      initialFocus={() => refInput.current}
    >
      <FormField
        label="Bank reference"
        required
        hint="SWIFT, BEFTN or L/C reference."
        error={errors.reference}
      >
        <Input
          ref={refInput}
          value={reference}
          maxLength={120}
          onChange={(e) => setReference(e.target.value)}
          data-testid="receipt-dialog-reference"
        />
      </FormField>
      <FormField label="Date received" required error={errors.receivedAt}>
        <DatePicker
          value={receivedAt}
          max={today()}
          onValueChange={setReceivedAt}
          data-testid="receipt-dialog-date"
        />
      </FormField>
      {p.masked ? null : (
        <FormField
          label="Amount received"
          optional
          hint="Defaults to the payment amount."
          error={errors.amountMinor}
        >
          <MoneyField
            valueMinor={amount}
            onValueChange={setAmount}
            onValidityChange={setAmountError}
            currency={currency}
            data-testid="receipt-dialog-amount"
          />
        </FormField>
      )}
      <FormField label="Note" optional error={errors.note}>
        <Textarea
          value={note}
          rows={2}
          maxLength={1000}
          onChange={(e) => setNote(e.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

function RefundDialog({ payment: p, disputes = [], onClose, onDone }: PaymentActionDialogProps) {
  const toast = useToast();
  const eligible = disputes.filter((d) => d.status === "resolved" || d.status === "closed");
  const currency = (p.amount?.currency ?? p.order.total.currency) as Currency;
  const [disputeId, setDisputeId] = useState(eligible[0]?.id ?? "");
  const [amount, setAmount] = useState<bigint | null>(null);
  const [amountError, setAmountError] = useState<string | null>(null);
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    const e: Record<string, string> = {};
    if (!disputeId) e.disputeId = "Choose the dispute whose decision this refund follows.";
    if (amount === null || amount <= 0n)
      e.amountMinor = amountError ?? "Enter the refunded amount.";
    if (reference.trim().length < 3)
      e.reference = "Enter the bank reference (at least 3 characters).";
    setErrors(e);
    setError(null);
    if (Object.keys(e).length) return;
    setBusy(true);
    const r = await recordRefund(p.id, {
      disputeId,
      amountMinor: Number(amount),
      reference: reference.trim(),
      ...(note.trim() ? { note: note.trim() } : {}),
    });
    setBusy(false);
    if (!r.ok) {
      const fe = issueMap(r);
      setErrors(fe);
      setError(Object.keys(fe).length ? null : failureText(r));
      return;
    }
    toast.toast({ tone: "success", title: "Refund recorded", description: p.order.id });
    onDone(r.data);
  };
  return (
    <FormDialog
      open
      onClose={onClose}
      title={`Record a refund for ${p.order.id}`}
      description="Refunds follow a dispute decision (full or partial refund). Record the refund the supplier paid back to the buyer; Tenzen moves no money."
      confirmLabel="Record Refund"
      busy={busy}
      error={error}
      onSubmit={() => void submit()}
      testId="refund-dialog"
    >
      {eligible.length === 0 ? (
        <InlineAlert tone="info" title="No resolved dispute">
          A refund can only be recorded after a dispute on this order is resolved with a refund
          decision.
        </InlineAlert>
      ) : (
        <FormField label="Dispute" required error={errors.disputeId}>
          <Select
            options={eligible.map((d) => ({ value: d.id, label: d.id }))}
            value={disputeId}
            onValueChange={setDisputeId}
          />
        </FormField>
      )}
      <FormField
        label="Refunded amount"
        required
        hint="At most the dispute's refund amount and the payment amount."
        error={errors.amountMinor}
      >
        <MoneyField
          valueMinor={amount}
          onValueChange={setAmount}
          onValidityChange={setAmountError}
          currency={currency}
          data-testid="refund-dialog-amount"
        />
      </FormField>
      <FormField label="Bank reference" required error={errors.reference}>
        <Input
          value={reference}
          maxLength={120}
          onChange={(e) => setReference(e.target.value)}
          data-testid="refund-dialog-reference"
        />
      </FormField>
      <FormField label="Note" optional error={errors.note}>
        <Textarea
          value={note}
          rows={2}
          maxLength={1000}
          onChange={(e) => setNote(e.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}
