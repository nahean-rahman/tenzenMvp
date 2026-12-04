"use client";
// STL-02 Create Settlement (WF-071 / WF-102; 06 §11 "Create settlement batches per supplier"; CTO D5: one batch is one
// supplier and one currency). Loads cleared payments that are not in a settlement yet (PAY-02 status=cleared), groups
// them per supplier and currency, and lets Finance pick the payments of one group. The server snapshots the FX rate,
// re-checks every payment and decides whether a second approval is needed (net over $50,000 in USD, BR-FIN-04).
import { useMemo, useState } from "react";
import type { Currency } from "@tenzen/shared";
import {
  Checkbox,
  DatePicker,
  FormField,
  InlineAlert,
  RadioGroup,
  RecordId,
  Skeleton,
  Textarea,
  useToast,
} from "@tenzen/ui";
import { useResource } from "@/components/admin/common/ui";
import { describeFailure } from "@/components/admin/common/api";
import { createSettlement, listPayments, type AdminPayment, type AdminSettlement } from "../api";
import { moneyText, selectedTotal, settlementCandidates } from "../format";
import { FormDialog, failureText, issueMap } from "./payment-actions";

export function CreateSettlementDialog({
  onClose,
  onCreated,
  supplierId,
}: {
  onClose: () => void;
  onCreated: (s: AdminSettlement) => void;
  /** Preselect a supplier's group (from a payment row). */
  supplierId?: string | undefined;
}) {
  const toast = useToast();
  const { res } = useResource(
    () => listPayments({ status: ["cleared"], sort: "created_desc", limit: 100 }),
    [],
  );
  const groups = useMemo(
    () => (res.state === "ready" ? settlementCandidates<AdminPayment>(res.data.items) : []),
    [res],
  );
  const [groupKey, setGroupKey] = useState<string | null>(null);
  const group =
    groups.find((g) => g.key === groupKey) ??
    (supplierId ? groups.find((g) => g.supplierId === supplierId) : undefined) ??
    groups[0] ??
    null;
  const [picked, setPicked] = useState<Record<string, Set<string>>>({});
  const selected = group
    ? (picked[group.key] ?? new Set(group.payments.map((p) => p.id)))
    : new Set<string>();
  const [periodStart, setPeriodStart] = useState("");
  const [periodEnd, setPeriodEnd] = useState("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = (id: string, on: boolean) => {
    if (!group) return;
    const next = new Set(selected);
    if (on) next.add(id);
    else next.delete(id);
    setPicked((p) => ({ ...p, [group.key]: next }));
  };
  const total = group ? selectedTotal(group.payments, selected) : null;

  const submit = async () => {
    const e: Record<string, string> = {};
    if (!group) {
      setError("There are no cleared payments to settle.");
      return;
    }
    if (selected.size === 0) e.paymentIds = "Choose at least one payment.";
    if ((periodStart && !periodEnd) || (!periodStart && periodEnd))
      e.periodEnd = "Choose both a start and an end date, or leave both empty.";
    else if (periodStart && periodEnd && periodStart > periodEnd)
      e.periodEnd = "The period end must not be before its start.";
    setErrors(e);
    setError(null);
    if (Object.keys(e).length) return;
    setBusy(true);
    const r = await createSettlement({
      supplierId: group.supplierId,
      paymentIds: [...selected],
      ...(periodStart && periodEnd ? { periodStart, periodEnd } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
    });
    setBusy(false);
    if (!r.ok) {
      const fe = issueMap(r);
      setErrors(fe);
      setError(
        r.reason === "bank_account_missing"
          ? "This supplier has no payout bank account on file. Ask them to add one before you create the settlement."
          : Object.keys(fe).length && !fe.supplierId
            ? null
            : (fe.supplierId ?? failureText(r)),
      );
      return;
    }
    toast.toast({
      tone: "success",
      title: `${r.data.id} created`,
      description: r.data.requiresSecondApproval
        ? "It is over $50,000, so two Finance approvals are needed."
        : "It is Scheduled and waiting for approval.",
    });
    onCreated(r.data);
  };

  return (
    <FormDialog
      open
      onClose={onClose}
      title="Create a settlement"
      description="Batch cleared payments of one supplier in one currency. The settlement starts as Scheduled; it is paid out after approval."
      confirmLabel="Create Settlement"
      busy={busy}
      error={error}
      onSubmit={() => void submit()}
      testId="create-settlement-dialog"
    >
      {res.state === "loading" ? (
        <div className="flex flex-col gap-2" aria-busy="true" data-testid="candidates-loading">
          <Skeleton className="h-6 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : res.state === "error" ? (
        <p role="alert" className="t-body text-error-strong">
          {describeFailure(res.failure, "load")}
        </p>
      ) : !group ? (
        <InlineAlert tone="info" title="Nothing to settle">
          No cleared payment is waiting for a settlement. Payments appear here once Finance clears
          them.
        </InlineAlert>
      ) : (
        <>
          {groups.length > 1 ? (
            <FormField label="Supplier and currency" required>
              <div data-testid="settlement-group">
                <RadioGroup
                  options={groups.map((g) => ({
                    value: g.key,
                    label: `${g.supplierName} · ${g.currency} (${g.payments.length})`,
                  }))}
                  value={group.key}
                  onValueChange={setGroupKey}
                />
              </div>
            </FormField>
          ) : (
            <p className="t-body text-ink">
              {group.supplierName} · {group.currency}
            </p>
          )}
          <fieldset className="flex flex-col gap-2" data-testid="settlement-payments">
            <legend className="t-body-strong mb-1 text-ink">Payments</legend>
            {group.payments.map((p) => (
              <div key={p.id} data-testid={`settlement-payment-${p.order.id}`}>
                <Checkbox
                  checked={selected.has(p.id)}
                  onCheckedChange={(c) => toggle(p.id, c === true)}
                  label={
                    <span className="inline-flex flex-wrap gap-x-2">
                      <RecordId id={p.order.id} />
                      <span className="text-ink-muted">{p.order.buyer.name}</span>
                      <span className="tabular-nums">{moneyText(p.amount, p.masked)}</span>
                    </span>
                  }
                />
              </div>
            ))}
            {errors.paymentIds ? (
              <p role="alert" className="t-small text-error-strong">
                {errors.paymentIds}
              </p>
            ) : null}
          </fieldset>
          <p className="t-body text-ink" data-testid="settlement-gross">
            <span className="text-ink-muted">Gross of the selected payments: </span>
            <span className="t-body-strong tabular-nums">
              {total === null
                ? "Hidden"
                : moneyText({ amountMinor: total, currency: group.currency as Currency })}
            </span>
          </p>
          <InlineAlert tone="info" title="Two-person approval">
            If the net payout is over $50,000 (in USD at today&apos;s rate), two different Finance
            users must approve it.
          </InlineAlert>
          <div className="grid gap-4 md:grid-cols-2">
            <FormField label="Period start" optional error={errors.periodStart}>
              <DatePicker value={periodStart} onValueChange={setPeriodStart} />
            </FormField>
            <FormField
              label="Period end"
              optional
              hint="Defaults to the payments' clearance dates."
              error={errors.periodEnd}
            >
              <DatePicker value={periodEnd} onValueChange={setPeriodEnd} />
            </FormField>
          </div>
          <FormField label="Note" optional hint="Recorded in the audit log." error={errors.note}>
            <Textarea
              value={note}
              rows={2}
              maxLength={1000}
              onChange={(e) => setNote(e.target.value)}
            />
          </FormField>
        </>
      )}
    </FormDialog>
  );
}
