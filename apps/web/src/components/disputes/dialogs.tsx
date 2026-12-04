"use client";
// Confirm dialogs of the dispute screens (T5-16): one text field (reason, note or message) with its length rule, extra
// controls above it, and the server's answer shown inline (field issues on the field, anything else as an alert).
// Used for the party appeal (DSP-09/10) and the staff case actions (ADSP-04…07, ADSP-09).
import { useId, useRef, useState, type ReactNode } from "react";
import { Button, Dialog, FormField, Textarea } from "@tenzen/ui";
import type { ApiFailure } from "./api";

export interface TextActionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  tone?: "default" | "danger";
  /** The text field: label, hint, and the contract's length rule (`min` 0 = optional). */
  field: { label: string; hint?: string; min: number; max: number; name: string };
  /** Extra controls above the text field (e.g. the party to ask). */
  children?: ReactNode;
  /** Extra check before sending (e.g. a party must be chosen); return the message to show, or null. */
  precheck?: () => string | null;
  /** Return null on success (the dialog closes) or the failure to show inline. */
  onConfirm: (text: string) => Promise<ApiFailure | null>;
  /** Plain-language text for a failure (portal vs staff wording). */
  describe: (f: ApiFailure) => string;
  testId: string;
}

export function TextActionDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  tone = "default",
  field,
  children,
  precheck,
  onConfirm,
  describe,
  testId,
}: TextActionDialogProps) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const formId = useId();

  const close = () => {
    setText("");
    setError(null);
    setFormError(null);
    setBusy(false);
    onOpenChange(false);
  };

  const submit = async () => {
    const t = text.trim();
    if (field.min > 0 && t.length < field.min) {
      setError(`Enter at least ${field.min} characters.`);
      ref.current?.focus();
      return;
    }
    if (t.length > field.max) {
      setError(`Use ${field.max.toLocaleString("en-US")} characters or fewer.`);
      ref.current?.focus();
      return;
    }
    const pre = precheck?.() ?? null;
    if (pre) {
      setFormError(pre);
      return;
    }
    setBusy(true);
    setError(null);
    setFormError(null);
    const f = await onConfirm(t);
    setBusy(false);
    if (!f) {
      close();
      return;
    }
    const own =
      f.status === 422
        ? f.issues.find((i) => i.path === field.name || i.path.endsWith(`.${field.name}`))
        : undefined;
    if (own) {
      setError(own.message);
      ref.current?.focus();
    } else setFormError(describe(f));
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (busy) return;
        if (o) onOpenChange(true);
        else close();
      }}
      title={title}
      description={description}
      size="sm"
      alert
      initialFocus={() => ref.current}
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            variant={tone === "danger" ? "danger" : "primary"}
            loading={busy}
            data-testid={`${testId}-confirm`}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        data-testid={testId}
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {children}
        <FormField
          label={field.label}
          {...(field.min > 0 ? { required: true } : { optional: true })}
          {...(field.hint ? { hint: field.hint } : {})}
          error={error}
        >
          <Textarea
            ref={ref}
            name={field.name}
            value={text}
            maxLength={field.max}
            rows={4}
            onChange={(e) => {
              setText(e.target.value);
              if (error) setError(null);
            }}
            data-testid={`${testId}-text`}
          />
        </FormField>
        {formError ? (
          <p role="alert" className="t-body text-error-strong" data-testid={`${testId}-error`}>
            {formError}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}
