import { Check } from "lucide-react";
import { cn } from "../cn";

export interface StepperStep {
  id: string;
  label: string;
  description?: string;
}

/**
 * Multi-step form progress (spec 02: numbered, orange current, success done). `current` is a 0-based index.
 * Renders an ordered list inside a labelled section (not a <nav>: the steps are not links, A11Y-11); the current step
 * has aria-current="step" and every step has a text status for screen readers.
 */
export function Stepper({
  steps,
  current,
  className,
}: {
  steps: readonly StepperStep[];
  current: number;
  className?: string;
}) {
  return (
    <section aria-label="Progress" className={className}>
      <ol className="flex flex-col gap-4 md:flex-row md:gap-0">
        {steps.map((step, i) => {
          const done = i < current;
          const active = i === current;
          return (
            <li
              key={step.id}
              aria-current={active ? "step" : undefined}
              className="flex flex-1 items-center gap-3 md:flex-col md:items-start md:gap-2"
            >
              <div className="flex items-center gap-3 md:w-full">
                <span
                  className={cn(
                    "t-body-strong flex size-8 shrink-0 items-center justify-center rounded-pill border",
                    done && "border-success-strong bg-success-strong text-on-brand",
                    active && "border-brand-orange bg-brand-orange text-ink",
                    !done && !active && "border-ink-subtle bg-surface-raised text-ink-muted",
                  )}
                >
                  {done ? <Check aria-hidden="true" size={16} strokeWidth={3} /> : i + 1}
                </span>
                {i < steps.length - 1 ? (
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
                <p className={cn("t-body-strong", active ? "text-ink" : "text-ink-muted")}>
                  {step.label}
                  <span className="sr-only">
                    {done ? " (completed)" : active ? " (current step)" : " (not started)"}
                  </span>
                </p>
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
