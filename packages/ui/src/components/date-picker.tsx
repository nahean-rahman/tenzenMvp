"use client";
import { formatDate } from "@tenzen/shared";
import { forwardRef, type InputHTMLAttributes } from "react";
import { cn } from "../cn";
import { useFieldProps } from "./field";
import { controlBase, controlBorder } from "./ui-classes";

export interface DatePickerProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "type" | "value" | "defaultValue" | "onChange" | "min" | "max"
> {
  /** ISO date `YYYY-MM-DD` or "". */
  value?: string;
  defaultValue?: string;
  onValueChange?: (isoDate: string) => void;
  min?: string;
  max?: string;
  invalid?: boolean;
  /** Show the date in the product format (24 Nov 2026) under the control. Default true. */
  showFormatted?: boolean;
}

/**
 * Date picker built on the native date input: keyboard-operable, localised native calendar, native
 * pickers on mobile (spec 10). The value is an ISO date string; the display format is `24 Nov 2026`.
 */
export const DatePicker = forwardRef<HTMLInputElement, DatePickerProps>(function DatePicker(
  { value, defaultValue, onValueChange, invalid, showFormatted = true, className, ...rest },
  ref,
) {
  const f = useFieldProps({
    id: rest.id,
    "aria-describedby": rest["aria-describedby"],
    invalid,
    required: rest.required,
  });
  const shown =
    value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? formatDate(`${value}T00:00:00Z`) : null;
  return (
    <div className="flex flex-col gap-1">
      <div className="relative">
        <input
          ref={ref}
          type="date"
          {...rest}
          {...(value !== undefined ? { value } : { defaultValue })}
          id={f.id}
          aria-describedby={f["aria-describedby"]}
          aria-invalid={f["aria-invalid"]}
          required={f.required}
          onChange={(e) => onValueChange?.(e.target.value)}
          className={cn(controlBase, controlBorder(f.invalid), className)}
        />
      </div>
      {showFormatted && shown ? <p className="t-small text-ink-muted">{shown}</p> : null}
    </div>
  );
});
