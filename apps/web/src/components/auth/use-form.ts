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
  /** Fields the last failed submit/step check covered (the error summary lists those still invalid). */
  const [summaryKeys, setSummaryKeys] = useState<readonly K[]>([]);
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
    // After React commits the error state. The frame can arrive late (a busy main thread), so only move focus if
    // the person hasn't moved it themselves in the meantime: stealing focus from the field they are now typing in
    // sends the rest of their keystrokes into the invalid field instead (seen on WF-036: a new Trade License
    // number landed at the end of the ERC number, and Save then sent the old Trade License number).
    const from = typeof document === "undefined" ? null : document.activeElement;
    requestAnimationFrame(() => {
      const now = document.activeElement;
      if (now !== from && now !== null && now !== document.body) return;
      document.getElementById(formId)?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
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
    setSummaryKeys(ok ? [] : list);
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
    if (Object.keys(own).length > 0) {
      setSummaryKeys(Object.keys(initialValues).filter((k) => own[k as K]) as K[]);
      focusFirstInvalid();
    }
    return Object.keys(own).length;
  };

  /**
   * Moves focus to a field's control. Works for every FormField control (Input, Select, Combobox): starts from
   * the element carrying the field's `name` and focuses the control its FormField label points at.
   */
  const focusField = (k: K) => {
    const root = document.getElementById(formId);
    if (!root) return;
    const named = root.querySelector<HTMLElement>(`[name="${CSS.escape(k)}"]`);
    for (let n: HTMLElement | null = named; n && n !== root; n = n.parentElement) {
      const label = n.querySelector<HTMLLabelElement>("label[for]");
      const target = label ? document.getElementById(label.htmlFor) : null;
      if (target) {
        target.focus();
        return;
      }
    }
    named?.focus();
  };

  /**
   * Spec 10 §1 error summary: after a failed submit (or step check), the fields that are still invalid, in form
   * order, with their visible label. Empty once everything is fixed.
   */
  const summary = (labels: Record<K, string>): { key: K; label: string; focus: () => void }[] =>
    (Object.keys(initialValues) as K[])
      .filter((k) => summaryKeys.includes(k) && error(k))
      .map((k) => ({ key: k, label: labels[k], focus: () => focusField(k) }));

  return {
    values,
    set,
    error,
    blur,
    input,
    validate,
    submitAttempt,
    setServerErrors,
    summary,
    focusField,
    /** Spread on the <form> (focus management finds the first invalid control inside it). */
    formProps: { id: formId },
    dirty: (Object.keys(initialValues) as K[]).some((k) => values[k] !== initialValues[k]),
  };
}
