"use client";
import { ArrowDown, ArrowUp, ChevronsUpDown, Columns3 } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { cn } from "../cn";
import { nextSort, sortRows, type SortState } from "../lib/sort";
import { Button } from "./button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./misc";
import { LoadingRegion, SkeletonTableRows, Skeleton } from "./skeleton";
import { focusRing } from "./ui-classes";

/**
 * True while the element's content is larger than its box (it scrolls). Re-checked on resize of the box or its first
 * child (the table), so column toggles and viewport changes are followed.
 */
function useOverflows<E extends HTMLElement>() {
  const ref = useRef<E>(null);
  const [overflows, setOverflows] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setOverflows(el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1);
    check();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(check);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, []);
  return [ref, overflows] as const;
}

export interface Column<T> {
  id: string;
  header: string;
  cell: (row: T) => ReactNode;
  /** Provide to make the column sortable. */
  sortValue?: (row: T) => unknown;
  align?: "left" | "right";
  /** Default true. Non-hideable columns (e.g. the identifier) never appear in the column toggle. */
  hideable?: boolean;
  defaultHidden?: boolean;
  /**
   * Card layout (spec 10): `title` (one, bold), `status` (one, top right), `field` (up to 3 key fields).
   * Columns without a role are not shown on cards.
   */
  mobile?: "title" | "status" | "field";
  /**
   * Low-priority column: in the table view it shows only once the DataTable is at least this wide (container query),
   * so a work queue fits beside the console sidebar at 1024-1279 px without scrolling sideways (M5 UX-2). Cards are
   * unaffected.
   */
  showFrom?: "4xl" | "5xl" | "6xl";
}

// Static class strings so Tailwind generates them.
const SHOW_FROM: Record<NonNullable<Column<unknown>["showFrom"]>, string> = {
  "4xl": "hidden @4xl:table-cell", // 896 px
  "5xl": "hidden @5xl:table-cell", // 1024 px
  "6xl": "hidden @6xl:table-cell", // 1152 px
};

/**
 * Container widths (Tailwind `@container` sizes) from which the real table replaces the card list. The switch follows
 * the table's own width, not the viewport: beside the console sidebar a 768 px viewport leaves about 450 px, too
 * narrow for a multi-column table (UX-21/UX-22, M1 UX review).
 */
export type DataTableBreakpoint = "2xl" | "3xl" | "52rem" | "4xl" | "5xl";
// Static class strings so Tailwind generates them.
const VIEW: Record<DataTableBreakpoint, { table: string; cards: string }> = {
  "2xl": { table: "@2xl:block", cards: "@2xl:hidden" }, // 672 px
  "3xl": { table: "@3xl:block", cards: "@3xl:hidden" }, // 768 px
  // 832 px: a work queue beside the console sidebar is a table from about 1150 px viewports (M5 UX-2).
  "52rem": { table: "@min-[52rem]:block", cards: "@min-[52rem]:hidden" },
  "4xl": { table: "@4xl:block", cards: "@4xl:hidden" }, // 896 px
  "5xl": { table: "@5xl:block", cards: "@5xl:hidden" }, // 1024 px
};

export interface DataTableProps<T> {
  columns: readonly Column<T>[];
  rows: readonly T[];
  getRowId: (row: T) => string;
  /** Accessible name for the table (also used for the card list). */
  label: string;
  /** Uncontrolled initial sort. */
  defaultSort?: SortState | null;
  /** Controlled sort (use with `manualSort` when the server sorts). */
  sort?: SortState | null;
  onSortChange?: (sort: SortState | null) => void;
  /** Rows are already sorted by the server. */
  manualSort?: boolean;
  selectable?: boolean;
  selectedIds?: ReadonlySet<string>;
  onSelectedIdsChange?: (ids: Set<string>) => void;
  /** Rendered in the bulk bar when rows are selected. */
  bulkActions?: (selectedIds: string[]) => ReactNode;
  /** Trailing actions cell (and card footer on mobile). Render a DropdownMenu or buttons. */
  rowActions?: (row: T) => ReactNode;
  getRowLabel?: (row: T) => string;
  loading?: boolean;
  empty?: ReactNode;
  columnToggle?: boolean;
  /** Extra toolbar content (filters, export). */
  toolbar?: ReactNode;
  /** Scroll area height so the header can stick (tables scroll themselves, never the page). */
  maxHeightClass?: string;
  /**
   * Where the `status` column sits on mobile cards. `aside` (default): top right, beside the title. `below`: on its
   * own row under the title, for status cells that carry more than a badge (e.g. a rejection reason), so the title
   * keeps the full card width at 375px.
   */
  mobileStatus?: "aside" | "below";
  /** How many `mobile: "field"` columns a card shows (default 3). Raise it only when every field is short. */
  mobileFieldLimit?: number;
  /**
   * The table shows once the DataTable itself is at least this wide (container query); below it, the card list.
   * Default `2xl` (672 px). Use a wider one for tables with many columns.
   */
  tableFrom?: DataTableBreakpoint;
  className?: string;
}

const alignCls = { left: "text-left", right: "text-right tabular-nums" } as const;

/**
 * WF-127 data table: sortable headers (aria-sort), column visibility toggle, row selection with bulk bar,
 * sticky header, skeleton + empty states, and a card list (spec 10) instead of a scrolling table while the table's own
 * width is below `tableFrom`.
 */
export function DataTable<T>({
  columns,
  rows,
  getRowId,
  label,
  defaultSort = null,
  sort: sortProp,
  onSortChange,
  manualSort,
  selectable,
  selectedIds,
  onSelectedIdsChange,
  bulkActions,
  rowActions,
  getRowLabel,
  loading,
  empty,
  columnToggle = true,
  toolbar,
  maxHeightClass = "max-h-[560px]",
  mobileStatus = "aside",
  mobileFieldLimit = 3,
  tableFrom = "2xl",
  className,
}: DataTableProps<T>) {
  const uid = useId();
  const [sortState, setSortState] = useState<SortState | null>(defaultSort);
  const sort = sortProp !== undefined ? sortProp : sortState;
  const [hidden, setHidden] = useState<Set<string>>(
    () => new Set(columns.filter((c) => c.defaultHidden).map((c) => c.id)),
  );
  const [selState, setSelState] = useState<Set<string>>(new Set());
  const selected = selectedIds ?? selState;
  const setSelected = (next: Set<string>) => {
    if (!selectedIds) setSelState(next);
    onSelectedIdsChange?.(next);
  };

  const visible = columns.filter((c) => !hidden.has(c.id));
  const toggleable = columns.filter((c) => c.hideable !== false);
  const sorted = useMemo(() => {
    if (manualSort || !sort) return [...rows];
    const col = columns.find((c) => c.id === sort.columnId);
    return col?.sortValue ? sortRows(rows, sort, (r) => col.sortValue?.(r)) : [...rows];
  }, [rows, sort, columns, manualSort]);

  const ids = sorted.map(getRowId);
  const allSelected = ids.length > 0 && ids.every((id) => selected.has(id));
  const someSelected = !allSelected && ids.some((id) => selected.has(id));
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(ids));
  const toggleRow = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };
  const changeSort = (columnId: string) => {
    const next = nextSort(sort, columnId);
    if (sortProp === undefined) setSortState(next);
    onSortChange?.(next);
  };
  const rowLabel = (row: T) => getRowLabel?.(row) ?? getRowId(row);

  const colSpan = visible.length + (selectable ? 1 : 0) + (rowActions ? 1 : 0);
  const showEmpty = !loading && sorted.length === 0;
  const titleCol = columns.find((c) => c.mobile === "title") ?? columns[0];
  const statusCol = columns.find((c) => c.mobile === "status");
  const fieldCols = columns.filter((c) => c.mobile === "field" && !hidden.has(c.id)).slice(0, mobileFieldLimit);
  const selectedList = [...selected].filter((id) => ids.includes(id));
  const [scrollRef, scrolls] = useOverflows<HTMLDivElement>();

  return (
    <div
      className={cn("@container flex w-full min-w-0 flex-col gap-3", className)}
      data-table-from={tableFrom}
    >
      {(columnToggle && toggleable.length > 0) || toolbar ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">{toolbar}</div>
          {columnToggle && toggleable.length > 0 ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  iconLeft={<Columns3 aria-hidden="true" size={16} />}
                >
                  Columns
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuLabel>Show columns</DropdownMenuLabel>
                {toggleable.map((c) => (
                  <DropdownMenuCheckboxItem
                    key={c.id}
                    checked={!hidden.has(c.id)}
                    onSelect={(e) => e.preventDefault()}
                    onCheckedChange={(on) => {
                      const next = new Set(hidden);
                      if (on) next.delete(c.id);
                      else next.add(c.id);
                      setHidden(next);
                    }}
                  >
                    {c.header}
                  </DropdownMenuCheckboxItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={() =>
                    setHidden(new Set(columns.filter((c) => c.defaultHidden).map((c) => c.id)))
                  }
                >
                  Reset Columns
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      ) : null}

      {selectable && selectedList.length > 0 ? (
        <div
          role="region"
          aria-label="Bulk actions"
          className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-orange-tint-100 px-4 py-2"
        >
          <p className="t-body-strong text-ink" aria-live="polite">
            {selectedList.length} selected
          </p>
          {bulkActions?.(selectedList)}
          <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
            Clear selection
          </Button>
        </div>
      ) : null}

      {/* Desktop and tablet: real table. */}
      <div
        ref={scrollRef}
        data-testid="table-view"
        // WCAG 2.1.1 (axe scrollable-region-focusable): while the table overflows its box, the box is a named,
        // focusable region so keyboard users can scroll it even when the cells hold no focusable control.
        {...(scrolls ? { role: "region", tabIndex: 0, "aria-label": `${label} (scrollable)` } : {})}
        className={cn(
          scrolls && focusRing,
          // `relative`: absolutely positioned descendants (sr-only text in cells) are contained by the scroll box
          // instead of the page, so they can't widen the document past the viewport.
          "relative hidden overflow-auto rounded-lg border border-line bg-surface",
          VIEW[tableFrom].table,
          maxHeightClass,
        )}
      >
        <table
          aria-label={label}
          aria-busy={loading || undefined}
          className="w-full border-collapse text-left"
        >
          <thead className="sticky top-0 z-10 bg-slate-teal-25">
            <tr>
              {selectable ? (
                <th scope="col" className="w-12 px-4 py-3">
                  <RowCheck
                    label="Select all rows"
                    checked={allSelected}
                    indeterminate={someSelected}
                    onChange={toggleAll}
                    disabled={loading || ids.length === 0}
                  />
                </th>
              ) : null}
              {visible.map((c) => {
                const active = sort?.columnId === c.id;
                return (
                  <th
                    key={c.id}
                    scope="col"
                    aria-sort={
                      c.sortValue
                        ? active
                          ? sort?.direction === "asc"
                            ? "ascending"
                            : "descending"
                          : "none"
                        : undefined
                    }
                    className={cn(
                      "t-label-caps px-4 py-3 whitespace-nowrap text-ink-muted",
                      alignCls[c.align ?? "left"],
                      c.showFrom && SHOW_FROM[c.showFrom],
                    )}
                  >
                    {c.sortValue ? (
                      <button
                        type="button"
                        onClick={() => changeSort(c.id)}
                        className={cn(
                          "-mx-2 inline-flex min-h-8 items-center gap-1 rounded-sm px-2 uppercase hover:text-ink",
                          focusRing,
                          c.align === "right" && "flex-row-reverse",
                        )}
                      >
                        {c.header}
                        <SortIcon active={active} direction={sort?.direction} />
                      </button>
                    ) : (
                      c.header
                    )}
                  </th>
                );
              })}
              {rowActions ? (
                <th scope="col" className="px-4 py-3">
                  <span className="sr-only">Actions</span>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <SkeletonTableRows rows={5} columns={colSpan} />
            ) : showEmpty ? (
              <tr>
                <td colSpan={colSpan} className="p-6">
                  {empty}
                </td>
              </tr>
            ) : (
              sorted.map((row) => {
                const id = getRowId(row);
                const isSel = selected.has(id);
                return (
                  <tr
                    key={id}
                    data-selected={isSel || undefined}
                    className={cn(
                      "border-t border-line",
                      isSel ? "bg-orange-tint-100" : "hover:bg-slate-teal-25",
                    )}
                  >
                    {selectable ? (
                      <td className="w-12 px-4 py-3">
                        <RowCheck
                          label={`Select ${rowLabel(row)}`}
                          checked={isSel}
                          onChange={() => toggleRow(id)}
                        />
                      </td>
                    ) : null}
                    {visible.map((c) => (
                      <td
                        key={c.id}
                        className={cn(
                          "t-body px-4 py-3 text-ink",
                          alignCls[c.align ?? "left"],
                          c.showFrom && SHOW_FROM[c.showFrom],
                        )}
                      >
                        {c.cell(row)}
                      </td>
                    ))}
                    {rowActions ? (
                      <td className="px-4 py-3 text-right">{rowActions(row)}</td>
                    ) : null}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Narrow (below `tableFrom`): card list. Tables never scroll the page. */}
      <div data-testid="card-view" className={VIEW[tableFrom].cards}>
        {loading ? (
          <LoadingRegion>
            <ul className="flex flex-col gap-3">
              {Array.from({ length: 3 }, (_, i) => (
                <li key={i} className="rounded-lg border border-line bg-surface p-4">
                  <Skeleton className="h-4 w-1/3" />
                  <Skeleton className="mt-3 h-4 w-3/4" />
                  <Skeleton className="mt-2 h-4 w-1/2" />
                </li>
              ))}
            </ul>
          </LoadingRegion>
        ) : showEmpty ? (
          empty
        ) : (
          <ul aria-label={label} className="flex flex-col gap-3">
            {selectable ? (
              <li className="px-1">
                <RowCheck
                  label="Select all rows"
                  checked={allSelected}
                  indeterminate={someSelected}
                  onChange={toggleAll}
                  text="Select all"
                  idPrefix={uid}
                />
              </li>
            ) : null}
            {sorted.map((row) => {
              const id = getRowId(row);
              const isSel = selected.has(id);
              return (
                <li
                  key={id}
                  data-selected={isSel || undefined}
                  className={cn(
                    "rounded-lg border border-line p-4 shadow-card",
                    isSel ? "bg-orange-tint-100" : "bg-surface",
                  )}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      {selectable ? (
                        <RowCheck
                          label={`Select ${rowLabel(row)}`}
                          checked={isSel}
                          onChange={() => toggleRow(id)}
                          card
                        />
                      ) : null}
                      <div className="t-body-strong min-w-0 flex-1 text-ink" data-testid="card-title">
                        {titleCol?.cell(row)}
                      </div>
                    </div>
                    {statusCol && mobileStatus === "aside" ? (
                      <div className="shrink-0">{statusCol.cell(row)}</div>
                    ) : null}
                  </div>
                  {statusCol && mobileStatus === "below" ? (
                    <div className="mt-3 min-w-0" data-testid="card-status">
                      {statusCol.cell(row)}
                    </div>
                  ) : null}
                  {(() => {
                    // A field whose cell renders nothing (null, false, "") is left off the card, not shown as an
                    // empty row (UX-32).
                    const fields = fieldCols.flatMap((c) => {
                      const v = c.cell(row);
                      return v === null || v === undefined || v === false || v === "" ? [] : [{ c, v }];
                    });
                    return fields.length > 0 ? (
                      <dl className="mt-3 grid grid-cols-1 gap-1">
                        {fields.map(({ c, v }) => (
                          <div key={c.id} className="flex justify-between gap-3">
                            <dt className="t-small text-ink-muted">{c.header}</dt>
                            <dd className="t-body text-right text-ink">{v}</dd>
                          </div>
                        ))}
                      </dl>
                    ) : null;
                  })()}
                  {rowActions ? (
                    <div className="mt-3 flex justify-end">{rowActions(row)}</div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

function SortIcon({
  active,
  direction,
}: {
  active: boolean;
  direction: "asc" | "desc" | undefined;
}) {
  if (!active) return <ChevronsUpDown aria-hidden="true" size={14} className="text-ink-subtle" />;
  return direction === "asc" ? (
    <ArrowUp aria-hidden="true" size={14} />
  ) : (
    <ArrowDown aria-hidden="true" size={14} />
  );
}

function RowCheck({
  label,
  checked,
  indeterminate,
  onChange,
  disabled,
  text,
  idPrefix,
  card,
}: {
  label: string;
  checked: boolean;
  indeterminate?: boolean;
  onChange: () => void;
  disabled?: boolean;
  text?: string;
  idPrefix?: string;
  /** On a card: a 44 px hit area (A11Y-06), whatever the viewport. */
  card?: boolean;
}) {
  const input = (
    <input
      type="checkbox"
      aria-label={text ? undefined : label}
      id={idPrefix ? `${idPrefix}-all` : undefined}
      checked={checked}
      disabled={disabled}
      ref={(el) => {
        if (el) el.indeterminate = Boolean(indeterminate);
      }}
      onChange={onChange}
      className={cn("shrink-0 cursor-pointer rounded-sm accent-ink", card || text ? "size-6" : "size-5", focusRing)}
    />
  );
  // A11Y-06: on cards (and in a table below md, A11Y-6) the row checkbox gets a 44 px hit area (the label) without
  // moving the layout.
  if (!text) {
    return (
      <label
        className={cn(
          "shrink-0 cursor-pointer",
          // A11Y-6: a table shown below md (a low `tableFrom`) gets the same 44 px hit area; from md the label adds no box.
          card
            ? "-m-2.5 flex size-11 items-center justify-center"
            : "max-md:-m-2.5 max-md:flex max-md:size-11 max-md:items-center max-md:justify-center md:contents",
        )}
      >
        {input}
      </label>
    );
  }
  return (
    <label className="t-body inline-flex min-h-11 items-center gap-3 text-ink">
      {input}
      {text}
    </label>
  );
}
