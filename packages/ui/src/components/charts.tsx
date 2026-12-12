"use client";
import { useId, type ReactNode } from "react";
import { cn } from "../cn";
import { barPercent, linePoints, niceMax } from "../lib/charts";
import { LoadingRegion, Skeleton } from "./skeleton";
import { EmptyState, ErrorState } from "./states";
import { focusRing } from "./ui-classes";

const defaultFormat = (n: number) => n.toLocaleString("en-US");

interface ChartStateProps {
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  emptyText?: string;
}

function ChartFrame({
  title,
  description,
  children,
  className,
  headingLevel = 3,
  testId,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
  className?: string | undefined;
  headingLevel?: 2 | 3 | 4;
  testId: string;
}) {
  const id = useId();
  const H = `h${headingLevel}` as "h2" | "h3" | "h4";
  return (
    <figure
      aria-labelledby={`${id}-t`}
      className={cn("@container m-0 flex min-w-0 flex-col gap-3", className)}
      data-testid={testId}
    >
      <figcaption className="flex flex-col gap-0.5">
        <H id={`${id}-t`} className="t-body-strong text-ink">
          {title}
        </H>
        {description ? <span className="t-small text-ink-muted">{description}</span> : null}
      </figcaption>
      {children}
    </figure>
  );
}

function chartState(
  title: string,
  s: ChartStateProps,
  className: string | undefined,
  empty: boolean,
) {
  if (s.loading)
    return (
      <LoadingRegion label={`Loading ${title.toLowerCase()}`} className={className}>
        <Skeleton className="h-40 w-full" />
      </LoadingRegion>
    );
  if (s.error)
    return (
      <ErrorState
        title={`${title} could not load`}
        message={s.error}
        headingLevel={3}
        {...(s.onRetry ? { onRetry: s.onRetry } : {})}
        {...(className ? { className } : {})}
      />
    );
  if (empty)
    return (
      <EmptyState
        title={title}
        description={s.emptyText ?? "No data for this period yet."}
        headingLevel={3}
        {...(className ? { className } : {})}
      />
    );
  return null;
}

/* ------------------------------------------------------------------ BarChart */
export interface BarDatum {
  label: string;
  value: number;
  /** Optional link (e.g. the ticket list filtered by this category). */
  href?: string;
}

export interface BarChartProps extends ChartStateProps {
  title: string;
  description?: ReactNode;
  data: readonly BarDatum[];
  /** Formats values (counts by default; pass a money formatter for minor units). */
  formatValue?: (n: number) => string;
  headingLevel?: 2 | 3 | 4;
  className?: string;
}

/**
 * Horizontal bar chart (07 "Tickets by category", 06 §2 KPI rows, WF-099 payment status counts). Built as a list:
 * each row is the label, a bar and the value as text, so it reads in order without the graphic and wraps at
 * 375 px. Bars use `slate-teal-700` (≥ 3:1 against the surface, WCAG 1.4.11); no orange (spec 02 orange budget).
 */
export function BarChart({
  title,
  description,
  data,
  formatValue = defaultFormat,
  headingLevel,
  className,
  ...state
}: BarChartProps) {
  const s = chartState(title, state, className, data.length === 0);
  if (s) return s;
  const max = niceMax(Math.max(0, ...data.map((d) => d.value)));
  return (
    <ChartFrame
      title={title}
      description={description}
      className={className}
      testId="bar-chart"
      {...(headingLevel ? { headingLevel } : {})}
    >
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {data.map((d) => {
          const pct = barPercent(d.value, max);
          const labelEl = d.href ? (
            <a
              href={d.href}
              className={cn("rounded-sm text-ink underline-offset-2 hover:underline", focusRing)}
            >
              {d.label}
            </a>
          ) : (
            d.label
          );
          return (
            <li
              key={d.label}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 @xl:grid-cols-[minmax(8rem,12rem)_minmax(0,1fr)_auto]"
            >
              <span className="t-small min-w-0 text-ink [overflow-wrap:anywhere]">
                {labelEl}
                <span className="sr-only">: </span>
              </span>
              <span
                aria-hidden="true"
                className="col-span-2 row-start-2 h-3 min-w-0 overflow-hidden rounded-sm bg-neutral-100 @xl:col-span-1 @xl:row-start-auto"
              >
                <span
                  className="block h-full rounded-sm bg-slate-teal-700"
                  style={{ width: `${pct}%` }}
                />
              </span>
              <span className="t-small col-start-2 row-start-1 text-right font-semibold text-ink tabular-nums @xl:col-start-auto @xl:row-start-auto">
                {formatValue(d.value)}
              </span>
            </li>
          );
        })}
      </ul>
    </ChartFrame>
  );
}

/* ----------------------------------------------------------------- LineChart */
export interface LineSeries {
  name: string;
  /** One value per x label; null = no data for that point. */
  values: readonly (number | null)[];
}

export interface LineChartProps extends ChartStateProps {
  title: string;
  description?: ReactNode;
  /** X axis labels ("Jun", "Jul", … or "24 Nov"). */
  xLabels: readonly string[];
  /** At most two series: the first is the primary line (brand orange, solid), the second dashed slate teal. */
  series: readonly [LineSeries] | readonly [LineSeries, LineSeries];
  formatValue?: (n: number) => string;
  headingLevel?: 2 | 3 | 4;
  className?: string;
}

const SERIES_STYLE = [
  {
    stroke: "stroke-brand-orange",
    dash: undefined,
    swatch: "border-brand-orange border-solid",
    line: "Solid line",
  },
  {
    stroke: "stroke-slate-teal-700",
    dash: "6 4",
    swatch: "border-slate-teal-700 border-dashed",
    line: "Dashed line",
  },
] as const;

/**
 * Line chart (07 "Volume trend", WF-099 "Invoiced vs Cleared"). Tokens per tokens.json: the primary line is brand
 * orange, the second series a dashed `slate-teal-700` line, so series differ by pattern as well as colour; the
 * legend names both. The SVG is decorative to assistive tech; the same numbers are in a data table behind a
 * native "Show data table" disclosure (keyboard-operable, open for everyone who needs exact values).
 */
export function LineChart({
  title,
  description,
  xLabels,
  series,
  formatValue = defaultFormat,
  headingLevel,
  className,
  ...state
}: LineChartProps) {
  const allValues = series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  const s = chartState(title, state, className, xLabels.length === 0 || allValues.length === 0);
  if (s) return s;
  const max = niceMax(Math.max(0, ...allValues));
  const W = 600;
  const H = 200;
  return (
    <ChartFrame
      title={title}
      description={description}
      className={className}
      testId="line-chart"
      {...(headingLevel ? { headingLevel } : {})}
    >
      <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0" aria-label="Legend">
        {series.map((ser, i) => (
          <li key={ser.name} className="t-small inline-flex items-center gap-2 text-ink">
            <span
              aria-hidden="true"
              className={cn("inline-block w-6 border-t-2", SERIES_STYLE[i]!.swatch)}
            />
            {ser.name}
            <span className="sr-only"> ({SERIES_STYLE[i]!.line})</span>
          </li>
        ))}
      </ul>
      <div className="flex min-w-0 gap-2" aria-hidden="true">
        <div className="t-small flex flex-col justify-between py-0.5 text-right text-ink-muted tabular-nums">
          <span>{formatValue(max)}</span>
          <span>{formatValue(0)}</span>
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            preserveAspectRatio="none"
            className="h-40 w-full overflow-visible rounded-sm border-b border-l border-line-strong @3xl:h-52"
            focusable="false"
          >
            <line
              x1="0"
              y1={H / 2}
              x2={W}
              y2={H / 2}
              className="stroke-line"
              strokeWidth="1"
              vectorEffect="non-scaling-stroke"
            />
            {series.map((ser, i) => (
              <polyline
                key={ser.name}
                points={linePoints(ser.values, max, W, H)}
                fill="none"
                strokeWidth="2.5"
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
                className={SERIES_STYLE[i]!.stroke}
                {...(SERIES_STYLE[i]!.dash ? { strokeDasharray: SERIES_STYLE[i]!.dash } : {})}
              />
            ))}
          </svg>
          <div className="t-small flex justify-between gap-1 text-ink-muted">
            {xLabels.map((x, i) => (
              <span
                key={`${x}-${i}`}
                className={cn(
                  "min-w-0 truncate",
                  // Below 448 px of chart width only the first, middle and last labels fit.
                  i !== 0 &&
                    i !== xLabels.length - 1 &&
                    i !== Math.floor((xLabels.length - 1) / 2) &&
                    "@max-md:hidden",
                )}
              >
                {x}
              </span>
            ))}
          </div>
        </div>
      </div>
      <details className="t-small text-ink">
        <summary
          className={cn(
            "inline-flex min-h-10 cursor-pointer items-center rounded-sm font-semibold text-ink underline-offset-2 hover:underline max-md:min-h-11",
            focusRing,
          )}
        >
          Show data table
        </summary>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <caption className="sr-only">{title}</caption>
            <thead>
              <tr>
                <th scope="col" className="border-b border-line py-1 pr-3 font-semibold">
                  Period
                </th>
                {series.map((ser) => (
                  <th
                    key={ser.name}
                    scope="col"
                    className="border-b border-line py-1 pr-3 text-right font-semibold"
                  >
                    {ser.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {xLabels.map((x, i) => (
                <tr key={`${x}-${i}`}>
                  <th scope="row" className="border-b border-line py-1 pr-3 font-normal">
                    {x}
                  </th>
                  {series.map((ser) => {
                    const v = ser.values[i];
                    return (
                      <td
                        key={ser.name}
                        className="border-b border-line py-1 pr-3 text-right tabular-nums"
                      >
                        {v === null || v === undefined ? "—" : formatValue(v)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </ChartFrame>
  );
}

/* ---------------------------------------------------------- ColumnPairChart */
export interface ColumnPairDatum {
  /** Period label on the x axis ("W47"). */
  label: string;
  /** One value per series, in `series` order. */
  values: readonly [number, number];
}

export interface ColumnPairChartProps extends ChartStateProps {
  title: string;
  description?: ReactNode;
  /** The two series names in order: the first is `slate-teal-700`, the second brand orange (WF-070 legend). */
  series: readonly [string, string];
  data: readonly ColumnPairDatum[];
  formatValue?: (n: number) => string;
  headingLevel?: 2 | 3 | 4;
  className?: string;
}

const PAIR_FILL = ["bg-slate-teal-700", "bg-brand-orange"] as const;

/**
 * Grouped column chart, two series per period (WF-070 "On-time Performance": on time vs delayed per week). Tokens as
 * the wireframe: first series `slate-teal-700`, second brand orange (adjacent-pair CVD ΔE ≥ 15, both ≥ 3:1 on the
 * surface). Thin columns with 4 px rounded tops on one baseline and a 2 px gap; the legend names both series; hovering
 * a period shows both values; the numbers are also in a "Show data table" disclosure, so nothing depends on colour or
 * hover. The plot is decorative to assistive tech.
 */
export function ColumnPairChart({
  title,
  description,
  series,
  data,
  formatValue = defaultFormat,
  headingLevel,
  className,
  ...state
}: ColumnPairChartProps) {
  const s = chartState(title, state, className, data.length === 0);
  if (s) return s;
  const max = niceMax(Math.max(0, ...data.flatMap((d) => d.values)));
  return (
    <ChartFrame
      title={title}
      description={description}
      className={className}
      testId="column-pair-chart"
      {...(headingLevel ? { headingLevel } : {})}
    >
      <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0" aria-label="Legend">
        {series.map((name, i) => (
          <li key={name} className="t-small inline-flex items-center gap-2 text-ink">
            <span aria-hidden="true" className={cn("inline-block size-2.5 rounded-sm", PAIR_FILL[i])} />
            {name}
          </li>
        ))}
      </ul>
      <div className="flex min-w-0 gap-2" aria-hidden="true">
        <div className="t-small flex h-40 flex-col justify-between text-right text-ink-muted tabular-nums @3xl:h-48">
          <span>{formatValue(max)}</span>
          <span>{formatValue(0)}</span>
        </div>
        <div className="flex min-w-0 flex-1 gap-2">
          {data.map((d) => (
            <div key={d.label} className="group relative flex min-w-0 flex-1 flex-col items-center gap-1.5">
              <div className="flex h-40 w-full items-end justify-center gap-0.5 border-b border-line-strong @3xl:h-48">
                {d.values.map((v, i) => (
                  <span
                    key={series[i]}
                    data-series={i}
                    className={cn("block w-2/5 max-w-8 rounded-t-[4px]", PAIR_FILL[i])}
                    style={{ height: `${barPercent(v, max)}%` }}
                  />
                ))}
              </div>
              <span className="t-small min-w-0 truncate text-ink-muted">{d.label}</span>
              <span className="t-small pointer-events-none absolute top-0 left-1/2 z-10 hidden -translate-x-1/2 rounded-sm border border-line bg-surface-raised px-2 py-1 whitespace-nowrap text-ink shadow-raised group-hover:block">
                <span className="font-semibold">{d.label}</span> · {series[0]} {formatValue(d.values[0])} · {series[1]}{" "}
                {formatValue(d.values[1])}
              </span>
            </div>
          ))}
        </div>
      </div>
      <details className="t-small text-ink">
        <summary
          className={cn(
            "inline-flex min-h-10 cursor-pointer items-center rounded-sm font-semibold text-ink underline-offset-2 hover:underline max-md:min-h-11",
            focusRing,
          )}
        >
          Show data table
        </summary>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <caption className="sr-only">{title}</caption>
            <thead>
              <tr>
                <th scope="col" className="border-b border-line py-1 pr-3 font-semibold">
                  Period
                </th>
                {series.map((name) => (
                  <th key={name} scope="col" className="border-b border-line py-1 pr-3 text-right font-semibold">
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.map((d) => (
                <tr key={d.label}>
                  <th scope="row" className="border-b border-line py-1 pr-3 font-normal">
                    {d.label}
                  </th>
                  {d.values.map((v, i) => (
                    <td key={series[i]} className="border-b border-line py-1 pr-3 text-right tabular-nums">
                      {formatValue(v)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </ChartFrame>
  );
}
