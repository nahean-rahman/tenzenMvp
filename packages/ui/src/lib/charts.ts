/**
 * Scale helpers for the simple dashboard charts (WF-058, WF-077, WF-081, WF-099). Pure: no React. Values are plain
 * numbers (counts, or USD minor units the screen formats itself); the charts never convert currency.
 */

/** A "nice" axis maximum ≥ `max`: 1, 2, 2.5 or 5 × 10^n (0 → 1 so empty charts still draw). */
export function niceMax(max: number): number {
  if (!Number.isFinite(max) || max <= 0) return 1;
  const exp = Math.floor(Math.log10(max));
  const base = 10 ** exp;
  for (const m of [1, 2, 2.5, 5, 10]) {
    if (m * base >= max) return m * base;
  }
  return 10 * base;
}

/** Bar length in percent of the axis (0–100), never negative. */
export function barPercent(value: number, axisMax: number): number {
  if (!Number.isFinite(value) || value <= 0 || axisMax <= 0) return 0;
  return Math.min(100, (value / axisMax) * 100);
}

/**
 * SVG polyline points for a series in a `width` × `height` box (y grows downwards). Null values break nothing:
 * they are skipped, so a missing month leaves a gap-free line between its neighbours.
 */
export function linePoints(
  values: readonly (number | null)[],
  axisMax: number,
  width: number,
  height: number,
): string {
  const n = values.length;
  if (n === 0 || axisMax <= 0) return "";
  const step = n === 1 ? 0 : width / (n - 1);
  return values
    .map((v, i) =>
      v === null || !Number.isFinite(v)
        ? null
        : `${round(n === 1 ? width / 2 : i * step)},${round(height - (Math.max(0, v) / axisMax) * height)}`,
    )
    .filter((p): p is string => p !== null)
    .join(" ");
}

const round = (n: number) => Math.round(n * 100) / 100;
