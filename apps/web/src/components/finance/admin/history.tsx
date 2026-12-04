"use client";
// Audit history of a payment, invoice or settlement (`history: AuditEvent[]`, newest first as the API returns it).
import { DateText } from "@tenzen/ui";
import { auditActionLabel } from "../format";

export interface HistoryEvent {
  id: string;
  at: string;
  actor: { name: string; kind: string; role?: string | null | undefined };
  action: string;
  reason?: string | null | undefined;
}

export function HistoryList({
  events,
  label,
  testId = "history",
}: {
  events: readonly HistoryEvent[];
  label: string;
  testId?: string;
}) {
  if (events.length === 0)
    return (
      <p className="t-body text-ink-muted" data-testid={`${testId}-empty`}>
        No recorded changes yet.
      </p>
    );
  return (
    <ol aria-label={label} className="flex flex-col gap-3" data-testid={testId}>
      {events.map((e) => (
        <li
          key={e.id}
          className="flex flex-col gap-0.5 border-l-2 border-line pl-3"
          data-action={e.action}
        >
          <span className="t-body-strong text-ink">{auditActionLabel(e.action)}</span>
          <span className="t-small text-ink-muted">
            <DateText value={e.at} /> · {e.actor.kind === "system" ? "System" : e.actor.name}
          </span>
          {e.reason ? <span className="t-small break-words text-ink">“{e.reason}”</span> : null}
        </li>
      ))}
    </ol>
  );
}
