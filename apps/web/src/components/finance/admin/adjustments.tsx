"use client";
// WF-071 "Manual Adjustment" (B-18 / BR-FIN-19 approved D-31, FF_BANK_RECONCILIATION; F-ADM-28): the posted ADJ-
// adjustments (STL-11, newest first) and "Post Adjustment" (STL-12) for `admin.finance.settle`. "Adjustments are logged
// with your name and need a reason." Tracking only (D-24): no money moves and no settlement total changes; the supplier
// sees the adjustment on the WF-053 ledger (SFIN-06). The server checks every field again.
import { useRef, useState } from "react";
import type { Currency } from "@tenzen/shared";
import {
  Badge,
  Button,
  DataTable,
  DateText,
  EmptyState,
  FormField,
  Input,
  MoneyField,
  RecordId,
  Select,
  Textarea,
  useToast,
  type Column,
} from "@tenzen/ui";
import { ListSkeleton, LoadFailure, useResource } from "@/components/admin/common/ui";
import { listAdjustments, postAdjustment, type LedgerAdjustment } from "../api";
import { Amount, Stack } from "../ui";
import { FormDialog, failureText, issueMap } from "./payment-actions";

export function AdjustmentsCard({ canPost, onPosted }: { canPost: boolean; onPosted?: () => void }) {
  const list = useResource(() => listAdjustments({ limit: 10 }), []);
  const [posting, setPosting] = useState(false);
  const columns: Column<LedgerAdjustment>[] = [
    {
      id: "id",
      header: "Adjustment",
      hideable: false,
      mobile: "title",
      cell: (a) => <Stack title={<RecordId id={a.id} />} sub={a.supplier.name} />,
    },
    {
      id: "reason",
      header: "Reason",
      mobile: "field",
      cell: (a) => (
        <Stack
          title={a.reason}
          sub={[a.orderId, a.settlementId].filter(Boolean).join(" · ") || undefined}
        />
      ),
    },
    {
      id: "amount",
      header: "Amount",
      align: "right",
      mobile: "field",
      cell: (a) => (
        <span className="flex flex-col items-end gap-1">
          <Amount value={a.amount} masked={a.masked} align="end" />
          <Badge tone={a.direction === "credit" ? "success" : "warning"}>
            {a.direction === "credit" ? "Credit" : "Debit"}
          </Badge>
        </span>
      ),
    },
    {
      id: "posted",
      header: "Posted",
      mobile: "field",
      cell: (a) => (
        <Stack title={<DateText value={a.createdAt} />} sub={a.postedBy ? `by ${a.postedBy.name}` : undefined} />
      ),
    },
  ];
  return (
    <section aria-labelledby="adjustments-heading" className="flex flex-col gap-4" data-testid="adjustments">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="flex flex-col gap-1">
          <h2 id="adjustments-heading" className="t-h2 text-ink">
            Manual adjustments
          </h2>
          <p className="t-body text-ink-muted">Adjustments are logged with your name and need a reason.</p>
        </div>
        {canPost ? (
          <Button variant="outline" onClick={() => setPosting(true)} data-testid="post-adjustment">
            Post Adjustment
          </Button>
        ) : null}
      </div>
      {list.res.state === "loading" ? (
        <ListSkeleton label="Loading adjustments" columns={4} />
      ) : list.res.state === "error" ? (
        <LoadFailure
          failure={list.res.failure}
          onRetry={() => void list.reload()}
          resource="the adjustments"
          next="/admin/finance?tab=operations"
        />
      ) : (
        <DataTable<LedgerAdjustment>
          tableFrom="52rem"
          label="Manual adjustments"
          columns={columns}
          rows={list.res.data.items}
          getRowId={(a) => a.id}
          getRowLabel={(a) => a.id}
          columnToggle={false}
          maxHeightClass="max-h-none"
          empty={
            <EmptyState
              title="No adjustments yet"
              description="Post an adjustment to correct a supplier's ledger, for example a freight reimbursement."
            />
          }
        />
      )}
      {posting ? (
        <PostAdjustmentDialog
          onClose={() => setPosting(false)}
          onDone={() => {
            setPosting(false);
            void list.reload({ quiet: true });
            onPosted?.();
          }}
        />
      ) : null}
    </section>
  );
}

function PostAdjustmentDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [supplierId, setSupplierId] = useState("");
  const [direction, setDirection] = useState<"credit" | "debit">("credit");
  const [currency, setCurrency] = useState<Currency>("USD");
  const [amount, setAmount] = useState<bigint | null>(null);
  const [amountError, setAmountError] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [orderId, setOrderId] = useState("");
  const [settlementId, setSettlementId] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);
  const submit = async () => {
    const e: Record<string, string> = {};
    if (!/^SUP-\d{4,8}$/.test(supplierId.trim())) e.supplierId = "Enter the supplier ID, e.g. SUP-1014.";
    if (amount === null || amount <= 0n) e.amountMinor = amountError ?? "Enter the adjustment amount.";
    if (reason.trim().length < 3) e.reason = "Give a reason (at least 3 characters).";
    if (orderId.trim() && !/^ORD-\d{4,8}$/.test(orderId.trim())) e.orderId = "Use an order ID, e.g. ORD-24018.";
    if (settlementId.trim() && !/^STL-\d{4,8}$/.test(settlementId.trim())) e.settlementId = "Use a settlement ID, e.g. STL-3307.";
    setErrors(e);
    setError(null);
    if (Object.keys(e).length) return;
    setBusy(true);
    const r = await postAdjustment({
      supplierId: supplierId.trim(),
      direction,
      amountMinor: Number(amount),
      currency,
      reason: reason.trim(),
      ...(orderId.trim() ? { orderId: orderId.trim() } : {}),
      ...(settlementId.trim() ? { settlementId: settlementId.trim() } : {}),
    });
    setBusy(false);
    if (!r.ok) {
      const fe = issueMap(r);
      setErrors(fe);
      setError(Object.keys(fe).length ? null : failureText(r));
      return;
    }
    toast.toast({ tone: "success", title: `${r.data.id} posted`, description: `${r.data.supplier.name}: ${r.data.reason}` });
    onDone();
  };
  return (
    <FormDialog
      open
      onClose={onClose}
      title="Post a manual adjustment"
      description="Adjustments are logged with your name and need a reason. They show on the supplier's ledger; no money moves."
      confirmLabel="Post Adjustment"
      busy={busy}
      error={error}
      onSubmit={() => void submit()}
      testId="adjustment-dialog"
      initialFocus={() => first.current}
    >
      <FormField label="Supplier ID" required error={errors.supplierId}>
        <Input
          ref={first}
          value={supplierId}
          maxLength={12}
          placeholder="SUP-1014"
          onChange={(e) => setSupplierId(e.target.value.toUpperCase())}
          data-testid="adjustment-supplier"
        />
      </FormField>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField label="Type" required>
          <Select
            options={[
              { value: "credit", label: "Credit (owed to the supplier)" },
              { value: "debit", label: "Debit (owed by the supplier)" },
            ]}
            value={direction}
            onValueChange={(v) => setDirection(v as "credit" | "debit")}
            data-testid="adjustment-direction"
          />
        </FormField>
        <FormField label="Currency" required>
          <Select
            options={[
              { value: "USD", label: "USD" },
              { value: "BDT", label: "BDT" },
            ]}
            value={currency}
            onValueChange={(v) => setCurrency(v as Currency)}
          />
        </FormField>
      </div>
      <FormField label="Amount" required error={errors.amountMinor}>
        <MoneyField
          valueMinor={amount}
          onValueChange={setAmount}
          onValidityChange={setAmountError}
          currency={currency}
          data-testid="adjustment-amount"
        />
      </FormField>
      <FormField label="Reason" required hint="Shown to the supplier on their ledger and kept in the audit log." error={errors.reason}>
        <Textarea
          value={reason}
          rows={2}
          maxLength={2000}
          onChange={(e) => setReason(e.target.value)}
          data-testid="adjustment-reason"
        />
      </FormField>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField label="Order" optional error={errors.orderId}>
          <Input value={orderId} maxLength={12} placeholder="ORD-24018" onChange={(e) => setOrderId(e.target.value.toUpperCase())} />
        </FormField>
        <FormField label="Settlement" optional error={errors.settlementId}>
          <Input
            value={settlementId}
            maxLength={12}
            placeholder="STL-3307"
            onChange={(e) => setSettlementId(e.target.value.toUpperCase())}
          />
        </FormField>
      </div>
    </FormDialog>
  );
}
