"use client";
// Moderation helpers shared by WF-063 (quick decisions) and WF-064 (action panel): reason labels and the reject
// dialog (MOD-04: reason code + message to the supplier, BR-PRD-09).
import { useId, useState } from "react";
import { MODERATION_REASONS } from "@tenzen/shared";
import { Button, Dialog, FormField, Select, Textarea } from "@tenzen/ui";
import { focusFirstInvalid } from "@/lib/focus-after";
import { describeFailure, fieldErrors, type ApiFailure } from "../common/api";

export const REASON_LABEL: Record<(typeof MODERATION_REASONS)[number], string> = {
  prohibited_item: "Prohibited item",
  misleading_claims: "Misleading claims",
  insufficient_images: "Insufficient images",
  wrong_category: "Wrong category",
  missing_specs: "Missing specifications",
  price_unrealistic: "Unrealistic price",
  duplicate: "Duplicate listing",
  ip_concern: "Brand or IP concern",
};

export const REASON_OPTIONS = MODERATION_REASONS.map((r) => ({ value: r, label: REASON_LABEL[r] }));

export const KIND_LABEL = { new: "New listing", edit: "Edit to a live listing", appeal: "Appeal submitted" } as const;

/** Reject with a reason code and a message to the supplier; the parent performs the call. */
export function RejectDialog({
  open,
  onOpenChange,
  productLabel,
  onReject,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  productLabel: string;
  onReject: (body: { reasonCode: string; note: string }) => Promise<ApiFailure | null>;
}) {
  const formId = useId();
  const [reasonCode, setReasonCode] = useState("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<{ reasonCode?: string; note?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);
  const close = () => {
    setReasonCode("");
    setNote("");
    setErrors({});
    setBusy(false);
    onOpenChange(false);
  };
  const submit = async () => {
    const e: typeof errors = {};
    if (!reasonCode) e.reasonCode = "Choose a reason.";
    if (note.trim().length < 3) e.note = "Tell the supplier what to fix (at least 3 characters).";
    setErrors(e);
    // A11Y-08: focus the first invalid control (the reason comes before the message).
    if (e.reasonCode || e.note) {
      focusFirstInvalid(() => document.getElementById(formId));
      return;
    }
    setBusy(true);
    const f = await onReject({ reasonCode, note: note.trim() });
    setBusy(false);
    if (!f) return close();
    const fe = fieldErrors(f);
    setErrors({
      ...(fe.reasonCode ? { reasonCode: fe.reasonCode } : {}),
      ...(fe.note ? { note: fe.note } : {}),
      ...(!fe.reasonCode && !fe.note ? { form: describeFailure(f) } : {}),
    });
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (busy) return;
        if (o) onOpenChange(true);
        else close();
      }}
      title={`Reject ${productLabel}?`}
      description="The listing stays off the marketplace. The supplier gets your reason and message and can edit and resubmit."
      size="sm"
      alert
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form={formId} variant="danger" loading={busy} data-testid="reject-confirm">
            Reject Listing
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        className="flex flex-col gap-4"
        data-testid="reject-dialog"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <FormField label="Reason" required error={errors.reasonCode}>
          <Select
            options={REASON_OPTIONS}
            value={reasonCode}
            onValueChange={setReasonCode}
            placeholder="Choose a reason"
          />
        </FormField>
        <FormField label="Message to supplier" required error={errors.note}>
          <Textarea
            rows={4}
            maxLength={2000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            data-testid="reject-note"
          />
        </FormField>
        {errors.form ? (
          <p role="alert" className="t-body text-error-strong">
            {errors.form}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}

/** Plain text of a sanitised rich-text description (moderators read the words; no markup is rendered). */
export function richTextToPlain(html: string | null): string {
  if (!html) return "";
  if (typeof DOMParser === "undefined") return html.replace(/<[^>]*>/g, " ");
  const doc = new DOMParser().parseFromString(
    `<body>${html.replace(/<\/(p|li|h\d|div)>/gi, "$&\n").replace(/<br\s*\/?>/gi, "\n")}</body>`,
    "text/html",
  );
  return (doc.body.textContent ?? "").replace(/\n{3,}/g, "\n\n").trim();
}
