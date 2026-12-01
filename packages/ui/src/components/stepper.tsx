import { Check, Eye, Pencil } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../cn";
import { DefaultLink, type LinkComponent } from "./link";
import { focusRing } from "./ui-classes";

export interface StepperStep {
  id: string;
  label: string;
  description?: string;
}

export interface StepperProps {
  steps: readonly StepperStep[];
  /** 0-based index of the current step. With `previewLabel`, `current === steps.length` means the preview. */
  current: number;
  /**
   * Adds a final "Preview" stage after the numbered steps (CTO D1, spec 04 §9: 4 steps + read-only preview). It has
   * an eye icon instead of a number and is not counted in "Step n of m".
   */
  previewLabel?: string;
  /**
   * Makes completed steps (and only those) buttons that go back to the step, named "Go to step 1: Product".
   * Upcoming steps are never actionable (the form validates step by step).
   */
  onStepSelect?: (index: number) => void;
  /**
   * Below 768 px: `list` (default) stacks every step; `compact` shows "Step 2 of 4 · Quantity & price" with a
   * progress bar, so a 4-step form does not push the fields below the fold at 375 px.
   */
  mobile?: "list" | "compact";
  className?: string;
}

/**
 * Multi-step form progress (spec 02: numbered, orange current, success done). `current` is a 0-based index.
 * Renders an ordered list inside a labelled section (not a <nav>: the steps are not links, A11Y-11); the current step
 * has aria-current="step" and every step has a text status for screen readers.
 */
export function Stepper({
  steps,
  current,
  previewLabel,
  onStepSelect,
  mobile = "list",
  className,
}: StepperProps) {
  const all: (StepperStep & { preview?: boolean })[] = previewLabel
    ? [...steps, { id: "__preview", label: previewLabel, preview: true }]
    : [...steps];
  const compact = mobile === "compact";
  const inPreview = previewLabel !== undefined && current >= steps.length;
  const currentStep = all[Math.min(current, all.length - 1)];
  return (
    <section aria-label="Progress" className={className}>
      {compact && currentStep ? (
        <div className="flex flex-col gap-2 md:hidden" data-testid="stepper-compact">
          <p className="t-body-strong text-ink">
            {inPreview ? currentStep.label : `Step ${current + 1} of ${steps.length}`}
            {!inPreview ? (
              <span className="font-normal text-ink-muted"> · {currentStep.label}</span>
            ) : null}
          </p>
          <span
            aria-hidden="true"
            className="block h-1.5 w-full overflow-hidden rounded-pill bg-line-strong"
          >
            <span
              className="block h-full rounded-pill bg-brand-orange"
              style={{
                width: `${Math.round(((Math.min(current, all.length - 1) + 1) / all.length) * 100)}%`,
              }}
            />
          </span>
        </div>
      ) : null}
      <ol
        className={cn(
          "flex flex-col gap-4 md:flex-row md:gap-0",
          // compact: below md the summary line above replaces the list (for everyone, so no hidden focusable buttons)
          compact && "max-md:hidden",
        )}
      >
        {all.map((step, i) => {
          const done = i < current;
          const active = i === current;
          const selectable = done && onStepSelect !== undefined && !step.preview;
          const marker = (
            <span
              className={cn(
                "t-body-strong flex size-8 shrink-0 items-center justify-center rounded-pill border",
                done && "border-success-strong bg-success-strong text-on-brand",
                active && "border-brand-orange bg-brand-orange text-ink",
                !done && !active && "border-ink-subtle bg-surface-raised text-ink-muted",
              )}
            >
              {done ? (
                <Check aria-hidden="true" size={16} strokeWidth={3} />
              ) : step.preview ? (
                <Eye aria-hidden="true" size={16} />
              ) : (
                i + 1
              )}
            </span>
          );
          const status = (
            <span className="sr-only">
              {done ? " (completed)" : active ? " (current step)" : " (not started)"}
            </span>
          );
          return (
            <li
              key={step.id}
              aria-current={active ? "step" : undefined}
              data-preview={step.preview || undefined}
              className="flex flex-1 items-center gap-3 md:flex-col md:items-start md:gap-2"
            >
              <div className="flex items-center gap-3 md:w-full">
                {marker}
                {i < all.length - 1 ? (
                  <span
                    aria-hidden="true"
                    className={cn(
                      "hidden h-0.5 flex-1 md:block",
                      done ? "bg-success-strong" : "bg-line-strong",
                    )}
                  />
                ) : null}
              </div>
              <div className="min-w-0">
                {selectable ? (
                  <button
                    type="button"
                    onClick={() => onStepSelect(i)}
                    aria-label={`Go to step ${i + 1}: ${step.label} (completed)`}
                    className={cn(
                      "t-body-strong -mx-1 inline-flex min-h-8 items-center rounded-sm px-1 text-left text-ink-muted underline underline-offset-2 hover:text-ink max-md:min-h-11",
                      focusRing,
                    )}
                  >
                    {step.label}
                  </button>
                ) : (
                  <p className={cn("t-body-strong", active ? "text-ink" : "text-ink-muted")}>
                    {step.label}
                    {status}
                  </p>
                )}
                {step.description ? (
                  <p className="t-small text-ink-muted">{step.description}</p>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/* --------------------------------------------------------------- StepPreview */
export interface StepPreviewSection {
  id: string;
  /** Section title, usually the step label ("Product"). */
  title: string;
  items: readonly { label: string; value: ReactNode }[];
  /** "Edit" goes back to this step: a button (`onEdit`) or a link (`editHref`). */
  onEdit?: () => void;
  editHref?: string;
}

export interface StepPreviewProps {
  sections: readonly StepPreviewSection[];
  /** Shown for empty values. Default "Not set". */
  emptyText?: string;
  headingLevel?: 2 | 3;
  linkComponent?: LinkComponent;
  className?: string;
}

const isEmpty = (v: ReactNode) => v === null || v === undefined || v === "" || v === false;

/**
 * Read-only preview before submit (CTO D1, spec 04 §9: "Preview (read-only, edit links per section)"). One section
 * per step with a heading and a description list; each section's "Edit" control is named "Edit Product" (visible
 * text first, WCAG 2.5.3) and returns to the step. Empty values read "Not set".
 */
export function StepPreview({
  sections,
  emptyText = "Not set",
  headingLevel = 2,
  linkComponent: Link = DefaultLink,
  className,
}: StepPreviewProps) {
  const H = `h${headingLevel}` as "h2";
  const editClass = cn(
    "t-button inline-flex min-h-10 items-center gap-1.5 rounded-md px-2 text-ink underline underline-offset-2 hover:text-brand-orange-ink max-md:min-h-11",
    focusRing,
  );
  return (
    <div className={cn("flex flex-col gap-4", className)}>
      {sections.map((s) => {
        const hId = `preview-${s.id}-h`;
        const edit = (
          <>
            <Pencil aria-hidden="true" size={14} />
            Edit<span className="sr-only"> {s.title}</span>
          </>
        );
        return (
          <section
            key={s.id}
            aria-labelledby={hId}
            className="rounded-lg border border-line bg-surface-raised p-4 md:p-5"
          >
            <div className="flex items-center justify-between gap-3">
              <H id={hId} className="t-h3 text-ink">
                {s.title}
              </H>
              {s.editHref ? (
                <Link href={s.editHref} className={editClass}>
                  {edit}
                </Link>
              ) : s.onEdit ? (
                <button type="button" onClick={s.onEdit} className={editClass}>
                  {edit}
                </button>
              ) : null}
            </div>
            <dl className="m-0 mt-3 grid gap-x-6 gap-y-3 md:grid-cols-2">
              {s.items.map((it) => (
                <div key={it.label} className="min-w-0">
                  <dt className="t-small text-ink-muted">{it.label}</dt>
                  <dd className="t-body m-0 text-ink [overflow-wrap:anywhere]">
                    {isEmpty(it.value) ? (
                      <span className="text-ink-muted italic">{emptyText}</span>
                    ) : (
                      it.value
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        );
      })}
    </div>
  );
}
