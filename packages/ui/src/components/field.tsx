"use client";
import { createContext, useContext, useId, type ReactNode } from "react";
import { cn } from "../cn";

interface FieldCtx {
  id: string;
  describedBy: string | undefined;
  invalid: boolean;
  required: boolean;
  labelId: string;
}
const FieldContext = createContext<FieldCtx | null>(null);

/**
 * Field errors are live (`role="alert"`) by default, so a blur error is announced. While a form shows its own error
 * summary (which is the one alert), wrap the fields in `<QuietFieldErrors quiet>` so the summary is not followed by one
 * alert per field (M3 accessibility A11Y-08). The errors stay linked to their controls with aria-describedby.
 */
const QuietErrorsContext = createContext(false);
export function QuietFieldErrors({ quiet, children }: { quiet: boolean; children: ReactNode }) {
  return <QuietErrorsContext.Provider value={quiet}>{children}</QuietErrorsContext.Provider>;
}
/** `role="alert"` for a field error unless a surrounding error summary already announces it. */
export function useFieldErrorRole(): "alert" | undefined {
  return useContext(QuietErrorsContext) ? undefined : "alert";
}

/** Props that form controls inherit when rendered inside a FormField. */
export function useFieldProps(own: {
  id?: string | undefined;
  "aria-describedby"?: string | undefined;
  invalid?: boolean | undefined;
  required?: boolean | undefined;
}) {
  const ctx = useContext(FieldContext);
  const describedBy =
    [own["aria-describedby"], ctx?.describedBy].filter(Boolean).join(" ") || undefined;
  return {
    id: own.id ?? ctx?.id,
    "aria-describedby": describedBy,
    "aria-invalid": (own.invalid ?? ctx?.invalid) ? (true as const) : undefined,
    required: own.required ?? ctx?.required,
    invalid: own.invalid ?? ctx?.invalid ?? false,
    labelId: ctx?.labelId,
  };
}

export interface FormFieldProps {
  label: ReactNode;
  /** Marks the label with * and sets `required` on the control. */
  required?: boolean;
  /** Shows "(optional)" after the label (spec 02: optional fields are marked, not required ones only). */
  optional?: boolean;
  hint?: ReactNode;
  /** Error message. Linked to the control with aria-describedby and announced when it appears. */
  error?: ReactNode;
  children: ReactNode;
  className?: string;
}

/** Label + control + hint + error (spec 02 §8: visible label always, helper below, errors on blur). */
export function FormField({
  label,
  required,
  optional,
  hint,
  error,
  children,
  className,
}: FormFieldProps) {
  const uid = useId();
  const id = `${uid}-control`;
  const hintId = hint ? `${uid}-hint` : undefined;
  const errorId = error ? `${uid}-error` : undefined;
  const errorRole = useFieldErrorRole();
  const describedBy = [errorId, hintId].filter(Boolean).join(" ") || undefined;
  return (
    <FieldContext.Provider
      value={{
        id,
        describedBy,
        invalid: Boolean(error),
        required: Boolean(required),
        labelId: `${uid}-label`,
      }}
    >
      <div className={cn("flex flex-col gap-1.5", className)}>
        <label id={`${uid}-label`} htmlFor={id} className="t-body-strong text-ink">
          {label}
          {required ? (
            <span aria-hidden="true" className="text-error-strong">
              {" "}
              *
            </span>
          ) : null}
          {optional && !required ? (
            <span className="ml-1 font-normal text-ink-muted">(optional)</span>
          ) : null}
        </label>
        {children}
        {hint ? (
          <p id={hintId} className="t-small text-ink-muted">
            {hint}
          </p>
        ) : null}
        {error ? (
          <p
            id={errorId}
            role={errorRole}
            className="t-small flex items-start gap-1 text-error-strong"
          >
            {error}
          </p>
        ) : null}
      </div>
    </FieldContext.Provider>
  );
}
