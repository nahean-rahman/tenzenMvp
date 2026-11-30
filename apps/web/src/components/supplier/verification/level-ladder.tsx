import { Check } from "lucide-react";
import { cn } from "@tenzen/ui";
import type { VerificationLevel } from "../api";
import { levelLabel } from "../copy";

const LADDER: { level: VerificationLevel; note: string }[] = [
  { level: "unverified", note: "Registered" },
  { level: "verified", note: "Documents checked" },
  { level: "verified_exporter", note: "Licensed exporter" },
  { level: "audited", note: "Factory audit on file" },
];

/** WF-034 "Verification Level": the four levels with the current one marked (text, not colour only). */
export function LevelLadder({
  current,
  requested,
}: {
  current: VerificationLevel;
  requested: VerificationLevel | null;
}) {
  const idx = LADDER.findIndex((l) => l.level === current);
  return (
    <div className="flex flex-col gap-4">
      <ol
        className="grid grid-cols-1 gap-3 @2xl:grid-cols-2 @3xl:grid-cols-4"
        aria-label="Verification levels"
      >
        {LADDER.map((l, i) => {
          const done = i < idx;
          const isCurrent = i === idx;
          const isRequested = requested === l.level && !isCurrent && i > idx;
          return (
            <li
              key={l.level}
              aria-current={isCurrent ? "step" : undefined}
              data-level={l.level}
              className={cn(
                "flex items-start gap-3 rounded-lg border p-3",
                isCurrent
                  ? "border-slate-teal-700 bg-slate-teal-50"
                  : "border-line bg-surface-raised",
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "t-body-strong flex size-7 shrink-0 items-center justify-center rounded-pill border",
                  done && "border-success-strong bg-success-strong text-on-brand",
                  // Orange is for actions only (spec 02): the current level is marked in teal plus text.
                  isCurrent && "border-slate-teal-700 bg-slate-teal-700 text-on-brand",
                  !done && !isCurrent && "border-ink-subtle text-ink-muted",
                )}
              >
                {done ? <Check size={14} strokeWidth={3} /> : i + 1}
              </span>
              <div className="min-w-0">
                <p className="t-body-strong text-ink">{levelLabel(l.level)}</p>
                <p className="t-small text-ink-muted">
                  {isCurrent
                    ? "Current level"
                    : isRequested
                      ? "Requested"
                      : done
                        ? "Achieved"
                        : l.note}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
      <div>
        <div className="t-small mb-1 flex justify-between text-ink-muted">
          <span id="level-progress-label">Verification level progress</span>
          <span>
            Level {idx + 1} of {LADDER.length}
          </span>
        </div>
        <div
          role="progressbar"
          aria-labelledby="level-progress-label"
          aria-valuemin={0}
          aria-valuemax={LADDER.length - 1}
          aria-valuenow={idx}
          aria-valuetext={`${levelLabel(current)}, level ${idx + 1} of ${LADDER.length}`}
          className="h-2 overflow-hidden rounded-pill bg-neutral-100"
        >
          <div
            className="h-full rounded-pill bg-success-strong"
            style={{ width: `${(idx / (LADDER.length - 1)) * 100}%` }}
          />
        </div>
      </div>
    </div>
  );
}
