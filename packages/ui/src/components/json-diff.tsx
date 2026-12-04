"use client";
import { Lock } from "lucide-react";
import { useId, useState } from "react";
import { cn } from "../cn";
import { MASKED_AMOUNT_LABEL, MASKED_AMOUNT_SR } from "../lib/cases";
import {
  isMaskedValue,
  jsonDiff,
  jsonPathLabel,
  jsonValueText,
  type JsonDiffKind,
  type JsonDiffRow,
} from "../lib/json-diff";
import { Button } from "./button";

export interface JsonDiffProps {
  /** Audit `before` (null for a create). */
  before: unknown;
  /** Audit `after` (null for a delete). */
  after: unknown;
  /** Caption, e.g. "Changes in STL-3310". */
  label: string;
  /** Start with unchanged fields visible (default: only changes, with a "Show N unchanged fields" toggle). */
  defaultShowUnchanged?: boolean;
  /** Show raw paths (`shippingAddress.city`) instead of readable names. */
  rawPaths?: boolean;
  /**
   * Optional readable text for a value (e.g. a minor-unit amount as money). Return null to show the raw value only.
   * The raw value stays visible next to it, so the stored data is never hidden behind formatting.
   */
  formatValue?: (path: string, value: unknown, side: "before" | "after") => string | null | undefined;
  className?: string;
}

const KIND_LABEL: Record<JsonDiffKind, string> = {
  added: "Added",
  removed: "Removed",
  changed: "Changed",
  unchanged: "No change",
};

const KIND_CLASS: Record<JsonDiffKind, string> = {
  added: "bg-success-strong-tint text-success-strong",
  removed: "bg-error-tint text-error-strong",
  changed: "bg-orange-tint-100 text-brand-orange-ink",
  unchanged: "bg-neutral-100 text-ink-muted",
};

function Value({ v, side, formatted }: { v: unknown; side: "before" | "after"; formatted?: string | null | undefined }) {
  if (v === undefined) return <span className="text-ink-muted italic">Not present</span>;
  if (isMaskedValue(v))
    return (
      <span className="inline-flex items-center gap-1 text-ink-muted" data-masked="">
        <Lock aria-hidden="true" size={12} />
        <span aria-hidden="true">{MASKED_AMOUNT_LABEL}</span>
        <span className="sr-only">{MASKED_AMOUNT_SR}</span>
      </span>
    );
  const text = jsonValueText(v);
  const Tag = side === "before" ? "del" : "ins";
  if (formatted) {
    return (
      <Tag className="text-[13px] leading-5 text-ink no-underline [overflow-wrap:anywhere]">
        <span className="font-semibold">{formatted}</span>{" "}
        <span className="font-mono text-ink-muted">(stored as {text})</span>
      </Tag>
    );
  }
  return (
    <Tag className="font-mono text-[13px] leading-5 text-ink no-underline [overflow-wrap:anywhere]">
      {text}
    </Tag>
  );
}

/**
 * Before / after field diff for audit entries (AUD-02, WF-074 "JSON diff"). One row per changed field with a word
 * ("Changed", "Added", "Removed"), the old value in `<del>` and the new one in `<ins>`, so the change is never
 * colour-only. Masked amounts (`{ masked: true }`) show "Hidden" with the reason. Unchanged fields are behind a
 * toggle. A real table from 672 px of its own width, a stacked list below.
 */
export function JsonDiff({
  before,
  after,
  label,
  defaultShowUnchanged = false,
  rawPaths,
  formatValue,
  className,
}: JsonDiffProps) {
  const [showUnchanged, setShowUnchanged] = useState(defaultShowUnchanged);
  const id = useId();
  const all = jsonDiff(before, after);
  const unchanged = all.filter((r) => r.kind === "unchanged").length;
  const rows = showUnchanged ? all : all.filter((r) => r.kind !== "unchanged");
  const name = (r: JsonDiffRow) => (rawPaths ? r.path : jsonPathLabel(r.path));
  const fmt = (r: JsonDiffRow, side: "before" | "after") => {
    const v = side === "before" ? r.before : r.after;
    return formatValue && v !== undefined && !isMaskedValue(v) ? formatValue(r.path, v, side) : null;
  };
  const tag = (k: JsonDiffKind) => (
    <span className={cn("t-mono-caps rounded-sm px-1.5 uppercase", KIND_CLASS[k])}>
      {KIND_LABEL[k]}
    </span>
  );
  return (
    <div className={cn("@container flex min-w-0 flex-col gap-3", className)} data-json-diff="">
      {rows.length === 0 ? (
        <p className="t-small text-ink-muted">
          {all.length === 0 ? "No field data recorded for this entry." : "No fields changed."}
        </p>
      ) : (
        <>
          <table
            id={`${id}-t`}
            className="hidden w-full table-fixed border-collapse text-left @2xl:table"
            data-layout="table"
          >
            <caption className="t-small pb-2 text-left font-semibold text-ink">{label}</caption>
            <thead>
              <tr className="t-small text-ink-muted">
                <th scope="col" className="w-[28%] border-b border-line py-2 pr-3 font-semibold">
                  Field
                </th>
                <th scope="col" className="w-[14%] border-b border-line py-2 pr-3 font-semibold">
                  Change
                </th>
                <th scope="col" className="border-b border-line py-2 pr-3 font-semibold">
                  Before
                </th>
                <th scope="col" className="border-b border-line py-2 font-semibold">
                  After
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.path} data-kind={r.kind} className="align-top">
                  <th
                    scope="row"
                    className="t-small border-b border-line py-2 pr-3 font-semibold text-ink [overflow-wrap:anywhere]"
                  >
                    {name(r)}
                  </th>
                  <td className="border-b border-line py-2 pr-3">{tag(r.kind)}</td>
                  <td className="border-b border-line py-2 pr-3">
                    <Value v={r.before} side="before" formatted={fmt(r, "before")} />
                  </td>
                  <td className="border-b border-line py-2">
                    <Value v={r.after} side="after" formatted={fmt(r, "after")} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="@2xl:hidden" data-layout="list">
            <p className="t-small pb-2 font-semibold text-ink">{label}</p>
            <ul className="m-0 flex list-none flex-col p-0">
              {rows.map((r) => (
                <li
                  key={r.path}
                  data-kind={r.kind}
                  className="flex flex-col gap-1 border-b border-line py-2"
                >
                  <p className="t-small flex flex-wrap items-center gap-2 font-semibold text-ink [overflow-wrap:anywhere]">
                    {name(r)} {tag(r.kind)}
                  </p>
                  <dl className="t-small m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-1">
                    <dt className="text-ink-muted">Before</dt>
                    <dd className="m-0">
                      <Value v={r.before} side="before" formatted={fmt(r, "before")} />
                    </dd>
                    <dt className="text-ink-muted">After</dt>
                    <dd className="m-0">
                      <Value v={r.after} side="after" formatted={fmt(r, "after")} />
                    </dd>
                  </dl>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
      {unchanged > 0 ? (
        <Button
          variant="ghost"
          size="sm"
          className="self-start"
          aria-expanded={showUnchanged}
          onClick={() => setShowUnchanged((v) => !v)}
        >
          {showUnchanged
            ? "Hide unchanged fields"
            : `Show ${unchanged} unchanged field${unchanged === 1 ? "" : "s"}`}
        </Button>
      ) : null}
    </div>
  );
}
