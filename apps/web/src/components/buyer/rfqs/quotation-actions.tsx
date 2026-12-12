"use client";
import { useEffect, useRef, useState } from "react";
import {
  QUOTATION_REJECT_REASON_LABELS as REJECT_REASON_LABELS,
  QUOTATION_REJECT_REASONS,
  shipToLines,
  shipToSnapshotFrom,
  type ShipToSnapshot,
} from "@tenzen/shared";
import { Button, Dialog, FormField, Money, ReasonDialog, Textarea } from "@tenzen/ui";
import Link from "@/components/link";
import { listAddresses } from "@/components/buyer/api";
import { countryName } from "@/components/buyer/orders/labels";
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

/**
 * FF_ACCEPT_SHIP_TO on (BR-ORD-32, B-69): the accept modal shows the ship-to the order will snapshot. `rfqDestination`
 * is the RFQ's destination (null for an inquiry quotation, which has no RFQ).
 */
export interface AcceptShipTo {
  rfqDestination: { destinationCountry: string | null; destinationPort: string | null } | null;
}

/** Where the buyer changes the default ship-to address (WF-029 addresses, BR-ACC-15). */
export const ADDRESSES_PATH = "/buyer/settings/addresses";

type ShipToLoad = { state: "loading" } | { state: "error" } | { state: "ready"; snapshot: ShipToSnapshot | null };

/**
 * The ship-to row of the accept modal: the company's default ship-to address (BUY-03), else the RFQ destination, else
 * "To be agreed with the supplier", from the same rule BQT-06 applies (shared shipToSnapshotFrom), with a link to
 * change the default address. BQT-06 takes the snapshot again under its lock, so the order always has the address
 * current at accept time.
 */
function AcceptShipToRow({ shipTo }: { shipTo: AcceptShipTo }) {
  const [load, setLoad] = useState<ShipToLoad>({ state: "loading" });
  const hasRfq = shipTo.rfqDestination !== null;
  const country = shipTo.rfqDestination?.destinationCountry ?? null;
  const port = shipTo.rfqDestination?.destinationPort ?? null;
  useEffect(() => {
    let live = true;
    void listAddresses().then((r) => {
      if (!live) return;
      if (!r.ok) return setLoad({ state: "error" });
      const d = r.data.items.find((a) => a.type === "ship_to" && a.isDefault) ?? null;
      const rfq = hasRfq ? { destinationCountry: country, destinationPort: port } : null;
      setLoad({ state: "ready", snapshot: shipToSnapshotFrom(d, rfq) });
    });
    return () => {
      live = false;
    };
  }, [hasRfq, country, port]);
  return (
    <>
      <dt className="t-small text-ink-muted">Ship to</dt>
      <dd className="t-body text-ink" data-testid="accept-ship-to" data-state={load.state}>
        {load.state === "loading" ? (
          <span className="text-ink-muted">Loading your ship-to address…</span>
        ) : load.state === "error" ? (
          <span className="text-ink-muted">
            We couldn&apos;t load your addresses. The order uses your default ship-to address, or the RFQ destination.
          </span>
        ) : load.snapshot ? (
          <>
            <address className="not-italic">
              {shipToLines(load.snapshot, countryName).map((line, i) => (
                <span key={i} className="block">
                  {line}
                </span>
              ))}
            </address>
            <span className="t-small block text-ink-muted">
              {load.snapshot.source === "default_address"
                ? "Your company's default ship-to address."
                : "From the RFQ destination: your company has no default ship-to address."}
            </span>
          </>
        ) : (
          "To be agreed with the supplier"
        )}
        <Link
          href={ADDRESSES_PATH}
          className="t-small mt-1 block text-brand-orange-ink underline underline-offset-2"
          data-testid="accept-ship-to-change"
        >
          {load.state === "ready" && load.snapshot?.source === "default_address"
            ? "Change default address"
            : "Set a default ship-to address"}
        </Link>
      </dd>
    </>
  );
}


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
  shipTo = null,
}: {
  dialog: QuotationDialog;
  /** FF_ACCEPT_SHIP_TO on (B-69): the accept modal shows the order's ship-to; null = off (no ship-to row). */
  shipTo?: AcceptShipTo | null;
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
            {shipTo ? <AcceptShipToRow shipTo={shipTo} /> : null}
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
