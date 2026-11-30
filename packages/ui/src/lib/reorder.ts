/** Pure list helpers shared by MediaGalleryEditor (and any reorderable list). No React, no DOM. */

/** Returns a new array with the item at `from` moved to `to` (both clamped). Same reference if nothing moves. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  if (list.length === 0) return [];
  const f = Math.max(0, Math.min(list.length - 1, from));
  const t = Math.max(0, Math.min(list.length - 1, to));
  const next = [...list];
  if (f === t) return next;
  const [item] = next.splice(f, 1);
  next.splice(t, 0, item as T);
  return next;
}

/** Screen-reader sentence for a move, e.g. "Moved jute-bag-front.jpg to position 2 of 5." */
export function describeMove(name: string, to: number, total: number): string {
  return `Moved ${name} to position ${to + 1} of ${total}.`;
}
