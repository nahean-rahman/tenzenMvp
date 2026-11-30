"use client";
import {
  forwardRef,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
} from "react";
import { cn } from "../cn";
import { useFieldProps } from "./field";
import { controlBase, controlBorder } from "./ui-classes";

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "prefix"> {
  invalid?: boolean;
  /** Non-interactive adornment before the value, e.g. "$" for currency (spec 02: currency input prefix). */
  prefix?: ReactNode;
  suffix?: ReactNode;
}

/** Text input. Inside a FormField it inherits id, aria-describedby, aria-invalid and required. */
export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { invalid, prefix, suffix, className, type = "text", ...rest },
  ref,
) {
  const f = useFieldProps({
    id: rest.id,
    "aria-describedby": rest["aria-describedby"],
    invalid,
    required: rest.required,
  });
  const input = (
    <input
      ref={ref}
      type={type}
      {...rest}
      id={f.id}
      aria-describedby={f["aria-describedby"]}
      aria-invalid={f["aria-invalid"]}
      required={f.required}
      className={cn(
        controlBase,
        controlBorder(f.invalid),
        prefix ? "pl-8" : null,
        suffix ? "pr-10" : null,
        !prefix && !suffix && className,
      )}
    />
  );
  if (!prefix && !suffix) return input;
  return (
    <div className={cn("relative", className)}>
      {prefix ? (
        <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-ink-muted">
          {prefix}
        </span>
      ) : null}
      {input}
      {suffix ? (
        <span className="absolute inset-y-0 right-3 flex items-center text-ink-muted">
          {suffix}
        </span>
      ) : null}
    </div>
  );
});

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean;
  /** Shows "n / max". Needs `maxLength`. */
  showCount?: boolean;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { invalid, showCount, className, onChange, value, defaultValue, rows = 4, ...rest },
  ref,
) {
  const f = useFieldProps({
    id: rest.id,
    "aria-describedby": rest["aria-describedby"],
    invalid,
    required: rest.required,
  });
  const [count, setCount] = useState(String(value ?? defaultValue ?? "").length);
  const length = value !== undefined ? String(value).length : count;
  return (
    <div className="flex flex-col gap-1">
      <textarea
        ref={ref}
        rows={rows}
        {...rest}
        {...(value !== undefined ? { value } : { defaultValue })}
        id={f.id}
        aria-describedby={f["aria-describedby"]}
        aria-invalid={f["aria-invalid"]}
        required={f.required}
        onChange={(e) => {
          setCount(e.target.value.length);
          onChange?.(e);
        }}
        className={cn(controlBase, controlBorder(f.invalid), "resize-y py-2", className)}
      />
      {showCount && rest.maxLength ? (
        <p className="t-small self-end text-ink-muted">
          {length} / {rest.maxLength}
        </p>
      ) : null}
    </div>
  );
});
