"use client";
// WF-102 bank-line reconciliation (B-18 / BR-FIN-19 approved D-31, FF_BANK_RECONCILIATION; F-ADM-28): "Import Bank
// Statement" (STL-13, a CSV with date, amount, currency, reference, description), the imported lines (STL-14, Unmatched
// first) and manual matching (STL-15): a money-in line to one payment of an order, a payout line to one settlement,
// "Mark as Fee Difference" when the amounts differ; "Undo Match" (STL-16). There is no automatic matching and no
// suggested match (B-18): Finance picks every match. Tracking only (D-24): no payment or settlement status changes.
import { useRef, useState } from "react";
import {
  Badge,
  Button,
  Checkbox,
  CursorPagination,
  DataTable,
  DateText,
  EmptyState,
  FormField,
  InlineAlert,
  Input,
  PaymentStatusBadge,
  Select,
  Textarea,
  useToast,
  type Column,
} from "@tenzen/ui";
import { ListSkeleton, LoadFailure, useResource } from "@/components/admin/common/ui";
import {
  importBankStatement,
  listBankLines,
  listOrderPayments,
  matchBankLine,
  unmatchBankLine,
  type AdminPayment,
  type BankLine,
} from "../api";
import { moneyText } from "../format";
import { Amount, Stack } from "../ui";
import { FormDialog, failureText, issueMap } from "./payment-actions";

type StatusFilter = "all" | "unmatched" | "matched";

export function BankReconciliation({ canSettle }: { canSettle: boolean }) {
  const [status, setStatus] = useState<StatusFilter>("unmatched");
  const [cursor, setCursor] = useState<string | undefined>(undefined);
  const [cursors, setCursors] = useState<string[]>([]);
  const [importing, setImporting] = useState(false);
  const [matching, setMatching] = useState<BankLine | null>(null);
  const [unmatching, setUnmatching] = useState<BankLine | null>(null);
  const lines = useResource(
    () => listBankLines({ ...(status !== "all" ? { status } : {}), ...(cursor ? { cursor } : {}), limit: 25 }),
    [status, cursor],
  );
  const refresh = () => void lines.reload({ quiet: true });
  const columns: Column<BankLine>[] = [
    {
      id: "line",
      header: "Bank line",
      hideable: false,
      mobile: "title",
      cell: (l) => <Stack title={l.reference} sub={l.description ?? undefined} />,
    },
    { id: "date", header: "Date", mobile: "field", cell: (l) => <DateText value={`${l.valueDate}T00:00:00Z`} /> },
    {
      id: "amount",
      header: "Amount",
      align: "right",
      mobile: "field",
      cell: (l) => (
        <span className="flex flex-col items-end">
          <Amount value={l.amount} masked={l.masked} align="end" />
          <span className="t-small text-ink-muted">{l.direction === "credit" ? "Money in" : "Money out"}</span>
        </span>
      ),
    },
    {
      id: "match",
      header: "Match",
      mobile: "field",
      cell: (l) =>
        l.match ? (
          <Stack
            title={l.match.kind === "payment" ? `${l.match.orderId ?? "Payment"} payment` : (l.match.settlementId ?? "Settlement")}
            sub={
              l.match.feeDifference && l.match.feeDifference.amountMinor !== 0
                ? `Fee difference ${moneyText(l.match.feeDifference, l.masked)}`
                : "Exact"
            }
          />
        ) : (
          <span className="t-body text-ink-muted">Not matched</span>
        ),
    },
    {
      id: "status",
      header: "Status",
      mobile: "status",
      cell: (l) => <Badge tone={l.status === "matched" ? "success" : "warning"}>{l.status === "matched" ? "Reconciled" : "Unmatched"}</Badge>,
    },
  ];
  return (
    <section aria-labelledby="bank-lines-heading" className="flex flex-col gap-4" data-testid="bank-reconciliation">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="flex flex-col gap-1">
          <h2 id="bank-lines-heading" className="t-h2 text-ink">
            Bank reconciliation
          </h2>
          <p className="t-body text-ink-muted">
            Import a bank statement, then match each line by hand to a buyer payment or a settlement payout.
          </p>
        </div>
        {canSettle ? (
          <Button variant="outline" onClick={() => setImporting(true)} data-testid="import-statement">
            Import Bank Statement
          </Button>
        ) : null}
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <FormField label="Show">
          <Select
            options={[
              { value: "unmatched", label: `Unmatched${lines.res.state === "ready" ? ` (${lines.res.data.counts.unmatched})` : ""}` },
              { value: "matched", label: `Reconciled${lines.res.state === "ready" ? ` (${lines.res.data.counts.matched})` : ""}` },
              { value: "all", label: "All lines" },
            ]}
            value={status}
            onValueChange={(v) => {
              setStatus(v as StatusFilter);
              setCursor(undefined);
              setCursors([]);
            }}
            data-testid="bank-lines-filter"
          />
        </FormField>
      </div>
      {lines.res.state === "loading" ? (
        <ListSkeleton label="Loading bank lines" columns={5} />
      ) : lines.res.state === "error" ? (
        <LoadFailure
          failure={lines.res.failure}
          onRetry={() => void lines.reload()}
          resource="the bank lines"
          next="/admin/finance/settlements"
        />
      ) : (
        <>
          <DataTable<BankLine>
            tableFrom="52rem"
            mobileStatus="below"
            label="Bank lines"
            columns={columns}
            rows={lines.res.data.items}
            getRowId={(l) => l.id}
            getRowLabel={(l) => l.reference}
            columnToggle={false}
            maxHeightClass="max-h-none"
            rowActions={(l) =>
              canSettle ? (
                <span className="flex flex-wrap gap-2" data-line-actions={l.reference}>
                  {l.status === "unmatched" ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setMatching(l)}
                      aria-label={`Match ${l.reference}`}
                      data-testid={`match-${l.id}`}
                    >
                      Match
                    </Button>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setUnmatching(l)}
                      aria-label={`Undo the match of ${l.reference}`}
                      data-testid={`unmatch-${l.id}`}
                    >
                      Undo Match
                    </Button>
                  )}
                </span>
              ) : null
            }
            empty={
              <EmptyState
                title={status === "matched" ? "No reconciled lines" : "No bank lines to match"}
                description="Import a bank statement (CSV) to reconcile buyer payments and payouts."
              />
            }
          />
          <CursorPagination
            hasPrev={cursors.length > 0}
            hasNext={!!lines.res.data.nextCursor}
            summary={`Page ${cursors.length + 1}`}
            onPrev={() => {
              const prev = [...cursors];
              const back = prev.pop();
              setCursors(prev);
              setCursor(back === "" ? undefined : back);
            }}
            onNext={() => {
              if (lines.res.state !== "ready" || !lines.res.data.nextCursor) return;
              setCursors([...cursors, cursor ?? ""]);
              setCursor(lines.res.data.nextCursor);
            }}
          />
        </>
      )}
      {importing ? (
        <ImportDialog
          onClose={() => setImporting(false)}
          onDone={() => {
            setImporting(false);
            setStatus("unmatched");
            setCursor(undefined);
            setCursors([]);
            refresh();
          }}
        />
      ) : null}
      {matching ? (
        <MatchDialog
          line={matching}
          onClose={() => setMatching(null)}
          onDone={() => {
            setMatching(null);
            refresh();
          }}
        />
      ) : null}
      {unmatching ? (
        <UnmatchDialog
          line={unmatching}
          onClose={() => setUnmatching(null)}
          onDone={() => {
            setUnmatching(null);
            refresh();
          }}
        />
      ) : null}
    </section>
  );
}

const MAX_CSV_BYTES = 2_000_000;

function ImportDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issues, setIssues] = useState<string[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const submit = async () => {
    setError(null);
    setIssues([]);
    if (!file) {
      setError("Choose the bank statement CSV file.");
      return;
    }
    if (file.size > MAX_CSV_BYTES) {
      setError("The file is larger than 2 MB. Split the statement and import it in parts.");
      return;
    }
    setBusy(true);
    const csv = await file.text();
    const r = await importBankStatement({ fileName: file.name.slice(0, 200), csv });
    setBusy(false);
    if (!r.ok) {
      if (r.issues.length) setIssues(r.issues.map((i) => i.message));
      else setError(failureText(r));
      return;
    }
    toast.toast({ tone: "success", title: "Bank statement imported", description: `${r.data.lineCount} lines to match from ${r.data.fileName}.` });
    onDone();
  };
  return (
    <FormDialog
      open
      onClose={onClose}
      title="Import a bank statement"
      description="A CSV file with the columns date (YYYY-MM-DD), amount (negative for money out), currency (USD or BDT), reference and description. Lines are not matched automatically."
      confirmLabel="Import Statement"
      busy={busy}
      error={error}
      onSubmit={() => void submit()}
      testId="import-dialog"
      initialFocus={() => input.current}
    >
      <FormField label="Statement file" required hint="CSV, at most 2 MB and 5,000 lines.">
        <input
          ref={input}
          type="file"
          accept=".csv,text/csv"
          className="t-body text-ink"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          data-testid="import-dialog-file"
        />
      </FormField>
      {issues.length ? (
        <InlineAlert tone="error" title="Fix these rows and import the file again">
          <ul className="list-disc pl-5" data-testid="import-dialog-issues">
            {issues.slice(0, 10).map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
          {issues.length > 10 ? <p>{`…and ${issues.length - 10} more.`}</p> : null}
        </InlineAlert>
      ) : null}
    </FormDialog>
  );
}

function MatchDialog({ line, onClose, onDone }: { line: BankLine; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const moneyIn = line.direction === "credit";
  const [orderId, setOrderId] = useState("");
  const [payments, setPayments] = useState<AdminPayment[] | null>(null);
  const [paymentId, setPaymentId] = useState("");
  const [settlementId, setSettlementId] = useState("");
  const [feeDifference, setFeeDifference] = useState(false);
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);
  const find = async () => {
    setErrors({});
    if (!/^ORD-\d{4,8}$/.test(orderId.trim())) {
      setErrors({ orderId: "Enter the order ID, e.g. ORD-24018." });
      return;
    }
    const r = await listOrderPayments(orderId.trim());
    if (!r.ok) {
      setError(failureText(r));
      return;
    }
    setPayments(r.data.items);
    setPaymentId(r.data.items.length === 1 ? r.data.items[0]!.id : "");
    if (!r.data.items.length) setErrors({ orderId: "This order has no payment record." });
  };
  const submit = async () => {
    const e: Record<string, string> = {};
    if (moneyIn && !paymentId) e.paymentId = "Find the order and choose its payment.";
    if (!moneyIn && !/^STL-\d{4,8}$/.test(settlementId.trim())) e.settlementId = "Enter the settlement ID, e.g. STL-3307.";
    setErrors(e);
    setError(null);
    if (Object.keys(e).length) return;
    setBusy(true);
    const r = await matchBankLine(line.id, {
      ...(moneyIn ? { paymentId } : { settlementId: settlementId.trim() }),
      ...(feeDifference ? { feeDifference: true } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
    });
    setBusy(false);
    if (!r.ok) {
      const fe = issueMap(r);
      setErrors(fe);
      setError(
        Object.keys(fe).length
          ? null
          : r.reason === "already_matched"
            ? "That payment or settlement is already matched to another bank line."
            : failureText(r),
      );
      return;
    }
    toast.toast({ tone: "success", title: `${line.reference} reconciled`, description: r.data.match?.orderId ?? r.data.match?.settlementId ?? "" });
    onDone();
  };
  return (
    <FormDialog
      open
      onClose={onClose}
      title={`Match ${line.reference}`}
      description={
        moneyIn
          ? "Money in: choose the buyer payment this line pays. Record the receipt on the payment separately."
          : "Money out: choose the settlement whose payout this line shows (Processing or Paid)."
      }
      confirmLabel="Match Line"
      busy={busy}
      error={error}
      onSubmit={() => void submit()}
      testId="match-dialog"
      initialFocus={() => first.current}
    >
      <p className="t-body text-ink">
        {moneyText(line.amount, line.masked)} · <DateText value={`${line.valueDate}T00:00:00Z`} />
      </p>
      {moneyIn ? (
        <>
          <FormField label="Order" required error={errors.orderId}>
            <span className="flex gap-2">
              <Input
                ref={first}
                value={orderId}
                maxLength={12}
                placeholder="ORD-24018"
                onChange={(e) => setOrderId(e.target.value.toUpperCase())}
                data-testid="match-dialog-order"
              />
              <Button variant="outline" onClick={() => void find()} data-testid="match-dialog-find">
                Find
              </Button>
            </span>
          </FormField>
          {payments?.length ? (
            <FormField label="Payment" required error={errors.paymentId}>
              <Select
                options={payments.map((p) => ({
                  value: p.id,
                  label: `${p.label ?? "Payment"} · ${moneyText(p.amount, p.masked)}`,
                }))}
                value={paymentId}
                onValueChange={setPaymentId}
                data-testid="match-dialog-payment"
              />
              {paymentId ? (
                <span className="mt-1 inline-flex">
                  <PaymentStatusBadge status={payments.find((p) => p.id === paymentId)!.status} />
                </span>
              ) : null}
            </FormField>
          ) : null}
        </>
      ) : (
        <FormField label="Settlement" required error={errors.settlementId}>
          <Input
            ref={first}
            value={settlementId}
            maxLength={12}
            placeholder="STL-3307"
            onChange={(e) => setSettlementId(e.target.value.toUpperCase())}
            data-testid="match-dialog-settlement"
          />
        </FormField>
      )}
      <FormField label="Fee difference" error={errors.feeDifference}>
        <Checkbox
          checked={feeDifference}
          onCheckedChange={(c) => setFeeDifference(c === true)}
          label="Mark as Fee Difference (the bank line differs from the expected amount, e.g. a bank fee)"
          data-testid="match-dialog-fee"
        />
      </FormField>
      <FormField label="Note" optional>
        <Textarea value={note} rows={2} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
      </FormField>
    </FormDialog>
  );
}

function UnmatchDialog({ line, onClose, onDone }: { line: BankLine; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    const r = await unmatchBankLine(line.id, {});
    setBusy(false);
    if (!r.ok) {
      setError(failureText(r));
      return;
    }
    toast.toast({ tone: "info", title: `${line.reference} is unmatched again` });
    onDone();
  };
  return (
    <FormDialog
      open
      onClose={onClose}
      title={`Undo the match of ${line.reference}?`}
      description="The line goes back to Unmatched. A settlement reconciliation recorded by this match stays."
      confirmLabel="Undo Match"
      busy={busy}
      error={error}
      onSubmit={() => void submit()}
      testId="unmatch-dialog"
    />
  );
}
