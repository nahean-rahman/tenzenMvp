"use client";
import { ChevronDown, LayoutGrid, List, SearchX, SlidersHorizontal } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "../cn";
import {
  formatCount,
  parseRange,
  resultRange,
  visibleFacetOptions,
  wrapIndex,
} from "../lib/discovery";
import { Chip } from "./badge";
import { Button } from "./button";
import { Checkbox, RadioGroup } from "./choice";
import { Dialog } from "./dialog";
import { Input } from "./inputs";
import { DefaultLink, type LinkComponent } from "./link";
import { Select, type SelectOption } from "./select";
import { LoadingRegion, Skeleton } from "./skeleton";
import { focusRing } from "./ui-classes";

/* --------------------------------------------------------- SegmentedControl */
export interface SegmentOption {
  value: string;
  label: string;
  icon?: ReactNode;
}

export interface SegmentedControlProps {
  options: readonly SegmentOption[];
  value: string;
  onValueChange: (value: string) => void;
  /** Group name, e.g. "View" or "Search in". */
  label: string;
  /** Hide the text below 768px (icons stay; the name stays for screen readers). */
  compactOnMobile?: boolean;
  size?: "sm" | "md";
  className?: string;
}

/**
 * Single-choice segmented control (radio group pattern): one tab stop, arrows/Home/End move and select. Used by
 * `ViewToggle` and the hero search type switch.
 */
export function SegmentedControl({
  options,
  value,
  onValueChange,
  label,
  compactOnMobile,
  size = "md",
  className,
}: SegmentedControlProps) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const current = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  const move = (i: number) => {
    const o = options[i];
    if (!o) return;
    onValueChange(o.value);
    refs.current[i]?.focus();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const keys: Record<string, number> = {
      ArrowRight: wrapIndex(current, 1, options.length),
      ArrowDown: wrapIndex(current, 1, options.length),
      ArrowLeft: wrapIndex(current, -1, options.length),
      ArrowUp: wrapIndex(current, -1, options.length),
      Home: 0,
      End: options.length - 1,
    };
    const next = keys[e.key];
    if (next === undefined) return;
    e.preventDefault();
    move(next);
  };
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn(
        "inline-flex items-center gap-0.5 rounded-md border border-ink-subtle bg-surface-raised p-0.5",
        className,
      )}
    >
      {options.map((o, i) => {
        const checked = i === current;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-label={compactOnMobile ? o.label : undefined}
            tabIndex={checked ? 0 : -1}
            onClick={() => move(i)}
            onKeyDown={onKeyDown}
            className={cn(
              "inline-flex items-center justify-center gap-1.5 rounded-sm px-3 font-semibold text-[14px] leading-5",
              size === "sm" ? "min-h-8" : "min-h-9",
              // A11Y-05: 44 px targets on phones.
              "max-md:min-h-11 max-md:min-w-11",
              checked ? "bg-ink text-on-night" : "text-ink hover:bg-neutral-100",
              focusRing,
            )}
          >
            {o.icon ? (
              <span aria-hidden="true" className="inline-flex">
                {o.icon}
              </span>
            ) : null}
            <span
              className={cn(compactOnMobile && "max-md:sr-only")}
              aria-hidden={compactOnMobile || undefined}
            >
              {o.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/* --------------------------------------------------------------- ViewToggle */
export type ResultsView = "grid" | "list";

/** Grid / List switch for result pages (WF-003 / WF-004). The URL `view` param is the screen's job. */
export function ViewToggle({
  value,
  onValueChange,
  className,
}: {
  value: ResultsView;
  onValueChange: (view: ResultsView) => void;
  className?: string;
}) {
  return (
    <SegmentedControl
      label="View"
      value={value}
      onValueChange={(v) => onValueChange(v as ResultsView)}
      compactOnMobile
      className={className}
      options={[
        { value: "grid", label: "Grid", icon: <LayoutGrid size={16} /> },
        { value: "list", label: "List", icon: <List size={16} /> },
      ]}
    />
  );
}

/* --------------------------------------------------------------- SortSelect */
export interface SortSelectProps {
  options: readonly SelectOption[];
  value: string;
  onValueChange: (value: string) => void;
  label?: string;
  disabled?: boolean;
  className?: string;
}

/** Sort control with a visible label (spec 04 §2 / §4 sorts; options come from the screen). */
export function SortSelect({
  options,
  value,
  onValueChange,
  label = "Sort by",
  disabled,
  className,
}: SortSelectProps) {
  const id = useId();
  return (
    <div className={cn("flex min-w-0 items-center gap-2", className)}>
      <label htmlFor={id} className="t-body shrink-0 text-ink-muted">
        {label}
      </label>
      <Select
        id={id}
        options={options}
        value={value}
        onValueChange={onValueChange}
        {...(disabled ? { disabled } : {})}
        className="min-w-0 md:w-56"
      />
    </div>
  );
}

/* ---------------------------------------------------------- FacetFilterPanel */
export interface FacetOption {
  value: string;
  label: string;
  /** Disjunctive count from the server (ADR-006). Omit to hide the count. */
  count?: number;
  /** Indent level for tree facets (category → sub-category). */
  depth?: number;
}

export type FacetGroup =
  | {
      kind: "checkbox";
      id: string;
      label: string;
      options: readonly FacetOption[];
      selected: readonly string[];
      /** Options shown before "Show more" (default 6). Selected options always show. */
      limit?: number;
      defaultOpen?: boolean;
    }
  | {
      kind: "radio";
      id: string;
      label: string;
      options: readonly FacetOption[];
      selected: string | null;
      /** Label of the "no filter" choice (default "Any"). */
      anyLabel?: string;
      /** Options shown before "Show more" (default 6; UX-13). The selected option always shows. */
      limit?: number;
      defaultOpen?: boolean;
    }
  | {
      kind: "range";
      id: string;
      label: string;
      min: number | null;
      max: number | null;
      /** Shown inside the inputs, e.g. "$" (prefix) or "Pieces" (suffix). */
      prefix?: string;
      suffix?: string;
      /** Allowed decimals (price 2, MOQ 0). */
      decimals?: number;
      /** Noun used in validation messages, e.g. "price". */
      noun?: string;
      hint?: string;
      defaultOpen?: boolean;
    };

export type FacetChange =
  | { groupId: string; kind: "checkbox"; value: string; checked: boolean }
  | { groupId: string; kind: "radio"; value: string | null }
  | { groupId: string; kind: "range"; min: number | null; max: number | null };

export interface FacetFilterPanelProps {
  groups: readonly FacetGroup[];
  onChange: (change: FacetChange) => void;
  /** Shown as "Clear All" when any filter is active. */
  onClearAll?: () => void;
  activeCount?: number;
  title?: string;
  /** Hides the panel title (e.g. inside FilterSheet, whose dialog title already says "Filters"). */
  hideTitle?: boolean;
  /** Results are refreshing: the panel stays usable and announces nothing extra (results area announces). */
  loading?: boolean;
  /** Noun read after each count: "GOTS, 12 products". */
  countNoun?: string;
  headingLevel?: 2 | 3;
  className?: string;
}

/**
 * Left filter panel (spec 04 §2, 280 px on desktop) with collapsible groups: checkbox facets with counts (tree via
 * `depth`), single-choice groups and min/max ranges (price, MOQ). Each change is reported through `onChange`; on mobile
 * put the same panel in `FilterSheet` and apply on its button.
 */
export function FacetFilterPanel({
  groups,
  onChange,
  onClearAll,
  activeCount = 0,
  title = "Filters",
  hideTitle,
  loading,
  countNoun = "results",
  headingLevel = 2,
  className,
}: FacetFilterPanelProps) {
  const H = `h${headingLevel}` as "h2" | "h3";
  const G = `h${headingLevel + 1}` as "h3" | "h4";
  const titleId = useId();
  return (
    <section
      aria-labelledby={hideTitle ? undefined : titleId}
      aria-label={hideTitle ? title : undefined}
      aria-busy={loading || undefined}
      className={cn("flex min-w-0 flex-col", className)}
      data-testid="facet-panel"
    >
      {hideTitle ? null : (
        <div className="flex items-center justify-between gap-2 pb-2">
          <H id={titleId} className="t-h3 text-ink">
            {title}
            {activeCount > 0 ? (
              <span className="t-body text-ink-muted"> ({activeCount})</span>
            ) : null}
          </H>
          {onClearAll && activeCount > 0 ? (
            <Button variant="link" size="sm" onClick={onClearAll}>
              Clear All
            </Button>
          ) : null}
        </div>
      )}
      <div className="flex flex-col divide-y divide-line border-y border-line">
        {groups.map((g) => (
          <FacetGroupSection
            key={g.id}
            group={g}
            Heading={G}
            onChange={onChange}
            countNoun={countNoun}
          />
        ))}
      </div>
    </section>
  );
}

function OptionLabel({ o, countNoun }: { o: FacetOption; countNoun: string }) {
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-1">
      <span>{o.label}</span>
      {o.count != null ? (
        <>
          <span aria-hidden="true" className="t-small text-ink-muted">
            ({formatCount(o.count)})
          </span>
          <span className="sr-only">
            , {formatCount(o.count)} {countNoun}
          </span>
        </>
      ) : null}
    </span>
  );
}

function FacetGroupSection({
  group,
  Heading,
  onChange,
  countNoun,
}: {
  group: FacetGroup;
  Heading: "h3" | "h4";
  onChange: (c: FacetChange) => void;
  countNoun: string;
}) {
  const uid = useId();
  const [open, setOpen] = useState(group.defaultOpen ?? true);
  const regionId = `${uid}-region`;
  const selectedCount =
    group.kind === "checkbox"
      ? group.selected.length
      : group.kind === "radio"
        ? group.selected
          ? 1
          : 0
        : group.min != null || group.max != null
          ? 1
          : 0;
  return (
    <div className="py-1" data-facet={group.id}>
      <Heading className="m-0">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={regionId}
          onClick={() => setOpen((v) => !v)}
          className={cn(
            "flex min-h-11 w-full items-center justify-between gap-2 rounded-sm py-2 text-left t-body-strong text-ink",
            focusRing,
          )}
        >
          <span>
            {group.label}
            {selectedCount > 0 ? (
              <span className="t-small font-normal text-ink-muted">
                {" "}
                ({selectedCount} selected)
              </span>
            ) : null}
          </span>
          <ChevronDown
            aria-hidden="true"
            size={16}
            className={cn(
              "shrink-0 transition-transform duration-(--duration-fast)",
              open && "rotate-180",
            )}
          />
        </button>
      </Heading>
      <div id={regionId} hidden={!open} className="pb-3">
        {group.kind === "checkbox" ? (
          <CheckboxFacet group={group} onChange={onChange} countNoun={countNoun} />
        ) : group.kind === "radio" ? (
          <RadioFacet group={group} onChange={onChange} countNoun={countNoun} />
        ) : (
          <RangeFacet group={group} onChange={onChange} />
        )}
      </div>
    </div>
  );
}

/** Single-choice facet; long lists collapse behind "Show N More" like the checkbox facets (UX-13). */
function RadioFacet({
  group,
  onChange,
  countNoun,
}: {
  group: Extract<FacetGroup, { kind: "radio" }>;
  onChange: (c: FacetChange) => void;
  countNoun: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const { shown, hidden } = visibleFacetOptions(
    group.options,
    group.selected ? [group.selected] : [],
    group.limit ?? 6,
    expanded,
  );
  return (
    <>
      <RadioGroup
        aria-label={group.label}
        value={group.selected ?? "__any"}
        onValueChange={(v) =>
          onChange({ groupId: group.id, kind: "radio", value: v === "__any" ? null : v })
        }
        options={[
          { value: "__any", label: group.anyLabel ?? "Any" },
          ...shown.map((o) => ({
            value: o.value,
            label: <OptionLabel o={o} countNoun={countNoun} />,
          })),
        ]}
      />
      {hidden > 0 || expanded ? (
        <Button variant="link" size="sm" className="mt-2" onClick={() => setExpanded((v) => !v)}>
          {expanded ? "Show Fewer" : `Show ${hidden} More`}
        </Button>
      ) : null}
    </>
  );
}

function CheckboxFacet({
  group,
  onChange,
  countNoun,
}: {
  group: Extract<FacetGroup, { kind: "checkbox" }>;
  onChange: (c: FacetChange) => void;
  countNoun: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const { shown, hidden } = visibleFacetOptions(
    group.options,
    group.selected,
    group.limit ?? 6,
    expanded,
  );
  const sel = new Set(group.selected);
  if (group.options.length === 0) {
    return <p className="t-small text-ink-muted">No options for the current results.</p>;
  }
  return (
    <fieldset className="m-0 border-0 p-0">
      <legend className="sr-only">{group.label}</legend>
      <ul className="flex flex-col gap-2">
        {shown.map((o) => (
          <li key={o.value} style={o.depth ? { paddingLeft: `${o.depth * 20}px` } : undefined}>
            <Checkbox
              label={<OptionLabel o={o} countNoun={countNoun} />}
              checked={sel.has(o.value)}
              onCheckedChange={(c) =>
                onChange({
                  groupId: group.id,
                  kind: "checkbox",
                  value: o.value,
                  checked: c === true,
                })
              }
            />
          </li>
        ))}
      </ul>
      {hidden > 0 || expanded ? (
        <Button variant="link" size="sm" className="mt-2" onClick={() => setExpanded((v) => !v)}>
          {expanded ? "Show Fewer" : `Show ${hidden} More`}
        </Button>
      ) : null}
    </fieldset>
  );
}

function RangeFacet({
  group,
  onChange,
}: {
  group: Extract<FacetGroup, { kind: "range" }>;
  onChange: (c: FacetChange) => void;
}) {
  const uid = useId();
  const toText = (n: number | null) => (n == null ? "" : String(n));
  const [draft, setDraft] = useState({ min: toText(group.min), max: toText(group.max) });
  const [error, setError] = useState<string | null>(null);
  // Follow outside changes (chip removed, Clear All).
  useEffect(() => {
    setDraft({ min: toText(group.min), max: toText(group.max) });
    setError(null);
  }, [group.min, group.max]);
  const apply = () => {
    const r = parseRange(draft, group.decimals ?? 0, group.noun ?? group.label.toLowerCase());
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setError(null);
    onChange({ groupId: group.id, kind: "range", min: r.min, max: r.max });
  };
  const errorId = `${uid}-err`;
  const hintId = group.hint ? `${uid}-hint` : undefined;
  const describedBy = [error ? errorId : null, hintId].filter(Boolean).join(" ") || undefined;
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      apply();
    }
  };
  return (
    <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
      <legend className="sr-only">{group.label}</legend>
      {group.hint ? (
        <p id={hintId} className="t-small text-ink-muted">
          {group.hint}
        </p>
      ) : null}
      <div className="grid grid-cols-2 gap-2">
        {(["min", "max"] as const).map((k) => (
          <div key={k} className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${uid}-${k}`} className="t-small text-ink-muted">
              {k === "min" ? "Min" : "Max"}
              <span className="sr-only"> {group.label}</span>
            </label>
            <Input
              id={`${uid}-${k}`}
              inputMode={group.decimals ? "decimal" : "numeric"}
              autoComplete="off"
              value={draft[k]}
              invalid={Boolean(error)}
              aria-describedby={describedBy}
              {...(group.prefix ? { prefix: group.prefix } : {})}
              {...(group.suffix ? { suffix: <span className="t-small">{group.suffix}</span> } : {})}
              onChange={(e) => setDraft((d) => ({ ...d, [k]: e.target.value }))}
              onKeyDown={onKeyDown}
            />
          </div>
        ))}
      </div>
      {error ? (
        <p id={errorId} role="alert" className="t-small text-error-strong">
          {error}
        </p>
      ) : null}
      <Button variant="outline" size="sm" onClick={apply} className="self-start">
        Apply {group.label}
      </Button>
    </fieldset>
  );
}

/* --------------------------------------------------------------- FilterSheet */
export interface FilterSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Active filters, shown on the trigger as "Filters (3)". */
  activeCount: number;
  /** Apply the staged filters and close (the screen keeps the staged state). */
  onApply: () => void;
  onClearAll?: () => void;
  /** e.g. 312 → "Show 312 Results". */
  resultCount?: number | null;
  /** Usually a `FacetFilterPanel hideTitle` bound to the staged state. */
  children: ReactNode;
  /** Hide the trigger from this width up (default: shown below 768px only). */
  triggerClassName?: string;
}

/** Mobile filters (spec 04 §2 / spec 10): "Filters (n)" button opens a full-height sheet with a sticky Apply. */
export function FilterSheet({
  open,
  onOpenChange,
  activeCount,
  onApply,
  onClearAll,
  resultCount,
  children,
  triggerClassName,
}: FilterSheetProps) {
  return (
    <>
      <Button
        variant="outline"
        iconLeft={<SlidersHorizontal aria-hidden="true" size={16} />}
        onClick={() => onOpenChange(true)}
        aria-haspopup="dialog"
        className={cn("md:hidden", triggerClassName)}
      >
        Filters{activeCount > 0 ? ` (${activeCount})` : ""}
      </Button>
      <Dialog
        open={open}
        onOpenChange={onOpenChange}
        title="Filters"
        size="sm"
        footer={
          <>
            {onClearAll ? (
              <Button variant="outline" onClick={onClearAll} disabled={activeCount === 0}>
                Clear All
              </Button>
            ) : null}
            <Button
              variant="primary"
              onClick={() => {
                onApply();
                onOpenChange(false);
              }}
            >
              {resultCount != null
                ? `Show ${formatCount(resultCount)} ${resultCount === 1 ? "Result" : "Results"}`
                : "Apply Filters"}
            </Button>
          </>
        }
      >
        {children}
      </Dialog>
    </>
  );
}

/* --------------------------------------------------------- ActiveFilterChips */
export interface ActiveFilter {
  /** Stable key, e.g. "cert:gots". */
  key: string;
  /** Visible text, e.g. "GOTS" or "Price: $1 – $5". */
  label: string;
}

/**
 * Active filter chips + Clear All (WF-003 toolbar). Removing a chip moves focus to the next chip (or the previous, or
 * "Clear All", or the list itself) so keyboard users never lose their place. Keep it mounted with no filters (it
 * then says "No filters applied" to screen readers) so the last removal still has somewhere to put focus (A11Y-01).
 */
export function ActiveFilterChips({
  filters,
  onRemove,
  onClearAll,
  label = "Active filters",
  className,
}: {
  filters: readonly ActiveFilter[];
  onRemove: (key: string) => void;
  onClearAll?: () => void;
  label?: string;
  className?: string;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<number | null>(null);
  // Parents rebuild the array on every render: move focus only once the set of filters has really changed.
  const signature = filters.map((f) => f.key).join("\n");
  useEffect(() => {
    const i = pendingFocus.current;
    if (i == null) return;
    pendingFocus.current = null;
    const root = rootRef.current;
    if (!root) return;
    const removers = [...root.querySelectorAll<HTMLButtonElement>("li button")];
    const target =
      removers[Math.min(i, removers.length - 1)] ??
      root.querySelector<HTMLButtonElement>("[data-clear-all]") ??
      root;
    target.focus();
  }, [signature]);
  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      className={cn("flex flex-wrap items-center gap-2 outline-none", className)}
      data-testid="active-filters"
    >
      {filters.length > 0 ? (
        <ul aria-label={label} className="flex flex-wrap items-center gap-2">
          {filters.map((f, i) => (
            <li key={f.key}>
              <Chip
                selected
                removeLabel={`Remove filter: ${f.label}`}
                onRemove={() => {
                  pendingFocus.current = i;
                  onRemove(f.key);
                }}
              >
                {f.label}
              </Chip>
            </li>
          ))}
        </ul>
      ) : (
        <p className="sr-only">No filters applied</p>
      )}
      {onClearAll && filters.length > 0 ? (
        <Button
          variant="link"
          size="sm"
          data-clear-all=""
          onClick={() => {
            pendingFocus.current = 0;
            onClearAll();
          }}
        >
          Clear All
        </Button>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------ ResultsSummary */
/**
 * "Showing 25–48 of 312 products" as a polite live region, so filter, sort and page changes are announced once.
 */
export function ResultsSummary({
  page,
  pageSize,
  total,
  noun = "results",
  query,
  loading,
  className,
}: {
  page: number;
  pageSize: number;
  total: number;
  noun?: string;
  query?: string;
  loading?: boolean;
  className?: string;
}) {
  const r = resultRange(page, pageSize, total);
  const text = loading
    ? "Updating results…"
    : r
      ? `Showing ${formatCount(r.from)}–${formatCount(r.to)} of ${formatCount(r.total)} ${noun}${query ? ` for “${query}”` : ""}`
      : `No ${noun}${query ? ` for “${query}”` : ""}`;
  return (
    <p role="status" className={cn("t-body text-ink-muted", className)}>
      {text}
    </p>
  );
}

/* ------------------------------------------------------------ NoResultsState */
export interface NoResultsStateProps {
  /** What was searched, e.g. "bamboo sofa". */
  query?: string;
  noun?: string;
  /** Filters are active: offers "Clear Filters" (the one main action). */
  hasFilters?: boolean;
  onClearFilters?: () => void;
  /** Related searches or spelling suggestions (links). */
  suggestions?: readonly { label: string; href: string }[];
  /** The alternative route, e.g. a "Post an RFQ" link once FF_RELEASE_M3_QUOTING is on. */
  alternative?: ReactNode;
  headingLevel?: 2 | 3;
  linkComponent?: LinkComponent;
  className?: string;
}

/** Zero results / filtered empty (spec 04 §2, spec 10): plain title, Clear Filters, suggestions, optional alternative. */
export function NoResultsState({
  query,
  noun = "products",
  hasFilters,
  onClearFilters,
  suggestions = [],
  alternative,
  headingLevel = 2,
  linkComponent: Link = DefaultLink,
  className,
}: NoResultsStateProps) {
  const H = `h${headingLevel}` as "h2" | "h3";
  const title = query
    ? `No ${noun} match “${query}”${hasFilters ? " with these filters" : ""}`
    : hasFilters
      ? `No ${noun} match these filters`
      : `No ${noun} yet`;
  return (
    <div
      className={cn(
        "flex flex-col items-center gap-3 rounded-lg border border-line bg-surface px-6 py-12 text-center",
        className,
      )}
      data-testid="no-results"
    >
      <span
        aria-hidden="true"
        className="flex size-12 items-center justify-center rounded-lg bg-slate-teal-100 text-ink"
      >
        <SearchX size={24} />
      </span>
      <H className="t-h3 max-w-xl text-ink [overflow-wrap:anywhere]">{title}</H>
      <p className="t-body max-w-md text-ink-muted">
        {hasFilters
          ? "Try removing a filter, or search with a broader term."
          : "Check the spelling or try a broader term."}
      </p>
      {suggestions.length ? (
        <div className="flex flex-col items-center gap-2">
          <p className="t-small text-ink-muted">Try searching for</p>
          <ul aria-label="Suggested searches" className="flex flex-wrap justify-center gap-2">
            {suggestions.map((s) => (
              <li key={s.href}>
                <Link
                  href={s.href}
                  className={cn(
                    "t-small inline-flex min-h-8 items-center rounded-pill border border-line-strong bg-surface-raised px-3 text-ink hover:bg-neutral-100 max-md:min-h-11",
                    focusRing,
                  )}
                >
                  {s.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {(hasFilters && onClearFilters) || alternative ? (
        <div className="mt-2 flex flex-wrap justify-center gap-2">
          {hasFilters && onClearFilters ? (
            <Button variant="primary" onClick={onClearFilters}>
              Clear Filters
            </Button>
          ) : null}
          {alternative}
        </div>
      ) : null}
    </div>
  );
}

/** Skeleton for the filter panel while facets load for the first time. */
export function FacetPanelSkeleton({ groups = 4 }: { groups?: number }) {
  return (
    <LoadingRegion label="Loading filters">
      <div aria-hidden="true" className="flex flex-col gap-5">
        {Array.from({ length: groups }, (_, i) => (
          <div key={i} className="flex flex-col gap-2">
            <Skeleton className="h-5 w-1/2" />
            <Skeleton className="h-4 w-4/5" />
            <Skeleton className="h-4 w-3/5" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        ))}
      </div>
    </LoadingRegion>
  );
}
