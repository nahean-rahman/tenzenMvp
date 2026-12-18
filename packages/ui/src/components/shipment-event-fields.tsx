"use client";
import { ArrowRight } from "lucide-react";
import { useState } from "react";
import { cn } from "../cn";
import {
  SHIPMENT_DELAY_REASON_LABELS,
  shipmentStatusLabel,
  type ShipmentDelayDraft,
  type ShipmentDelayErrors,
  type ShipmentEventDraft,
  type ShipmentEventErrors,
} from "../lib/orders";
import { getStatus } from "../status";
import { DatePicker } from "./date-picker";
import { FormField } from "./field";
import { Input, Textarea } from "./inputs";
import { Select } from "./select";

export const EMPTY_SHIPMENT_EVENT: ShipmentEventDraft = {
  status: "",
  date: "",
  time: "",
  location: "",
  note: "",
};
export const EMPTY_SHIPMENT_DELAY: ShipmentDelayDraft = { reason: "", newEta: "", note: "" };

export interface ShipmentEventFieldsProps {
  value: ShipmentEventDraft;
  onChange: (next: ShipmentEventDraft) => void;
  /** The statuses the caller may move to from the current one (shipmentMachine, D2). */
  statusOptions: readonly string[];
  /** From `validateShipmentEvent`. Each shows after its field is left, or all after a submit attempt. */
  errors?: ShipmentEventErrors;
  /** Show every error (set after the first submit attempt). */
  showAllErrors?: boolean;
  /**
   * The order status the chosen event would lead to (BR-ORD-13, D4 stepping), e.g. In Transit → "In Transit". Null
   * or undefined when the order would not move.
   */
  resultingOrderStatus?: (shipmentStatus: string) => string | null | undefined;
  /** `YYYY-MM-DD` upper bound for the date picker (today). */
  maxDate?: string;
  disabled?: boolean;
  className?: string;
}

/**
 * Fields for recording a shipment event (WF-052 "Add event", SSHP-05; Ops WF-098): status, date and time (UTC), location
 * and note. Shows the resulting order status as text before saving. Errors appear on blur and clear when fixed; the
 * screen owns submit, focus of the first invalid field and the unsaved-changes guard.
 */
export function ShipmentEventFields({
  value,
  onChange,
  statusOptions,
  errors = {},
  showAllErrors,
  resultingOrderStatus,
  maxDate,
  disabled,
  className,
}: ShipmentEventFieldsProps) {
  const [touched, setTouched] = useState<Partial<Record<keyof ShipmentEventDraft, boolean>>>({});
  const err = (k: keyof ShipmentEventDraft) =>
    showAllErrors || touched[k] ? errors[k] : undefined;
  const set = (k: keyof ShipmentEventDraft, v: string) => onChange({ ...value, [k]: v });
  const blur = (k: keyof ShipmentEventDraft) => () => setTouched((t) => ({ ...t, [k]: true }));
  const next = value.status ? resultingOrderStatus?.(value.status) : null;
  return (
    <div className={cn("@container flex flex-col gap-4", className)}>
      <FormField label="New status" required error={err("status")}>
        <Select
          value={value.status}
          onValueChange={(v) => {
            set("status", v);
            setTouched((t) => ({ ...t, status: true }));
          }}
          options={statusOptions.map((s) => ({ value: s, label: shipmentStatusLabel(s) }))}
          placeholder="Choose a status"
          {...(disabled ? { disabled } : {})}
        />
      </FormField>
      <p
        className="t-small flex items-center gap-1.5 text-ink-muted"
        aria-live="polite"
        data-testid="resulting-order-status"
      >
        {value.status ? (
          next ? (
            <>
              <ArrowRight aria-hidden="true" size={14} />
              <span>
                The order moves to{" "}
                <strong className="font-semibold text-ink">{getStatus("order", next).label}</strong>
                .
              </span>
            </>
          ) : (
            <span>The order status does not change.</span>
          )
        ) : null}
      </p>
      <div className="grid grid-cols-1 gap-4 @md:grid-cols-2">
        <FormField label="Date" required error={err("date")}>
          <DatePicker
            value={value.date}
            onValueChange={(v) => set("date", v)}
            onBlur={blur("date")}
            {...(maxDate ? { max: maxDate } : {})}
            {...(disabled ? { disabled } : {})}
          />
        </FormField>
        <FormField
          label="Time (UTC)"
          required
          hint="Enter the time in UTC, not your local time."
          error={err("time")}
        >
          <Input
            type="time"
            value={value.time}
            onChange={(e) => set("time", e.target.value)}
            onBlur={blur("time")}
            {...(disabled ? { disabled } : {})}
          />
        </FormField>
      </div>
      <FormField
        label="Location"
        optional
        hint="Port, city or facility, e.g. Chattogram port."
        error={err("location")}
      >
        <Input
          value={value.location}
          maxLength={200}
          onChange={(e) => set("location", e.target.value)}
          onBlur={blur("location")}
          {...(disabled ? { disabled } : {})}
        />
      </FormField>
      <FormField label="Note" optional error={err("note")}>
        <Textarea
          value={value.note}
          rows={3}
          maxLength={1000}
          showCount
          onChange={(e) => set("note", e.target.value)}
          onBlur={blur("note")}
          {...(disabled ? { disabled } : {})}
        />
      </FormField>
    </div>
  );
}

export interface ShipmentDelayFieldsProps {
  value: ShipmentDelayDraft;
  onChange: (next: ShipmentDelayDraft) => void;
  /** From `validateShipmentDelay`. */
  errors?: ShipmentDelayErrors;
  showAllErrors?: boolean;
  /** `YYYY-MM-DD` lower bound for the new ETA (today, UTC). */
  minDate?: string;
  disabled?: boolean;
  className?: string;
}

/** "Report delay" fields (SSHP-06, BR-SHP-03): reason from the fixed list, new ETA, note (required for Other). */
export function ShipmentDelayFields({
  value,
  onChange,
  errors = {},
  showAllErrors,
  minDate,
  disabled,
  className,
}: ShipmentDelayFieldsProps) {
  const [touched, setTouched] = useState<Partial<Record<keyof ShipmentDelayDraft, boolean>>>({});
  const err = (k: keyof ShipmentDelayDraft) =>
    showAllErrors || touched[k] ? errors[k] : undefined;
  const set = (k: keyof ShipmentDelayDraft, v: string) => onChange({ ...value, [k]: v });
  return (
    <div className={cn("flex flex-col gap-4", className)}>
      <FormField label="Reason" required error={err("reason")}>
        <Select
          value={value.reason}
          onValueChange={(v) => {
            set("reason", v);
            setTouched((t) => ({ ...t, reason: true }));
          }}
          options={Object.entries(SHIPMENT_DELAY_REASON_LABELS).map(([v, l]) => ({
            value: v,
            label: l,
          }))}
          placeholder="Choose a reason"
          {...(disabled ? { disabled } : {})}
        />
      </FormField>
      <FormField label="New estimated arrival" required error={err("newEta")}>
        <DatePicker
          value={value.newEta}
          onValueChange={(v) => set("newEta", v)}
          onBlur={() => setTouched((t) => ({ ...t, newEta: true }))}
          {...(minDate ? { min: minDate } : {})}
          {...(disabled ? { disabled } : {})}
        />
      </FormField>
      <FormField
        label="Note"
        required={value.reason === "other"}
        optional={value.reason !== "other"}
        hint="The buyer and Tenzen operations see this note."
        error={err("note")}
      >
        <Textarea
          value={value.note}
          rows={3}
          maxLength={1000}
          showCount
          onChange={(e) => set("note", e.target.value)}
          onBlur={() => setTouched((t) => ({ ...t, note: true }))}
          {...(disabled ? { disabled } : {})}
        />
      </FormField>
    </div>
  );
}
