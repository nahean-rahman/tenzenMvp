"use client";
import * as CB from "@radix-ui/react-checkbox";
import * as RG from "@radix-ui/react-radio-group";
import * as SW from "@radix-ui/react-switch";
import { Check, Minus } from "lucide-react";
import { useId, type ReactNode, type Ref } from "react";
import { cn } from "../cn";
import { useFieldErrorRole, useFieldProps } from "./field";
import { controlBorderRest, focusRing } from "./ui-classes";

const joinIds = (...ids: (string | undefined | false)[]) =>
  ids.filter(Boolean).join(" ") || undefined;

/** Error line shared by Checkbox and RadioGroup (same look and announcement as FormField errors). */
function ChoiceError({ id, children }: { id: string; children: ReactNode }) {
  const role = useFieldErrorRole();
  return (
    <p id={id} role={role} className="t-small text-error-strong">
      {children}
    </p>
  );
}

export interface CheckboxProps {
  label: ReactNode;
  hint?: ReactNode;
  checked?: boolean | "indeterminate";
  defaultChecked?: boolean;
  onCheckedChange?: (checked: boolean | "indeterminate") => void;
  name?: string;
  value?: string;
  disabled?: boolean;
  required?: boolean;
  id?: string;
  className?: string;
  "aria-label"?: string;
  /** Marks the box invalid (aria-invalid + error border). Implied when `error` is set. */
  invalid?: boolean;
  /** Error message rendered under the label and linked with aria-describedby (A11Y-03). */
  error?: ReactNode;
  /** Extra ids to describe the box (e.g. a form-level error summary entry). */
  "aria-describedby"?: string;
  /** Ref to the checkbox button, e.g. to focus the first invalid control on submit. */
  ref?: Ref<HTMLButtonElement>;
}

/**
 * Checkbox with an attached label (the whole row is the click target, 44px on mobile). Supports indeterminate.
 * Validation: pass `error` (or `invalid` + your own message id via `aria-describedby`); the box gets
 * aria-invalid="true" and aria-describedby pointing at the hint, the error and any extra ids.
 */
/** Stretches a choice's label over its row below md so the full row is a 44 px target (A11Y-04/05). */
const rowHit =
  "max-md:after:absolute max-md:after:inset-0 max-md:after:content-[''] [&_a]:relative [&_a]:z-10";

export function Checkbox({
  label,
  hint,
  className,
  id,
  invalid,
  error,
  "aria-describedby": extraDescribedBy,
  ref,
  ...rest
}: CheckboxProps) {
  const uid = useId();
  const cid = id ?? `${uid}-cb`;
  const isInvalid = Boolean(invalid || error);
  const hintId = hint ? `${cid}-hint` : undefined;
  const errorId = error ? `${cid}-error` : undefined;
  return (
    // A11Y-04: below md the whole 44 px row is the hit area (the label's ::after covers it), not just the 20 px box.
    <div className={cn("relative flex items-start gap-3 max-md:min-h-11", className)}>
      <CB.Root
        id={cid}
        ref={ref}
        {...rest}
        aria-invalid={isInvalid ? true : undefined}
        aria-describedby={joinIds(errorId, hintId, extraDescribedBy)}
        className={cn(
          // Above the label's row overlay (A11Y-04) so the box itself stays the direct hit target.
          "relative z-[1] mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-sm border bg-surface-raised text-on-brand",
          isInvalid ? "border-error" : controlBorderRest,
          "data-[state=checked]:border-ink data-[state=checked]:bg-ink data-[state=indeterminate]:border-ink data-[state=indeterminate]:bg-ink",
          "disabled:cursor-not-allowed disabled:opacity-50 max-md:mt-1.5",
          focusRing,
        )}
      >
        <CB.Indicator>
          {rest.checked === "indeterminate" ? (
            <Minus aria-hidden="true" size={14} strokeWidth={3} />
          ) : (
            <Check aria-hidden="true" size={14} strokeWidth={3} />
          )}
        </CB.Indicator>
      </CB.Root>
      <div className="flex flex-col">
        <label htmlFor={cid} className={cn("t-body cursor-pointer text-ink", rowHit)}>
          {label}
        </label>
        {hint ? (
          <span id={hintId} className="t-small text-ink-muted">
            {hint}
          </span>
        ) : null}
        {error && errorId ? <ChoiceError id={errorId}>{error}</ChoiceError> : null}
      </div>
    </div>
  );
}

export interface RadioOption {
  value: string;
  label: ReactNode;
  hint?: ReactNode;
  disabled?: boolean;
}

export interface RadioGroupProps {
  options: readonly RadioOption[];
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  name?: string;
  /** Accessible group name when there is no FormField label. */
  "aria-label"?: string;
  orientation?: "vertical" | "horizontal";
  required?: boolean;
  className?: string;
  /** Marks the group invalid. Implied when `error` is set or the enclosing FormField has an error. */
  invalid?: boolean;
  /** Error message for a group used without FormField; rendered under the options and linked (A11Y-03). */
  error?: ReactNode;
  /** Extra ids to describe the group. */
  "aria-describedby"?: string;
}

/**
 * Radio group (roving tabindex, arrow-key selection). Inside a FormField it inherits the label, hint, error and
 * invalid state; standalone, pass `aria-label` and (optionally) `error`.
 */
export function RadioGroup({
  options,
  orientation = "vertical",
  className,
  invalid,
  error,
  "aria-describedby": extraDescribedBy,
  ...rest
}: RadioGroupProps) {
  const uid = useId();
  const errorId = error ? `${uid}-error` : undefined;
  const f = useFieldProps({
    invalid: error ? true : invalid,
    "aria-describedby": joinIds(errorId, extraDescribedBy),
    required: rest.required,
  });
  const group = (
    <RG.Root
      {...rest}
      // A11Y-07: a required FormField makes the group required (Radix sets aria-required on the radiogroup).
      required={f.required ?? false}
      aria-labelledby={rest["aria-label"] ? undefined : f.labelId}
      aria-describedby={f["aria-describedby"]}
      aria-invalid={f["aria-invalid"]}
      orientation={orientation}
      className={cn(
        "flex gap-3",
        orientation === "vertical" ? "flex-col" : "flex-row flex-wrap gap-6",
        className,
      )}
    >
      {options.map((o) => {
        const id = `${uid}-${o.value}`;
        return (
          // A11Y-04 (as Checkbox): below md the whole 44 px row is the hit area, not just the 20 px circle.
          <div key={o.value} className="relative flex items-start gap-3 max-md:min-h-11">
            <RG.Item
              id={id}
              value={o.value}
              {...(o.disabled ? { disabled: true } : {})}
              className={cn(
                "relative z-[1] mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-pill border bg-surface-raised",
                f.invalid ? "border-error" : controlBorderRest,
                "data-[state=checked]:border-ink disabled:cursor-not-allowed disabled:opacity-50 max-md:mt-1.5",
                focusRing,
              )}
            >
              <RG.Indicator className="size-2.5 rounded-pill bg-ink" />
            </RG.Item>
            <div className="flex flex-col">
              <label htmlFor={id} className={cn("t-body cursor-pointer text-ink", rowHit)}>
                {o.label}
              </label>
              {o.hint ? <span className="t-small text-ink-muted">{o.hint}</span> : null}
            </div>
          </div>
        );
      })}
    </RG.Root>
  );
  if (!error || !errorId) return group;
  return (
    <div className="flex flex-col gap-1.5">
      {group}
      <ChoiceError id={errorId}>{error}</ChoiceError>
    </div>
  );
}

export interface SwitchProps {
  label: ReactNode;
  checked?: boolean;
  defaultChecked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  name?: string;
  disabled?: boolean;
  id?: string;
  className?: string;
}

/** Toggle switch (role=switch) with a visible label. The off track is `ink-subtle` so it reaches 3:1 (A11Y-01). */
export function Switch({ label, className, id, ...rest }: SwitchProps) {
  const uid = useId();
  const sid = id ?? `${uid}-sw`;
  return (
    // A11Y-05: below md the whole 44 px row toggles the switch.
    <div className={cn("relative flex items-center gap-3 max-md:min-h-11", className)}>
      <SW.Root
        id={sid}
        {...rest}
        className={cn(
          // z-[1]: above the label's row overlay (A11Y-05) so the switch itself stays the direct hit target.
          "relative z-[1] inline-flex h-6 w-11 shrink-0 items-center rounded-pill border border-transparent bg-ink-subtle hover:bg-ink-muted",
          "transition-colors duration-(--duration-fast) data-[state=checked]:bg-ink data-[state=checked]:hover:bg-ink disabled:cursor-not-allowed disabled:opacity-50",
          focusRing,
        )}
      >
        <SW.Thumb className="block size-5 translate-x-0.5 rounded-pill bg-surface-raised shadow-card transition-transform duration-(--duration-fast) data-[state=checked]:translate-x-[22px]" />
      </SW.Root>
      <label htmlFor={sid} className={cn("t-body cursor-pointer text-ink", rowHit)}>
        {label}
      </label>
    </div>
  );
}
