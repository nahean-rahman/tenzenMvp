export type SortDirection = "asc" | "desc";
export interface SortState {
  columnId: string;
  direction: SortDirection;
}

/** Stable, locale-aware sort. Numbers/bigints/dates compare numerically; null/undefined sort last. */
export function sortRows<T>(
  rows: readonly T[],
  sort: SortState | null,
  getValue: (row: T, columnId: string) => unknown,
): T[] {
  if (!sort) return [...rows];
  const dir = sort.direction === "asc" ? 1 : -1;
  const norm = (v: unknown): number | string | null => {
    if (v == null) return null;
    if (v instanceof Date) return v.getTime();
    if (typeof v === "bigint") return Number(v);
    if (typeof v === "number" || typeof v === "string") return v;
    return String(v);
  };
  return rows
    .map((row, index) => ({ row, index, v: norm(getValue(row, sort.columnId)) }))
    .sort((a, b) => {
      if (a.v === null && b.v === null) return a.index - b.index;
      if (a.v === null) return 1;
      if (b.v === null) return -1;
      const c =
        typeof a.v === "number" && typeof b.v === "number"
          ? a.v - b.v
          : String(a.v).localeCompare(String(b.v), "en", { numeric: true, sensitivity: "base" });
      return c !== 0 ? c * dir : a.index - b.index;
    })
    .map((x) => x.row);
}

export function nextSort(current: SortState | null, columnId: string): SortState | null {
  if (!current || current.columnId !== columnId) return { columnId, direction: "asc" };
  if (current.direction === "asc") return { columnId, direction: "desc" };
  return null;
}
