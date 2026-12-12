"use client";
// Settlement actions (WF-071, WF-102; 08 §I Scheduled → Processing → Paid / Failed, Failed → Processing):
// STL-04 Approve (two-person rule over $50,000 net USD, BR-FIN-04/05: the server refuses the same Finance user twice
// with 409), STL-05 Mark Paid with the payout reference, STL-06 Mark Failed with a reason, STL-07 Retry. D-24: the
// platform moves no money; these record what Finance did at the bank. Every dialog keeps the input on a refusal.
// D-31: the second approval needs the Finance role (B-106; 409 `finance_approver_required`), and STL-08 Record
// Reconciliation (B-18, FF_BANK_RECONCILIATION) stores the bank-statement match of a Paid batch.
import { useRef, useState } from "react";
import {
  DatePicker,
  FormField,
  Input,
  MoneyField,
  Textarea,
  TwoPersonApprovalBanner,
  useToast,
} from "@tenzen/ui";
import { ReasonDialog } from "@/components/admin/common/ui";
import {
  approveSettlement,
  markSettlementFailed,
  markSettlementPaid,
  reconcileSettlement,
  retrySettlement,
  type AdminSettlement,
} from "../api";
import { bankText, moneyText } from "../format";
import { FormDialog, failureText, issueMap } from "./payment-actions";

export type SettlementAction = "approve" | "mark_paid" | "mark_failed" | "retry" | "reconcile";

/** The fields every settlement dialog reads (a list row or the full record). */
export type SettlementLikeRow = Pick<
  AdminSettlement,
  | "id"
  | "status"
  | "supplier"
  | "net"
  | "netUsd"
  | "masked"
  | "currency"
  | "requiresSecondApproval"
  | "firstApprovedBy"
  | "firstApprovedAt"
  | "secondApprovedBy"
  | "secondApprovedAt"
  | "bankLast4"
>;

const today = () => new Date().toISOString().slice(0, 10);

/** Actor refs may carry a null id; the approval banner needs `{ id, name }`. */
export function approvalOf(s: SettlementLikeRow) {
  const ref = (a: SettlementLikeRow["firstApprovedBy"]) =>
    a ? { id: a.id ?? "", name: a.name } : null;
  return {
    status: s.status,
    requiresSecondApproval: s.requiresSecondApproval,
    firstApprovedBy: ref(s.firstApprovedBy),
    firstApprovedAt: s.firstApprovedAt,
    secondApprovedBy: ref(s.secondApprovedBy),
    secondApprovedAt: s.secondApprovedAt,
  };
}

export interface SettlementActionDialogProps {
  action: SettlementAction;
  settlement: SettlementLikeRow;
  viewerId: string | null;
  onClose: () => void;
  onDone: (s: AdminSettlement) => void;
}

/** One settlement action dialog; mount it only while the action is open. */
export function SettlementActionDialog(props: SettlementActionDialogProps) {
  switch (props.action) {
    case "approve":
      return <ApproveDialog {...props} />;
    case "mark_paid":
      return <MarkPaidDialog {...props} />;
    case "mark_failed":
      return <MarkFailedDialog {...props} />;
    case "retry":
      return <RetryDialog {...props} />;
    case "reconcile":
      return <ReconcileDialog {...props} />;
  }
}

/** STL-08 (B-18): the bank-statement reference and amount of a Paid batch's payout. */
function ReconcileDialog({ settlement: s, onClose, onDone }: SettlementActionDialogProps) {
  const toast = useToast();
  const [reference, setReference] = useState("");
  const [amount, setAmount] = useState<bigint | null>(s.net ? BigInt(s.net.amountMinor) : null);
  const [amountError, setAmountError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refInput = useRef<HTMLInputElement>(null);
  const submit = async () => {
    const e: Record<string, string> = {};
    if (reference.trim().length < 3) e.statementReference = "Enter the bank statement reference (at least 3 characters).";
    if (amount === null || amount < 0n) e.matchedAmountMinor = amountError ?? "Enter the amount on the bank statement.";
    setErrors(e);
    setError(null);
    if (Object.keys(e).length) {
      if (e.statementReference) refInput.current?.focus();
      return;
    }
    setBusy(true);
    const r = await reconcileSettlement(s.id, {
      statementReference: reference.trim(),
      matchedAmountMinor: Number(amount),
      ...(note.trim() ? { note: note.trim() } : {}),
    });
    setBusy(false);
    if (!r.ok) {
      const fe = issueMap(r);
      setErrors(fe);
      setError(
        Object.keys(fe).length
          ? null
          : r.status === 409 && r.reason === "already_reconciled"
            ? "This settlement is already reconciled with another statement line."
            : failureText(r),
      );
      return;
    }
    toast.toast({ tone: "success", title: `${s.id} reconciled`, description: `Matched to ${reference.trim()}.` });
    onDone(r.data);
  };
  return (
    <FormDialog
      open
      onClose={onClose}
      title={`Reconcile ${s.id}`}
      description="Record the bank statement line that shows this payout. Tracking only: nothing is paid again."
      confirmLabel="Record Reconciliation"
      busy={busy}
      error={error}
      onSubmit={() => void submit()}
      testId="reconcile-dialog"
      initialFocus={() => refInput.current}
    >
      <Summary s={s} />
      <FormField label="Statement reference" required hint="The bank line, e.g. SWIFT 0091." error={errors.statementReference}>
        <Input
          ref={refInput}
          value={reference}
          maxLength={120}
          onChange={(e) => setReference(e.target.value)}
          data-testid="reconcile-dialog-reference"
        />
      </FormField>
      <FormField label="Amount on the statement" required error={errors.matchedAmountMinor}>
        <MoneyField
          valueMinor={amount}
          onValueChange={setAmount}
          onValidityChange={setAmountError}
          currency={s.currency}
          data-testid="reconcile-dialog-amount"
        />
      </FormField>
      <FormField label="Note" optional hint="Recorded in the audit log.">
        <Textarea value={note} rows={2} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
      </FormField>
    </FormDialog>
  );
}

function Summary({ s }: { s: SettlementLikeRow }) {
  return (
    <dl className="grid grid-cols-2 gap-3">
      <div>
        <dt className="t-small text-ink-muted">Supplier</dt>
        <dd className="t-body text-ink">{s.supplier.name}</dd>
      </div>
      <div>
        <dt className="t-small text-ink-muted">Net payout</dt>
        <dd className="t-body-strong text-ink" data-testid="settlement-dialog-net">
          {moneyText(s.net, s.masked)}
        </dd>
      </div>
      <div>
        <dt className="t-small text-ink-muted">Bank account</dt>
        <dd className="t-body text-ink">{bankText(s.bankLast4)}</dd>
      </div>
      {s.currency !== "USD" ? (
        <div>
          <dt className="t-small text-ink-muted">Net in USD</dt>
          <dd className="t-body text-ink">{moneyText(s.netUsd, s.masked)}</dd>
        </div>
      ) : null}
    </dl>
  );
}

function ApproveDialog({ settlement: s, viewerId, onClose, onDone }: SettlementActionDialogProps) {
  const toast = useToast();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const approval = approvalOf(s);
  const isSecond = s.requiresSecondApproval && !!s.firstApprovedBy;
  const submit = async () => {
    setBusy(true);
    setError(null);
    const r = await approveSettlement(s.id, note.trim() ? { note: note.trim() } : {});
    setBusy(false);
    if (!r.ok) {
      setError(
        r.status === 409 && r.reason === "second_approver_required"
          ? "You already approved this settlement. Another Finance user must give the second approval."
          : r.status === 409 && r.reason === "finance_approver_required"
            ? "The second approval must come from a Finance user."
            : failureText(r),
      );
      return;
    }
    toast.toast(
      r.data.status === "processing"
        ? {
            tone: "success",
            title: `${s.id} approved`,
            description: "It is now Processing. Mark it paid once the bank confirms the transfer.",
          }
        : {
            tone: "success",
            title: "First approval recorded",
            description: `${s.id} needs a second approval from another Finance user.`,
          },
    );
    onDone(r.data);
  };
  return (
    <FormDialog
      open
      onClose={onClose}
      title={isSecond ? `Give the second approval for ${s.id}?` : `Approve ${s.id}?`}
      description={
        s.requiresSecondApproval && !isSecond
          ? "This settlement is over $50,000, so a second Finance user must also approve it before it moves to Processing."
          : "The settlement moves to Processing. Then transfer the payout at the bank and mark it paid."
      }
      confirmLabel={isSecond ? "Give Second Approval" : "Approve Settlement"}
      busy={busy}
      error={error}
      onSubmit={() => void submit()}
      testId="approve-dialog"
    >
      <Summary s={s} />
      <TwoPersonApprovalBanner {...approval} viewerId={viewerId} settlementId={s.id} />
      <FormField label="Note" optional hint="Recorded in the audit log.">
        <Textarea
          value={note}
          rows={2}
          maxLength={1000}
          onChange={(e) => setNote(e.target.value)}
          data-testid="approve-dialog-note"
        />
      </FormField>
    </FormDialog>
  );
}

function MarkPaidDialog({ settlement: s, onClose, onDone }: SettlementActionDialogProps) {
  const toast = useToast();
  const [reference, setReference] = useState("");
  const [paidAt, setPaidAt] = useState(today());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refInput = useRef<HTMLInputElement>(null);
  const submit = async () => {
    const e: Record<string, string> = {};
    if (reference.trim().length < 3)
      e.reference = "Enter the bank's payout reference (at least 3 characters).";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(paidAt)) e.paidAt = "Choose the date the payout was sent.";
    else if (paidAt > today()) e.paidAt = "The payout date can't be in the future.";
    setErrors(e);
    setError(null);
    if (Object.keys(e).length) {
      if (e.reference) refInput.current?.focus();
      return;
    }
    setBusy(true);
    const r = await markSettlementPaid(s.id, {
      reference: reference.trim(),
      paidAt: `${paidAt}T00:00:00Z`,
    });
    setBusy(false);
    if (!r.ok) {
      const fe = issueMap(r);
      setErrors(fe);
      setError(Object.keys(fe).length ? null : failureText(r));
      return;
    }
    toast.toast({
      tone: "success",
      title: `${s.id} marked paid`,
      description: `${s.supplier.name} is notified. Its payments are now Settled.`,
    });
    onDone(r.data);
  };
  return (
    <FormDialog
      open
      onClose={onClose}
      title={`Mark ${s.id} as paid?`}
      description="Record the bank reference of the payout. The supplier is notified and the payments in this settlement become Settled."
      confirmLabel="Mark Paid"
      busy={busy}
      error={error}
      onSubmit={() => void submit()}
      testId="mark-paid-dialog"
      initialFocus={() => refInput.current}
    >
      <Summary s={s} />
      <FormField
        label="Payout reference"
        required
        hint="SWIFT, BEFTN or bank transfer reference."
        error={errors.reference}
      >
        <Input
          ref={refInput}
          value={reference}
          maxLength={120}
          onChange={(e) => setReference(e.target.value)}
          data-testid="mark-paid-dialog-reference"
        />
      </FormField>
      <FormField label="Paid on" required error={errors.paidAt}>
        <DatePicker
          value={paidAt}
          max={today()}
          onValueChange={setPaidAt}
          data-testid="mark-paid-dialog-date"
        />
      </FormField>
    </FormDialog>
  );
}

function MarkFailedDialog({ settlement: s, onClose, onDone }: SettlementActionDialogProps) {
  const toast = useToast();
  return (
    <ReasonDialog
      open
      onOpenChange={(o) => (!o ? onClose() : undefined)}
      title={`Mark ${s.id} as failed?`}
      description="Use this when the bank returned or rejected the payout. Super Admins are alerted; you can retry the payout later."
      confirmLabel="Mark Failed"
      tone="danger"
      reasonHint="What the bank reported. Recorded in the audit log."
      testId="mark-failed-dialog"
      onConfirm={async (reason) => {
        const r = await markSettlementFailed(s.id, { reason });
        if (!r.ok) return r;
        toast.toast({ tone: "info", title: `${s.id} marked failed`, description: reason });
        onDone(r.data);
        return null;
      }}
    />
  );
}

function RetryDialog({ settlement: s, onClose, onDone }: SettlementActionDialogProps) {
  const toast = useToast();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    const r = await retrySettlement(s.id, note.trim() ? { note: note.trim() } : {});
    setBusy(false);
    if (!r.ok) {
      setError(failureText(r));
      return;
    }
    toast.toast({
      tone: "success",
      title: `${s.id} is Processing again`,
      description: "Send the payout again, then mark it paid.",
    });
    onDone(r.data);
  };
  return (
    <FormDialog
      open
      onClose={onClose}
      title={`Retry the payout for ${s.id}?`}
      description="The settlement moves back to Processing so Finance can send the payout again. Check the supplier's bank details first."
      confirmLabel="Retry Payout"
      busy={busy}
      error={error}
      onSubmit={() => void submit()}
      testId="retry-dialog"
    >
      <Summary s={s} />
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
