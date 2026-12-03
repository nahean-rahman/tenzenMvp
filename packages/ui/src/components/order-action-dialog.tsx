"use client";
import type { OrderStatus } from "@tenzen/shared";
import { formatDate } from "@tenzen/shared";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { DEFAULT_FILE_RULES } from "../lib/file-validation";
import { getStatus } from "../status";
import { DatePicker } from "./date-picker";
import { FormField } from "./field";
import { FileUpload, type UploadContext, type UploadItem, type UploadResult } from "./file-upload";
import { ReasonDialog } from "./reason-dialog";
import { Select } from "./select";

/** BR-GEN-14 order actions with their contract bodies (SORD-02/03, ORD-07, AORD-03…07, mark delivered). */
export type OrderAction =
  | "accept"
  | "reject"
  | "cancel"
  | "hold"
  | "release"
  | "force_status"
  | "mark_delivered"
  | "extend_deadline";

export interface OrderActionResult {
  reason?: string;
  /** force_status: ForceStatusRequest.toStatus */
  toStatus?: OrderStatus;
  /** extend_deadline: ExtendDeadlineRequest.newDeadline, the end of the chosen day in UTC (ISO). */
  newDeadline?: string;
  /** mark_delivered: MarkDeliveredRequest.evidenceUploadIds (1–5 `delivery_evidence` uploads). */
  evidenceUploadIds?: string[];
}

export interface OrderActionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  action: OrderAction;
  /** ORD-24031 */
  orderId: string;
  /** Extra name after the id: the supplier or first item. */
  objectName?: string;
  /** Overrides the preset consequence (e.g. admin cancel: "Both parties are notified"). */
  consequence?: ReactNode;
  /** force_status: the statuses Operations may choose (`assertForcedOrderStatus` on the server decides). */
  statusOptions?: readonly OrderStatus[];
  /** release: the status the order returns to (`onHold.fromStatus`), named in the consequence. */
  releaseTo?: OrderStatus | null;
  /** extend_deadline: the current acceptance deadline (ISO); the new date must be later and not in the past. */
  currentDeadline?: string | null;
  /** Fixed clock for the date checks (tests, styleguide). */
  now?: Date | number;
  /** mark_delivered: uploads one evidence file (purpose `delivery_evidence`) and resolves the upload id. */
  onUploadEvidence?: (file: File, ctx: UploadContext) => Promise<UploadResult | void>;
  /** Content above the fields (e.g. the accept summary: buyer, total, deadline). */
  children?: ReactNode;
  /** Runs the action. Throw to keep the dialog open and show the message. */
  onConfirm: (result: OrderActionResult) => void | Promise<void>;
}

const MAX_EVIDENCE = 5;
const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);

/**
 * Confirm dialogs for every order intervention (BR-GEN-14, BR-ORD-06…11, BR-ORD-15): accept (no reason), reject,
 * cancel, hold, release, force status (+ new status), mark delivered (+ 1–5 evidence files) and extend deadline
 * (+ new date). Built on ReasonDialog: alertdialog titled with the order id and described by the consequence, reason
 * 3–1000 characters, blur-first errors, focus to the first invalid field, focus trap and restore, a failure keeps it
 * open. Extra fields come before the reason and get initial focus.
 */
export function OrderActionDialog({
  open,
  onOpenChange,
  action,
  orderId,
  objectName,
  consequence,
  statusOptions = [],
  releaseTo,
  currentDeadline,
  now,
  onUploadEvidence,
  children,
  onConfirm,
}: OrderActionDialogProps) {
  const [toStatus, setToStatus] = useState("");
  const [date, setDate] = useState("");
  const [evidence, setEvidence] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadKey, setUploadKey] = useState(0);
  const extraWrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      setToStatus("");
      setDate("");
      setEvidence([]);
      setUploading(false);
      setUploadKey((k) => k + 1);
    }
  }, [open]);

  const nowMs = now === undefined ? Date.now() : typeof now === "number" ? now : now.getTime();
  const today = isoDay(nowMs);
  const currentDay = currentDeadline ? isoDay(Date.parse(currentDeadline)) : null;
  const minDay = currentDay && currentDay > today ? currentDay : today;

  let extraError: string | null = null;
  if (action === "force_status" && !toStatus) extraError = "Choose the new status.";
  if (action === "extend_deadline") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) extraError = "Choose the new deadline.";
    else if (date <= minDay)
      extraError = `Choose a date after ${formatDate(`${minDay}T00:00:00Z`)}.`;
  }
  if (action === "mark_delivered") {
    if (uploading) extraError = "Wait for the evidence to finish uploading.";
    else if (evidence.length === 0)
      extraError = "Add at least one evidence file, such as a signed delivery note.";
  }

  const focusExtra = () =>
    extraWrap.current?.querySelector<HTMLElement>("button, input, select, textarea")?.focus();

  const releaseText =
    action === "release" && releaseTo
      ? `The order returns to ${getStatus("order", releaseTo).label}. Your reason is stored in the audit log.`
      : undefined;

  const onItems = (items: readonly UploadItem[]) => {
    setEvidence(items.filter((i) => i.status === "done" && i.result?.id).map((i) => i.result!.id!));
    setUploading(items.some((i) => i.status === "uploading"));
  };

  const hasExtra =
    action === "force_status" || action === "extend_deadline" || action === "mark_delivered";

  return (
    <ReasonDialog
      open={open}
      onOpenChange={onOpenChange}
      entity="order"
      action={action}
      recordId={orderId}
      {...(objectName ? { objectName } : {})}
      {...((consequence ?? releaseText) ? { consequence: consequence ?? releaseText } : {})}
      extraError={extraError}
      extraFocus={focusExtra}
      {...(hasExtra
        ? {
            initialFocus: () =>
              extraWrap.current?.querySelector<HTMLElement>("button, input") ?? null,
          }
        : {})}
      onConfirm={(r) =>
        onConfirm({
          ...(r.reason ? { reason: r.reason } : {}),
          ...(action === "force_status" ? { toStatus: toStatus as OrderStatus } : {}),
          ...(action === "extend_deadline" ? { newDeadline: `${date}T23:59:59.000Z` } : {}),
          ...(action === "mark_delivered" ? { evidenceUploadIds: evidence } : {}),
        })
      }
    >
      {({ attempted, busy }) => (
        <>
          {children}
          {hasExtra ? (
            <div ref={extraWrap} className="flex flex-col gap-4">
              {action === "force_status" ? (
                <FormField
                  label="New status"
                  required
                  error={attempted && extraError ? extraError : undefined}
                >
                  <Select
                    value={toStatus}
                    onValueChange={setToStatus}
                    options={statusOptions.map((s) => ({
                      value: s,
                      label: getStatus("order", s).label,
                    }))}
                    placeholder="Choose a status"
                    disabled={busy}
                  />
                </FormField>
              ) : null}
              {action === "extend_deadline" ? (
                <FormField
                  label="New acceptance deadline"
                  required
                  hint={
                    currentDeadline
                      ? `Now ${formatDate(currentDeadline)}. The deadline ends at 23:59 UTC on the chosen day.`
                      : "The deadline ends at 23:59 UTC on the chosen day."
                  }
                  error={attempted && extraError ? extraError : undefined}
                >
                  <DatePicker value={date} onValueChange={setDate} min={minDay} disabled={busy} />
                </FormField>
              ) : null}
              {action === "mark_delivered" ? (
                <div className="flex flex-col gap-1.5">
                  <p className="t-body-strong text-ink">
                    Evidence{" "}
                    <span aria-hidden="true" className="text-error-strong">
                      *
                    </span>
                    <span className="sr-only"> (required)</span>
                  </p>
                  <p className="t-small text-ink-muted">
                    Proof of delivery from the carrier or buyer: up to {MAX_EVIDENCE} files, images
                    up to 10 MB or PDF up to 20 MB.
                  </p>
                  {onUploadEvidence ? (
                    <FileUpload
                      key={uploadKey}
                      label="delivery evidence"
                      rules={DEFAULT_FILE_RULES}
                      maxFiles={MAX_EVIDENCE}
                      onUpload={onUploadEvidence}
                      onItemsChange={onItems}
                      disabled={busy}
                    />
                  ) : null}
                  {attempted && extraError ? (
                    <p role="alert" className="t-small text-error-strong">
                      {extraError}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </ReasonDialog>
  );
}
