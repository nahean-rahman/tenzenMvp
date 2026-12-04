// WF-074 audit diff: show minor-unit amount fields (`grossMinor`, `amountMinor`, …) as money when the same object (or
// the entry's top level) records the ISO currency. Masked fields never reach this (they show "Hidden").
import { CURRENCIES, formatMoney, type Currency } from "@tenzen/shared";

const MINOR_FIELD = /minor$/i;

function segments(path: string): (string | number)[] {
  const out: (string | number)[] = [];
  for (const part of path.split(".")) {
    const m = /^([^[]*)((?:\[\d+\])*)$/.exec(part);
    if (!m) return [];
    if (m[1]) out.push(m[1]);
    for (const idx of m[2]?.matchAll(/\[(\d+)\]/g) ?? []) out.push(Number(idx[1]));
  }
  return out;
}

function currencyOf(node: unknown): Currency | null {
  if (!node || typeof node !== "object") return null;
  const c = (node as Record<string, unknown>).currency;
  return typeof c === "string" && (CURRENCIES as readonly string[]).includes(c) ? (c as Currency) : null;
}

/** Money text for a minor-unit amount at `path` in `blob`, or null when the field is not an amount with a currency. */
export function auditMoneyText(blob: unknown, path: string, value: unknown): string | null {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) return null;
  const segs = segments(path);
  const last = segs[segs.length - 1];
  if (typeof last !== "string" || !MINOR_FIELD.test(last)) return null;
  let parent: unknown = blob;
  for (const k of segs.slice(0, -1)) {
    parent = parent && typeof parent === "object" ? (parent as Record<string | number, unknown>)[k] : undefined;
  }
  // A field that names its currency (`netUsdMinor`) is in that currency, whatever the row's own currency is.
  const named = CURRENCIES.find((c) => last.toLowerCase().endsWith(`${c.toLowerCase()}minor`));
  const currency = named ?? currencyOf(parent) ?? currencyOf(blob);
  return currency ? formatMoney({ amountMinor: value, currency }) : null;
}
