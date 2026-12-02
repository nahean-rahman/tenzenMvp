"use client";
import { useState } from "react";
import { Button, Dialog, FormField, RadioGroup, Textarea } from "@tenzen/ui";
import { reportInquiry, type ApiFailure, type TradeFlagReason } from "./api";
import { describeInquiryFailure, REPORT_REASONS } from "./labels";

/**
 * INQ-08 confirm (BR-GEN-14: names the inquiry and says what happens). The parent runs the call and navigates to the
 * RFQ wizard; a failure keeps the dialog open with the message. The parent mounts it per opening.
 */
export function ConvertToRfqDialog({
  inquiryId,
  open,
  onClose,
  onConfirm,
}: {
  inquiryId: string;
  open: boolean;
  onClose: () => void;
  /** Resolves to null on success, else the copy to show. */
  onConfirm: () => Promise<string | null>;
}) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && !busy && onClose()}
      title={`Convert ${inquiryId} to an RFQ?`}
      description="We create a draft RFQ from this inquiry's product, quantity and first message, and the inquiry moves to Converted to RFQ. You review the draft and publish it in the RFQ form. Files attached to the inquiry are not copied."
      size="sm"
      mobileSheet="auto"
      dismissible={!busy}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Go Back
          </Button>
          <Button
            variant="primary"
            loading={busy}
            data-testid="convert-confirm"
            onClick={async () => {
              setBusy(true);
              setFailure(null);
              const msg = await onConfirm();
              setBusy(false);
              if (msg) setFailure(msg);
            }}
          >
            Convert to RFQ
          </Button>
        </>
      }
    >
      {failure ? (
        <p role="alert" className="t-body text-error-strong">
          {failure}
        </p>
      ) : null}
    </Dialog>
  );
}

/**
 * INQ-10 Report (BR-INQ-14): one of the spec 06 §8 flag reasons and an optional note (≤ 1000). The report reaches
 * Tenzen's trade monitoring; the supplier is not told. One Idempotency-Key per opening, reused if that attempt is
 * retried (mounted per opening by the parent). A second open report answers 409 `already_exists`.
 */
export function ReportInquiryDialog({
  inquiryId,
  supplierName,
  open,
  onClose,
  onDone,
  onConflict,
}: {
  inquiryId: string;
  supplierName: string;
  open: boolean;
  onClose: () => void;
  onDone: () => void;
  onConflict: (f: ApiFailure) => void;
}) {
  const [reason, setReason] = useState<TradeFlagReason | "">("");
  const [note, setNote] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // The parent mounts this dialog per opening, so the form starts empty and each opening is a new attempt.
  const [key] = useState(() => crypto.randomUUID());
  const error = reason === "" ? "Choose what's wrong with this inquiry." : null;
  const submit = async () => {
    setTouched(true);
    if (error || !reason) return;
    setBusy(true);
    setFailure(null);
    const r = await reportInquiry(
      inquiryId,
      { reason, ...(note.trim() ? { note: note.trim() } : {}) },
      key,
    );
    setBusy(false);
    if (r.ok) {
      onDone();
      return;
    }
    if (r.status === 409) onConflict(r);
    setFailure(describeInquiryFailure(r, "report"));
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && !busy && onClose()}
      title={`Report ${inquiryId} (${supplierName})?`}
      description="Tenzen staff review the report. The supplier isn't notified."
      size="sm"
      mobileSheet="auto"
      dismissible={!busy}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Go Back
          </Button>
          <Button variant="primary" loading={busy} onClick={submit} data-testid="report-confirm">
            Send Report
          </Button>
        </>
      }
    >
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <FormField label="What's wrong?" required error={touched && error ? error : undefined}>
          <RadioGroup
            name="reason"
            value={reason}
            onValueChange={(v) => setReason(v as TradeFlagReason)}
            options={REPORT_REASONS}
          />
        </FormField>
        <FormField label="Details (optional)" hint="Up to 1000 characters.">
          <Textarea
            value={note}
            rows={3}
            maxLength={1000}
            showCount
            disabled={busy}
            onChange={(e) => setNote(e.target.value)}
            data-testid="report-note"
          />
        </FormField>
        {failure ? (
          <p role="alert" className="t-body text-error-strong">
            {failure}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}
