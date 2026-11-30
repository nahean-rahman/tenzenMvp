/** Page numbers to render: always first and last, a window around the current page, ellipsis ("gap") between. */
export type PageItem = number | "gap";

export function pageWindow(page: number, pageCount: number, siblings = 1): PageItem[] {
  if (pageCount <= 0) return [];
  const current = Math.min(Math.max(1, page), pageCount);
  const total = siblings * 2 + 5; // first, last, current, 2 gaps
  if (pageCount <= total) return Array.from({ length: pageCount }, (_, i) => i + 1);
  const left = Math.max(current - siblings, 2);
  const right = Math.min(current + siblings, pageCount - 1);
  const items: PageItem[] = [1];
  if (left > 2) items.push("gap");
  else for (let p = 2; p < left; p++) items.push(p);
  for (let p = left; p <= right; p++) items.push(p);
  if (right < pageCount - 1) items.push("gap");
  else for (let p = right + 1; p < pageCount; p++) items.push(p);
  items.push(pageCount);
  return items;
}
