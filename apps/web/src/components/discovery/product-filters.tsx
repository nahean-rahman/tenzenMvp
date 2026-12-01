"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useOptimistic, useState, useTransition, type ReactNode } from "react";
import Link from "@/components/link";
import {
  ActiveFilterChips,
  FacetFilterPanel,
  FilterSheet,
  NoResultsState,
  ResultsSummary,
  SortSelect,
  type ActiveFilter,
  type FacetChange,
  type FacetGroup,
} from "@tenzen/ui";

/** A facet group plus the URL parameter(s) it writes (CATL-02 query names). */
export type FilterGroupSpec =
  | (Extract<FacetGroup, { kind: "checkbox" }> & { param: string })
  | (Extract<FacetGroup, { kind: "radio" }> & { param: string })
  | (Extract<FacetGroup, { kind: "range" }> & {
      minParam: string;
      maxParam: string;
      /** URL value = shown value × scale (price: minor units, 100). */
      scale: number;
    });

export interface ProductFiltersProps {
  groups: readonly FilterGroupSpec[];
  /** Labels for the active-filter chips, keyed `param=value` (checkbox / radio) or the range group id. */
  chipLabels: Readonly<Record<string, string>>;
  sortOptions: readonly { value: string; label: string }[];
  /** Current sort value. */
  sort: string;
  /** The sort used when the URL has none; choosing it removes `sort` from the URL (canonical listing). */
  defaultSort: string;
  total: number;
  page: number;
  pageSize: number;
  noun?: string;
  /** Name of the filter landmark (default "Product filters"). */
  label?: string;
  children: ReactNode;
}

function rangeValue(sp: URLSearchParams, param: string, scale: number): number | null {
  const raw = sp.get(param);
  if (raw === null || !/^\d+$/.test(raw)) return null;
  return Number(raw) / scale;
}

/** The groups with `selected` / `min` / `max` read from a query string (the live URL or the staged sheet). */
function withState(groups: readonly FilterGroupSpec[], sp: URLSearchParams): FacetGroup[] {
  return groups.map((g): FacetGroup => {
    const common = { id: g.id, label: g.label, ...(g.defaultOpen ? { defaultOpen: true } : {}) };
    if (g.kind === "checkbox") {
      return {
        kind: "checkbox",
        ...common,
        options: g.options,
        selected: sp.getAll(g.param),
        ...(g.limit ? { limit: g.limit } : {}),
      };
    }
    if (g.kind === "radio") {
      return {
        kind: "radio",
        ...common,
        options: g.options,
        selected: sp.get(g.param),
        ...(g.anyLabel ? { anyLabel: g.anyLabel } : {}),
      };
    }
    return {
      kind: "range",
      ...common,
      min: rangeValue(sp, g.minParam, g.scale),
      max: rangeValue(sp, g.maxParam, g.scale),
      ...(g.prefix ? { prefix: g.prefix } : {}),
      ...(g.suffix ? { suffix: g.suffix } : {}),
      ...(g.decimals !== undefined ? { decimals: g.decimals } : {}),
      ...(g.noun ? { noun: g.noun } : {}),
      ...(g.hint ? { hint: g.hint } : {}),
    };
  });
}

function applyChange(groups: readonly FilterGroupSpec[], sp: URLSearchParams, c: FacetChange) {
  const g = groups.find((x) => x.id === c.groupId);
  if (!g) return;
  if (c.kind === "checkbox" && g.kind === "checkbox") {
    const values = sp.getAll(g.param).filter((v) => v !== c.value);
    if (c.checked) values.push(c.value);
    sp.delete(g.param);
    for (const v of values) sp.append(g.param, v);
  } else if (c.kind === "radio" && g.kind === "radio") {
    if (c.value === null) sp.delete(g.param);
    else sp.set(g.param, c.value);
  } else if (c.kind === "range" && g.kind === "range") {
    const put = (param: string, v: number | null) => {
      if (v === null) sp.delete(param);
      else sp.set(param, String(Math.round(v * g.scale)));
    };
    put(g.minParam, c.min);
    put(g.maxParam, c.max);
  }
}

const filterParams = (groups: readonly FilterGroupSpec[]) =>
  groups.flatMap((g) => (g.kind === "range" ? [g.minParam, g.maxParam] : [g.param]));

/**
 * URL-state filters for a product listing (WF-002 category landing; spec 04 §2): the left facet panel from 768 px, a
 * "Filters (n)" sheet with a sticky Apply below it, active-filter chips with Clear All, the result count and the sort
 * select. Every change rewrites the query string (page reset), so the server re-renders the results; results dim and
 * are `aria-busy` while that happens. Links stay shareable and work without JavaScript once loaded.
 */
export function ProductFilters({
  groups,
  chipLabels,
  sortOptions,
  sort,
  defaultSort,
  total,
  page,
  pageSize,
  noun = "products",
  label = "Product filters",
  children,
}: ProductFiltersProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [staged, setStaged] = useState<URLSearchParams | null>(null);

  // The controls show the requested filters at once (optimistic) while the server renders the new results.
  const [shown, setShown] = useOptimistic(searchParams.toString());
  const current = useMemo(() => new URLSearchParams(shown), [shown]);
  const params = filterParams(groups);

  const navigate = (sp: URLSearchParams) => {
    sp.delete("page");
    const qs = sp.toString();
    startTransition(() => {
      setShown(qs);
      router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    });
  };
  const mutate = (fn: (sp: URLSearchParams) => void) => {
    const sp = new URLSearchParams(current.toString());
    fn(sp);
    navigate(sp);
  };
  const clearAll = () => mutate((sp) => params.forEach((p) => sp.delete(p)));

  const active: ActiveFilter[] = [];
  for (const g of groups) {
    if (g.kind === "range") {
      if (current.get(g.minParam) !== null || current.get(g.maxParam) !== null) {
        active.push({ key: g.id, label: chipLabels[g.id] ?? g.label });
      }
    } else {
      for (const v of current.getAll(g.param)) {
        const key = `${g.param}=${v}`;
        active.push({ key, label: chipLabels[key] ?? v });
      }
    }
  }
  const removeChip = (key: string) =>
    mutate((sp) => {
      const range = groups.find((g) => g.kind === "range" && g.id === key);
      if (range && range.kind === "range") {
        sp.delete(range.minParam);
        sp.delete(range.maxParam);
        return;
      }
      const [param, ...rest] = key.split("=");
      const value = rest.join("=");
      if (!param) return;
      const keep = sp.getAll(param).filter((v) => v !== value);
      sp.delete(param);
      keep.forEach((v) => sp.append(param, v));
    });

  const stagedParams = staged ?? current;
  const stagedActive = params.reduce((n, p) => n + stagedParams.getAll(p).length, 0);

  return (
    <div className="grid grid-cols-1 gap-6 md:grid-cols-[240px_minmax(0,1fr)] lg:grid-cols-[280px_minmax(0,1fr)]">
      <aside className="hidden min-w-0 md:block" aria-label={label}>
        <FacetFilterPanel
          groups={withState(groups, current)}
          onChange={(c) => mutate((sp) => applyChange(groups, sp, c))}
          onClearAll={clearAll}
          activeCount={active.length}
          loading={pending}
          countNoun={noun}
        />
      </aside>
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <ResultsSummary
            page={page}
            pageSize={pageSize}
            total={total}
            noun={noun}
            loading={pending}
          />
          <div className="flex flex-wrap items-center gap-2">
            <FilterSheet
              open={sheetOpen}
              onOpenChange={(o) => {
                setSheetOpen(o);
                setStaged(o ? new URLSearchParams(current.toString()) : null);
              }}
              activeCount={active.length}
              onApply={() => {
                if (staged) navigate(new URLSearchParams(staged.toString()));
              }}
              onClearAll={() =>
                setStaged((s) => {
                  const sp = new URLSearchParams((s ?? current).toString());
                  params.forEach((p) => sp.delete(p));
                  return sp;
                })
              }
            >
              <FacetFilterPanel
                hideTitle
                groups={withState(groups, stagedParams)}
                onChange={(c) =>
                  setStaged((s) => {
                    const sp = new URLSearchParams((s ?? current).toString());
                    applyChange(groups, sp, c);
                    return sp;
                  })
                }
                activeCount={stagedActive}
                countNoun={noun}
              />
            </FilterSheet>
            <SortSelect
              options={sortOptions}
              value={sort}
              onValueChange={(v) =>
                mutate((sp) => {
                  if (v && v !== defaultSort) sp.set("sort", v);
                  else sp.delete("sort");
                })
              }
            />
          </div>
        </div>
        {/*
         * Always mounted (A11Y-01): when the last chip or Clear All is removed, focus moves to this region (its
         * "No filters applied" text) instead of falling to <body>. Visually hidden while there is no filter.
         */}
        <ActiveFilterChips
          filters={active}
          onRemove={removeChip}
          onClearAll={clearAll}
          {...(active.length ? {} : { className: "sr-only" })}
        />
        <div
          aria-busy={pending || undefined}
          className={pending ? "opacity-60 transition-opacity" : "transition-opacity"}
          data-testid="results-region"
        >
          {children}
        </div>
      </div>
    </div>
  );
}

/** Filtered empty state (spec 04 §2): names the search words, and Clear Filters removes every filter parameter. */
export function FilteredEmpty({
  params,
  suggestions,
  alternative,
  noun = "products",
  query,
}: {
  params: readonly string[];
  suggestions?: readonly { label: string; href: string }[];
  alternative?: ReactNode;
  noun?: string;
  /** The search words, so the title reads "No products match “…” with these filters". */
  query?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [, startTransition] = useTransition();
  return (
    <NoResultsState
      {...(query ? { query } : {})}
      noun={noun}
      hasFilters
      onClearFilters={() => {
        const sp = new URLSearchParams(searchParams.toString());
        params.forEach((p) => sp.delete(p));
        sp.delete("page");
        const qs = sp.toString();
        startTransition(() => router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
      }}
      {...(suggestions ? { suggestions } : {})}
      {...(alternative ? { alternative } : {})}
      headingLevel={3}
      linkComponent={Link}
    />
  );
}
