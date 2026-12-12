"use client";
// WF-028 Invoices & Payment Receipts `/buyer/invoices` (INV-05, INV-06, INV-09, INV-10; F-FIN-01, F-FIN-06). Supplier
// invoices for the buyer company's orders with the uploaded PDF. Scope §1: the invoice status (Unpaid / Paid / Partially
// Paid) is B-98 (FF_INVOICE_STATUS); with it off the order's payment status shows instead. The payment receipts panel
// is BR-FIN-09 (approved D-31, B-19; FF_PAYMENT_RECEIPTS): it lists the receipts (INV-09) with "Download Receipt", and a
// caller with `buyer.finance.manage` (not in a view-as session) uploads one: a bank SWIFT copy or L/C advice (PDF or
// image, upload purpose `payment_receipt`) attached to one of the company's orders (INV-10). FF_INVOICE_PDF stays off:
// no generated PDFs. `?orderId=` (from WF-023) pre-fills the order.
import { useRef, useState } from "react";
import type { Currency } from "@tenzen/shared";
import {
  Button,
  DateText,
  DatePicker,
  DOCUMENT_RULE,
  EmptyState,
  FileUpload,
  FormField,
  IMAGE_RULE,
  InlineAlert,
  Input,
  LoadingRegion,
  MoneyField,
  SkeletonTable,
  useToast,
} from "@tenzen/ui";
import { useResource } from "@/components/admin/common/ui";
import { getOrder } from "@/components/buyer/orders/api";
import { describeFailure } from "@/components/shell/api-failure";
import { listBuyerReceipts } from "../api";
import { PortalInvoiceList } from "../portal-invoices";
import { Amount, BUYER_FINANCE_RESTRICTED, PortalLoadFailure } from "../ui";
import { createBuyerReceipt, uploadReceiptFile } from "./receipts-api";

export function BuyerInvoicesScreen({
  receipts,
  canUpload = false,
  workspaceKey = null,
  initialOrderId = "",
}: {
  receipts: boolean;
  /** `buyer.finance.manage`, outside a view-as session (INV-10). */
  canUpload?: boolean;
  workspaceKey?: string | null;
  initialOrderId?: string;
}) {
  const [version, setVersion] = useState(0);
  return (
    <div
      className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6"
      data-testid="buyer-invoices-screen"
    >
      <div className="min-w-0">
        <h1 className="t-h1 text-ink">{receipts ? "Invoices & Payment Receipts" : "Invoices"}</h1>
        <p className="t-body-lg mt-1 text-ink-muted">
          {receipts
            ? "Supplier invoices for your orders and the receipts you uploaded. You pay suppliers directly; Tenzen keeps the records."
            : "Supplier invoices for your orders. You pay suppliers directly; Tenzen keeps the records."}
        </p>
      </div>
      <PortalInvoiceList portal="buyer" next="/buyer/invoices" />
      {receipts ? <ReceiptsPanel key={version} /> : null}
      {receipts && canUpload ? (
        <UploadReceiptForm
          workspaceKey={workspaceKey}
          initialOrderId={initialOrderId}
          onCreated={() => setVersion((v) => v + 1)}
        />
      ) : null}
    </div>
  );
}

function ReceiptsPanel() {
  const { res, reload } = useResource(() => listBuyerReceipts({ limit: 20 }), []);
  return (
    <section aria-labelledby="receipts-heading" className="flex flex-col gap-3" data-testid="buyer-receipts">
      <h2 id="receipts-heading" className="t-h2 text-ink">
        Payment receipts
      </h2>
      {res.state === "loading" ? (
        <LoadingRegion label="Loading payment receipts">
          <SkeletonTable rows={3} columns={3} />
        </LoadingRegion>
      ) : res.state === "error" ? (
        <PortalLoadFailure
          failure={res.failure}
          onRetry={() => void reload()}
          resource="payment receipts"
          next="/buyer/invoices"
          restricted={BUYER_FINANCE_RESTRICTED}
        />
      ) : res.data.items.length === 0 ? (
        <EmptyState title="No payment receipts yet" description="Receipts you upload for your orders appear here." />
      ) : (
        <ul className="flex flex-col divide-y divide-line rounded-lg border border-line">
          {res.data.items.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 p-4" data-testid="buyer-receipt">
              <span className="flex min-w-0 flex-col">
                <span className="t-body-strong text-ink [overflow-wrap:anywhere]">{r.number}</span>
                <span className="t-small text-ink-muted">
                  Issued <DateText value={r.issuedAt} />
                  {r.createdAt ? (
                    <>
                      {" · Uploaded "}
                      <DateText value={r.createdAt} />
                    </>
                  ) : null}
                </span>
              </span>
              <span className="flex flex-wrap items-center gap-3">
                <Amount value={r.amount} />
                {r.file ? (
                  <Button asChild variant="outline" size="sm">
                    <a href={r.file.contentUrl} data-testid="receipt-download">
                      Download Receipt
                    </a>
                  </Button>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const today = () => new Date().toISOString().slice(0, 10);

function UploadReceiptForm({
  workspaceKey,
  initialOrderId,
  onCreated,
}: {
  workspaceKey: string | null;
  initialOrderId: string;
  onCreated: () => void;
}) {
  const toast = useToast();
  const [orderId, setOrderId] = useState(initialOrderId);
  const [order, setOrder] = useState<{ id: string; currency: Currency } | null>(null);
  const [orderBusy, setOrderBusy] = useState(false);
  const [number, setNumber] = useState("");
  const [amount, setAmount] = useState<bigint | null>(null);
  const [amountError, setAmountError] = useState<string | null>(null);
  const [issuedAt, setIssuedAt] = useState(today());
  const [uploadId, setUploadId] = useState<string | null>(null);
  const [uploadKey, setUploadKey] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const orderInput = useRef<HTMLInputElement>(null);

  const findOrder = async (): Promise<{ id: string; currency: Currency } | null> => {
    const id = orderId.trim().toUpperCase();
    if (!/^ORD-\d{1,12}$/.test(id)) {
      setErrors((e) => ({ ...e, orderId: "Enter an order ID such as ORD-24018." }));
      return null;
    }
    setOrderBusy(true);
    const r = await getOrder(id);
    setOrderBusy(false);
    if (!r.ok) {
      setOrder(null);
      setErrors((e) => ({ ...e, orderId: r.status === 404 ? "We couldn't find this order in your company." : describeFailure(r, "load") }));
      return null;
    }
    const found = { id, currency: r.data.currency };
    setOrder(found);
    setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== "orderId")));
    return found;
  };

  const submit = async () => {
    const o = order ?? (orderId.trim() ? await findOrder() : null);
    const e: Record<string, string> = {};
    if (!o) e.orderId = errors.orderId ?? "Enter the order this receipt is for.";
    if (!number.trim()) e.number = "Enter the receipt or bank reference number.";
    if (amountError) e.amountMinor = amountError;
    else if (amount === null || amount <= 0n) e.amountMinor = "Enter an amount greater than 0.";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(issuedAt)) e.issuedAt = "Choose the date on the receipt.";
    if (!uploadId) e.uploadId = "Upload the receipt file.";
    setErrors(e);
    setFormError(null);
    if (Object.keys(e).length) {
      if (e.orderId) orderInput.current?.focus();
      return;
    }
    setBusy(true);
    const r = await createBuyerReceipt({
      orderId: o!.id,
      number: number.trim(),
      amountMinor: Number(amount),
      issuedAt: `${issuedAt}T00:00:00Z`,
      uploadId: uploadId!,
    });
    setBusy(false);
    if (!r.ok) {
      const fe: Record<string, string> = {};
      for (const i of r.issues) {
        const key = i.path.split(".")[0] ?? "";
        if (key && !fe[key]) fe[key] = i.message;
      }
      setErrors(fe);
      setFormError(
        Object.keys(fe).length
          ? null
          : r.status === 404
            ? "This order has no payment record yet. Upload the receipt once the supplier accepts the order."
            : r.status === 409
              ? "A receipt with this number already exists."
              : describeFailure(r),
      );
      return;
    }
    toast.toast({ tone: "success", title: "Receipt uploaded", description: `${r.data.number} for ${o!.id}` });
    setNumber("");
    setAmount(null);
    setUploadId(null);
    setUploadKey((k) => k + 1);
    onCreated();
  };

  return (
    <section
      aria-labelledby="upload-receipt-heading"
      className="flex flex-col gap-4 rounded-lg border border-line bg-surface-raised p-4 md:p-6"
      data-testid="upload-receipt"
    >
      <div>
        <h2 id="upload-receipt-heading" className="t-h3 text-ink">
          Upload a payment receipt
        </h2>
        <p className="t-body mt-1 text-ink-muted">Bank SWIFT copy or L/C advice — Finance reconciles it against the invoice.</p>
      </div>
      {formError ? (
        <InlineAlert tone="error" title="The receipt was not uploaded">
          <span data-testid="upload-receipt-error">{formError}</span>
        </InlineAlert>
      ) : null}
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(ev) => {
          ev.preventDefault();
          void submit();
        }}
      >
        <FormField label="Order" required error={errors.orderId} hint={order ? `Order found: ${order.id} (${order.currency})` : undefined}>
          <div className="flex flex-wrap items-end gap-2">
            <Input
              ref={orderInput}
              value={orderId}
              maxLength={20}
              placeholder="ORD-24018"
              className="max-w-60"
              onChange={(ev) => {
                setOrderId(ev.target.value);
                setOrder(null);
              }}
              onBlur={() => {
                if (orderId.trim() && !order) void findOrder();
              }}
              data-testid="upload-receipt-order"
            />
            <Button type="button" variant="outline" loading={orderBusy} onClick={() => void findOrder()} data-testid="upload-receipt-find">
              Find
            </Button>
          </div>
        </FormField>
        <div className="grid gap-4 md:grid-cols-3">
          <FormField label="Receipt number" required hint="The bank or L/C reference." error={errors.number}>
            <Input value={number} maxLength={60} onChange={(ev) => setNumber(ev.target.value)} data-testid="upload-receipt-number" />
          </FormField>
          <FormField label="Amount" required hint={order ? `In ${order.currency}` : "In the order currency"} error={errors.amountMinor}>
            <MoneyField
              valueMinor={amount}
              onValueChange={setAmount}
              onValidityChange={setAmountError}
              currency={order?.currency ?? "USD"}
              data-testid="upload-receipt-amount"
            />
          </FormField>
          <FormField label="Date on the receipt" required error={errors.issuedAt}>
            <DatePicker value={issuedAt} onValueChange={setIssuedAt} data-testid="upload-receipt-issued" />
          </FormField>
        </div>
        <FormField label="Receipt file" required hint="PDF up to 20 MB, or a JPG, PNG or WEBP image up to 10 MB." error={errors.uploadId}>
          <FileUpload
            key={uploadKey}
            label="payment receipt"
            multiple={false}
            maxFiles={1}
            rules={[DOCUMENT_RULE, IMAGE_RULE]}
            onUpload={async (file, ctx) => ({ id: await uploadReceiptFile(file, ctx, workspaceKey) })}
            onItemsChange={(items) => {
              const done = items.find((i) => i.status === "done" && i.result?.id);
              setUploadId(done?.result?.id ?? null);
            }}
            listTestId="upload-receipt-files"
          />
        </FormField>
        <div>
          <Button type="submit" variant="primary" loading={busy} data-testid="upload-receipt-submit">
            Upload Receipt
          </Button>
        </div>
      </form>
    </section>
  );
}

