/**
 * Field-level diff of two JSON values (audit `before` / `after`, AUD-02; WF-074). Pure: no React. Objects are
 * flattened to dotted paths (`address.city`, `lines[0].quantity`); arrays of primitives and masked amounts
 * (`{ masked: true }`, ADR-010 item 9) are compared as one leaf.
 */

export type JsonDiffKind = "added" | "removed" | "changed" | "unchanged";

export interface JsonDiffRow {
  path: string;
  kind: JsonDiffKind;
  /** Undefined = the field did not exist on that side. */
  before: unknown;
  after: unknown;
}

const MAX_DEPTH = 8;

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** `{ masked: true }` (with or without a currency) is a masked amount, shown as one value. */
export const isMaskedValue = (v: unknown): boolean => isPlainObject(v) && v.masked === true;

const isLeaf = (v: unknown, depth: number): boolean =>
  depth >= MAX_DEPTH ||
  isMaskedValue(v) ||
  (!isPlainObject(v) && !Array.isArray(v)) ||
  (Array.isArray(v) && v.every((x) => !isPlainObject(x) && !Array.isArray(x)));

function flatten(value: unknown, prefix: string, depth: number, out: Map<string, unknown>) {
  if (isLeaf(value, depth)) {
    out.set(prefix || "(value)", value);
    return;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) out.set(prefix || "(value)", value);
    value.forEach((v, i) => flatten(v, `${prefix}[${i}]`, depth + 1, out));
    return;
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length === 0) out.set(prefix || "(value)", value);
  for (const [k, v] of entries) flatten(v, prefix ? `${prefix}.${k}` : k, depth + 1, out);
}

/** Stable comparison for leaves (key order of masked objects does not matter). */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  return stableStringify(a) === stableStringify(b);
}

function stableStringify(v: unknown): string {
  if (isPlainObject(v)) {
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify(v[k])}`)
      .join(",")}}`;
  }
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`;
  return v === undefined ? "undefined" : JSON.stringify(v);
}

/**
 * Rows in a stable order: the `before` key order first, then keys only `after` has. `before` / `after` of
 * `null` or `undefined` mean "no record" (a create or a delete): every field is then added or removed.
 */
export function jsonDiff(before: unknown, after: unknown): JsonDiffRow[] {
  const b = new Map<string, unknown>();
  const a = new Map<string, unknown>();
  if (before !== null && before !== undefined) flatten(before, "", 0, b);
  if (after !== null && after !== undefined) flatten(after, "", 0, a);
  const paths = [...b.keys(), ...[...a.keys()].filter((k) => !b.has(k))];
  return paths.map((path) => {
    const hasB = b.has(path);
    const hasA = a.has(path);
    const bv = b.get(path);
    const av = a.get(path);
    const kind: JsonDiffKind = !hasB
      ? "added"
      : !hasA
        ? "removed"
        : same(bv, av)
          ? "unchanged"
          : "changed";
    return { path, kind, before: hasB ? bv : undefined, after: hasA ? av : undefined };
  });
}

/** Display text of one side: `"text"` → text, null → "Empty", arrays and objects as compact JSON. */
export function jsonValueText(v: unknown): string {
  if (v === undefined) return "Not present";
  if (v === null) return "Empty";
  if (typeof v === "string") return v === "" ? "Empty" : v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return JSON.stringify(v);
}

/** Path to a readable field name: `shippingAddress.city` → "Shipping address › City". */
export function jsonPathLabel(path: string): string {
  return path
    .split(".")
    .map((seg) => {
      const words = seg
        .replace(/_/g, " ")
        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .toLowerCase()
        .trim();
      return words ? words.charAt(0).toUpperCase() + words.slice(1) : seg;
    })
    .join(" › ");
}
