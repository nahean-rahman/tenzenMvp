"use client";
import * as CB from "@radix-ui/react-checkbox";
import * as RG from "@radix-ui/react-radio-group";
import * as SW from "@radix-ui/react-switch";
import { Check, Minus } from "lucide-react";
import { useId, type ReactNode } from "react";
import { cn } from "../cn";
import { useFieldProps } from "./field";
import { focusRing } from "./ui-classes";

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
}

/** Checkbox with an attached label (the whole row is the click target, 44px on mobile). Supports indeterminate. */
export function Checkbox({ label, hint, className, id, ...rest }: CheckboxProps) {
  const uid = useId();
  const cid = id ?? `${uid}-cb`;
  return (
    <div className={cn("flex items-start gap-3 max-md:min-h-11", className)}>
      <CB.Root
        id={cid}
        {...rest}
        aria-describedby={hint ? `${cid}-hint` : undefined}
        className={cn(
          "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-sm border border-line-strong bg-surface-raised text-on-brand",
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
        <label htmlFor={cid} className="t-body cursor-pointer text-ink">
          {label}
        </label>
        {hint ? (
          <span id={`${cid}-hint`} className="t-small text-ink-muted">
            {hint}
          </span>
        ) : null}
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
  invalid?: boolean;
}

/** Radio group (roving tabindex, arrow-key selection). */
export function RadioGroup({
  options,
  orientation = "vertical",
  className,
  invalid,
  ...rest
}: RadioGroupProps) {
  const uid = useId();
  const f = useFieldProps({ invalid });
  return (
    <RG.Root
      {...rest}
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
          <div key={o.value} className="flex items-start gap-3 max-md:min-h-11">
            <RG.Item
              id={id}
              value={o.value}
              {...(o.disabled ? { disabled: true } : {})}
              className={cn(
                "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-pill border border-line-strong bg-surface-raised",
                "data-[state=checked]:border-ink disabled:cursor-not-allowed disabled:opacity-50 max-md:mt-1.5",
                focusRing,
              )}
            >
              <RG.Indicator className="size-2.5 rounded-pill bg-ink" />
            </RG.Item>
            <div className="flex flex-col">
              <label htmlFor={id} className="t-body cursor-pointer text-ink">
                {o.label}
              </label>
              {o.hint ? <span className="t-small text-ink-muted">{o.hint}</span> : null}
            </div>
          </div>
        );
      })}
    </RG.Root>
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

/** Toggle switch (role=switch) with a visible label. */
export function Switch({ label, className, id, ...rest }: SwitchProps) {
  const uid = useId();
  const sid = id ?? `${uid}-sw`;
  return (
    <div className={cn("flex items-center gap-3 max-md:min-h-11", className)}>
      <SW.Root
        id={sid}
        {...rest}
        className={cn(
          "relative inline-flex h-6 w-11 shrink-0 items-center rounded-pill border border-transparent bg-line-strong",
          "transition-colors duration-(--duration-fast) data-[state=checked]:bg-ink disabled:cursor-not-allowed disabled:opacity-50",
          focusRing,
        )}
      >
        <SW.Thumb className="block size-5 translate-x-0.5 rounded-pill bg-surface-raised shadow-card transition-transform duration-(--duration-fast) data-[state=checked]:translate-x-[22px]" />
      </SW.Root>
      <label htmlFor={sid} className="t-body cursor-pointer text-ink">
        {label}
      </label>
    </div>
  );
}
