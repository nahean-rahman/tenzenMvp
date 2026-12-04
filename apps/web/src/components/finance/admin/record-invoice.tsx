"use client";
// INV-04 Record Invoice (WF-100; 06 §11 "Invoice records"; BR-FIN-08; D15): Finance records a proforma or commercial
// invoice for an order with exactly one file: a new PDF (UPL `invoice_document`, PDF up to 20 MB) or the order's own PI /
// CI document (AORD-02). `platform_fee` invoices only with FF_PLATFORM_FEE (B-17). No PDF is generated (FF_INVOICE_PDF
// off, B-19). The server checks the order, the number's uniqueness per order and type, and the file.
import { useRef, useState } from "react";
import type { Currency } from "@tenzen/shared";
import {
  Button,
  DatePicker,
  DOCUMENT_RULE,
  FileUpload,
  FormField,
  Input,
  MoneyField,
  RadioGroup,
  Select,
  useToast,
} from "@tenzen/ui";
import {
  createInvoice,
  getAdminOrder,
  uploadInvoiceFile,
  type AdminInvoice,
  type InvoiceType,
} from "../api";
import { INVOICE_TYPE_LABEL } from "../format";
import { FormDialog, failureText, issueMap } from "./payment-actions";

const today = () => new Date().toISOString().slice(0, 10);
type OrderDoc = { id: string; label: string };

export function RecordInvoiceDialog({
  onClose,
  onCreated,
  platformFee,
}: {
  onClose: () => void;
  onCreated: (inv: AdminInvoice) => void;
  platformFee: boolean;
}) {
  const toast = useToast();
  const [orderId, setOrderId] = useState("");
  const [order, setOrder] = useState<{ id: string; currency: Currency; docs: OrderDoc[] } | null>(
    null,
  );
  const [orderBusy, setOrderBusy] = useState(false);
  const [type, setType] = useState<InvoiceType>("commercial");
  const [number, setNumber] = useState("");
  const [currency, setCurrency] = useState<Currency>("USD");
  const [amount, setAmount] = useState<bigint | null>(null);
  const [amountError, setAmountError] = useState<string | null>(null);
  const [issuedAt, setIssuedAt] = useState(today());
  const [dueAt, setDueAt] = useState("");
  const [source, setSource] = useState<"upload" | "document">("upload");
  const [uploadId, setUploadId] = useState<string | null>(null);
  const [documentId, setDocumentId] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const orderInput = useRef<HTMLInputElement>(null);

  const findOrder = async () => {
    const id = orderId.trim().toUpperCase();
    if (!/^ORD-\d{1,12}$/.test(id)) {
      setErrors((e) => ({ ...e, orderId: "Enter an order ID such as ORD-24018." }));
      return;
    }
    setOrderBusy(true);
    const r = await getAdminOrder(id);
    setOrderBusy(false);
    if (!r.ok) {
      setOrder(null);
      setErrors((e) => ({
        ...e,
        orderId: r.status === 404 ? "We couldn't find this order." : failureText(r),
      }));
      return;
    }
    const docs = r.data.documents
      .filter((d) => (d.kind === "pi" || d.kind === "ci") && d.current)
      .map((d) => ({
        id: d.id,
        label: `${d.kind === "pi" ? "PI" : "CI"} · ${d.label ?? d.fileName}`,
      }));
    setOrder({ id, currency: r.data.total.currency, docs });
    setCurrency(r.data.total.currency);
    setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== "orderId")));
    if (docs.length === 0) setSource("upload");
  };

  const submit = async () => {
    const e: Record<string, string> = {};
    if (!order) e.orderId = "Find the order first.";
    if (!number.trim()) e.number = "Enter the invoice number.";
    if (amountError) e.amountMinor = amountError;
    else if (amount === null || amount <= 0n) e.amountMinor = "Enter an amount greater than 0.";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(issuedAt)) e.issuedAt = "Choose the issue date.";
    if (dueAt && dueAt < issuedAt) e.dueAt = "The due date can't be before the issue date.";
    if (source === "upload" && !uploadId) e.uploadId = "Upload the invoice PDF.";
    if (source === "document" && !documentId)
      e.documentId = "Choose the order's PI or CI document.";
    setErrors(e);
    setError(null);
    if (Object.keys(e).length) {
      if (e.orderId) orderInput.current?.focus();
      return;
    }
    setBusy(true);
    const r = await createInvoice({
      orderId: order!.id,
      type,
      number: number.trim(),
      amountMinor: Number(amount),
      currency,
      issuedAt: `${issuedAt}T00:00:00Z`,
      ...(dueAt ? { dueAt: `${dueAt}T00:00:00Z` } : {}),
      ...(source === "upload" && uploadId ? { uploadId } : {}),
      ...(source === "document" && documentId ? { documentId } : {}),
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
      title: `${r.data.id} recorded`,
      description: `${r.data.number} for ${r.data.order.id}`,
    });
    onCreated(r.data);
  };

  const types = (
    ["proforma", "commercial", ...(platformFee ? ["platform_fee"] : [])] as InvoiceType[]
  ).map((t) => ({ value: t, label: INVOICE_TYPE_LABEL[t] ?? t }));

  return (
    <FormDialog
      open
      onClose={onClose}
      title="Record an invoice"
      description="Record a supplier's proforma or commercial invoice for an order and attach its PDF. Buyers and suppliers of the order can then download it."
      confirmLabel="Record Invoice"
      busy={busy}
      error={error}
      onSubmit={() => void submit()}
      testId="record-invoice-dialog"
      initialFocus={() => orderInput.current}
    >
      <FormField
        label="Order"
        required
        error={errors.orderId}
        hint={order ? `Order found: ${order.id}` : undefined}
      >
        <div className="flex items-end gap-2">
          <Input
            ref={orderInput}
            value={orderId}
            maxLength={20}
            placeholder="ORD-24018"
            onChange={(e) => {
              setOrderId(e.target.value);
              setOrder(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void findOrder();
              }
            }}
            data-testid="record-invoice-order"
          />
          <Button
            type="button"
            variant="outline"
            loading={orderBusy}
            onClick={() => void findOrder()}
            data-testid="record-invoice-find"
          >
            Find
          </Button>
        </div>
      </FormField>
      <FormField label="Type" required error={errors.type}>
        <Select options={types} value={type} onValueChange={(v) => setType(v as InvoiceType)} />
      </FormField>
      <FormField
        label="Invoice number"
        required
        hint="As printed on the invoice."
        error={errors.number}
      >
        <Input
          value={number}
          maxLength={60}
          onChange={(e) => setNumber(e.target.value)}
          data-testid="record-invoice-number"
        />
      </FormField>
      <div className="grid gap-4 md:grid-cols-[8rem_minmax(0,1fr)]">
        <FormField label="Currency" required error={errors.currency}>
          <Select
            options={[
              { value: "USD", label: "USD" },
              { value: "BDT", label: "BDT" },
            ]}
            value={currency}
            onValueChange={(v) => setCurrency(v as Currency)}
          />
        </FormField>
        <FormField label="Amount" required error={errors.amountMinor}>
          <MoneyField
            valueMinor={amount}
            onValueChange={setAmount}
            onValidityChange={setAmountError}
            currency={currency}
            data-testid="record-invoice-amount"
          />
        </FormField>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <FormField label="Issued on" required error={errors.issuedAt}>
          <DatePicker
            value={issuedAt}
            onValueChange={setIssuedAt}
            data-testid="record-invoice-issued"
          />
        </FormField>
        <FormField label="Due on" optional error={errors.dueAt}>
          <DatePicker value={dueAt} onValueChange={setDueAt} />
        </FormField>
      </div>
      {order && order.docs.length > 0 ? (
        <FormField label="File" required>
          <RadioGroup
            orientation="horizontal"
            options={[
              { value: "upload", label: "Upload a PDF" },
              { value: "document", label: "Use an order document" },
            ]}
            value={source}
            onValueChange={(v) => setSource(v as "upload" | "document")}
          />
        </FormField>
      ) : null}
      {source === "document" && order ? (
        <FormField label="Order document" required error={errors.documentId}>
          <Select
            options={order.docs.map((d) => ({ value: d.id, label: d.label }))}
            value={documentId}
            placeholder="Choose the PI or CI"
            onValueChange={setDocumentId}
          />
        </FormField>
      ) : (
        <FormField label="Invoice PDF" required hint="PDF up to 20 MB." error={errors.uploadId}>
          <FileUpload
            label="invoice PDF"
            multiple={false}
            maxFiles={1}
            rules={[DOCUMENT_RULE]}
            onUpload={async (file, ctx) => ({ id: await uploadInvoiceFile(file, ctx) })}
            onItemsChange={(items) => {
              // The upload list is the single source: the finished file's reference, or none (T5-28).
              const done = items.find((i) => i.status === "done" && i.result?.id);
              setUploadId(done?.result?.id ?? null);
            }}
            listTestId="record-invoice-files"
          />
        </FormField>
      )}
    </FormDialog>
  );
}
