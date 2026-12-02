"use client";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { INCOTERMS, type RfqUpdateInput } from "@tenzen/shared";
import {
  Button,
  ConfirmDialog,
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
import { deleteRfqDraft, getRfq, updateRfq, type Rfq } from "./api";
import { describeActionFailure } from "./labels";

/**
 * RFQ-10 "Delete Draft" (WF-016 row action, WF-017) after a confirm dialog naming the RFQ (BR-GEN-14). The RFQ's own
 * `actions.delete` and `version` (RFQ-05) decide: a list row has neither, so they are read first.
 */
export function DeleteDraftAction({
  rfqId,
  title,
  onDeleted,
  variant = "ghost",
}: {
  rfqId: string;
  title: string;
  onDeleted: () => void;
  variant?: "ghost" | "outline";
}) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant={variant}
        size="sm"
        onClick={() => setOpen(true)}
        data-testid="rfq-delete-draft"
        aria-label={`Delete draft ${rfqId}`}
      >
        <Trash2 aria-hidden="true" size={16} />
        Delete Draft
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        tone="danger"
        title={`Delete draft ${rfqId} (${title})?`}
        description="The draft and its answers are removed. This can't be undone."
        confirmLabel="Delete Draft"
        cancelLabel="Go Back"
        onConfirm={async () => {
          const cur = await getRfq(rfqId);
          if (!cur.ok) throw new Error(describeActionFailure(cur, "rfq"));
          if (!cur.data.actions.delete) {
            throw new Error(
              "This RFQ can no longer be deleted. Reload the page to see its current status.",
            );
          }
          const r = await deleteRfqDraft(rfqId, cur.data.version);
          if (!r.ok) throw new Error(describeActionFailure(r, "rfq"));
          toast.toast({ tone: "success", title: `Draft ${rfqId} deleted` });
          onDeleted();
        }}
      />
    </>
  );
}

/** Keeps the RFQ deadline's time of day and moves its date (RFQ-02 `deadline` is a date-time). */
function withDate(deadline: string | null, isoDate: string): string {
  const time = deadline ? new Date(deadline).toISOString().slice(10) : "T23:59:59.000Z";
  return `${isoDate}${time}`;
}

// The edit and extend dialogs start from the RFQ as loaded: the page remounts them (`key`) each time they open.

/**
 * RFQ-02 "Extend deadline" (WF-017; BR-RFQ-10). Sends only `deadline` with the version read (ADR-005); the server
 * answers 422 for a date that is not later than the current one and 409 when the RFQ changed meanwhile.
 */
export function ExtendDeadlineDialog({
  rfq,
  open,
  onOpenChange,
  onSaved,
  onConflict,
}: {
  rfq: Rfq;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (rfq: Rfq) => void;
  onConflict: () => void;
}) {
  const current = rfq.deadline ? rfq.deadline.slice(0, 10) : "";
  const [date, setDate] = useState(current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    if (!date || date === current) {
      setError("Choose a date after the current deadline.");
      return;
    }
    setBusy(true);
    setError(null);
    const r = await updateRfq(rfq.id, {
      version: rfq.version,
      deadline: withDate(rfq.deadline, date),
    });
    setBusy(false);
    if (r.ok) {
      onSaved(r.data);
      onOpenChange(false);
      return;
    }
    if (r.status === 422)
      setError(
        r.issues.find((i) => i.path.endsWith("deadline"))?.message ??
          describeActionFailure(r, "rfq"),
      );
    else setError(describeActionFailure(r, "rfq"));
    if (r.status === 409) onConflict();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title={`Extend the deadline of ${rfq.id}`}
      description="Suppliers can send quotations until the new date."
      size="sm"
      mobileSheet="auto"
      dismissible={!busy}
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Go Back
          </Button>
          <Button variant="primary" loading={busy} onClick={save} data-testid="rfq-extend-save">
            Extend Deadline
          </Button>
        </>
      }
    >
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        className="flex flex-col gap-4"
      >
        <FormField label="New quote deadline" required error={error ?? undefined}>
          <DatePicker
            value={date}
            min={current || undefined}
            onValueChange={(v) => {
              setDate(v);
              setError(null);
            }}
            data-testid="rfq-extend-date"
          />
        </FormField>
      </form>
    </Dialog>
  );
}

type EditKey =
  | "title"
  | "quantity"
  | "unit"
  | "targetUnitPrice"
  | "incoterm"
  | "destinationPort"
  | "requiredBy"
  | "packaging";

interface EditValues {
  title: string;
  quantity: string;
  unit: string;
  targetMinor: bigint | null;
  incoterm: string;
  destinationPort: string;
  requiredBy: string;
  packaging: string;
}

const valuesOf = (r: Rfq): EditValues => ({
  title: r.title,
  quantity: r.quantity !== null ? String(r.quantity) : "",
  unit: r.unit ?? "",
  targetMinor: r.targetUnitPrice ? BigInt(r.targetUnitPrice.amountMinor) : null,
  incoterm: r.incoterm ?? "",
  destinationPort: r.destinationPort ?? "",
  requiredBy: r.requiredBy ?? "",
  packaging: r.packaging ?? "",
});

/** The changed fields only (RFQ-02 partial update: omitted = unchanged, null clears). */
function changes(r: Rfq, v: EditValues): Partial<Record<EditKey, unknown>> {
  const before = valuesOf(r);
  const out: Partial<Record<EditKey, unknown>> = {};
  const text = (s: string) => (s.trim() === "" ? null : s.trim());
  if (v.title.trim() !== before.title) out.title = v.title.trim();
  if (v.quantity.trim() !== before.quantity)
    out.quantity = v.quantity.trim() === "" ? null : Number(v.quantity);
  if (v.unit.trim() !== before.unit) out.unit = text(v.unit);
  if (v.targetMinor !== before.targetMinor)
    out.targetUnitPrice =
      v.targetMinor === null ? null : { amountMinor: Number(v.targetMinor), currency: r.currency };
  if (v.incoterm !== before.incoterm) out.incoterm = v.incoterm || null;
  if (v.destinationPort.trim() !== before.destinationPort)
    out.destinationPort = text(v.destinationPort);
  if (v.requiredBy !== before.requiredBy) out.requiredBy = v.requiredBy || null;
  if (v.packaging.trim() !== before.packaging) out.packaging = text(v.packaging);
  return out;
}

/**
 * RFQ-02 "Edit RFQ" (WF-017; BR-RFQ-10) for the requirement fields shown on the detail page. Fields the server lists
 * in `lockedFields` (FF_RFQ_LIMITS) are read-only here. Field errors come from the server's 422 issues; a 409 (stale
 * version, locked, status changed) reloads the RFQ. The full form, attachments and invites live in the RFQ form.
 */
export function EditRfqDialog({
  rfq,
  open,
  onOpenChange,
  onSaved,
  onConflict,
}: {
  rfq: Rfq;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (rfq: Rfq) => void;
  onConflict: () => void;
}) {
  const [v, setV] = useState<EditValues>(() => valuesOf(rfq));
  const [issues, setIssues] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [priceError, setPriceError] = useState<string | null>(null);

  const locked = new Set(rfq.lockedFields);
  const set = <K extends keyof EditValues>(k: K, value: EditValues[K]) => {
    setV((s) => ({ ...s, [k]: value }));
    setIssues((i) => {
      const next = { ...i };
      delete next[k === "targetMinor" ? "targetUnitPrice" : k];
      return next;
    });
  };
  const err = (k: string) => issues[k];

  const save = async () => {
    if (priceError) return;
    const diff = changes(rfq, v);
    if (Object.keys(diff).length === 0) {
      onOpenChange(false);
      return;
    }
    setBusy(true);
    setFailure(null);
    const r = await updateRfq(rfq.id, {
      version: rfq.version,
      ...(diff as Omit<RfqUpdateInput, "version">),
    });
    setBusy(false);
    if (r.ok) {
      onSaved(r.data);
      onOpenChange(false);
      return;
    }
    if (r.status === 422 && r.issues.length) {
      const map: Record<string, string> = {};
      for (const i of r.issues) {
        const k = i.path.split(".")[0] ?? "";
        if (k && !map[k]) map[k] = i.message;
      }
      setIssues(map);
      setFailure("Check the highlighted fields.");
      return;
    }
    setFailure(describeActionFailure(r, "rfq"));
    if (r.status === 409) onConflict();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title={`Edit ${rfq.id}`}
      description="Suppliers see the changes the next time they open this RFQ."
      size="md"
      dismissible={!busy}
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Go Back
          </Button>
          <Button variant="primary" loading={busy} onClick={save} data-testid="rfq-edit-save">
            Save Changes
          </Button>
        </>
      }
    >
      <form
        noValidate
        aria-label={`Edit ${rfq.id}`}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        className="flex flex-col gap-4"
        data-testid="rfq-edit-form"
      >
        {locked.size ? (
          <InlineAlert tone="info" title="Some fields are locked">
            Fields suppliers already quoted on can&apos;t change now. You can still extend the
            deadline.
          </InlineAlert>
        ) : null}
        <FormField label="Product name" required error={err("title")}>
          <Input
            value={v.title}
            maxLength={200}
            disabled={busy || locked.has("title")}
            onChange={(e) => set("title", e.target.value)}
          />
        </FormField>
        <div className="grid gap-4 md:grid-cols-2">
          <FormField label="Quantity" error={err("quantity")}>
            <Input
              inputMode="numeric"
              value={v.quantity}
              disabled={busy || locked.has("quantity")}
              onChange={(e) => set("quantity", e.target.value.replace(/[^0-9]/g, ""))}
            />
          </FormField>
          <FormField label="Unit" error={err("unit")}>
            <Input
              value={v.unit}
              maxLength={20}
              disabled={busy || locked.has("unit")}
              onChange={(e) => set("unit", e.target.value)}
            />
          </FormField>
        </div>
        <FormField label="Target unit price" optional error={priceError ?? err("targetUnitPrice")}>
          <MoneyField
            valueMinor={v.targetMinor}
            currency={rfq.currency}
            disabled={busy || locked.has("targetUnitPrice")}
            onValueChange={(m) => set("targetMinor", m)}
            onValidityChange={setPriceError}
          />
        </FormField>
        <div className="grid gap-4 md:grid-cols-2">
          <FormField label="Incoterm" optional error={err("incoterm")}>
            <Select
              value={v.incoterm || "none"}
              disabled={busy || locked.has("incoterm")}
              onValueChange={(x) => set("incoterm", x === "none" ? "" : x)}
              options={[
                { value: "none", label: "No preference" },
                ...INCOTERMS.map((i) => ({ value: i, label: i })),
              ]}
            />
          </FormField>
          <FormField label="Destination port or city" optional error={err("destinationPort")}>
            <Input
              value={v.destinationPort}
              maxLength={120}
              disabled={busy || locked.has("destinationPort")}
              onChange={(e) => set("destinationPort", e.target.value)}
            />
          </FormField>
        </div>
        <FormField label="Required delivery date" optional error={err("requiredBy")}>
          <DatePicker
            value={v.requiredBy}
            disabled={busy || locked.has("requiredBy")}
            onValueChange={(d) => set("requiredBy", d)}
          />
        </FormField>
        <FormField label="Packaging requirements" optional error={err("packaging")}>
          <Textarea
            value={v.packaging}
            rows={3}
            maxLength={1000}
            disabled={busy || locked.has("packaging")}
            onChange={(e) => set("packaging", e.target.value)}
          />
        </FormField>
        {failure ? (
          <p role="alert" className="t-body text-error-strong" data-testid="rfq-edit-error">
            {failure}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}
