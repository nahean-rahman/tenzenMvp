import type { Currency } from "@tenzen/shared";
import { TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../cn";
import { formatCount } from "../lib/discovery";
import { orderTotals } from "../lib/orders";
import { DefaultLink, type LinkComponent } from "./link";
import { Money, RecordId } from "./misc";
import { LoadingRegion, Skeleton, SkeletonText } from "./skeleton";
import { EmptyState, ErrorState } from "./states";

type MinorLike = bigint | number | string;

/** An order line for display (= OrderLine with `unitPrice.amountMinor` / `lineTotal.amountMinor` flattened). */
export interface OrderLineView {
  id: string;
  name: string;
  /** Public product id (PRD-4401); null for a custom quotation item. */
  productId?: string | null;
  href?: string | null;
  /** Short spec text under the name ("500 GSM, white"). */
  description?: string | null;
  quantity: number;
  unit: string;
  unitPriceMinor: MinorLike;
  lineTotalMinor: MinorLike;
  moq?: number | null;
  /** quantity < moq (server-computed). */
  belowMoq?: boolean;
}

export interface OrderLinesTableProps {
  lines: readonly OrderLineView[];
  currency: Currency;
  /** Accessible name / caption, e.g. "Items in ORD-24018". */
  label: string;
  /** Show the caption visibly (default: screen readers only, the card heading usually names it). */
  showCaption?: boolean;
  /** Totals block (default true). */
  showTotals?: boolean;
  /** Server totals win over the computed preview (BR-QT-08 style: the server stores the total). */
  subtotalMinor?: MinorLike | null;
  totalMinor?: MinorLike | null;
  /** Shipping in minor units; 0 shows the amount with `shippingNote` (D6: "per agreed incoterm"). Omit to hide the row. */
  shippingMinor?: MinorLike | null;
  shippingLabel?: string;
  shippingNote?: string;
  /**
   * `warning` (default, FF_DIRECT_ORDER_MOQ_CHECK off, B-40): below-MOQ lines say so, the order can still be placed.
   * `blocking` (flag on, BR-ORD-27 proposed): the text asks for the minimum to place the order.
   */
  moqMode?: "warning" | "blocking";
  /** Replaces the quantity text with a control (WF-020 quantity edit). */
  renderQuantity?: (line: OrderLineView) => ReactNode;
  /** Row actions (e.g. "Remove"). */
  renderActions?: (line: OrderLineView) => ReactNode;
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: ReactNode;
  linkComponent?: LinkComponent;
  className?: string;
}

/**
 * Order items with unit price, amount and totals (04 §11, WF-020/026/050/069). Money is minor units with the order's
 * currency (never converted). A real table from 672 px of its own width (container query), a card list below it, so it
 * works beside a sidebar and at 375 px without page scroll. Below-MOQ lines carry a text warning, never colour only.
 */
export function OrderLinesTable({
  lines,
  currency,
  label,
  showCaption,
  showTotals = true,
  subtotalMinor,
  totalMinor,
  shippingMinor,
  shippingLabel = "Shipping",
  shippingNote,
  moqMode = "warning",
  renderQuantity,
  renderActions,
  loading,
  error,
  onRetry,
  emptyTitle = "No items",
  emptyDescription = "This order has no items yet.",
  emptyAction,
  linkComponent: Link = DefaultLink,
  className,
}: OrderLinesTableProps) {
  if (loading) {
    return (
      <LoadingRegion label={`Loading ${label.toLowerCase()}`} className={className}>
        <div aria-hidden="true" className="flex flex-col gap-4">
          {[0, 1].map((i) => (
            <div key={i} className="flex items-center gap-4">
              <SkeletonText lines={2} className="flex-1" />
              <Skeleton className="h-4 w-20" />
            </div>
          ))}
        </div>
      </LoadingRegion>
    );
  }
  if (error)
    return (
      <ErrorState
        title={`${label} could not load`}
        message={error}
        headingLevel={3}
        {...(onRetry ? { onRetry } : {})}
        {...(className ? { className } : {})}
      />
    );
  if (lines.length === 0)
    return (
      <EmptyState
        title={emptyTitle}
        description={emptyDescription}
        action={emptyAction}
        headingLevel={3}
        {...(className ? { className } : {})}
      />
    );

  const computed = orderTotals(
    lines.map((l) => l.lineTotalMinor),
    shippingMinor,
  );
  const subtotal =
    subtotalMinor !== undefined && subtotalMinor !== null
      ? BigInt(subtotalMinor)
      : computed.subtotal;
  const total =
    totalMinor !== undefined && totalMinor !== null
      ? BigInt(totalMinor)
      : subtotal + computed.shipping;
  const hasShipping = shippingMinor !== undefined && shippingMinor !== null;
  const hasActions = Boolean(renderActions);
  const money = (v: MinorLike) => <Money amountMinor={BigInt(v)} currency={currency} />;

  const name = (l: OrderLineView) => (
    <div className="flex min-w-0 flex-col gap-0.5">
      {l.href ? (
        <Link
          href={l.href}
          // A11Y-05 (M4): a 44 px target below md for this standalone link.
          className="t-body-strong text-ink underline-offset-2 hover:underline [overflow-wrap:anywhere] max-md:inline-flex max-md:min-h-11 max-md:items-center"
        >
          {l.name}
        </Link>
      ) : (
        <span className="t-body-strong text-ink [overflow-wrap:anywhere]">{l.name}</span>
      )}
      {l.productId || l.description || l.moq ? (
        <span className="t-small text-ink-muted [overflow-wrap:anywhere]">
          {[
            l.productId ? <RecordId key="id" id={l.productId} className="text-ink-muted" /> : null,
            l.description ? <span key="d">{l.description}</span> : null,
            l.moq && !l.belowMoq ? (
              <span key="m">
                MOQ {formatCount(l.moq)} {l.unit}
              </span>
            ) : null,
          ]
            .filter(Boolean)
            .map((n, i) => (
              <span key={i}>
                {i > 0 ? <span aria-hidden="true"> · </span> : null}
                {n}
              </span>
            ))}
        </span>
      ) : null}
      {l.belowMoq ? <MoqWarning line={l} mode={moqMode} /> : null}
    </div>
  );
  const qty = (l: OrderLineView) =>
    renderQuantity ? renderQuantity(l) : `${formatCount(l.quantity)} ${l.unit}`;

  const totalRows = showTotals
    ? [
        { key: "subtotal", label: "Subtotal", value: subtotal, note: null as string | null },
        ...(hasShipping
          ? [
              {
                key: "shipping",
                label: shippingLabel,
                value: computed.shipping,
                note: shippingNote ?? null,
              },
            ]
          : []),
        { key: "total", label: "Total", value: total, note: null as string | null },
      ]
    : [];

  return (
    <div className={cn("@container", className)} data-testid="order-lines">
      {/* Table from 672 px of the component's own width. */}
      <div className="hidden @2xl:block">
        <table className="w-full border-collapse text-left" data-view="table">
          <caption className={cn("t-h3 mb-3 text-left text-ink", !showCaption && "sr-only")}>
            {label}
          </caption>
          <thead>
            <tr className="border-b border-line-strong">
              <th scope="col" className="t-label-caps py-2 pr-4 text-ink-muted uppercase">
                Item
              </th>
              <th
                scope="col"
                className="t-label-caps py-2 pr-4 text-right text-ink-muted uppercase"
              >
                Quantity
              </th>
              <th
                scope="col"
                className="t-label-caps py-2 pr-4 text-right text-ink-muted uppercase"
              >
                Unit price
              </th>
              <th scope="col" className="t-label-caps py-2 text-right text-ink-muted uppercase">
                Amount
              </th>
              {hasActions ? (
                <th scope="col" className="py-2 pl-4">
                  <span className="sr-only">Actions</span>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr
                key={l.id}
                className="border-b border-line align-top"
                data-below-moq={l.belowMoq || undefined}
              >
                <td className="py-3 pr-4">{name(l)}</td>
                <td className="t-body py-3 pr-4 text-right whitespace-nowrap text-ink tabular-nums">
                  {qty(l)}
                </td>
                <td className="t-body py-3 pr-4 text-right whitespace-nowrap text-ink">
                  {money(l.unitPriceMinor)}
                  <span className="text-ink-muted"> / {l.unit}</span>
                </td>
                <td className="t-body-strong py-3 text-right whitespace-nowrap text-ink">
                  {money(l.lineTotalMinor)}
                </td>
                {hasActions ? (
                  <td className="py-2 pl-4 text-right whitespace-nowrap">{renderActions!(l)}</td>
                ) : null}
              </tr>
            ))}
          </tbody>
          {totalRows.length ? (
            <tfoot>
              {totalRows.map((r) => (
                <tr
                  key={r.key}
                  data-total={r.key}
                  className={r.key === "total" ? "border-t border-line-strong" : undefined}
                >
                  <th
                    scope="row"
                    colSpan={3}
                    className={cn(
                      "py-2 pr-4 text-right",
                      r.key === "total"
                        ? "t-body-strong text-ink"
                        : "t-body font-normal text-ink-muted",
                    )}
                  >
                    {r.label}
                    {r.note ? <span className="t-small block text-ink-muted">{r.note}</span> : null}
                  </th>
                  <td
                    className={cn(
                      "py-2 text-right whitespace-nowrap text-ink",
                      r.key === "total" ? "t-h3" : "t-body",
                    )}
                  >
                    {money(r.value)}
                  </td>
                  {hasActions ? <td /> : null}
                </tr>
              ))}
            </tfoot>
          ) : null}
        </table>
      </div>

      {/* Cards below 672 px. */}
      <div className="@2xl:hidden" data-view="cards">
        <p className={cn("t-h3 mb-3 text-ink", !showCaption && "sr-only")}>{label}</p>
        <ul aria-label={label} className="m-0 flex list-none flex-col gap-3 p-0">
          {lines.map((l) => (
            <li
              key={l.id}
              className="flex flex-col gap-3 rounded-md border border-line bg-surface-raised p-3"
              data-below-moq={l.belowMoq || undefined}
            >
              {name(l)}
              <dl className="t-body m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
                <dt className="text-ink-muted">Quantity</dt>
                <dd className="m-0 text-right text-ink tabular-nums">{qty(l)}</dd>
                <dt className="text-ink-muted">Unit price</dt>
                <dd className="m-0 text-right text-ink">
                  {money(l.unitPriceMinor)}
                  <span className="text-ink-muted"> / {l.unit}</span>
                </dd>
                <dt className="text-ink-muted">Amount</dt>
                <dd className="t-body-strong m-0 text-right text-ink">{money(l.lineTotalMinor)}</dd>
              </dl>
              {hasActions ? (
                <div className="flex flex-wrap justify-end gap-2">{renderActions!(l)}</div>
              ) : null}
            </li>
          ))}
        </ul>
        {totalRows.length ? (
          <dl
            className="m-0 mt-3 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1"
            aria-label={`${label} totals`}
          >
            {totalRows.map((r) => (
              <div key={r.key} className="contents" data-total={r.key}>
                <dt
                  className={r.key === "total" ? "t-body-strong text-ink" : "t-body text-ink-muted"}
                >
                  {r.label}
                  {r.note ? <span className="t-small block text-ink-muted">{r.note}</span> : null}
                </dt>
                <dd
                  className={cn("m-0 text-right text-ink", r.key === "total" ? "t-h3" : "t-body")}
                >
                  {money(r.value)}
                </dd>
              </div>
            ))}
          </dl>
        ) : null}
      </div>
    </div>
  );
}

function MoqWarning({ line, mode }: { line: OrderLineView; mode: "warning" | "blocking" }) {
  const min = line.moq ? `${formatCount(line.moq)} ${line.unit}` : null;
  return (
    <p
      className={cn(
        "t-small mt-1 flex items-start gap-1.5",
        mode === "blocking" ? "text-error-strong" : "text-caution",
      )}
      data-moq={mode}
    >
      <TriangleAlert aria-hidden="true" size={14} className="mt-0.5 shrink-0" />
      <span>
        <strong className="font-semibold">Below MOQ{min ? ` (${min})` : ""}.</strong>{" "}
        {mode === "blocking"
          ? `Increase the quantity${min ? ` to ${min}` : ""} to place this order.`
          : "You can still place the order; the supplier decides whether to accept it."}
      </span>
    </p>
  );
}
