// BR-ACC-16 (B-64 (a), approved D-31; FF_UNIT_PREFERENCE): the buyer's metric / imperial display preference, "applied
// only where a value is stored with a convertible unit". Pure functions, safe on the server and in the browser.
//   * Only the display changes: stored values, inquiry / order quantities and API writes keep the supplier's unit.
//   * A unit converts only when it is a known mass, length, area or volume unit of the other system. Counted units
//     (pc, pair, set, dozen, roll, carton, bag, …) and unknown units stay exactly as stored.
//   * No preference (a guest, or the flag off) = no conversion.
import type { UnitLabel } from "@tenzen/ui";

export type UnitSystem = "metric" | "imperial";
type Dimension = "mass" | "length" | "area" | "volume";

interface UnitDef {
  key: string;
  system: UnitSystem;
  dim: Dimension;
  /** Size in the dimension's SI-style base: kg, m, m², litre. */
  base: number;
  label: UnitLabel;
}

const DEFS: readonly UnitDef[] = [
  { key: "g", system: "metric", dim: "mass", base: 0.001, label: { one: "g", other: "g" } },
  { key: "kg", system: "metric", dim: "mass", base: 1, label: { one: "kg", other: "kg" } },
  {
    key: "metric ton",
    system: "metric",
    dim: "mass",
    base: 1000,
    label: { one: "Metric ton", other: "Metric tons" },
  },
  {
    key: "oz",
    system: "imperial",
    dim: "mass",
    base: 0.028349523125,
    label: { one: "oz", other: "oz" },
  },
  {
    key: "lb",
    system: "imperial",
    dim: "mass",
    base: 0.45359237,
    label: { one: "lb", other: "lb" },
  },
  { key: "cm", system: "metric", dim: "length", base: 0.01, label: { one: "cm", other: "cm" } },
  { key: "m", system: "metric", dim: "length", base: 1, label: { one: "Metre", other: "Metres" } },
  { key: "in", system: "imperial", dim: "length", base: 0.0254, label: { one: "in", other: "in" } },
  { key: "ft", system: "imperial", dim: "length", base: 0.3048, label: { one: "ft", other: "ft" } },
  {
    key: "yard",
    system: "imperial",
    dim: "length",
    base: 0.9144,
    label: { one: "Yard", other: "Yards" },
  },
  { key: "sqm", system: "metric", dim: "area", base: 1, label: { one: "m²", other: "m²" } },
  {
    key: "sq ft",
    system: "imperial",
    dim: "area",
    base: 0.09290304,
    label: { one: "sq ft", other: "sq ft" },
  },
  { key: "ml", system: "metric", dim: "volume", base: 0.001, label: { one: "ml", other: "ml" } },
  { key: "l", system: "metric", dim: "volume", base: 1, label: { one: "Litre", other: "Litres" } },
  {
    key: "fl oz",
    system: "imperial",
    dim: "volume",
    base: 0.0295735295625,
    label: { one: "fl oz", other: "fl oz" },
  },
  {
    key: "gal",
    system: "imperial",
    dim: "volume",
    base: 3.785411784,
    label: { one: "Gallon", other: "Gallons" },
  },
];
const BY_KEY = new Map(DEFS.map((d) => [d.key, d]));

/** Stored spellings → canonical key (case-insensitive, trimmed). */
const ALIASES: Record<string, string> = {
  gram: "g",
  grams: "g",
  gm: "g",
  kgs: "kg",
  kilogram: "kg",
  kilograms: "kg",
  t: "metric ton",
  ton: "metric ton",
  tonne: "metric ton",
  tonnes: "metric ton",
  "metric tons": "metric ton",
  mt: "metric ton",
  ounce: "oz",
  ounces: "oz",
  lbs: "lb",
  pound: "lb",
  pounds: "lb",
  centimetre: "cm",
  centimeter: "cm",
  cms: "cm",
  metre: "m",
  meter: "m",
  metres: "m",
  meters: "m",
  mtr: "m",
  inch: "in",
  inches: "in",
  foot: "ft",
  feet: "ft",
  yd: "yard",
  yds: "yard",
  yards: "yard",
  m2: "sqm",
  "m²": "sqm",
  "sq m": "sqm",
  "square metre": "sqm",
  "square meter": "sqm",
  sqft: "sq ft",
  ft2: "sq ft",
  "ft²": "sq ft",
  "square foot": "sq ft",
  "square feet": "sq ft",
  millilitre: "ml",
  milliliter: "ml",
  litre: "l",
  liter: "l",
  litres: "l",
  liters: "l",
  ltr: "l",
  "fl. oz": "fl oz",
  "fluid ounce": "fl oz",
  gallon: "gal",
  gallons: "gal",
};

/** The unit each stored unit shows as in the other system. */
const TARGET: Record<string, string> = {
  g: "oz",
  kg: "lb",
  "metric ton": "lb",
  oz: "g",
  lb: "kg",
  cm: "in",
  m: "yard",
  in: "cm",
  ft: "m",
  yard: "m",
  sqm: "sq ft",
  "sq ft": "sqm",
  ml: "fl oz",
  l: "gal",
  "fl oz": "ml",
  gal: "l",
};

function defOf(unit: string | null | undefined): UnitDef | undefined {
  const u = (unit ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  return BY_KEY.get(u) ?? BY_KEY.get(ALIASES[u] ?? "");
}

/** The unit a stored unit displays as for `system`, or null when it is not converted (counted, unknown, same system). */
export function displayUnitFor(
  unit: string | null | undefined,
  system: UnitSystem | null | undefined,
): UnitDef | null {
  if (!system) return null;
  const from = defOf(unit);
  if (!from || from.system === system) return null;
  return BY_KEY.get(TARGET[from.key]!) ?? null;
}

/** True when `unit` is a mass, length, area or volume unit this module converts. */
export const isConvertibleUnit = (unit: string | null | undefined) => defOf(unit) !== undefined;

/** Display rounding: whole numbers from 100, one decimal from 10, else two decimals (trailing zeros dropped). */
export function roundForDisplay(n: number): number {
  const a = Math.abs(n);
  const places = a >= 100 ? 0 : a >= 10 ? 1 : 2;
  const f = 10 ** places;
  return Math.round(n * f) / f;
}

export interface DisplayQuantity {
  value: number;
  unit: UnitLabel | string;
  /** True when the value was converted from the stored unit (the UI marks it ≈). */
  converted: boolean;
}

/**
 * A stored quantity (e.g. MOQ 500 kg) for display in `system`. Not convertible → the stored value and `fallback`
 * label (the caller's usual label for the stored unit).
 */
export function displayQuantity(
  value: number,
  unit: string | null | undefined,
  system: UnitSystem | null | undefined,
  fallback: UnitLabel | string,
): DisplayQuantity {
  const from = defOf(unit);
  const to = displayUnitFor(unit, system);
  if (!from || !to) return { value, unit: fallback, converted: false };
  return { value: roundForDisplay((value * from.base) / to.base), unit: to.label, converted: true };
}

/**
 * A stored price per unit (minor units, e.g. 250 = $2.50 / kg) as a price per display unit (≈ $1.13 / lb). Rounded to
 * whole minor units; a positive price never rounds down to 0. Null when the unit does not convert.
 */
export function displayUnitPrice(
  minor: number | bigint,
  unit: string | null | undefined,
  system: UnitSystem | null | undefined,
): { minor: number; unit: UnitLabel } | null {
  const from = defOf(unit);
  const to = displayUnitFor(unit, system);
  if (!from || !to) return null;
  const n = Number(minor);
  const out = Math.round((n * to.base) / from.base);
  return { minor: n > 0 ? Math.max(out, 1) : out, unit: to.label };
}
