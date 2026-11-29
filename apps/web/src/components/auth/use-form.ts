"use client";
import { useId, useState, type FocusEvent } from "react";

export type Validator<V> = (value: string, values: V) => string | null;

/**
 * Small form state for the auth screens (spec 02 §8, DESIGN_SYSTEM "Forms"): errors appear on blur, are re-checked
 * live once a field has been touched (cleared as soon as it is fixed), and all show on submit, where focus moves to
 * the first invalid control. Server-side field issues can be merged in with `setServerErrors`.
 */
export function useForm<K extends string>(
  initial: Record<K, string>,
  validators: Partial<Record<K, Validator<Record<K, string>>>>,
) {
  const [values, setValues] = useState<Record<K, string>>(initial);
  const [touched, setTouched] = useState<Partial<Record<K, boolean>>>({});
  const [server, setServer] = useState<Partial<Record<K, string>>>({});
  const [submitted, setSubmitted] = useState(false);
  const formId = useId();

  const [initialValues] = useState(initial);
  const check = (k: K, all: Record<K, string>): string | null =>
    validators[k]?.(all[k], all) ?? null;

  const set = (k: K, v: string) => {
    setValues((prev) => ({ ...prev, [k]: v }));
    setServer((prev) => {
      if (!prev[k]) return prev;
      const next = { ...prev };
      delete next[k];
      return next;
    });
  };

  const error = (k: K): string | undefined => {
    if (server[k]) return server[k];
    if (!touched[k] && !submitted) return undefined;
    return check(k, values) ?? undefined;
  };

  const blur = (k: K) => setTouched((prev) => (prev[k] ? prev : { ...prev, [k]: true }));

  /** Props for an Input inside a FormField. */
  const input = (k: K) => ({
    name: k,
    value: values[k],
    onChange: (e: { target: { value: string } }) => set(k, e.target.value),
    onBlur: (_e: FocusEvent<HTMLElement>) => blur(k),
  });

  const focusFirstInvalid = () => {
    // After React commits the error state.
    requestAnimationFrame(() => {
      document
        .getElementById(formId)
        ?.querySelector<HTMLElement>('[aria-invalid="true"]')
        ?.focus();
    });
  };

  /** Validates the given fields (default: all with a validator). True when they are all valid. */
  const validate = (keys?: readonly K[]): boolean => {
    const list = keys ?? (Object.keys(validators) as K[]);
    setTouched((prev) => {
      const next = { ...prev };
      for (const k of list) next[k] = true;
      return next;
    });
    const ok = list.every((k) => !check(k, values));
    if (!ok) focusFirstInvalid();
    return ok;
  };

  const submitAttempt = () => {
    setSubmitted(true);
    return validate();
  };

  const setServerErrors = (errs: Partial<Record<string, string>>) => {
    const own: Partial<Record<K, string>> = {};
    for (const [k, v] of Object.entries(errs)) if (k in initialValues && v) own[k as K] = v;
    setServer(own);
    if (Object.keys(own).length > 0) focusFirstInvalid();
    return Object.keys(own).length;
  };

  return {
    values,
    set,
    error,
    blur,
    input,
    validate,
    submitAttempt,
    setServerErrors,
    /** Spread on the <form> (focus management finds the first invalid control inside it). */
    formProps: { id: formId },
    dirty: (Object.keys(initialValues) as K[]).some((k) => values[k] !== initialValues[k]),
  };
}
