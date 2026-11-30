"use client";
import { InlineAlert } from "@tenzen/ui";

export interface ErrorSummaryItem {
  key: string;
  /** The field's visible label, so the list reads like the form. */
  label: string;
  /** Moves focus to the field. */
  focus: () => void;
}

/**
 * Spec 10 §1 "error summary at the top on submit": one alert listing every field that still needs attention, each a
 * control that moves focus to the field. Field-level messages stay next to the fields (linked with
 * aria-describedby); the summary only names the fields so the same sentence is not repeated. Renders nothing when
 * there is nothing to fix, so it disappears as soon as the last field is corrected.
 */
export function ErrorSummary({ items }: { items: readonly ErrorSummaryItem[] }) {
  if (items.length === 0) return null;
  return (
    <div data-testid="error-summary">
      <InlineAlert
        tone="error"
        title={
          items.length === 1 ? "Check this field to continue:" : "Check these fields to continue:"
        }
      >
        <ul className="mt-1 flex flex-col gap-1">
          {items.map((it) => (
            <li key={it.key}>
              <button
                type="button"
                onClick={it.focus}
                data-testid="error-summary-item"
                data-field={it.key}
                className="t-body min-h-6 rounded-sm text-left text-ink underline underline-offset-2 hover:text-brand-orange-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent max-md:min-h-11"
              >
                {it.label}
              </button>
            </li>
          ))}
        </ul>
      </InlineAlert>
    </div>
  );
}
