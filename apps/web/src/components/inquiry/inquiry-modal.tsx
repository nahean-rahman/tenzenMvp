"use client";
import { CheckCircle2, Send } from "lucide-react";
import Link from "@/components/link";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import {
  Button,
  Checkbox,
  Dialog,
  FileUpload,
  formatCount,
  FormField,
  IMAGE_RULE,
  InlineAlert,
  Input,
  MB,
  RecordId,
  Switch,
  Textarea,
  responsiveImage,
  type FileRule,
  type UploadItem,
} from "@tenzen/ui";
import { ErrorSummary } from "@/components/auth/error-summary";
import { useForm } from "@/components/auth/use-form";
import {
  describeFailure,
  issuesByPath,
  sendInquiry,
  uploadInquiryAttachment,
  type ApiFailure,
  type InquiryCreated,
} from "./inquiry-api";

/** What an inquiry is about: always a supplier, optionally one of its products (PDP, product cards). */
export interface InquiryTarget {
  supplier: {
    /** SUP- id. */
    id: string;
    name: string;
    /** Public profile path `/s/:slug-:id` (the success link until the buyer thread ships, D1). */
    href: string;
  };
  product?: {
    /** PRD- id. */
    id: string;
    name: string;
    imageUrl?: string | null;
    /** Stored unit, e.g. "pieces" (pre-fills the unit field). */
    unit?: string | null;
    moq?: number | null;
    /** Display MOQ, e.g. "1,000 Pieces" (else the number and the stored unit). */
    moqText?: string | null;
    /** Display price line, e.g. "$1.20 – $1.65 / Piece". */
    priceText?: string | null;
  } | null;
}

export const MAX_INQUIRY_ATTACHMENTS = 5;

/** BR-FILE-03 inquiry attachments: images ≤ 10 MB; PDF and XLSX ≤ 20 MB (server re-validates and sniffs). */
export const INQUIRY_FILE_RULES: readonly FileRule[] = [
  IMAGE_RULE,
  {
    kind: "document",
    mimeTypes: [
      "application/pdf",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ],
    extensions: ["pdf", "xlsx"],
    maxBytes: 20 * MB,
  },
];

type Key = "quantity" | "unit" | "message";
const LABELS: Record<Key, string> = { quantity: "Quantity", unit: "Unit", message: "Message" };

export function defaultInquiryMessage(t: InquiryTarget): string {
  return t.product
    ? `Hello ${t.supplier.name}, I'm interested in "${t.product.name}" (${t.product.id}). Please share your best price, lead time and shipping terms for the quantity above.`
    : `Hello ${t.supplier.name}, I'm interested in your products. Please share your catalogue, prices, MOQ and lead times.`;
}

export interface InquiryModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target: InquiryTarget | null;
  /** Buyer workspace key for uploads (from the server-side viewer). */
  workspaceKey: string | null;
  /** Opened from "Request quote" (BR-INQ-16). Only sent while `quoteRequestEnabled` (FF_PDP_REQUEST_QUOTE, B-04). */
  quote?: boolean;
  quoteRequestEnabled?: boolean;
  /** Sign-in path that resumes this inquiry (shown when the session ended meanwhile). */
  signInHref: string;
  onSent?: (created: InquiryCreated) => void;
}

/**
 * Shared "Send inquiry" modal (spec 04 §3, INQ-01, CTO D1): product summary, quantity + unit, message (pre-filled
 * template), attachments (BR-FILE-03), "Share my business card", then success "Inquiry INQ-… sent to …" linking to
 * the supplier profile until the buyer thread (WF-019) ships. Focus is trapped in the dialog and returns to the
 * opener; errors are announced and focused; closing a changed form asks first (WF-119). Give it a new `key` for each
 * new inquiry so the form starts fresh (InquiryProvider does this).
 */
export function InquiryModal(props: InquiryModalProps) {
  const { open, onOpenChange, target } = props;
  const [sent, setSent] = useState<InquiryCreated | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  // What a close request must see is the form's state *now*, not as of the last parent render: a keystroke followed
  // at once by Esc / Cancel / an outside click (a slow device, or one busy main thread) reached `requestClose` before
  // the parent re-rendered with the form's `dirty` state, and the typed inquiry closed without the discard prompt
  // (staging run 47467515090). The form reports in a layout effect, so these refs are current in the same commit.
  const dirtyRef = useRef(false);
  const busyRef = useRef(false);
  const confirmRef = useRef(false);
  const onDirtyChange = useCallback((d: boolean) => {
    dirtyRef.current = d;
  }, []);
  const onBusyChange = useCallback((b: boolean) => {
    busyRef.current = b;
  }, []);
  const showConfirm = (show: boolean) => {
    confirmRef.current = show;
    setConfirmClose(show);
  };

  const lastFocus = useRef<HTMLElement | null>(null);

  const keepEditing = () => {
    showConfirm(false);
    // Back to where the visitor was in the form (it is unhidden on the next frame).
    requestAnimationFrame(() => lastFocus.current?.focus());
  };

  const requestClose = (next: boolean) => {
    if (next) return onOpenChange(true);
    if (busyRef.current) return;
    // Esc or an outside click while the discard prompt shows means "keep editing" (the safe option).
    if (confirmRef.current) return keepEditing();
    if (dirtyRef.current && !sent) {
      lastFocus.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      showConfirm(true);
      return;
    }
    onOpenChange(false);
  };

  if (!target) return null;
  const title = sent
    ? "Inquiry sent"
    : props.quote && props.quoteRequestEnabled
      ? "Request a quote"
      : "Send inquiry";
  return (
    <Dialog
      open={open}
      onOpenChange={requestClose}
      title={title}
      description={sent ? undefined : `To ${target.supplier.name}`}
      size="md"
    >
      {sent ? (
        <InquirySuccess created={sent} target={target} onClose={() => onOpenChange(false)} />
      ) : (
        <>
          {confirmClose ? (
            <DiscardPrompt
              onKeepEditing={keepEditing}
              onDiscard={() => {
                showConfirm(false);
                onDirtyChange(false);
                onOpenChange(false);
              }}
            />
          ) : null}
          {/* Stays mounted (hidden) while the discard prompt shows, so nothing typed is lost on "Keep Editing". */}
          <div hidden={confirmClose}>
            <InquiryForm
              {...props}
              target={target}
              onDirtyChange={onDirtyChange}
              onBusyChange={onBusyChange}
              onCancel={() => requestClose(false)}
              onSent={(c) => {
                setSent(c);
                onDirtyChange(false);
                props.onSent?.(c);
              }}
            />
          </div>
        </>
      )}
    </Dialog>
  );
}

/**
 * WF-119 discard confirmation, shown inside the inquiry dialog (a second stacked modal fought the first one's focus
 * trap). Focus starts on the safe option; "Keep Editing" returns to the form with everything kept.
 */
function DiscardPrompt({
  onKeepEditing,
  onDiscard,
}: {
  onKeepEditing: () => void;
  onDiscard: () => void;
}) {
  const keepRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    keepRef.current?.focus();
  }, []);
  return (
    <section
      role="alertdialog"
      aria-modal="false"
      aria-labelledby="inquiry-discard-title"
      aria-describedby="inquiry-discard-text"
      className="flex flex-col gap-4 rounded-md border border-line-strong bg-surface p-4"
      data-testid="inquiry-discard"
    >
      <h3 id="inquiry-discard-title" className="t-h3 text-ink">
        Discard this inquiry?
      </h3>
      <p id="inquiry-discard-text" className="t-body text-ink">
        You changed the inquiry form. If you close it now, your changes will be lost.
      </p>
      <div className="flex flex-col-reverse gap-3 md:flex-row md:justify-end">
        <Button variant="ghost" className="text-error-strong" onClick={onDiscard}>
          Discard Changes
        </Button>
        <Button ref={keepRef} variant="primary" onClick={onKeepEditing}>
          Keep Editing
        </Button>
      </div>
    </section>
  );
}

function InquirySuccess({
  created,
  target,
  onClose,
}: {
  created: InquiryCreated;
  target: InquiryTarget;
  onClose: () => void;
}) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return (
    <div className="flex flex-col gap-5" data-testid="inquiry-success">
      <div className="flex gap-3 rounded-md border border-success bg-success-tint p-4">
        <CheckCircle2
          aria-hidden="true"
          size={22}
          className="mt-0.5 shrink-0 text-success-strong"
        />
        <p
          ref={ref}
          tabIndex={-1}
          role="status"
          className="t-body text-ink outline-none"
          data-testid="inquiry-success-message"
        >
          Inquiry <RecordId id={created.id} /> sent to {created.supplier.name}. We&apos;ll notify
          you when the supplier replies.
        </p>
      </div>
      <div className="flex flex-col-reverse gap-3 md:flex-row md:justify-end">
        <Button variant="ghost" onClick={onClose} data-testid="inquiry-success-close">
          Close
        </Button>
        {/* C9: INQ-01 returns `threadPath` (/buyer/inquiries/:id, WF-019); when it is null (the contract keeps it
            nullable) the success state keeps the supplier link. */}
        {created.threadPath ? (
          <Button asChild variant="primary">
            <Link href={created.threadPath} data-testid="inquiry-success-thread">
              View Inquiry
            </Link>
          </Button>
        ) : (
          <Button asChild variant="primary">
            <Link href={target.supplier.href} data-testid="inquiry-success-supplier">
              View {created.supplier.name}
            </Link>
          </Button>
        )}
      </div>
    </div>
  );
}

function InquiryForm({
  target,
  workspaceKey,
  quote,
  quoteRequestEnabled,
  signInHref,
  onDirtyChange,
  onBusyChange,
  onCancel,
  onSent,
}: InquiryModalProps & {
  target: InquiryTarget;
  onDirtyChange: (d: boolean) => void;
  onBusyChange: (b: boolean) => void;
  onCancel: () => void;
  onSent: (c: InquiryCreated) => void;
}) {
  const product = target.product ?? null;
  const form = useForm<Key>(
    {
      quantity: "",
      unit: (product?.unit ?? "").slice(0, 20),
      message: defaultInquiryMessage(target),
    },
    {
      quantity: (v) => {
        const s = v.trim();
        if (!s) return null;
        if (!/^\d+$/.test(s) || Number(s) < 1) return "Enter a whole number, e.g. 5000.";
        if (Number(s) > 100_000_000) return "Enter 100,000,000 or less.";
        return null;
      },
      unit: (v, all) => {
        if (v.trim().length > 20) return "Use 20 characters or fewer.";
        if (all.quantity.trim() && !v.trim())
          return "Enter the unit for the quantity, e.g. pieces.";
        return null;
      },
      message: (v) =>
        v.trim().length < 10
          ? "Write a message of at least 10 characters."
          : v.trim().length > 5000
            ? "Use 5,000 characters or fewer."
            : null,
    },
  );
  const [items, setItems] = useState<readonly UploadItem[]>([]);
  const [shareCard, setShareCard] = useState(false);
  const [quoteRequested, setQuoteRequested] = useState(Boolean(quote && quoteRequestEnabled));
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ title: string; body: string; session?: boolean } | null>(
    null,
  );
  const [attachError, setAttachError] = useState<string | null>(null);
  const alertRef = useRef<HTMLDivElement>(null);
  const attachRef = useRef<HTMLParagraphElement>(null);

  const uploadIds = items.flatMap((i) =>
    i.status === "done" && i.result?.id ? [i.result.id] : [],
  );
  const uploading = items.some((i) => i.status === "uploading");
  const dirty = form.dirty || items.length > 0 || shareCard;

  // Layout effects: the modal's close check reads these in the same commit as the change (see InquiryModal).
  useLayoutEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  useLayoutEffect(() => onBusyChange(busy), [busy, onBusyChange]);
  useEffect(() => {
    if (failure) alertRef.current?.focus();
  }, [failure]);
  useEffect(() => {
    if (attachError) attachRef.current?.focus();
  }, [attachError]);

  const fail = (f: ApiFailure) => {
    if (f.status === 401) {
      setFailure({
        title: "Your session has ended",
        body: "Sign in again to send this inquiry.",
        session: true,
      });
      return;
    }
    if (f.status === 409 && f.reason === "self_action") {
      setFailure({
        title: "This is your own company",
        body: "You can't send an inquiry to a company you belong to.",
      });
      return;
    }
    if (f.status === 409 && f.reason === "upload_in_use") {
      setAttachError(
        "One of the files is already attached elsewhere. Remove it and upload it again.",
      );
      return;
    }
    setFailure({ title: "Your inquiry wasn't sent", body: describeFailure(f, "send") });
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFailure(null);
    setAttachError(null);
    if (!form.submitAttempt()) return;
    if (uploading) {
      setAttachError("Wait for the attachments to finish uploading.");
      return;
    }
    if (items.some((i) => i.status === "error" || i.status === "rejected")) {
      setAttachError("Remove the files that couldn't be uploaded, or try them again.");
      return;
    }
    setBusy(true);
    const qty = form.values.quantity.trim();
    const unit = form.values.unit.trim();
    const r = await sendInquiry({
      supplierId: target.supplier.id,
      ...(product ? { productId: product.id } : {}),
      ...(qty ? { quantity: Number(qty) } : {}),
      ...(unit && qty ? { unit } : {}),
      message: form.values.message.trim(),
      ...(uploadIds.length ? { attachmentUploadIds: uploadIds } : {}),
      shareBusinessCard: shareCard,
      ...(quoteRequestEnabled && quoteRequested ? { quoteRequested: true } : {}),
    });
    setBusy(false);
    if (r.ok) {
      onSent(r.data);
      return;
    }
    if (r.status === 422 && r.issues.length) {
      const errs = issuesByPath(r.issues);
      if (errs.supplierId || errs.productId) {
        setFailure({
          title: product
            ? "This product isn't available for inquiries"
            : "This supplier isn't available for inquiries",
          body: "It may have been removed or paused. Reload the page to see what is available now.",
        });
        return;
      }
      if (Object.keys(errs).some((k) => k.startsWith("attachmentUploadIds"))) {
        setAttachError("One of the attachments couldn't be used. Remove it and upload it again.");
        return;
      }
      if (form.setServerErrors(errs) > 0) return;
    }
    fail(r);
  };

  return (
    <form
      {...form.formProps}
      noValidate
      onSubmit={submit}
      className="flex flex-col gap-5"
      data-testid="inquiry-form"
      aria-busy={busy || undefined}
    >
      {product ? (
        <div
          className="flex min-w-0 gap-3 rounded-md border border-line bg-surface p-3"
          data-testid="inquiry-product"
        >
          {product.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- served by UPL-09, sizes vary
            <img
              {...responsiveImage(product.imageUrl, "64px")}
              alt=""
              className="size-16 shrink-0 rounded-sm border border-line object-cover"
            />
          ) : null}
          <div className="flex min-w-0 flex-col gap-0.5">
            <p className="t-body-strong text-ink [overflow-wrap:anywhere]">{product.name}</p>
            <p className="t-small text-ink-muted">
              <RecordId id={product.id} />
              {product.moqText
                ? ` · MOQ ${product.moqText}`
                : product.moq
                  ? ` · MOQ ${formatCount(product.moq)}${product.unit ? ` ${product.unit}` : ""}`
                  : null}
            </p>
            {product.priceText ? <p className="t-small text-ink">{product.priceText}</p> : null}
          </div>
        </div>
      ) : null}

      {failure ? (
        <div ref={alertRef} tabIndex={-1} className="outline-none" data-testid="inquiry-error">
          <InlineAlert tone="error" title={failure.title}>
            {failure.body}
            {failure.session ? (
              <>
                {" "}
                <Link href={signInHref} className="font-semibold underline underline-offset-2">
                  Sign in
                </Link>
              </>
            ) : null}
          </InlineAlert>
        </div>
      ) : null}
      <ErrorSummary items={form.summary(LABELS)} />

      <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <FormField
          label={LABELS.quantity}
          optional
          hint={product?.moq ? `Minimum order: ${formatCount(product.moq)}.` : undefined}
          error={form.error("quantity")}
        >
          <Input
            {...form.input("quantity")}
            inputMode="numeric"
            autoComplete="off"
            data-testid="inquiry-quantity"
          />
        </FormField>
        <FormField label={LABELS.unit} optional error={form.error("unit")}>
          <Input {...form.input("unit")} maxLength={20} data-testid="inquiry-unit" />
        </FormField>
      </div>
      <FormField
        label={LABELS.message}
        required
        hint="Say what you need: specification, quantity, destination and timing."
        error={form.error("message")}
      >
        <Textarea
          rows={6}
          {...form.input("message")}
          maxLength={5000}
          data-testid="inquiry-message"
        />
      </FormField>

      <div className="flex flex-col gap-2">
        <p className="t-body-strong text-ink">
          Attachments{" "}
          <span className="font-normal text-ink-muted">
            (optional, up to {MAX_INQUIRY_ATTACHMENTS})
          </span>
        </p>
        <FileUpload
          label="inquiry attachments"
          listTestId="inquiry-attachment-list"
          rules={INQUIRY_FILE_RULES}
          maxFiles={MAX_INQUIRY_ATTACHMENTS}
          disabled={busy}
          onItemsChange={(next) => queueMicrotask(() => setItems(next))}
          onUpload={async (file, ctx) => ({
            id: await uploadInquiryAttachment(file, ctx, workspaceKey),
          })}
        />
        {attachError ? (
          <p
            ref={attachRef}
            tabIndex={-1}
            className="t-small text-error-strong outline-none"
            role="alert"
            data-testid="inquiry-attach-error"
          >
            {attachError}
          </p>
        ) : null}
      </div>

      <Switch
        label="Share my business card with this supplier"
        checked={shareCard}
        onCheckedChange={setShareCard}
        name="shareBusinessCard"
      />
      {quoteRequestEnabled && product ? (
        <Checkbox
          label="Ask for a quotation"
          checked={quoteRequested}
          onCheckedChange={(v) => setQuoteRequested(v === true)}
          name="quoteRequested"
        />
      ) : null}

      <div className="flex flex-col-reverse gap-3 md:flex-row md:justify-end">
        <Button variant="ghost" onClick={onCancel} disabled={busy} data-testid="inquiry-cancel">
          Cancel
        </Button>
        <Button
          type="submit"
          variant="primary"
          loading={busy}
          iconLeft={<Send aria-hidden="true" size={16} />}
          data-testid="inquiry-submit"
        >
          Send Inquiry
        </Button>
      </div>
    </form>
  );
}
