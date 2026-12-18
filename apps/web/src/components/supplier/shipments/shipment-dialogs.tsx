"use client";
// Dialogs of the supplier shipping screens (WF-051, WF-052): Create shipment (SSHP-02, CTO D4: method, carrier,
// pickup date; the shipment starts at Ready), Mark shipped (SSHP-05 Picked Up, CTO D4; no document required, B-32, an
// optional B/L ≤ 20 MB, BR-FILE-02), Mark ready for shipment (SORD-09) and Report delay (SSHP-06, BR-SHP-03). Every
// dialog traps focus and returns it to its trigger (Dialog), keeps its fields on a failure and moves focus to the
// first field that needs attention.
import { deferFocus } from "@tenzen/ui/focus";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { SHIPMENT_METHODS } from "@tenzen/shared";
import {
  Button,
  ConfirmDialog,
  DatePicker,
  DOCUMENT_RULE,
  Dialog,
  EMPTY_SHIPMENT_DELAY,
  FileUpload,
  FormField,
  Input,
  SHIPMENT_METHOD_LABELS,
  Select,
  ShipmentDelayFields,
  Textarea,
  validateShipmentDelay,
  validateShipmentEvent,
  type ShipmentDelayDraft,
  type UploadItem,
} from "@tenzen/ui";
import {
  addShipmentDocument,
  addShipmentEvent,
  createShipment,
  describeFailure,
  listCarriers,
  markOrderReady,
  reportShipmentDelay,
  uploadFile,
  type ApiFailure,
  type Carrier,
  type Shipment,
  type ShipmentEventResult,
} from "./api";
import {
  MARK_SHIPPED_STATUS,
  OTHER_CARRIER,
  eventOccurredAt,
  latestMinute,
  trackingError,
  utcTime,
  utcToday,
} from "./labels";
import { firstField } from "@/lib/first-field";

/** Focuses the first invalid control inside `root` (after React has rendered the errors). */
function focusFirstInvalid(root: HTMLElement | null) {
  deferFocus(() => root?.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid="true"]'));
}

/**
 * A counter that grows each time `open` turns true (React's "adjust state when a prop changes"). Dialogs key their
 * body on it, so every opening starts from fresh fields without resetting state in an effect.
 */
function useOpenSession(open: boolean): number {
  const [s, setS] = useState({ open, n: 0 });
  if (open !== s.open) setS({ open, n: open ? s.n + 1 : s.n });
  return s.n;
}

/** CARR-01 carriers, loaded once per mount (reference data). An error leaves only the free-text option. */
export function useCarriers() {
  const [carriers, setCarriers] = useState<Carrier[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    void listCarriers().then((r) => {
      if (!live) return;
      if (r.ok) setCarriers(r.data.items);
      else {
        setFailed(true);
        setCarriers([]);
      }
    });
    return () => {
      live = false;
    };
  }, []);
  return { carriers, failed };
}

/**
 * Carrier choice (D-02, BR-SHP-04): a CARR-01 carrier (its tracking link is built by the server) or "Other carrier"
 * with the name typed in (no link). `value` is the carrier id or OTHER_CARRIER.
 */
export function CarrierFields({
  carriers,
  failed,
  method,
  value,
  otherName,
  onChange,
  error,
  otherError,
  disabled,
}: {
  carriers: Carrier[] | null;
  failed: boolean;
  method?: string;
  value: string;
  otherName: string;
  onChange: (next: { value: string; otherName: string }) => void;
  error?: string | undefined;
  otherError?: string | undefined;
  disabled?: boolean;
}) {
  const list = (carriers ?? []).filter(
    (c) => !method || c.modes.length === 0 || c.modes.includes(method as never) || c.id === value,
  );
  return (
    <div className="flex flex-col gap-4">
      <FormField
        label="Carrier"
        required
        error={error}
        hint={
          failed
            ? "The carrier list couldn't load. Choose Other carrier and type the name."
            : "Carriers from the list get a tracking link for the buyer."
        }
      >
        <Select
          value={value}
          onValueChange={(v) => onChange({ value: v, otherName })}
          options={[
            ...list.map((c) => ({ value: c.id, label: c.name })),
            { value: OTHER_CARRIER, label: "Other carrier (type the name)" },
          ]}
          placeholder={carriers === null ? "Loading carriers…" : "Choose a carrier"}
          disabled={disabled || carriers === null}
          {...(error ? { invalid: true } : {})}
        />
      </FormField>
      {value === OTHER_CARRIER ? (
        <FormField label="Carrier name" required error={otherError}>
          <Input
            value={otherName}
            maxLength={120}
            onChange={(e) => onChange({ value, otherName: e.target.value })}
            disabled={disabled}
            data-testid="carrier-other-name"
          />
        </FormField>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------- Create shipment */
interface CreateDraft {
  method: string;
  carrier: string;
  otherName: string;
  pickupDate: string;
  trackingNumber: string;
  eta: string;
}
const EMPTY_CREATE: CreateDraft = {
  method: "",
  carrier: "",
  otherName: "",
  pickupDate: "",
  trackingNumber: "",
  eta: "",
};

function createErrors(d: CreateDraft): Partial<Record<keyof CreateDraft, string>> {
  const e: Partial<Record<keyof CreateDraft, string>> = {};
  if (!d.method) e.method = "Choose how the goods travel.";
  if (!d.carrier) e.carrier = "Choose the carrier, or Other carrier.";
  if (d.carrier === OTHER_CARRIER && !d.otherName.trim()) e.otherName = "Type the carrier's name.";
  if (!d.pickupDate) e.pickupDate = "Add the pickup date.";
  const t = trackingError(d.trackingNumber);
  if (t) e.trackingNumber = t;
  if (d.eta && d.pickupDate && d.eta < d.pickupDate)
    e.eta = "The arrival date can't be before the pickup date.";
  return e;
}

interface CreateShipmentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orderId: string;
  buyerName?: string | null;
  onCreated: (s: Shipment) => void;
}

/** SSHP-02 "Create shipment" for a Ready for Shipment order (CTO D4: the shipment starts at Ready). */
export function CreateShipmentDialog(props: CreateShipmentDialogProps) {
  return <CreateShipmentBody key={useOpenSession(props.open)} {...props} />;
}

function CreateShipmentBody({
  open,
  onOpenChange,
  orderId,
  buyerName,
  onCreated,
}: CreateShipmentDialogProps) {
  const { carriers, failed } = useCarriers();
  const [d, setD] = useState<CreateDraft>(EMPTY_CREATE);
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const errors = createErrors(d);
  const show = (k: keyof CreateDraft) => (attempted ? errors[k] : undefined);

  const submit = async () => {
    setAttempted(true);
    setError(null);
    if (Object.keys(errors).length) return focusFirstInvalid(form.current);
    setBusy(true);
    const tracking = d.trackingNumber.trim();
    const res = await createShipment(orderId, {
      method: d.method as (typeof SHIPMENT_METHODS)[number],
      ...(d.carrier === OTHER_CARRIER ? { carrier: d.otherName.trim() } : { carrierId: d.carrier }),
      pickupDate: d.pickupDate,
      ...(tracking ? { trackingNumber: tracking } : {}),
      ...(d.eta ? { eta: d.eta } : {}),
    });
    setBusy(false);
    if (!res.ok) return setError(createFailureText(res));
    onOpenChange(false);
    onCreated(res.data);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title={`Create shipment for ${orderId}`}
      initialFocus={() => firstField(form.current)}
      description={
        <>
          {buyerName ? `For ${buyerName}. ` : ""}The shipment starts at Ready. Mark it shipped when
          the carrier picks it up.
        </>
      }
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Go Back
          </Button>
          <Button
            variant="primary"
            loading={busy}
            onClick={() => void submit()}
            data-testid="create-shipment-submit"
          >
            Create Shipment
          </Button>
        </>
      }
    >
      <form
        ref={form}
        noValidate
        className="flex flex-col gap-4"
        data-testid="create-shipment-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <FormField label="Shipping method" required error={show("method")}>
          <Select
            value={d.method}
            onValueChange={(v) => setD({ ...d, method: v })}
            options={SHIPMENT_METHODS.map((m) => ({ value: m, label: SHIPMENT_METHOD_LABELS[m] }))}
            placeholder="Choose a method"
            disabled={busy}
            {...(show("method") ? { invalid: true } : {})}
          />
        </FormField>
        <CarrierFields
          carriers={carriers}
          failed={failed}
          method={d.method}
          value={d.carrier}
          otherName={d.otherName}
          onChange={(c) => setD({ ...d, carrier: c.value, otherName: c.otherName })}
          error={show("carrier")}
          otherError={show("otherName")}
          disabled={busy}
        />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FormField label="Pickup date" required error={show("pickupDate")}>
            <DatePicker
              value={d.pickupDate}
              onValueChange={(v) => setD({ ...d, pickupDate: v })}
              disabled={busy}
              {...(show("pickupDate") ? { invalid: true } : {})}
            />
          </FormField>
          <FormField label="Estimated arrival" optional error={show("eta")}>
            <DatePicker
              value={d.eta}
              onValueChange={(v) => setD({ ...d, eta: v })}
              {...(d.pickupDate ? { min: d.pickupDate } : {})}
              disabled={busy}
              {...(show("eta") ? { invalid: true } : {})}
            />
          </FormField>
        </div>
        <FormField
          label="Tracking number"
          optional
          hint="You can add it later. Shipped orders without one show Missing Tracking."
          error={show("trackingNumber")}
        >
          <Input
            value={d.trackingNumber}
            maxLength={64}
            onChange={(e) => setD({ ...d, trackingNumber: e.target.value })}
            disabled={busy}
            {...(show("trackingNumber") ? { "aria-invalid": true } : {})}
          />
        </FormField>
        {error ? (
          <p role="alert" className="t-body text-error-strong" data-testid="create-shipment-error">
            {error}
          </p>
        ) : null}
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </Dialog>
  );
}

function createFailureText(f: ApiFailure): string {
  if (f.status === 409 && f.reason === "shipment_exists")
    return "This order already has a shipment. Close this dialog and open it from the list.";
  if (f.status === 409)
    return "This order is no longer Ready for Shipment. Close this dialog to see its current status.";
  return describeFailure(f, "create the shipment");
}

/* ---------------------------------------------------------------- Mark shipped */
/**
 * "Mark shipped" (05 §11, CTO D4): records the Picked Up event (SSHP-05), which moves the order to Shipped. No document
 * is required (B-32); a Bill of Lading can be attached in the same step (SSHP-07, PDF up to 20 MB, BR-FILE-02).
 */
export function MarkShippedDialog(props: MarkShippedDialogProps) {
  return <MarkShippedBody key={useOpenSession(props.open)} {...props} />;
}

interface MarkShippedDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  shipmentId: string;
  orderId: string;
  /** The latest event's time: the new event can't be earlier (SSHP-05 422). */
  latestEventAt?: string | null;
  workspaceKey: string | null;
  onShipped: (r: ShipmentEventResult, documentNote: string | null) => void;
}

function MarkShippedBody({
  open,
  onOpenChange,
  shipmentId,
  orderId,
  latestEventAt,
  workspaceKey,
  onShipped,
}: MarkShippedDialogProps) {
  // The clock is read once per opening (the defaults) and again on submit; render stays pure.
  const [now, setNow] = useState(() => Date.now());
  const [date, setDate] = useState(() => utcToday(now));
  const [time, setTime] = useState(() => utcTime(now));
  const [location, setLocation] = useState("");
  const [note, setNote] = useState("");
  const [uploadId, setUploadId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);

  const check = (at: number) =>
    validateShipmentEvent(
      { status: MARK_SHIPPED_STATUS, date, time, location, note },
      { now: at, latestAt: latestMinute(latestEventAt) },
    );
  const errors = check(now);
  const show = (k: keyof typeof errors) => (attempted ? errors[k] : undefined);

  const submit = async () => {
    const at = Date.now();
    setNow(at);
    setAttempted(true);
    setError(null);
    if (Object.keys(check(at)).length) return focusFirstInvalid(form.current);
    if (uploading) return setError("Wait for the Bill of Lading upload to finish.");
    setBusy(true);
    const res = await addShipmentEvent(shipmentId, {
      status: MARK_SHIPPED_STATUS,
      occurredAt: eventOccurredAt(date, time, latestEventAt, at),
      ...(location.trim() ? { location: location.trim() } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
    });
    if (!res.ok) {
      setBusy(false);
      return setError(
        res.status === 409
          ? "This shipment's status changed meanwhile. Close this dialog to see the latest."
          : describeFailure(res, "mark the shipment shipped"),
      );
    }
    let documentNote: string | null = null;
    if (uploadId) {
      const doc = await addShipmentDocument(shipmentId, { uploadId, kind: "bl" });
      if (!doc.ok)
        documentNote = `The Bill of Lading wasn't attached (${describeFailure(doc, "attach it")}) Add it from the shipment's documents.`;
    }
    setBusy(false);
    onOpenChange(false);
    onShipped(res.data, documentNote);
  };

  const onItems = (items: readonly UploadItem[]) => {
    const ok = items.find((i) => i.status === "done" && i.result?.id);
    setUploadId(ok?.result?.id ?? null);
    setUploading(items.some((i) => i.status === "uploading"));
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title={`Mark ${shipmentId} shipped?`}
      initialFocus={() => firstField(form.current)}
      description={`Records Picked Up and moves order ${orderId} to Shipped. The buyer can follow the shipment from now on.`}
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Go Back
          </Button>
          <Button
            variant="primary"
            loading={busy}
            onClick={() => void submit()}
            data-testid="mark-shipped-submit"
          >
            Mark Shipped
          </Button>
        </>
      }
    >
      <form
        ref={form}
        noValidate
        className="flex flex-col gap-4"
        data-testid="mark-shipped-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FormField label="Pickup date" required error={show("date")}>
            <DatePicker
              value={date}
              onValueChange={setDate}
              max={utcToday(now)}
              disabled={busy}
              {...(show("date") ? { invalid: true } : {})}
            />
          </FormField>
          <FormField
            label="Time (UTC)"
            required
            hint="Enter the time in UTC, not your local time."
            error={show("time")}
          >
            <Input
              type="time"
              value={time}
              onChange={(e) => setTime(e.target.value)}
              disabled={busy}
              {...(show("time") ? { "aria-invalid": true } : {})}
            />
          </FormField>
        </div>
        <FormField
          label="Location"
          optional
          hint="e.g. Factory gate, Narayanganj."
          error={show("location")}
        >
          <Input
            value={location}
            maxLength={200}
            onChange={(e) => setLocation(e.target.value)}
            disabled={busy}
          />
        </FormField>
        <FormField label="Note" optional error={show("note")}>
          <Textarea
            value={note}
            rows={2}
            maxLength={1000}
            onChange={(e) => setNote(e.target.value)}
            disabled={busy}
          />
        </FormField>
        <div className="flex flex-col gap-1.5">
          <p className="t-body-strong text-ink">
            Bill of Lading <span className="t-small font-normal text-ink-muted">(optional)</span>
          </p>
          <p className="t-small text-ink-muted">
            Not required to mark shipped. You can also add shipping documents later.
          </p>
          <FileUpload
            label="Bill of Lading"
            rules={[DOCUMENT_RULE]}
            multiple={false}
            maxFiles={1}
            onUpload={async (file, ctx) => ({
              id: await uploadFile(file, "shipment_document", ctx, workspaceKey),
            })}
            onItemsChange={onItems}
            disabled={busy}
          />
        </div>
        {error ? (
          <p role="alert" className="t-body text-error-strong" data-testid="mark-shipped-error">
            {error}
          </p>
        ) : null}
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </Dialog>
  );
}

/* ----------------------------------------------------------------- Mark ready */
/** SORD-09 "Mark ready for shipment": Processing → Ready for Shipment; no shipment is created (CTO D4). */
export function MarkReadyDialog({
  open,
  onOpenChange,
  orderId,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orderId: string;
  onDone: () => void;
}) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Mark ${orderId} ready for shipment?`}
      description="The order moves to Ready for Shipment. Create its shipment next, with the method, carrier and pickup date."
      confirmLabel="Mark Ready"
      onConfirm={async () => {
        const r = await markOrderReady(orderId);
        if (!r.ok)
          throw new Error(
            r.status === 409
              ? "This order is no longer in Processing. Close this dialog to see its current status."
              : describeFailure(r, "mark the order ready"),
          );
        onDone();
      }}
    />
  );
}

/* ---------------------------------------------------------------- Report delay */
/** SSHP-06 "Report delay" (BR-SHP-02/03): reason, new ETA, note (required for Other). Buyer and Operations are told. */
export function ReportDelayDialog(props: ReportDelayDialogProps) {
  return <ReportDelayBody key={useOpenSession(props.open)} {...props} />;
}

interface ReportDelayDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  shipmentId: string;
  onReported: (s: Shipment) => void;
}

function ReportDelayBody({ open, onOpenChange, shipmentId, onReported }: ReportDelayDialogProps) {
  const [now, setNow] = useState(() => Date.now());
  const [d, setD] = useState<ShipmentDelayDraft>(EMPTY_SHIPMENT_DELAY);
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const errors = validateShipmentDelay(d, { now });

  const submit = async () => {
    const at = Date.now();
    setNow(at);
    setAttempted(true);
    setError(null);
    if (Object.keys(validateShipmentDelay(d, { now: at })).length)
      return focusFirstInvalid(form.current);
    setBusy(true);
    const note = d.note.trim();
    const res = await reportShipmentDelay(shipmentId, {
      reason: d.reason,
      newEta: d.newEta,
      ...(note ? { note } : {}),
    });
    setBusy(false);
    if (!res.ok)
      return setError(
        res.status === 409
          ? "This shipment is already delivered, so a delay can't be reported."
          : describeFailure(res, "report the delay"),
      );
    onOpenChange(false);
    onReported(res.data);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title={`Report a delay on ${shipmentId}`}
      initialFocus={() => firstField(form.current)}
      description="The buyer and Tenzen operations are told the reason and the new arrival date."
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Go Back
          </Button>
          <Button
            variant="primary"
            loading={busy}
            onClick={() => void submit()}
            data-testid="report-delay-submit"
          >
            Report Delay
          </Button>
        </>
      }
    >
      <form
        ref={form}
        noValidate
        className="flex flex-col gap-4"
        data-testid="report-delay-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <ShipmentDelayFields
          value={d}
          onChange={setD}
          errors={errors}
          showAllErrors={attempted}
          minDate={utcToday(now)}
          disabled={busy}
        />
        {error ? (
          <p role="alert" className="t-body text-error-strong" data-testid="report-delay-error">
            {error}
          </p>
        ) : null}
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </Dialog>
  );
}

/** A labelled fact for the detail cards (dt / dd). */
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="t-small text-ink-muted">{label}</dt>
      <dd className="t-body m-0 text-ink [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}
