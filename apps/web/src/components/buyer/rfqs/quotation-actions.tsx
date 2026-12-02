"use client";
import { useEffect, useRef, useState } from "react";
import { QUOTATION_REJECT_REASONS } from "@tenzen/shared";
import { Button, Dialog, FormField, Money, ReasonDialog, Textarea } from "@tenzen/ui";
import {
  acceptQuotation,
  rejectQuotation,
  requestQuotationRevision,
  shortlistQuotation,
  type ApiFailure,
  type MoneyValue,
  type QuotationAcceptResult,
} from "./api";
import { describeActionFailure } from "./labels";

/** What the dialogs need to name the quotation (BR-GEN-14: title names the object). */
export interface QuotationRef {
  id: string;
  supplierName: string;
  total: MoneyValue;
}

export type QuotationDialog = { kind: "revision" | "reject" | "accept"; q: QuotationRef } | null;

const REJECT_REASON_LABELS: Record<(typeof QUOTATION_REJECT_REASONS)[number], string> = {
  price_too_high: "Price too high",
  lead_time_too_long: "Lead time too long",
  terms_not_acceptable: "Terms not acceptable",
  chose_another_supplier: "Chose another supplier",
  other: "Other",
};

/** Thrown inside a dialog so it stays open with the message; `conflict` asks the page to reload (409). */
class ActionError extends Error {}

/**
 * BQT-03 Shortlist (no dialog: a flag, not a decision). Returns null on success, else the failure (the caller shows
 * the message and reloads on 409).
 */
export async function runShortlist(id: string): Promise<ApiFailure | null> {
  const r = await shortlistQuotation(id);
  return r.ok ? null : r;
}

/**
 * The quotation decision dialogs on WF-017: BQT-04 request revision (note required), BQT-05 reject (reason text, or a
 * reason code with FF_QUOTATION_REASON_CODES on, B-74) and BQT-06 accept (ReasonDialog, no body). Which buttons open
 * them is decided by the server's `actions`; these only run the call. Accept sends ONE Idempotency-Key per attempt:
 * the key is made when the dialog opens and reused if the same attempt is retried (a lost response replays the stored
 * result); a new opening is a new attempt with a new key.
 */
export function QuotationDialogs({
  dialog,
  onClose,
  reasonCodes,
  onDone,
  onConflict,
  acceptConsequence,
  revisionConsequence,
}: {
  dialog: QuotationDialog;
  onClose: () => void;
  /** FF_QUOTATION_REASON_CODES (BR-QT-12 proposed): reject takes a reason code instead of free text. */
  reasonCodes: boolean;
  onDone: (message: string, accept?: QuotationAcceptResult) => void;
  onConflict: () => void;
  /**
   * Replaces the accept preset's consequence where it does not fit: an inquiry quotation has no sibling quotations to
   * become Not Selected (WF-019, T3-25).
   */
  acceptConsequence?: string;
  /**
   * Replaces the revision dialog's consequence where it does not fit: an inquiry quotation has no shortlist (WF-019),
   * so it must not say that the quotation stays on the shortlist.
   */
  revisionConsequence?: string;
}) {
  const acceptKey = useRef<string | null>(null);
  useEffect(() => {
    acceptKey.current = dialog?.kind === "accept" ? crypto.randomUUID() : null;
  }, [dialog]);

  const fail = (f: ApiFailure, subject: "quotation" | "rfq" = "quotation"): never => {
    if (f.status === 409) onConflict();
    throw new ActionError(describeActionFailure(f, subject));
  };

  return (
    <>
      <RevisionDialog
        key={dialog?.kind === "revision" ? dialog.q.id : "closed"}
        q={dialog?.kind === "revision" ? dialog.q : null}
        consequence={revisionConsequence ?? REVISION_CONSEQUENCE_RFQ}
        onClose={onClose}
        onSubmit={async (q, note) => {
          const r = await requestQuotationRevision(q.id, note);
          if (!r.ok) fail(r);
          onDone(`Revision requested from ${q.supplierName}. They'll be notified.`);
        }}
      />
      <ReasonDialog
        open={dialog?.kind === "reject"}
        onOpenChange={(o) => !o && onClose()}
        action="reject"
        entity="quotation"
        recordId={dialog?.q.id ?? ""}
        objectName={dialog?.q.supplierName}
        consequence="The quotation moves to Rejected and the supplier is notified. This can't be undone."
        {...(reasonCodes
          ? {
              reasonCodes: QUOTATION_REJECT_REASONS.map((c) => ({
                value: c,
                label: REJECT_REASON_LABELS[c],
              })),
              withNote: true,
            }
          : {})}
        onConfirm={async (res) => {
          const q = dialog?.q;
          if (!q) return;
          const r = await rejectQuotation(q.id, {
            ...(reasonCodes ? { reasonCode: res.reasonCode } : { reason: res.reason }),
            ...(res.reason && reasonCodes ? { reason: res.reason } : {}),
            ...(res.note ? { note: res.note } : {}),
          });
          if (!r.ok) fail(r);
          onDone(`Quotation ${q.id} rejected. ${q.supplierName} will be notified.`);
        }}
      />
      <ReasonDialog
        open={dialog?.kind === "accept"}
        onOpenChange={(o) => !o && onClose()}
        action="accept"
        entity="quotation"
        recordId={dialog?.q.id ?? ""}
        objectName={dialog?.q.supplierName}
        {...(acceptConsequence ? { consequence: acceptConsequence } : {})}
        onConfirm={async () => {
          const q = dialog?.q;
          const key = acceptKey.current;
          if (!q || !key) return;
          const r = await acceptQuotation(q.id, key);
          if (!r.ok) fail(r);
          if (r.ok) onDone(`Quotation ${q.id} accepted.`, r.data);
        }}
      >
        {dialog?.kind === "accept" ? (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-md border border-line bg-surface px-3 py-2">
            <dt className="t-small text-ink-muted">Supplier</dt>
            <dd className="t-body text-ink">{dialog.q.supplierName}</dd>
            <dt className="t-small text-ink-muted">Total</dt>
            <dd className="t-body-strong text-ink">
              <Money amountMinor={dialog.q.total.amountMinor} currency={dialog.q.total.currency} />
            </dd>
            <dt className="t-small text-ink-muted">Order status</dt>
            <dd className="t-body text-ink">Pending Supplier Acceptance</dd>
          </dl>
        ) : null}
      </ReasonDialog>
    </>
  );
}

/** WF-017 (RFQ quotation): the revision keeps the quotation on the buyer's shortlist. */
const REVISION_CONSEQUENCE_RFQ =
  "The supplier is notified and can send a revised quotation. The quotation stays on your shortlist.";

/** BQT-04 revision modal: what to change, as a note (3–2000 characters; `fields` only with FF_QUOTATION_REASON_CODES). */
function RevisionDialog({
  q,
  consequence,
  onClose,
  onSubmit,
}: {
  q: QuotationRef | null;
  consequence: string;
  onClose: () => void;
  onSubmit: (q: QuotationRef, note: string) => Promise<void>;
}) {
  const [note, setNote] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);
  const t = note.trim();
  const error =
    t === ""
      ? "Tell the supplier what to change."
      : t.length < 3
        ? "Add a few more words: at least 3 characters."
        : null;
  const submit = async () => {
    setTouched(true);
    if (error || !q) {
      ref.current?.focus();
      return;
    }
    setBusy(true);
    setFailure(null);
    try {
      await onSubmit(q, t);
      onClose();
    } catch (e) {
      setFailure(e instanceof Error && e.message ? e.message : "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={q !== null}
      onOpenChange={(o) => !o && !busy && onClose()}
      title={q ? `Request a revision of ${q.id} (${q.supplierName})?` : ""}
      description={consequence}
      size="sm"
      mobileSheet="auto"
      dismissible={!busy}
      initialFocus={() => ref.current}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Go Back
          </Button>
          <Button variant="primary" loading={busy} onClick={submit} data-testid="revision-confirm">
            Request Revision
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
        <FormField
          label="What should change?"
          required
          hint="3–2000 characters, e.g. the price, quantity or lead time you need."
          error={touched && error ? error : undefined}
        >
          <Textarea
            ref={ref}
            value={note}
            rows={4}
            maxLength={2000}
            showCount
            disabled={busy}
            onChange={(e) => setNote(e.target.value)}
            onBlur={() => setTouched(true)}
            data-testid="revision-note"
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
