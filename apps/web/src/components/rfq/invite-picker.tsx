"use client";
// Lazy island (carry-over C2): "Invite specific suppliers" (spec 04 §9 step 4, BR-RFQ-03). Searches CATL-05, which
// lists only public suppliers (BR-DISC-05), the same rule RFQ-01/02 apply to `invitedSupplierIds` (422 `unavailable`
// otherwise). Up to 50 invites (RfqFields). Results are buttons; invited suppliers are removable chips.
import { Search, UserPlus } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button, Chip, FormField, Input, VerificationBadge } from "@tenzen/ui";
import { searchSuppliers, type SupplierRef } from "./api";

export const MAX_INVITES = 50;

type SearchState =
  | { state: "idle" }
  | { state: "loading"; q: string }
  | { state: "done"; q: string; items: SupplierRef[] }
  | { state: "error"; q: string };

export default function InvitePicker({
  invited,
  onChange,
  error,
}: {
  invited: readonly SupplierRef[];
  onChange: (update: (prev: SupplierRef[]) => SupplierRef[]) => void;
  error?: string | undefined;
}) {
  const [q, setQ] = useState("");
  const [res, setRes] = useState<SearchState>({ state: "idle" });
  const seq = useRef(0);
  const listId = useId();
  const statusId = useId();

  const run = async (text: string) => {
    const n = ++seq.current;
    setRes({ state: "loading", q: text });
    const r = await searchSuppliers(text);
    if (n !== seq.current) return;
    setRes(r.ok ? { state: "done", q: text, items: r.data.items } : { state: "error", q: text });
  };

  // Search as the person types (debounced); two characters minimum keep the public read budget small.
  useEffect(() => {
    const text = q.trim();
    if (text.length < 2) {
      seq.current++; // drop any search still in flight
      return;
    }
    const t = setTimeout(() => void run(text), 350);
    return () => clearTimeout(t);
  }, [q]);

  // Under two letters nothing is searched (the last results are not shown either).
  const shown: SearchState = q.trim().length < 2 ? { state: "idle" } : res;
  const invitedIds = new Set(invited.map((s) => s.id));
  const full = invited.length >= MAX_INVITES;
  const status =
    shown.state === "loading"
      ? "Searching suppliers…"
      : shown.state === "error"
        ? "We couldn't search suppliers just now."
        : shown.state === "done"
          ? shown.items.length
            ? `${shown.items.length} ${shown.items.length === 1 ? "supplier" : "suppliers"} found`
            : `No listed suppliers match “${shown.q}”.`
          : "";

  return (
    <div className="flex flex-col gap-4" data-testid="rfq-invite-picker">
      <div className="flex flex-col gap-2">
        <p className="t-body-strong text-ink" id={`${listId}-invited`}>
          Invited suppliers ({invited.length})
        </p>
        {invited.length ? (
          <ul
            aria-labelledby={`${listId}-invited`}
            className="flex flex-wrap gap-2"
            data-testid="rfq-invited-list"
          >
            {invited.map((s) => (
              <li key={s.id}>
                <Chip
                  selected
                  onRemove={() => onChange((prev) => prev.filter((x) => x.id !== s.id))}
                  removeLabel={`Remove ${s.name}`}
                >
                  {s.name}
                </Chip>
              </li>
            ))}
          </ul>
        ) : (
          <p className="t-small text-ink-muted">
            No suppliers invited yet. Search below and invite the suppliers who should quote.
          </p>
        )}
        {error ? (
          <p className="t-small text-error-strong" role="alert" data-testid="rfq-invite-error">
            {error}
          </p>
        ) : null}
      </div>

      <FormField
        label="Search suppliers"
        hint={
          full
            ? `You've invited ${MAX_INVITES} suppliers, the most an RFQ can have.`
            : "Type at least 2 letters of the company name. Only listed suppliers appear."
        }
      >
        <Input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          autoComplete="off"
          disabled={full}
          aria-controls={listId}
          data-testid="rfq-invite-search"
          prefix={<Search aria-hidden="true" size={16} />}
        />
      </FormField>

      <p id={statusId} role="status" className="t-small text-ink-muted empty:hidden">
        {status}
      </p>
      {shown.state === "error" ? (
        <div>
          <Button variant="outline" size="sm" onClick={() => void run(shown.q)}>
            Try Again
          </Button>
        </div>
      ) : null}
      <ul
        id={listId}
        aria-label="Supplier search results"
        className="flex flex-col"
        data-testid="rfq-invite-results"
      >
        {shown.state === "done"
          ? shown.items.map((s) => {
              const already = invitedIds.has(s.id);
              return (
                <li
                  key={s.id}
                  className="flex flex-wrap items-center gap-3 border-b border-line py-3 last:border-b-0"
                >
                  <span className="t-body-strong min-w-0 flex-1 text-ink [overflow-wrap:anywhere]">
                    {s.name}
                  </span>
                  <VerificationBadge level={s.verificationLevel} />
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={already || full}
                    iconLeft={<UserPlus aria-hidden="true" size={14} />}
                    aria-label={already ? `${s.name} is invited` : `Invite ${s.name}`}
                    onClick={() =>
                      onChange((prev) =>
                        prev.some((x) => x.id === s.id)
                          ? prev
                          : [
                              ...prev,
                              { id: s.id, name: s.name, verificationLevel: s.verificationLevel },
                            ],
                      )
                    }
                  >
                    {already ? "Invited" : "Invite"}
                  </Button>
                </li>
              );
            })
          : null}
      </ul>
    </div>
  );
}
