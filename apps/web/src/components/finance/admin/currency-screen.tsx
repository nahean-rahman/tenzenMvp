"use client";
// WF-103 Payment Methods & Currency Rates `/admin/settings/currency` (FX-02, FX-03; 06 §11, D-07, BR-FIN-15). USD and
// BDT only: one stored pair USD/BDT (BDT→USD is its exact inverse); the wireframe's EUR/USD row is not built. Payment
// methods are the BR-PAY-10 terms, read-only (BEFTN is wireframe-only, B-101); the card gateway is "Not in V1"
// (BR-PAY-11 rejected). Editing the rate needs `admin.settings.fx_rates` (the page key); the rate is used for display and
// reporting, invoices keep their own currency. Unsaved edits are guarded on leave.
import { useEffect, useRef, useState } from "react";
import {
  Badge,
  Button,
  Card,
  DataTable,
  DateText,
  FormField,
  InlineAlert,
  Input,
  useToast,
  type Column,
} from "@tenzen/ui";
import { DetailSkeleton, LoadFailure, PageHeader, useResource } from "@/components/admin/common/ui";
import { PAYMENT_LABELS } from "@/components/rfq/labels";
import { getFxRates, setFxRate, type AdminFxRates } from "../api";
import { fxRateError } from "../format";
import { FinanceNav } from "../ui";
import { failureText, issueMap } from "./payment-actions";

type Rate = AdminFxRates["items"][number];

export function CurrencySettingsScreen({ showFinanceNav }: { showFinanceNav: boolean }) {
  const { res, reload, set } = useResource(() => getFxRates(), []);
  return (
    <div
      className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6"
      data-testid="currency-settings"
    >
      <PageHeader
        title="Payment Methods & Currency Rates"
        subtitle="Accepted payment terms and the reference exchange rate."
      />
      {showFinanceNav ? <FinanceNav current="currency" showCurrency /> : null}
      {res.state === "loading" ? (
        <DetailSkeleton label="Loading payment methods and rates" />
      ) : res.state === "error" ? (
        <LoadFailure
          failure={res.failure}
          onRetry={() => void reload()}
          resource="the currency settings"
          next="/admin/settings/currency"
        />
      ) : (
        <Body data={res.data} onSaved={set} />
      )}
    </div>
  );
}

function Body({ data, onSaved }: { data: AdminFxRates; onSaved: (d: AdminFxRates) => void }) {
  const methods = [
    ...data.paymentMethods.map((m) => ({
      id: m,
      label: PAYMENT_LABELS[m] ?? m,
      type: "Off-platform bank payment",
      enabled: true,
    })),
    { id: "card", label: "Card / online gateway", type: "In-platform", enabled: false },
  ];
  type Method = (typeof methods)[number];
  const methodColumns: Column<Method>[] = [
    { id: "method", header: "Method", hideable: false, mobile: "title", cell: (m) => m.label },
    { id: "type", header: "Type", mobile: "field", cell: (m) => m.type },
    {
      id: "status",
      header: "Status",
      mobile: "status",
      cell: (m) =>
        m.enabled ? (
          <Badge tone="success" dot>
            Enabled
          </Badge>
        ) : (
          <Badge tone="neutral">Not in V1</Badge>
        ),
    },
  ];
  const historyColumns: Column<Rate>[] = [
    {
      id: "at",
      header: "Effective",
      hideable: false,
      mobile: "title",
      cell: (r) => <DateText value={r.effectiveAt} />,
    },
    {
      id: "rate",
      header: "Rate",
      align: "right",
      mobile: "field",
      cell: (r) => <span className="tabular-nums">{r.rate}</span>,
    },
    { id: "source", header: "Source", mobile: "field", cell: (r) => r.source },
    { id: "by", header: "Set by", mobile: "field", cell: (r) => r.setBy?.name ?? "System" },
  ];
  return (
    <>
      <section
        aria-labelledby="methods-heading"
        className="flex flex-col gap-3"
        data-testid="payment-methods"
      >
        <h2 id="methods-heading" className="t-h2 text-ink">
          Payment methods
        </h2>
        <DataTable<Method>
          tableFrom="2xl"
          label="Payment methods"
          columns={methodColumns}
          rows={methods}
          getRowId={(m) => m.id}
          columnToggle={false}
          maxHeightClass="max-h-none"
          empty={null}
        />
        <InlineAlert tone="info" title="Payments happen outside Tenzen">
          In-platform payment and escrow are out of scope for V1. Buyers pay suppliers directly by
          bank transfer or letter of credit; Finance records and clears those payments here.
        </InlineAlert>
      </section>
      <section
        aria-labelledby="rates-heading"
        className="flex flex-col gap-3"
        data-testid="currency-rates"
      >
        <h2 id="rates-heading" className="t-h2 text-ink">
          Currency rates
        </h2>
        {data.items.length === 0 ? (
          <InlineAlert tone="warning" title="No rate recorded">
            Set the USD/BDT rate so BDT amounts can be shown in USD.
          </InlineAlert>
        ) : null}
        {(data.items.length ? data.items : [null]).map((r) => (
          <RateEditor key={r?.pair ?? "USD-BDT"} rate={r} onSaved={onSaved} />
        ))}
        <p className="t-small text-ink-muted">
          Rates are used for display and reporting; invoices and payments keep their own currency.
          Settlements store the rate in effect when they are created.
        </p>
        <h3 className="t-h3 mt-2 text-ink">Recent changes</h3>
        <DataTable<Rate>
          tableFrom="2xl"
          label="Rate history"
          columns={historyColumns}
          rows={data.history}
          getRowId={(r) => `${r.pair}-${r.effectiveAt}`}
          columnToggle={false}
          maxHeightClass="max-h-none"
          empty={<p className="t-body text-ink-muted">No changes recorded yet.</p>}
        />
      </section>
    </>
  );
}

function RateEditor({ rate, onSaved }: { rate: Rate | null; onSaved: (d: AdminFxRates) => void }) {
  const toast = useToast();
  const [editing, setEditing] = useState(rate === null);
  const [value, setValue] = useState(rate?.rate ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const dirty = editing && value.trim() !== (rate?.rate ?? "");
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  useEffect(() => {
    if (editing) input.current?.focus();
  }, [editing]);

  const save = async () => {
    const e = fxRateError(value);
    setError(e);
    if (e) {
      input.current?.focus();
      return;
    }
    setBusy(true);
    const r = await setFxRate("USD-BDT", value.trim());
    setBusy(false);
    if (!r.ok) {
      setError(issueMap(r).rate ?? failureText(r));
      return;
    }
    toast.toast({ tone: "success", title: "Rate saved", description: `USD/BDT ${value.trim()}` });
    setEditing(false);
    onSaved(r.data);
  };

  return (
    <Card className="flex flex-col gap-4" data-testid="rate-USD-BDT">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="t-label-caps text-ink-muted uppercase">USD/BDT</span>
          {rate && !editing ? (
            <span className="t-kpi tabular-nums text-ink" data-testid="rate-value">
              {rate.rate}
            </span>
          ) : null}
          {rate ? (
            <span className="t-small text-ink-muted">
              {rate.source} · updated <DateText value={rate.effectiveAt} />
              {rate.setBy ? ` by ${rate.setBy.name}` : ""}
            </span>
          ) : null}
        </div>
        {!editing ? (
          <Button
            variant="outline"
            onClick={() => setEditing(true)}
            data-testid="rate-edit"
            aria-label="Edit the USD/BDT rate"
          >
            Edit
          </Button>
        ) : null}
      </div>
      {editing ? (
        <form
          noValidate
          className="flex flex-col gap-3 @2xl:flex-row @2xl:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <FormField
            label="Taka per US dollar"
            required
            hint="For example 121.40 (up to 8 decimal places)."
            error={error ?? undefined}
            className="@2xl:w-72"
          >
            <Input
              ref={input}
              inputMode="decimal"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              data-testid="rate-input"
            />
          </FormField>
          <div className="flex flex-wrap gap-2 @2xl:pb-0.5">
            <Button type="submit" variant="primary" loading={busy} data-testid="rate-save">
              Save Rate
            </Button>
            {rate ? (
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setValue(rate.rate);
                  setError(null);
                  setEditing(false);
                }}
              >
                Cancel
              </Button>
            ) : null}
          </div>
        </form>
      ) : null}
      {dirty ? (
        <p className="t-small text-ink-muted" role="status" data-testid="rate-unsaved">
          You have an unsaved rate.
        </p>
      ) : null}
    </Card>
  );
}
