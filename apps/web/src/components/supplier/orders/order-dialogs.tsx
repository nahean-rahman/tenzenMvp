"use client";
// WF-050 dialogs: Create shipment (SSHP-02, 05 §10: method, carrier, pickup date; D-02 manual, no AWB) and Request
// changes (SORD-05: an order message while FF_ORDER_CHANGE_REQUESTS is off, B-10). Both keep the dialog open with the
// error on failure, validate on blur and on submit, and move focus to the first invalid field. The page remounts each
// dialog (`key`) every time it opens, so a new opening starts empty.
import { useEffect, useRef, useState } from "react";
import { SHIPMENT_METHODS, type ShipmentMethod } from "@tenzen/shared";
import {
  Button,
  Combobox,
  DatePicker,
  Dialog,
  FormField,
  InlineAlert,
  Input,
  SHIPMENT_METHOD_LABELS,
  Select,
  Textarea,
} from "@tenzen/ui";
import {
  createShipment,
  listCarriers,
  requestChanges,
  type Carrier,
  type ShipmentSummary,
} from "./api";
import { describeOrderFailure } from "./labels";
import { firstField } from "@/lib/first-field";

const methodOptions = SHIPMENT_METHODS.map((m) => ({ value: m, label: SHIPMENT_METHOD_LABELS[m] }));

export function CreateShipmentDialog({
  open,
  onOpenChange,
  orderId,
  onCreated,
  onConflict,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orderId: string;
  onCreated: (shipment: ShipmentSummary) => void;
  /** 409: the order changed or already has a shipment; the page reloads it. */
  onConflict: () => void;
}) {
  const [method, setMethod] = useState<ShipmentMethod | "">("");
  const [carrierId, setCarrierId] = useState<string | null>(null);
  const [carrierText, setCarrierText] = useState("");
  const [pickup, setPickup] = useState("");
  const [carriers, setCarriers] = useState<Carrier[] | null>(null);
  const [carrierLoadFailed, setCarrierLoadFailed] = useState(false);
  const [errors, setErrors] = useState<{ method?: string; carrier?: string; pickup?: string }>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const idem = useRef<{ fp: string; key: string } | null>(null);
  const methodRef = useRef<HTMLDivElement>(null);
  const carrierRef = useRef<HTMLDivElement>(null);
  const pickupRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  // CARR-01 for the chosen method (the carrier list is configuration, D-02: unknown carriers are free text).
  useEffect(() => {
    if (!open) return;
    let live = true;
    void listCarriers(method || null).then((r) => {
      if (!live) return;
      setCarrierLoadFailed(!r.ok);
      setCarriers(r.ok ? r.data.items : []);
    });
    return () => {
      live = false;
    };
  }, [open, method]);

  const validate = () => {
    const e: typeof errors = {};
    if (!method) e.method = "Choose how the goods travel.";
    if (!carrierId && !carrierText.trim())
      e.carrier = "Choose a carrier from the list or type the carrier's name.";
    if (!pickup) e.pickup = "Enter the pickup date.";
    return e;
  };

  const submit = async () => {
    const e = validate();
    setErrors(e);
    if (e.method) return methodRef.current?.querySelector<HTMLElement>("button")?.focus();
    if (e.carrier) return carrierRef.current?.querySelector<HTMLElement>("input")?.focus();
    if (e.pickup) return pickupRef.current?.focus();
    const body = {
      method: method as ShipmentMethod,
      pickupDate: pickup,
      ...(carrierId ? { carrierId } : { carrier: carrierText.trim() }),
    };
    const fp = JSON.stringify(body);
    if (idem.current?.fp !== fp) idem.current = { fp, key: crypto.randomUUID() };
    setBusy(true);
    setFailure(null);
    const r = await createShipment(orderId, body, idem.current.key);
    setBusy(false);
    if (!r.ok) {
      if (r.status !== 0 && r.status < 500) idem.current = null;
      setFailure(describeOrderFailure(r, "shipment"));
      if (r.status === 409) onConflict();
      return;
    }
    onCreated(r.data);
  };

  const carrierOptions = (carriers ?? []).map((c) => ({ value: c.id, label: c.name }));

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title={`Create shipment for ${orderId}`}
      description="Enter how and when the goods leave. You add the tracking number and events on the shipment page."
      size="md"
      initialFocus={() => firstField(formRef.current)}
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Go Back
          </Button>
          <Button
            variant="primary"
            onClick={() => void submit()}
            loading={busy}
            data-testid="shipment-create-submit"
          >
            Create Shipment
          </Button>
        </>
      }
    >
      <form
        ref={formRef}
        className="flex flex-col gap-4"
        data-testid="shipment-create-form"
        onSubmit={(ev) => {
          ev.preventDefault();
          void submit();
        }}
        noValidate
      >
        {failure ? (
          <div data-testid="shipment-create-error">
            <InlineAlert tone="error" title="We couldn't create the shipment">
              {failure}
            </InlineAlert>
          </div>
        ) : null}
        <div ref={methodRef}>
          <FormField label="Shipping method" required error={errors.method}>
            <Select
              options={methodOptions}
              value={method}
              placeholder="Choose a method"
              onValueChange={(v) => {
                setMethod(v as ShipmentMethod);
                setCarrierId(null);
                setErrors((x) => ({ ...x, method: undefined }));
              }}
              invalid={!!errors.method}
              className="w-full"
            />
          </FormField>
        </div>
        <div ref={carrierRef} className="flex flex-col gap-3">
          <FormField
            label="Carrier"
            required
            hint={
              carrierLoadFailed
                ? "The carrier list isn't available right now. Type the carrier's name below."
                : "Pick a listed carrier to get a tracking link for the buyer, or type its name below."
            }
            error={errors.carrier}
          >
            <Combobox
              options={carrierOptions}
              value={carrierId}
              onValueChange={(v) => {
                setCarrierId(v);
                if (v) setErrors((x) => ({ ...x, carrier: undefined }));
              }}
              placeholder="Search carriers"
              emptyText="No listed carrier matches. Type the name below."
              invalid={!!errors.carrier}
            />
          </FormField>
          <FormField
            label="Carrier not listed"
            hint="Use this when your carrier isn't in the list, for example a local forwarder."
          >
            <Input
              value={carrierText}
              maxLength={120}
              disabled={!!carrierId}
              onChange={(ev) => {
                setCarrierText(ev.target.value);
                if (ev.target.value.trim()) setErrors((x) => ({ ...x, carrier: undefined }));
              }}
              data-testid="shipment-carrier-text"
            />
          </FormField>
        </div>
        <FormField label="Pickup date" required error={errors.pickup}>
          <DatePicker
            ref={pickupRef}
            value={pickup}
            onValueChange={(v) => {
              setPickup(v);
              if (v) setErrors((x) => ({ ...x, pickup: undefined }));
            }}
            onBlur={() => !pickup && setErrors((x) => ({ ...x, pickup: "Enter the pickup date." }))}
            invalid={!!errors.pickup}
            data-testid="shipment-pickup"
          />
        </FormField>
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </Dialog>
  );
}

export function RequestChangesDialog({
  open,
  onOpenChange,
  orderId,
  buyerName,
  onSent,
  onConflict,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orderId: string;
  buyerName: string;
  onSent: () => void;
  onConflict: () => void;
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);

  const check = (v: string) =>
    v.trim().length < 3 ? "Describe the change you need in at least 3 characters." : null;

  const submit = async () => {
    const e = check(text);
    setError(e);
    if (e) return area.current?.focus();
    setBusy(true);
    setFailure(null);
    const r = await requestChanges(orderId, text.trim());
    setBusy(false);
    if (!r.ok) {
      setFailure(describeOrderFailure(r, "changes"));
      if (r.status === 409) onConflict();
      return;
    }
    onSent();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title={`Request changes to ${orderId}`}
      description={`Your request goes to ${buyerName} as a message on this order. The order stays as it is until the buyer replies.`}
      size="md"
      initialFocus={() => area.current}
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Go Back
          </Button>
          <Button
            variant="primary"
            onClick={() => void submit()}
            loading={busy}
            data-testid="request-changes-submit"
          >
            Send Request
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {failure ? (
          <InlineAlert tone="error" title="We couldn't send the request">
            {failure}
          </InlineAlert>
        ) : null}
        <FormField label="What needs to change?" required error={error}>
          <Textarea
            ref={area}
            value={text}
            rows={5}
            maxLength={5000}
            onChange={(ev) => {
              setText(ev.target.value);
              if (error && !check(ev.target.value)) setError(null);
            }}
            onBlur={() => text && setError(check(text))}
            data-testid="request-changes-text"
          />
        </FormField>
      </div>
    </Dialog>
  );
}
