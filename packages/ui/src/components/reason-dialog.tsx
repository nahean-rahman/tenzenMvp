"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  reasonPreset,
  reasonTitle,
  validateReason,
  type ReasonAction,
  type ReasonEntity,
  type ReasonMode,
} from "../lib/messaging";
import { Button } from "./button";
import { Dialog } from "./dialog";
import { FormField } from "./field";
import { Textarea } from "./inputs";
import { Select, type SelectOption } from "./select";

export interface ReasonDialogResult {
  /** Trimmed free-text reason; omitted when empty (so optional bodies stay valid). */
  reason?: string;
  /** Reject reason code (QuotationRejectRequest.reasonCode, FF_QUOTATION_REASON_CODES on). */
  reasonCode?: string;
  /** Optional note (QuotationRejectRequest.note). */
  note?: string;
}

export interface ReasonDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  action: ReasonAction;
  entity: ReasonEntity;
  /** Public id named in the title: "Reject quotation QT-55102?" (BR-GEN-14). */
  recordId: string;
  /** Extra name after the id: "Organic Cotton Tote Bag". */
  objectName?: string;
  /** Consequence sentence; defaults to the preset for entity + action. */
  consequence?: ReactNode;
  /** Override the contract default (accept/close none, cancel optional, reject/withdraw/remove required). */
  reason?: ReasonMode;
  reasonLabel?: string;
  reasonHint?: ReactNode;
  minLength?: number;
  maxLength?: number;
  /**
   * Reason codes (reject with FF_QUOTATION_REASON_CODES on). When given, a code is required and the free-text
   * reason becomes optional unless `reason` says otherwise.
   */
  reasonCodes?: readonly SelectOption[];
  /** Adds an optional note field (max 2000) next to the codes. */
  withNote?: boolean;
  confirmLabel?: string;
  /**
   * Extra content above the reason field (e.g. the accept summary, or extra fields such as a new status). A function
   * receives `attempted` (the person pressed confirm at least once, so extra fields may show their errors) and `busy`.
   */
  children?: ReactNode | ((state: { attempted: boolean; busy: boolean }) => ReactNode);
  /**
   * Error of the extra fields rendered in `children` (null when valid). While set, confirm does not run: `extraFocus`
   * is called instead so the first invalid extra field gets focus (it comes before the reason field).
   */
  extraError?: string | null;
  extraFocus?: () => void;
  /** Element to focus on open (e.g. the first extra field); default: codes, else the reason, else Go Back / confirm. */
  initialFocus?: () => HTMLElement | null;
  /** Runs the action. Throw to keep the dialog open and show the message. */
  onConfirm: (result: ReasonDialogResult) => void | Promise<void>;
}

/**
 * Confirm dialog for the quoting actions (BR-GEN-14): accept, reject, withdraw, close, cancel, remove. Names the
 * object and the consequence, asks for a reason where the contract requires it (blur-first validation, errors
 * clear as soon as fixed, focus moves to the first invalid field on submit), keeps open with an alert when the
 * action fails, and blocks Esc / outside click while running. Built on `Dialog` (focus trap, focus returns to the
 * trigger, alertdialog role, bottom sheet below 768 px).
 */
export function ReasonDialog({
  open,
  onOpenChange,
  action,
  entity,
  recordId,
  objectName,
  consequence,
  reason,
  reasonLabel,
  reasonHint,
  minLength,
  maxLength,
  reasonCodes,
  withNote,
  confirmLabel,
  children,
  extraError,
  extraFocus,
  initialFocus,
  onConfirm,
}: ReasonDialogProps) {
  const p = reasonPreset(entity, action);
  const mode: ReasonMode =
    reason ?? (reasonCodes?.length && p.reason === "required" ? "optional" : p.reason);
  const min = minLength ?? p.minLength;
  const max = maxLength ?? p.maxLength;
  const [text, setText] = useState("");
  const [code, setCode] = useState("");
  const [note, setNote] = useState("");
  const [touched, setTouched] = useState(false);
  const [codeTouched, setCodeTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [attempted, setAttempted] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const codeWrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      setText("");
      setCode("");
      setNote("");
      setTouched(false);
      setCodeTouched(false);
      setBusy(false);
      setFailure(null);
      setAttempted(false);
    }
  }, [open]);

  const reasonError = validateReason(text, { mode, minLength: min, maxLength: max });
  const codeError = reasonCodes?.length && !code ? "Choose a reason." : null;
  const title = reasonTitle(p, recordId, objectName);
  const label = reasonLabel ?? (reasonCodes?.length ? "Details" : "Reason");

  const submit = async () => {
    setTouched(true);
    setCodeTouched(true);
    setAttempted(true);
    if (extraError) {
      extraFocus?.();
      return;
    }
    if (codeError) {
      codeWrap.current?.querySelector<HTMLElement>("button,select")?.focus();
      return;
    }
    if (reasonError) {
      textRef.current?.focus();
      return;
    }
    setBusy(true);
    setFailure(null);
    try {
      const t = text.trim();
      const n = note.trim();
      await onConfirm({
        ...(mode !== "none" && t ? { reason: t } : {}),
        ...(code ? { reasonCode: code } : {}),
        ...(withNote && n ? { note: n } : {}),
      });
      onOpenChange(false);
    } catch (e) {
      setFailure(e instanceof Error && e.message ? e.message : "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const showReasonError = touched && reasonError;
  const hasForm = mode !== "none" || Boolean(reasonCodes?.length) || withNote;
  const extra = typeof children === "function" ? children({ attempted, busy }) : children;

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title={title}
      description={consequence ?? p.consequence}
      size="sm"
      mobileSheet="auto"
      alert
      dismissible={!busy}
      initialFocus={() =>
        initialFocus?.() ??
        (reasonCodes?.length
          ? (codeWrap.current?.querySelector<HTMLElement>("button,select") ?? null)
          : mode !== "none"
            ? textRef.current
            : p.tone === "danger"
              ? cancelRef.current
              : confirmRef.current)
      }
      footer={
        <>
          <Button
            ref={cancelRef}
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={busy}
          >
            Go Back
          </Button>
          <Button
            ref={confirmRef}
            variant={p.tone === "danger" ? "danger" : "primary"}
            loading={busy}
            onClick={submit}
            data-testid="reason-dialog-confirm"
          >
            {confirmLabel ?? p.confirmLabel}
          </Button>
        </>
      }
    >
      {extra || hasForm || failure ? (
        <form
          noValidate
          aria-label={title}
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          {extra}
          {reasonCodes?.length ? (
            <div ref={codeWrap}>
              <FormField
                label="Reason"
                required
                error={codeTouched && codeError ? codeError : undefined}
              >
                <Select
                  value={code}
                  onValueChange={(v) => {
                    setCode(v);
                    setCodeTouched(true);
                  }}
                  options={reasonCodes}
                  placeholder="Choose a reason"
                  disabled={busy}
                />
              </FormField>
            </div>
          ) : null}
          {mode !== "none" ? (
            <FormField
              label={label}
              required={mode === "required"}
              optional={mode === "optional"}
              hint={reasonHint ?? `${min}–${max} characters. Stored in the audit log.`}
              error={showReasonError ? reasonError : undefined}
            >
              <Textarea
                ref={textRef}
                value={text}
                rows={3}
                maxLength={max}
                showCount
                disabled={busy}
                onChange={(e) => setText(e.target.value)}
                onBlur={() => setTouched(true)}
              />
            </FormField>
          ) : null}
          {withNote ? (
            <FormField label="Note" optional>
              <Textarea
                value={note}
                rows={2}
                maxLength={2000}
                disabled={busy}
                onChange={(e) => setNote(e.target.value)}
              />
            </FormField>
          ) : null}
          {failure ? (
            <p role="alert" className="t-body text-error-strong">
              {failure}
            </p>
          ) : null}
        </form>
      ) : null}
    </Dialog>
  );
}
