// Display labels for the roles and notification-template settings screens. Plain module (unit-tested).

/** `admin.finance` → `Admin · Finance`; `support.tickets` → `Support · Tickets`. */
export function areaLabel(area: string): string {
  return area
    .split(".")
    .map((p) => p.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()))
    .join(" · ");
}

/** Keys grouped by area, areas in first-seen order. */
export function groupByArea<T extends { key: string; area: string }>(keys: readonly T[]): [string, T[]][] {
  const out = new Map<string, T[]>();
  for (const k of keys) out.set(k.area, [...(out.get(k.area) ?? []), k]);
  return [...out];
}

/** `order.delivery_confirmed` → `Order · Delivery confirmed`. */
export function eventLabel(key: string): string {
  const [head = key, ...rest] = key.split(".");
  const cap = (s: string) => s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
  return rest.length ? `${cap(head)} · ${cap(rest.join(" "))}` : cap(head);
}
