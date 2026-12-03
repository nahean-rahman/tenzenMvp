"use client";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { IMAGE_RULE } from "../lib/file-validation";
import { DELIVERY_CONDITIONS, type DeliveryCondition } from "../lib/orders";
import { Button } from "./button";
import { RadioGroup } from "./choice";
import { Dialog } from "./dialog";
import { FormField } from "./field";
import { FileUpload, type UploadContext, type UploadItem, type UploadResult } from "./file-upload";
import { Textarea } from "./inputs";

/** JPG / PNG ≤ 10 MB (ConfirmDeliveryRequest.photoUploadId, `delivery_photo`, BR-FILE-02). */
const PHOTO_RULE = {
  ...IMAGE_RULE,
  mimeTypes: ["image/jpeg", "image/png"],
  extensions: ["jpg", "jpeg", "png"],
};

export interface DeliveryConfirmResult {
  condition: DeliveryCondition;
  photoUploadId?: string;
  note?: string;
}

export interface DeliveryConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orderId: string;
  /** "Ananta Apparels · Men's Cotton Piqué Polo Shirt × 8,000". */
  summary?: ReactNode;
  /** Uploads the optional photo (UPL-01/02, purpose `delivery_photo`) and resolves the upload id. Omit to hide it. */
  onUploadPhoto?: (file: File, ctx: UploadContext) => Promise<UploadResult | void>;
  /** ORD-08. Throw to keep the dialog open and show the message. */
  onConfirm: (result: DeliveryConfirmResult) => void | Promise<void>;
}

/**
 * Confirm delivery (WF-095 / WF-026 / WF-027; BR-ORD-14, BR-GEN-14): condition Good / Damaged / Short (required), an
 * optional photo and note, and the consequence (payment clearance becomes eligible 3 days later, BR-PAY-03). Focus
 * starts on the condition group and returns to the trigger; a failure keeps the dialog open with an alert; Esc and
 * outside click are blocked while it runs. Damaged / Short only record the condition (B-91 off: no automatic alert).
 */
const UPLOAD_WAIT = "Wait for the photo to finish uploading.";

export function DeliveryConfirmDialog({
  open,
  onOpenChange,
  orderId,
  summary,
  onUploadPhoto,
  onConfirm,
}: DeliveryConfirmDialogProps) {
  const [condition, setCondition] = useState<DeliveryCondition | "">("");
  const [note, setNote] = useState("");
  const [photoId, setPhotoId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const groupWrap = useRef<HTMLDivElement>(null);
  const uploadWaitId = useId();
  const [waitPressed, setWaitPressed] = useState(false);
  const noteRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!open) {
      setCondition("");
      setNote("");
      setPhotoId(null);
      setUploading(false);
      setAttempted(false);
      setWaitPressed(false);
      setBusy(false);
      setFailure(null);
    }
  }, [open]);

  const conditionError = condition ? null : "Choose the condition the goods arrived in.";
  const noteError =
    note.trim().length > 1000 ? "Shorten the note to 1000 characters or fewer." : null;
  const focusGroup = () =>
    (
      groupWrap.current?.querySelector<HTMLElement>('[role="radio"][data-state="checked"]') ??
      groupWrap.current?.querySelector<HTMLElement>('[role="radio"]')
    )?.focus();

  const submit = async () => {
    setAttempted(true);
    if (conditionError) return focusGroup();
    // A11Y-06 (M4): pressing Confirm during the upload says why, as an alert (same as OrderActionDialog on WF-098).
    if (uploading) return setWaitPressed(true);
    if (noteError) return noteRef.current?.focus();
    setBusy(true);
    setFailure(null);
    try {
      const n = note.trim();
      await onConfirm({
        condition: condition as DeliveryCondition,
        ...(photoId ? { photoUploadId: photoId } : {}),
        ...(n ? { note: n } : {}),
      });
      onOpenChange(false);
    } catch (e) {
      setFailure(
        e instanceof Error && e.message ? e.message : "Delivery wasn't confirmed. Try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  const onItems = (items: readonly UploadItem[]) => {
    setPhotoId(items.find((i) => i.status === "done" && i.result?.id)?.result?.id ?? null);
    setUploading(items.some((i) => i.status === "uploading"));
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title={`Confirm delivery of ${orderId}?`}
      description="Payment clearance becomes eligible 3 days after you confirm. You can't undo a confirmation."
      size="md"
      alert
      dismissible={!busy}
      initialFocus={() => groupWrap.current?.querySelector<HTMLElement>('[role="radio"]') ?? null}
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Go Back
          </Button>
          <Button
            variant="primary"
            loading={busy}
            onClick={submit}
            aria-describedby={uploading ? uploadWaitId : undefined}
            data-testid="delivery-confirm"
          >
            Confirm Delivery
          </Button>
        </>
      }
    >
      <form
        noValidate
        aria-label={`Confirm delivery of ${orderId}`}
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {summary ? <p className="t-body text-ink">{summary}</p> : null}
        <div ref={groupWrap}>
          <FormField
            label="Condition of the goods"
            required
            error={attempted && conditionError ? conditionError : undefined}
          >
            <RadioGroup
              value={condition}
              onValueChange={(v) => setCondition(v as DeliveryCondition)}
              options={(Object.keys(DELIVERY_CONDITIONS) as DeliveryCondition[]).map((k) => ({
                value: k,
                label: DELIVERY_CONDITIONS[k].label,
                hint: DELIVERY_CONDITIONS[k].hint,
              }))}
            />
          </FormField>
        </div>
        {onUploadPhoto ? (
          <div className="flex flex-col gap-1.5">
            <p className="t-body-strong text-ink">
              Photo <span className="font-normal text-ink-muted">(optional)</span>
            </p>
            <p className="t-small text-ink-muted">
              A photo of the goods or packaging, JPG or PNG up to 10 MB.
            </p>
            <FileUpload
              label="delivery photo"
              rules={[PHOTO_RULE]}
              multiple={false}
              maxFiles={1}
              onUpload={onUploadPhoto}
              onItemsChange={onItems}
              disabled={busy}
            />
            {uploading ? (
              waitPressed ? (
                <p id={uploadWaitId} role="alert" className="t-small text-error-strong" data-testid="photo-uploading-alert">
                  {UPLOAD_WAIT}
                </p>
              ) : (
                <p id={uploadWaitId} className="sr-only">
                  {UPLOAD_WAIT}
                </p>
              )
            ) : null}
          </div>
        ) : null}
        <FormField
          label="Note"
          optional
          hint="What arrived, what was missing or damaged."
          error={attempted && noteError ? noteError : undefined}
        >
          <Textarea
            ref={noteRef}
            value={note}
            rows={3}
            maxLength={1000}
            showCount
            disabled={busy}
            onChange={(e) => setNote(e.target.value)}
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
